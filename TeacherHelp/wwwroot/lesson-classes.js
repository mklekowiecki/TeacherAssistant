// Panel nauczyciela, aplikacja „Lekcja” – strona „Klasy” w pokoju (#lekcja/<kod>/klasy[/nowa|/<id>]): nazwy klas i listy uczniów.
// To jedyne miejsce, w którym się je zmienia. Korzystają z nich Lekcja, Nagrody, Zamek w tym pokoju i mBot2.
import { $, el, api, emptyState } from "./teacher-common.js";
import { state, currentRoom, roomApi, roomPage } from "./lesson-state.js";
import { doorState, onDoorChange, roomEntrances, enteredText } from "./teacher-door.js";
import { pupilsText } from "./lesson-format.js";
import { classBadge, classTitle, moreMenu } from "./lesson-ui.js";
import { pickStartClass } from "./lesson-class-choice.js";
import { pickDoorClass } from "./lesson-door.js";
import { pickAwardsClass } from "./lesson-awards.js";

let page = null;    // null – strona zamknięta, "" – lista, "nowa" albo id klasy – edycja
let editing = null; // edytowana klasa (null – nowa)
let seq = 0;        // spóźnione odpowiedzi pomijamy
let tiles = [];     // kafelki listy: { cls, text }

export function openClasses(sub) {
  page = sub ?? "";
  $("classes-error").textContent = "";
  $("classes-list-box").classList.toggle("hidden", !!page);
  $("pupils-form").classList.toggle("hidden", !page);
  if (page) openEditor(page === "nowa" ? null : page); else loadList();
}

export function closeClasses() { page = null; seq++; }

/** Sygnał z serwera (code – pokój): lista klas się zmieniła. Otwartego formularza nie ruszamy. */
export function onClassesChanged(code) {
  if (page === "" && code === state.room) loadList();
}

async function loadList() {
  const mine = ++seq;
  try {
    const classes = await (await api("GET", `${roomApi()}/classes`)).json();
    if (mine !== seq) return;
    $("classes-error").textContent = "";
    tiles = classes.map(cls => ({ cls, text: el("p") }));
    showEntrances();
    $("classes-list").replaceChildren(...(classes.length ? tiles.map(classTile)
      : [emptyState({ icon: "👩‍🎓", title: "Brak klas w tym pokoju", text: "Dodaj klasę: nazwę i listę uczniów." })]));
  } catch (e) {
    if (mine !== seq) return;
    $("classes-list").replaceChildren();
    $("classes-error").textContent = e.message;
  }
}

// Kafelek prowadzi do listy uczniów; reszta – to, co się z klasą robi na innych stronach pokoju – jest w menu.
function classTile({ cls, text }) {
  const go = (page, prepare) => () => { prepare(cls.id); location.hash = roomPage(page); };
  return el("div", { className: "home-tile" },
    classBadge(cls.name),
    el("a", { className: "home-link", href: roomPage(`klasy/${cls.id}`), textContent: classTitle(cls.name) }),
    ...moreMenu(`klasa ${cls.name}`, () => {
      const busy = !!currentRoom()?.lessonActive;
      return [
        { icon: "i-lekcja", label: "Zacznij lekcję z tą klasą", hint: busy ? "W tym pokoju trwa już lekcja" : "", disabled: busy, onClick: go("", pickStartClass) },
        { icon: "i-lock", label: "Otwórz wejście w Zamku", onClick: go("zamek", pickDoorClass) },
        { icon: "i-star", label: "Nagrody klasy", onClick: go("nagrody", pickAwardsClass) },
        { icon: "i-chart", label: "Punkty klasy", onClick: go("nagrody/punkty", pickAwardsClass) },
        { icon: "i-edit", label: "Zmień listę uczniów", href: roomPage(`klasy/${cls.id}`) },
        "-",
        { icon: "i-trash", label: "Usuń klasę", hint: "Nagrody i historia obecności zostają", danger: true, onClick: () => removeClass(cls) },
      ];
    }),
    text);
}

// Liczba uczniów albo otwarte wejście. Zmienia się sam tekst, więc otwarte menu zostaje.
function showEntrances() {
  for (const { cls, text } of tiles) {
    const entrance = roomEntrances(state.room).find(p => p.classId === cls.id);
    text.className = `home-text${entrance ? " live" : ""}`;
    text.textContent = entrance ? `Wejście otwarte, ${enteredText(entrance)}` : pupilsText(cls.students.length);
  }
}
onDoorChange(() => { if (page === "") showEntrances(); });

async function openEditor(id) {
  const mine = ++seq;
  $("pupils-error").textContent = "";
  editing = null;
  let cls = { name: "", students: [] };
  if (id) {
    try {
      cls = await (await api("GET", `${roomApi()}/classes/${encodeURIComponent(id)}`)).json();
      if (mine !== seq) return;
      editing = cls;
    } catch (e) {
      if (mine !== seq) return;
      ui.toast(e.message, "error");
      location.hash = roomPage("klasy");
      return;
    }
  }
  $("pupils-title").textContent = editing ? `Klasa ${cls.name}` : "Nowa klasa";
  $("pupils-delete").classList.toggle("hidden", !editing);
  $("pupils-name").value = cls.name;
  $("pupils-students").value = cls.students.map(s => s.name).join("\n");
  updateCount();
  $("pupils-name").focus();
}

const studentLines = () => $("pupils-students").value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
const updateCount = () => { $("pupils-students-count").textContent = pupilsText(studentLines().length); };

$("pupils-students").addEventListener("input", updateCount);

// Z dziennika lista często jest „Nazwisko Imię” – uczniowie widzą „Imię N.”, więc odwracamy kolejność.
$("pupils-swap").addEventListener("click", () => {
  $("pupils-students").value = studentLines().map(line => {
    const words = line.split(/\s+/);
    // „Kowalski Jan Maria” → „Jan Maria Kowalski”: nazwisko (pierwsze słowo) na koniec.
    return words.length < 2 ? line : [...words.slice(1), words[0]].join(" ");
  }).join("\n");
});

$("pupils-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("pupils-error").textContent = "";
  try {
    await api(editing ? "PUT" : "POST", `${roomApi()}/classes${editing ? `/${editing.id}` : ""}`,
      { name: $("pupils-name").value, students: studentLines() });
    ui.toast("Zapisano klasę.", "success");
    location.hash = roomPage("klasy");
  } catch (e) {
    $("pupils-error").textContent = e.message;
  }
});

$("pupils-delete").addEventListener("click", () => { if (editing) removeClass(editing); });

async function removeClass(cls) {
  const openOn = (doorState()?.panels ?? []).filter(p => p.classId === cls.id).map(p => p.name);
  const extra = openOn.length ? `\nWejście jest teraz otwarte dla tej klasy (${openOn.join(", ")}) – zostanie zamknięte.` : "";
  if (!await ui.confirm(`Usunąć klasę ${cls.name} z listą uczniów?\nHistoria obecności i nagrody zostają.${extra}`, { yes: "Usuń", danger: true })) return;
  try {
    await api("DELETE", `${roomApi()}/classes/${cls.id}`);
    if (page === "") loadList(); else location.hash = roomPage("klasy");
  } catch (e) {
    ui.toast(e.message, "error");
  }
}

// Panel nauczyciela, aplikacja „Lekcja” – strona „Klasy” w pokoju (#lekcja/<kod>/klasy[/nowa|/<id>]): nazwy klas i listy uczniów.
// To jedyne miejsce, w którym się je zmienia. Korzystają z nich Lekcja, Nagrody, Zamek w tym pokoju i mBot2.
import { $, el, api, emptyState } from "./teacher-common.js";
import { state, roomApi, roomPage } from "./lesson-state.js";
import { doorState } from "./teacher-door.js";
import { pupilsText } from "./lesson-format.js";

let page = null;    // null – strona zamknięta, "" – lista, "nowa" albo id klasy – edycja
let editing = null; // edytowana klasa (null – nowa)
let seq = 0;        // spóźnione odpowiedzi pomijamy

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
    $("classes-list").replaceChildren(...(classes.length
      ? classes.map(c => el("a", { className: "door-class-row", href: roomPage(`klasy/${c.id}`) },
          el("b", { textContent: c.name }),
          el("span", { className: "muted", textContent: pupilsText(c.students.length) }),
          el("span", { className: "door-class-edit", textContent: "Edytuj →" })))
      : [emptyState({ icon: "👩‍🎓", title: "Brak klas w tym pokoju", text: "Dodaj klasę: nazwę i listę uczniów." })]));
  } catch (e) {
    if (mine !== seq) return;
    $("classes-list").replaceChildren();
    $("classes-error").textContent = e.message;
  }
}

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

$("pupils-delete").addEventListener("click", async () => {
  if (!editing) return;
  const openOn = (doorState()?.panels ?? []).filter(p => p.classId === editing.id).map(p => p.name);
  const extra = openOn.length ? `\nWejście jest teraz otwarte dla tej klasy (${openOn.join(", ")}) – zostanie zamknięte.` : "";
  if (!await ui.confirm(`Usunąć klasę ${editing.name} z listą uczniów?\nHistoria obecności i nagrody zostają.${extra}`, { yes: "Usuń", danger: true })) return;
  try {
    await api("DELETE", `${roomApi()}/classes/${editing.id}`);
    location.hash = roomPage("klasy");
  } catch (e) {
    ui.toast(e.message, "error");
  }
});

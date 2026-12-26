// Panel nauczyciela, aplikacja „Lekcja” – strona „Zamek” w pokoju (#lekcja/<kod>/zamek): otwieranie wejścia dla klas tego pokoju,
// obecność, zadania na tablet i historia (#lekcja/<kod>/zamek/historia[/<id>]). Tablety są wspólne dla wszystkich pokoi –
// ich nazwy i usuwanie są na kafelku „Zamek szyfrowy” (teacher-door.js), skąd bierzemy też stan z serwera i kartę tabletu.
import { $, el, api } from "./teacher-common.js";
import { state, roomApi, roomPage } from "./lesson-state.js";
import { doorState, onDoorChange, panelCard, noPanels, timeText } from "./teacher-door.js";
import { showHistory, hideHistory, refreshHistory, lessonText } from "./teacher-door-history.js";
import { pupilsText } from "./lesson-format.js";
import { TOPICS, generate, fmt } from "./zamek-zadania.js";

const RANGES = [20, 100, 1000, 10000];

let open = false;           // czy strona jest na ekranie
const chosen = new Map();   // id tabletu → klasa wybrana na liście (karty rysują się od nowa przy każdej zmianie)

export function openDoor(sub) {
  open = true;
  const history = sub?.match(/^historia(?:\/(.+))?$/);
  $("room-door-main").classList.toggle("hidden", !!history);
  $("door-history").classList.toggle("hidden", !history);
  if (history) showHistory(history[1] ?? null); else hideHistory();
  render();
}

export function closeDoor() {
  open = false;
  hideHistory();
}

onDoorChange(() => {
  if (open) render();
  refreshHistory();
});

function render() {
  const d = doorState();
  if (!d) return;
  const classes = d.classes.filter(c => c.room === state.room);
  $("room-door-panels").replaceChildren(...(d.panels.length ? d.panels.map(p => roomCard(p, classes)) : [noPanels()]));
  $("room-door-classes").replaceChildren(...(classes.length ? classes.map(taskRow) : [noClasses()]));
}

const noClasses = () => el("p", { className: "muted" }, "W tym pokoju nie ma jeszcze klas. ",
  el("a", { href: roomPage("klasy/nowa"), textContent: "Dodaj klasę" }), ", żeby otworzyć wejście.");

// ---------- Tablety ----------

function roomCard(p, classes) {
  const card = panelCard(p);
  if (p.classId && p.room === state.room) {
    card.append(...attendance(p));
    return card;
  }
  const busy = !!p.classId;
  if (busy) card.classList.replace("is-open", "is-busy");
  if (busy) card.append(el("p", { className: "door-busy" }, "Zajęty: ", el("b", { textContent: p.className }), ", pokój ", el("b", { textContent: p.roomName }),
    p.opened ? ` · otwarte od ${timeText(p.opened)}` : ""));
  card.append(classes.length ? openRow(p, classes, busy) : noClasses());
  if (!p.online) card.append(el("p", { className: "muted door-note", textContent: "Tablet jest teraz rozłączony – wejście zadziała, gdy się połączy." }));
  return card;
}

function openRow(p, classes, busy) {
  const select = el("select", { className: "door-select", ariaLabel: `Klasa – ${p.name}` },
    ...classes.map(c => el("option", { value: c.id, textContent: `${c.name} (${pupilsText(c.students)})` })));
  const value = chosen.get(p.id) ?? p.lastClassId;
  if (classes.some(c => c.id === value)) select.value = value;
  select.addEventListener("change", () => chosen.set(p.id, select.value));
  const button = el("button", { type: "button", className: busy ? "secondary" : "success", textContent: busy ? "Przejmij tablet…" : "Otwórz wejście" });
  button.addEventListener("click", async () => {
    const cls = classes.find(c => c.id === select.value);
    if (busy && !await ui.confirm(`Przejąć ${p.name} dla klasy ${cls.name}?\nTeraz jest otwarty dla klasy ${p.className} z pokoju ${p.roomName}. `
      + "Tamto wejście się zamknie, a obecność zostanie w historii tamtego pokoju.", { yes: "Przejmij" })) return;
    button.disabled = true;
    try {
      await api("POST", `api/teacher/door/panels/${p.id}/open`, { classId: cls.id, takeOver: busy });
      chosen.delete(p.id);
    } catch (e) { ui.toast(e.message, "error"); button.disabled = false; }
  });
  return el("div", { className: "door-open-row" },
    ...(busy ? [] : [el("span", { className: "muted", textContent: "Zamknięte – tablet pokazuje „Zamek nieczynny”." })]), select, button);
}

// Wejście otwarte dla klasy z tego pokoju: kto wszedł, kogo brakuje i ręczna poprawka.
function attendance(p) {
  const total = p.present.length + p.absent.length;
  const close = el("button", { type: "button", className: "danger", textContent: "Zamknij wejście" });
  close.addEventListener("click", async () => {
    if (!await ui.confirm(`Zamknąć wejście ${p.name}?\nLista obecności zostaje: wróci po ponownym otwarciu tej klasy na tej samej lekcji, a potem znajdziesz ją w historii.`, { yes: "Zamknij" })) return;
    try { await api("POST", `api/teacher/door/panels/${p.id}/close`); } catch (e) { ui.toast(e.message, "error"); }
  });
  const chip = (s, present) => {
    const b = el("button", { type: "button", className: "door-chip" + (present ? " present" : ""), textContent: present ? s.name : s.surnameFirst });
    b.addEventListener("click", async () => {
      const question = present
        ? `Cofnąć wejście: ${s.name}?\nImię wróci na listę panelu.`
        : `Zaznaczyć ${s.name} jako obecną/obecnego bez zadania?`;
      if (!await ui.confirm(question, { yes: present ? "Cofnij" : "Zaznacz" })) return;
      try { await api(present ? "DELETE" : "POST", `api/teacher/door/panels/${p.id}/present/${s.id}`); }
      catch (e) { ui.toast(e.message, "error"); }
    });
    return b;
  };
  return [
    el("div", { className: "door-open-row" },
      el("span", {}, "Klasa ", el("b", { textContent: p.className }), ` · ${lessonText(p.lesson)} · weszło `, el("b", { textContent: `${p.present.length} z ${total}` }),
        p.opened ? ` · otwarte od ${timeText(p.opened)}` : ""),
      el("span", { className: "spacer" }), close),
    ...(p.online ? [] : [el("p", { className: "error door-note", textContent: "Tablet rozłączony – uczniowie widzą „Zamek nieczynny”." })]),
    ...(p.lockSeconds > 0 ? [lockRow(p)] : []),
    el("div", { className: "door-lists" },
      el("div", {},
        el("h4", {}, "Nieobecni ", el("span", { className: "door-count absent", textContent: p.absent.length })),
        p.absent.length
          ? el("div", { className: "door-chips" }, ...p.absent.map(s => chip(s, false)))
          : el("p", { className: "door-all", textContent: "Wszyscy są w klasie 🎉" })),
      el("div", {},
        el("h4", {}, "Weszli ", el("span", { className: "door-count", textContent: p.present.length })),
        p.present.length
          ? el("div", { className: "door-chips" }, ...p.present.slice().reverse().map(s => chip(s, true)))
          : el("p", { className: "muted", textContent: "Jeszcze nikt." }))),
    el("p", { className: "muted door-note", textContent: "Kliknij imię, aby poprawić obecność ręcznie (np. ktoś wybrał nie swoje imię)." }),
  ];
}

// Kara za zbyt szybkie zgadywanie: odliczanie i „Pomiń karę” (panel od razu wraca do zadania, licznik od zera).
function lockRow(p) {
  const left = el("b", { className: "door-lock-left", textContent: `${p.lockSeconds} s` });
  left.dataset.until = Date.now() + p.lockSeconds * 1000;
  const skip = el("button", { type: "button", className: "secondary", textContent: "Pomiń karę" });
  skip.addEventListener("click", async () => {
    skip.disabled = true;
    try { await api("POST", `api/teacher/door/panels/${p.id}/unlock`); }
    catch (e) { ui.toast(e.message, "error"); skip.disabled = false; }
  });
  return el("div", { className: "door-lock-row", role: "status" },
    el("span", {}, "⏳ Panel zablokowany za zbyt szybkie zgadywanie – jeszcze "), left,
    el("span", { className: "spacer" }), skip);
}

// Odliczanie kar na kartach (stan przychodzi z pulpitem tylko przy zmianach).
setInterval(() => {
  for (const left of document.querySelectorAll(".door-lock-left[data-until]")) {
    const s = Math.ceil((Number(left.dataset.until) - Date.now()) / 1000);
    if (s <= 0) left.closest(".door-lock-row")?.remove();
    else left.textContent = `${s} s`;
  }
}, 1000);

// ---------- Zadania na tablet, osobno dla każdej klasy ----------

// „Dodawanie, Odejmowanie · do 100”; bez jednostek w nawiasach, które są przy wyborze.
function settingsText(s) {
  const topics = s.topics.map(t => (TOPICS[t] ?? t).replace(/ \(.*\)$/, "").replace(/, z ułamkami$/, ""));
  return [topics.join(", "), `do ${fmt(s.maxNumber)}`, ...(s.decimals ? ["ułamki dziesiętne"] : []),
    ...(s.newTaskAfterError ? ["po błędzie nowe zadanie"] : [])].join(" · ");
}

function taskRow(c) {
  const edit = el("button", { type: "button", className: "secondary", textContent: "Zmień", ariaLabel: `Zmień zadania klasy ${c.name}` });
  edit.addEventListener("click", () => editTasks(c));
  return el("div", { className: "door-class-row" }, el("b", { textContent: c.name }),
    el("span", { className: "muted", textContent: settingsText(c.settings) }), edit);
}

let tasksOf = null; // klasa w oknie „Zadania na tablet”

function editTasks(c) {
  tasksOf = c;
  const s = c.settings;
  if (!$("door-topics").children.length) {
    $("door-topics").replaceChildren(...Object.entries(TOPICS).map(([key, label]) =>
      el("label", { className: "door-check" }, el("input", { type: "checkbox", value: key }), " " + label)));
  }
  $("door-tasks-title").textContent = `Zadania na tablet – klasa ${c.name}`;
  $("door-tasks-error").textContent = "";
  for (const box of $("door-topics").querySelectorAll("input")) box.checked = s.topics.includes(box.value);
  $("door-range").replaceChildren(...[...new Set([...RANGES, s.maxNumber])].sort((a, b) => a - b).map(n => new Option(`do ${fmt(n)}`, n)));
  $("door-range").value = String(s.maxNumber);
  $("door-decimals").checked = s.decimals;
  $(s.newTaskAfterError ? "door-after-new" : "door-after-same").checked = true;
  renderSamples();
  $("door-tasks-dialog").showModal();
}

function formSettings() {
  return {
    topics: [...$("door-topics").querySelectorAll("input:checked")].map(b => b.value),
    maxNumber: Number($("door-range").value),
    decimals: $("door-decimals").checked,
    newTaskAfterError: $("door-after-new").checked,
  };
}

function renderSamples() {
  const s = formSettings();
  if (!s.topics.length) {
    $("door-samples").replaceChildren(el("li", { className: "error", textContent: "Wybierz co najmniej jeden rodzaj zadań." }));
    return;
  }
  $("door-samples").replaceChildren(...Array.from({ length: 4 }, () => {
    const t = generate(s);
    return el("li", {}, `${t.prompt} = `, el("b", { textContent: fmt(t.answer) }), t.unit ? ` ${t.unit}` : "");
  }));
}

$("door-tasks-form").addEventListener("change", renderSamples);
$("door-samples-more").addEventListener("click", renderSamples);
$("door-tasks-form").addEventListener("submit", async ev => {
  if (ev.submitter?.value === "cancel") return;
  ev.preventDefault();
  $("door-tasks-error").textContent = "";
  try {
    await api("PUT", `${roomApi()}/door/classes/${encodeURIComponent(tasksOf.id)}/settings`, formSettings());
    $("door-tasks-dialog").close();
    ui.toast(`Zapisano zadania klasy ${tasksOf.name}.`, "success");
  } catch (e) { $("door-tasks-error").textContent = e.message; }
});

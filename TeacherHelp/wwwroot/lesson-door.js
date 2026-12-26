// Panel nauczyciela, aplikacja „Lekcja” – strona „Zamek” w pokoju (#lekcja/<kod>/zamek): otwieranie wejścia dla klas tego pokoju,
// obecność, zadania na tablet i historia (#lekcja/<kod>/zamek/historia[/<id>]). Tablety są wspólne dla wszystkich pokoi –
// ich nazwy i usuwanie są na kafelku „Zamek szyfrowy” (teacher-door.js), skąd bierzemy też stan z serwera i kartę tabletu.
import { $, el, api } from "./teacher-common.js";
import { state, roomApi, roomPage } from "./lesson-state.js";
import { doorState, onDoorChange, enteredText, panelCard, noPanels, timeText } from "./teacher-door.js";
import { classBadge, classTitle } from "./lesson-ui.js";
import { showHistory, hideHistory, refreshHistory, lessonText } from "./teacher-door-history.js";
import { pupilsText } from "./lesson-format.js";
import { TOPICS, generate, fmt } from "./zamek-zadania.js";

const RANGES = [20, 100, 1000, 10000];

let open = false;           // czy strona jest na ekranie
const chosen = new Map();   // id tabletu → klasa wybrana na liście (karty rysują się od nowa przy każdej zmianie)

/** Klasa wskazana na stronie „Klasy”: wybrana przy każdym tablecie, który da się dla niej otworzyć. */
export function pickDoorClass(id) {
  for (const p of doorState()?.panels ?? []) chosen.set(p.id, id);
}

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
  $("room-door-classes").replaceChildren(classes.length ? el("ul", { className: "save-rows" }, ...classes.map(taskRow)) : noClasses());
}

const noClasses = () => el("p", { className: "muted" }, "W tym pokoju nie ma jeszcze klas. ",
  el("a", { href: roomPage("klasy/nowa"), textContent: "Dodaj klasę" }), ", żeby otworzyć wejście.");

// ---------- Tablety ----------

function roomCard(p, classes) {
  if (p.classId && p.room === state.room) return panelCard(p, [], attendance(p));
  const busy = !!p.classId;
  const content = [];
  if (busy) content.push(el("p", { className: "door-busy" }, "Zajęty: ", el("b", { textContent: p.className }), ", pokój ", el("b", { textContent: p.roomName }),
    p.opened ? ` · otwarte od ${timeText(p.opened)}` : ""));
  content.push(classes.length ? openRow(p, classes, busy) : noClasses());
  if (!p.online) content.push(el("p", { className: "muted door-note", textContent: "Tablet jest teraz rozłączony – wejście zadziała, gdy się połączy." }));
  const card = panelCard(p, [], content);
  if (busy) card.classList.replace("is-open", "is-busy");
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
  return el("div", { className: "door-open-row" }, select, button);
}

const listed = new Set(); // tablety z rozwiniętą listą „Weszli” (karty rysują się od nowa przy każdym wejściu)

// Wejście otwarte dla klasy z tego pokoju: kto wszedł, kogo brakuje i ręczna poprawka.
function attendance(p) {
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
  const present = el("details", { className: "door-entered", open: listed.has(p.id) },
    el("summary", { textContent: `Weszli (${p.present.length})` }),
    el("div", { className: "door-chips" }, ...p.present.slice().reverse().map(s => chip(s, true))));
  present.addEventListener("toggle", () => { if (present.open) listed.add(p.id); else listed.delete(p.id); });
  const total = p.present.length + p.absent.length;
  return [
    el("div", { className: "door-open-row" },
      el("span", {}, "Otwarte dla ", el("b", { textContent: p.className }), ` · ${lessonText(p.lesson)}${p.opened ? ` · od ${timeText(p.opened)}` : ""}`),
      el("span", { className: "spacer" }), close),
    ...(p.online ? [] : [el("p", { className: "error door-note", textContent: "Tablet rozłączony – uczniowie widzą „Zamek nieczynny”." })]),
    ...(p.lockSeconds > 0 ? [lockRow(p)] : []),
    el("div", {}, el("b", { textContent: `Weszło ${enteredText(p)}` }),
      el("meter", { className: "door-meter", min: 0, max: Math.max(1, total), value: p.present.length, ariaLabel: "Obecni" })),
    p.absent.length
      ? el("div", {}, el("h4", { textContent: "Brakuje" }), el("div", { className: "door-chips" }, ...p.absent.map(s => chip(s, false))))
      : el("p", { className: "door-all", textContent: "Wszyscy są w klasie 🎉" }),
    ...(p.present.length ? [present] : []),
    el("p", { className: "muted door-note", textContent: "Kliknij imię, żeby poprawić obecność ręcznie." }),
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
  return el("li", {}, classBadge(c.name),
    el("div", {}, el("b", { textContent: classTitle(c.name) }), el("small", { textContent: settingsText(c.settings) })), edit);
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

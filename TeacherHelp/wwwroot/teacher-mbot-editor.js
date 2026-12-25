// Panel nauczyciela, mBot2 – edytor jednej wspólnej planszy: układ zmieniany na żywo (także w trakcie jazdy), podgląd robotów,
// gotowe rozstawienia, scenariusze i lista uczniów (klasy są wspólne z Zamkiem szyfrowym). Plansza rysuje się tym samym kodem co u ucznia (mbot-arena.js, tryb shared).
import { $, api, el } from "./teacher-common.js";
import { fromServer, showText } from "./mbot-show.js";
import { createArena } from "./mbot-arena.js";
import { ARRANGEMENTS, arrange } from "./mbot-layout.js";
import { icon } from "./lesson-ui.js";
import * as peek from "./teacher-mbot-peek.js";

let hub = null;
let scenarios = null;      // { list, changed(lista) } – wspólne z listą plansz (teacher-mbot.js)
let show = null;           // pokaz (mbot-show.js)
let people = [];           // lista uczniów z serwera
let classes = [];          // klasy z Zamka szyfrowego: { id, name, students }
let classId = null;        // klasa otwartej planszy
const chosen = new Set();  // numery zaznaczonych robotów
let arena = null;
let board = null;          // otwarta plansza: { code, name, robots, places } z listy plansz
let robots = [];
let rev = 0;               // wersja układu, którą pokazujemy
let latest = null;         // nowszy układ z serwera (inne okno panelu) – czeka, aż skończymy swoją zmianę
let queued = null;         // układ do wysłania: { code, layout }
let saving = false;

/** Zapytanie do API z odpowiedzią w JSON. */
export const request = async (...args) => (await api(...args)).json();

export const boardUrl = code => `api/teacher/mbot/boards/${encodeURIComponent(code)}`;

export function setup(teacherHub, sharedScenarios) {
  hub = teacherHub;
  scenarios = sharedScenarios;
  peek.setup(teacherHub, renderPeekButtons);
}

export const isOpen = () => !!board;

export async function open(b) {
  board = b;
  $("mbot-list").classList.add("hidden");
  $("mbot-editor").classList.remove("hidden");
  arena ??= createArena({
    canvas: $("mbot-canvas"), props: $("mbot-props"), tools: $("mbot-tools"), colorSelect: $("mbot-color"), shared: true, viewBar: $("mbot-view"),
    onChange: layout => { showCount(layout.starts.length); push(layout); },
    onReject: why => ui.toast(why, "error"),
  });
  chosen.clear();
  people = [];
  show = null;
  arena.setView("all");
  $("mbot-compare").checked = false;     // panel bywa na projektorze, a porównanie nie jest dla klasy
  renderHead();
  await watch();
}

export async function close() {
  if (!board) return;
  const { code } = board;
  board = null;
  peek.close();
  $("mbot-editor").classList.add("hidden");
  $("mbot-list").classList.remove("hidden");
  await hub.invoke("Unwatch", code);
}

/** Wczytuje planszę z serwera i od tej chwili dostaje jej zmiany; też po odzyskaniu połączenia. */
export async function watch() {
  if (!board) return;
  const { code } = board;
  const view = await hub.invoke("Watch", code);
  if (board?.code !== code) return;
  if (!view) return close();
  rev = view.rev;
  latest = null;
  classId = view.classId;
  show = fromServer(view.show);
  arena.showLayout(view.layout);
  showCount(view.layout.starts.length);
  onRobots(code, view.robots);
  renderClasses();
  await showPeople();
}

/** Klasy mogły się zmienić w Zamku szyfrowym. */
export function setClasses(list) {
  classes = list;
  if (board) renderClasses();
}

export function fillClasses(select, value) {
  select.replaceChildren(new Option("bez listy (same numery)", ""), ...classes.map(c => new Option(`${c.name} (${c.students.length})`, c.id)));
  select.value = classes.some(c => c.id === value) ? value : "";
}

function renderClasses() {
  fillClasses($("mbot-class"), classId);
  $("mbot-class-hint").classList.toggle("hidden", classes.length > 0);
}

/** Cała klasa (też nieobecni) i roboty bez imienia. */
async function showPeople() {
  if (!board) return;
  const { code } = board;
  const list = await hub.invoke("GetPeople", code);
  if (!list || board?.code !== code) return;
  people = list;
  const here = people.filter(p => p.robot);
  for (const id of [...chosen]) if (!here.some(p => p.robot === id)) chosen.delete(id);
  const guests = here.filter(p => p.guest).length;
  const size = people.filter(p => !p.guest).length;
  $("mbot-people-title").textContent = size
    ? `Uczniowie: ${here.length - guests} z ${size}${guests ? ` · spoza listy: ${guests}` : ""}` : `Uczniowie: ${here.length}`;
  $("mbot-people").replaceChildren(...people.map(p => {
    const box = el("input", { type: "checkbox", checked: chosen.has(p.robot), disabled: !p.robot });
    box.addEventListener("change", () => { box.checked ? chosen.add(p.robot) : chosen.delete(p.robot); renderActions(); });
    p.line = el("small", { className: "mbot-result" });
    const where = p.robot ? `nr ${p.robot}` : p.otherBoard ?? "nie ma";
    if (p.robot) {
      p.eye = el("button", { type: "button", className: "icon-button", title: "Podejrzyj program i ekran robota" }, icon("i-eye"));
      p.eye.setAttribute("aria-label", `Podejrzyj program i ekran robota: ${p.name}`);
      p.eye.addEventListener("click", () => peek.isShown(p) ? peek.close() : peek.show(code, p));
    }
    return el("li", { className: p.robot ? "" : "away" },
      el("label", {}, box, el("span", {}, p.name, p.line), el("small", { textContent: p.ready ? `✓ gotowe · ${where}` : where, className: p.ready ? "ready" : "" })), p.eye ?? "");
  }));
  peek.onPeople(code, people);
  renderPeekButtons();
  renderActions();
  renderShow();
  renderResults();
}

function renderPeekButtons() {
  for (const p of people) p.eye?.setAttribute("aria-pressed", String(peek.isShown(p)));
}

/** Wyniki pokazu: { numer robota: { robot, real } }. */
export function onResults(code, results) {
  if (code !== board?.code) return;
  for (const p of people) p.result = results[p.robot] ?? null;
  renderResults();
}

/** Przy każdym uczniu wynik z ekranu robota, a po zaznaczeniu także policzony przez aplikację. */
function renderResults() {
  const compare = $("mbot-compare").checked;
  const scored = people.filter(p => p.result);
  const differs = p => p.result.real !== null && p.result.robot !== p.result.real;
  for (const p of people) {
    const r = p.result;
    p.line.textContent = !r ? "" : (r.robot === null ? "robot nie podał wyniku" : `robot: ${r.robot} pkt`)
      + (compare && r.real !== null ? ` · aplikacja: ${r.real} pkt` : "");
    p.line.classList.toggle("differs", !!r && compare && differs(p));
  }
  $("mbot-compare-label").classList.toggle("hidden", !scored.length);
  const counted = scored.filter(p => p.result.real !== null);
  $("mbot-compare-sum").classList.toggle("hidden", !compare || !counted.length);
  $("mbot-compare-sum").textContent = `Zgodne wyniki: ${counted.filter(p => !differs(p)).length} z ${counted.length}`;
}
$("mbot-compare").addEventListener("change", renderResults);

/** Pokaz się zaczął, skończył albo (null) wracamy do ćwiczeń. */
export function onShow(code, next) {
  if (code !== board?.code) return;
  show = fromServer(next);
  renderShow();
}

function renderShow() {
  if (!board) return;
  const here = people.filter(p => p.robot);
  const ready = here.filter(p => p.ready).length;
  const running = !!show && !show.finished;
  const text = show ? `${showText(show)}${show.finished ? " – roboty stoją tam, gdzie skończyły" : ""}`
    : here.length ? `Gotowe do pokazu: ${ready} z ${here.length}` : "Pokaz: uczniowie zgłaszają programy przyciskiem „Gotowe do pokazu”";
  if ($("mbot-show-state").textContent !== text) $("mbot-show-state").textContent = text;
  $("mbot-show-state").parentElement.classList.toggle("on", !!show);
  $("mbot-show-time-label").classList.toggle("hidden", running);
  $("mbot-show-start").classList.toggle("hidden", running);
  $("mbot-show-start").textContent = show ? "▶ Powtórz pokaz" : "▶ Zacznij pokaz";
  $("mbot-show-start").disabled = !ready;
  $("mbot-show-stop").classList.toggle("hidden", !running);
  $("mbot-reset").textContent = show ? "Wróć do ćwiczeń" : "Wszyscy na start";
}
setInterval(() => { if (show) renderShow(); }, 250);

$("mbot-show-start").addEventListener("click", async () => {
  const { code } = board;
  const waiting = people.filter(p => p.robot && !p.ready).map(p => p.name);
  if (waiting.length && !await ui.confirm(`Zacząć pokaz bez wszystkich?\nProgramu nie zgłosili: ${waiting.join(", ")}. Ich roboty będą stały na starcie jako przeszkody.`,
    { yes: "Zacznij pokaz" })) return;
  try { await api("POST", `${boardUrl(code)}/show`, { seconds: Number($("mbot-show-time").value) }); }
  catch (e) { ui.toast(e.message, "error"); }
});

$("mbot-show-stop").addEventListener("click", async () => {
  try { await api("POST", `${boardUrl(board.code)}/show/stop`); }
  catch (e) { ui.toast(e.message, "error"); }
});

function renderActions() {
  for (const id of ["mbot-people-reset", "mbot-people-remove"]) $(id).disabled = !chosen.size;
}

/** Lista plansz się zmieniła (nazwa, liczba robotów, usunięcie). */
export function onBoards(boards) {
  if (!board) return;
  const now = boards.find(b => b.code === board.code);
  if (!now) {
    ui.toast(`Plansza „${board.name}” została usunięta`, "error");
    close();
    return;
  }
  board = now;
  renderHead();
  showPeople();
}

export function onRobots(code, list) {
  if (code !== board?.code) return;
  robots = list;
  arena.setOthers(null, list);
}

export function onLayout(code, change) {
  if (code !== board?.code) return;
  latest = change;
  applyLatest();
}

function applyLatest() {
  if (!latest || saving || arena.busy) return;
  const change = latest;
  latest = null;
  if (change.rev <= rev) return;        // echo naszej zmiany
  rev = change.rev;
  arena.showLayout(change.layout);
  showCount(change.layout.starts.length);
}

// Zmiany idą po kolei; gdy jedna jest w drodze, z następnych liczy się tylko ostatnia.
async function push(layout) {
  queued = { code: board.code, layout };
  if (saving) return;
  saving = true;
  try {
    while (queued) {
      const { code, layout: next } = queued;
      queued = null;
      const result = await request("PUT", `${boardUrl(code)}/layout`, { layout: next });
      if (board?.code === code) rev = result.rev;
    }
  } catch (e) {
    queued = null;
    ui.toast(e.message, "error");
    await watch();                      // serwer nie przyjął zmiany – pokazujemy to, co jest naprawdę
  } finally {
    saving = false;
    applyLatest();
  }
}

/** Wczytuje układ i przywraca roboty na start; true – udało się. */
export async function loadScenario(code, layout) {
  try {
    const result = await request("PUT", `${boardUrl(code)}/layout`, { layout, reset: true });
    if (board?.code === code) {
      rev = result.rev;
      arena.showLayout(layout);
      showCount(layout.starts.length);
    }
    return true;
  } catch (e) {
    ui.toast(e.message, "error");
    return false;
  }
}

function renderHead() {
  $("mbot-editor-name").textContent = board.name;
  $("mbot-editor-robots").textContent = board.robots ? `roboty: ${board.robots} z ${board.places}` : "nie ma jeszcze robotów";
  $("mbot-reset").disabled = !board.robots;
}

const showCount = n => { $("mbot-arrange-count").value = n; };

/** Wypełnia listę wyboru scenariuszami; zaznacza ten sam co przedtem albo podany. */
export function fillScenarios(select, chosen = select.value) {
  select.replaceChildren(...scenarios.list.map(s => new Option(s.name)));
  if (scenarios.list.some(s => s.name === chosen)) select.value = chosen;
}

export function renderScenarios(chosen) {
  fillScenarios($("mbot-scenario"), chosen);
  $("mbot-scenario-delete").disabled = selected()?.builtIn ?? true;
}

const selected = () => scenarios.list.find(s => s.name === $("mbot-scenario").value);

$("mbot-editor-back").addEventListener("click", close);
$("mbot-canvas").addEventListener("pointerup", () => setTimeout(applyLatest));
$("mbot-scenario").addEventListener("change", () => renderScenarios());

$("mbot-reset").addEventListener("click", async () => {
  const practice = !!show;
  try {
    const { code } = board;
    const result = await request("PUT", `${boardUrl(code)}/layout`, { reset: true });
    if (board?.code === code) rev = result.rev;
    ui.toast(practice ? "Pokaz zakończony – uczniowie znów ćwiczą" : "Roboty wróciły na start", "success");
  } catch (e) { ui.toast(e.message, "error"); }
});

async function robotsAction(what, done) {
  try {
    await request("POST", `${boardUrl(board.code)}/robots/${what}`, { ids: [...chosen] });
    ui.toast(done, "success");
    chosen.clear();
    await showPeople();
  } catch (e) { ui.toast(e.message, "error"); }
}

$("mbot-people-reset").addEventListener("click", () => robotsAction("reset", "Zaznaczone roboty wróciły na start"));
$("mbot-people-remove").addEventListener("click", () => robotsAction("remove", "Zaznaczone roboty zniknęły z planszy"));

$("mbot-class").addEventListener("change", async ev => {
  const next = ev.target.value || null;
  const { code, robots: count } = board;
  if (count && !await ui.confirm(`Zmienić listę klasy na planszy „${board.name}”?\nUczniowie, którzy już na niej są (${count}), wejdą od nowa. Ich kod zostanie.`,
    { yes: "Zmień listę" })) return renderClasses();
  try {
    await request("PUT", `${boardUrl(code)}/class`, { classId: next });
    if (board?.code !== code) return;
    classId = next;
    await showPeople();
  } catch (e) { ui.toast(e.message, "error"); }
  renderClasses();
});

for (const [value, label] of ARRANGEMENTS) $("mbot-arrange-kind").add(new Option(label, value));
$("mbot-arrange").addEventListener("submit", ev => {
  ev.preventDefault();
  const count = Number($("mbot-arrange-count").value);
  const last = Math.max(0, ...robots.map(r => r.id));
  if (count < last) return ui.toast(`Na planszy jest już robot nr ${last} – potrzeba co najmniej ${last} miejsc.`, "error");
  const starts = arrange($("mbot-arrange-kind").value, count, arena.get());
  if (starts) arena.setStarts(starts);
  else ui.toast(`W tym układzie nie zmieści się ${count} robotów – powiększ planszę, usuń przeszkody albo wybierz inny układ.`, "error");
});

$("mbot-scenario-load").addEventListener("click", async () => {
  const scenario = selected();
  if (!scenario || !await ui.confirm(`Wczytać scenariusz „${scenario.name}” na planszę „${board.name}”?\nObecny układ zniknie.${
    board.robots ? " Programy się zatrzymają, a roboty wrócą na start." : ""}`, { yes: "Wczytaj" })) return;
  if (await loadScenario(board.code, scenario.layout)) ui.toast(`Wczytano „${scenario.name}”`, "success");
});

$("mbot-scenario-save").addEventListener("click", async () => {
  const current = selected();
  const name = (await ui.prompt("Nazwa scenariusza", current && !current.builtIn ? current.name : ""))?.trim();
  if (!name) return;
  const same = scenarios.list.find(s => s.name.toLocaleLowerCase("pl") === name.toLocaleLowerCase("pl"));
  if (same && !same.builtIn && !await ui.confirm(`Scenariusz „${same.name}” już jest. Zastąpić go?`, { yes: "Zastąp" })) return;
  try {
    const list = await request("PUT", "api/teacher/mbot/scenarios", { name, layout: arena.get() });
    scenarios.changed(list, name);
    ui.toast(`Zapisano scenariusz „${name}”`, "success");
  } catch (e) { ui.toast(e.message, "error"); }
});

$("mbot-scenario-delete").addEventListener("click", async () => {
  const scenario = selected();
  if (!scenario || !await ui.confirm(`Usunąć scenariusz „${scenario.name}”?\nPlansze, na które go wczytano, zostaną bez zmian.`,
    { yes: "Usuń scenariusz", danger: true })) return;
  try {
    scenarios.changed(await request("DELETE", `api/teacher/mbot/scenarios?name=${encodeURIComponent(scenario.name)}`));
  } catch (e) { ui.toast(e.message, "error"); }
});

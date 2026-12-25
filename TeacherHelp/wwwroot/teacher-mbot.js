// Panel nauczyciela, aplikacja „mBot2 – Python” – wspólne plansze (docs/mbot2-wspolna-plansza.md): lista na żywo
// (hub /hubs/mbot-teacher), dodanie, zmiana nazwy, usunięcie; układ planszy – teacher-mbot-editor.js. Kafelki wyglądają jak pokoje Lekcji (.room-tile w style.css).
import { $, el, api, dashboardHub, setTileInfo, studentBase } from "./teacher-common.js";
import { icon, copyLink } from "./lesson-ui.js";
import * as editor from "./teacher-mbot-editor.js";
import { onView } from "./teacher-mbot-peek.js";

let boards = [];

const hub = dashboardHub("hubs/mbot-teacher", list => {
  boards = list ?? [];
  render();
  editor.onBoards(boards);
}, {
  handlers: { robots: editor.onRobots, layout: editor.onLayout, show: editor.onShow, results: editor.onResults, peek: onView },
  onConnected: editor.watch,          // po zerwanym połączeniu – znów podgląd otwartej planszy
});

const scenarios = {
  list: [],                           // { name, layout, builtIn }
  changed(list, chosen) {
    scenarios.list = list;
    editor.renderScenarios(chosen);
    for (const id of ["mbot-board-scenario", "mbot-all-scenario"]) editor.fillScenarios($(id));
  },
};
editor.setup(hub, scenarios);

export async function start() {
  scenarios.changed(await editor.request("GET", "api/teacher/mbot/scenarios"));
  await loadClasses();
  await hub.start();
}

async function loadClasses() {
  const list = await editor.request("GET", "api/teacher/door/classes");
  editor.setClasses(list);
  editor.fillClasses($("mbot-board-class"), $("mbot-board-class").value);
}

export async function stop() {
  boards = [];
  await editor.close();
  await hub.stop();
}

/** Po wejściu do aplikacji: linki z aktualnym adresem serwera i klasy, które mogły się zmienić w Zamku szyfrowym. */
export function onShow() {
  render();
  loadClasses().catch(() => { /* niezalogowany albo brak połączenia – pokaże to pasek stanu */ });
}

function plural(n, one, few, many) {
  return n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
}

function render() {
  const robots = boards.reduce((sum, b) => sum + b.robots, 0);
  setTileInfo("mbot", !boards.length ? "" : robots
    ? `Na wspólnych planszach: ${robots} ${plural(robots, "robot", "roboty", "robotów")}`
    : `Wspólne plansze: ${boards.length}`, robots > 0);
  $("mbot-address").textContent = `${studentBase()}/mbot`;
  $("mbot-solo-address").textContent = `${studentBase()}/mbot-solo`;
  $("mbot-boards-empty").classList.toggle("hidden", boards.length > 0);
  $("mbot-boards").replaceChildren(...boards.map(boardTile));
  $("mbot-all").classList.toggle("hidden", boards.length < 2);
}

function boardTile(b) {
  const button = (content, label, onClick, className = "icon-button") => {
    const node = el("button", { type: "button", className, title: label }, content);
    node.setAttribute("aria-label", label);
    node.addEventListener("click", onClick);
    return node;
  };
  const live = b.robots > 0;
  const link = `${studentBase()}/mbot?kod=${encodeURIComponent(b.code)}`;
  return el("article", { className: `room-tile${live ? " live" : ""}` },
    el("div", { className: "room-tile-head" },
      el("span", { className: `app-icon ${live ? "tone-green" : "tone-blue"}` }, icon("i-mbot")),
      el("code", { className: "room-tile-code", title: "Kod planszy", textContent: b.code })),
    el("h3", { className: "room-tile-name", textContent: b.name }),
    el("span", { className: "room-tile-state", textContent: `${live ? `roboty: ${b.robots} z ${b.places}` : `pusta · miejsc: ${b.places}`}${b.className ? ` · ${b.className}` : ""}` }),
    el("div", { className: "room-tile-link" },
      el("code", { title: link }, el("bdi", { dir: "ltr", textContent: link })),
      button(icon("i-copy"), "Kopiuj link dla uczniów", () => copyLink(link))),
    el("div", { className: "room-tile-actions" },
      button("Układ i podgląd", `Układ i podgląd planszy „${b.name}”`, () => editor.open(b), "grow"),
      button(icon("i-edit"), "Zmień nazwę", () => rename(b)),
      button(icon("i-trash"), "Usuń planszę", () => remove(b), "icon-button room-delete")));
}

// Lista po zmianie przychodzi z huba.
async function action(run) {
  $("mbot-boards-error").textContent = "";
  try {
    await run();
    return true;
  } catch (e) {
    $("mbot-boards-error").textContent = e.message;
    return false;
  }
}

const url = b => editor.boardUrl(b.code);

async function rename(b) {
  const name = await ui.prompt(`Nowa nazwa planszy „${b.name}”\nKod i link się nie zmienią.`, b.name);
  if (name === null || name.trim() === b.name) return;
  await action(() => api("PUT", url(b), { name }));
}

async function remove(b) {
  const who = b.robots ? `\nRoboty na planszy: ${b.robots}. Ich programy się zatrzymają, ale kod zostanie u uczniów.` : "";
  if (!await ui.confirm(`Usunąć planszę „${b.name}”?${who}`, { yes: "Usuń planszę", danger: true })) return;
  await action(() => api("DELETE", url(b)));
}

$("mbot-board-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  const input = $("mbot-board-name");
  if (await action(() => api("POST", "api/teacher/mbot/boards", {
    name: input.value, scenario: $("mbot-board-scenario").value, classId: $("mbot-board-class").value || null,
  }))) input.value = "";
});

$("mbot-all-load").addEventListener("click", async () => {
  const scenario = scenarios.list.find(s => s.name === $("mbot-all-scenario").value);
  if (!scenario || !await ui.confirm(`Wczytać scenariusz „${scenario.name}” na wszystkie plansze (${boards.length})?\nObecne układy znikną, programy się zatrzymają, a roboty wrócą na start.`,
    { yes: "Wczytaj wszędzie" })) return;
  const results = await Promise.all(boards.map(b => editor.loadScenario(b.code, scenario.layout)));
  if (results.every(Boolean)) ui.toast(`Wczytano „${scenario.name}” na wszystkie plansze`, "success");
});

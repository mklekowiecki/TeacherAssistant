// Panel nauczyciela – aplikacja „Lekcja”: pokoje, a w pokoju sesja zadań, uczniowie, pliki i zapisy.
// #lekcja – lista pokoi, #lekcja/<kod> – lekcja w pokoju (każdy pokój ma własną lekcję i własne zapisy),
// #lekcja/<kod>/klasy, /zamek i /nagrody – strony pokoju, także w trakcie lekcji.
// Ten moduł prowadzi nawigację i hub; poszczególne części ekranu są w modułach lesson-*.js.
import { $, dashboardHub, refreshAddress } from "./teacher-common.js";
import { state, hasGroups, lastRoom, rememberRoom } from "./lesson-state.js";
import { renderRooms, drawRooms, renderRoomBar, waitForRooms, resetRoomsLoaded } from "./lesson-rooms.js";
import { renderHeader, renderFiles, renderRosterState, onSaveStatus } from "./lesson-header.js";
import { renderTaskCards } from "./lesson-tasks.js";
import { renderStudentsHead, renderStudents } from "./lesson-students.js";
import { renderHands } from "./lesson-hands.js";
import { renderClass } from "./lesson-class.js";
import { renderQueue, fillCell } from "./lesson-review.js";
import { updateAlerts, resetAlerts } from "./lesson-alerts.js";
import { loadSaves } from "./lesson-saves.js";
import { loadClasses } from "./lesson-class-choice.js";
import { openAwards, closeAwards, onAwardsChanged } from "./lesson-awards.js";
import { openClasses, closeClasses, onClassesChanged } from "./lesson-classes.js";
import { openDoor, closeDoor } from "./lesson-door.js";
import { loadUnassigned } from "./lesson-unassigned.js";
import { drawRoomLinks } from "./teacher-door.js";
import { showBoard } from "./lesson-board.js";

let enterSeq = 0; // numer ostatniego wejścia do pokoju (starsze, wciąż czekające na odpowiedź, rezygnują)

// Strony pokoju: część adresu po kodzie → sekcja, otwarcie (z resztą adresu) i zamknięcie.
const PAGES = {
  klasy: { section: "classes", open: openClasses, close: closeClasses },
  zamek: { section: "room-door", open: openDoor, close: closeDoor },
  nagrody: { section: "awards", open: openAwards, close: closeAwards },
};

let section = "rooms"; // co widać w pokoju, gdy żadna jego strona nie jest otwarta: okno startowe albo lekcja
let page = null; // otwarta strona: { name, sub } albo null

function show(next) {
  section = next;
  const visible = page && next !== "rooms" ? PAGES[page.name].section : next;
  for (const id of ["rooms", "idle", "session", ...Object.values(PAGES).map(p => p.section)]) $(id).classList.toggle("hidden", id !== visible);
  // W trwającej lekcji pokój i kod są w nagłówku lekcji (ścieżka „Aplikacje › pokój › lekcja”).
  $("room-bar").classList.toggle("hidden", ["rooms", "session"].includes(visible) || !state.room);
  for (const link of $("room-nav").children) {
    if (link.dataset.page === page?.name) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  }
}

const openPage = () => { if (page) PAGES[page.name].open(page.sub); };

// Dashboard pokoju. code – pokój, z którego przyszedł (brak = odpowiedź na GetDashboard dla otwartego pokoju).
function render(d, code) {
  if (!d || !state.room || (code && code !== state.room)) return; // lista pokoi albo wiadomość z poprzedniego pokoju
  if (d.version < state.lastVersion) return; // spóźniona wiadomość
  state.lastVersion = d.version;

  if (!d.active) {
    show("idle");
    resetAlerts();
    if (state.idle !== true) { loadSaves(); loadClasses(); }
    state.idle = true;
    return;
  }
  show("session");
  state.idle = false;
  state.lastDashboard = d;

  renderHeader(d);
  renderFiles(d);
  renderRosterState(d, hasGroups(d));
  renderClass(d);
  renderTaskCards(d);
  renderStudentsHead(d);
  renderHands(d); // przed tabelą uczniów – wiersze pokazują, kto prosi o pomoc
  renderQueue(d);
  updateAlerts(d);
  if ($("cell-dialog").open) fillCell();
  renderStudents(d);
  showBoard();
}

function showRoomList() {
  enterSeq++;
  if (state.room) {
    state.room = null;
    hub.invoke("GetDashboard", null).catch(() => {});
  }
  state.currentSave = null;
  resetAlerts();
  show("rooms");
  refreshAddress();
  loadUnassigned();
  drawRooms(); // od nowa – żeby odznaka „Ostatnio używany” nadążała za pokojem, z którego właśnie wyszliśmy
}

// Wejście do pokoju z adresu #lekcja/<kod>. Do pokoju z trwającą lekcją (nie ostatniego z tej przeglądarki) – z pytaniem.
async function enterRoom(code) {
  if (code === state.room) {
    show(section);
    openPage();
    return;
  }
  const seq = ++enterSeq;
  await waitForRooms();
  if (seq !== enterSeq) return;
  const target = state.rooms.find(r => r.code === code.toLowerCase());
  if (!target) {
    ui.toast(`Nie ma pokoju o kodzie „${code}”.`, "error");
    location.hash = "#lekcja";
    return;
  }
  if (target.lessonActive && lastRoom() !== target.code) {
    const lesson = target.lesson ? ` („${target.lesson.className} · ${target.lesson.topic}”)` : "";
    const ok = await ui.confirm(`W pokoju „${target.name}” trwa lekcja${lesson}.\nNa pewno wejść?`, { yes: "Wejdź" });
    if (seq !== enterSeq) return;
    if (!ok) {
      location.hash = "#lekcja";
      return;
    }
  }
  state.room = target.code;
  rememberRoom(state.room);
  state.lastVersion = -1;
  state.idle = null;
  state.saveStatus = null;
  resetAlerts();
  renderRoomBar(target);
  refreshAddress();
  openPage();
  try {
    render(await hub.invoke("GetDashboard", state.room));
    onSaveStatus(await hub.invoke("GetSaveStatus", state.room));
  } catch (e) {
    ui.toast(e.message, "error");
  }
}

function onRooms(list) {
  renderRooms(list);
  loadUnassigned(); // lista pokoi do wyboru; klasy mogły też właśnie przejść do pierwszego pokoju
  drawRoomLinks();
}

// Klasy pokoju się zmieniły (code – pokój): strona „Klasy” i wybór klasy w oknie startowym.
function onClasses(code) {
  onClassesChanged(code);
  if (state.idle && code === state.room) loadClasses();
}

const hub = dashboardHub("hubs/teacher", render, {
  args: () => [state.room],
  handlers: { saveStatus: onSaveStatus, rooms: onRooms, awards: onAwardsChanged, classes: onClasses },
  onConnected: async connection => {
    onRooms(await connection.invoke("GetRooms"));
    if (state.room) {
      onAwardsChanged(state.room); // zmiany z czasu bez połączenia
      onClasses(state.room);
      onSaveStatus(await connection.invoke("GetSaveStatus", state.room));
    }
  },
});

// ---- Wywoływane przez teacher.js ----

// Przy każdym wejściu na #lekcja[/<kod>[/<strona>[/…]]].
export function onShow(path) {
  const [code, name, ...rest] = (path ?? "").split("/");
  page = Object.hasOwn(PAGES, name) ? { name, sub: rest.join("/") || null } : null;
  for (const [key, p] of Object.entries(PAGES)) if (key !== page?.name) p.close();
  if (code) enterRoom(code); else showRoomList();
}

// Adres dla uczniów na pasku aplikacji: w pokoju – link prosto do niego.
export const addressPath = () => state.room ? `/lekcja?pokoj=${encodeURIComponent(state.room)}` : "/lekcja";

// Adresy kart sieciowych przyszły z serwera – linki pokoi rysujemy od nowa.
export function onAddresses() {
  drawRooms();
  const current = state.rooms.find(r => r.code === state.room);
  if (current) renderRoomBar(current);
}

export async function start() {
  state.lastVersion = -1;
  state.idle = null;
  await hub.start();
}

// Wylogowanie: po ponownym zalogowaniu pokój z adresu otwieramy od nowa (z pytaniem, jeśli trzeba).
export async function stop() {
  enterSeq++;
  state.room = null;
  state.rooms = [];
  resetRoomsLoaded();
  resetAlerts();
  await hub.stop();
}

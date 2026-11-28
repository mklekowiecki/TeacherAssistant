// Panel nauczyciela – aplikacja „Lekcja”: pokoje, a w pokoju sesja zadań, uczniowie, pliki i zapisy.
// #lekcja – lista pokoi, #lekcja/<kod> – lekcja w pokoju (każdy pokój ma własną lekcję i własne zapisy).
// Ten moduł prowadzi nawigację i hub; poszczególne części ekranu są w modułach lesson-*.js.
import { $, dashboardHub, refreshAddress } from "./teacher-common.js";
import { state, hasGroups } from "./lesson-state.js";
import { renderRooms, drawRooms, renderRoomBar, waitForRooms, resetRoomsLoaded } from "./lesson-rooms.js";
import { renderHeader, renderFiles, renderRosterState, onSaveStatus } from "./lesson-header.js";
import { renderTaskCards } from "./lesson-tasks.js";
import { renderStudentsHead, renderStudents } from "./lesson-students.js";
import { renderHands } from "./lesson-hands.js";
import { renderClass } from "./lesson-class.js";
import { renderQueue, fillCell } from "./lesson-review.js";
import { updateAlerts, resetAlerts } from "./lesson-alerts.js";
import { loadSaves } from "./lesson-saves.js";

let enterSeq = 0; // numer ostatniego wejścia do pokoju (starsze, wciąż czekające na odpowiedź, rezygnują)

// Ostatni pokój tej przeglądarki – do niego wchodzimy bez pytania „W tym pokoju trwa lekcja…”.
const LAST_ROOM_KEY = "teacherhelp.lastRoom";
const lastRoom = () => { try { return localStorage.getItem(LAST_ROOM_KEY); } catch { return null; } };
const rememberRoom = code => { try { localStorage.setItem(LAST_ROOM_KEY, code); } catch { /* bez zapamiętywania */ } };

function show(section) {
  for (const id of ["rooms", "idle", "session"]) $(id).classList.toggle("hidden", id !== section);
  // W trwającej lekcji pokój i kod są w nagłówku lekcji (ścieżka „Aplikacje › pokój › lekcja”).
  $("room-bar").classList.toggle("hidden", section !== "idle" || !state.room);
}

// Dashboard pokoju. code – pokój, z którego przyszedł (brak = odpowiedź na GetDashboard dla otwartego pokoju).
function render(d, code) {
  if (!d || !state.room || (code && code !== state.room)) return; // lista pokoi albo wiadomość z poprzedniego pokoju
  if (d.version < state.lastVersion) return; // spóźniona wiadomość
  state.lastVersion = d.version;

  if (!d.active) {
    show("idle");
    resetAlerts();
    if (state.idle !== true) loadSaves();
    state.idle = true;
    return;
  }
  show("session");
  state.idle = false;
  state.lastDashboard = d;

  const groups = hasGroups(d);
  renderHeader(d);
  renderFiles(d);
  renderRosterState(d, groups);
  renderClass(d);
  renderTaskCards(d);
  renderStudentsHead(d, groups);
  renderHands(d); // przed tabelą uczniów – wiersze pokazują, kto prosi o pomoc
  renderQueue(d);
  updateAlerts(d);
  if ($("cell-dialog").open) fillCell();
  renderStudents(d, groups);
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
}

// Wejście do pokoju z adresu #lekcja/<kod>. Do pokoju z trwającą lekcją (nie ostatniego z tej przeglądarki) – z pytaniem.
async function enterRoom(code) {
  if (code === state.room) return;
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
  try {
    render(await hub.invoke("GetDashboard", state.room));
    onSaveStatus(await hub.invoke("GetSaveStatus", state.room));
  } catch (e) {
    ui.toast(e.message, "error");
  }
}

const hub = dashboardHub("hubs/teacher", render, {
  args: () => [state.room],
  handlers: { saveStatus: onSaveStatus, rooms: renderRooms },
  onConnected: async connection => {
    renderRooms(await connection.invoke("GetRooms"));
    if (state.room) onSaveStatus(await connection.invoke("GetSaveStatus", state.room));
  },
});

// ---- Wywoływane przez teacher.js ----

// Przy każdym wejściu na #lekcja[/<kod>].
export function onShow(code) {
  if (code) enterRoom(code);
  else showRoomList();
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

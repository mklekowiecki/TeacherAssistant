// Panel nauczyciela, aplikacja „Lekcja” – lista pokoi (#lekcja): kafelki, dodanie, zmiana nazwy, usunięcie.
import { $, el, api, emptyState, setTileInfo } from "./teacher-common.js";
import { state, roomLink, roomPage, lessonText, lastRoom } from "./lesson-state.js";
import { icon, copyLink, moreMenu } from "./lesson-ui.js";
import { drawBand } from "./lesson-band.js";

// Obietnica pierwszej listy pokoi – wejście z adresu #lekcja/<kod> czeka na nią.
let roomsLoaded;
let resolveRoomsLoaded;
export function resetRoomsLoaded() { roomsLoaded = new Promise(resolve => { resolveRoomsLoaded = resolve; }); }
resetRoomsLoaded();
export const waitForRooms = () => roomsLoaded;

export function renderRooms(list) {
  state.rooms = list ?? [];
  $("rooms-loading").classList.add("hidden");
  resolveRoomsLoaded();
  drawRooms();

  // Pokój otwarty w panelu: nowa nazwa w nagłówku albo powrót do listy, gdy ktoś go usunął.
  if (state.room) {
    const current = state.rooms.find(r => r.code === state.room);
    if (!current) {
      ui.toast("Ten pokój został usunięty.", "error");
      location.hash = "#lekcja";
    } else renderRoomBar(current);
  }
}

export function drawRooms() {
  const { rooms } = state;
  const live = rooms.filter(r => r.lessonActive);
  const where = r => `${r.name}${r.lesson ? ` · ${r.lesson.className}` : ""}`;
  setTileInfo("lekcja",
    live.length > 1 ? `Trwające lekcje: ${live.length}` : live.length ? `Trwa: ${where(live[0])}`
      : rooms.length ? `Pokoje: ${rooms.length} · brak lekcji` : "Brak pokoi",
    live.length > 0,
    live.map(r => ({ text: where(r) + (r.lesson ? ` · ${r.lesson.topic}` : ""), href: roomPage("", r.code) })));

  // Ostatnio używany pokój tej przeglądarki – na początku listy i z dopiskiem, żeby łatwo było do niego wrócić.
  const last = rooms.length > 1 ? lastRoom() : null;
  const ordered = last ? [...rooms].sort((a, b) => (a.code === last ? -1 : 0) - (b.code === last ? -1 : 0)) : rooms;
  $("rooms-list").replaceChildren(...(rooms.length ? ordered.map(r => roomTile(r, r.code === last)) : [noRooms()]));
}

const noRooms = () => emptyState({ icon: "🚪", title: "Nie ma jeszcze żadnego pokoju", text: "Dodaj swój, żeby zacząć lekcję.",
  action: el("button", { type: "button", textContent: "Nowy pokój", popoverTargetElement: $("room-form") }) });

// Kafelek pokoju: nazwa i trwająca lekcja; adres dla uczniów, zmiana nazwy i usunięcie są w menu „⋮”.
function roomTile(r, isLast) {
  const live = r.lessonActive;
  return el("div", { className: "home-tile" },
    el("span", { className: `home-icon ${live ? "fill-green" : "fill-blue"}`, ariaHidden: "true" }, icon("i-door")),
    el("a", { className: "home-link", href: roomPage("", r.code), textContent: r.name }),
    ...moreMenu(r.name, () => [
      { icon: "i-copy", label: "Kopiuj adres dla uczniów", hint: roomLink(r.code), onClick: () => copyLink(roomLink(r.code)) },
      { icon: "i-edit", label: "Zmień nazwę", onClick: () => renameRoom(r) },
      "-",
      live ? { icon: "i-trash", label: "Usuń pokój", hint: "Najpierw zakończ lekcję w tym pokoju", disabled: true }
        : { icon: "i-trash", label: "Usuń pokój", hint: "Zapisy zostają na dysku", danger: true, onClick: () => deleteRoom(r) },
    ]),
    el("p", { className: `home-text${live ? " live" : ""}`, textContent: live ? lessonText(r) : isLast ? "Wolny · ostatnio używany" : "Wolny" }));
}

// Nazwa i kod otwartego pokoju: pasek pokoju, wizytówka trwającej lekcji i odnośniki do stron pokoju.
export function renderRoomBar(r) {
  $("crumb-room").textContent = r.name;
  $("session-code").textContent = r.code;
  // Linki do stron tego pokoju wpisane w teacher.html (data-page="klasy"; puste – lekcja).
  for (const link of document.querySelectorAll("a[data-page]")) link.href = roomPage(link.dataset.page, r.code);
  drawBand();
}

// Akcja na pokojach z komunikatem błędu; po udanej lista jest pobierana od nowa.
async function roomsAction(action, errorId = "rooms-error") {
  $(errorId).textContent = "";
  try {
    await action();
    await loadRooms();
    return true;
  } catch (e) {
    $(errorId).textContent = e.message;
    return false;
  }
}

async function loadRooms() {
  renderRooms(await (await api("GET", "api/teacher/rooms")).json());
}

$("room-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  const name = $("room-new-name").value;
  if (!await roomsAction(() => api("POST", "api/teacher/rooms", { name }), "room-new-error")) return;
  $("room-new-name").value = "";
  $("room-form").hidePopover();
  ui.toast(`Dodano pokój: ${name.trim()}`, "success");
});

async function renameRoom(r) {
  const name = await ui.prompt(`Nowa nazwa pokoju „${r.name}”\nKod ${r.code} i zapisy się nie zmienią.`, r.name);
  if (name === null || name.trim() === r.name) return;
  await roomsAction(() => api("PUT", `api/teacher/rooms/${encodeURIComponent(r.code)}`, { name }));
}

async function deleteRoom(r) {
  if (!await ui.confirm(`Usunąć pokój „${r.name}” (${r.code})?\nZniknie z listy razem ze swoimi klasami, a link dla uczniów przestanie działać. Wejścia Zamka otwarte dla tych klas zostaną zamknięte. Klasy i zapisy lekcji zostają na dysku – administrator może przywrócić pokój w pliku pokoje.json.`, { yes: "Usuń pokój", danger: true })) return;
  await roomsAction(() => api("DELETE", `api/teacher/rooms/${encodeURIComponent(r.code)}`));
}

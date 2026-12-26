// Panel nauczyciela, aplikacja „Lekcja” – lista pokoi (#lekcja): kafelki, dodanie, zmiana nazwy, usunięcie.
import { $, el, api, setTileInfo } from "./teacher-common.js";
import { state, roomLink, roomPage, lastRoom } from "./lesson-state.js";
import { icon, copyLink } from "./lesson-ui.js";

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

  $("rooms-empty").classList.toggle("hidden", rooms.length > 0);
  $("rooms-wrap").classList.remove("hidden"); // kafelek „Nowy pokój” jest zawsze

  // Ostatnio używany pokój tej przeglądarki – na górze listy i z odznaką, żeby łatwo było do niego wrócić.
  const last = rooms.length > 1 ? lastRoom() : null;
  const ordered = last ? [...rooms].sort((a, b) => (a.code === last ? -1 : 0) - (b.code === last ? -1 : 0)) : rooms;
  $("rooms-list").replaceChildren(...ordered.map(r => roomTile(r, r.code === last)));
}

// Kafelek pokoju: nazwa, kod, stan (trwająca lekcja – zielony), link dla uczniów z kopiowaniem, akcje.
function roomTile(r, isLast) {
  const button = (content, className, onClick, label) => {
    const b = el("button", { type: "button", className, title: label ?? "" });
    if (label) b.setAttribute("aria-label", label);
    b.append(content);
    b.addEventListener("click", onClick);
    return b;
  };
  const live = r.lessonActive;
  const remove = button(icon("i-trash"), "icon-button room-delete", () => deleteRoom(r),
    live ? "Najpierw zakończ lekcję w tym pokoju" : "Usuń pokój (zapisy zostają na dysku)");
  remove.disabled = live;
  const link = roomLink(r.code);
  return el("article", { className: `room-tile${live ? " live" : ""}` },
    el("div", { className: "room-tile-head" },
      el("span", { className: `app-icon ${live ? "tone-green" : "tone-blue"}` }, icon("i-door")),
      el("code", { className: "room-tile-code", title: "Kod pokoju", textContent: r.code })),
    el("h3", { className: "room-tile-name" }, r.name,
      ...(isLast ? [el("span", { className: "badge", title: "Ostatni pokój otwarty w tej przeglądarce", textContent: "Ostatnio używany" })] : [])),
    el("span", {
      className: "room-tile-state",
      textContent: live ? (r.lesson ? `trwa: ${r.lesson.className} · ${r.lesson.topic}` : "trwa lekcja") : "wolny",
    }),
    el("div", { className: "room-tile-link" },
      el("code", { title: link }, el("bdi", { dir: "ltr", textContent: link })), // bdi: adres czytany od lewej mimo direction: rtl
      button(icon("i-copy"), "icon-button", () => copyLink(link), "Kopiuj link dla uczniów")),
    el("div", { className: "room-tile-actions" },
      button("Wejdź", live ? "grow" : "grow secondary", () => { location.hash = `#lekcja/${encodeURIComponent(r.code)}`; }),
      button(icon("i-edit"), "icon-button", () => renameRoom(r), "Zmień nazwę"),
      remove));
}

// Nazwa i kod pokoju w nagłówkach (okno startowe, ścieżka „Aplikacje › pokój”, nagłówek lekcji).
export function renderRoomBar(r) {
  $("room-name").textContent = r.name;
  $("room-code").textContent = r.code;
  $("crumb-room").textContent = r.name;
  $("session-code").textContent = r.code;
  // Linki do stron tego pokoju wpisane w teacher.html (data-page="klasy"; puste – lekcja).
  for (const link of document.querySelectorAll("a[data-page]")) link.href = roomPage(link.dataset.page, r.code);
}

// Akcja na pokojach z błędem pod listą; po udanej lista jest pobierana od nowa.
async function roomsAction(action) {
  $("rooms-error").textContent = "";
  try {
    await action();
    await loadRooms();
    return true;
  } catch (e) {
    $("rooms-error").textContent = e.message;
    return false;
  }
}

async function loadRooms() {
  renderRooms(await (await api("GET", "api/teacher/rooms")).json());
}

$("room-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  if (await roomsAction(() => api("POST", "api/teacher/rooms", { name: $("room-new-name").value }))) $("room-new-name").value = "";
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

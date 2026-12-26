// Panel nauczyciela, aplikacja „Lekcja” – karta „Klasy bez pokoju” na liście pokoi: klasy sprzed podziału na pokoje.
// Przy jednym pokoju serwer przenosi je sam; przy kilku nauczyciel wskazuje pokój dla każdej.
import { $, el, api } from "./teacher-common.js";
import { state } from "./lesson-state.js";
import { pupilsText, plural } from "./lesson-format.js";

let seq = 0;

export async function loadUnassigned() {
  const mine = ++seq;
  let list;
  try { list = await (await api("GET", "api/teacher/classes/unassigned")).json(); }
  catch { return; } // karta zostaje, jaka była
  if (mine === seq) draw(list);
}

function draw(list) {
  $("rooms-unassigned").classList.toggle("hidden", !list.length);
  const { rooms } = state;
  $("rooms-unassigned-info").textContent = rooms.length
    ? "Listy klas należą teraz do pokoi. Wskaż pokój dla każdej klasy – razem z listą przejdzie historia obecności. Do tego czasu nie da się jej używać."
    : "Listy klas należą teraz do pokoi. Dodaj pokój, a klasy przejdą do niego same.";
  $("rooms-unassigned-list").replaceChildren(...list.map(c => row(c, rooms)));
}

function row(c, rooms) {
  const sessions = c.sessions ? `${c.sessions} ${plural(c.sessions, "sesja", "sesje", "sesji")}` : "";
  const info = c.students === null ? `usunięta – tylko historia obecności (${sessions})`
    : [pupilsText(c.students), ...(sessions ? [`${sessions} w historii`] : [])].join(" · ");
  const line = el("div", { className: "door-class-row" }, el("b", { textContent: c.name }), el("span", { className: "muted", textContent: info }));
  if (!rooms.length) return line;
  const select = el("select", { className: "door-select", ariaLabel: `Pokój dla klasy ${c.name}` },
    new Option("Wybierz pokój", ""), ...rooms.map(r => new Option(r.name, r.code)));
  select.value = c.suggested ?? "";
  const move = el("button", { type: "button", textContent: "Przenieś", disabled: !select.value });
  select.addEventListener("change", () => { move.disabled = !select.value; });
  move.addEventListener("click", async () => {
    const room = rooms.find(r => r.code === select.value);
    if (!await ui.confirm(`Przenieść ${c.students === null ? "historię klasy" : "klasę"} ${c.name} do pokoju „${room.name}”?\nPóźniej nie da się jej przenieść do innego pokoju.`, { yes: "Przenieś" })) return;
    move.disabled = true;
    try {
      await api("POST", `api/teacher/classes/unassigned/${encodeURIComponent(c.id)}`, { room: room.code });
      ui.toast(`Przeniesiono: ${c.name} → ${room.name}`, "success");
    } catch (e) { ui.toast(e.message, "error"); }
    loadUnassigned();
  });
  line.append(select, move);
  return line;
}

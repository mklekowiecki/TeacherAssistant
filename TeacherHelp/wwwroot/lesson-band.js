// Panel nauczyciela, aplikacja „Lekcja” – pasek pokoju pod nagłówkiem: przełącznik pokoi, zakładki stron pokoju z tym, co na nich trwa,
// czas do dzwonka (teacher-now.js) i adres dla uczniów. Na liście pokoi zostaje z niego tytuł, czas i adres wspólny dla wszystkich pokoi.
import { $, el, allStudentBases, studentBase } from "./teacher-common.js";
import { state, currentRoom, lessonText, roomPage } from "./lesson-state.js";
import { doorState, onDoorChange, roomEntrances, enteredText } from "./teacher-door.js";
import { icon, copyLink } from "./lesson-ui.js";
import { showCode } from "./lesson-header.js";

let page = null; // zakładka: "" – lekcja, "klasy", "zamek", "nagrody"; null – lista pokoi

/** page – jak wyżej; running – widać tablicę trwającej lekcji, więc pasek ustępuje jej miejsca. */
export function showBand(nextPage, running) {
  page = nextPage;
  $("band").classList.toggle("slim", running);
  drawBand();
}

export function drawBand() {
  const room = page === null ? null : currentRoom();
  for (const id of ["band-up", "band-room", "band-tabs", "band-address-code", "band-show"]) $(id).classList.toggle("hidden", !room);
  $("band-title").classList.toggle("hidden", !!room);
  $("band-code").firstElementChild.textContent = room ? "Kod dla uczniów" : "Adres dla uczniów";
  $("band-code").lastElementChild.textContent = room?.code ?? "";
  drawAddress(room);
  if (!room) return;

  $("band-room").firstElementChild.textContent = room.name;
  $("band-room").setAttribute("aria-label", `Pokój: ${room.name}. Zmień pokój`);
  for (const link of $("band-tabs").children) {
    if (link.dataset.page === page) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  }
  drawLive(room);
}

// Co trwa na stronach pokoju: klasa lekcji, liczba klas, otwarte wejścia.
function drawLive(room) {
  const mark = (id, text, live) => {
    $(id).textContent = text;
    $(id).className = live && text ? "live" : "";
  };
  mark("tab-lekcja", room.lessonActive ? room.lesson?.className ?? "trwa" : "", true);
  const classes = doorState()?.classes.filter(c => c.room === room.code).length;
  mark("tab-klasy", classes ? String(classes) : "", false);
  mark("tab-zamek", roomEntrances(room.code).map(p => `${p.className}, ${enteredText(p)}`).join(" · "), true);
}

onDoorChange(() => { if (page !== null && currentRoom()) drawLive(currentRoom()); });

const addressPath = room => room ? `/lekcja?pokoj=${encodeURIComponent(room.code)}` : "/lekcja";

function drawAddress(room) {
  $("band-address-code").lastElementChild.textContent = room?.code ?? "";
  $("band-address-info").textContent = room ? "Adres prowadzi prosto do tego pokoju:"
    : "Uczniowie wybierają pokój z listy pokoi z trwającą lekcją. Gdy trwa tylko jedna, wchodzą od razu:";
  $("band-address-links").replaceChildren(...allStudentBases().map(base => el("code", { textContent: base + addressPath(room) })));
}

$("band-copy").addEventListener("click", () => {
  $("band-address").hidePopover();
  copyLink(studentBase() + addressPath(page === null ? null : currentRoom()));
});
$("band-show").addEventListener("click", () => { $("band-address").hidePopover(); showCode(); });

// Przełącznik prowadzi na tę samą stronę innego pokoju. Lista powstaje przy otwarciu, więc stan lekcji jest aktualny.
$("band-rooms").addEventListener("beforetoggle", ev => {
  if (ev.newState !== "open") return;
  $("band-rooms").replaceChildren(...state.rooms.map(r => {
    const link = el("a", { href: roomPage(page ?? "", r.code) }, icon("i-door"),
      el("span", {}, r.name, el("small", { className: r.lessonActive ? "live" : "", textContent: r.lessonActive ? lessonText(r) : "Wolny" })));
    if (r.code === state.room) link.setAttribute("aria-current", "true");
    return link;
  }), el("hr"), el("a", { href: "#lekcja" }, icon("i-next"), el("span", { textContent: "Wszystkie pokoje" })));
});
// Kliknięcie otwartego już pokoju nie zmienia adresu, więc listę zamykamy sami.
$("band-rooms").addEventListener("click", ev => { if (ev.target.closest("a")) $("band-rooms").hidePopover(); });

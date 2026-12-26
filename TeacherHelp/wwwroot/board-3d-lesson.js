// Trwająca lekcja w panelu nauczyciela jako tablica 3D: przykręcona wizytówka lekcji, kartki misji, karteczki z boku
// i dziennik uczniów w kołonotatniku. Scenę rysuje board-3d.js, tu jest tylko spis tego, co na niej wisi
// (HTML: #session w teacher.html, style: „tablica lekcji w 3D” w style.css).
//
// Dziennik jest inny niż reszta: jego tabela, pole szukania i listy grup zostają widocznym HTML-em położonym na stronie notatnika.
// Tekst jest wtedy ostry, a pisanie, zaznaczanie i przewijanie działają jak w zwykłej tabeli.
import { createBoard, stampOf, PIN } from "./board-3d.js";
import { scan } from "./board-3d-paint.js";

const JOURNAL = ".students-card";
const PARTS = "button, .tc-bar, .tc-lock, .tc-badge, .tc-hidden-tag";
const TILTS = [1.6, -1.3, 0.8, -1.9];       // jak --tilt kartek w style.css

const STICKERS = [
  { id: "class-bar", kind: "tape", curl: "strip", tilt: 0.3 },
  { id: "reorder-hint", kind: "tape", curl: "strip", tilt: -0.4 },
  { id: "queue", kind: "sheet", curl: "sticky", tilt: -1, pin: PIN.blue },
  { id: "hands", kind: "sheet", curl: "sticky", tilt: 1.2, pin: PIN.blue },
];

/**
 * Klucze kartek, czyli która bryła to która misja. Panel po każdej zmianie buduje kartki od nowa, a po zmianie kolejności
 * także je przenumerowuje – kartkę poznajemy więc po tytule, a gdy się zmienił, po miejscu w rzędzie.
 */
function createKeys() {
  let known = [], count = 0;                // { el, title, key } w kolejności na tablicy
  return cards => {
    const left = [...known];
    const take = test => { const i = left.findIndex(test); return i < 0 ? null : left.splice(i, 1)[0].key; };
    const next = cards.map((el, i) => ({ el, i, title: el.querySelector(".tc-title").textContent }));
    for (const card of next) card.key = take(k => k.el === card.el);
    for (const card of next) card.key ??= take(k => k.title === card.title);
    for (const card of next) card.key ??= take(k => k === known[card.i]) ?? `task-${++count}`;
    known = next;
    return next.map(card => card.key);
  };
}

function lesson({ board, place }, keysOf) {
  const items = [];
  const add = (el, look, props) => items.push({ el, look, ...place(el), tilt: 0, ...props });

  const top = board.querySelector(".lesson-top"), live = place(board.querySelector(".live-pill")), at = place(top);
  add(top, scan(top, PARTS), { key: "top", item: { kind: "plaque" }, delay: 0.1,
    lamp: { x: live.x - at.x + 13, y: live.y - at.y + board.querySelector(".live-pill").offsetHeight / 2 } });

  const cards = [...board.querySelectorAll(".task-card")], keys = keysOf(cards);
  cards.forEach((el, i) => {
    const look = scan(el, PARTS), part = selector => look.parts.find(p => p.el.matches(selector));
    const bar = part(".tc-bar"), hidden = el.matches(".hidden-task");
    add(el, look, {
      key: keys[i], item: { kind: "sheet", curl: "card", glide: true }, tilt: TILTS[i % 4], liftable: true, locked: !!part(".tc-lock"),
      pin: hidden ? PIN.locked : PIN.open, delay: 0.1 + Math.min(i, 14) * 0.035, stamp: stampOf(part(".tc-badge, .tc-hidden-tag"), true),
      bar: { ...bar, value: parseFloat(bar.el.firstElementChild.style.width) / 100 || 0 },
    });
  });

  for (const sticker of STICKERS) {
    const el = document.getElementById(sticker.id);
    if (el.offsetWidth) add(el, scan(el, PARTS), { key: sticker.id, item: sticker, tilt: sticker.tilt, pin: sticker.pin, delay: 0.25 });
  }

  // Z dziennika scena rysuje tylko stronę i przyciski filtra.
  const journal = board.querySelector(JOURNAL), page = place(journal), table = journal.querySelector(".table-wrap");
  table.classList.toggle("scrolled", table.scrollLeft > 0); // przypięta kolumna z nazwiskami zasłania to, co pod nią wjeżdża
  const parts = [...journal.querySelectorAll(".filter-pills button")].map(el => {
    const p = place(el);
    return { el, x: p.x - page.x, y: p.y - page.y, w: el.offsetWidth, h: el.offsetHeight };
  });
  add(journal, { w: journal.offsetWidth, h: journal.offsetHeight, color: getComputedStyle(board).getPropertyValue("--paper"), ops: [], parts },
    { key: "journal", item: { kind: "notebook", curl: "page" } });
  return { items };
}

/** Tablica trwającej lekcji; opcje jak w createBoard. Kamera rusza się mniej niż u ucznia – to narzędzie pracy. */
export function createLessonBoard(options) {
  const keysOf = createKeys();
  return createBoard({ ...options, collect: view => lesson(view, keysOf), live: JOURNAL,
    sway: { yaw: 3, pitch: 2 }, intro: { yaw: -15, pitch: 6, zoom: 1.12 } });
}

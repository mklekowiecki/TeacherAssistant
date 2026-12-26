// Pasek „Teraz” nad kafelkami: czas do dzwonka (schemat godzin z Dzwonka) i to, co właśnie trwa, z przejściem jednym kliknięciem.
// Ten sam czas pokazuje pasek pokoju w Lekcji (#band-bell).
import { $, el } from "./teacher-common.js";
import { icon } from "./lesson-ui.js";
import { fetchLessons, stateAt, fmtHM, pad } from "./bell-core.js";

let lessons = null; // null – schematu jeszcze nie ma albo serwer nie odpowiedział; wtedy pasek nie pokazuje czasu

const clock = date => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
const left = sec => sec > 60 ? `${Math.ceil(sec / 60)} min` : `${Math.ceil(sec)} s`;

/** Co pokazać o czasie: big – duży napis, text – pod nim, progress – 0…1 (null – bez paska). */
export function bellText(date, schedule) {
  const st = stateAt(date, schedule);
  const start = l => `do lekcji ${l.nr} · początek ${fmtHM(l.start / 60)}`;
  switch (st.kind) {
    case "lesson":
      return { big: left(st.left), text: `do dzwonka · lekcja ${st.lesson.nr}, do ${fmtHM(st.lesson.end / 60)}`, progress: st.progress };
    case "break":
      return { big: left(st.left), text: start(st.next), progress: 1 - st.left / (st.length * 60) };
    case "before":
      return st.left <= 3600
        ? { big: left(st.left), text: start(st.next), progress: null }
        : { big: clock(date), text: `lekcja ${st.next.nr} o ${fmtHM(st.next.start / 60)}`, progress: null };
    case "after": return { big: clock(date), text: "po lekcjach", progress: null };
    default: return { big: clock(date), text: "weekend", progress: null };
  }
}

function drawBell() {
  for (const id of ["now-bell", "band-bell"]) {
    $(id).classList.toggle("hidden", !lessons?.length);
    if (lessons?.length) fillBell($(id), bellText(new Date(), lessons));
  }
}

function fillBell(box, { big, text, progress }) {
  const [bigNode, textNode, bar] = box.children;
  if (bigNode.textContent !== big) bigNode.textContent = big;
  if (textNode.textContent !== text) textNode.textContent = text;
  if (!bar) return; // pasek pokoju ma sam tekst
  bar.classList.toggle("hidden", progress === null);
  if (progress !== null) bar.style.setProperty("--progress", `${(progress * 100).toFixed(1)}%`);
}

setInterval(() => { if (!["now", "band"].every(id => $(id).classList.contains("hidden"))) drawBell(); }, 1000);

/** Ekran wyboru albo Lekcja właśnie się pokazały: schemat pobieramy od nowa, bo mógł się zmienić w Dzwonku albo w Zamku. */
export async function showNow() {
  drawBell();
  try { lessons = await fetchLessons(); } catch { /* zostaje poprzedni schemat */ }
  drawBell();
}

let drawn = ""; // co już widać – bez zmian nie rysujemy od nowa

/**
 * running: [{ name, text, href, icon() }]. ready – wszystkie aplikacje podały stan (wcześniej nie twierdzimy, że nic nie trwa);
 * canStart – jest kafelek Lekcji, więc można ją zaproponować.
 */
export function drawRunning(running, ready, canStart) {
  const key = JSON.stringify([running, ready, canStart]);
  if (key === drawn) return;
  drawn = key;
  const box = $("now-running");
  const focused = box.contains(document.activeElement) ? document.activeElement.getAttribute("href") : null;
  const link = (href, image, ...content) => el("a", { href }, image, ...content, icon("i-next"));
  box.replaceChildren(...(running.length
    ? running.map(r => link(r.href, r.icon(), el("span", {}, el("b", { textContent: r.name }), el("small", { textContent: r.text }))))
    : !ready ? []
      : [el("p", { textContent: "Nic teraz nie trwa." }), ...(canStart ? [link("#lekcja", icon("i-lekcja"), "Zacznij lekcję")] : [])]));
  box.classList.toggle("idle", !running.length);
  if (focused) [...box.children].find(a => a.getAttribute("href") === focused)?.focus();
}

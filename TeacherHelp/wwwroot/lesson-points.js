// Panel nauczyciela, aplikacja „Lekcja” – widok „Punkty” na stronie „Nagrody” (#lekcja/<kod>/nagrody/punkty): punkty uczniów klasy
// razem, za zadania i za pomoc, z lekcji w wybranym okresie. Klasę wybiera strona (lesson-awards.js), liczy serwer.
import { $, el, api, emptyRow } from "./teacher-common.js";
import { roomApi } from "./lesson-state.js";
import { avatar, fillPicker } from "./lesson-ui.js";
import { plural } from "./lesson-format.js";

const CUSTOM = "wybrane";
const PERIODS = [["tydzien", "Ten tydzień"], ["miesiac", "Ten miesiąc"], ["poprzedni", "Poprzedni miesiąc"], ["rok", "Ten rok szkolny"], [CUSTOM, "Wybrane dni"]];
// Kolumny punktów (nagłówek = przycisk sortowania od największych) i to, za ile czego są: [pole z liczbą, odmiana].
const COLUMNS = [["total"], ["taskPoints", "taskCount", ["zadanie", "zadania", "zadań"]], ["helpPoints", "helpCount", ["pomoc", "pomoce", "pomocy"]]];

let period = "rok";
let days = { from: "", to: "" }; // wybrane dni „RRRR-MM-DD”; puste = bez ograniczenia z tej strony
let sort = null; // pole punktów z COLUMNS albo null – kolejność z listy klasy
let shown = null; // { cls, onOpen } – klasa na ekranie i co robi kliknięcie ucznia
let report = null; // zestawienie z serwera: { lessons, unreadable, students, others }
let seq = 0; // spóźnione odpowiedzi pomijamy

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function range() {
  if (period === CUSTOM) return days;
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const between = (from, to) => ({ from: iso(from), to: iso(to) });
  if (period === "tydzien") {
    const monday = now.getDate() - (now.getDay() + 6) % 7;
    return between(new Date(y, m, monday), new Date(y, m, monday + 6));
  }
  if (period === "miesiac") return between(new Date(y, m, 1), new Date(y, m + 1, 0));
  if (period === "poprzedni") return between(new Date(y, m - 1, 1), new Date(y, m, 0));
  const start = m >= 8 ? y : y - 1; // rok szkolny od 1 września, jak ClassAwards.SchoolYear
  return between(new Date(start, 8, 1), new Date(start + 1, 7, 31));
}

/** Pokazuje punkty klasy { id, name }; onOpen(id ucznia) – po kliknięciu nazwiska. */
export async function showPoints(cls, onOpen) {
  if (shown?.cls.id !== cls.id) clear();
  shown = { cls, onOpen };
  const mine = ++seq;
  const { from, to } = days = range();
  fillPicker($("points-period"), PERIODS, period);
  $("points-from").value = from;
  $("points-to").value = to;
  $("points-error").textContent = "";
  const query = new URLSearchParams(Object.entries({ from, to }).filter(([, day]) => day));
  try {
    const next = await (await api("GET", `${roomApi()}/classes/${encodeURIComponent(cls.id)}/points?${query}`)).json();
    if (mine !== seq) return;
    report = next;
    render();
  } catch (e) {
    if (mine !== seq) return;
    clear(); // liczby z poprzedniego okresu wyglądałyby jak wynik dla nowego
    $("points-error").textContent = e.message;
  }
}

function clear() {
  report = null;
  $("points-summary").textContent = "";
  $("points-table").classList.add("hidden");
}

const reload = () => showPoints(shown.cls, shown.onOpen);

function render() {
  $("points-table").classList.remove("hidden");
  $("points-summary").textContent = `Lekcje w tym okresie: ${report.lessons}`
    + (report.unreadable ? ` · Uszkodzone zapisy w pokoju: ${report.unreadable} – ich punktów tu nie ma` : "");
  for (const button of $("points-table").querySelectorAll("th button")) {
    const key = button.dataset.sort || null;
    if (key === sort) button.parentElement.setAttribute("aria-sort", key ? "descending" : "other");
    else button.parentElement.removeAttribute("aria-sort");
  }
  // Liczba zadań i pomocy obok punktów tylko wtedy, gdy mówi coś więcej niż one (inna punktacja niż po 1).
  const everyone = [...report.students, ...report.others].map(s => s.points);
  const counted = COLUMNS.filter(([points, count]) => count && everyone.some(p => p[points] !== p[count])).map(([points]) => points);
  const studentRow = s => pointsRow(s, counted);
  $("points-students").replaceChildren(...(!report.lessons
    ? [emptyRow(4, { icon: "📅", title: "W tym okresie nie ma lekcji tej klasy", text: "Wybierz inny okres albo zacznij lekcję z tą klasą." })]
    : report.students.length ? sorted(report.students).map(studentRow)
      : [emptyRow(4, { icon: "👩‍🎓", title: "Ta klasa nie ma uczniów", text: "Dopisz ich na stronie „Klasy”." })]));
  $("points-others").classList.toggle("hidden", !report.others.length);
  $("points-others").replaceChildren($("points-others").firstElementChild, ...sorted(report.others).map(studentRow));
}

// Przy równych punktach zostaje kolejność z listy (sortowanie jest stabilne).
const sorted = list => sort ? list.toSorted((a, b) => b.points[sort] - a.points[sort]) : list;

function pointsRow(s, counted) {
  const name = s.id ? el("button", { type: "button", className: "awards-name", title: "Zobacz nagrody ucznia" }) : el("span", { className: "awards-name" });
  name.append(avatar(s), el("span", { textContent: s.name }));
  if (s.id) name.addEventListener("click", () => shown.onOpen(s.id));
  return el("tr", {}, el("th", { scope: "row" }, name), ...COLUMNS.map(([field, countField, forms]) => {
    const points = s.points[field], count = s.points[countField];
    return el("td", { className: points || count ? "" : "none" }, el("b", { textContent: points }),
      ...(counted.includes(field) && count ? [" ", el("small", { textContent: `${count} ${plural(count, ...forms)}` })] : []));
  }));
}

$("points-period").addEventListener("change", () => {
  period = $("points-period").value;
  if (period === CUSTOM) $("points-from").focus(); // zostają dotychczasowe dni – do poprawienia
  reload();
});
for (const id of ["points-from", "points-to"]) $(id).addEventListener("change", () => {
  period = CUSTOM;
  days = { from: $("points-from").value, to: $("points-to").value };
  reload();
});
for (const button of $("points-table").querySelectorAll("th button"))
  button.addEventListener("click", () => { sort = button.dataset.sort || null; render(); });

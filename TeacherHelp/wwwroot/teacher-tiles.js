// Ekran wyboru: kafelki, wyszukiwarka i lista przedmiotów z kafelki.json (GET /api/teacher/tiles).
// Menu kafelka i dymek z pełnym opisem to mechanizmy przeglądarki (Popover API, interestfor): to ona je pozycjonuje
// i zamyka. Dymek mają tylko przeglądarki, które znają interestfor – ten sam opis jest zawsze w menu.
import { $, el, emptyState, studentBase, tileInfo, setTileInfoHandler } from "./teacher-common.js";
import { icon, copyLink } from "./lesson-ui.js";
import { drawRunning } from "./teacher-now.js";

const SUBJECT_KEY = "teacherhelp.subject";
const PINS_KEY = "teacherhelp.pins"; // adresy przypiętych kafelków
const ALL = "wszystkie";
const HINTS = "interestForElement" in HTMLAnchorElement.prototype;

const normalize = name => name.trim().toLocaleLowerCase("pl");
const capitalize = name => name.charAt(0).toLocaleUpperCase("pl") + name.slice(1);
// Do szukania: bez wielkości liter i polskich znaków („krzyzowki” znajdzie „krzyżówki”).
const plain = text => text.toLocaleLowerCase("pl").replaceAll("ł", "l").normalize("NFD").replace(/\p{M}/gu, "");

let subject = ALL;
let pins = [];
try {
  subject = localStorage.getItem(SUBJECT_KEY) || ALL;
  const saved = JSON.parse(localStorage.getItem(PINS_KEY));
  if (Array.isArray(saved)) pins = saved;
} catch { /* bez zapamiętanych ustawień */ }
function save(key, value) { try { localStorage.setItem(key, value); } catch { /* bez zapamiętywania */ } }

let groups = []; // grupy z pliku
let tiles = [];  // kafelki z pliku + { app, subjects, words, node, text, state, pin, more }
let ready = false; // wszystkie aplikacje podały już swój stan

// „ikona”: plik z wwwroot (frog.svg) albo nazwa symbolu z teacher.html (#i-…); nieznana lub brak – globus.
function tileIcon(tile) {
  if (tile.ikona?.includes(".")) return el("img", { src: tile.ikona, alt: "" });
  return icon(tile.ikona && $(`i-${tile.ikona}`) ? `i-${tile.ikona}` : "i-globe");
}

// Kafelek powstaje raz; filtrowanie i przypinanie tylko przenosi go między grupami.
function buildTile(tile, pathOf) {
  const app = tile.adres.startsWith("#") ? tile.adres.slice(1) : null;
  const external = /^https?:/i.test(tile.adres);
  const subjects = (tile.przedmioty ?? []).map(normalize);
  const full = tile.opis ?? tile.skrot ?? "";
  const t = { ...tile, app, subjects, words: plain([tile.nazwa, full, tile.skrot ?? "", ...subjects].join(" ")) };

  const link = el("a", { className: "home-link", href: tile.adres, textContent: tile.nazwa });
  // Aplikacje z panelu (#…) zostają w tej karcie, reszta otwiera się obok – panel nie znika w trakcie lekcji.
  if (!app) {
    link.target = "_blank";
    link.rel = external ? "noopener noreferrer" : "noopener";
    link.append(el("span", { className: "sr-only", textContent: " (nowa karta)" }));
  }

  t.text = el("p", { className: "home-text" });
  t.state = el("p", { className: "home-note" });
  t.pin = el("button", { type: "button" });
  t.pin.addEventListener("click", () => togglePin(t));
  const menu = el("div", { className: "pop home-menu", popover: "auto" },
    ...(full ? [el("p", { textContent: full })] : []),
    ...(external ? [el("p", { className: "home-note", textContent: new URL(tile.adres).hostname.replace(/^www\./, "") })] : []),
    ...(tile.uwagi ? [el("p", { className: "home-note", textContent: tile.uwagi })] : []),
    t.state, t.pin);
  if (app) {
    const copy = el("button", { type: "button" }, icon("i-copy"), "Kopiuj adres dla uczniów");
    copy.addEventListener("click", () => { menu.hidePopover(); copyLink(studentBase() + pathOf(app)); });
    // Sam adres też widać: do przepisania na tablicę albo gdy przeglądarka nie pozwoli kopiować.
    const address = el("p", { className: "home-note home-address" });
    menu.addEventListener("beforetoggle", () => { address.textContent = studentBase() + pathOf(app); });
    menu.append(copy, address);
  }
  t.more = el("button", { type: "button", className: "home-more", title: "Więcej", popoverTargetElement: menu }, icon("i-more"));
  t.more.setAttribute("aria-label", `Więcej: ${tile.nazwa}`);

  t.node = el("div", { className: "home-tile" },
    el("span", { className: `home-icon fill-${tile.kolor ?? "blue"}${tile.ikona?.includes(".") ? " picture" : ""}`, ariaHidden: "true" },
      tileIcon(tile), ...(app ? [] : [el("span", { className: "home-new-tab" }, icon("i-external"))])),
    link, t.more, menu, t.text);
  if (HINTS && full) {
    const hint = el("div", { className: "pop home-hint", popover: "hint" }, el("p", { textContent: full }),
      ...(subjects.length ? [el("p", { className: "home-note", textContent: subjects.map(capitalize).join(", ") })] : []));
    link.interestForElement = hint;
    t.node.append(hint);
  }
  showInfo(t);
  return t;
}

// Na kafelku stan widać tylko wtedy, gdy coś trwa; „Brak gry” czy „Pokoje: 3” są w menu.
function showInfo(t) {
  const info = t.app ? tileInfo(t.app) : null;
  t.text.textContent = info?.live ? info.text : t.skrot ?? t.opis ?? "";
  t.text.classList.toggle("live", !!info?.live);
  t.state.textContent = info && !info.live ? info.text : "";
}

function showRunning() {
  drawRunning(tiles.flatMap(t => {
    const info = t.app ? tileInfo(t.app) : null;
    return (info?.running ?? []).map(r => ({ ...r, name: t.nazwa, icon: () => tileIcon(t) }));
  }), ready, tiles.some(t => t.app === "lekcja"));
}

setTileInfoHandler(app => {
  const t = tiles.find(x => x.app === app);
  if (!t) return; // kafelka nie ma w kafelki.json
  showInfo(t);
  showRunning();
});

/** Po połączeniu ze wszystkimi hubami: dopiero wtedy pasek „Teraz” może powiedzieć, że nic nie trwa. */
export function setTilesReady(value) {
  ready = value;
  showRunning();
}

function togglePin(t) {
  t.more.popoverTargetElement?.hidePopover();
  const pinned = pins.includes(t.adres);
  pins = pinned ? pins.filter(a => a !== t.adres) : [...pins, t.adres];
  save(PINS_KEY, JSON.stringify(pins));
  draw();
  t.more.focus(); // kafelek zmienił miejsce – klawiatura idzie za nim
  ui.toast(pinned ? `Odpięto: ${t.nazwa}` : `Przypięto na górze: ${t.nazwa}`, "success");
}

function renderSubjects() {
  const names = [...new Set(tiles.flatMap(t => t.subjects))].sort((a, b) => a.localeCompare(b, "pl"));
  if (!names.includes(subject)) subject = ALL;
  const select = $("tile-subject");
  const option = (value, name, count) => el("option", { value }, el("span", { textContent: name }), " ", el("span", { className: "count", textContent: count }));
  select.replaceChildren(
    // Własny wygląd listy (appearance: base-select w teacher-home.css); inne przeglądarki pokazują zwykłą listę.
    ...(CSS.supports("appearance", "base-select") ? [el("button", {}, el("selectedcontent"))] : []),
    option(ALL, "Wszystkie przedmioty", tiles.length),
    ...names.map(n => option(n, capitalize(n), tiles.filter(t => t.subjects.includes(n)).length)));
  select.value = subject;
  select.classList.toggle("hidden", names.length === 0);
}

const pinnedFirst = list => [...list.filter(t => pins.includes(t.adres)), ...list.filter(t => !pins.includes(t.adres))];

// Kafelek bez przedmiotów pasuje do każdego: przy wybranym przedmiocie jest pod spodem, w osobnej grupie.
function draw() {
  const query = $("tile-search").value.trim();
  const words = plain(query).split(/\s+/).filter(Boolean);
  const found = tiles.filter(t => words.every(w => t.words.includes(w))
    && (subject === ALL || !t.subjects.length || t.subjects.includes(subject)));

  const sections = words.length ? [["Wyniki", pinnedFirst(found)]]
    : subject !== ALL ? [
      [capitalize(subject), pinnedFirst(found.filter(t => t.subjects.length))],
      ["Do każdego przedmiotu", pinnedFirst(found.filter(t => !t.subjects.length))],
    ] : [
      ["Przypięte", found.filter(t => pins.includes(t.adres))],
      ...groups.map(g => [g.nazwa, found.filter(t => t.grupa === g.id && !pins.includes(t.adres))]),
    ];

  for (const t of found) t.pin.replaceChildren(icon("i-pin"), pins.includes(t.adres) ? "Odepnij" : "Przypnij na górze");
  $("tile-groups").replaceChildren(...sections.filter(([, list]) => list.length).map(([name, list]) =>
    el("section", { className: "home-group", ariaLabel: name },
      el("h3", { textContent: name }),
      el("div", { className: "home-grid" }, ...list.map(t => t.node)))));
  if (!found.length && tiles.length) $("tile-groups").append(nothingFound(query));
  $("tiles-count").textContent = words.length ? `Znalezione: ${found.length}` : "";
}

function nothingFound(query) {
  const action = el("button", { type: "button", className: "secondary", textContent: subject === ALL ? "Wyczyść szukanie" : "Szukaj we wszystkich przedmiotach" });
  action.addEventListener("click", () => {
    if (subject === ALL) $("tile-search").value = "";
    else setSubject(ALL);
    draw();
    $("tile-search").focus();
  });
  return emptyState({ icon: "🔍", title: `Nic nie pasuje do „${query}”${subject === ALL ? "" : ` (przedmiot: ${subject})`}`, action });
}

/** Wyjście z ekranu wyboru: po powrocie znów widać wszystkie kafelki, a nie wynik ostatniego szukania. */
export function resetSearch() {
  if (!$("tile-search").value) return;
  $("tile-search").value = "";
  draw();
}

function setSubject(value) {
  subject = $("tile-subject").value = value;
  save(SUBJECT_KEY, value);
}

$("tile-subject").addEventListener("change", ev => { setSubject(ev.target.value); draw(); });
$("tile-search").addEventListener("input", draw);
// Enter otwiera pierwszy wynik.
$("tile-search").addEventListener("keydown", ev => {
  if (ev.key === "Enter" && !ev.isComposing && ev.target.value.trim()) $("tile-groups").querySelector(".home-link")?.click();
});
// „/” – szukaj aplikacji (gdy widać kafelki i nic innego nie jest otwarte).
document.addEventListener("keydown", ev => {
  if (ev.key !== "/" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (ev.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
  if ($("launcher").classList.contains("hidden")) return;
  ev.preventDefault();
  $("tile-search").focus();
});

// apps – aplikacje, które panel potrafi otworzyć; kafelek „#literówka” prowadziłby donikąd, więc mówimy o nim wprost.
// pathOf(app) – adres strony uczniów tej aplikacji.
export async function loadTiles(apps, pathOf) {
  let result;
  try {
    const res = await fetch("api/teacher/tiles");
    if (!res.ok) throw new Error(String(res.status));
    result = await res.json();
  } catch {
    $("tiles-error").textContent = "Nie udało się wczytać listy kafelków. Odśwież stronę.";
    return;
  }
  const { grupy, kafelki } = result.list;
  const unknown = kafelki.filter(t => t.adres.startsWith("#") && !apps.includes(t.adres.slice(1)));
  $("tiles-error").textContent = [result.error,
    unknown.length ? `Pominięte kafelki z nieznaną aplikacją: ${unknown.map(t => `${t.nazwa} (${t.adres})`).join(", ")}.` : ""].filter(Boolean).join(" ");

  groups = grupy;
  tiles = kafelki.filter(t => !unknown.includes(t)).map(t => buildTile(t, pathOf));
  renderSubjects();
  draw();
  showRunning();
}

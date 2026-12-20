// Ekran wyboru: grupy, kafelki i filtr przedmiotów budowane z kafelki.json (GET /api/teacher/tiles).
import { $, el } from "./teacher-common.js";

const SUBJECT_KEY = "teacherhelp.subject";
const ALL = "wszystkie";
let subject = ALL;
try { subject = localStorage.getItem(SUBJECT_KEY) || ALL; } catch { /* domyślnie wszystkie */ }

const normalize = name => name.trim().toLocaleLowerCase("pl");
const capitalize = name => name.charAt(0).toLocaleUpperCase("pl") + name.slice(1);
const isExternal = address => /^https?:/i.test(address);

// „ikona”: plik z wwwroot (frog.svg) albo nazwa symbolu z teacher.html (#i-…); nieznana lub brak – globus.
function tileIcon(tile) {
  const box = el("span", { className: `app-icon tone-${tile.kolor ?? "blue"}`, ariaHidden: "true" });
  if (tile.ikona?.includes(".")) {
    box.append(el("img", { src: tile.ikona, alt: "" }));
    return box;
  }
  const id = tile.ikona && document.getElementById(`i-${tile.ikona}`) ? `i-${tile.ikona}` : "i-globe";
  const ns = "http://www.w3.org/2000/svg";
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", `#${id}`);
  const svg = document.createElementNS(ns, "svg");
  svg.append(use);
  box.append(svg);
  return box;
}

function renderTile(tile) {
  const subjects = (tile.przedmioty ?? []).map(normalize);
  const external = isExternal(tile.adres);
  const link = el("a", { className: "app-tile", href: tile.adres });
  link.dataset.subjects = JSON.stringify(subjects);
  // Aplikacje z panelu (#…) zostają w tej karcie, reszta otwiera się obok – panel nie znika w trakcie lekcji.
  if (!tile.adres.startsWith("#")) {
    link.target = "_blank";
    link.rel = external ? "noopener noreferrer" : "noopener";
  }
  link.append(tileIcon(tile), el("span", { className: "app-name", textContent: tile.nazwa }));
  if (subjects.length)
    link.append(el("span", { className: "app-tags" }, ...subjects.map(s => el("span", { className: "app-tag", textContent: capitalize(s) }))));
  link.append(el("span", { className: "app-desc", textContent: tile.opis ?? "" }));
  if (external)
    link.append(el("span", { className: "app-site", textContent: `↗ ${new URL(tile.adres).hostname.replace(/^www\./, "")}`, title: "Strona zewnętrzna – otwiera się w nowej karcie" }));
  const info = el("span", { className: "app-info", textContent: tile.uwagi ?? "" });
  if (tile.adres.startsWith("#")) info.id = `tile-info-${tile.adres.slice(1)}`; // tu aplikacja wpisuje swój stan (setTileInfo)
  link.append(info);
  return link;
}

function renderFilter(tiles) {
  const names = [...new Set(tiles.flatMap(t => (t.przedmioty ?? []).map(normalize)))].sort((a, b) => a.localeCompare(b, "pl"));
  if (!names.includes(subject)) subject = ALL;
  $("subject-filter").replaceChildren(...[ALL, ...names].map(name => {
    const btn = el("button", { type: "button", textContent: name === ALL ? "Wszystkie przedmioty" : capitalize(name) });
    btn.dataset.subject = name;
    return btn;
  }));
  $("subject-filter").classList.toggle("hidden", names.length === 0);
}

// Kafelek bez przedmiotów pasuje do każdego, więc zawsze zostaje widoczny.
function applyFilter() {
  for (const btn of $("subject-filter").querySelectorAll("button"))
    btn.setAttribute("aria-pressed", String(btn.dataset.subject === subject));
  for (const group of $("tile-groups").querySelectorAll(".app-category")) {
    let visible = 0;
    for (const tile of group.querySelectorAll(".app-tile")) {
      const subjects = JSON.parse(tile.dataset.subjects);
      const show = subject === ALL || subjects.length === 0 || subjects.includes(subject);
      tile.classList.toggle("hidden", !show);
      if (show) visible++;
    }
    group.classList.toggle("hidden", visible === 0);
  }
}

$("subject-filter").addEventListener("click", ev => {
  const value = ev.target.closest("button")?.dataset.subject;
  if (!value) return;
  subject = value;
  applyFilter();
  try { localStorage.setItem(SUBJECT_KEY, value); } catch { /* bez zapamiętywania */ }
});

// apps – aplikacje, które panel potrafi otworzyć; kafelek „#literówka” prowadziłby donikąd, więc mówimy o nim wprost.
export async function loadTiles(apps) {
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
  const tiles = kafelki.filter(t => !unknown.includes(t));
  $("tiles-error").textContent = [result.error,
    unknown.length ? `Pominięte kafelki z nieznaną aplikacją: ${unknown.map(t => `${t.nazwa} (${t.adres})`).join(", ")}.` : ""].filter(Boolean).join(" ");

  renderFilter(tiles);
  $("tile-groups").replaceChildren(...grupy
    .map(g => ({ ...g, tiles: tiles.filter(t => t.grupa === g.id) }))
    .filter(g => g.tiles.length)
    .map(g => el("section", { className: "app-category", ariaLabel: g.nazwa },
      el("h3", { className: "category-title", textContent: g.nazwa }),
      el("nav", { className: "app-tiles", ariaLabel: g.nazwa }, ...g.tiles.map(renderTile)))));
  applyFilter();
}

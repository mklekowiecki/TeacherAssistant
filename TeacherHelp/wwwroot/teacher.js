// Panel nauczyciela: wspólne logowanie, wybór aplikacji (kafelki) i przełączanie między nimi.
// Aplikacja jest wybierana adresem (#lekcja, #ankieta, #obwod, #mbot, #kaprekar, #liczymy, #budzet, #wyscig, #szachy, #zamek), więc działa „Wstecz” i odświeżenie strony.
// Lekcja ma pokoje: #lekcja to lista pokoi, #lekcja/<kod> – lekcja w pokoju. Szachy: #szachy/<id> – edycja zestawu figur.
// Po zalogowaniu wszystkie huby są połączone naraz – kafelki pokazują na żywo stan lekcji i ankiety.
import { $, setUnauthorizedHandler, setStatusError, resetStatus, setStudentBases, setAddressHandler } from "./teacher-common.js";
import * as lesson from "./teacher-lesson.js";
import * as survey from "./teacher-survey.js";
import * as budget from "./teacher-budget.js";
import * as chess from "./teacher-chess.js";
import * as door from "./teacher-door.js";

const APPS = {
  lekcja: { section: "app-lesson", title: "Lekcja", path: "/lekcja", module: lesson },
  ankieta: { section: "app-survey", title: "Co kumam?", path: "/ankieta", module: survey },
  obwod: { section: "app-circuit", title: "Obwód elektryczny", path: "/obwod" },
  mbot: { section: "app-mbot", title: "mBot2 – Python", path: "/mbot" },
  kaprekar: { section: "app-kaprekar", title: "Stała Kaprekara", path: "/kaprekar" },
  liczymy: { section: "app-liczymy", title: "Liczymy z gwiazdkami", path: "/liczymy" },
  budzet: { section: "app-budget", title: "Budżet domowy", path: "/budzet", module: budget },
  wyscig: { section: "app-race", title: "Wyścig do 60", path: "/wyscig" },
  szachy: { section: "app-chess", title: "Szachy 3D", path: "/szachy", module: chess },
  zamek: { section: "app-door", title: "Zamek szyfrowy", path: "/zamek", module: door },
};
const SECTIONS = ["login", "launcher", ...Object.values(APPS).map(a => a.section)];

let loggedIn = false;
let addresses = [];

function currentApp() {
  return loggedIn ? APPS[location.hash.slice(1).split("/")[0]] : null;
}

function route() {
  const app = currentApp();
  const sub = location.hash.slice(1).split("/").slice(1).join("/");
  const section = !loggedIn ? "login" : app ? app.section : "launcher";
  for (const id of SECTIONS) $(id).classList.toggle("hidden", id !== section);
  $("app-bar").classList.toggle("hidden", !app);
  $("logout").classList.toggle("hidden", !loggedIn);
  document.title = app ? `${app.title} – nauczyciel` : "Lekcja Informatyki – nauczyciel";
  if (!app) return;
  $("app-title").textContent = app.title;
  renderAddress(app);
  app.module?.onShow?.(decodeURIComponent(sub) || null);
}

// Adresy dla uczniów: z serwera (adresy kart sieciowych), bo nauczyciel zwykle jest na localhost.
function renderAddress(app) {
  const bases = addresses.length ? addresses : [location.origin];
  $("app-address").replaceChildren(...bases.map(base => {
    const url = base + (app.module?.addressPath?.() ?? app.path);
    return Object.assign(document.createElement("code"), { textContent: url });
  }));
}

async function loadAddresses() {
  try {
    const res = await fetch("api/teacher/addresses");
    if (res.ok) addresses = await res.json();
  } catch { /* zostaje adres z paska */ }
  setStudentBases(addresses);
  const app = currentApp();
  if (app) renderAddress(app);
  lesson.onAddresses();
}

async function enter() {
  loggedIn = true;
  route();
  // Najpierw adresy dla uczniów – tabele bez uczniów pokazują je w stanie pustym.
  await loadAddresses();
  await Promise.all([lesson.start(), survey.start(), budget.start(), chess.start(), door.start()]).catch(e => setStatusError(e.message));
}

async function leave() {
  loggedIn = false;
  await Promise.all([lesson.stop(), survey.stop(), budget.stop(), chess.stop(), door.stop()]);
  resetStatus();
  route();
}

// Dwa niezależne filtry na ekranie wyboru – oba zapamiętane w przeglądarce:
// rodzaj (Wszystkie / Narzędzia / Gry / Inne) i przedmiot (jeden naraz).
// Kafelek bez data-subjects pasuje do każdego przedmiotu, więc zawsze zostaje widoczny.
const FILTER_KEY = "teacherhelp.category";
const SUBJECT_KEY = "teacherhelp.subject";
const filters = { category: "wszystkie", subject: "wszystkie" };
const tileSubjects = tile => (tile.dataset.subjects || "").split(/\s+/).filter(Boolean);

function applyFilters() {
  for (const btn of $("category-filter").querySelectorAll("button"))
    btn.setAttribute("aria-pressed", String(btn.dataset.filter === filters.category));
  for (const btn of $("subject-filter").querySelectorAll("button"))
    btn.setAttribute("aria-pressed", String(btn.dataset.subject === filters.subject));
  for (const cat of document.querySelectorAll(".app-category")) {
    let visible = 0;
    for (const tile of cat.querySelectorAll(".app-tile")) {
      const subjects = tileSubjects(tile);
      const show = filters.subject === "wszystkie" || subjects.length === 0 || subjects.includes(filters.subject);
      tile.classList.toggle("hidden", !show);
      if (show) visible++;
    }
    const categoryOk = filters.category === "wszystkie" || cat.dataset.category === filters.category;
    cat.classList.toggle("hidden", !categoryOk || visible === 0);
  }
  $("filter-empty").classList.toggle("hidden", !!document.querySelector(".app-category:not(.hidden)"));
}

function bindFilter(groupId, attr, key, storageKey) {
  $(groupId).addEventListener("click", ev => {
    const value = ev.target.closest("button")?.dataset[attr];
    if (!value) return;
    filters[key] = value;
    applyFilters();
    try { localStorage.setItem(storageKey, value); } catch { /* bez zapamiętywania */ }
  });
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved && $(groupId).querySelector(`[data-${attr}="${saved}"]`)) filters[key] = saved;
  } catch { /* domyślnie wszystkie */ }
}
bindFilter("category-filter", "filter", "category", FILTER_KEY);
bindFilter("subject-filter", "subject", "subject", SUBJECT_KEY);

// Etykiety przedmiotów na kafelkach – nazwy wzięte z przycisków filtra, żeby nie trzymać ich w dwóch miejscach.
const subjectNames = Object.fromEntries([...$("subject-filter").querySelectorAll("button")].map(b => [b.dataset.subject, b.textContent]));
for (const tile of document.querySelectorAll(".app-tile[data-subjects]")) {
  const tags = document.createElement("span");
  tags.className = "app-tags";
  for (const s of tileSubjects(tile)) {
    const tag = document.createElement("span");
    tag.className = "app-tag";
    tag.textContent = subjectNames[s] ?? s;
    tags.append(tag);
  }
  tile.querySelector(".app-name").after(tags);
}
applyFilters();

setUnauthorizedHandler(leave);
setAddressHandler(() => { const app = currentApp(); if (app) renderAddress(app); });
addEventListener("hashchange", route);

$("login-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("login-error").textContent = "";
  const res = await fetch("api/teacher/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: $("password").value }),
  });
  if (!res.ok) {
    $("login-error").textContent = res.status === 429
      ? "Za dużo prób logowania. Spróbuj ponownie za minutę."
      : "Nieprawidłowe hasło.";
    return;
  }
  $("password").value = "";
  await enter();
});

$("logout").addEventListener("click", async () => {
  await fetch("api/teacher/logout", { method: "POST" });
  await leave();
});

(async () => {
  const me = await fetch("api/teacher/me");
  if (me.ok) await enter();
  else route();
})();

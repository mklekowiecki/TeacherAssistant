// Panel nauczyciela: wspólne logowanie, wybór aplikacji (kafelki) i przełączanie między nimi.
// Aplikacja jest wybierana adresem (#lekcja, #ankieta, #obwod, #mbot, #kaprekar, #budzet, #wyscig, #szachy, #zamek), więc działa „Wstecz” i odświeżenie strony.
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

// Filtr kategorii na ekranie wyboru (Wszystkie / Narzędzia / Gry / Inne) – zapamiętany w przeglądarce.
const FILTER_KEY = "teacherhelp.category";
function applyFilter(filter) {
  for (const btn of $("category-filter").querySelectorAll("button"))
    btn.setAttribute("aria-pressed", String(btn.dataset.filter === filter));
  for (const cat of document.querySelectorAll(".app-category"))
    cat.classList.toggle("hidden", filter !== "wszystkie" && cat.dataset.category !== filter);
}
$("category-filter").addEventListener("click", ev => {
  const filter = ev.target.closest("button")?.dataset.filter;
  if (!filter) return;
  applyFilter(filter);
  try { localStorage.setItem(FILTER_KEY, filter); } catch { /* bez zapamiętywania */ }
});
try {
  const saved = localStorage.getItem(FILTER_KEY);
  if (saved && $("category-filter").querySelector(`[data-filter="${saved}"]`)) applyFilter(saved);
} catch { /* domyślnie wszystkie */ }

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

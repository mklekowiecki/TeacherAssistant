// Panel nauczyciela: wspólne logowanie, wybór aplikacji (kafelki) i przełączanie między nimi.
// Aplikacja jest wybierana adresem (#lekcja, #ankieta, #obwod, #mbot, #kaprekar, #liczymy, #budzet, #wyscig, #szachy, #zamek, #samoocena), więc działa „Wstecz” i odświeżenie strony.
// Lekcja ma pokoje: #lekcja to lista pokoi, #lekcja/<kod> – lekcja w pokoju, #lekcja/<kod>/klasy, /zamek i /nagrody – jego strony. Szachy: #szachy/<id> – edycja zestawu figur.
// Po zalogowaniu wszystkie huby są połączone naraz – kafelki i pasek „Teraz” pokazują na żywo, co trwa.
import { $, setUnauthorizedHandler, setStatusError, resetStatus, setStudentBases, setAddressHandler, clearTileInfo } from "./teacher-common.js";
import { loadTiles, setTilesReady, resetSearch } from "./teacher-tiles.js";
import { showNow } from "./teacher-now.js";
import * as lesson from "./teacher-lesson.js";
import * as survey from "./teacher-survey.js";
import * as budget from "./teacher-budget.js";
import * as chess from "./teacher-chess.js";
import * as door from "./teacher-door.js";
import * as self from "./teacher-self.js";
import * as mbot from "./teacher-mbot.js";

const APPS = {
  lekcja: { section: "app-lesson", title: "Lekcja", path: "/lekcja", module: lesson },
  ankieta: { section: "app-survey", title: "Co kumam?", path: "/ankieta", module: survey },
  obwod: { section: "app-circuit", title: "Obwód elektryczny", path: "/obwod" },
  mbot: { section: "app-mbot", title: "mBot2 – Python", path: "/mbot", module: mbot },
  kaprekar: { section: "app-kaprekar", title: "Stała Kaprekara", path: "/kaprekar" },
  liczymy: { section: "app-liczymy", title: "Liczymy z gwiazdkami", path: "/liczymy" },
  budzet: { section: "app-budget", title: "Budżet domowy", path: "/budzet", module: budget },
  wyscig: { section: "app-race", title: "Wyścig do 60", path: "/wyscig" },
  szachy: { section: "app-chess", title: "Szachy 3D", path: "/szachy", module: chess },
  zamek: { section: "app-door", title: "Zamek szyfrowy", path: "/zamek", module: door },
  samoocena: { section: "app-self", title: "Samoocena", path: "/samoocena", module: self },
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
  const inLesson = app === APPS.lekcja; // Lekcja ma własny pasek: pokój, jego strony i kod dla uczniów (lesson-band.js)
  $("app-bar").classList.toggle("hidden", !app || inLesson);
  $("band").classList.toggle("hidden", !inLesson);
  $("now").classList.toggle("hidden", section !== "launcher");
  if (section === "launcher" || inLesson) showNow();
  if (section !== "launcher") resetSearch();
  $("logout").classList.toggle("hidden", !loggedIn);
  document.title = app ? `${app.title} – nauczyciel` : "Pomocnik nauczyciela";
  if (!app) return;
  $("app-title").textContent = app.title;
  renderAddress(app);
  app.module?.onShow?.(decodeURIComponent(sub) || null);
}

const studentPath = app => app.module?.addressPath?.() ?? app.path;

// Adresy dla uczniów: z serwera (adresy kart sieciowych), bo nauczyciel zwykle jest na localhost.
function renderAddress(app) {
  const bases = addresses.length ? addresses : [location.origin];
  $("app-address").replaceChildren(...bases.map(base => {
    const url = base + studentPath(app);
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
  // Najpierw adresy dla uczniów – tabele bez uczniów pokazują je w stanie pustym – i kafelki, na których aplikacje piszą swój stan.
  await Promise.all([loadAddresses(), loadTiles(Object.keys(APPS), id => studentPath(APPS[id]))]);
  try {
    await Promise.all([lesson.start(), survey.start(), budget.start(), chess.start(), door.start(), self.start(), mbot.start()]);
    setTilesReady(true);
  } catch (e) { setStatusError(e.message); }
}

async function leave() {
  loggedIn = false;
  await Promise.all([lesson.stop(), survey.stop(), budget.stop(), chess.stop(), door.stop(), self.stop(), mbot.stop()]);
  resetStatus();
  clearTileInfo();
  setTilesReady(false);
  route();
}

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

// Menu ustawień w nagłówku: motyw (theme.js) i wylogowanie.
$("settings").addEventListener("beforetoggle", ev => {
  if (ev.newState !== "open") return;
  for (const radio of $("settings").querySelectorAll('[name="theme"]')) radio.checked = radio.value === theme.get();
});
$("settings").addEventListener("change", ev => theme.set(ev.target.value));

$("logout").addEventListener("click", async () => {
  $("settings").hidePopover();
  await fetch("api/teacher/logout", { method: "POST" });
  await leave();
});

(async () => {
  const me = await fetch("api/teacher/me");
  if (me.ok) await enter();
  else route();
})();

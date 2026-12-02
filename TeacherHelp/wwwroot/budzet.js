"use strict";

// Gra „Budżet domowy” – strona gracza. Pokazuje tylko wylosowaną sytuację i wydarzenia odsłoniętych miesięcy;
// liczenie (saldo, stałe wydatki) uczeń robi sam w arkuszu kalkulacyjnym.

const BROWSER_KEY = "teacherHelp.budgetBrowser";
const NAME_KEY = "teacherHelp.budgetName";

function storageGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function storageSet(key, value) { try { localStorage.setItem(key, value); } catch { /* tryb prywatny */ } }

const $ = id => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// Jak w ankiecie: getRandomValues działa też po zwykłym HTTP (crypto.randomUUID wymaga HTTPS).
const browserId = storageGet(BROWSER_KEY) ?? (() => {
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
  storageSet(BROWSER_KEY, id);
  return id;
})();

const zl = n => n.toLocaleString("pl-PL") + " zł";

const MONTHS = 3;

let current = null;

const connection = new signalR.HubConnectionBuilder()
  .withUrl("hubs/budget")
  .withAutomaticReconnect({ nextRetryDelayInMilliseconds: () => 2000 })
  .build();

function show(section) {
  for (const id of ["waiting", "join", "play"]) $(id).classList.toggle("hidden", id !== section);
}

function setStatus(text, offline) {
  $("status").textContent = text;
  $("status").classList.toggle("offline", !!offline);
}

// ---- Tablica: kartka na każdy miesiąc (nieodsłonięte – zablokowane) ----
const MONTH_NAMES = ["", "wrzesień", "październik", "listopad"];
const capital = s => s[0].toUpperCase() + s.slice(1);
const familyText = p => `${p.family} (razem ${p.persons} ${p.persons < 5 ? "osoby" : "osób"})`;

// Miesiąc jest rozliczony, gdy prowadzący odsłonił następny (albo to ostatni, a gra się skończyła).
const settled = (view, n) => n < view.month || (view.state === "finished" && n === MONTHS && view.month === MONTHS);

function eventsText(n) {
  if (n === 0) return "Spokojny miesiąc";
  return n === 1 ? "📬 1 wydarzenie" : `📬 ${n} ${n < 5 ? "wydarzenia" : "wydarzeń"}`;
}

function calendarGrid(events) {
  const lit = Math.min(events, 14);
  return el("div", { className: "calendar-grid" }, ...Array.from({ length: 14 }, (_, i) =>
    el("span", { className: i < lit ? "has-event" : "" })));
}

function noteFor(number, view, previousMonth) {
  const m = view.months.find(x => x.number === number);
  const done = settled(view, number);
  const current = view.state === "playing" && number === view.month;
  const btn = el("button", { type: "button", disabled: !m,
    className: `tile calendar-tile${!m ? " calendar-locked" : ""}${current ? " calendar-current" : ""}`,
    title: m ? "Otwórz miesiąc" : "Odsłoni go prowadzący" });
  btn.append(
    el("div", { className: "calendar-rings" }, el("span", {}), el("span", {}), el("span", {})),
    el("div", { className: "calendar-head" },
      el("span", { className: "calendar-kicker", textContent: `Miesiąc ${number}` }),
      el("span", { className: "calendar-month", textContent: (m ? "" : "🔒 ") + capital(MONTH_NAMES[number]) })),
    calendarGrid(m ? m.events.length : 0),
    el("span", { className: "calendar-sub", textContent: m ? eventsText(m.events.length) : "Odsłoni go prowadzący" }));
  if (current) btn.append(el("span", { className: "calendar-sub calendar-now", textContent: "▶ Bieżący miesiąc" }));
  if (done) {
    // Pieczątka „spada”, gdy miesiąc właśnie został rozliczony (nie po odświeżeniu strony).
    const fresh = previousMonth !== null && number === previousMonth && view.month > previousMonth;
    btn.append(el("span", { className: "stamp" + (fresh ? " stamp-drop" : ""), textContent: "Rozliczony" }));
  }
  btn.addEventListener("click", () => openMonth(number));
  return el("div", { className: "tile-card" }, btn);
}

function renderProgress(view) {
  const done = [1, 2, 3].filter(n => settled(view, n)).length;
  $("progress-text").textContent = `Rozliczone ${done} z ${MONTHS}`;
  $("progress-fill").style.width = `${Math.round(100 * done / MONTHS)}%`;
  $("progress-bar").setAttribute("aria-valuenow", String(done));
  $("progress").classList.toggle("complete", done === MONTHS);
  $("plaque-hint").textContent = view.months.length
    ? "👆 Kliknij kartkę, aby zobaczyć, co wydarzyło się w tym miesiącu. Cel: dodatni wynik na koniec gry."
    : "Cel: dodatni wynik na koniec gry.";
}

// ---- Okno miesiąca ----
let viewedMonth = 0;

// Co dalej pod bieżącym miesiącem (kolejny odsłania prowadzący, każdemu osobno).
function nextText(m) {
  if (current.state !== "playing" || m.number !== current.month) return "";
  return m.number >= MONTHS
    ? "To był ostatni miesiąc. Sprawdź saldo i poczekaj na podsumowanie prowadzącego."
    : "Gdy wszystko z tego miesiąca będzie w arkuszu, zgłoś się do prowadzącego – odsłoni Ci kolejny miesiąc.";
}

let bodyKey = null; // co pokazuje kartka – bez zmian nie rysujemy jej od nowa (zostaje przewinięcie)

function fillMonth() {
  const m = current?.months.find(x => x.number === viewedMonth);
  if (!m) { $("task-view").close(); return; }
  const p = current.profile;
  $("task-view-kicker").textContent = `Miesiąc ${m.number}`;
  $("task-view-title").textContent = capital(m.name);
  $("task-view-status").classList.toggle("hidden", !settled(current, m.number));
  $("task-view-profile").textContent = `👪 ${familyText(p)} · 🏠 ${p.assets}`;
  const next = nextText(m);
  $("task-view-next").textContent = next;
  $("task-view-next").classList.toggle("hidden", !next);
  const key = JSON.stringify([current.gameId, p, m, current.months.map(x => x.number)]);
  if (key === bodyKey) return;
  bodyKey = key;

  $("task-view-tabs").replaceChildren(...current.months.map(x => {
    const active = x.number === m.number;
    const tab = el("button", { type: "button", className: active ? "active" : "", textContent: capital(x.name) });
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(active));
    tab.addEventListener("click", () => {
      viewedMonth = x.number;
      fillMonth();
      $("task-view-tabs").querySelector(".active")?.focus(); // zakładki są narysowane od nowa
    });
    return tab;
  }));
  const events = m.events.map(e => el("li", { className: "budget-event" },
    el("div", { className: "head" },
      el("strong", { textContent: e.title }),
      ...(e.choice ? [el("span", { className: "budget-tag", textContent: "Twoja decyzja" })] : [])),
    el("div", { textContent: e.text })));
  $("task-view-body").replaceChildren(
    el("ol", { className: "budget-steps" },
      el("li", { textContent: `Dodaj do arkusza zarobki: ${zl(p.income)}.` }),
      el("li", { textContent: "Odejmij stałe wydatki (rachunki, jedzenie, paliwo)." }),
      el("li", { textContent: events.length ? "Uwzględnij wydarzenia tego miesiąca:" : "W tym miesiącu nic się nie wydarzyło." })),
    ...(events.length ? [el("ul", { className: "budget-events" }, ...events)] : []));
  $("task-view-body").parentElement.scrollTop = 0;
}

function openMonth(number) {
  viewedMonth = number;
  fillMonth();
  if (!$("task-view").open) $("task-view").showModal();
}

function render(view) {
  const previousMonth = current?.gameId === view.gameId ? current.month : null;
  current = view;
  $("player").textContent = view.name ?? "";
  if (view.state !== "playing" && view.state !== "finished" && $("task-view").open) $("task-view").close();
  if (view.state === "waiting") return show("waiting");
  if (view.state === "join") {
    if (!$("name").value) $("name").value = storageGet(NAME_KEY) ?? "";
    renderReturn(view.available);
    show("join");
    return;
  }

  const p = view.profile;
  $("income").textContent = zl(p.income);
  $("family").textContent = familyText(p);
  $("assets").textContent = p.assets;
  $("finished").classList.toggle("hidden", view.state !== "finished");
  $("prepare").classList.toggle("hidden", view.months.length > 0);
  renderProgress(view);
  $("tiles").replaceChildren(...Array.from({ length: MONTHS }, (_, i) => noteFor(i + 1, view, previousMonth)));
  show("play");
  // Świeżo odsłonięty miesiąc otwiera się sam (nie po odświeżeniu strony ani po zakończeniu gry).
  if (view.state === "playing" && previousMonth !== null && view.month > previousMonth) openMonth(view.month);
  else if ($("task-view").open) fillMonth();
}

// Powrót do gry (np. wznowionej przez prowadzącego z pliku): gracze bez otwartej przeglądarki.
function renderReturn(players) {
  $("return").classList.toggle("hidden", players.length === 0);
  $("return-list").replaceChildren(...players.map(p => {
    const btn = el("button", { type: "button", className: "secondary", textContent: p.name });
    btn.addEventListener("click", () => claim(p, btn));
    return btn;
  }));
}

async function claim(player, btn) {
  if (!await ui.confirm(`Czy na pewno jesteś: ${player.name}?`, { yes: "Tak, to ja", no: "Nie" })) return;
  $("return-error").textContent = "";
  btn.disabled = true;
  try {
    const status = await connection.invoke("Claim", browserId, current.gameId, player.id);
    if (status === "NotAvailable")
      $("return-error").textContent = `${player.name} gra już na innym komputerze. Jeśli to Ty – poproś prowadzącego o odłączenie.`;
    else if (status !== "Ok") $("return-error").textContent = JOIN_ERRORS[status] ?? status;
    await refresh();
  } catch {
    $("return-error").textContent = "Brak połączenia z serwerem – spróbuj ponownie.";
  } finally {
    btn.disabled = false;
  }
}

async function refresh() {
  render(await connection.invoke("GetView", browserId));
}

const JOIN_ERRORS = {
  NotRunning: "Gra się zmieniła albo zakończyła – odśwież stronę.",
  InvalidName: "Wpisz imię i nazwisko (do 60 znaków).",
  InvalidBrowser: "Przeglądarka nie pozwala zapisać danych – poproś prowadzącego o pomoc.",
};

$("join-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("join-error").textContent = "";
  $("join-submit").disabled = true;
  const name = $("name").value.trim();
  storageSet(NAME_KEY, name);
  try {
    const status = await connection.invoke("Join", browserId, current.gameId, name);
    if (status !== "Ok") $("join-error").textContent = JOIN_ERRORS[status] ?? status;
    await refresh();
  } catch {
    $("join-error").textContent = "Brak połączenia z serwerem – spróbuj ponownie.";
  } finally {
    $("join-submit").disabled = false;
  }
});

connection.on("changed", () => refresh().catch(() => {}));
connection.onreconnecting(() => setStatus("Brak połączenia – łączę ponownie…", true));
connection.onreconnected(async () => {
  setStatus("Połączono");
  await refresh().catch(() => {});
});

async function start() {
  try {
    await connection.start();
    setStatus("Połączono");
    await refresh();
  } catch {
    setStatus("Brak połączenia – łączę ponownie…", true);
    setTimeout(start, 2000);
  }
}
start();

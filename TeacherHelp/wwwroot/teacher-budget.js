// Panel nauczyciela – gra „Budżet domowy”: start gry, odsłanianie miesięcy każdemu graczowi osobno i klucz do sprawdzania arkuszy.
import { $, el, api, errorText, unauthorized, dashboardHub, setTileInfo, studentBase, emptyRow } from "./teacher-common.js";

const MONTHS = 3;
const MONTH_NAMES = ["", "wrzesień", "październik", "listopad"];
let lastVersion = -1;
let last = null;
const expanded = new Set(); // gracze z rozwiniętą listą wydarzeń

const zl = n => n.toLocaleString("pl-PL") + " zł";

function show(section) {
  for (const id of ["budget-new", "budget-game"]) $(id).classList.toggle("hidden", id !== section);
}

const stateText = d => d.state === "Finished" ? "Gra zakończona" : "Gra trwa";
const monthText = m => m === 0 ? "nie zaczął" : MONTH_NAMES[m] + (m === MONTHS ? " ✓" : "");
const monthClass = m => m === 0 ? "stamp-todo" : m === MONTHS ? "stamp-done" : "stamp-doing";

// Kartki miesięcy nad dziennikiem: ilu graczy ma odsłonięty miesiąc i ilu jest w nim teraz.
function renderCards(d) {
  const n = d.players.length;
  $("budget-cards").replaceChildren(...Array.from({ length: MONTHS }, (_, i) => {
    const month = i + 1;
    const reached = d.players.filter(p => p.month >= month).length;
    const here = d.players.filter(p => p.month === month).length;
    const lit = Math.round(14 * (n ? reached / n : 0));
    const card = el("div", { className: "tile calendar-tile" + (reached ? "" : " calendar-locked") },
      el("div", { className: "calendar-rings" }, el("span", {}), el("span", {}), el("span", {})),
      el("div", { className: "calendar-head" },
        el("span", { className: "calendar-kicker", textContent: `Miesiąc ${month}` }),
        el("span", { className: "calendar-month", textContent: MONTH_NAMES[month] })),
      el("div", { className: "calendar-grid" }, ...Array.from({ length: 14 }, (_, j) => el("span", { className: j < lit ? "has-event" : "" }))),
      el("span", { className: "calendar-sub" }, el("b", { textContent: reached }), ` / ${n} odsłonięte`));
    if (here && d.state === "Running") card.append(el("span", { className: "calendar-sub calendar-now", textContent: `${here} teraz` }));
    return card;
  }));
}

function renderEvents(p, month) {
  return el("div", { className: "budget-key" }, ...p.months.map(m => {
    const hidden = m.number > month;
    return el("div", { className: "budget-key-month" + (hidden ? " future" : "") },
      el("h4", { textContent: `${m.number}. ${m.name}` + (hidden ? " (jeszcze ukryty)" : "") }),
      el("ul", {}, ...(m.events.length
        ? m.events.map(e => el("li", {},
            el("span", { textContent: e.title + (e.choice ? " ✋" : "") }),
            el("span", { className: "cost", textContent: e.cost })))
        : [el("li", { className: "muted", textContent: "brak wydarzeń" })])));
  }));
}

function renderPlayers(d) {
  const cols = 9;
  const rows = d.players.flatMap(p => {
    const net = p.profile.income - p.fixedCosts;
    const open = expanded.has(p.id);
    const toggle = el("button", { type: "button", className: "secondary", textContent: open ? "Ukryj" : "Wydarzenia" });
    toggle.addEventListener("click", () => {
      if (!expanded.delete(p.id)) expanded.add(p.id);
      renderPlayers(last);
    });
    const next = el("button", { type: "button", className: "budget-reveal", textContent: `Odsłoń ${MONTH_NAMES[p.month + 1] ?? ""} →`,
      title: `Odsłoń graczowi miesiąc ${p.month + 1}` });
    next.classList.toggle("hidden", d.state !== "Running" || p.month >= MONTHS);
    next.addEventListener("click", async () => {
      next.disabled = true;
      try { await api("POST", `api/teacher/budget/players/${p.id}/next`); } catch (e) { ui.toast(e.message, "error"); next.disabled = false; }
    });
    // Odłącz – gracz trafia na listę do wybrania (np. ktoś wybrał z listy nie siebie albo zmienia komputer).
    const disconnect = el("button", { type: "button", className: "secondary", textContent: "Odłącz" });
    disconnect.classList.toggle("hidden", !p.online);
    disconnect.addEventListener("click", async () => {
      try { await api("POST", `api/teacher/budget/players/${p.id}/disconnect`); } catch (e) { ui.toast(e.message, "error"); }
    });
    const remove = el("button", { type: "button", className: "danger", textContent: "Usuń" });
    remove.addEventListener("click", async () => {
      if (!await ui.confirm(`Usunąć gracza ${p.name}?\nPo ponownym dołączeniu wylosuje nową sytuację.`, { yes: "Usuń", danger: true })) return;
      try { await api("DELETE", `api/teacher/budget/players/${p.id}`); } catch (e) { ui.toast(e.message, "error"); }
    });
    const balance = el("td", { className: "num" + (p.maxBalance < 0 ? " minus" : p.minBalance < 0 ? " risky" : " plus"),
      textContent: p.minBalance === p.maxBalance ? zl(p.minBalance) : `${zl(p.minBalance)} … ${zl(p.maxBalance)}`,
      title: "Saldo po 3 miesiącach: przy najdroższych … najtańszych decyzjach" });
    const row = el("tr", {},
      el("td", {}, el("span", { className: "online-dot" + (p.online ? " on" : ""), title: p.online ? "Strona otwarta" : "Strona zamknięta" }), p.name),
      el("td", { className: "month" }, el("span", { className: `stamp ${monthClass(p.month)}`, textContent: monthText(p.month) }), next),
      el("td", { className: "num", textContent: zl(p.profile.income) }),
      el("td", { className: "text", textContent: p.profile.family }),
      el("td", { className: "text", textContent: p.profile.assets }),
      el("td", { className: "num", textContent: zl(p.fixedCosts) }),
      el("td", { className: "num", textContent: zl(net) }),
      balance,
      el("td", { className: "actions" }, toggle, disconnect, remove));
    return open ? [row, el("tr", { className: "budget-key-row" }, el("td", { colSpan: cols }, renderEvents(p, d.state === "Finished" ? MONTHS : p.month)))] : [row];
  });
  $("budget-tbody").replaceChildren(...(rows.length ? rows
    : [emptyRow(cols, { icon: "👋", title: "Nikt jeszcze nie dołączył", text: "Gracze wchodzą pod adres:", code: `${studentBase()}/budzet` })]));
}

// Autozapisy: widoczne, gdy nie trwa gra z graczami (brak gry, gra zakończona albo pusta po „Nowa gra”).
let savesShown = false;

async function renderSaves(d) {
  const visible = d.state !== "Running" || d.players.length === 0;
  $("budget-saves").classList.toggle("hidden", !visible);
  if (!visible) { savesShown = false; return; }
  if (savesShown) return;
  savesShown = true;
  let saves;
  try { saves = await (await api("GET", "api/teacher/budget/saves")).json(); } catch (e) { $("budget-saves-error").textContent = e.message; return; }
  $("budget-saves-error").textContent = "";
  const when = s => new Date(s.savedAt).toLocaleString("pl-PL", { dateStyle: "medium", timeStyle: "short" });
  $("budget-saves-list").replaceChildren(...(saves.length ? saves.map(s => {
    const restore = el("button", { type: "button", textContent: "Wznów" });
    restore.addEventListener("click", async () => {
      if (d.state === "Finished" && !await ui.confirm(`Wznowić grę z ${when(s)}?
Zakończona gra zniknie z panelu (jej autozapis zostaje).`, { yes: "Wznów" })) return;
      restore.disabled = true;
      try { await api("POST", `api/teacher/budget/saves/${encodeURIComponent(s.name)}/restore`); savesShown = false; }
      catch (e) { ui.toast(e.message, "error"); restore.disabled = false; }
    });
    const download = el("a", { className: "btn-ghost", href: `api/teacher/budget/saves/${encodeURIComponent(s.name)}`, textContent: "Pobierz CSV" });
    return el("li", {},
      el("span", {}, el("b", { textContent: when(s) }), ` · graczy: ${s.players}`),
      el("span", { className: "actions" }, download, restore));
  }) : [el("li", { className: "muted", textContent: "Brak zapisów – pojawią się, gdy ktoś dołączy do gry." })]));
}

function render(d) {
  if (d.version < lastVersion) return; // spóźniona wiadomość
  lastVersion = d.version;
  last = d;
  setTileInfo("budzet", d.state === "None" ? "Brak gry" : `${stateText(d)} · graczy: ${d.players.length}`, d.state === "Running",
    d.state === "Running" ? [{ text: `Graczy: ${d.players.length}`, href: "#budzet" }] : []);
  renderSaves(d);
  if (d.state === "None") return show("budget-new");

  const running = d.state === "Running";
  $("budget-state").textContent = stateText(d);
  $("budget-state").classList.toggle("ended", !running);
  const done = d.players.filter(p => p.month === MONTHS).length;
  $("budget-summary").textContent = `Graczy: ${d.players.length} · skończyło: ${done}`;
  $("budget-finish").classList.toggle("hidden", !running);
  $("budget-reimport").classList.toggle("hidden", running);
  $("budget-finish").classList.toggle("danger", done < d.players.length);
  $("budget-finish").classList.toggle("success", done === d.players.length);
  renderCards(d);
  renderPlayers(d);
  show("budget-game");
}

const hub = dashboardHub("hubs/budget-teacher", render);

export async function start() {
  lastVersion = -1;
  last = null;
  savesShown = false;
  await hub.start();
}

export const stop = () => hub.stop();

async function startGame() {
  try { await api("POST", "api/teacher/budget/start"); } catch (e) { ui.toast(e.message, "error"); }
}

// Wznowienie gry z pliku z „Eksport CSV” (jak przy lekcji). Zwraca komunikat błędu albo null.
async function importGame(file) {
  const form = new FormData();
  form.append("file", file);
  try {
    const res = await fetch("api/teacher/budget/import", { method: "POST", body: form });
    if (res.status === 401) { await unauthorized(); return null; }
    return res.ok ? null : await errorText(res);
  } catch (e) {
    return e.message;
  }
}

$("budget-start").addEventListener("click", startGame);

$("budget-restart").addEventListener("click", async () => {
  if (await ui.confirm("Rozpocząć nową grę?\nWszyscy gracze stracą wylosowane sytuacje i dołączą od nowa.\n"
    + "Do tej gry wrócisz z „Zapisy automatyczne” (albo z pliku „Eksport CSV”).", { yes: "Nowa gra", danger: true })) startGame();
});

$("budget-export").addEventListener("click", () => { location.href = "api/teacher/budget/export.csv"; });

$("budget-import-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("budget-import-error").textContent = "";
  const error = await importGame($("budget-import-input").files[0]);
  if (error) $("budget-import-error").textContent = error;
  else $("budget-import-input").value = "";
});

// Po zakończonej grze: wznowienie innej (albo tej samej) gry z pliku bez przechodzenia przez „Nowa gra”.
$("budget-reimport").addEventListener("click", () => $("budget-reimport-input").click());
$("budget-reimport-input").addEventListener("change", async () => {
  const input = $("budget-reimport-input");
  if (!input.files.length) return;
  const error = await importGame(input.files[0]);
  input.value = "";
  if (error) ui.toast(error, "error");
});

$("budget-finish").addEventListener("click", async () => {
  const behind = last.players.filter(p => p.month < MONTHS).length;
  if (behind && !await ui.confirm(`Zakończyć grę?\nGraczy, którzy jeszcze nie skończyli: ${behind}. Zobaczą wszystkie wydarzenia.`, { yes: "Zakończ" })) return;
  try { await api("POST", "api/teacher/budget/finish"); } catch (e) { ui.toast(e.message, "error"); }
});

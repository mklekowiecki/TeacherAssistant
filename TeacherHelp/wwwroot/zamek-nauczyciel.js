// Zamek szyfrowy – monitor nauczyciela na drugim tablecie (po drugiej stronie drzwi). Za hasłem nauczyciela.
// Domyślnie od razu widać listę osób, które jeszcze nie weszły (na żywo), a nad nią pasek ostatniej próby.
// Przycisk „Pokaż statusy” przełącza na duży kafelek: czerwony ACCESS DENIED, zielony ACCESS GRANTED, a po wybraniu
// imienia – WELCOME i imię (albo anonimowe „Powrót”, np. z toalety) i listę ostatnich prób.
// Po kilku minutach bez prób przy drzwiach (na dowolnym panelu) włącza się wygaszacz: godzina i czas do końca
// lekcji/przerwy ze wspólnego schematu Dzwonka; dotknięcie albo próba wraca do poprzedniego widoku.
// Zegar włączony przyciskiem „Zegar” jest na stałe: ani próby, ani dotknięcia go nie chowają, tylko „Wyłącz zegar”.
// Sygnał przed końcem lekcji gra w każdym widoku (ustawienia osobne od Dzwonka, na serwerze).
import { pad, fmtHM, fmtLeft, fmtDuration, defaultLessons, fetchLessons, stateAt, SOUNDS, playSound, audioReady, unlockAudio, createSignal } from "./bell-core.js";
import { fillClassSelect, byRoom } from "./class-select.js";

const PANEL_KEY = "teacherHelp.doorMonitorPanel";
const DENIED_MS = 5000;
const GRANTED_MS = 30000;
const WELCOME_MS = 6000;
const FEED_MAX = 60;

const $ = id => document.getElementById(id);
function storageGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function storageSet(key, value) { try { localStorage.setItem(key, value); } catch { /* tryb prywatny */ } }
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const clock = (d = new Date()) => d.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

let dashboard = { panels: [], classes: [] };
let panelId = storageGet(PANEL_KEY);
let hubOnline = false;
// Po każdym otwarciu monitora najpierw lista nieobecnych – statusy tylko na żądanie (przycisk).
let view = "absent"; // absent | status
let suggested = "";         // panel i klasa, którą ostatnio podpowiedzieliśmy do otwarcia
let endSnapshot = null;     // po zamknięciu wejścia: { className, absent: [...], at, closed } – lista zostaje na ekranie
let statusTimer = 0;
let statusKind = "idle";
const feed = [];            // { panelId, kind: ok|no|in, text, at }
const tasks = new Map();    // id panelu → { text, answer } – zadanie na ekranie panelu
const locks = new Map();    // id panelu → Date.now() końca kary za zbyt szybkie zgadywanie

// ---------- Sieć ----------
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) { showLogin(); throw new Error("Wymagane logowanie"); }
  if (!res.ok) throw new Error((await res.text()).replace(/^"|"$/g, "") || res.statusText);
  return res;
}

const connection = new signalR.HubConnectionBuilder()
  .withUrl("hubs/door-teacher")
  .withAutomaticReconnect({ nextRetryDelayInMilliseconds: () => 2000 })
  .build();

function applyDashboard(d) {
  dashboard = d;
  for (const p of d.panels) {
    if (p.task) tasks.set(p.id, p.task);
    else if (!p.classId) tasks.delete(p.id);
    if (p.lockSeconds > 0) locks.set(p.id, Date.now() + p.lockSeconds * 1000);
    else locks.delete(p.id);
  }
  render();
}
connection.on("dashboard", applyDashboard);
connection.on("task", (id, task) => {
  tasks.set(id, task);
  if (id !== panelId) return;
  renderTask(true);
  // Nowe zadanie po „ACCESS GRANTED” bez imienia (uczeń stuknął „Anuluj” albo minął czas) – koniec czekania.
  if (statusKind === "granted") setStatus("idle", "Czekam na ucznia…", "", "", 0);
});
connection.on("attempt", (id, ok, text) => {
  wake();
  if (id !== panelId) return;
  addFeed(ok ? "ok" : "no", text);
  if (ok) setStatus("granted", "ACCESS GRANTED", "", text + " · czeka na imię…", GRANTED_MS);
  else setStatus("denied", "ACCESS DENIED", "", text, DENIED_MS);
});
connection.on("entered", (id, label) => {
  wake();
  if (id !== panelId) return;
  addFeed("in", label);
  setStatus("welcome", "WELCOME", label, "", WELCOME_MS);
});
connection.on("returned", id => {
  wake();
  if (id !== panelId) return;
  addFeed("in", "Powrót (bez imienia)");
  setStatus("welcome", "WELCOME", "Powrót", "uczeń wrócił do klasy (np. z toalety)", WELCOME_MS);
});
connection.onreconnecting(() => { hubOnline = false; render(); });
connection.onreconnected(async () => {
  hubOnline = true;
  applyDashboard(await connection.invoke("GetDashboard"));
});
connection.onclose(() => { hubOnline = false; render(); setTimeout(startHub, 3000); });

async function startHub() {
  try {
    await connection.start();
    hubOnline = true;
    applyDashboard(await connection.invoke("GetDashboard"));
  } catch {
    hubOnline = false;
    render();
    setTimeout(startHub, 3000);
  }
}

// ---------- Logowanie ----------
function showLogin() {
  $("login").classList.remove("hidden");
  $("app").classList.add("hidden");
  $("password").focus();
}

$("login-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("login-error").textContent = "";
  const res = await fetch("api/teacher/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: $("password").value }),
  });
  if (!res.ok) {
    $("login-error").textContent = res.status === 429 ? "Za dużo prób – spróbuj za minutę." : "Nieprawidłowe hasło.";
    return;
  }
  $("password").value = "";
  enter();
});

function enter() {
  $("login").classList.add("hidden");
  $("app").classList.remove("hidden");
  wake();
  if (connection.state === signalR.HubConnectionState.Disconnected) startHub();
  refreshBell();
}

// ---------- Widok ----------
const currentPanel = () => dashboard.panels.find(p => p.id === panelId) ?? null;

function render() {
  // Wybór panelu: zapamiętany, a gdy go nie ma – pierwszy otwarty albo pierwszy w ogóle.
  if (!dashboard.panels.some(p => p.id === panelId)) {
    panelId = (dashboard.panels.find(p => p.classId) ?? dashboard.panels[0])?.id ?? null;
    if (panelId) storageSet(PANEL_KEY, panelId);
  }
  const panel = currentPanel();

  const select = $("panel-select");
  select.replaceChildren(...dashboard.panels.map(p =>
    el("option", { value: p.id, textContent: `${p.name}${p.online ? "" : " (rozłączony)"}` })));
  select.value = panelId ?? "";
  select.classList.toggle("hidden", dashboard.panels.length < 2);

  $("link-dot").classList.toggle("on", hubOnline && !!panel?.online);
  $("link-dot").title = !hubOnline ? "Brak połączenia z serwerem" : panel?.online ? "Panel przy drzwiach połączony" : "Panel przy drzwiach rozłączony";
  $("class-name").textContent = panel?.classId ? `Klasa ${panel.className}` : (panel?.name ?? "Brak paneli");

  const open = !!panel?.classId;
  // Lista po zamknięciu znika, gdy ktoś (np. z pilota) znów otworzy wejście – wraca widok na żywo.
  if (endSnapshot?.closed) {
    if (!open) endSnapshot.seenClosed = true;
    else if (endSnapshot.seenClosed) endSnapshot = null;
  }
  const present = panel?.present.length ?? 0;
  const total = present + (panel?.absent.length ?? 0);
  $("counter").textContent = open ? `${present} / ${total}` : "";
  $("tally-in").textContent = present;
  $("tally-out").textContent = panel?.absent.length ?? 0;
  $("toggle").classList.toggle("hidden", !open || !!endSnapshot);
  $("toggle").textContent = view === "status" ? "Pokaż nieobecnych" : "Pokaż statusy";

  renderTask(false);
  renderLock();
  if (endSnapshot) { renderEnd(endSnapshot); return show("end"); }
  if (!open) {
    renderClosed(panel);
    return show("closed");
  }
  if (view === "status") return show("live");
  renderEnd({ className: panel.className, absent: panel.absent, present, total, at: null, closed: null });
  show("end");
}

// Bieżące zadanie panelu: widoczne, gdy wejście jest otwarte (w obu widokach).
function renderTask(fresh) {
  const panel = currentPanel();
  const task = panel?.classId ? tasks.get(panelId) : null;
  const box = $("now");
  box.classList.toggle("hidden", !task || !!endSnapshot);
  if (!task) return;
  $("now-task").textContent = task.text;
  $("now-answer").textContent = task.answer;
  if (fresh) {
    box.classList.remove("fresh");
    void box.offsetWidth;
    box.classList.add("fresh");
  }
}

// Kara na wybranym panelu: odliczanie co sekundę, po końcu pasek znika.
let lockTimer = 0;
function renderLock() {
  clearTimeout(lockTimer);
  const until = currentPanel()?.classId ? locks.get(panelId) : null;
  const left = until ? Math.ceil((until - Date.now()) / 1000) : 0;
  $("lock").classList.toggle("hidden", left <= 0 || !!endSnapshot);
  if (left <= 0) { if (until) locks.delete(panelId); return; }
  $("lock-left").textContent = `${left} s`;
  lockTimer = setTimeout(renderLock, 1000);
}

$("lock-skip").addEventListener("click", async () => {
  const button = $("lock-skip");
  if (!panelId || button.disabled) return;
  button.disabled = true;
  try { await api("POST", `api/teacher/door/panels/${panelId}/unlock`); }
  catch (e) { $("end-note").textContent = e.message; }
  button.disabled = false;
});

function show(name) {
  for (const s of ["closed", "live", "end"]) $(`screen-${s}`).classList.toggle("hidden", s !== name);
}

function renderClosed(panel) {
  $("closed-hint").textContent = !panel
    ? "Otwórz /zamek na tablecie przy drzwiach – pojawi się tutaj."
    : !panel.online
      ? `${panel.name} jest rozłączony – wejście zadziała, gdy tablet się połączy.`
      : "Panel przy drzwiach pokazuje „Zamek nieczynny”.";
  const cls = $("class-select");
  const keep = cls.value;
  // Podpowiadamy klasę z ostatniej dzisiejszej sesji (raz po zamknięciu), żeby łatwo do niej wrócić.
  const last = `${panel?.id}:${panel?.lastClassId}`;
  const suggest = panel?.lastClassId && suggested !== last ? panel.lastClassId : keep;
  suggested = last;
  fillClassSelect(cls, byRoom(dashboard.classes), { value: suggest });
  const can = !!panel && dashboard.classes.length > 0;
  cls.classList.toggle("hidden", !can);
  $("open").classList.toggle("hidden", !can);
  if (panel && !dashboard.classes.length) $("closed-hint").textContent = "Najpierw dodaj klasę w panelu nauczyciela (Lekcja → pokój → Klasy).";
}

function setStatus(kind, big, name, text, ms) {
  clearTimeout(statusTimer);
  statusKind = kind;
  const box = $("status");
  box.className = `status ${kind}`;
  // Ponowne uruchomienie animacji błysku przy kolejnym zdarzeniu tego samego rodzaju.
  void box.offsetWidth;
  $("status-big").textContent = big;
  $("status-name").textContent = name;
  $("status-text").textContent = text;
  const mini = $("mini");
  mini.className = `mini ${kind}`;
  void mini.offsetWidth;
  $("mini-big").textContent = name ? `${big} – ${name}` : big;
  $("mini-text").textContent = text;
  if (ms) statusTimer = setTimeout(() => setStatus("idle", "Czekam na ucznia…", "", "", 0), ms);
}

function addFeed(kind, text) {
  feed.unshift({ panelId, kind, text, at: new Date() });
  feed.length = Math.min(feed.length, FEED_MAX);
  renderFeed();
}

function renderFeed() {
  const items = feed.filter(f => f.panelId === panelId);
  $("feed").replaceChildren(...(items.length
    ? items.map(f => el("li", { className: f.kind },
        el("time", { textContent: clock(f.at) }),
        el("span", { className: "mark", textContent: f.kind === "no" ? "✗" : "✓" }),
        el("span", { className: "what", textContent: f.kind === "in" ? f.text : `${f.kind === "ok" ? "kod dobry" : "błąd"}: ${f.text}` })))
    : [el("li", { className: "empty", textContent: "Jeszcze nikt nie próbował." })]));
}

// ---------- Koniec: kto nie wszedł ----------
// Lista nieobecnych: na żywo (s.at == null) albo zapamiętana przy zamknięciu wejścia.
function renderEnd(s) {
  $("end-count").textContent = s.absent.length;
  $("end-sub").textContent = s.at
    ? `Klasa ${s.className} · stan na ${clock(s.at)}`
    : `Klasa ${s.className} · weszło ${s.present} z ${s.total} · lista zmienia się na żywo`;
  $("end-list").replaceChildren(...(s.absent.length
    ? s.absent.map(a => el("li", { textContent: a.surnameFirst }))
    : [el("li", { className: "all", textContent: "Wszyscy weszli 🎉" })]));
  $("end-note").textContent = s.closed ? `Wejście zamknięte o ${clock(s.closed)} – lista zostaje na ekranie.` : "";
  $("end-close").classList.toggle("hidden", !!s.closed || !currentPanel()?.classId);
  $("end-back").classList.toggle("hidden", !s.closed);
  $("mini").classList.toggle("hidden", !!s.closed);
}

$("toggle").addEventListener("click", () => {
  view = view === "status" ? "absent" : "status";
  render();
});

// Po zamknięciu wejścia lista zostaje na ekranie, dopóki nauczyciel nie stuknie „OK”.
$("end-back").addEventListener("click", () => {
  endSnapshot = null;
  render();
});

// Przelosowanie zadania na panelu (np. za trudne). Panel zignoruje polecenie, gdy uczeń jest już dalej;
// nowe zadanie przyjdzie zdarzeniem "task". Przycisk chwilę blokujemy, żeby nie klikać seriami.
$("now-reroll").addEventListener("click", async () => {
  const button = $("now-reroll");
  if (!panelId || button.disabled) return;
  button.disabled = true;
  try { await api("POST", `api/teacher/door/panels/${panelId}/new-task`); }
  catch (e) { $("end-note").textContent = e.message; }
  setTimeout(() => { button.disabled = false; }, 800);
});

$("end-close").addEventListener("click", async () => {
  if (!confirm("Zamknąć wejście?\nPanel przy drzwiach pokaże „Zamek nieczynny”, a lista obecności zostanie zapisana.\nPonowne otwarcie tej klasy na tej samej lekcji ją przywróci.")) return;
  const panel = currentPanel();
  if (!panel?.classId) return;
  const snapshot = { className: panel.className, absent: panel.absent, at: new Date(), closed: null };
  try {
    endSnapshot = snapshot;
    await api("POST", `api/teacher/door/panels/${panelId}/close`);
    snapshot.closed = new Date();
    render();
  } catch (e) {
    endSnapshot = null;
    render();
    $("end-note").textContent = e.message;
  }
});

$("end-copy").addEventListener("click", async () => {
  const panel = currentPanel();
  const s = endSnapshot ?? { className: panel?.className ?? "", absent: panel?.absent ?? [], at: new Date() };
  const text = `Nie weszli – klasa ${s.className} (${s.at.toLocaleDateString("pl-PL")} ${clock(s.at)}):\n`
    + (s.absent.length ? s.absent.map((a, i) => `${i + 1}. ${a.surnameFirst}`).join("\n") : "wszyscy weszli");
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Zwykłe HTTP: schowek przez zaznaczenie tekstu.
    const area = el("textarea", { value: text });
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  $("end-note").textContent = "Skopiowano listę do schowka.";
});

// ---------- Sterowanie ----------
$("panel-select").addEventListener("change", ev => {
  panelId = ev.target.value;
  storageSet(PANEL_KEY, panelId);
  endSnapshot = null;
  setStatus("idle", "Czekam na ucznia…", "", "", 0);
  renderFeed();
  render();
});

$("open").addEventListener("click", async () => {
  const button = $("open");
  button.disabled = true;
  try {
    await api("POST", `api/teacher/door/panels/${panelId}/open`, { classId: $("class-select").value });
    feed.splice(0, feed.length, ...feed.filter(f => f.panelId !== panelId));
    renderFeed();
    setStatus("idle", "Czekam na ucznia…", "", "", 0);
  } catch (e) {
    $("closed-hint").textContent = e.message;
  } finally {
    button.disabled = false;
  }
});

$("fullscreen").addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
});
let wakeLock = null;
async function keepAwake() { try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* niedostępne */ } }
document.addEventListener("pointerdown", () => { if (!wakeLock) keepAwake(); }, { once: true });

// ---------- Wygaszacz: zegar i sygnał ----------
const REFRESH_MS = 60_000;
let lessons = defaultLessons();
let monitor = { idleMinutes: 1, warnMinutes: 5, sound: "gong", volume: 0.7 };
let lastActivity = Date.now();
let clockShown = false;
let clockPinned = false;    // włączony przyciskiem „Zegar” – zostaje, dopóki nauczyciel nie stuknie „Wyłącz zegar”
const signal = createSignal();
const dateFmt = new Intl.DateTimeFormat("pl-PL", { weekday: "long", day: "numeric", month: "long" });

const loggedIn = () => !$("app").classList.contains("hidden");

function showClock(pinned) {
  clockShown = true;
  clockPinned = pinned;
  $("clock-screen").classList.toggle("pinned", pinned);
  $("clock-screen").classList.remove("hidden");
}

function hideClock() {
  lastActivity = Date.now();
  clockShown = clockPinned = false;
  $("clock-screen").classList.add("hidden");
  $("clock-screen").classList.remove("ringing");
}

// Próba przy drzwiach albo klawisz: odliczanie od nowa i powrót do poprzedniego widoku (zegar włączony na stałe zostaje).
function wake() {
  lastActivity = Date.now();
  if (clockShown && !clockPinned) hideClock();
}

// Schemat lekcji (wspólny z Dzwonkiem) i ustawienia monitora – na starcie i co minutę.
async function refreshBell() {
  try { lessons = await fetchLessons(); } catch { /* zostaje ostatni znany schemat */ }
  try { monitor = await (await api("GET", "api/teacher/door/monitor")).json(); } catch { /* jw. */ }
}

function tick() {
  const now = new Date();
  const st = stateAt(now, lessons);
  if (loggedIn() && signal(now, st, monitor.warnMinutes)) {
    playSound(monitor.sound, monitor.volume);
    // Błysk tylko na widocznym zegarze – ukryty zacząłby migać dopiero przy następnym pokazaniu.
    const box = $("clock-screen");
    box.classList.remove("ringing");
    if (clockShown) {
      void box.offsetWidth;
      box.classList.add("ringing");
    }
  }
  if (!clockShown && loggedIn() && !$("monitor-settings").open && now - lastActivity >= monitor.idleMinutes * 60_000) showClock(false);
  if (clockShown) renderClock(now, st);
}

function renderClock(now, st) {
  $("clock-time").textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  $("clock-date").textContent = dateFmt.format(now);
  let status = "", left = "", sub = "", progress = null, kind = "";
  switch (st.kind) {
    case "weekend": status = "Weekend"; break;
    case "before":
      status = "Przed lekcjami";
      sub = `Lekcja 1 o ${fmtHM(st.next.start / 60)} · za ${fmtLeft(st.left)}`;
      break;
    case "lesson":
      status = `Lekcja ${st.lesson.nr} · do końca`;
      left = fmtLeft(st.left);
      sub = `${fmtHM(st.lesson.start / 60)}–${fmtHM(st.lesson.end / 60)}`;
      progress = st.progress;
      kind = st.left <= monitor.warnMinutes * 60 ? "warn" : "";
      break;
    case "break":
      status = `Przerwa · do lekcji ${st.next.nr}`;
      left = fmtLeft(st.left);
      sub = `przerwa ${fmtDuration(st.length)} · lekcja ${st.next.nr} o ${fmtHM(st.next.start / 60)}`;
      progress = 1 - st.left / (st.length * 60);
      kind = "break";
      break;
    case "after": status = "Po lekcjach"; break;
  }
  $("clock-status").textContent = status;
  $("clock-left").textContent = left;
  $("clock-sub").textContent = sub;
  $("clock-progress").classList.toggle("hidden", progress === null);
  if (progress !== null) $("clock-bar").style.width = `${(progress * 100).toFixed(2)}%`;
  const box = $("clock-screen");
  box.classList.toggle("warn", kind === "warn");
  box.classList.toggle("break", kind === "break");
  $("clock-unlock").classList.toggle("hidden", audioReady());
}

// Dotknięcie gdziekolwiek: odliczanie od nowa i dźwięk (przeglądarka wymaga gestu użytkownika).
document.addEventListener("pointerdown", () => { lastActivity = Date.now(); unlockAudio(); }, true);
document.addEventListener("keydown", () => { wake(); unlockAudio(); }, true);
// Zegar chowa się dopiero na „click”: schowany już przy dotknięciu przepuściłby stuknięcie na przycisk pod spodem.
$("clock-screen").addEventListener("click", wake);
$("clock-on").addEventListener("click", () => {
  showClock(true);
  renderClock(new Date(), stateAt(new Date(), lessons));
  $("clock-off").focus();
});
$("clock-off").addEventListener("click", hideClock);
$("clock-screen").addEventListener("animationend", () => $("clock-screen").classList.remove("ringing"));

// ---------- Ustawienia zegara i sygnału ----------
$("ms-sound").replaceChildren(...Object.entries(SOUNDS).map(([k, v]) => new Option(v.label, k)));
$("btn-monitor-settings").addEventListener("click", () => {
  $("ms-idle").value = monitor.idleMinutes;
  $("ms-warn").value = monitor.warnMinutes;
  $("ms-sound").value = monitor.sound;
  $("ms-volume").value = monitor.volume;
  $("ms-error").textContent = "";
  $("monitor-settings").showModal();
});
const draftMonitor = () => ({
  idleMinutes: Number($("ms-idle").value),
  warnMinutes: Number($("ms-warn").value),
  sound: $("ms-sound").value,
  volume: Number($("ms-volume").value),
});
$("ms-test").addEventListener("click", async () => {
  await unlockAudio();
  const d = draftMonitor();
  if (!playSound(d.sound, d.volume)) $("ms-error").textContent = "Przeglądarka zablokowała dźwięk.";
});
$("ms-cancel").addEventListener("click", () => $("monitor-settings").close());
$("monitor-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("ms-save").disabled = true;
  try {
    monitor = await (await api("PUT", "api/teacher/door/monitor", draftMonitor())).json();
    $("monitor-settings").close();
  } catch (e) {
    $("ms-error").textContent = e.message;
  } finally {
    $("ms-save").disabled = false;
  }
});

setInterval(tick, 1000);
setInterval(() => { if (loggedIn()) refreshBell(); }, REFRESH_MS);

renderFeed();
(async () => {
  const me = await fetch("api/teacher/me").catch(() => null);
  if (me?.ok) enter();
  else showLogin();
})();

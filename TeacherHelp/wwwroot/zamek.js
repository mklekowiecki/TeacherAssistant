// Zamek szyfrowy – panel przy drzwiach (tablet na ścianie). Uczeń rozwiązuje zadanie z generatora, po dobrej
// odpowiedzi stuka swoje imię, a nauczyciel widzi na pilocie, kto wszedł. Bez połączenia albo przy zamkniętym
// wejściu panel pokazuje „Zamek nieczynny”. Panel przedstawia się serwerowi identyfikatorem z localStorage.
import { generate, isCorrect, fmt } from "./zamek-zadania.js";

const BROWSER_KEY = "teacherHelp.doorPanel";
// Ostatni komunikat nauczyciela – panel pokazuje go też bez połączenia z serwerem.
const MESSAGE_KEY = "teacherHelp.doorPanel.message";
const MAX_INPUT = 8;
const NAMES_TIMEOUT_MS = 30_000;
const OPEN_MS = 3_500;
const WRONG_MS = 1_800;
// Odpowiedź serwera o karze – gdy nie przyjdzie na czas, panel działa dalej bez kary.
const ATTEMPT_TIMEOUT_MS = 1_500;

const $ = id => document.getElementById(id);
function storageGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function storageSet(key, value) { try { localStorage.setItem(key, value); } catch { /* tryb prywatny */ } }
function storageRemove(key) { try { localStorage.removeItem(key); } catch { /* tryb prywatny */ } }

// Jak w innych grach: getRandomValues działa też po zwykłym HTTP (crypto.randomUUID wymaga HTTPS).
function newBrowserId() {
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
  storageSet(BROWSER_KEY, id);
  return id;
}
const browserId = storageGet(BROWSER_KEY) ?? newBrowserId();

let view = null;       // stan z serwera: { open, name, code, settings, waiting: [{ id, label }] }
let online = false;
let screen = "off";
let task = null;
let input = "";
let busy = false;      // trwa komunikat (błąd / drzwi otwarte) – klawiatura nie reaguje
let namesTimer = 0;
let message = storageGet(MESSAGE_KEY) || null; // komunikat na ekranie „nieczynny”
// Kara za zbyt szybkie zgadywanie (liczy ją serwer): czas namysłu mierzymy od chwili, gdy można odpowiadać.
let readyAt = performance.now();
let lockUntil = 0;     // performance.now() końca kary; 0 – bez kary
let lockTimer = 0;

// ---------- Dźwięki (Web Audio, bez plików) ----------
let audio = null;
function tone(freq, ms, { type = "square", gain = 0.06, delay = 0 } = {}) {
  try {
    audio ??= new AudioContext();
    const t = audio.currentTime + delay / 1000;
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
    osc.connect(g).connect(audio.destination);
    osc.start(t);
    osc.stop(t + ms / 1000 + 0.02);
  } catch { /* bez dźwięku */ }
}
const beep = () => tone(1400, 60);
const buzz = () => { tone(140, 500, { type: "sawtooth", gain: 0.08 }); tone(110, 500, { type: "sawtooth", gain: 0.05, delay: 80 }); };
const chime = () => [880, 1109, 1319, 1760].forEach((f, i) => tone(f, 260, { type: "sine", gain: 0.12, delay: i * 110 }));

// ---------- Ekrany ----------
function show(name) {
  screen = name;
  for (const s of ["off", "task", "names", "open"]) $(`screen-${s}`).classList.toggle("hidden", s !== name);
  const led = name === "open" || name === "names" ? "green" : name === "task" ? "amber" : "red";
  $("led").className = `led led-${led}`;
  if (name !== "names") clearTimeout(namesTimer);
}

function renderHeader() {
  $("panel-name").textContent = view ? `${view.name}` : "Zamek szyfrowy";
  $("off-code").textContent = view ? `kod ${view.code}` : "";
}

function renderOff() {
  $("off-reason").textContent = !online ? "Brak połączenia z serwerem…" : "Poczekaj, aż nauczyciel otworzy wejście";
  const text = message;
  $("lcd-off").classList.toggle("has-message", !!text);
  $("off-message").classList.toggle("hidden", !text);
  const span = document.createElement("span");
  span.textContent = text ?? "";
  $("off-message").replaceChildren(span);
  if (text) fitMessage();
}

// Komunikat ma być jak największy, ale cały na ekranie: szukamy połówkowo największej czcionki, która się mieści.
function fitMessage() {
  const box = $("off-message");
  const span = box.firstElementChild;
  if (!span || box.classList.contains("hidden") || !box.clientHeight) return;
  box.classList.remove("squeezed");
  // Za długie słowo wystaje z napisu w bok (scrollWidth), za dużo wierszy – z ramki w dół.
  const fits = () => span.scrollWidth <= span.clientWidth && span.offsetHeight <= box.clientHeight;
  let lo = 12, hi = Math.max(lo, Math.min(box.clientHeight, 220));
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    box.style.fontSize = `${mid}px`;
    if (fits()) lo = mid; else hi = mid;
  }
  box.style.fontSize = `${lo}px`;
  if (!fits()) box.classList.add("squeezed");
}
addEventListener("resize", fitMessage);

// Komunikat z serwera zapamiętujemy, żeby został na ekranie po utracie połączenia (albo restarcie tabletu).
function rememberMessage(next) {
  message = next?.message || null;
  if (message) storageSet(MESSAGE_KEY, message); else storageRemove(MESSAGE_KEY);
}

function newTask() {
  task = generate(view?.settings ?? {});
  input = "";
  readyAt = performance.now();
  renderTask();
  sendTask();
}

// Monitor nauczyciela pokazuje bieżące zadanie (z odpowiedzią). Brak połączenia nie blokuje panelu.
function sendTask() {
  if (!task || !online || connection.state !== signalR.HubConnectionState.Connected) return;
  const text = `${task.prompt} = ?${task.unit ? " " + task.unit : ""}`;
  connection.invoke("ShowTask", text, fmt(task.answer)).catch(() => {});
}

function renderTask(message = "") {
  $("task-prompt").textContent = task.prompt;
  $("task-unit").textContent = task.unit;
  const box = $("task-input");
  box.textContent = input;
  box.classList.toggle("empty", input === "");
  $("lcd-msg").textContent = message;
}

function renderNames() {
  const waiting = view?.waiting ?? [];
  if (!waiting.length) {
    const info = document.createElement("p");
    info.className = "names-empty";
    info.textContent = "Wszyscy już są w klasie – stuknij „Wracam do klasy”.";
    $("names").replaceChildren(info);
    return;
  }
  $("names").replaceChildren(...waiting.map(s => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = s.label;
    b.addEventListener("click", () => enter(s));
    return b;
  }));
}

// Stan z serwera: zamknięte → „nieczynny”; otwarte → zadanie (chyba że uczeń jest w trakcie).
function apply(next) {
  const wasOpen = !!(view?.open && online);
  view = next;
  if (online) rememberMessage(view);
  renderHeader();
  const open = !!(view?.open && online);
  if (!open) {
    endLock("closed");
    busy = false;
    show("off");
    renderOff(); // po show – dopasowanie czcionki komunikatu potrzebuje widocznego ekranu
    return;
  }
  if (screen === "names") {
    renderNames();
  } else if (!wasOpen || screen === "off") {
    newTask();
    show("task");
  }
  // Kara trwa (np. po odświeżeniu tabletu) albo nauczyciel ją pominął.
  if (screen === "task" && view.lockSeconds > 0) startLock(view.lockSeconds);
  else if (lockUntil && !view.lockSeconds) endLock("teacher");
}

// ---------- Klawiatura ----------
function press(key) {
  if (screen !== "task" || busy) return;
  beep();
  if (key === "ok") return submit();
  if (key === "clear") input = "";
  else if (key === "back") input = input.slice(0, -1);
  else if (input.length < MAX_INPUT) {
    if (key === "," && (input.includes(",") || input === "")) return;
    if (key !== "," && input === "0") input = "";
    input += key;
  }
  renderTask();
}

async function submit() {
  if (!input || input.endsWith(",")) return;
  const ok = isCorrect(task, input);
  const thinkMs = Math.round(performance.now() - readyAt);
  // Monitor nauczyciela pokazuje każdą próbę (zielona / czerwona), a serwer liczy karę za zbyt szybkie zgadywanie.
  // Brak połączenia nie blokuje panelu – wtedy po prostu bez kary.
  const attempt = connection.invoke("Attempt", ok, `${task.prompt} = ${input}${task.unit ? " " + task.unit : ""}`, thinkMs)
    .catch(() => null);
  if (ok) {
    chime();
    renderNames();
    show("names");
    namesTimer = setTimeout(() => { newTask(); show("task"); }, NAMES_TIMEOUT_MS);
    return;
  }
  busy = true;
  buzz();
  const lcd = $("lcd");
  lcd.classList.add("wrong");
  $("lcd-status").textContent = "ACCESS DENIED";
  renderTask(view.settings?.newTaskAfterError ? "Błędny kod – nowe zadanie" : "Błędny kod – spróbuj jeszcze raz");
  const result = await Promise.race([attempt, new Promise(r => setTimeout(() => r(null), ATTEMPT_TIMEOUT_MS))]);
  if (screen !== "task") return;
  if (result?.lockSeconds > 0) {
    lcd.classList.remove("wrong");
    return startLock(result.lockSeconds);
  }
  // Pierwszy szybki błąd – tylko ostrzeżenie (literówka nic nie kosztuje).
  if (result?.fast) renderTask("Spokojnie – przeczytaj zadanie, zanim odpowiesz");
  setTimeout(() => {
    lcd.classList.remove("wrong");
    $("lcd-status").textContent = "ENTER CODE";
    if (lockUntil) return; // w międzyczasie zaczęła się kara
    busy = false;
    if (screen !== "task") return;
    nextAfterError();
  }, WRONG_MS);
}

// Po błędzie (albo po karze) nowe zadanie albo to samo od początku – jak w ustawieniach klasy.
function nextAfterError() {
  if (view?.settings?.newTaskAfterError) newTask();
  else { input = ""; readyAt = performance.now(); renderTask(); }
}

// Kara za zbyt szybkie zgadywanie: klawiatura nie reaguje, na ekranie odliczanie. Ponowne wywołanie tylko
// wyrównuje czas (np. stan z serwera przyszedł w trakcie). Nauczyciel może ją pominąć – wtedy endLock("teacher").
function startLock(seconds) {
  const fresh = !lockUntil;
  lockUntil = performance.now() + seconds * 1000;
  busy = true;
  if (!fresh) return;
  $("lcd").classList.remove("wrong");
  $("lcd").classList.add("locked");
  const tick = () => {
    const left = Math.ceil((lockUntil - performance.now()) / 1000);
    if (left <= 0) return endLock("time");
    $("lcd-status").textContent = `ZACZEKAJ ${left} s`;
    renderTask("Za szybko! Przeczytaj zadanie spokojnie i policz.");
    lockTimer = setTimeout(tick, Math.min(1000, lockUntil - performance.now()));
  };
  tick();
}

// why: "time" – kara minęła, "teacher" – nauczyciel ją pominął, "closed" – wejście zamknięte (bez nowego zadania).
function endLock(why) {
  if (!lockUntil) return;
  clearTimeout(lockTimer);
  lockUntil = 0;
  $("lcd").classList.remove("locked", "wrong");
  $("lcd-status").textContent = "ENTER CODE";
  busy = false;
  if (why === "closed" || screen !== "task") return;
  nextAfterError();
  if (why === "teacher") renderTask("Nauczyciel odblokował panel");
}

async function enter(student) {
  if (busy) return;
  busy = true;
  let status;
  try {
    status = await connection.invoke("Enter", student.id);
  } catch {
    status = "Offline";
  }
  busy = false;
  if (status === "Ok" || status === "AlreadyIn") openDoor(student.label);
  else if (status === "UnknownStudent") renderNames();
  // Closed / Offline – przyjdzie nowy stan albo ekran „nieczynny”.
}

// Anonimowy powrót (np. z toalety): uczeń już wszedł wcześniej, więc nie wybiera imienia.
async function returnToClass() {
  if (busy) return;
  busy = true;
  let ok = false;
  try { ok = await connection.invoke("Return"); } catch { /* bez połączenia – przyjdzie ekran „nieczynny” */ }
  busy = false;
  if (ok) openDoor(null, "Witaj z powrotem!");
}

function openDoor(label, text) {
  busy = true;
  $("open-name").textContent = label ?? text ?? "";
  show("open");
  setTimeout(() => {
    busy = false;
    if (view?.open && online) { newTask(); show("task"); }
    else { show("off"); renderOff(); }
  }, OPEN_MS);
}

$("keypad").addEventListener("click", ev => {
  const key = ev.target.closest("button")?.dataset.key;
  if (key) press(key);
});
$("names-return").addEventListener("click", returnToClass);
$("names-cancel").addEventListener("click", () => { newTask(); show("task"); });

// Klawiatura fizyczna (przydaje się przy testach na komputerze).
addEventListener("keydown", ev => {
  const map = { Enter: "ok", Backspace: "back", Escape: "clear", ".": ",", ",": "," };
  const key = /^\d$/.test(ev.key) ? ev.key : map[ev.key];
  if (!key) return;
  ev.preventDefault();
  const button = $("keypad").querySelector(`[data-key="${CSS.escape(key)}"]`);
  button?.classList.add("pressed");
  setTimeout(() => button?.classList.remove("pressed"), 120);
  press(key);
});

// Pełny ekran i blokada wygaszania (Wake Lock działa tylko przez HTTPS albo na localhost).
$("fullscreen").addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
});
let wakeLock = null;
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* niedostępne */ }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !wakeLock) keepAwake(); });
document.addEventListener("pointerdown", () => { if (!wakeLock) keepAwake(); }, { once: true });

// ---------- Połączenie ----------
const connection = new signalR.HubConnectionBuilder()
  .withUrl("hubs/door")
  .withAutomaticReconnect({ nextRetryDelayInMilliseconds: () => 2000 })
  .build();

connection.on("panel", apply);
// Nauczyciel przelosował zadanie z monitora. Gdy uczeń jest już dalej (imiona, drzwi otwarte) albo trwa
// komunikat o błędzie – nic nie zmieniamy; monitor i tak dostanie zadanie, które panel pokaże za chwilę.
connection.on("newTask", () => {
  if (screen !== "task" || busy) return;
  newTask();
  renderTask("Nowe zadanie od nauczyciela");
});

async function register() {
  try {
    const result = await connection.invoke("Connect", browserId);
    online = true;
    const sameTask = screen === "task" && result?.open && view?.open;
    apply(result);
    // Po ponownym połączeniu (np. restart serwera) to samo zadanie zostaje – monitor dostaje je jeszcze raz.
    if (sameTask) sendTask();
  } catch {
    online = false;
    apply(view);
  }
}

connection.onreconnecting(() => { online = false; apply(view); });
connection.onreconnected(register);
connection.onclose(() => { online = false; apply(view); setTimeout(start, 3000); });

async function start() {
  try {
    await connection.start();
    await register();
  } catch {
    online = false;
    apply(view);
    setTimeout(start, 3000);
  }
}

renderHeader();
show("off");
renderOff();
start();

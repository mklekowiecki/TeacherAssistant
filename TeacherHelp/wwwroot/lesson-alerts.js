// Panel nauczyciela, aplikacja „Lekcja” – sygnały dźwiękowe z otwartego pokoju: prośby o pomoc i zgłoszenia do sprawdzenia.
// Każda kolejka osobno: dźwięk, gdy z pustej robi się niepusta, i przypomnienie co 2 minuty, dopóki ktoś czeka.
// Wejście do pokoju i włączenie dźwięku niczego nie grają; dotknięcie panelu odkłada przypomnienia.
import { $ } from "./teacher-common.js";

const REMIND_MS = 2 * 60 * 1000;
const VOLUME = 0.6;

// Dźwięk włącza się osobno na każdym urządzeniu (np. na tablecie tak, na komputerze przy rzutniku nie).
const SOUND_KEY = "teacherhelp.lessonSound";
let enabled = false;
try { enabled = localStorage.getItem(SOUND_KEY) === "1"; } catch { /* bez zapamiętywania */ }

// count: null = kolejki jeszcze nie znamy (pierwszy dashboard po wejściu tylko ją zapamiętuje).
const queues = [
  { card: "hands", count: null, since: 0, size: d => d.hands?.length ?? 0, length: 0.75,
    play: (out, t) => { tone(out, 660, t, 0.25); tone(out, 988, t + 0.2, 0.5); } }, // dwa tony w górę
  { card: "queue", count: null, since: 0, length: 0.75,
    size: d => d.students.reduce((n, s) => n + (s.progress ?? []).filter(p => p.status === "Submitted").length, 0),
    play: (out, t) => { for (let i = 0; i < 3; i++) tone(out, 440, t + i * 0.2, 0.16, "triangle"); } }, // trzy niskie piknięcia
];

/** Czy trwa lekcja w otwartym pokoju – wtedy pilnujemy kolejek i nie pozwalamy zgasnąć ekranowi. */
const active = () => queues[0].count !== null;

export function updateAlerts(d) {
  for (const q of queues) {
    const before = q.count;
    q.count = q.size(d);
    if (before === null) q.since = Date.now();
    else if (before === 0 && q.count > 0) signal(q);
  }
  updateWakeLock();
}

/** Inny pokój, koniec lekcji, wylogowanie – następny dashboard zaczyna liczenie od nowa, bez dźwięku. */
export function resetAlerts() {
  for (const q of queues) q.count = null;
  updateWakeLock();
}

function signal(q) {
  q.since = Date.now();
  if (!enabled || !playSound(q)) return;
  const card = $(q.card);
  card.classList.remove("alert-flash");
  void card.offsetWidth; // animacja od początku także przy kolejnym sygnale
  card.classList.add("alert-flash");
}

const postpone = () => { for (const q of queues) q.since = Date.now(); };

setInterval(() => {
  for (const q of queues) if (q.count > 0 && Date.now() - q.since >= REMIND_MS) signal(q);
}, 1000);

// ---- Dźwięk (Web Audio, bez plików) ----

let audio = null;
let busyUntil = 0; // oba sygnały naraz grają jeden po drugim

function tone(out, freq, start, dur, type = "sine") {
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(1, start + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(out);
  o.start(start);
  o.stop(start + dur + 0.05);
}

function playSound(q) {
  if (audio?.state !== "running") return false;
  const out = audio.createGain();
  out.gain.value = VOLUME;
  out.connect(audio.destination);
  const start = Math.max(audio.currentTime + 0.05, busyUntil);
  busyUntil = start + q.length + 0.3;
  q.play(out, start);
  return true;
}

// Przeglądarka wpuszcza dźwięk dopiero po dotknięciu strony (a tablet potrafi go później wstrzymać).
function resumeAudio() {
  if (!enabled) return;
  if (!audio) {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    audio = new Context();
    audio.addEventListener("statechange", renderButton);
  }
  if (audio.state !== "running") audio.resume().catch(() => {});
}

// ---- Przycisk w nagłówku lekcji: włączony / wyciszony / zablokowany przez przeglądarkę ----

const blocked = () => enabled && audio?.state !== "running";

function renderButton() {
  const btn = $("lesson-sound");
  btn.classList.toggle("sound-blocked", blocked());
  btn.setAttribute("aria-pressed", String(enabled));
  btn.textContent = blocked() ? "⚠️ Dotknij, aby włączyć dźwięk" : enabled ? "🔔" : "🔕";
  btn.title = blocked() ? "Przeglądarka wstrzymała dźwięk – dotknij panelu"
    : enabled ? "Dźwięk próśb o pomoc i zgłoszeń jest włączony na tym urządzeniu – kliknij, aby wyciszyć"
    : "Dźwięk próśb o pomoc i zgłoszeń jest wyciszony na tym urządzeniu – kliknij, aby włączyć";
  btn.setAttribute("aria-label", btn.title);
}

// Dotknięcie odblokowuje dźwięk, zanim dojdzie „click” – zapamiętujemy stan sprzed niego,
// żeby stuknięcie w „Dotknij, aby włączyć” nie wyciszyło panelu.
let pressedBlocked = false;

for (const type of ["pointerdown", "keydown"])
  document.addEventListener(type, () => { pressedBlocked = blocked(); }, true);
for (const type of ["pointerdown", "pointerup", "keydown", "click"])
  document.addEventListener(type, () => { postpone(); resumeAudio(); updateWakeLock(); }, true);

$("lesson-sound").addEventListener("click", () => {
  if (pressedBlocked) { // tylko odblokowanie
    pressedBlocked = false;
    renderButton();
    return;
  }
  enabled = !enabled;
  try { localStorage.setItem(SOUND_KEY, enabled ? "1" : "0"); } catch { /* bez zapamiętywania */ }
  resumeAudio();
  renderButton();
  updateWakeLock();
});

// ---- Blokada wygaszania ekranu (tylko HTTPS): po zgaszeniu tablet usypia stronę i nic by nie zagrało ----

let wakeLock = null;
let wakePending = false;

const wakeWanted = () => enabled && active() && !document.hidden;

async function updateWakeLock() {
  if (wakePending || !navigator.wakeLock) return;
  if (!wakeWanted()) {
    const lock = wakeLock;
    wakeLock = null;
    lock?.release().catch(() => {});
    return;
  }
  if (wakeLock && !wakeLock.released) return;
  wakePending = true;
  try { wakeLock = await navigator.wakeLock.request("screen"); }
  catch { /* np. oszczędzanie baterii – spróbujemy przy następnym dotknięciu */ }
  wakePending = false;
  if (!wakeWanted()) updateWakeLock(); // w międzyczasie wyciszono albo skończyła się lekcja
}

// System zwalnia blokadę przy każdym ukryciu strony – po powrocie bierzemy ją od nowa.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) resumeAudio();
  updateWakeLock();
  renderButton();
});

resumeAudio();
renderButton();

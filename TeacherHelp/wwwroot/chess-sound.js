// Szachy 3D – dźwięki figur generowane przez Web Audio (bez plików i licencji, jak w dzwonku i wyścigu):
// "move" – drewniane stuknięcie figury o planszę, "capture" – trzask figury o figurę i mocniejsze uderzenie,
// "clock" – pstryknięcie przycisku zegara, "flag" – sygnał końca czasu.
// Przeglądarki wpuszczają dźwięk dopiero po geście użytkownika – unlock() przy pierwszym dotknięciu strony.

let ac = null;
let noise = null; // bufor białego szumu (0,2 s), wspólny dla wszystkich uderzeń

function context() {
  if (!ac) {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return null;
    ac = new Context();
    noise = ac.createBuffer(1, Math.round(ac.sampleRate * 0.2), ac.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  return ac;
}

/** Wywołać przy geście użytkownika (dotknięcie) – potem dźwięki ruchów przeciwnika też zagrają. */
export function unlock() {
  const c = context();
  if (c?.state === "suspended") c.resume().catch(() => {});
}

// Krótki trzask: szum przez filtr pasmowy (drewno ~1–2 kHz), szybko wygaszany.
function click(c, t, { freq, q = 1.2, gain, dur }) {
  const src = c.createBufferSource();
  src.buffer = noise;
  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = freq;
  filter.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filter).connect(g).connect(c.destination);
  src.start(t);
  src.stop(t + dur + 0.02);
}

// Głuche „tąpnięcie” pudła planszy: sinus opadający w dół.
function thump(c, t, { from, to, gain, dur }) {
  const o = c.createOscillator();
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

// Krótki sygnał elektroniczny (koniec czasu).
function beep(c, t) {
  const o = c.createOscillator();
  o.type = "square";
  o.frequency.value = 1046;
  const g = c.createGain();
  g.gain.setValueAtTime(0.09, t);
  g.gain.setValueAtTime(0.09, t + 0.13);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + 0.18);
}

/** Dźwięk ruchu ("move", "capture") albo zegara ("clock", "flag"). Bez wcześniejszego gestu użytkownika przeglądarka go po prostu pominie. */
export function play(kind) {
  const c = context();
  if (!c || c.state !== "running") { unlock(); if (!c || c.state !== "running") return; }
  const t = c.currentTime + 0.005;
  // Lekka losowość – kolejne ruchy nie brzmią jak ten sam nagrany plik.
  const v = 0.9 + Math.random() * 0.2;
  if (kind === "clock") {
    click(c, t, { freq: 3400 * v, q: 3, gain: 0.4, dur: 0.02 });            // przycisk w dół
    click(c, t + 0.035, { freq: 2300 * v, q: 2, gain: 0.35, dur: 0.03 });   // drugi w górę
  } else if (kind === "flag") {
    for (const at of [0, 0.22, 0.44]) beep(c, t + at);
  } else if (kind === "capture") {
    click(c, t, { freq: 2600 * v, q: 2, gain: 0.5, dur: 0.035 });          // figura o figurę
    click(c, t + 0.07, { freq: 1500 * v, gain: 0.8, dur: 0.06 });           // ląduje na polu
    thump(c, t + 0.07, { from: 170 * v, to: 90, gain: 0.55, dur: 0.16 });
  } else {
    click(c, t, { freq: 1700 * v, gain: 0.6, dur: 0.045 });
    thump(c, t, { from: 200 * v, to: 110, gain: 0.4, dur: 0.11 });
  }
}

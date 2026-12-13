// Wspólne dla Dzwonka i monitora Zamka: schemat godzin lekcji z serwera, stan lekcja/przerwa,
// dźwięki (Web Audio, bez plików) i sygnał N minut przed końcem lekcji.

// ---------- czas ----------
export const pad = n => String(n).padStart(2, "0");
export function fmtHM(min) { return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`; }
export function parseHM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s ?? "");
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return +m[1] * 60 + +m[2];
}
export function fmtLeft(sec) {
  sec = Math.max(0, Math.ceil(sec));
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
export function fmtDuration(min) {
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${pad(min % 60)} min`;
}

// ---------- schemat lekcji ----------
// Domyślnie: start 8:00, lekcje po 45 min, przerwy 10,10,10,15,10,10,10,10 → 9 lekcji (jak na serwerze).
export function defaultLessons() {
  const breaks = [10, 10, 10, 15, 10, 10, 10, 10];
  const lessons = [];
  let t = 8 * 60;
  for (let i = 0; i <= breaks.length; i++) {
    lessons.push({ start: fmtHM(t), end: fmtHM(t + 45) });
    t += 45 + (breaks[i] ?? 0);
  }
  return lessons;
}

export function validateLessons(lessons) {
  if (!Array.isArray(lessons) || lessons.length === 0) return "Schemat musi mieć co najmniej jedną lekcję.";
  if (lessons.length > 20) return "Najwyżej 20 lekcji.";
  let prevEnd = -1;
  for (const [i, l] of lessons.entries()) {
    const a = parseHM(l.start), b = parseHM(l.end);
    if (a === null || b === null) return `Lekcja ${i + 1}: podaj obie godziny.`;
    if (b <= a) return `Lekcja ${i + 1}: koniec musi być po początku.`;
    if (a < prevEnd) return `Lekcja ${i + 1} zaczyna się przed końcem poprzedniej.`;
    prevEnd = b;
  }
  return null;
}

export function normalizeLessons(raw) {
  return Array.isArray(raw) ? raw.map(l => ({ start: String(l?.start ?? ""), end: String(l?.end ?? "") })) : defaultLessons();
}

/** Schemat z serwera; wyjątek, gdy serwer nie odpowiada. */
export async function fetchLessons() {
  const res = await fetch("api/bell/schedule", { cache: "no-store" });
  if (!res.ok) throw new Error(res.statusText);
  return normalizeLessons((await res.json()).lessons);
}

/** Zapis wspólnego schematu (Dzwonek i Zamek). Zwraca zapisany schemat; wyjątek z komunikatem serwera. */
export async function saveLessons(lessons) {
  const res = await fetch("api/bell/schedule", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lessons }),
  });
  if (!res.ok) throw new Error((await res.text()).replace(/^"|"$/g, "") || res.statusText);
  return normalizeLessons((await res.json()).lessons);
}

// ---------- stan lekcja/przerwa ----------
export function schedule(lessons) {
  return lessons.map((l, i) => ({ nr: i + 1, start: parseHM(l.start) * 60, end: parseHM(l.end) * 60 }));
}

/** Stan w chwili date: weekend | before | lesson | break | after (sekundy od północy). */
export function stateAt(date, lessons) {
  const day = date.getDay(); // 0 = niedziela
  const sec = date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000;
  const L = schedule(lessons);
  if (day === 0 || day === 6) return { kind: "weekend", day };
  if (sec < L[0].start) return { kind: "before", day, next: L[0], left: L[0].start - sec };
  for (const [i, l] of L.entries()) {
    if (sec < l.end) {
      if (sec >= l.start) return { kind: "lesson", day, index: i, lesson: l, left: l.end - sec, progress: (sec - l.start) / (l.end - l.start) };
      const prev = L[i - 1];
      return { kind: "break", day, after: prev, next: l, left: l.start - sec, length: (l.start - prev.end) / 60 };
    }
  }
  return { kind: "after", day };
}

// ---------- dźwięki ----------
let audio = null;
function ctx() {
  audio ??= new (window.AudioContext || window.webkitAudioContext)();
  return audio;
}
function tone(ac, out, { freq, start, dur, type = "sine", gain = 1, partials = [1] }) {
  for (const [k, p] of partials.entries()) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.value = freq * p;
    const peak = gain / (k + 1);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(peak, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g).connect(out);
    o.start(start);
    o.stop(start + dur + 0.05);
  }
}
export const SOUNDS = {
  gong: { label: "Gong", play: (ac, out, t) => tone(ac, out, { freq: 196, start: t, dur: 4, partials: [1, 2.01, 2.76, 4.07] }) },
  dingdong: {
    label: "Ding-dong", play: (ac, out, t) => {
      tone(ac, out, { freq: 784, start: t, dur: 1.4, partials: [1, 2] });
      tone(ac, out, { freq: 622, start: t + 0.6, dur: 1.8, partials: [1, 2] });
    },
  },
  dzwonek: {
    label: "Dzwonek szkolny", play: (ac, out, t) => {
      for (let i = 0; i < 14; i++) tone(ac, out, { freq: 1046, start: t + i * 0.09, dur: 0.12, type: "square", gain: 0.25, partials: [1, 1.5] });
    },
  },
  piknieca: {
    label: "Trzy piknięcia", play: (ac, out, t) => {
      for (let i = 0; i < 3; i++) tone(ac, out, { freq: 880, start: t + i * 0.35, dur: 0.22, type: "triangle" });
    },
  },
  kuranty: {
    label: "Kuranty", play: (ac, out, t) => {
      [659, 523, 587, 392].forEach((f, i) => tone(ac, out, { freq: f, start: t + i * 0.55, dur: 1.2, partials: [1, 2, 3] }));
    },
  },
};

/** Odtwarza dźwięk; false, gdy przeglądarka jeszcze nie wpuściła dźwięku (brak dotknięcia strony). */
export function playSound(name, volume) {
  const ac = ctx();
  if (ac.state !== "running") return false;
  const out = ac.createGain();
  out.gain.value = volume;
  out.connect(ac.destination);
  SOUNDS[name]?.play(ac, out, ac.currentTime + 0.05);
  return true;
}

export const audioReady = () => !!audio && audio.state === "running";

/** Przeglądarka wpuszcza dźwięk dopiero po dotknięciu strony. */
export async function unlockAudio() {
  try { await ctx().resume(); } catch { /* bez dźwięku – zostaje sygnał wizualny */ }
  return audioReady();
}

// ---------- sygnał ----------
/**
 * Sygnał raz na lekcję, tylko gdy strona była otwarta już w chwili rozpoczęcia okna sygnału
 * (otwarcie strony 3 minuty przed końcem nie dzwoni). Spóźnienie z karty w tle jest w porządku.
 * check(now, st, warnMinutes) → true, gdy właśnie trzeba zadzwonić.
 */
export function createSignal() {
  const openedAt = Date.now();
  const fired = new Set();
  return function check(now, st, warnMinutes) {
    if (st.kind !== "lesson") return false;
    const warnSec = warnMinutes * 60;
    if (st.left > warnSec) return false;
    const key = `${now.toDateString()}#${st.lesson.nr}`;
    if (fired.has(key)) return false;
    fired.add(key);
    const windowStart = now.getTime() - (warnSec - st.left) * 1000;
    return openedAt <= windowStart;
  };
}

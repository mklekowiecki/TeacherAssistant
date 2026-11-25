// Dzwonek: duży zegar, status lekcja/przerwa (z dyżurami) i sygnał N minut przed końcem lekcji.
// Działa w całości w przeglądarce nauczyciela – ustawienia są w localStorage (każdy komputer ma swoje dyżury).
// Stan liczymy co sekundę od bieżącej godziny, więc przyhamowane timery w karcie w tle niczego nie rozjeżdżają.

const $ = id => document.getElementById(id);
const STORAGE_KEY = "dzwonek.v1";
const DAYS = ["Pn", "Wt", "Śr", "Cz", "Pt"];

// Domyślnie: start 8:00, lekcje po 45 min, przerwy 10,10,10,15,10,10,10,10 → 9 lekcji.
function defaultSettings() {
  const breaks = [10, 10, 10, 15, 10, 10, 10, 10];
  const lessons = [];
  let t = 8 * 60;
  for (let i = 0; i <= breaks.length; i++) {
    lessons.push({ start: fmtHM(t), end: fmtHM(t + 45) });
    t += 45 + (breaks[i] ?? 0);
  }
  return { lessons, duties: {}, warnMinutes: 5, sound: "gong", volume: 0.7 };
}

// ---------- czas ----------
const pad = n => String(n).padStart(2, "0");
function fmtHM(min) { return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`; }
function parseHM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s ?? "");
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return +m[1] * 60 + +m[2];
}
function fmtLeft(sec) {
  sec = Math.max(0, Math.ceil(sec));
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
function fmtDuration(min) {
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${pad(min % 60)} min`;
}

// ---------- ustawienia ----------
function validate(s) {
  if (!s || !Array.isArray(s.lessons) || s.lessons.length === 0) return "Schemat musi mieć co najmniej jedną lekcję.";
  let prevEnd = -1;
  for (const [i, l] of s.lessons.entries()) {
    const a = parseHM(l.start), b = parseHM(l.end);
    if (a === null || b === null) return `Lekcja ${i + 1}: podaj obie godziny.`;
    if (b <= a) return `Lekcja ${i + 1}: koniec musi być po początku.`;
    if (a < prevEnd) return `Lekcja ${i + 1} zaczyna się przed końcem poprzedniej.`;
    prevEnd = b;
  }
  const w = Number(s.warnMinutes);
  if (!Number.isInteger(w) || w < 1 || w > 30) return "Liczba minut sygnału musi być od 1 do 30.";
  return null;
}

function normalize(raw) {
  const d = defaultSettings();
  const s = {
    lessons: Array.isArray(raw?.lessons) ? raw.lessons.map(l => ({ start: String(l.start ?? ""), end: String(l.end ?? "") })) : d.lessons,
    duties: {},
    warnMinutes: Number(raw?.warnMinutes ?? d.warnMinutes),
    sound: SOUNDS[raw?.sound] ? raw.sound : d.sound,
    volume: Math.min(1, Math.max(0, Number(raw?.volume ?? d.volume))) || 0,
  };
  // Dyżury: dzień (1–5) → numery przerw (1 = przerwa po lekcji 1); odrzucamy nieistniejące przerwy.
  for (let day = 1; day <= 5; day++) {
    const list = raw?.duties?.[day];
    if (Array.isArray(list)) {
      const ok = [...new Set(list.map(Number))].filter(n => Number.isInteger(n) && n >= 1 && n < s.lessons.length).sort((a, b) => a - b);
      if (ok.length) s.duties[day] = ok;
    }
  }
  return s;
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (raw) {
      const s = normalize(raw);
      if (!validate(s)) return s;
    }
  } catch { /* brak dostępu lub uszkodzone dane – domyślne */ }
  return defaultSettings();
}

function save(s) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); return true; }
  catch { return false; }
}

// ---------- dźwięki (Web Audio, bez plików) ----------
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
const SOUNDS = {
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

let settings = load();

function playSound(name = settings.sound, volume = settings.volume) {
  const ac = ctx();
  if (ac.state !== "running") return false;
  const out = ac.createGain();
  out.gain.value = volume;
  out.connect(ac.destination);
  SOUNDS[name]?.play(ac, out, ac.currentTime + 0.05);
  return true;
}

// Przeglądarka wpuszcza dźwięk dopiero po kliknięciu na stronie.
function updateUnlock() { $("unlock").classList.toggle("hidden", !!audio && audio.state === "running"); }
async function unlock() {
  try { await ctx().resume(); } catch { /* bez dźwięku – zostaje sygnał wizualny */ }
  updateUnlock();
}
document.addEventListener("pointerdown", unlock);
document.addEventListener("keydown", unlock);

// ---------- stan ----------
function schedule() {
  return settings.lessons.map((l, i) => ({ nr: i + 1, start: parseHM(l.start) * 60, end: parseHM(l.end) * 60 }));
}
function hasDuty(day, breakNr) { return settings.duties[day]?.includes(breakNr) ?? false; }

function stateAt(date) {
  const day = date.getDay(); // 0 = niedziela
  const sec = date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000;
  const L = schedule();
  if (day === 0 || day === 6) return { kind: "weekend" };
  if (sec < L[0].start) return { kind: "before", next: L[0], left: L[0].start - sec };
  for (const [i, l] of L.entries()) {
    if (sec < l.end) {
      if (sec >= l.start) return { kind: "lesson", lesson: l, left: l.end - sec, progress: (sec - l.start) / (l.end - l.start), dutyAfter: i < L.length - 1 && hasDuty(day, l.nr) };
      const prev = L[i - 1];
      return { kind: "break", after: prev, next: l, left: l.start - sec, length: (l.start - prev.end) / 60, duty: hasDuty(day, prev.nr) };
    }
  }
  return { kind: "after" };
}

// ---------- sygnał ----------
// Gra raz na lekcję, tylko gdy strona była otwarta już w chwili rozpoczęcia okna sygnału
// (otwarcie strony 3 minuty przed końcem nie dzwoni). Spóźnienie z karty w tle jest w porządku.
const openedAt = Date.now();
const fired = new Set();
function checkSignal(now, st) {
  if (st.kind !== "lesson") return;
  const warnSec = settings.warnMinutes * 60;
  if (st.left > warnSec) return;
  const key = `${now.toDateString()}#${st.lesson.nr}`;
  if (fired.has(key)) return;
  fired.add(key);
  const windowStart = now.getTime() - (warnSec - st.left) * 1000;
  if (openedAt > windowStart) return;
  playSound();
  const el = $("bell");
  el.classList.remove("ringing");
  void el.offsetWidth;
  el.classList.add("ringing");
}

// ---------- widok ----------
const dateFmt = new Intl.DateTimeFormat("pl-PL", { weekday: "long", day: "numeric", month: "long" });
let lastTodayKey = "";

function render() {
  const now = new Date();
  const st = stateAt(now);
  $("clock").textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  $("date").textContent = dateFmt.format(now);

  let status = "", countdown = "", note = "", cls = "", progress = null;
  switch (st.kind) {
    case "weekend": status = "Weekend"; countdown = "Brak lekcji"; break;
    case "before":
      status = "Przed lekcjami";
      countdown = `Lekcja 1 o ${fmtHM(st.next.start / 60)} · za ${fmtLeft(st.left)}`;
      break;
    case "lesson":
      status = `Lekcja ${st.lesson.nr}`;
      countdown = `do końca ${fmtLeft(st.left)} · ${fmtHM(st.lesson.start / 60)}–${fmtHM(st.lesson.end / 60)}`;
      progress = st.progress;
      if (st.left <= settings.warnMinutes * 60) cls = "warn";
      if (st.dutyAfter) note = "Następna przerwa: dyżur";
      break;
    case "break":
      status = st.duty ? `Przerwa · DYŻUR` : "Przerwa";
      countdown = `do lekcji ${st.next.nr}: ${fmtLeft(st.left)} · przerwa ${fmtDuration(st.length)}`;
      progress = 1 - st.left / (st.length * 60);
      if (st.duty) cls = "duty";
      break;
    case "after": status = "Po lekcjach"; countdown = "Do jutra!"; break;
  }
  $("status").textContent = status;
  $("countdown").textContent = countdown;
  $("note").textContent = note;
  $("note").classList.toggle("hidden", !note);
  $("progress").classList.toggle("hidden", progress === null);
  if (progress !== null) $("progress-bar").style.width = `${(progress * 100).toFixed(2)}%`;
  const bell = $("bell");
  bell.classList.toggle("warn", cls === "warn");
  bell.classList.toggle("duty", cls === "duty");
  document.title = st.kind === "lesson" ? `${fmtLeft(st.left)} · Lekcja ${st.lesson.nr}` : st.kind === "break" ? `${fmtLeft(st.left)} · ${status}` : "Dzwonek";

  checkSignal(now, st);
  renderToday(now, st);
}

function renderToday(now, st) {
  const day = now.getDay();
  const current = st.kind === "lesson" ? `L${st.lesson.nr}` : st.kind === "break" ? `B${st.after.nr}` : "";
  const key = `${day}|${current}|${JSON.stringify(settings)}`;
  if (key === lastTodayKey) return;
  lastTodayKey = key;
  const items = [];
  const L = schedule();
  for (const [i, l] of L.entries()) {
    items.push(li(`L${l.nr}`, `${fmtHM(l.start / 60)}–${fmtHM(l.end / 60)}`, `Lekcja ${l.nr}`, "lesson"));
    if (i < L.length - 1) {
      const duty = day >= 1 && day <= 5 && hasDuty(day, l.nr);
      items.push(li(`B${l.nr}`, fmtDuration((L[i + 1].start - l.end) / 60), duty ? "Przerwa · dyżur" : "Przerwa", duty ? "break duty" : "break"));
    }
  }
  $("today").replaceChildren(...items);

  function li(id, time, label, cls) {
    const el = document.createElement("li");
    el.className = cls + (id === current ? " now" : "");
    const t = document.createElement("span");
    t.textContent = time;
    t.style.minWidth = "7em";
    el.append(t, label);
    return el;
  }
}

// ---------- okno ustawień ----------
let draft = null;

function openSettings() {
  draft = structuredClone(settings);
  $("settings-error").textContent = "";
  fillSettings();
  $("settings").showModal();
}

function fillSettings() {
  renderLessons();
  renderDuties();
  $("warn-minutes").value = draft.warnMinutes;
  $("sound").replaceChildren(...Object.entries(SOUNDS).map(([k, v]) => new Option(v.label, k, false, k === draft.sound)));
  $("volume").value = draft.volume;
}

function renderLessons() {
  const rows = draft.lessons.map((l, i) => {
    const tr = document.createElement("tr");
    const next = draft.lessons[i + 1];
    const a = parseHM(l.end), b = parseHM(next?.start);
    const gap = next ? (a !== null && b !== null ? `${b - a} min` : "–") : "";
    tr.innerHTML = `<td>${i + 1}</td><td><input type="time" data-i="${i}" data-f="start" required></td>
      <td><input type="time" data-i="${i}" data-f="end" required></td><td class="muted">${gap}</td>
      <td class="actions"><button type="button" class="secondary" data-del="${i}" aria-label="Usuń lekcję ${i + 1}">✕</button></td>`;
    tr.querySelector('[data-f="start"]').value = l.start;
    tr.querySelector('[data-f="end"]').value = l.end;
    return tr;
  });
  $("lessons-body").replaceChildren(...rows);
}

function renderDuties() {
  const rows = [];
  for (let n = 1; n < draft.lessons.length; n++) {
    const tr = document.createElement("tr");
    const th = document.createElement("td");
    th.textContent = `po lekcji ${n} (${draft.lessons[n - 1].end}–${draft.lessons[n].start})`;
    tr.append(th);
    for (let day = 1; day <= 5; day++) {
      const td = document.createElement("td");
      const cb = Object.assign(document.createElement("input"), { type: "checkbox", checked: draft.duties[day]?.includes(n) ?? false });
      cb.dataset.day = day;
      cb.dataset.nr = n;
      cb.setAttribute("aria-label", `Dyżur ${DAYS[day - 1]} po lekcji ${n}`);
      td.append(cb);
      tr.append(td);
    }
    rows.push(tr);
  }
  $("duties-body").replaceChildren(...rows);
}

$("lessons-body").addEventListener("change", ev => {
  const { i, f } = ev.target.dataset;
  if (f === undefined) return;
  draft.lessons[+i][f] = ev.target.value;
  renderLessons();
  renderDuties();
});
$("lessons-body").addEventListener("click", ev => {
  const del = ev.target.closest("[data-del]")?.dataset.del;
  if (del === undefined) return;
  const n = +del + 1;
  draft.lessons.splice(+del, 1);
  // Przerwy po usuniętej lekcji przesuwają się o jeden numer w dół.
  for (const day of Object.keys(draft.duties))
    draft.duties[day] = draft.duties[day].filter(x => x !== n).map(x => x > n ? x - 1 : x).filter(x => x < draft.lessons.length);
  renderLessons();
  renderDuties();
});
$("btn-add-lesson").addEventListener("click", () => {
  const last = draft.lessons.at(-1);
  const start = last ? Math.min((parseHM(last.end) ?? 8 * 60) + 10, 23 * 60) : 8 * 60;
  draft.lessons.push({ start: fmtHM(start), end: fmtHM(Math.min(start + 45, 23 * 60 + 59)) });
  renderLessons();
  renderDuties();
});
$("duties-body").addEventListener("change", ev => {
  const { day, nr } = ev.target.dataset;
  const list = new Set(draft.duties[day] ?? []);
  ev.target.checked ? list.add(+nr) : list.delete(+nr);
  draft.duties[day] = [...list].sort((a, b) => a - b);
});
$("warn-minutes").addEventListener("input", ev => { draft.warnMinutes = Number(ev.target.value); });
$("sound").addEventListener("change", ev => { draft.sound = ev.target.value; });
$("volume").addEventListener("input", ev => { draft.volume = Number(ev.target.value); });
$("btn-test").addEventListener("click", async () => {
  await unlock();
  if (!playSound(draft.sound, draft.volume)) $("settings-error").textContent = "Przeglądarka zablokowała dźwięk.";
});

$("btn-cancel").addEventListener("click", () => $("settings").close());
$("settings-form").addEventListener("submit", ev => {
  const s = normalize(draft);
  const err = validate(s);
  if (err) { ev.preventDefault(); $("settings-error").textContent = err; return; }
  settings = s;
  if (!save(s)) ui.toast("Nie udało się zapisać ustawień w przeglądarce – będą obowiązywać do zamknięcia karty.", "error");
  lastTodayKey = "";
  render();
});

$("btn-defaults").addEventListener("click", async () => {
  if (!await ui.confirm("Przywrócić ustawienia domyślne?\nWróci domyślny schemat godzin i sygnał, a zaznaczone dyżury zostaną usunięte.", { yes: "Przywróć", danger: true })) return;
  draft = defaultSettings();
  fillSettings();
});
$("btn-export").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(normalize(draft), null, 2)], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "dzwonek-ustawienia.json" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("btn-import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", async ev => {
  const file = ev.target.files[0];
  ev.target.value = "";
  if (!file) return;
  try {
    const s = normalize(JSON.parse(await file.text()));
    const err = validate(s);
    if (err) throw new Error(err);
    draft = s;
    fillSettings();
    $("settings-error").textContent = "Wczytano – kliknij „Zapisz”, żeby zatwierdzić.";
  } catch (e) {
    $("settings-error").textContent = `Nie udało się wczytać pliku: ${e.message}`;
  }
});

$("bell").addEventListener("animationend", () => $("bell").classList.remove("ringing"));
$("btn-settings").addEventListener("click", openSettings);
$("btn-full").addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
});

// Zmiana ustawień w innej karcie tej samej przeglądarki.
window.addEventListener("storage", ev => {
  if (ev.key !== STORAGE_KEY) return;
  settings = load();
  lastTodayKey = "";
  render();
});

updateUnlock();
render();
setInterval(render, 1000);

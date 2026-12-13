// Dzwonek: duży zegar, status lekcja/przerwa (z dyżurami) i sygnał N minut przed końcem lekcji.
// Godziny lekcji są wspólne z monitorem Zamka – na serwerze (api/bell/schedule). Dyżury i sygnał zostają
// w localStorage (każdy komputer ma swoje). Stan liczymy co sekundę od bieżącej godziny, więc przyhamowane
// timery w karcie w tle niczego nie rozjeżdżają.
import {
  pad, fmtHM, parseHM, fmtLeft, fmtDuration, defaultLessons, validateLessons, normalizeLessons,
  fetchLessons, saveLessons, schedule, stateAt as baseStateAt, SOUNDS, playSound as play, audioReady, unlockAudio, createSignal,
} from "./bell-core.js";

const $ = id => document.getElementById(id);
const STORAGE_KEY = "dzwonek.v1";
const DAYS = ["Pn", "Wt", "Śr", "Cz", "Pt"];
const REFRESH_MS = 60_000;

function defaultSettings() {
  return { lessons: defaultLessons(), duties: {}, warnMinutes: 5, sound: "gong", volume: 0.7 };
}

// ---------- ustawienia ----------
// settings.lessons to kopia schematu z serwera; reszta (dyżury, sygnał) jest lokalna.
function validate(s) {
  const err = validateLessons(s?.lessons);
  if (err) return err;
  const w = Number(s.warnMinutes);
  if (!Number.isInteger(w) || w < 1 || w > 30) return "Liczba minut sygnału musi być od 1 do 30.";
  return null;
}

function normalize(raw, lessons = raw?.lessons) {
  const d = defaultSettings();
  const s = {
    lessons: normalizeLessons(lessons),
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

// Lokalne ustawienia z localStorage; dawne lokalne godziny lekcji pomijamy – schemat jest teraz na serwerze.
function loadLocal() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {}; }
  catch { return {}; }
}
function load(lessons) {
  const s = normalize(loadLocal(), lessons);
  return validate(s) ? normalize({}, lessons) : s;
}

function save(s) {
  const { duties, warnMinutes, sound, volume } = s;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ duties, warnMinutes, sound, volume })); return true; }
  catch { return false; }
}

let settings = load(defaultLessons());
let scheduleLoaded = false;

const playSound = (name = settings.sound, volume = settings.volume) => play(name, volume);

// Przeglądarka wpuszcza dźwięk dopiero po kliknięciu na stronie.
function updateUnlock() { $("unlock").classList.toggle("hidden", audioReady()); }
async function unlock() {
  await unlockAudio();
  updateUnlock();
}
document.addEventListener("pointerdown", unlock);
document.addEventListener("keydown", unlock);

// ---------- stan ----------
function hasDuty(day, breakNr) { return settings.duties[day]?.includes(breakNr) ?? false; }

function stateAt(date) {
  const st = baseStateAt(date, settings.lessons);
  const L = schedule(settings.lessons);
  if (st.kind === "lesson") st.dutyAfter = st.index < L.length - 1 && hasDuty(st.day, st.lesson.nr);
  if (st.kind === "break") st.duty = hasDuty(st.day, st.after.nr);
  return st;
}

// ---------- sygnał ----------
const signal = createSignal();
function checkSignal(now, st) {
  if (!signal(now, st, settings.warnMinutes)) return;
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
  const L = schedule(settings.lessons);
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
// Godziny lekcji zapisujemy na serwerze (wspólne z Zamkiem), dyżury i sygnał – w tej przeglądarce.
$("settings-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  const s = normalize(draft);
  const err = validate(s);
  if (err) { $("settings-error").textContent = err; return; }
  if (JSON.stringify(s.lessons) !== JSON.stringify(settings.lessons)) {
    $("btn-save").disabled = true;
    try { s.lessons = await saveLessons(s.lessons); }
    catch (e) { $("settings-error").textContent = `Nie udało się zapisać godzin lekcji na serwerze: ${e.message}`; return; }
    finally { $("btn-save").disabled = false; }
  }
  settings = s;
  if (!save(s)) ui.toast("Nie udało się zapisać ustawień w przeglądarce – będą obowiązywać do zamknięcia karty.", "error");
  $("settings").close();
  lastTodayKey = "";
  render();
});

$("btn-defaults").addEventListener("click", async () => {
  if (!await ui.confirm("Przywrócić ustawienia domyślne?\nWróci domyślny schemat godzin (po zapisaniu – także w Zamku) i sygnał, a zaznaczone dyżury zostaną usunięte.", { yes: "Przywróć", danger: true })) return;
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
  settings = load(settings.lessons);
  lastTodayKey = "";
  render();
});

// Schemat z serwera: na starcie i co minutę (zmiana w innym Dzwonku albo przez innego nauczyciela).
async function refreshLessons() {
  try {
    const lessons = await fetchLessons();
    if (!scheduleLoaded || JSON.stringify(lessons) !== JSON.stringify(settings.lessons)) {
      settings = normalize(settings, lessons);
      lastTodayKey = "";
    }
    if (!scheduleLoaded) $("offline").classList.add("hidden");
    scheduleLoaded = true;
  } catch {
    // Bez serwera zostaje ostatni znany (albo domyślny) schemat.
    if (!scheduleLoaded) $("offline").classList.remove("hidden");
  }
  render();
}

updateUnlock();
await refreshLessons();
setInterval(render, 1000);
setInterval(refreshLessons, REFRESH_MS);

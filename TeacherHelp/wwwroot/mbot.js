// mBot2 – Python (symulator, docs/mbot2-symulator.md): edytor z podpowiedziami, sprawdzanie kodu, ściąga
// i uruchamianie programu na symulowanym CyberPi (ekran, diody, przyciski, koła – etap 2).
// Sprawdzanie robi mbot-check.py, uruchamianie mbot-run.py – oba w przeglądarce przez Pyodide (lib/pyodide, bez internetu).
// Opis funkcji robota – jedno źródło: mbot-api.json (ściąga, podpowiedzi po kropce, pasek z opisem i analiza).
// Program ucznia zapisuje się w przeglądarce (localStorage), więc odświeżenie strony go nie gubi. Ten sam program widać
// na wspólnej planszy (/mbot) i w wersji dla jednej osoby (/mbot-solo).
import { createArena, PRESETS as ARENA_PRESETS } from "./mbot-arena.js";
import { robotLabel } from "./mbot-layout.js";
import { SHARED, backgroundTicker, connectBoards, session } from "./mbot-shared.js";
import { fromServer, realScore, screenScore, showText } from "./mbot-show.js";
import { CyberPiLink } from "./mbot-upload.js";

const STORAGE_KEY = "mbot.code";
const CHECK_DELAY_MS = 600;

const DEFAULT_CODE = `import cyberpi, mbot2, mbuild, time

cyberpi.console.println("Start!")
mbot2.forward(50, 1)
`;

const EXAMPLES = [
  {
    title: "Jazda po kwadracie",
    code: `import cyberpi, mbot2

cyberpi.console.println("Kwadrat")
for i in range(4):
    mbot2.straight(30)
    mbot2.turn(90)
cyberpi.led.on(0, 255, 0, id="all")
`,
  },
  {
    title: "Stop przed przeszkodą",
    arena: "Ściana na wprost",
    code: `import cyberpi, mbot2, mbuild

cyberpi.console.println("Wciśnij A")
while not cyberpi.controller.is_press("a"):
    pass

mbot2.forward(50)
while mbuild.ultrasonic2.get(1) > 10:
    pass
mbot2.EM_stop("all")
cyberpi.led.on(255, 0, 0, id="all")
`,
  },
  {
    title: "Jazda po linii",
    arena: "Trasa po linii (owal)",
    code: `import cyberpi, mbot2, mbuild

while not cyberpi.controller.is_press("a"):
    pass

while True:
    lewy = mbuild.quad_rgb_sensor.is_line("L1")
    prawy = mbuild.quad_rgb_sensor.is_line("R1")
    if lewy and prawy:
        mbot2.forward(40)
    elif lewy:
        mbot2.turn_left(30)
    elif prawy:
        mbot2.turn_right(30)
    else:
        mbot2.EM_stop("all")
`,
  },
  {
    title: "Kolor przeszkody (czujnik z przodu)",
    arena: "Kolor przeszkody – czujnik z przodu",
    code: `import cyberpi, mbot2, mbuild

mbuild.quad_rgb_sensor.set_led(color="white")
mbot2.forward(40)
while mbuild.ultrasonic2.get(1) > 5:
    pass
mbot2.EM_stop("all")

kolor = mbuild.quad_rgb_sensor.get_color_sta("L1")
cyberpi.console.println(kolor)
if kolor == "red":
    mbot2.turn(-90)
elif kolor == "blue":
    mbot2.turn(90)
`,
  },
];

const $ = id => document.getElementById(id);
let api = null;
let editor = null;
let checkFn = null;
let checkTimer = 0;
let marks = [];
let lastResults = [];

// ---------- opis API ----------

function canonical(path) {
  for (const [alias, target] of Object.entries(api.aliases)) {
    if (path === alias || path.startsWith(alias + ".")) return target + path.slice(alias.length);
  }
  return path;
}

/** Nazwy w kodzie → moduły: import cyberpi as cpi → {cpi: "cyberpi"}, from time import sleep → {sleep: "time.sleep"}. */
function importsOf(code) {
  const map = {};
  for (const raw of code.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    let m = line.match(/^import\s+(.+)$/);
    if (m) {
      for (const part of m[1].split(",")) {
        const [name, alias] = part.trim().split(/\s+as\s+/);
        if (name) map[(alias || name.split(".")[0]).trim()] = (alias ? name : name.split(".")[0]).trim();
      }
      continue;
    }
    m = line.match(/^from\s+([\w.]+)\s+import\s+(.+)$/);
    if (m) {
      for (const part of m[2].replace(/[()]/g, "").split(",")) {
        const [name, alias] = part.trim().split(/\s+as\s+/);
        if (name && name !== "*") map[(alias || name).trim()] = `${m[1]}.${name.trim()}`;
      }
    }
  }
  return map;
}

/** Zapis ucznia (np. cpi.mbot2.forward) → ścieżka w API (mbot2.forward) albo null. */
function resolve(dottedName, imports) {
  const parts = dottedName.split(".");
  const root = imports[parts[0]] ?? (api.modules[parts[0]] ? parts[0] : null);
  if (!root) return null;
  return canonical([root, ...parts.slice(1)].join("."));
}

/** Pozycje pod prefiksem: funkcje i przestrzenie nazw, np. dla „cyberpi” → console, display, led, mbot2… */
function childrenOf(prefix) {
  const out = new Map();
  const add = (name, info) => { if (!out.has(name)) out.set(name, info); };
  for (const f of api.functions) {
    if (!f.name.startsWith(prefix + ".")) continue;
    const rest = f.name.slice(prefix.length + 1);
    if (!rest.includes(".")) add(rest, { fn: f });
    else add(rest.split(".")[0], { ns: `${prefix}.${rest.split(".")[0]}` });
  }
  for (const ns of Object.keys(api.namespaces)) {
    if (ns.startsWith(prefix + ".") && !ns.slice(prefix.length + 1).includes(".")) add(ns.slice(prefix.length + 1), { ns });
  }
  for (const [alias, target] of Object.entries(api.aliases)) {
    if (alias.startsWith(prefix + ".") && !alias.slice(prefix.length + 1).includes(".")) {
      add(alias.slice(prefix.length + 1), { ns: target });
    }
  }
  return out;
}

function nsDesc(ns) {
  return api.namespaces[ns] || api.modules[ns] || "";
}

function signature(f, current = -1) {
  const args = f.params.map((p, i) => {
    const text = p.opt ? `${p.name}${p.def !== undefined ? "=" + JSON.stringify(p.def) : "?"}` : p.name;
    return i === current ? `<span class="cur">${text}</span>` : text;
  });
  return `${f.name}(${args.join(", ")})`;
}

// ---------- podpowiedzi po kropce ----------

function hint(cm) {
  const cur = cm.getCursor();
  const before = cm.getLine(cur.line).slice(0, cur.ch);
  const m = before.match(/[A-Za-z_][\w.]*$/) || [""];
  const word = m[0];
  const dot = word.lastIndexOf(".");
  const imports = importsOf(cm.getValue());
  let items = [];
  let partial;
  if (dot >= 0) {
    partial = word.slice(dot + 1);
    const base = resolve(word.slice(0, dot), imports);
    if (!base) return null;
    for (const [name, info] of childrenOf(base)) {
      if (!name.toLowerCase().startsWith(partial.toLowerCase())) continue;
      items.push(info.fn
        ? { text: info.fn.params.length ? name + "()" : name + "()", name, desc: info.fn.desc, fn: info.fn }
        : { text: name, name, desc: nsDesc(info.ns) });
    }
  } else {
    partial = word;
    const names = new Set([...Object.keys(imports), ...Object.keys(api.modules)]);
    for (const name of names) {
      if (!partial || !name.toLowerCase().startsWith(partial.toLowerCase())) continue;
      const target = imports[name] ? canonical(imports[name]) : name;
      const fn = api.functions.find(f => f.name === target);
      items.push(fn
        ? { text: name + "()", name, desc: fn.desc, fn }
        : { text: name, name, desc: nsDesc(target) + (imports[name] ? "" : " – wymaga importu") });
    }
  }
  if (!items.length) return null;
  items.sort((a, b) => a.name.localeCompare(b.name));
  const from = CodeMirror.Pos(cur.line, cur.ch - partial.length);
  return {
    from, to: cur,
    list: items.map(it => ({
      text: it.text,
      render(el) {
        el.innerHTML = "";
        const n = document.createElement("span");
        n.className = "mbot-hint-name";
        n.textContent = it.fn ? `${it.name}(${it.fn.params.map(p => p.name).join(", ")})` : it.name;
        const d = document.createElement("span");
        d.className = "mbot-hint-desc";
        d.textContent = it.desc;
        el.append(n, d);
      },
      hint(cmi, data, completion) {
        cmi.replaceRange(completion.text, data.from, data.to);
        // Kursor w nawiasach, gdy funkcja ma argumenty.
        if (it.fn && it.fn.params.length) cmi.setCursor(CodeMirror.Pos(data.from.line, data.from.ch + completion.text.length - 1));
      },
    })),
  };
}

// ---------- pasek z opisem funkcji pod kursorem ----------

function updateSignature() {
  const cur = editor.getCursor();
  const before = editor.getLine(cur.line).slice(0, cur.ch);
  let depth = 0, commas = 0, open = -1;
  for (let i = before.length - 1; i >= 0; i--) {
    const c = before[i];
    if (c === ")" || c === "]") depth++;
    else if (c === "(" || c === "[") {
      if (depth === 0) { open = i; break; }
      depth--;
    } else if (c === "," && depth === 0) commas++;
  }
  let f = null;
  let current = -1;
  const imports = importsOf(editor.getValue());
  if (open >= 0) {
    const m = before.slice(0, open).match(/[A-Za-z_][\w.]*$/);
    const path = m && resolve(m[0], imports);
    f = path && api.functions.find(x => x.name === path);
    if (f) {
      current = commas;
      const kw = before.slice(open + 1).match(/(\w+)\s*=[^=,]*$/);
      if (kw) current = f.params.findIndex(p => p.name === kw[1]);
    }
  }
  if (!f) {
    // Kursor na nazwie funkcji (bez nawiasu) – też pokaż opis.
    const line = editor.getLine(cur.line);
    const left = line.slice(0, cur.ch).match(/[A-Za-z_][\w.]*$/);
    const right = line.slice(cur.ch).match(/^[\w.]*/);
    const word = (left ? left[0] : "") + (right ? right[0] : "");
    const path = word && resolve(word, imports);
    f = path && api.functions.find(x => x.name === path);
  }
  const box = $("signature");
  if (!f) { box.innerHTML = ""; return; }
  const p = f.params[current];
  box.innerHTML = `<code>${signature(f, current)}</code> – ${escapeHtml(f.desc)}` +
    (p ? `<br><b>${p.name}</b>: ${escapeHtml(p.desc)}` : "");
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

// ---------- ściąga ----------

function renderHelp(filter = "") {
  const list = $("help-list");
  list.innerHTML = "";
  const q = filter.trim().toLowerCase();
  for (const group of api.groups) {
    const fns = api.functions.filter(f => f.group === group &&
      (!q || `${group} ${f.name} ${f.desc}`.toLowerCase().includes(q)));
    if (!fns.length) continue;
    const det = document.createElement("details");
    det.open = Boolean(q) || ["Jazda", "Odległość", "Ekran"].includes(group);
    const sum = document.createElement("summary");
    sum.textContent = group;
    det.append(sum);
    for (const f of fns) {
      const div = document.createElement("div");
      div.className = "mbot-fn";
      div.innerHTML = `<div class="mbot-fn-head"><code>${signature(f)}</code><button type="button" class="secondary">Wstaw</button></div>
        <p>${escapeHtml(f.desc)}</p>` +
        (f.returns ? `<p class="ret">Wynik: ${escapeHtml(f.returns)}</p>` : "") +
        (f.verified ? "" : `<p class="unverified">Do sprawdzenia na robocie – opis może się różnić.</p>`);
      div.querySelector("button").addEventListener("click", () => insertSnippet(f));
      det.append(div);
    }
    list.append(det);
  }
  if (!list.children.length) list.innerHTML = `<p class="muted">Nic nie pasuje do „${escapeHtml(filter)}”.</p>`;
}

/** Wstawia przykład w nowej linii pod kursorem (z tym samym wcięciem) i dopisuje brakujący import. */
function insertSnippet(f) {
  const cur = editor.getCursor();
  const line = editor.getLine(cur.line);
  const indent = line.match(/^\s*/)[0];
  const text = f.snippet.split("\n").map((l, i) => (i ? indent : "") + l).join("\n");
  if (line.trim()) {
    editor.replaceRange("\n" + indent + text, CodeMirror.Pos(cur.line, line.length));
  } else {
    editor.replaceRange(indent + text, CodeMirror.Pos(cur.line, 0), CodeMirror.Pos(cur.line, line.length));
  }
  ensureImport(f.name.split(".")[0]);
  editor.focus();
}

function ensureImport(module) {
  const imports = importsOf(editor.getValue());
  if (Object.values(imports).some(v => v === module || v.startsWith(module + "."))) return;
  // Dopisz do istniejącej linii „import a, b” albo dodaj nową na samej górze.
  for (let i = 0; i < editor.lineCount(); i++) {
    const l = editor.getLine(i);
    if (/^import\s+[\w\s,]+$/.test(l) && !/\bas\b/.test(l)) {
      editor.replaceRange(`, ${module}`, CodeMirror.Pos(i, l.length));
      return;
    }
  }
  editor.replaceRange(`import ${module}\n`, CodeMirror.Pos(0, 0));
}

// ---------- sprawdzanie ----------

function scheduleCheck() {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(runCheck, CHECK_DELAY_MS);
}

function runCheck() {
  if (!checkFn) return;
  let results;
  try {
    results = JSON.parse(checkFn(editor.getValue(), JSON.stringify(api)));
  } catch (e) {
    console.error(e);
    results = [{ line: 1, col: 0, endLine: 1, endCol: 1, level: "info", text: "Nie udało się sprawdzić kodu (błąd sprawdzarki)." }];
  }
  lastResults = results;
  showResults(results);
}

function showResults(results) {
  editor.clearGutter("mbot-gutter");
  for (const m of marks) m.clear();
  marks = [];
  for (let i = 0; i < editor.lineCount(); i++) editor.removeLineClass(i, "background", "mbot-line-error");

  const list = $("results");
  list.innerHTML = "";
  const order = { error: 0, warning: 1, info: 2 };
  const perLine = new Map();
  for (const r of results) {
    const line = Math.min(Math.max(r.line - 1, 0), editor.lineCount() - 1);
    const prev = perLine.get(line);
    if (!prev || order[r.level] < order[prev.level]) perLine.set(line, r);
    if (r.level !== "info") {
      const from = CodeMirror.Pos(line, r.col);
      let to = CodeMirror.Pos(Math.min(r.endLine - 1, editor.lineCount() - 1), r.endCol);
      if (to.line === from.line && to.ch <= from.ch) to = CodeMirror.Pos(line, from.ch + 1);
      marks.push(editor.markText(from, to, { className: r.level === "error" ? "mbot-err" : "mbot-warn", title: r.text }));
    }
    if (r.level === "error") editor.addLineClass(line, "background", "mbot-line-error");

    const li = document.createElement("li");
    li.className = r.level;
    li.innerHTML = `<span class="where">linia ${r.line}</span><span class="kind">${
      r.level === "error" ? "Błąd" : r.level === "warning" ? "Uwaga" : "Info"}</span><span>${escapeHtml(r.text)}</span>`;
    li.addEventListener("click", () => {
      editor.setCursor(CodeMirror.Pos(r.line - 1, r.col));
      editor.focus();
    });
    list.append(li);
  }
  for (const [line, r] of perLine) {
    const dot = document.createElement("span");
    dot.className = `mbot-mark ${r.level}`;
    dot.title = r.text;
    editor.setGutterMarker(line, "mbot-gutter", dot);
  }

  const errors = results.filter(r => r.level === "error").length;
  const warnings = results.filter(r => r.level === "warning").length;
  const summary = $("summary");
  if (errors) {
    summary.className = "mbot-summary bad";
    summary.textContent = `${errors} ${plural(errors, "błąd", "błędy", "błędów")} – popraw przed wgraniem na robota`;
  } else if (warnings) {
    summary.className = "mbot-summary warn";
    summary.textContent = `Bez błędów, ${warnings} ${plural(warnings, "uwaga", "uwagi", "uwag")} do przejrzenia`;
  } else {
    summary.className = "mbot-summary ok";
    summary.textContent = "✓ Nie znaleziono błędów";
  }
}

function plural(n, one, few, many) {
  if (n === 1) return one;
  const d = n % 10, t = n % 100;
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? few : many;
}

// ---------- Python w przeglądarce ----------

async function loadPython() {
  const status = $("py-status");
  try {
    const text = name => fetch(name).then(r => { if (!r.ok) throw new Error(name + ": " + r.status); return r.text(); });
    const [pyodide, source, runtime] = await Promise.all([
      loadPyodide({ indexURL: new URL("lib/pyodide/", location.href).href }),
      text("mbot-check.py"),
      text("mbot-run.py"),
    ]);
    pyodide.runPython(source);
    checkFn = pyodide.globals.get("check");
    // Symulator w osobnej przestrzeni nazw – nie miesza się ze sprawdzarką.
    const ns = pyodide.globals.get("dict")();
    pyodide.runPython(runtime, { globals: ns });
    sim = { start: ns.get("sim_start"), runUntil: ns.get("sim_run_until"), input: ns.get("sim_input"), stop: ns.get("sim_stop"),
      others: ns.get("sim_others"), arena: ns.get("sim_arena"),
      checkVariant: ns.get("sim_check_variant") };
    updateShowButtons();
    if (submitted) board?.setReady(true);          // przed wczytaniem Pythona program i tak by nie ruszył
    $("check-task").disabled = $("task-check").disabled = false;
    status.textContent = "Python gotowy";
    status.className = "py-status ready";
    $("check").disabled = false;
    runCheck();
  } catch (e) {
    console.error(e);
    status.textContent = "Nie udało się wczytać Pythona – odśwież stronę";
    status.className = "py-status failed";
  }
}

// ---------- pliki i schowek ----------

async function copyCode() {
  const text = editor.getValue();
  const errors = lastResults.filter(r => r.level === "error").length;
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
    else fallbackCopy(text);
    if (errors) window.ui.toast(`Skopiowano – ale kod ma ${errors} ${plural(errors, "błąd", "błędy", "błędów")}!`, "error");
    else window.ui.toast("Skopiowano – wklej w mBlocku (Ctrl+V)", "success");
  } catch {
    fallbackCopy(text);
    window.ui.toast("Skopiowano – wklej w mBlocku (Ctrl+V)", "success");
  }
}

// Na adresie http://<serwer> (bez https) przeglądarka nie daje navigator.clipboard – stara metoda działa.
function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.append(ta);
  ta.select();
  document.execCommand("copy");
  ta.remove();
}

function download() {
  const blob = new Blob([editor.getValue()], { type: "text/x-python" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "mbot2.py";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function replaceCode(code, what) {
  const current = editor.getValue();
  if (current.trim() && current !== code && current !== DEFAULT_CODE) {
    const ok = await window.ui.confirm(`Wczytać ${what}?\nObecny program zniknie – możesz go najpierw zapisać jako .py.`,
      { yes: "Wczytaj", danger: true });
    if (!ok) return false;
  }
  editor.setValue(code);
  editor.focus();
  return true;
}

// ---------- symulator: panel CyberPi i uruchamianie (etap 2) ----------
// Program działa w czasie wirtualnym (mbot-run.py): co klatkę animacji przesuwamy czas symulacji
// o tyle, ile minęło naprawdę (× szybkość), i rysujemy stan: ekran, diody, koła, komunikaty.

const SIM_KEY = "mbot.sim";
const PROBES = ["L2", "L1", "R1", "R2"];
const COLOR_PL = { white: "biały", black: "czarny", red: "czerwony", yellow: "żółty", green: "zielony",
  cyan: "błękitny", blue: "niebieski", purple: "fioletowy" };
const COLOR_CSS = { white: "#f4f5f7", black: "#25272b", red: "#e53935", yellow: "#fdd835", green: "#43a047",
  cyan: "#26c6da", blue: "#1e63d6", purple: "#8e44ad" };
const KEY_BUTTONS = { a: "a", b: "b", ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "middle" };
const STATE_TEXT = {
  running: ["Program działa", "run"],
  waiting: ["Czeka na przycisk (zdarzenie)", "run"],
  finished: ["Program zakończony", "ok"],
  error: ["Błąd – program zatrzymany", "bad"],
  stopped: ["Zatrzymany", ""],
};

let sim = null;            // funkcje z mbot-run.py
let run = null;            // bieżące uruchomienie
let simSettings = { brightness: 50, loudness: 0, sound: false, speed: 1 };
let arena = null;          // plansza (mbot-arena.js)
let runLineMarks = [];
let crashLine = -1;
let audioCtx = null;
let lastToneId = 0;
let lastScreenKey = "";

function loadSimSettings() {
  try { Object.assign(simSettings, JSON.parse(localStorage.getItem(SIM_KEY)) || {}); } catch { /* brak */ }
}

function saveSimSettings() {
  try { localStorage.setItem(SIM_KEY, JSON.stringify(simSettings)); } catch { /* tryb prywatny */ }
}

function simInput(data) {
  if (run && sim) sim.input(JSON.stringify(data));
}

function setupPanel() {
  loadSimSettings();
  const leds = $("cp-leds");
  for (let i = 0; i < 5; i++) leds.append(document.createElement("span"));

  const slider = (id, key, fmt) => {
    const input = $(`in-${id}`), out = $(`out-${id}`);
    input.value = simSettings[key];
    out.textContent = fmt(simSettings[key]);
    input.addEventListener("input", () => {
      simSettings[key] = Number(input.value);
      out.textContent = fmt(simSettings[key]);
      saveSimSettings();
      simInput({ [key]: simSettings[key] });
    });
  };
  slider("brightness", "brightness", String);
  slider("loudness", "loudness", String);

  $("in-sound").checked = simSettings.sound;
  $("in-sound").addEventListener("change", e => { simSettings.sound = e.target.checked; saveSimSettings(); });
  $("speed").value = String(simSettings.speed);
  $("speed").addEventListener("change", e => { simSettings.speed = Number(e.target.value); saveSimSettings(); });

  for (const btn of document.querySelectorAll(".cyberpi button[data-btn]")) {
    const name = btn.dataset.btn;
    const down = e => { e.preventDefault(); btn.setPointerCapture?.(e.pointerId); pressButton(name, true); };
    const up = () => pressButton(name, false);
    btn.addEventListener("pointerdown", down);
    btn.addEventListener("pointerup", up);
    btn.addEventListener("pointercancel", up);
    btn.addEventListener("lostpointercapture", up);
  }
  document.addEventListener("keydown", e => {
    const name = KEY_BUTTONS[e.key];
    if (!run || !name || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target instanceof Element && e.target.closest("input, select")) return;
    e.preventDefault();
    if (!e.repeat) pressButton(name, true);
  }, true);
  document.addEventListener("keyup", e => {
    const name = KEY_BUTTONS[e.key];
    if (run && name) pressButton(name, false);
  }, true);

  $("log-clear").addEventListener("click", () => { $("cp-log").innerHTML = ""; });
  setupArena();
  $("run").addEventListener("click", startRun);
  $("stop").addEventListener("click", () => stopRun("Zatrzymany"));

  for (const tab of document.querySelectorAll(".mbot-tabs [role=tab]")) {
    tab.addEventListener("click", () => showTab(tab.id));
  }
  drawScreen({ mode: "console", console: [""], labels: [] });
}

function setupArena() {
  arena = createArena({
    canvas: $("arena"), props: $("arena-props"), tools: $("arena-tools"), colorSelect: $("arena-color"),
    viewBar: $("arena-view"), pan: SHARED, screen: $("cp-screen"),
  });
  const presets = $("arena-presets");
  ARENA_PRESETS.forEach((p, i) => presets.add(new Option(p.title, String(i))));
  presets.addEventListener("change", async () => {
    const p = ARENA_PRESETS[Number(presets.value)];
    presets.value = "";
    if (!p) return;
    if (await window.ui.confirm(`Wczytać planszę „${p.title}”?\nObecna plansza zniknie – możesz ją najpierw zapisać.`, { yes: "Wczytaj", danger: true })) {
      arena.set(p.arena);
    }
  });
  $("arena-save").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(arena.get(), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "plansza-mbot2.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $("arena-load").addEventListener("click", () => $("arena-file").click());
  $("arena-file").addEventListener("change", async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      arena.set(JSON.parse(await file.text()));
      window.ui.toast(`Wczytano planszę ${file.name}`, "success");
    } catch {
      window.ui.toast("To nie jest plik planszy (.json z tego edytora)", "error");
    }
  });
  $("arena-trail").addEventListener("change", e => arena.setTrail(e.target.checked));
}

function showTab(id) {
  for (const tab of document.querySelectorAll(".mbot-tabs [role=tab]")) {
    const on = tab.id === id;
    tab.setAttribute("aria-selected", String(on));
    $(tab.getAttribute("aria-controls")).hidden = !on;
  }
}

function pressButton(name, down) {
  const el = document.querySelector(`.cyberpi button[data-btn="${name}"]`);
  el?.classList.toggle("down-now", down);
  simInput({ button: name, down });
}

/** Sprawdza kod; przy błędach mówi, co poprawić, i zwraca false. */
function codeIsClean() {
  runCheck();
  const errors = lastResults.filter(r => r.level === "error");
  if (!errors.length) return true;
  window.ui.toast(`Najpierw popraw ${errors.length} ${plural(errors.length, "błąd", "błędy", "błędów")} w kodzie`, "error");
  $("results").scrollIntoView({ behavior: "smooth", block: "nearest" });
  return false;
}

function startRun() {
  if (!sim || run || checking || show || !codeIsClean()) return;
  if (SHARED) {
    if (!board?.joined) {
      window.ui.toast("Nie masz jeszcze miejsca na wspólnej planszy", "error");
      return;
    }
    const blocker = board.blockedBy();
    if (blocker) {
      window.ui.toast(`Na Twoim starcie stoi ${robotLabel(blocker)} – poczekaj, aż odjedzie`, "error");
      return;
    }
    clearTimeout(homeTimer);
  }
  launch(editor.getValue());
}

/** Uruchamia program; inShow – pokaz: programu nie zatrzymuje uczeń, a robot zostaje tam, gdzie skończył. */
function launch(code, inShow = false) {
  clearCrash();
  showTab("tab-sim");
  if (simSettings.sound) {
    try { audioCtx ??= new AudioContext(); audioCtx.resume(); } catch { /* brak dźwięku */ }
  }
  const cfg = {
    seed: Math.floor(Math.random() * 1e9),
    inputs: { brightness: simSettings.brightness, loudness: simSettings.loudness },
    arena: arena.get(),
    countPoints: SHARED,
  };
  const res = JSON.parse(sim.start(code, JSON.stringify(api), JSON.stringify(cfg)));
  logLine({ t: 0, kind: "sys", text: inShow ? "▶ Pokaz: start zgłoszonego programu" : "▶ Start programu" });
  const inEditor = code === editor.getValue();    // w pokazie jedzie zgłoszona wersja – linie mogą się nie zgadzać z edytorem
  if (!res.ok) {
    showCrash(res.error, inEditor);
    setState("error");
    return;
  }
  run = { target: 0, last: performance.now(), raf: 0, usShown: 0, inEditor, show: inShow ? show.number : null, resultAt: 0 };
  othersChanged = SHARED;
  arena.setLocked(true);
  arena.startRun();
  if (SHARED && !inShow && arena.viewMode === "free") arena.setView("me");     // uczeń oglądał inne miejsce, a teraz jedzie jego robot
  $("st-us").textContent = "–";
  document.querySelector(".mbot-arena").scrollIntoView({ behavior: "smooth", block: "nearest" });
  lastToneId = 0;
  lastScreenKey = "";
  for (const b of document.querySelectorAll(".cyberpi button.down-now")) b.classList.remove("down-now");
  editor.setOption("readOnly", true);
  $("editor").classList.add("running");
  $("run").hidden = !inShow;
  $("stop").hidden = inShow;
  if (inShow) document.activeElement?.blur();     // klawisze A, B i strzałki dla robota, a nie dla edytora
  else $("stop").focus({ preventScroll: true });
  run.raf = requestAnimationFrame(frame);
}

function frame(now) {
  if (!run) return;
  // Symulacja jest dokładna przy każdym kroku; limit 1 s tylko po powrocie z karty w tle (bez dużego skoku czasu).
  const real = Math.min((now - run.last) / 1000, 1);
  run.last = now;
  run.target += real * (SHARED ? 1 : simSettings.speed);     // na wspólnej planszy czas jest jeden dla wszystkich
  let st;
  try {
    if (othersChanged) {
      othersChanged = false;
      sim.others(JSON.stringify(otherRobots.map(o => ({ name: o.name ?? `nr ${o.id}`, x: o.x, y: o.y, heading: o.heading }))));
    }
    st = JSON.parse(sim.runUntil(run.target));
  } catch (e) {
    console.error(e);
    logLine({ t: run.target, kind: "error", text: "Błąd symulatora – zatrzymano. Spróbuj odświeżyć stronę." });
    endRun();
    return;
  }
  render(st);
  lastPose = st.pose;
  board?.send(lastPose);
  const motorsOn = st.wheels[0] !== 0 || st.wheels[1] !== 0;
  trackResult(st, st.status === "error" || st.status === "finished");
  if (st.status === "error") {
    showCrash(st.error, run.inEditor);
    endRun();
  } else if (st.status === "finished" && !motorsOn) {
    const end = st.endT ?? st.t;
    logLine({ t: end, kind: "sys", text: `■ Koniec programu po ${fmtTime(end)}` });
    endRun();
  } else {
    if (st.status === "finished" && !run.finishedNote) {
      run.finishedNote = true;
      logLine({ t: st.t, kind: "warn", text: "Program się skończył, ale silniki dalej pracują (brak EM_stop) – robot jedzie, dopóki go nie zatrzymasz." });
    }
    run.raf = requestAnimationFrame(frame);
  }
}

function stopRun(text) {
  if (!run) return;
  sim.stop();
  const st = JSON.parse(sim.runUntil(run.target));
  render(st);
  trackResult(st, true);
  setState("stopped");
  logLine({ t: st.t, kind: "sys", text: `■ ${text} po ${fmtTime(st.t)}` });
  endRun();
}

function endRun() {
  if (!run) return;
  cancelAnimationFrame(run.raf);
  run = null;
  for (const b of document.querySelectorAll(".cyberpi button.down-now")) b.classList.remove("down-now");
  setRunLines([]);
  arena.setLocked(false);
  editor.setOption("readOnly", false);
  $("editor").classList.remove("running");
  $("run").hidden = false;
  $("stop").hidden = true;
  $("run").focus({ preventScroll: true });
  if (board?.joined && lastPose) {
    board.send(lastPose, true);
    if (!show) homeTimer = setTimeout(goHome, HOME_DELAY_MS);      // po pokazie roboty zostają, żeby obejrzeć wynik
  }
}

// ---------- wspólna plansza (/mbot, mbot-shared.js) ----------

const HOME_DELAY_MS = 2500;    // tyle robot stoi tam, gdzie skończył, zanim wróci na start
let board = null;
let otherRobots = [];
let othersChanged = false;     // symulator nie zna jeszcze najnowszych pozycji
let lastPose = null;           // null – robot stoi na starcie
let homeTimer = 0;
const READY_KEY = "mbot.ready";
let submitted = null;          // program zgłoszony do pokazu { board, code, at } – tylko w tej karcie (sessionStorage)
let show = null;               // pokaz (mbot-show.js) z polami program – co ma ruszyć, started
const RESULT_KEY = "mbot.result";
const RESULT_MS = 500;
let result = null;             // wynik naszego robota w ostatnim pokazie { board, show – numer, robot, real }, też w sessionStorage

function goHome() {
  if (run || !board.joined) return;
  if (board.blockedBy()) {     // ktoś stoi na naszym starcie – wrócimy, gdy odjedzie
    homeTimer = setTimeout(goHome, 500);
    return;
  }
  lastPose = null;
  arena.goHome();
  board.send(board.start, true);
}

// Pokaz: nauczyciel uruchamia naraz zgłoszone programy. Uczeń może dalej poprawiać kod, a pojedzie wersja, którą zgłosił.

function setSubmitted(value) {
  submitted = value;
  session.set(READY_KEY, value);
  renderReady();
}

function submitProgram() {
  if (!sim || !board?.joined) return;
  if (!editor.getValue().trim()) return window.ui.toast("Program jest pusty", "error");
  if (!codeIsClean()) return;
  setSubmitted({ board: board.code, code: editor.getValue(), at: new Date().toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) });
  board.setReady(true);
}

function renderReady() {
  if (!SHARED) return;
  const changed = submitted && submitted.code !== editor.getValue();
  $("ready").hidden = !board?.joined || (submitted && !changed);
  $("ready").textContent = submitted ? "✓ Zgłoś nową wersję" : "✓ Gotowe do pokazu";
  $("ready-note").hidden = !board?.joined || !submitted;
  $("ready-note").classList.toggle("changed", !!changed);
  $("ready-text").textContent = changed
    ? `W pokazie pojedzie wersja zgłoszona o ${submitted.at}, a nie ta z edytora.`
    : `Ten program jest zgłoszony do pokazu (${submitted?.at}).`;
}

function updateShowButtons() {
  $("run").disabled = !sim || !!show;
  $("run").title = show ? "W czasie pokazu programy uruchamia nauczyciel" : "Uruchom program w symulatorze (najpierw sprawdza kod)";
  $("ready").disabled = !sim;
}

function renderShow() {
  const banner = $("show-banner");
  banner.hidden = !show;
  if (!show) return;
  const note = show.finished ? "Roboty stoją tam, gdzie skończyły – poczekaj na nauczyciela."
    : !show.program ? "Twój robot stoi na starcie, bo program nie był zgłoszony."
    : show.started && !run ? "Twój program już się skończył." : "";
  const text = `${showText(show)}${note ? ` · ${note}` : ""}`;
  if (banner.textContent !== text) banner.textContent = text;
}

function setResult(value) {
  result = value;
  session.set(RESULT_KEY, value);
  renderResult();
}

/** W pokazie: co robot ma na ekranie i ile pól zaliczył naprawdę. Klasa zobaczy tylko to pierwsze, porównanie – uczeń i nauczyciel. */
function trackResult(st, now = false) {
  if (!run?.show || (!now && performance.now() - run.resultAt < RESULT_MS)) return;
  run.resultAt = performance.now();
  const robot = screenScore(st.screen);
  const { quadMount, zones, lines } = arena.get();
  const real = quadMount === "front" || !(zones.length + lines.length) ? null : realScore(st.points, robot);
  if (result && result.show === run.show && result.robot === robot && result.real === real) return;
  setResult({ board: board.code, show: run.show, robot, real });
  board.setResult(result);
}

/** Porównanie po pokazie; zostaje także w ćwiczeniach, aż zacznie się następny pokaz – wtedy uczeń poprawia program. */
function renderResult() {
  const el = $("show-result");
  const mine = result && board?.joined && result.board === board.code && (!show || (show.finished && show.number === result.show));
  el.hidden = !mine || (result.robot === null && result.real === null);
  if (el.hidden) return;
  const { robot, real } = result;
  el.classList.toggle("differs", real !== null && robot !== real);
  el.textContent = (show ? "" : "Ostatni pokaz: ") + (
    robot === null ? `na ekranie Twojego robota nie ma wyniku (np. „Punkty: 5” albo samej liczby), a aplikacja policzyła ${real} pkt.`
    : real === null ? `Twój robot podał ${robot} pkt.`
    : robot === real ? `Twój robot podał ${robot} pkt i aplikacja policzyła tyle samo.`
    : `Twój robot podał ${robot} pkt, a aplikacja policzyła ${real}. Punkt należy się za wjazd na pole w innym kolorze niż ostatnio zaliczone.`)
    + (real !== null && robot !== real ? " To porównanie widzicie tylko Ty i nauczyciel." : "");
  if (show) el.textContent = el.textContent[0].toUpperCase() + el.textContent.slice(1);
}

/** Pokaz się zaczął, skończył (finished) albo wracamy do ćwiczeń (null). */
function setShow(next) {
  const inShow = !!show;
  show = fromServer(next);
  if (!inShow || !show) arena.setView(show ? "all" : "me");      // w pokazie patrzymy na całość; potem uczeń może zmienić
  if (show?.finished) {
    if (run) stopRun("Koniec pokazu – program zatrzymany");
  } else {
    if (run) stopRun(show ? "Zaczyna się pokaz – program zatrzymany" : "Pokaz odwołany – program zatrzymany");
    clearTimeout(homeTimer);
    lastPose = null;
    arena.goHome();
    board?.send(board.start, true);
    if (show) {
      setResult(null);
      show.program = submitted?.code;
      document.querySelector(".mbot-arena").scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }
  updateShowButtons();
  renderShow();
  renderResult();
}

/** Co 50 ms: start zgłoszonego programu po odliczaniu i napis z czasem. */
function showTick() {
  if (!show) return;
  if (!show.finished && show.program && !show.started && sim && performance.now() >= show.startAt) {
    show.started = true;
    launch(show.program, true);
  }
  renderShow();
}

/** Zamiast planszy: tekst i przyciski [{ text, info, disabled, onClick }]; null – pokaż planszę. names – lista imion w kolumnach. */
function showBoardPick(text, choices = [], names = false) {
  const nowToChoose = choices.length > 0 && ($("board-pick").hidden || !$("board-list").children.length);
  $("board-pick").hidden = text === null;
  for (const el of [document.querySelector(".arena-wrap"), $("arena-view"), $("arena-props"), $("arena-trail").parentElement]) el.hidden = text !== null;
  $("board-pick-text").textContent = text ?? "";
  $("board-list").classList.toggle("board-names", names);
  $("board-list").replaceChildren(...choices.map(c => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.disabled = !!c.disabled;
    const label = document.createElement("span");
    label.textContent = c.text;
    btn.append(label);
    if (c.info) {
      const info = document.createElement("small");
      info.textContent = c.info;
      btn.append(info);
    }
    btn.addEventListener("click", c.onClick);
    return btn;
  }));
  // Plansza jest pod edytorem – bez wyboru uczeń nie wejdzie, więc pokazujemy ją od razu (ale nie przy każdej zmianie listy).
  if (nowToChoose) document.querySelector(".mbot-arena").scrollIntoView({ behavior: "smooth", block: "center" });
}

/** Bez planszy od nauczyciela można pracować na własnej (program jest ten sam). */
const SOLO_CHOICE = { text: "Pracuj samodzielnie", info: "wersja dla jednej osoby: własna plansza i zadania", onClick: () => { location.href = "mbot-solo"; } };

function setupSolo() {
  document.querySelector("header h1").textContent = document.title = "mBot2 – Python dla jednej osoby";
  setupTasks();
}

async function setupShared() {
  $("tab-task").hidden = true;
  $("arena-tools").hidden = true;        // planszę układa nauczyciel
  $("arena-title").textContent = "Wspólna plansza";
  $("speed").hidden = true;              // czas jest jeden dla wszystkich
  submitted = session.get(READY_KEY);
  result = session.get(RESULT_KEY);
  $("ready").addEventListener("click", submitProgram);
  $("unready").addEventListener("click", () => { setSubmitted(null); board.setReady(false); });
  const chip = $("shared-status");
  chip.hidden = false;
  const status = (text, state) => { chip.textContent = text; chip.className = `py-status ${state}`; };
  const halt = why => {
    if (run) stopRun(why);
    clearTimeout(homeTimer);
    lastPose = null;
  };
  status("Łączę z serwerem…", "loading");
  showBoardPick("Łączę z serwerem…");
  $("board-change").addEventListener("click", () => board.change());
  try {
    board = await connectBoards({
      onWait: text => showBoardPick(text, [SOLO_CHOICE]),
      onPick: boards => showBoardPick("Wybierz planszę:", boards.map(b => {
        const full = b.robots >= b.places;
        return { text: b.name, info: full ? "brak wolnych miejsc" : `roboty: ${b.robots} z ${b.places}`, disabled: full, onClick: () => board.join(b.code) };
      })),
      onNames: (b, students) => showBoardPick(`${b.name} – wybierz siebie z listy:`, [
        ...students.map(s => ({ text: s.label, info: s.taken ? "już na planszy" : "", disabled: s.taken, onClick: () => board.pickName(s.id) })),
        { text: "Nie ma mnie na liście", info: "robot będzie miał sam numer", onClick: () => board.pickName() },
      ], true),
      onJoin: a => {
        halt("Nowe wejście na planszę – program zatrzymany");
        showBoardPick(null);
        arena.showTaskArena(a);
      },
      onLayout: (a, reset) => {
        if (reset && run) window.ui.toast("Nauczyciel przywrócił roboty na start");
        if (reset) halt("Nauczyciel przywrócił roboty na start – program zatrzymany");
        arena.changeArena(a);
        if (run) sim.arena(JSON.stringify(a));
        else if (!lastPose) {          // robot czeka na starcie – jedzie za nim na nowe miejsce
          arena.goHome();
          board.send(board.start, true);
        }
      },
      isReady: code => {
        if (submitted && submitted.board !== code) setSubmitted(null);      // zgłoszenie dotyczy tamtej planszy
        return !!submitted && !!sim;
      },
      lastResult: code => result?.board === code ? result : null,
      onShow: setShow,
      onLeave: (why, removed) => {
        halt("Plansza zamknięta – program zatrzymany");
        if (removed) { setSubmitted(null); setResult(null); }
        show = null;
        renderShow();
        updateShowButtons();
        renderResult();
        otherRobots = [];
        arena.setOthers(null, []);
        if (why) window.ui.toast(why, "error");
      },
      onRobots: (id, list, name, points) => {
        otherRobots = list;
        othersChanged = true;
        arena.setOthers(id, list, name, points);
      },
      onReset: () => {
        window.ui.toast("Nauczyciel przywrócił Twojego robota na start");
        halt("Nauczyciel przywrócił robota na start – program zatrzymany");
        arena.goHome();
        board.send(board.start, true);
      },
      onStatus: (text, state) => { status(text, state); renderReady(); },
      onList: canChange => { $("board-change").hidden = !canChange; },
    });
  } catch (e) {
    console.error(e);
    status("Brak połączenia z serwerem – odśwież stronę", "failed");
    showBoardPick("Nie udało się połączyć z serwerem. Odśwież stronę.", [SOLO_CHOICE]);
    return;
  }
  renderReady();
  renderResult();
  backgroundTicker(() => {
    showTick();
    if (!run || performance.now() - run.last < 100) return;
    cancelAnimationFrame(run.raf);
    frame(performance.now());
  });
}

function fmtTime(t) {
  return `${t.toFixed(1).replace(".", ",")} s`;
}

function setState(status, extra = "") {
  const [text, cls] = STATE_TEXT[status] ?? [status, ""];
  const el = $("st-state");
  el.textContent = text + extra;
  el.className = cls;
}

function render(st) {
  const motorsOn = st.wheels[0] !== 0 || st.wheels[1] !== 0;
  setState(st.status, st.status === "finished" && motorsOn ? " – silniki pracują" : "");
  $("st-time").textContent = fmtTime(st.t);
  $("st-wheels").textContent = `L ${Math.round(st.wheels[0])} · P ${Math.round(st.wheels[1])}`;
  $("st-odo").textContent = `${st.odometer.toFixed(1).replace(".", ",")} cm`;
  $("st-yaw").textContent = `${Math.round(st.yaw)}°`;
  $("st-tone").textContent = st.tone ? `♪ ${Math.round(st.tone.freq)} Hz` : "–";
  if (st.us) $("st-us").textContent = st.us.hit ? `${Math.round(Math.hypot(st.us.x2 - st.us.x, st.us.y2 - st.us.y))} cm` : "nic (300 cm)";
  $("st-bumps").textContent = String(st.bumps.length);
  $("st-bumps").className = st.bumping ? "bad" : "";
  renderQuad(st.probes);
  arena.update(st);
  const leds = $("cp-leds").children;
  st.leds.forEach(([r, g, b], i) => {
    const on = r || g || b;
    leds[i].style.background = on ? `rgb(${r},${g},${b})` : "";
    leds[i].style.boxShadow = on ? `0 0 10px rgb(${r},${g},${b})` : "";
  });
  const key = JSON.stringify(st.screen);
  if (key !== lastScreenKey) {
    lastScreenKey = key;
    drawScreen(st.screen);
  }
  for (const entry of st.log) logLine(entry);
  if (st.tone && st.tone.id !== lastToneId) {
    lastToneId = st.tone.id;
    playTone(st.tone);
  }
  setRunLines(st.status === "running" && run?.inEditor !== false ? st.lines : []);
}

function renderQuad(probes) {
  const el = $("st-quad");
  const key = PROBES.map(p => probes[p]).join(",");
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.innerHTML = "";
  for (const p of PROBES) {
    const c = probes[p];
    const s = document.createElement("span");
    s.title = `${p}: ${COLOR_PL[c] ?? c}`;
    s.innerHTML = `<i style="background:${COLOR_CSS[c] ?? "#888"}"></i>${p}`;
    el.append(s);
  }
}

function drawScreen(screen) {
  paintScreen(screen);
  arena.screenDrawn();
}

function paintScreen(screen) {
  const canvas = $("cp-screen");
  const dpr = window.devicePixelRatio || 1;
  const px = 256 * dpr;
  if (canvas.width !== px) { canvas.width = px; canvas.height = px; }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(px / 128, 0, 0, px / 128, 0, 0);    // ekran CyberPi: 128 × 128 pikseli
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "top";
  if (screen.mode === "label") {
    for (const l of screen.labels) {
      ctx.font = `${l.size}px system-ui, "Segoe UI", sans-serif`;
      ctx.fillText(l.text, l.x, l.y);
    }
    return;
  }
  ctx.font = `12px system-ui, "Segoe UI", sans-serif`;
  const lines = [];
  for (const raw of screen.console) {
    let line = "";
    for (const ch of raw) {
      if (ctx.measureText(line + ch).width > 124) { lines.push(line); line = ""; }
      line += ch;
    }
    lines.push(line);
  }
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  const visible = lines.slice(-9);                      // 9 linii po 14 px – starsze przewijają się w górę
  visible.forEach((l, i) => ctx.fillText(l, 2, 2 + i * 14));
}

function logLine({ t, kind, text }) {
  const list = $("cp-log");
  const li = document.createElement("li");
  li.className = kind;
  const time = document.createElement("span");
  time.className = "t";
  time.textContent = t == null ? "[robot]" : `[${t.toFixed(2).replace(".", ",")}]`;
  li.append(time, kind === "warn" ? "⚠ " + text : text);
  list.append(li);
  while (list.children.length > 300) list.firstChild.remove();
  list.scrollTop = list.scrollHeight;
}

function setRunLines(lines) {
  const key = lines.join(",");
  if (key === runLineMarks.key) return;
  for (const l of runLineMarks) editor.removeLineClass(l, "background", "mbot-line-run");
  runLineMarks = lines.map(l => l - 1).filter(l => l >= 0 && l < editor.lineCount());
  for (const l of runLineMarks) editor.addLineClass(l, "background", "mbot-line-run");
  runLineMarks.key = key;
}

function showCrash(error, inEditor = true) {
  if (!error) return;
  if (!inEditor) {
    window.ui.toast(error.line ? `Błąd w zgłoszonym programie, linia ${error.line} – szczegóły w „Komunikatach programu”` : error.text, "error");
    return;
  }
  if (error.line) {
    crashLine = error.line - 1;
    editor.addLineClass(crashLine, "background", "mbot-line-crash");
    editor.scrollIntoView(CodeMirror.Pos(crashLine, 0), 80);
  }
  window.ui.toast(error.line ? `Błąd w linii ${error.line} – szczegóły w „Komunikatach programu”` : error.text, "error");
}

function clearCrash() {
  if (crashLine >= 0 && crashLine < editor.lineCount()) editor.removeLineClass(crashLine, "background", "mbot-line-crash");
  crashLine = -1;
}

function playTone(tone) {
  if (!simSettings.sound) return;
  try {
    audioCtx ??= new AudioContext();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "square";
    osc.frequency.value = tone.freq;
    gain.gain.value = 0.05 * (tone.vol / 100);
    osc.connect(gain).connect(audioCtx.destination);
    const t0 = audioCtx.currentTime;
    osc.start(t0);
    osc.stop(t0 + tone.dur / simSettings.speed);
  } catch { /* przeglądarka bez dźwięku */ }
}

// ---------- start ----------

async function init() {
  api = await fetch("mbot-api.json").then(r => r.json());
  let saved = null;
  try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* tryb prywatny */ }

  editor = CodeMirror($("editor"), {
    value: saved ?? DEFAULT_CODE,
    mode: "python",
    lineNumbers: true,
    indentUnit: 4,
    tabSize: 4,
    indentWithTabs: false,
    matchBrackets: true,
    gutters: ["CodeMirror-linenumbers", "mbot-gutter"],
    extraKeys: {
      Tab: cm => cm.somethingSelected() ? cm.indentSelection("add") : cm.replaceSelection("    "),
      "Shift-Tab": cm => cm.indentSelection("subtract"),
      "Ctrl-Space": cm => cm.showHint({ hint, completeSingle: false }),
    },
  });
  // Podpowiedzi po kropce – także gdy kilka znaków wpadło naraz (np. „cyberpi.le” wklejone lub szybko wpisane).
  editor.on("inputRead", cm => {
    if (cm.state.completionActive) return;
    const cur = cm.getCursor();
    const word = cm.getLine(cur.line).slice(0, cur.ch).match(/[A-Za-z_][\w.]*$/);
    if (word && word[0].includes(".")) cm.showHint({ hint, completeSingle: false });
  });
  editor.on("change", () => {
    clearCrash();
    try { localStorage.setItem(STORAGE_KEY, editor.getValue()); } catch { /* tryb prywatny */ }
    scheduleCheck();
    renderReady();
  });
  editor.on("cursorActivity", updateSignature);

  const sel = $("examples");
  EXAMPLES.forEach((ex, i) => sel.add(new Option(ex.title, String(i))));
  sel.addEventListener("change", async () => {
    const ex = EXAMPLES[Number(sel.value)];
    sel.value = "";
    if (!ex || !(await replaceCode(ex.code, `przykład „${ex.title}”`))) return;
    if (task || SHARED) return;     // plansza należy do zadania albo do całej klasy
    const preset = ARENA_PRESETS.find(p => p.title === ex.arena);
    if (preset && await window.ui.confirm(`Do tego przykładu pasuje plansza „${preset.title}”.\nWczytać ją? Obecna plansza zniknie.`,
      { yes: "Wczytaj planszę", no: "Zostaw moją" })) arena.set(preset.arena);
  });

  $("check").addEventListener("click", () => { runCheck(); $("results").scrollIntoView({ behavior: "smooth", block: "nearest" }); });
  $("copy").addEventListener("click", copyCode);
  setupUpload();
  $("download").addEventListener("click", download);
  $("open").addEventListener("click", () => $("open-file").click());
  $("open-file").addEventListener("change", async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) await replaceCode(await file.text(), `plik ${file.name}`);
  });
  $("help-search").addEventListener("input", e => renderHelp(e.target.value));

  renderHelp();
  setupPanel();
  if (SHARED) setupShared();
  else setupSolo();
  updateSignature();
  loadPython();
}

// ---------- wgrywanie na prawdziwego robota (USB, Web Serial) ----------
let link = null;
let uploading = false;
const VIA_KEY = "mbot.uploadVia";
const VIA_TEXT = { usb: "kabel USB", ble: "Bluetooth" };

function setUploadLabel(text) {
  const via = link?.connected ? link.via : $("upload-via").value;
  $("upload-robot").textContent = text ?? (link?.connected ? `⇪ Wgraj na robota (połączony: ${VIA_TEXT[via]})` : "⇪ Wgraj na robota");
  $("upload-via").hidden = !!link?.connected;
}

function setupUpload() {
  const sel = $("upload-via");
  try { sel.value = localStorage.getItem(VIA_KEY) || "ble"; } catch { /* tryb prywatny */ }
  if (!sel.value) sel.value = "ble";
  sel.addEventListener("change", () => {
    try { localStorage.setItem(VIA_KEY, sel.value); } catch { /* tryb prywatny */ }
  });
  $("upload-robot").addEventListener("click", uploadToRobot);
  setUploadLabel();
}

/** Polski opis błędu połączenia; null = użytkownik sam zamknął okno wyboru. */
function connectErrorText(e, via, instant = false) {
  const m = String(e?.message ?? e);
  if (!instant && /cancel|No port selected|chooser/i.test(m)) return null;
  if (via === "ble" && /adapter|Bluetooth.*(not available|unavailable|off)|radio/i.test(m)) {
    return "Bluetooth w komputerze jest wyłączony albo niedostępny. Włącz go w ustawieniach Windows i spróbuj jeszcze raz.";
  }
  if (instant || e?.name === "NotFoundError" || e?.name === "SecurityError" || e?.name === "NotAllowedError") {
    return "Przeglądarka nie pokazała okna wyboru " + (via === "ble" ? "robota" : "portu") +
      ". Otwórz tę stronę w Chrome albo Edge (nie w podglądzie w innej aplikacji)" +
      (via === "ble" ? " i sprawdź, czy Bluetooth w komputerze jest włączony." : ".");
  }
  if (/open|busy|access|in use/i.test(m)) {
    return "Port robota jest zajęty – zamknij mBlock i mLink (także w zasobniku obok zegara) i spróbuj jeszcze raz.";
  }
  return "Nie udało się połączyć z robotem: " + m;
}

async function uploadToRobot() {
  if (uploading) return;
  const via = link?.connected ? link.via : $("upload-via").value;
  if (!CyberPiLink.supported(via)) {
    await window.ui.confirm(
      `Wgrywanie prosto na robota (${VIA_TEXT[via]}) działa tylko w Chrome albo Edge i tylko przy bezpiecznym połączeniu ` +
      "(adres https://… albo localhost na komputerze z serwerem).\nNa razie użyj „Kopiuj do mBlocka”.",
      { yes: "Rozumiem", no: "Zamknij" });
    return;
  }
  runCheck();
  const errors = lastResults.filter(r => r.level === "error");
  if (errors.length) {
    window.ui.toast(`Najpierw popraw ${errors.length} ${plural(errors.length, "błąd", "błędy", "błędów")} w kodzie`, "error");
    return;
  }
  uploading = true;
  const btn = $("upload-robot");
  btn.disabled = true;
  try {
    if (!link?.connected) {
      link ??= new CyberPiLink({
        onLog: text => logLine({ t: null, kind: "robot", text }),
        onDisconnect: () => { setUploadLabel(); window.ui.toast("Robot odłączony", "info"); },
      });
      setUploadLabel(via === "ble" ? "Wybierz robota (Makeblock…)…" : "Wybierz port robota…");
      const asked = performance.now();
      try {
        await link.connect(via);
      } catch (e) {
        console.error(e);
        // Odmowa szybsza niż ludzki klik = okno wyboru w ogóle się nie pokazało (np. podgląd w innej aplikacji).
        const msg = connectErrorText(e, via, performance.now() - asked < 400);
        if (msg) {
          window.ui.toast(msg, "error");
          logLine({ t: null, kind: "error", text: msg + (e?.message ? ` (${e.name}: ${e.message})` : "") });
        }
        return;
      }
    }
    setUploadLabel("Wgrywam… 0%");
    await link.upload(editor.getValue(), f => setUploadLabel(`Wgrywam… ${Math.round(f * 100)}%`));
    window.ui.toast("Program wgrany na robota", "success");
    logLine({ t: null, kind: "sys", text: `⇪ Program wgrany na robota (${VIA_TEXT[link.via]})` });
  } catch (e) {
    console.error(e);
    window.ui.toast(e?.message ?? String(e), "error");
    logLine({ t: null, kind: "error", text: "Wgrywanie nie powiodło się: " + (e?.message ?? e) });
  } finally {
    uploading = false;
    btn.disabled = false;
    setUploadLabel();
  }
}

// ---------- zadania ze sprawdzaniem ----------
const TASK_KEY = "mbot.task";
let tasks = [];            // wbudowane zadania (mbot-tasks.json)
let task = null;           // bieżące zadanie
let taskShown = 0;         // który wariant planszy widać
let checking = false;
const GOAL_TEXT = {
  no_collision: () => "bez zderzeń",
  stop_before: g => `zatrzymać się ${g.min ?? 5}–${g.max ?? 15} cm przed przeszkodą`,
  reach_zone: g => `${g.stay ? "stanąć na polu" : "dojechać do pola"}: ${COLOR_PL[g.color] ?? g.color}`,
  avoid_zone: g => `nie wjeżdżać na pole: ${COLOR_PL[g.color] ?? g.color}`,
  follow_line: g => `jechać po linii (najwyżej ${g.maxOff ?? 3} cm od niej)` + (g.minDistance ? `, co najmniej ${g.minDistance} cm` : ""),
  end_near_start: g => `wrócić na start (najwyżej ${g.maxDist ?? 5} cm)`,
  finish: g => `program kończy się w ${g.max ?? 30} s`,
  display_shows: g => `na ekranie napis „${g.text}”`,
  led_color: g => `diody świecą: ${COLOR_PL[g.color] ?? g.color}`,
};

function validTask(t) {
  return t && typeof t.title === "string" && Array.isArray(t.variants) && t.variants.length > 0 &&
    t.variants.every(v => v && v.arena && typeof v.arena === "object");
}

async function setupTasks() {
  try {
    tasks = (await fetch("mbot-tasks.json").then(r => r.json())).tasks.filter(validTask);
  } catch (e) { console.error(e); }
  const list = $("task-list");
  for (const t of tasks) {
    const b = document.createElement("button");
    b.type = "button";
    const name = document.createElement("span");
    name.textContent = t.title;
    const desc = document.createElement("small");
    desc.textContent = `${t.variants.length} ${plural(t.variants.length, "wariant", "warianty", "wariantów")} planszy`;
    b.append(name, desc);
    b.addEventListener("click", () => openTask(t));
    list.append(b);
  }
  $("task-load").addEventListener("click", () => $("task-file").click());
  $("task-file").addEventListener("change", async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const found = (Array.isArray(data.tasks) ? data.tasks : [data]).filter(validTask);
      if (!found.length) throw new Error();
      openTask(found[0]);
      window.ui.toast(found.length > 1 ? `Plik ma ${found.length} zadania – otwarto pierwsze` : `Wczytano zadanie „${found[0].title}”`, "success");
    } catch {
      window.ui.toast("To nie jest plik zadania (.json z planszą i warunkami)", "error");
    }
  });
  $("task-check").addEventListener("click", checkTask);
  $("check-task").addEventListener("click", checkTask);
  $("task-exit").addEventListener("click", leaveTask);
  try {
    const saved = JSON.parse(localStorage.getItem(TASK_KEY) || "null");
    if (validTask(saved)) openTask(saved, false);
  } catch { /* brak zapisu */ }
}

function openTask(t, focus = true) {
  if (run) stopRun("Zatrzymany");
  task = t;
  try { localStorage.setItem(TASK_KEY, JSON.stringify(t)); } catch { /* tryb prywatny */ }
  $("task-pick").hidden = true;
  $("task-view").hidden = false;
  $("check-task").hidden = false;
  $("task-title").textContent = t.title;
  $("task-desc").textContent = t.description ?? "";
  $("task-hint").textContent = t.hint ?? "";
  $("task-hint").parentElement.hidden = !t.hint;
  $("task-summary").textContent = "";
  $("task-summary").className = "task-summary";
  $("task-results").innerHTML = "";
  const ul = $("task-variants");
  ul.innerHTML = "";
  t.variants.forEach((v, i) => {
    const li = document.createElement("li");
    const icon = document.createElement("span");
    icon.className = "icon";
    icon.textContent = "•";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = v.name ?? `Wariant ${i + 1}`;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "secondary";
    b.textContent = "Pokaż";
    b.addEventListener("click", () => showVariant(i));
    li.append(icon, name, b);
    ul.append(li);
  });
  const goals = document.createElement("p");
  goals.className = "muted";
  const all = [...(t.goals ?? [])];
  goals.textContent = "Warunki: " + all.map(g => (GOAL_TEXT[g.type] ?? (() => g.type))(g)).join("; ") +
    (t.timeLimit ? `; limit czasu ${t.timeLimit} s.` : ".");
  $("task-results").append(goals);
  showVariant(0);
  if (focus) showTab("tab-task");
}

function showVariant(i) {
  if (run) return;
  taskShown = i;
  arena.showTaskArena(task.variants[i].arena);
  [...$("task-variants").children].forEach((li, k) => li.classList.toggle("shown", k === i));
}

function leaveTask() {
  if (run) stopRun("Zatrzymany");
  task = null;
  try { localStorage.removeItem(TASK_KEY); } catch { /* tryb prywatny */ }
  arena.exitTask();
  $("task-pick").hidden = false;
  $("task-view").hidden = true;
  $("check-task").hidden = true;
}

const nextFrame = () => new Promise(r => setTimeout(r, 30));

async function checkTask() {
  if (!sim || !task || checking) return;
  if (run) stopRun("Zatrzymany");
  runCheck();
  showTab("tab-task");
  const errors = lastResults.filter(r => r.level === "error");
  const summary = $("task-summary");
  const out = $("task-results");
  if (errors.length) {
    summary.textContent = `Najpierw popraw ${errors.length} ${plural(errors.length, "błąd", "błędy", "błędów")} w kodzie (lista pod edytorem).`;
    summary.className = "task-summary bad";
    return;
  }
  checking = true;
  for (const b of [$("task-check"), $("check-task"), $("run")]) b.disabled = true;
  out.innerHTML = "";
  const icons = [...$("task-variants").querySelectorAll(".icon")];
  icons.forEach(ic => { ic.textContent = "•"; });
  const results = [];
  const code = editor.getValue();
  const taskJson = JSON.stringify(task);
  const apiJson = JSON.stringify(api);
  try {
    for (let i = 0; i < task.variants.length; i++) {
      summary.textContent = `Sprawdzam wariant ${i + 1} z ${task.variants.length}…`;
      summary.className = "task-summary";
      icons[i].textContent = "⏳";
      await nextFrame();
      const r = JSON.parse(sim.checkVariant(code, apiJson, taskJson, i));
      results.push(r);
      icons[i].textContent = r.passed ? "✅" : "❌";
      out.append(resultCard(r, i));
      if (i === 0 || (!r.passed && results.slice(0, -1).every(x => x.passed))) showReplay(i, r);
    }
  } catch (e) {
    console.error(e);
    summary.textContent = "Sprawdzanie się nie udało – odśwież stronę i spróbuj jeszcze raz.";
    summary.className = "task-summary bad";
    return;
  } finally {
    checking = false;
    for (const b of [$("task-check"), $("check-task"), $("run")]) b.disabled = false;
  }
  const ok = results.filter(r => r.passed).length;
  if (ok === results.length) {
    summary.textContent = `✅ Zadanie zaliczone – wszystkie warianty (${ok}/${results.length}). Teraz sprawdź program na prawdziwym robocie!`;
    summary.className = "task-summary ok";
    window.ui.toast("Zadanie zaliczone!", "success");
  } else {
    summary.textContent = `❌ Jeszcze nie – zaliczone ${ok} z ${results.length} ${plural(results.length, "wariantu", "wariantów", "wariantów")}. Szczegóły poniżej.`;
    summary.className = "task-summary bad";
  }
  const firstBad = results.find(r => r.error?.line);
  if (firstBad) showCrash(firstBad.error);
}

function resultCard(r, i) {
  const box = document.createElement("div");
  box.className = "task-result " + (r.passed ? "ok" : "bad");
  const h = document.createElement("h4");
  const title = document.createElement("span");
  title.textContent = `${r.passed ? "✅" : "❌"} ${r.name} (${fmtTime(r.t)})`;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "secondary";
  b.textContent = "Pokaż przejazd";
  b.addEventListener("click", () => {
    showReplay(i, r);
    document.querySelector(".mbot-arena").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  h.append(title, b);
  const ul = document.createElement("ul");
  for (const x of r.results) {
    const li = document.createElement("li");
    li.className = x.ok ? "ok" : "bad";
    li.textContent = x.text;
    ul.append(li);
  }
  box.append(h, ul);
  for (const w of r.log ?? []) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = `Uwaga (${fmtTime(w.t)}): ${w.text}`;
    box.append(p);
  }
  return box;
}

function showReplay(i, r) {
  showVariant(i);
  if (r.replay) arena.replay(r.replay);
}

init();

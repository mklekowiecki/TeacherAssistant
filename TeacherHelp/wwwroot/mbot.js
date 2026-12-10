// mBot2 – Python (etap 1 symulatora, docs/mbot2-symulator.md): edytor z podpowiedziami, sprawdzanie kodu i ściąga.
// Sprawdzanie robi mbot-check.py uruchamiany w przeglądarce przez Pyodide (lib/pyodide, bez internetu).
// Opis funkcji robota – jedno źródło: mbot-api.json (ściąga, podpowiedzi po kropce, pasek z opisem i analiza).
// Program ucznia zapisuje się w przeglądarce (localStorage), więc odświeżenie strony go nie gubi.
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
    const [pyodide, source] = await Promise.all([
      loadPyodide({ indexURL: new URL("lib/pyodide/", location.href).href }),
      fetch("mbot-check.py").then(r => { if (!r.ok) throw new Error("mbot-check.py: " + r.status); return r.text(); }),
    ]);
    pyodide.runPython(source);
    checkFn = pyodide.globals.get("check");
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
    const ok = await window.ui.confirm(`Wczytać ${what}?\nObecny program zniknie – możesz go najpierw pobrać jako .py.`,
      { yes: "Wczytaj", danger: true });
    if (!ok) return;
  }
  editor.setValue(code);
  editor.focus();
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
    try { localStorage.setItem(STORAGE_KEY, editor.getValue()); } catch { /* tryb prywatny */ }
    scheduleCheck();
  });
  editor.on("cursorActivity", updateSignature);

  const sel = $("examples");
  EXAMPLES.forEach((ex, i) => sel.add(new Option(ex.title, String(i))));
  sel.addEventListener("change", async () => {
    const ex = EXAMPLES[Number(sel.value)];
    sel.value = "";
    if (ex) await replaceCode(ex.code, `przykład „${ex.title}”`);
  });

  $("check").addEventListener("click", () => { runCheck(); $("results").scrollIntoView({ behavior: "smooth", block: "nearest" }); });
  $("copy").addEventListener("click", copyCode);
  $("download").addEventListener("click", download);
  $("open").addEventListener("click", () => $("open-file").click());
  $("open-file").addEventListener("change", async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) await replaceCode(await file.text(), `plik ${file.name}`);
  });
  $("help-search").addEventListener("input", e => renderHelp(e.target.value));

  renderHelp();
  updateSignature();
  loadPython();
}

init();

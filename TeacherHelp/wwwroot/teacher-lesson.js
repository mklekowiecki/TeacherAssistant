// Panel nauczyciela – aplikacja „Lekcja”: sesja zadań, uczniowie i pliki.
import { $, el, api, errorText, unauthorized, dashboardHub, setTileInfo } from "./teacher-common.js";
import { createEditor } from "./teacher-editor.js";

let lastVersion = -1;
let idle = null; // czy widać okno startowe (lista zapisów odświeżana przy wejściu na nie)
let currentSave = null; // nazwa zapisu trwającej lekcji

function show(section) {
  for (const id of ["idle", "session"]) $(id).classList.toggle("hidden", id !== section);
}

function taskLabel(t) {
  return t.title ? `${t.number}. ${t.title}` : `Zadanie ${t.number}`;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// "2026-11-25" -> "25.11.2026"
function formatDate(iso) {
  const [y, m, d] = (iso ?? "").split("-");
  return d ? `${d}.${m}.${y}` : "";
}

// „ · 📖 treść (+A, C)” na kafelku statystyk – czy zadanie ma treść i dla których grup są warianty.
function contentLabel(t) {
  const groups = Object.keys(t.groupDescriptions ?? {});
  if (!t.description && !groups.length) return "";
  return " · 📖 treść" + (groups.length ? ` (+${groups.join(", ")})` : "");
}

function groupsLabel(categories) {
  return categories.length ? `grupa ${categories.join(", ")}` : "wszyscy";
}

function renderFiles(d) {
  $("files-count").textContent = d.files.length;

  const select = $("upload-task");
  const selected = select.value;
  select.replaceChildren(
    el("option", { value: "", textContent: "materiały ogólne" }),
    ...d.tasks.map(t => el("option", { value: String(t.number), textContent: taskLabel(t) })));
  if ([...select.options].some(o => o.value === selected)) select.value = selected;

  const tasksByNumber = new Map(d.tasks.map(t => [t.number, t]));
  $("files-list").replaceChildren(...d.files.map(f => {
    const remove = el("button", { type: "button", className: "danger", textContent: "Usuń" });
    remove.addEventListener("click", () => removeFile(f));
    const target = f.taskNumber == null ? "materiały ogólne" : taskLabel(tasksByNumber.get(f.taskNumber));
    return el("li", {},
      el("a", { href: `api/files/${encodeURIComponent(f.id)}`, download: f.name, textContent: f.name }),
      el("span", { className: "muted", textContent: ` ${formatSize(f.size)} · ${target} · ${groupsLabel(f.categories)} ` }),
      remove);
  }));
}

async function removeFile(f) {
  if (!confirm(`Usunąć plik „${f.name}”?`)) return;
  try { await api("DELETE", `api/teacher/files/${encodeURIComponent(f.id)}`); } catch (e) { alert(e.message); }
}

function render(d) {
  if (d.version < lastVersion) return; // spóźniona wiadomość
  lastVersion = d.version;

  if (!d.active) {
    setTileInfo("lekcja", "Brak sesji");
    show("idle");
    if (idle !== true) loadSaves();
    idle = true;
    return;
  }
  show("session");
  idle = false;

  const lesson = d.lesson;
  currentSave = lesson?.saveName ?? null;
  $("lesson-zip").classList.toggle("hidden", !lesson);
  $("lesson-title").textContent = lesson ? `${lesson.className} · ${lesson.topic} · ${formatDate(lesson.date)}` : "Lekcja";
  renderSaveStatus();

  renderFiles(d);

  // Kolumna „Grupa” tylko przy podziale na grupy (wczytana lista klasy albo ktoś ma już grupę).
  const groups = d.rosterOnly || d.students.some(s => s.category);
  const counts = ["A", "B", "C"].map(c => `${c}: ${d.students.filter(s => s.category === c).length}`);
  const noGroup = d.students.filter(s => !s.category).length;
  $("roster-state").textContent = groups
    ? `(${counts.join(" · ")}${noGroup ? ` · bez grupy: ${noGroup}` : ""})`
    : "(nie wczytano)";

  const n = d.students.length;
  const disconnected = d.students.filter(s => !s.connected).length;
  $("lesson-summary").textContent = `Uczniów: ${n}` + (disconnected ? ` (niepołączonych: ${disconnected})` : "");
  setTileInfo("lekcja", `Sesja trwa · zadań: ${d.tasks.length} · uczniów: ${n}`, true);

  const statsByNumber = new Map(d.stats.map(s => [s.number, s]));
  $("stats").replaceChildren(...d.tasks.map(t => {
    const s = statsByNumber.get(t.number);
    const bar = el("span");
    bar.style.width = `${n ? s.percent : 0}%`;
    const card = el("div", { className: "stat editable", title: `${taskLabel(t)} – kliknij, aby edytować`, tabIndex: 0 },
      el("div", { className: "head" },
        el("span", { className: "label", textContent: taskLabel(t) }),
        el("span", { className: "pct", textContent: n ? `${s.percent}%` : "—" })),
      el("div", { className: "bar" }, bar),
      el("div", { className: "count", textContent: `${s.doneCount} / ${n}` + contentLabel(t) }));
    card.addEventListener("click", () => openTask(t));
    card.addEventListener("keydown", ev => { if (ev.key === "Enter") openTask(t); });
    return card;
  }));

  $("lesson-thead").replaceChildren(el("tr", {},
    el("th", { textContent: "Uczeń" }),
    ...(groups ? [el("th", { textContent: "Grupa", title: "Uczeń widzi tylko pliki swojej grupy i pliki dla wszystkich" })] : []),
    ...d.tasks.map(t => {
      const th = el("th", { className: "task", textContent: `${t.number} ✎`, title: `${taskLabel(t)} – kliknij, aby edytować` });
      th.addEventListener("click", () => openTask(t));
      return th;
    }),
    el("th")));

  $("lesson-tbody").replaceChildren(...d.students.map(s => {
    const done = new Set(s.done);
    const remove = el("button", { type: "button", className: "danger", textContent: "Usuń" });
    remove.addEventListener("click", () => removeStudent(s));
    const actions = el("td", { className: "actions" });
    if (s.connected) {
      const disconnect = el("button", { type: "button", className: "secondary", textContent: "Odłącz",
        title: "Uczeń wybierze siebie z listy na ekranie logowania – postęp zostaje" });
      disconnect.addEventListener("click", () => disconnectStudent(s));
      actions.append(disconnect);
    }
    actions.append(remove);
    const name = el("td", { textContent: s.name });
    if (!s.connected) name.append(el("span", { className: "badge", textContent: "niepołączony" }));
    return el("tr", {},
      name,
      ...(groups ? [categoryCell(s)] : []),
      ...d.tasks.map(t => done.has(t.number)
        ? el("td", { className: "yes", textContent: "✓" })
        : el("td")),
      actions);
  }));
}

function categoryCell(s) {
  const select = el("select", { title: `Grupa: ${s.name}` },
    el("option", { value: "", textContent: "—" }),
    ...["A", "B", "C"].map(c => el("option", { value: c, textContent: c })));
  select.value = s.category ?? "";
  select.addEventListener("change", async () => {
    try {
      await api("PUT", `api/teacher/students/${encodeURIComponent(s.id)}/category`, { category: select.value || null });
    } catch (e) {
      alert(e.message);
      select.value = s.category ?? "";
    }
  });
  return el("td", { className: "category" }, select);
}

// ---- Panel zadania: tytuł i treść dla ucznia ----

const taskEditor = createEditor({
  editor: $("task-editor"),
  toolbar: $("editor-toolbar"),
  imageInput: $("editor-image"),
  linkBox: $("link-box"),
  linkInput: $("link-input"),
  linkOk: $("link-ok"),
  linkCancel: $("link-cancel"),
  onError: message => { $("task-error").textContent = message; },
});
let editedTask = null;
// Treść wspólna ("") i warianty dla grup A/B/C – jeden edytor, zakładki przełączają, który fragment edytujemy.
let drafts = {};
let currentTab = "";

const TAB_HINTS = {
  "": "Widzą wszyscy uczniowie. Uczeń z grupą widzi pod spodem także wariant swojej grupy.",
  A: "Dodatkowa treść tylko dla grupy A – uczeń widzi ją pod treścią wspólną (nazwy grupy nie widzi).",
  B: "Dodatkowa treść tylko dla grupy B – uczeń widzi ją pod treścią wspólną (nazwy grupy nie widzi).",
  C: "Dodatkowa treść tylko dla grupy C – uczeń widzi ją pod treścią wspólną (nazwy grupy nie widzi).",
};

// Czy fragment treści coś zawiera (pusty edytor zostawia <p><br></p>).
function hasContent(html) {
  const probe = document.createElement("div");
  probe.innerHTML = RichText.sanitize(html ?? "");
  return probe.textContent.trim() !== "" || probe.querySelector("img, table, hr") !== null;
}

function renderTabs() {
  for (const tab of $("task-tabs").querySelectorAll("button")) {
    const group = tab.dataset.group;
    tab.classList.toggle("active", group === currentTab);
    tab.setAttribute("aria-selected", String(group === currentTab));
    tab.classList.toggle("filled", hasContent(drafts[group]));
  }
  $("task-tab-hint").textContent = TAB_HINTS[currentTab];
}

function switchTab(group) {
  if (group === currentTab) return;
  if (taskEditor.busy) {
    $("task-error").textContent = "Poczekaj, aż obrazki się wyślą.";
    return;
  }
  drafts[currentTab] = taskEditor.html;
  currentTab = group;
  taskEditor.html = drafts[group] ?? "";
  renderTabs();
}

$("task-tabs").addEventListener("click", ev => {
  const tab = ev.target.closest("button[data-group]");
  if (tab) switchTab(tab.dataset.group);
});
$("task-editor").addEventListener("input", () => {
  drafts[currentTab] = $("task-editor").innerHTML;
  renderTabs();
});

function openTask(t) {
  editedTask = t.number;
  drafts = { "": t.description ?? "", ...(t.groupDescriptions ?? {}) };
  currentTab = "";
  $("task-dialog-title").textContent = `Zadanie ${t.number}`;
  $("task-title").value = t.title ?? "";
  taskEditor.html = drafts[""];
  renderTabs();
  $("task-error").textContent = "";
  $("task-dialog").showModal();
  $("task-title").focus();
}

$("task-cancel").addEventListener("click", () => $("task-dialog").close());

$("task-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  if (taskEditor.busy) {
    $("task-error").textContent = "Poczekaj, aż obrazki się wyślą.";
    return;
  }
  drafts[currentTab] = taskEditor.html;
  const groupDescriptions = Object.fromEntries(["A", "B", "C"].map(g => [g, RichText.sanitize(drafts[g] ?? "")]));
  $("task-error").textContent = "";
  const save = $("task-save");
  save.disabled = true;
  try {
    await api("PUT", `api/teacher/tasks/${editedTask}`, {
      title: $("task-title").value,
      description: RichText.sanitize(drafts[""] ?? ""),
      groupDescriptions,
    });
    $("task-dialog").close();
  } catch (e) {
    $("task-error").textContent = e.message;
  } finally {
    save.disabled = false;
  }
});

async function removeStudent(s) {
  if (!confirm(`Usunąć ucznia „${s.name}” z sesji? Jego postęp zostanie utracony.`)) return;
  try { await api("DELETE", `api/teacher/students/${encodeURIComponent(s.id)}`); } catch (e) { alert(e.message); }
}

async function disconnectStudent(s) {
  if (!confirm(`Odłączyć ucznia „${s.name}” od komputera? Postęp zostaje, a uczeń wybierze siebie z listy przy ponownym wejściu.`)) return;
  try { await api("POST", `api/teacher/students/${encodeURIComponent(s.id)}/disconnect`); } catch (e) { alert(e.message); }
}

// Stan autozapisu w nagłówku lekcji: „Zapisano 12:25:26 jako „…”” albo czerwony błąd zapisu.
let saveStatus = null;

function renderSaveStatus() {
  const span = $("lesson-save");
  const status = saveStatus?.name === currentSave ? saveStatus : null;
  span.classList.toggle("save-error", !!status?.error);
  if (!currentSave) span.textContent = "Bez autozapisu";
  else if (!status) span.textContent = `Autozapis jako „${currentSave}”`;
  else if (status.error) span.textContent = `⚠ Nie udało się zapisać lekcji: ${status.error}`;
  else span.textContent = `✓ Zapisano ${new Date(status.at).toLocaleTimeString("pl-PL")} jako „${currentSave}”`;
  span.title = status?.error ?? "Lekcja zapisuje się na serwerze po każdej zmianie";
}

function onSaveStatus(status) {
  saveStatus = status;
  renderSaveStatus();
}

const hub = dashboardHub("hubs/teacher", render, {
  handlers: { saveStatus: onSaveStatus },
  onConnected: async connection => onSaveStatus(await connection.invoke("GetSaveStatus")),
});

export async function start() {
  lastVersion = -1;
  idle = null;
  await hub.start();
}

export const stop = () => hub.stop();

// POST bez rzucania przy błędzie – wywołujący sprawdza status (409 z { exists } = zapis o tej nazwie już jest).
async function post(url, body) {
  const form = body instanceof FormData;
  const res = await fetch(url, {
    method: "POST",
    headers: form || body === undefined ? {} : { "Content-Type": "application/json" },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    await unauthorized();
    throw new Error("Wymagane logowanie");
  }
  return res;
}

const saveUrl = (name, action = "") => `api/teacher/saves/${encodeURIComponent(name)}${action}`;

// Okno „Ta lekcja już jest zapisana”: "overwrite", "load" albo "cancel".
function askExists(name) {
  const dialog = $("exists-dialog");
  $("exists-name").textContent = `„${name}”`;
  dialog.returnValue = "cancel";
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue || "cancel"), { once: true }));
}

// Rozpoczyna lekcję (nową, z CSV albo z szablonu). send(overwrite) wysyła żądanie.
// Gdy zapis o tej nazwie już jest – pytamy: nadpisać, wczytać istniejący czy zrezygnować. False = rezygnacja.
async function startLesson(send) {
  let res = await send(false);
  if (res.status === 409) {
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* zwykły tekst */ }
    if (!data?.exists) throw new Error(typeof data === "string" ? data : text);
    const choice = await askExists(data.exists);
    if (choice === "overwrite") res = await send(true);
    else if (choice === "load") res = await post(saveUrl(data.exists, "/load"));
    else return false;
  }
  if (!res.ok) throw new Error(await errorText(res));
  return true;
}

$("start-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("start-error").textContent = "";
  try {
    const started = await startLesson(overwrite => post("api/teacher/session/start", {
      taskCount: Number($("task-count").value),
      className: $("start-class").value,
      topic: $("start-topic").value,
      overwrite,
    }));
    if (started) $("start-topic").value = "";
  } catch (e) {
    $("start-error").textContent = e.message;
  }
});

// ---- Zapisane lekcje ----

async function loadSaves() {
  $("saves-error").textContent = "";
  try {
    const { path, saves } = await (await api("GET", "api/teacher/saves")).json();
    $("saves-path").textContent = path;
    renderSaves(saves);
  } catch (e) {
    $("saves-error").textContent = e.message;
  }
}

function renderSaves(saves) {
  $("saves-empty").classList.toggle("hidden", saves.length > 0);
  $("saves-wrap").classList.toggle("hidden", saves.length === 0);
  $("saves-list").replaceChildren(...saves.map(s => {
    const button = (text, className, onClick) => {
      const b = el("button", { type: "button", className, textContent: text });
      b.addEventListener("click", onClick);
      return b;
    };
    const actions = el("td", { className: "actions" });
    if (!s.broken) {
      actions.append(
        button("Wczytaj", "", () => loadSave(s)),
        button("Szablon", "secondary", () => openTemplate(s)),
        button("ZIP", "secondary", () => { location.href = saveUrl(s.name, "/zip"); }));
    }
    actions.append(button("Usuń", "danger", () => deleteSave(s)));
    const modified = new Date(s.modified).toLocaleString("pl-PL", { dateStyle: "short", timeStyle: "short" });
    if (s.broken) {
      return el("tr", {},
        el("td", { className: "broken", colSpan: 6, textContent: `${s.name} – uszkodzony zapis` }),
        el("td", { textContent: modified }),
        actions);
    }
    return el("tr", {},
      el("td", { textContent: s.className }),
      el("td", { textContent: formatDate(s.date) }),
      el("td", { textContent: s.topic }),
      el("td", { textContent: s.tasks }),
      el("td", { textContent: s.students }),
      el("td", { textContent: s.files }),
      el("td", { textContent: modified }),
      actions);
  }));
}

async function loadSave(s) {
  $("saves-error").textContent = "";
  try { await api("POST", saveUrl(s.name, "/load")); } catch (e) { $("saves-error").textContent = e.message; }
}

async function deleteSave(s) {
  if (!confirm(`Usunąć zapis „${s.name}”?\nTego nie da się cofnąć.`)) return;
  $("saves-error").textContent = "";
  try { await api("DELETE", saveUrl(s.name)); } catch (e) { $("saves-error").textContent = e.message; }
  await loadSaves();
}

// Wczytanie lekcji z ZIP-a: plik idzie w treści żądania; ta sama nazwa zapisu = pytanie o nadpisanie.
$("zip-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("zip-error").textContent = "";
  const input = $("zip-input");
  const button = ev.submitter;
  button.disabled = true;
  button.textContent = "Wczytywanie…";
  try {
    const started = await startLesson(overwrite => fetch(`api/teacher/saves/import?overwrite=${overwrite}`, {
      method: "POST",
      headers: { "Content-Type": "application/zip" },
      body: input.files[0],
    }).then(async res => {
      if (res.status === 401) { await unauthorized(); throw new Error("Wymagane logowanie"); }
      if (res.status === 413) throw new Error("Plik jest za duży (limit 1 GB).");
      return res;
    }));
    if (started) input.value = "";
  } catch (e) {
    $("zip-error").textContent = e.message;
  } finally {
    button.disabled = false;
    button.textContent = "Wczytaj z ZIP-a";
  }
});

let templateSource = null;

function openTemplate(s) {
  templateSource = s;
  $("template-source").textContent = `Zadania z „${s.name}” – bez uczniów i wyników, z dzisiejszą datą.`;
  $("template-class").value = "";
  $("template-topic").value = s.topic;
  $("template-error").textContent = "";
  $("template-dialog").showModal();
  $("template-class").focus();
}

$("template-form").addEventListener("submit", async ev => {
  if (ev.submitter?.value !== "ok") return; // Anuluj – dialog zamyka się sam
  ev.preventDefault();
  $("template-error").textContent = "";
  try {
    const started = await startLesson(overwrite => post(saveUrl(templateSource.name, "/template"), {
      className: $("template-class").value,
      topic: $("template-topic").value,
      overwrite,
    }));
    if (started) $("template-dialog").close();
  } catch (e) {
    $("template-error").textContent = e.message;
  }
});

$("import-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("import-error").textContent = "";
  const input = $("import-input");
  try {
    const started = await startLesson(overwrite => {
      const form = new FormData();
      form.append("file", input.files[0]);
      form.append("className", $("import-class").value);
      form.append("topic", $("import-topic").value);
      form.append("overwrite", String(overwrite));
      return post("api/teacher/session/import", form);
    });
    if (started) input.value = "";
  } catch (e) {
    $("import-error").textContent = e.message;
  }
});

$("add-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  try {
    await api("POST", "api/teacher/tasks", { title: $("add-title").value });
    $("add-title").value = "";
  } catch (e) {
    alert(e.message);
  }
});

$("upload-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("upload-error").textContent = "";
  const input = $("upload-input");
  const form = new FormData();
  for (const file of input.files) form.append("files", file);
  form.append("task", $("upload-task").value);
  const checked = [...document.querySelectorAll('input[name="upload-category"]:checked')];
  for (const box of checked) form.append("categories", box.value);
  const button = ev.submitter;
  button.disabled = true;
  button.textContent = "Wysyłanie…";
  try {
    const res = await fetch("api/teacher/files", { method: "POST", body: form });
    if (res.status === 401) { await unauthorized(); return; }
    if (res.status === 413) throw new Error("Plik jest za duży (limit 200 MB).");
    if (!res.ok) throw new Error(await errorText(res));
    input.value = "";
    for (const box of checked) box.checked = false;
  } catch (e) {
    $("upload-error").textContent = e.message;
  } finally {
    button.disabled = false;
    button.textContent = "Udostępnij";
  }
});

$("roster-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("roster-error").textContent = "";
  $("roster-result").textContent = "";
  const input = $("roster-input");
  const form = new FormData();
  form.append("file", input.files[0]);
  try {
    const res = await fetch("api/teacher/roster", { method: "POST", body: form });
    if (res.status === 401) { await unauthorized(); return; }
    if (!res.ok) throw new Error(await errorText(res));
    const r = await res.json();
    $("roster-result").textContent = `Wczytano: nowych uczniów ${r.added}, dopasowanych do już obecnych ${r.matched}.`;
    input.value = "";
  } catch (e) {
    $("roster-error").textContent = e.message;
  }
});

$("lesson-zip").addEventListener("click", () => { if (currentSave) location.href = saveUrl(currentSave, "/zip"); });

$("end").addEventListener("click", async () => {
  if (!confirm("Zakończyć lekcję?\nStan i udostępnione pliki są zapisane na serwerze – wczytasz je z listy „Zapisane lekcje”.")) return;
  try { await api("POST", "api/teacher/session/end"); } catch (e) { alert(e.message); }
});

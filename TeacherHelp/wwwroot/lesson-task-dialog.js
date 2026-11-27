// Panel nauczyciela, aplikacja „Lekcja” – okno zadania: tytuł, treść wspólna i warianty dla grup, pliki zadania.
import { $, el, api, errorText, unauthorized } from "./teacher-common.js";
import { createEditor } from "./teacher-editor.js";
import { state, roomApi } from "./lesson-state.js";
import { formatSize, groupsLabel } from "./lesson-format.js";

const taskEditor = createEditor({
  editor: $("task-editor"),
  toolbar: $("editor-toolbar"),
  imageInput: $("editor-image"),
  linkBox: $("link-box"),
  linkInput: $("link-input"),
  linkOk: $("link-ok"),
  linkCancel: $("link-cancel"),
  onError: message => { $("task-error").textContent = message; },
  uploadUrl: () => `${roomApi()}/images`,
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

const IMAGES_BUSY = "Poczekaj, aż obrazki się wyślą.";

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
    $("task-error").textContent = IMAGES_BUSY;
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

// ---- Pliki zadania: nowe czekają w przeglądarce, usunięte są tylko zaznaczone – serwer dostaje zmiany po „Zapisz” ----

let newFiles = []; // { file, categories: Set }
let removedFiles = new Set(); // id plików już udostępnionych, które usuwamy

function groupBoxes(categories, onChange) {
  return el("span", { className: "groups", title: "Bez zaznaczenia plik widzą wszyscy uczniowie" }, "dla grup:",
    ...["A", "B", "C"].map(g => {
      const box = el("input", { type: "checkbox", checked: categories.has(g) });
      box.addEventListener("change", () => { box.checked ? categories.add(g) : categories.delete(g); onChange?.(); });
      return el("label", {}, box, ` ${g}`);
    }));
}

// Lista plików w otwartym oknie zadania (rysowana też po każdej zmianie plików na serwerze).
export function renderTaskFiles() {
  const existing = (state.lastDashboard?.files ?? []).filter(f => f.taskNumber === editedTask);
  const rows = existing.map(f => {
    const removed = removedFiles.has(f.id);
    const toggle = el("button", { type: "button", className: removed ? "secondary" : "danger", textContent: removed ? "Przywróć" : "Usuń" });
    toggle.addEventListener("click", () => {
      removed ? removedFiles.delete(f.id) : removedFiles.add(f.id);
      renderTaskFiles();
    });
    return el("li", { className: removed ? "removed" : "" },
      el("a", { href: `api/files/${encodeURIComponent(f.id)}`, download: f.name, textContent: f.name }),
      el("span", { className: "muted", textContent: ` ${formatSize(f.size)} · ${removed ? "zostanie usunięty" : groupsLabel(f.categories)} ` }),
      toggle);
  });
  rows.push(...newFiles.map(item => {
    const remove = el("button", { type: "button", className: "secondary", textContent: "Usuń" });
    remove.addEventListener("click", () => {
      newFiles = newFiles.filter(x => x !== item);
      renderTaskFiles();
    });
    return el("li", { className: "pending" },
      el("span", { textContent: item.file.name }),
      el("span", { className: "muted", textContent: ` ${formatSize(item.file.size)} · nowy ` }),
      groupBoxes(item.categories), remove);
  }));
  if (!rows.length) rows.push(el("li", { className: "muted", textContent: "Brak plików." }));
  $("task-files").replaceChildren(...rows);
}

$("task-file-add").addEventListener("click", () => $("task-file-input").click());
$("task-file-input").addEventListener("change", () => {
  // Nowy plik dostaje grupę z otwartej zakładki treści (np. „Grupa A”) – zwykle o to chodzi.
  for (const file of $("task-file-input").files)
    newFiles.push({ file, categories: new Set(currentTab ? [currentTab] : []) });
  $("task-file-input").value = "";
  renderTaskFiles();
});

/** Wysyła pliki dla uczniów (task = numer zadania albo null = materiały ogólne). Rzuca Error z komunikatem. */
export async function uploadFiles(files, task, categories) {
  const form = new FormData();
  for (const file of files) form.append("files", file);
  form.append("task", task == null ? "" : String(task));
  for (const c of categories) form.append("categories", c);
  const res = await fetch(`${roomApi()}/files`, { method: "POST", body: form });
  if (res.status === 401) { await unauthorized(); throw new Error("Zaloguj się ponownie."); }
  if (res.status === 413) throw new Error("Plik jest za duży (limit 200 MB).");
  if (!res.ok) throw new Error(await errorText(res));
}

// Zmiany plików zadania; co się udało, znika z kolejki (ponowne „Zapisz” wyśle tylko resztę).
async function saveTaskFiles(number, save) {
  for (const id of [...removedFiles]) {
    try { await api("DELETE", `${roomApi()}/files/${encodeURIComponent(id)}`); }
    catch (e) { if (!/not found/i.test(e.message)) throw e; } // już usunięty (np. w oknie „Pliki dla uczniów”)
    removedFiles.delete(id);
  }
  const batches = new Map();
  for (const item of newFiles) {
    const key = [...item.categories].sort().join("");
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(item);
  }
  let i = 0;
  for (const [key, items] of batches) {
    save.textContent = `Wysyłanie plików… (${++i}/${batches.size})`;
    await uploadFiles(items.map(x => x.file), number, [...key]);
    newFiles = newFiles.filter(x => !items.includes(x));
  }
}

export function openTask(t) {
  editedTask = t.number;
  newFiles = [];
  removedFiles = new Set();
  renderTaskFiles();
  drafts = { "": t.description ?? "", ...(t.groupDescriptions ?? {}) };
  currentTab = "";
  $("task-dialog-title").textContent = `Zadanie ${t.number}`;
  $("task-title").value = t.title ?? "";
  $("task-approval").checked = !!t.requiresApproval;
  $("task-hidden").checked = !!t.hidden;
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
    $("task-error").textContent = IMAGES_BUSY;
    return;
  }
  drafts[currentTab] = taskEditor.html;
  const groupDescriptions = Object.fromEntries(["A", "B", "C"].map(g => [g, RichText.sanitize(drafts[g] ?? "")]));
  $("task-error").textContent = "";
  const save = $("task-save");
  save.disabled = true;
  try {
    await api("PUT", `${roomApi()}/tasks/${editedTask}`, {
      title: $("task-title").value,
      description: RichText.sanitize(drafts[""] ?? ""),
      groupDescriptions,
      requiresApproval: $("task-approval").checked,
      hidden: $("task-hidden").checked,
    });
    await saveTaskFiles(editedTask, save);
    $("task-dialog").close();
  } catch (e) {
    $("task-error").textContent = e.message;
    renderTaskFiles();
  } finally {
    save.disabled = false;
    save.textContent = "Zapisz";
  }
});

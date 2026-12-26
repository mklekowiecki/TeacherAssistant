// Panel nauczyciela, aplikacja „Lekcja” – okno startowe pokoju: nowa lekcja, zapisane lekcje (wczytanie, szablon,
// ZIP, usunięcie) oraz wczytanie lekcji z ZIP-a i z pliku CSV.
import { $, el, api, errorText, unauthorized, emptyRow } from "./teacher-common.js";
import { roomApi, saveUrl } from "./lesson-state.js";
import { formatDate, fold } from "./lesson-format.js";
import { loadClasses, classChoice, resetClassChoice } from "./lesson-class-choice.js";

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

// Okno „Ta lekcja już jest zapisana”: "overwrite", "load" albo "cancel".
function askExists(name) {
  const dialog = $("exists-dialog");
  $("exists-name").textContent = `„${name}”`;
  dialog.returnValue = "cancel";
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue || "cancel"), { once: true }));
}

// Rozpoczyna lekcję (nową, z CSV, z ZIP-a albo z szablonu). send(overwrite) wysyła żądanie.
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

// Formularz startu lekcji z komunikatem błędu pod nim. run() zwraca true, gdy lekcja się zaczęła (wtedy done()).
function onStartSubmit(formId, errorId, run, done) {
  $(formId).addEventListener("submit", async ev => {
    if (ev.submitter?.value === "cancel") return; // Anuluj w oknie – dialog zamyka się sam
    ev.preventDefault();
    $(errorId).textContent = "";
    try {
      if (await run(ev)) done?.();
    } catch (e) {
      $(errorId).textContent = e.message;
      loadClasses(); // wybraną klasę mógł ktoś właśnie usunąć w Zamku
    }
  });
}

onStartSubmit("start-form", "start-error",
  () => startLesson(overwrite => post(`${roomApi()}/session/start`, {
    taskCount: Number($("task-count").value),
    ...classChoice("start"),
    topic: $("start-topic").value,
    overwrite,
    helpVisible: $("start-help-visible").checked,
    pointsPerTask: Number($("start-points-task").value),
    pointsPerHelp: Number($("start-points-help").value),
  })),
  () => { $("start-topic").value = ""; resetClassChoice("start"); });

onStartSubmit("import-form", "import-error",
  () => startLesson(overwrite => {
    const form = new FormData();
    form.append("file", $("import-input").files[0]);
    form.append("className", $("import-class").value);
    form.append("topic", $("import-topic").value);
    form.append("overwrite", String(overwrite));
    return post(`${roomApi()}/session/import`, form);
  }),
  () => { $("import-input").value = ""; });

// Wczytanie lekcji z ZIP-a: plik idzie w treści żądania; ta sama nazwa zapisu = pytanie o nadpisanie.
onStartSubmit("zip-form", "zip-error", async ev => {
  const button = ev.submitter;
  button.disabled = true;
  button.textContent = "Wczytywanie…";
  try {
    return await startLesson(overwrite => fetch(`${roomApi()}/saves/import?overwrite=${overwrite}`, {
      method: "POST",
      headers: { "Content-Type": "application/zip" },
      body: $("zip-input").files[0],
    }).then(async res => {
      if (res.status === 401) { await unauthorized(); throw new Error("Wymagane logowanie"); }
      if (res.status === 413) throw new Error("Plik jest za duży (limit 1 GB).");
      return res;
    }));
  } finally {
    button.disabled = false;
    button.textContent = "Wczytaj z ZIP-a";
  }
}, () => { $("zip-input").value = ""; });

// ---- Zapisane lekcje: szukanie, filtr klasy i sortowanie kolumn (zostają przy odświeżeniu listy) ----

let allSaves = [];
let savesQuery = "";
let savesClass = "all";
let savesSort = { key: "modified", dir: "desc" };
let savesShowOlder = false; // rozwinięta grupa „Starsze lekcje” (zwija się znów przy kolejnym wejściu na ekran)

const OLD_AFTER_DAYS = 30; // starsze niż tyle dni (wg modyfikacji) chowamy za „Pokaż starsze”
const MIN_OLD_TO_GROUP = 3; // nie ma sensu zwijać dla garstki starych zapisów

export async function loadSaves() {
  $("saves-error").textContent = "";
  try {
    const { path, saves } = await (await api("GET", `${roomApi()}/saves`)).json();
    $("saves-path").textContent = path;
    allSaves = saves;
    rerenderSaves();
  } catch (e) {
    $("saves-error").textContent = e.message;
  }
}

const SORT_VALUE = {
  className: s => s.broken ? "" : (s.className ?? ""),
  date: s => s.broken ? "" : (s.date ?? ""),
  topic: s => s.broken ? s.name : (s.topic ?? ""),
  tasks: s => s.broken ? -1 : s.tasks,
  students: s => s.broken ? -1 : s.students,
  files: s => s.broken ? -1 : s.files,
  modified: s => s.modified,
};

function compareSaves(a, b) {
  const value = SORT_VALUE[savesSort.key];
  const va = value(a), vb = value(b);
  const cmp = typeof va === "number" ? va - vb : String(va).localeCompare(String(vb), "pl", { numeric: true, sensitivity: "base" });
  return savesSort.dir === "asc" ? cmp : -cmp;
}

function rerenderSaves() {
  renderClassFilter();
  const query = fold(savesQuery.trim());
  const visible = allSaves.filter(s => matchesClass(s) && matchesQuery(s, query));
  visible.sort(compareSaves);
  const filtered = visible.length !== allSaves.length;
  $("saves-filter-count").textContent = filtered ? `Widać ${visible.length} z ${allSaves.length}` : "";
  for (const th of $("saves-thead").querySelectorAll("th[data-sort]")) {
    const active = th.dataset.sort === savesSort.key;
    th.setAttribute("aria-sort", active ? (savesSort.dir === "asc" ? "ascending" : "descending") : "none");
  }
  renderSaves(visible, allSaves.length);
}

function matchesClass(s) {
  return savesClass === "all" || (!s.broken && s.className === savesClass);
}

function matchesQuery(s, query) {
  if (!query) return true;
  if (s.broken) return fold(s.name).includes(query);
  return fold(s.className ?? "").includes(query) || fold(s.topic ?? "").includes(query);
}

function renderClassFilter() {
  const wrap = $("saves-class-filter");
  const classes = [...new Set(allSaves.filter(s => !s.broken && s.className).map(s => s.className))]
    .sort((a, b) => a.localeCompare(b, "pl"));
  wrap.classList.toggle("hidden", classes.length < 2);
  if (classes.length < 2) { wrap.replaceChildren(); return; }
  const pill = (value, label, count) => {
    const b = el("button", { type: "button" }, `${label} `, el("span", { className: "pill-count", textContent: String(count) }));
    b.dataset.classFilter = value;
    b.setAttribute("aria-pressed", String(savesClass === value));
    return b;
  };
  wrap.replaceChildren(
    pill("all", "Wszystkie", allSaves.filter(s => !s.broken).length),
    ...classes.map(c => pill(c, c, allSaves.filter(s => !s.broken && s.className === c).length)));
}

function clearSavesFilterButton() {
  const btn = el("button", { type: "button", className: "secondary", textContent: "Pokaż wszystkie" });
  btn.addEventListener("click", () => {
    savesQuery = "";
    savesClass = "all";
    $("saves-search").value = "";
    rerenderSaves();
  });
  return btn;
}

$("saves-search").addEventListener("input", () => { savesQuery = $("saves-search").value; rerenderSaves(); });
$("saves-search").addEventListener("keydown", ev => {
  if (ev.key === "Escape" && savesQuery) { ev.preventDefault(); $("saves-search").value = ""; savesQuery = ""; rerenderSaves(); }
});
$("saves-class-filter").addEventListener("click", ev => {
  const btn = ev.target.closest("button[data-class-filter]");
  if (!btn) return;
  savesClass = btn.dataset.classFilter;
  rerenderSaves();
});
$("saves-thead").addEventListener("click", ev => {
  const th = ev.target.closest("th[data-sort]");
  if (!th) return;
  const key = th.dataset.sort;
  savesSort = savesSort.key === key ? { key, dir: savesSort.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" };
  rerenderSaves();
});

function saveRow(s, mostRecent) {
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
  const recent = s.name === mostRecent;
  return el("tr", { className: recent ? "save-recent" : "" },
    el("td", {}, s.className, ...(recent ? [el("span", { className: "badge", textContent: "Ostatnia" })] : [])),
    el("td", { textContent: formatDate(s.date) }),
    el("td", { textContent: s.topic }),
    el("td", { textContent: s.tasks }),
    el("td", { textContent: s.students }),
    el("td", { textContent: s.files }),
    el("td", { textContent: modified }),
    actions);
}

// „Starsze lekcje” chowamy za przełącznikiem, gdy nic nie jest filtrowane i jest ich dość dużo – długa lista zapisów
// zostaje czytelna, a ostatnio używane są od razu widoczne. Sortowanie inną kolumną niż „Zmieniono” wyłącza grupowanie.
function olderToggle(count) {
  const btn = el("button", {
    type: "button", className: "secondary saves-older-toggle",
    textContent: `${savesShowOlder ? "▲ Ukryj" : "▼ Pokaż"} starsze lekcje (${count})`,
  });
  btn.addEventListener("click", () => { savesShowOlder = !savesShowOlder; rerenderSaves(); });
  return el("tr", { className: "saves-divider" }, el("td", { colSpan: 8 }, btn));
}

function renderSaves(saves, total) {
  $("saves-empty").classList.toggle("hidden", total > 0);
  $("saves-wrap").classList.toggle("hidden", total === 0);
  if (total > 0 && saves.length === 0) {
    $("saves-list").replaceChildren(emptyRow(8, { icon: "🔍", title: "Nic nie pasuje do filtra", action: clearSavesFilterButton() }));
    return;
  }
  const mostRecent = allSaves.find(s => !s.broken)?.name ?? null;
  const cutoff = Date.now() - OLD_AFTER_DAYS * 24 * 60 * 60 * 1000;
  const isOld = s => new Date(s.modified).getTime() < cutoff;
  const older = saves.filter(isOld);
  const grouping = savesSort.key === "modified" && savesClass === "all" && !savesQuery.trim() && older.length >= MIN_OLD_TO_GROUP;
  if (!grouping) {
    $("saves-list").replaceChildren(...saves.map(s => saveRow(s, mostRecent)));
    return;
  }
  const recent = saves.filter(s => !isOld(s));
  $("saves-list").replaceChildren(
    ...recent.map(s => saveRow(s, mostRecent)),
    olderToggle(older.length),
    ...(savesShowOlder ? older.map(s => saveRow(s, mostRecent)) : []));
}

async function loadSave(s) {
  $("saves-error").textContent = "";
  try { await api("POST", saveUrl(s.name, "/load")); } catch (e) { $("saves-error").textContent = e.message; }
}

async function deleteSave(s) {
  if (!await ui.confirm(`Usunąć zapis „${s.name}”?\nTego nie da się cofnąć.`, { yes: "Usuń", danger: true })) return;
  $("saves-error").textContent = "";
  try { await api("DELETE", saveUrl(s.name)); } catch (e) { $("saves-error").textContent = e.message; }
  await loadSaves();
}

// ---- Szablon: zadania z zapisu dla innej klasy ----

let templateSource = null;

function openTemplate(s) {
  templateSource = s;
  $("template-source").textContent = `Zadania z „${s.name}” – bez uczniów i wyników, z dzisiejszą datą.`;
  resetClassChoice("template");
  $("template-class").value = "";
  $("template-topic").value = s.topic;
  $("template-error").textContent = "";
  $("template-dialog").showModal();
  ($("template-class-id").parentElement.classList.contains("hidden") ? $("template-class") : $("template-class-id")).focus();
}

onStartSubmit("template-form", "template-error",
  () => startLesson(overwrite => post(saveUrl(templateSource.name, "/template"), {
    ...classChoice("template"),
    topic: $("template-topic").value,
    overwrite,
  })),
  () => $("template-dialog").close());

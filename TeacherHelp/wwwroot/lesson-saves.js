// Panel nauczyciela, aplikacja „Lekcja” – okno startowe pokoju: nowa lekcja, zapisane lekcje (wczytanie, użycie w innej klasie,
// ZIP, usunięcie) oraz wczytanie lekcji z ZIP-a i z pliku CSV.
import { $, el, api, errorText, unauthorized, emptyState, isVisible } from "./teacher-common.js";
import { roomApi, saveUrl } from "./lesson-state.js";
import { dayText, fold, plural, pupilsText } from "./lesson-format.js";
import { classBadge, fillPicker, isShortClass, moreMenu } from "./lesson-ui.js";
import { loadClasses, classChoice, resetClassChoice, setStartClassHandler } from "./lesson-class-choice.js";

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
      loadClasses(); // wybraną klasę mógł ktoś właśnie usunąć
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

const taskCount = $("task-count");
for (const [id, step] of [["task-less", -1], ["task-more", 1]]) $(id).addEventListener("click", () => {
  taskCount.value = Math.min(Number(taskCount.max), Math.max(Number(taskCount.min), (Number(taskCount.value) || 0) + step));
});

// Punkty i prośby o pomoc są zwinięte – co jest ustawione, widać w nagłówku.
const settings = $("start-settings");
function describeSettings() {
  const task = Number($("start-points-task").value), help = Number($("start-points-help").value);
  $("start-settings-info").textContent = [
    task === help ? `po ${task} pkt za zadanie i pomoc` : `${task} pkt za zadanie, ${help} pkt za pomoc`,
    $("start-help-visible").checked ? "klasa widzi prośby o pomoc" : "prośby o pomoc widzisz tylko Ty",
  ].join(", ");
}
settings.addEventListener("input", describeSettings);
settings.addEventListener("invalid", () => { settings.open = true; }, true); // błąd w zwiniętym polu musi być widać
describeSettings();

// ---- Wczytanie z pliku: ZIP zaczyna się od wyboru pliku, stary CSV ma okno z klasą i tematem ----

$("zip-pick").addEventListener("click", () => { $("saves-import").hidePopover(); $("zip-input").click(); });
$("zip-input").addEventListener("change", async () => {
  const file = $("zip-input").files[0];
  if (!file) return;
  const button = $("saves-import-open");
  $("saves-error").textContent = "";
  button.disabled = true;
  button.lastChild.textContent = "Wczytywanie…";
  try {
    // Plik idzie w treści żądania; ta sama nazwa zapisu = pytanie o nadpisanie.
    await startLesson(overwrite => fetch(`${roomApi()}/saves/import?overwrite=${overwrite}`, {
      method: "POST",
      headers: { "Content-Type": "application/zip" },
      body: file,
    }).then(async res => {
      if (res.status === 401) { await unauthorized(); throw new Error("Wymagane logowanie"); }
      if (res.status === 413) throw new Error("Plik jest za duży (limit 1 GB).");
      return res;
    }));
  } catch (e) {
    $("saves-error").textContent = e.message;
  } finally {
    $("zip-input").value = ""; // ten sam plik można wybrać jeszcze raz
    button.disabled = false;
    button.lastChild.textContent = "Wczytaj z pliku";
  }
});

$("csv-pick").addEventListener("click", () => {
  $("saves-import").hidePopover();
  $("import-error").textContent = "";
  $("import-dialog").showModal();
});

onStartSubmit("import-form", "import-error",
  () => startLesson(overwrite => {
    const form = new FormData();
    form.append("file", $("import-input").files[0]);
    form.append("className", $("import-class").value);
    form.append("topic", $("import-topic").value);
    form.append("overwrite", String(overwrite));
    return post(`${roomApi()}/session/import`, form);
  }),
  () => { $("import-input").value = ""; $("import-dialog").close(); });

// ---- Zapisane lekcje: szukanie, klasa i kolejność (zostają przy odświeżeniu listy) ----

const ALL = "";
const DAY = 24 * 60 * 60 * 1000;
const RECENT_DAYS = 7, OLD_DAYS = 30; // granice grup, liczone od ostatniej zmiany zapisu
const MIN_OLD_TO_GROUP = 3; // nie ma sensu zwijać dla garstki starych zapisów

let allSaves = []; // z serwera: najpierw ostatnio zmieniane
let savesClass = ALL;
let showOlder = false;
let startClass = null; // klasa zaznaczona w formularzu nowej lekcji

export async function loadSaves() {
  $("saves-error").textContent = "";
  try {
    const { path, saves } = await (await api("GET", `${roomApi()}/saves`)).json();
    $("saves-path").textContent = path;
    allSaves = saves;
    drawFilters();
    drawSaves();
    drawLast();
  } catch (e) {
    $("saves-error").textContent = e.message;
  }
}

function drawFilters() {
  const names = [...new Set(allSaves.filter(s => !s.broken && s.className).map(s => s.className))]
    .sort((a, b) => a.localeCompare(b, "pl", { numeric: true }));
  if (!names.includes(savesClass)) savesClass = ALL;
  fillPicker($("saves-class"), [[ALL, "Wszystkie klasy", allSaves.length],
    ...names.map(n => [n, n, allSaves.filter(s => s.className === n).length])], savesClass);
  $("saves-class").classList.toggle("hidden", names.length < 2);
  if (!$("saves-sort").options.length) fillPicker($("saves-sort"), [["newest", "Najnowsze"], ["topic", "Według tematu"]], "newest");
  $("saves-filter").classList.toggle("hidden", allSaves.length < 2);
}

const topicOf = s => s.broken ? s.name : s.topic || "Bez tematu";

function drawSaves() {
  const query = fold($("saves-search").value.trim());
  const found = allSaves.filter(s => (savesClass === ALL || s.className === savesClass)
    && (!query || fold(`${s.className ?? ""} ${topicOf(s)}`).includes(query)));
  const byTopic = $("saves-sort").value === "topic";
  if (byTopic) found.sort((a, b) => topicOf(a).localeCompare(topicOf(b), "pl", { numeric: true, sensitivity: "base" }));
  const filtered = !!query || savesClass !== ALL;
  $("saves-count").textContent = filtered ? `Znalezione: ${found.length}` : "";

  const rows = list => el("ul", { className: "save-rows" }, ...list.map(saveRow));
  if (!allSaves.length) {
    $("saves-list").replaceChildren(emptyState({ icon: "🗂️", title: "Brak zapisanych lekcji", text: "Lekcja zapisze się tu sama." }));
  } else if (!found.length) {
    $("saves-list").replaceChildren(emptyState({ icon: "🔍", title: "Nic nie pasuje", action: showAllButton() }));
  } else if (filtered || byTopic) {
    $("saves-list").replaceChildren(rows(found));
  } else {
    $("saves-list").replaceChildren(...groupByAge(found, rows));
  }
}

// Bez szukania i filtra: ostatni tydzień, wcześniejsze i – zwinięte, gdy jest ich więcej – starsze niż miesiąc.
function groupByAge(saves, rows) {
  const age = s => (Date.now() - new Date(s.modified)) / DAY;
  const old = saves.filter(s => age(s) > OLD_DAYS);
  const hidden = old.length >= MIN_OLD_TO_GROUP ? old : [];
  const groups = [
    ["Ostatni tydzień", saves.filter(s => age(s) <= RECENT_DAYS)],
    ["Wcześniej", saves.filter(s => age(s) > RECENT_DAYS && !hidden.includes(s))],
  ].filter(([, list]) => list.length).flatMap(([name, list]) => [el("h3", { textContent: name }), rows(list)]);
  if (!hidden.length) return groups;
  const older = el("details", { open: showOlder }, el("summary", { textContent: `Starsze niż ${OLD_DAYS} dni (${hidden.length})` }), rows(hidden));
  older.addEventListener("toggle", () => { showOlder = older.open; });
  return [...groups, older];
}

function showAllButton() {
  const button = el("button", { type: "button", className: "secondary", textContent: "Pokaż wszystkie" });
  button.addEventListener("click", () => {
    $("saves-search").value = "";
    savesClass = $("saves-class").value = ALL;
    drawSaves();
    $("saves-search").focus();
  });
  return button;
}

$("saves-search").addEventListener("input", drawSaves);
$("saves-class").addEventListener("change", () => { savesClass = $("saves-class").value; drawSaves(); });
$("saves-sort").addEventListener("change", drawSaves);
// „/” – szukaj lekcji (gdy widać okno startowe i nic innego nie jest otwarte).
document.addEventListener("keydown", ev => {
  if (ev.key !== "/" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (ev.target.closest?.("input:not([type=radio], [type=checkbox]), textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
  if (!isVisible("saves-search")) return;
  ev.preventDefault();
  $("saves-search").focus();
});

const localDay = date => new Date(date).toLocaleDateString("sv-SE"); // RRRR-MM-DD

// „pt., 11 grudnia · 6 zadań · 20 uczniów”; dzień ostatniej zmiany tylko wtedy, gdy to nie dzień lekcji.
function saveInfo(s) {
  if (s.broken) return "uszkodzony zapis";
  const changed = localDay(s.modified);
  return [
    ...(isShortClass(s.className) ? [] : [s.className]),
    dayText(s.date),
    ...(changed === s.date ? [] : [`zmieniona ${dayText(changed)}`]),
    `${s.tasks} ${plural(s.tasks, "zadanie", "zadania", "zadań")}`,
    pupilsText(s.students),
    ...(s.files ? [`${s.files} ${plural(s.files, "plik", "pliki", "plików")}`] : []),
  ].join(" · ");
}

function saveRow(s) {
  const load = el("button", { type: "button", className: "secondary save-load", textContent: "Wczytaj", ariaLabel: `Wczytaj: ${topicOf(s)}, ${s.className}` });
  load.addEventListener("click", () => loadSave(s));
  const changed = `Zmieniono ${new Date(s.modified).toLocaleString("pl-PL", { dateStyle: "short", timeStyle: "short" })}`;
  const remove = { icon: "i-trash", label: "Usuń zapis", danger: true, onClick: () => deleteSave(s) };
  return el("li", { className: s.broken ? "broken" : "" },
    classBadge(s.broken ? "?" : s.className),
    el("div", {}, el("b", { textContent: topicOf(s) }), el("small", { textContent: saveInfo(s) })),
    ...(s.broken ? [] : [load]),
    ...moreMenu(topicOf(s), () => s.broken ? [remove, changed] : [
      { icon: "i-lekcja", label: "Wczytaj", hint: "Z uczniami i wynikami", onClick: () => loadSave(s) },
      { icon: "i-copy", label: "Użyj w innej klasie…", hint: "Te same zadania i pliki, bez uczniów i wyników", onClick: () => openTemplate(s) },
      { icon: "i-download", label: "Pobierz ZIP", hint: "Razem z plikami, np. na inny komputer", onClick: () => { location.href = saveUrl(s.name, "/zip"); } },
      "-", remove, changed]));
}

// Pod wyborem klasy: jej ostatnia lekcja do wczytania jednym kliknięciem.
function drawLast() {
  const last = startClass && allSaves.find(s => !s.broken && s.className === startClass.name);
  $("start-last").classList.toggle("hidden", !last);
  if (!last) { $("start-last").replaceChildren(); return; }
  const load = el("button", { type: "button", className: "secondary", textContent: "Wczytaj" });
  load.addEventListener("click", () => loadSave(last));
  $("start-last").replaceChildren(
    el("span", {}, `Ostatnia lekcja z ${last.className}: `, el("b", { textContent: topicOf(last) }), `, ${dayText(last.date)}`), load);
}
setStartClassHandler(cls => { startClass = cls; drawLast(); });

async function loadSave(s) {
  $("saves-error").textContent = "";
  try { await api("POST", saveUrl(s.name, "/load")); } catch (e) { $("saves-error").textContent = e.message; }
}

async function deleteSave(s) {
  if (!await ui.confirm(`Usunąć zapis „${s.name}”?\nPunkty z tej lekcji znikną też z zestawienia klasy. Tego nie da się cofnąć.`, { yes: "Usuń", danger: true })) return;
  $("saves-error").textContent = "";
  try { await api("DELETE", saveUrl(s.name)); } catch (e) { $("saves-error").textContent = e.message; }
  await loadSaves();
}

// ---- „Użyj w innej klasie”: zadania i pliki z zapisu, bez uczniów i wyników ----

let templateSource = null;

function openTemplate(s) {
  templateSource = s;
  $("template-source").textContent = `Zadania z „${s.name}” – bez uczniów i wyników, z dzisiejszą datą.`;
  resetClassChoice("template");
  $("template-class").value = "";
  $("template-topic").value = s.topic;
  $("template-error").textContent = "";
  $("template-dialog").showModal();
}

onStartSubmit("template-form", "template-error",
  () => startLesson(overwrite => post(saveUrl(templateSource.name, "/template"), {
    ...classChoice("template"),
    topic: $("template-topic").value,
    overwrite,
  })),
  () => $("template-dialog").close());

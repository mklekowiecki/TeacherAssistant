// Panel nauczyciela, aplikacja „Lekcja” – nagłówek trwającej lekcji: tytuł, stan autozapisu, kod pokoju, menu „⋯”
// oraz okna „Pliki dla uczniów” i „Lista klasy i grupy”.
import { $, el, api, errorText, unauthorized } from "./teacher-common.js";
import { state, roomApi, roomLink, roomPage, saveUrl } from "./lesson-state.js";
import { taskLabel, formatSize, formatDate, groupsLabel } from "./lesson-format.js";
import { openMenu, copyLink } from "./lesson-ui.js";
import { setHelpVisible } from "./lesson-hands.js";
import { openClassDialog } from "./lesson-class.js";
import { renderTaskFiles, uploadFiles } from "./lesson-task-dialog.js";
import { boardMenu } from "./lesson-board.js";

export function renderHeader(d) {
  const lesson = d.lesson;
  state.currentSave = lesson?.saveName ?? null;
  $("lesson-zip").classList.toggle("hidden", !lesson);
  $("lesson-title").textContent = lesson ? `${lesson.className} · ${lesson.topic}` : "Lekcja";
  $("lesson-live").textContent = lesson ? `Trwa · ${formatDate(lesson.date).slice(0, 5)}` : "Trwa";
  $("lesson-live").title = lesson ? `Lekcja z ${formatDate(lesson.date)}` : "";
  renderSaveStatus();
}

// Stan autozapisu w nagłówku lekcji: „Zapisano 12:25:26 jako „…”” albo czerwony błąd zapisu.
function renderSaveStatus() {
  const { currentSave } = state;
  const span = $("lesson-save");
  const status = state.saveStatus?.name === currentSave ? state.saveStatus : null;
  span.classList.toggle("save-error", !!status?.error);
  // Dyskretnie: sama ikona, szczegóły w dymku; tylko błąd zapisu jest widoczny jako tekst.
  let tip;
  if (!currentSave) { span.textContent = "💾"; tip = "Bez autozapisu"; }
  else if (!status) { span.textContent = "💾"; tip = `Autozapis jako „${currentSave}”`; }
  else if (status.error) { span.textContent = `⚠ Nie udało się zapisać lekcji: ${status.error}`; tip = status.error; }
  else {
    span.textContent = "✓";
    tip = `Zapisano ${new Date(status.at).toLocaleTimeString("pl-PL")} jako „${currentSave}”`;
  }
  span.title = tip;
}

// Wiadomość „saveStatus” z huba (code – pokój, z którego przyszła; brak = odpowiedź dla otwartego pokoju).
export function onSaveStatus(status, code) {
  if (code && code !== state.room) return;
  state.saveStatus = status;
  renderSaveStatus();
}

$("lesson-zip").addEventListener("click", () => { if (state.currentSave) location.href = saveUrl(state.currentSave, "/zip"); });

// ---- Menu „⋯” i okno z kodem pokoju ----

$("lesson-menu").addEventListener("click", () => {
  const d = state.lastDashboard;
  openMenu($("lesson-menu"), [
    { label: "Dodaj zadanie", onClick: addTask },
    { label: `Pliki dla uczniów (${d?.files.length ?? 0})`, onClick: () => $("files-dialog").showModal() },
    { label: "Lista klasy i grupy", onClick: () => $("roster-dialog").showModal() },
    { label: "Klasa widzi prośby o pomoc", checked: !!d?.helpVisible,
      title: "Uczniowie widzą, kto prosi o pomoc, i mogą kliknąć „Idę pomóc”", onClick: () => setHelpVisible(!d?.helpVisible) },
    { label: "Klasa idzie razem…", checked: d?.classTask != null,
      title: "Kto skończył, czeka na resztę klasy i może pomagać – następne zadanie otwierasz Ty", onClick: openClassDialog },
    { label: `Punktacja… (zadanie ${d?.scoring?.perTask ?? 1} · pomoc ${d?.scoring?.perHelp ?? 1})`,
      title: "Ile punktów za zatwierdzone zadanie i za pomoc koledze", onClick: openScoring },
    { label: "Nagrody", title: "Nagrody klasy z całego roku i katalog nagród",
      onClick: () => { location.hash = roomPage("nagrody"); } },
    { label: "Klasy", title: "Listy uczniów w tym pokoju", onClick: () => { location.hash = roomPage("klasy"); } },
    { label: "Zamek", title: "Tablet przy drzwiach: otwarcie wejścia, obecność i historia", onClick: () => { location.hash = roomPage("zamek"); } },
    ...boardMenu(),
    "-",
    { label: "Zakończ lekcję", danger: true, onClick: endLesson },
  ]);
});

function openScoring() {
  const scoring = state.lastDashboard?.scoring ?? { perTask: 1, perHelp: 1 };
  $("scoring-task").value = scoring.perTask;
  $("scoring-help").value = scoring.perHelp;
  $("scoring-error").textContent = "";
  $("scoring-dialog").showModal();
}

$("scoring-form").addEventListener("submit", async ev => {
  if (ev.submitter?.value !== "ok") return; // Anuluj – dialog zamyka się sam
  ev.preventDefault();
  $("scoring-error").textContent = "";
  try {
    await api("PUT", `${roomApi()}/scoring`, { perTask: Number($("scoring-task").value), perHelp: Number($("scoring-help").value) });
    $("scoring-dialog").close();
  } catch (e) {
    $("scoring-error").textContent = e.message;
  }
});

/** Duży kod i adres pokoju, np. na rzutnik. */
export function showCode() {
  $("code-big").textContent = state.room;
  $("code-links").replaceChildren(el("li", {}, el("code", { textContent: roomLink(state.room) })));
  $("code-dialog").showModal();
}
$("code-show").addEventListener("click", showCode);

$("code-copy").addEventListener("click", () => copyLink(roomLink(state.room)));

async function addTask() {
  const title = await ui.prompt("Nowe zadanie\nTytuł (można zostawić pusty i uzupełnić później).", "", { yes: "Dodaj" });
  if (title === null) return;
  try { await api("POST", `${roomApi()}/tasks`, { title }); } catch (e) { ui.toast(e.message, "error"); }
}

async function endLesson() {
  if (!await ui.confirm("Zakończyć lekcję?\nStan i udostępnione pliki są zapisane na serwerze – wczytasz je z listy „Zapisane lekcje”.", { yes: "Zakończ" })) return;
  try { await api("POST", `${roomApi()}/session/end`); } catch (e) { ui.toast(e.message, "error"); }
}

// ---- Okno „Pliki dla uczniów” ----

export function renderFiles(d) {
  $("files-count").textContent = d.files.length;
  if ($("task-dialog").open) renderTaskFiles();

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
  if (!await ui.confirm(`Usunąć plik „${f.name}”?`, { yes: "Usuń", danger: true })) return;
  try { await api("DELETE", `${roomApi()}/files/${encodeURIComponent(f.id)}`); } catch (e) { ui.toast(e.message, "error"); }
}

$("upload-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("upload-error").textContent = "";
  const input = $("upload-input");
  const checked = [...document.querySelectorAll('input[name="upload-category"]:checked')];
  const button = ev.submitter;
  button.disabled = true;
  button.textContent = "Wysyłanie…";
  try {
    await uploadFiles(input.files, null, checked.map(box => box.value));
    input.value = "";
    for (const box of checked) box.checked = false;
  } catch (e) {
    $("upload-error").textContent = e.message;
  } finally {
    button.disabled = false;
    button.textContent = "Udostępnij";
  }
});

// ---- Okno „Lista klasy i grupy” ----

export function renderRosterState(d, groups) {
  const counts = ["A", "B", "C"].map(c => `${c}: ${d.students.filter(s => s.category === c).length}`);
  const noGroup = d.students.filter(s => !s.category).length;
  $("roster-state").textContent = groups
    ? `(${counts.join(" · ")}${noGroup ? ` · bez grupy: ${noGroup}` : ""})`
    : "(nie wczytano)";
  $("roster-class").classList.toggle("hidden", !d.classId);
  $("roster-class-link").textContent = `„${d.lesson?.className ?? ""}”`;
  $("roster-class-link").href = roomPage(`klasy/${encodeURIComponent(d.classId ?? "")}`);
}

$("roster-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("roster-error").textContent = "";
  $("roster-result").textContent = "";
  const input = $("roster-input");
  const form = new FormData();
  form.append("file", input.files[0]);
  try {
    const res = await fetch(`${roomApi()}/roster`, { method: "POST", body: form });
    if (res.status === 401) { await unauthorized(); return; }
    if (!res.ok) throw new Error(await errorText(res));
    const r = await res.json();
    $("roster-result").textContent = `Wczytano: nowych uczniów ${r.added}, dopasowanych do już obecnych ${r.matched}.`;
    input.value = "";
  } catch (e) {
    $("roster-error").textContent = e.message;
  }
});

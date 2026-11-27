// Panel nauczyciela, aplikacja „Lekcja” – tabela uczniów: nagłówek z zadaniami, wiersze ze stanem zadań,
// wyszukiwanie i filtr stanu (filtr zostaje przy kolejnych zmianach z serwera), grupa i menu ucznia.
import { $, el, api, emptyRow } from "./teacher-common.js";
import { state, roomApi, roomLink, hasGroups } from "./lesson-state.js";
import { taskLabel, fold } from "./lesson-format.js";
import { icon, avatar, openMenu } from "./lesson-ui.js";
import { handOf, handTask, lowerHand } from "./lesson-hands.js";
import { openCell, STATUS_LABELS } from "./lesson-review.js";
import { openTask } from "./lesson-task-dialog.js";

let studentQuery = "";
let studentShow = "all";

const hasStatus = (s, status) => (s.progress ?? []).some(p => p?.status === status);
const STUDENT_FILTERS = {
  all: () => true,
  pending: s => hasStatus(s, "Submitted"),
  needs: s => hasStatus(s, "NeedsWork"),
  help: s => handOf(s.id) !== undefined,
  offline: s => !s.connected,
};

// Nagłówek tabeli: uczeń, grupa (przy podziale na grupy), zadania (kliknięcie otwiera okno zadania), postęp.
export function renderStudentsHead(d, groups) {
  $("lesson-thead").replaceChildren(el("tr", {},
    el("th", { textContent: "Uczeń" }),
    ...(groups ? [el("th", { textContent: "Grupa", title: "Uczeń widzi tylko pliki swojej grupy i pliki dla wszystkich" })] : []),
    ...d.tasks.map(t => {
      const th = el("th", { className: `task${t.hidden ? " hidden-task" : ""}`, textContent: `Zad. ${t.number}`,
        title: `${taskLabel(t)}${t.hidden ? " · ukryte przed uczniami" : ""} – kliknij, aby edytować` });
      th.addEventListener("click", () => openTask(t));
      return th;
    }),
    el("th", { className: "progress-col", textContent: "Postęp" }),
    el("th", { className: "row-menu-col" })));
}

export function renderStudents(d, groups) {
  for (const btn of $("student-show").querySelectorAll("button")) {
    const key = btn.dataset.show;
    btn.querySelector(".pill-count").textContent = d.students.filter(STUDENT_FILTERS[key]).length;
    btn.setAttribute("aria-pressed", String(key === studentShow));
  }
  const query = fold(studentQuery.trim());
  const visible = d.students.filter(s => STUDENT_FILTERS[studentShow](s) && (!query || fold(s.name).includes(query)));
  const filtered = visible.length !== d.students.length;
  $("student-filter-count").textContent = filtered ? `Widać ${visible.length} z ${d.students.length}` : "";

  const columns = 3 + (groups ? 1 : 0) + d.tasks.length;
  if (!visible.length) {
    $("lesson-tbody").replaceChildren(d.students.length === 0
      ? emptyRow(columns, { icon: "👋", title: "Nikt jeszcze nie dołączył", text: "Uczniowie wchodzą pod adres:", code: roomLink(state.room) })
      : emptyRow(columns, { icon: "🔍", title: "Nikt nie pasuje do filtra", action: clearFilterButton() }));
    return;
  }

  $("lesson-tbody").replaceChildren(...visible.map(s => studentRow(d, s, groups)));
}

function studentRow(d, s, groups) {
  const progress = s.progress ?? [];
  const done = progress.filter(p => p?.status === "Approved").length;
  const percent = d.tasks.length ? Math.round(done * 100 / d.tasks.length) : 0;
  // „W toku” – pierwsze odblokowane, jeszcze niezgłoszone zadanie ucznia z otwartą przeglądarką.
  const current = s.connected ? progress.findIndex((p, i) => p?.status === "New" && !p.locked && !d.tasks[i]?.hidden) + 1 : 0;

  const hand = handOf(s.id);
  const sub = hand ? el("span", { className: "student-sub help", textContent: "Prosi o pomoc", title: `Prosi o pomoc – ${handTask(hand)}` })
    : !s.connected ? el("span", { className: "student-sub offline", textContent: "Niepołączony" })
    : null;
  const who = el("div", { className: "student-cell" }, avatar(s),
    el("div", { className: "student-text" }, el("span", { className: "student-name", textContent: s.name }), ...(sub ? [sub] : [])));

  const bar = el("span");
  bar.style.width = `${percent}%`;
  const progressCell = el("td", { className: "progress-cell", title: `Zatwierdzone zadania: ${done} z ${d.tasks.length}` },
    el("div", { className: "row-progress" }, el("span", { className: "row-bar" }, bar), el("span", { className: "row-pct", textContent: `${percent}%` })));

  const menu = el("button", { type: "button", className: "row-menu", title: "Odłącz albo usuń ucznia", ariaLabel: `Więcej: ${s.name}`, ariaHasPopup: "menu" },
    icon("i-more"));
  menu.addEventListener("click", () => openMenu(menu, [
    ...(s.connected ? [{ label: "Odłącz od komputera", title: "Uczeń wybierze siebie z listy na ekranie logowania – postęp zostaje",
      onClick: () => disconnectStudent(s) }] : []),
    ...(hand ? [{ label: "Opuść rękę", onClick: () => lowerHand(hand) }] : []),
    { label: "Usuń z lekcji", danger: true, onClick: () => removeStudent(s) },
  ]));

  return el("tr", { className: s.connected ? "" : "offline" },
    el("td", { className: "student-col" }, who),
    ...(groups ? [categoryCell(s)] : []),
    ...d.tasks.map(t => cellFor(s, t, t.number === current)),
    progressCell,
    el("td", { className: "row-menu-col" }, menu));
}

// Komórka ucznia × zadanie: przycisk w kolorze stanu (legenda pod tabelą).
function cellFor(s, t, current) {
  const p = s.progress?.[t.number - 1];
  const [kind, text, label] = p?.status === "Approved" ? ["yes", "✓", STATUS_LABELS.Approved]
    : p?.status === "Submitted" ? ["pending", "Sprawdź", STATUS_LABELS.Submitted]
    : p?.status === "NeedsWork" ? ["needs", "Popraw", STATUS_LABELS.NeedsWork]
    : p?.locked ? ["locked", "Zablok.", "zablokowane"]
    : current ? ["doing", "W toku", "w toku"]
    : ["todo", "—", "jeszcze nie zaczęte"];
  const btn = el("button", { type: "button", className: `cell-pill ${kind}`, textContent: text, title: `${s.name} · ${taskLabel(t)}: ${label}` });
  btn.addEventListener("click", () => openCell(s.id, t.number));
  return el("td", { className: `cell${t.hidden ? " hidden-task" : ""}` }, btn);
}

function categoryCell(s) {
  const select = el("select", { title: `Grupa: ${s.name}` },
    el("option", { value: "", textContent: "—" }),
    ...["A", "B", "C"].map(c => el("option", { value: c, textContent: c })));
  select.value = s.category ?? "";
  select.addEventListener("change", async () => {
    try {
      await api("PUT", `${roomApi()}/students/${encodeURIComponent(s.id)}/category`, { category: select.value || null });
    } catch (e) {
      ui.toast(e.message, "error");
      select.value = s.category ?? "";
    }
  });
  return el("td", { className: "category" }, select);
}

async function removeStudent(s) {
  if (!await ui.confirm(`Usunąć ucznia „${s.name}” z sesji?\nJego postęp zostanie utracony.`, { yes: "Usuń", danger: true })) return;
  try { await api("DELETE", `${roomApi()}/students/${encodeURIComponent(s.id)}`); } catch (e) { ui.toast(e.message, "error"); }
}

async function disconnectStudent(s) {
  if (!await ui.confirm(`Odłączyć ucznia „${s.name}” od komputera?\nPostęp zostaje, a uczeń wybierze siebie z listy przy ponownym wejściu.`, { yes: "Odłącz" })) return;
  try { await api("POST", `${roomApi()}/students/${encodeURIComponent(s.id)}/disconnect`); } catch (e) { ui.toast(e.message, "error"); }
}

// ---- Wyszukiwanie i filtr ----

function clearFilterButton() {
  const btn = el("button", { type: "button", className: "secondary", textContent: "Pokaż wszystkich" });
  btn.addEventListener("click", () => {
    studentQuery = "";
    studentShow = "all";
    $("student-search").value = "";
    rerenderStudents();
  });
  return btn;
}

function rerenderStudents() {
  const d = state.lastDashboard;
  if (d?.active) renderStudents(d, hasGroups(d));
}

$("student-search").addEventListener("input", () => { studentQuery = $("student-search").value; rerenderStudents(); });
$("student-search").addEventListener("keydown", ev => {
  if (ev.key === "Escape" && studentQuery) { ev.preventDefault(); $("student-search").value = ""; studentQuery = ""; rerenderStudents(); }
});
$("student-show").addEventListener("click", ev => {
  const btn = ev.target.closest("button[data-show]");
  if (!btn) return;
  studentShow = btn.dataset.show;
  rerenderStudents();
});
// „/” – szukaj ucznia (gdy lekcja jest na ekranie, nic nie jest edytowane i nie ma otwartego okna).
document.addEventListener("keydown", ev => {
  if (ev.key !== "/" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (ev.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
  if ($("session").closest(".hidden") || $("session").classList.contains("hidden")) return;
  ev.preventDefault();
  $("student-search").focus();
});

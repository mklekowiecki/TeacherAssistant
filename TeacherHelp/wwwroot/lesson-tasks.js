// Panel nauczyciela, aplikacja „Lekcja” – kafelki zadań nad tabelą uczniów: postęp klasy, ukrywanie zadań,
// a przed rozpoczęciem lekcji (nikt nic nie zgłosił) przeciąganie, żeby zmienić kolejność.
import { $, el, api } from "./teacher-common.js";
import { state, roomApi } from "./lesson-state.js";
import { taskLabel, contentLabel } from "./lesson-format.js";
import { icon } from "./lesson-ui.js";
import { openTask } from "./lesson-task-dialog.js";

let draggedTask = null; // numer przeciąganego zadania (w trakcie przeciągania nie rysujemy kafelków od nowa)
let movingTask = false; // czekamy na odpowiedź serwera po upuszczeniu

const canReorder = d => !d.started && d.tasks.length > 1;

// Kafelki rysujemy od nowa z najnowszego dashboardu (po upuszczeniu albo odpowiedzi serwera).
const redraw = () => { if (state.lastDashboard?.active) renderTaskCards(state.lastDashboard); };

export function renderTaskCards(d) {
  if (draggedTask !== null || movingTask) return; // dorysuje się po upuszczeniu
  const n = d.students.length;
  const reorder = canReorder(d);
  $("stats").classList.toggle("reorderable", reorder);
  $("reorder-hint").classList.toggle("hidden", !reorder);

  // Kafelki zadań: numer, tytuł, „N czeka” albo kłódka (zadanie zablokowane u wszystkich), pasek zatwierdzonych.
  const statsByNumber = new Map(d.stats.map(s => [s.number, s]));
  $("stats").replaceChildren(...d.tasks.map(t => {
    const s = statsByNumber.get(t.number);
    const bar = el("span");
    bar.style.width = `${n ? s.percent : 0}%`;
    const lockedForAll = !t.hidden && n > 0 && d.students.every(st => {
      const p = st.progress?.[t.number - 1];
      return p?.locked && p.status !== "Approved";
    });
    const head = el("div", { className: "tc-head" }, el("span", { className: "tc-num", textContent: `Misja ${t.number}` }));
    const side = el("div", { className: "tc-side" });
    if (s.pendingCount) side.append(el("span", { className: "tc-badge", textContent: `${s.pendingCount} czeka` }));
    else if (t.hidden) side.append(el("span", { className: "tc-hidden-tag", textContent: "ukryte" }));
    else if (lockedForAll) side.append(icon("i-lock", "tc-lock", "Zablokowane u wszystkich"));
    side.append(hideButton(t));
    head.append(side);
    const hint = reorder ? " · przeciągnij (albo Alt+←/→), aby zmienić kolejność" : "";
    const hiddenLabel = t.hidden ? " · ukryte przed uczniami" : "";
    const card = el("div", { className: `task-card${t.hidden ? " hidden-task" : ""}`,
      title: `${taskLabel(t)}${contentLabel(t)}${hiddenLabel} – kliknij, aby edytować${hint}`, tabIndex: 0 },
      head,
      el("div", { className: "tc-title", textContent: t.title || `Zadanie ${t.number}` }),
      el("div", { className: "tc-bar" }, bar),
      el("div", { className: "tc-count" }, el("b", { textContent: s.doneCount }), ` / ${n} zatwierdzone`));
    card.dataset.number = t.number;
    card.draggable = reorder;
    card.addEventListener("click", () => openTask(t));
    card.addEventListener("keydown", ev => {
      if (ev.target !== card) return; // Enter na przycisku „ukryj” go klika, nie otwiera edytora
      if (ev.key === "Enter") openTask(t);
      else if (reorder && ev.altKey && (ev.key === "ArrowLeft" || ev.key === "ArrowRight")) {
        ev.preventDefault();
        const to = t.number + (ev.key === "ArrowLeft" ? -1 : 1);
        if (to >= 1 && to <= d.tasks.length) moveTask(t.number, to, true);
      }
    });
    return card;
  }));
}

// Oko na kafelku: ukrywa zadanie przed całą klasą albo je odkrywa (w dowolnym momencie lekcji).
function hideButton(t) {
  const label = t.hidden ? `Odkryj zadanie ${t.number} – uczniowie je zobaczą` : `Ukryj zadanie ${t.number} przed uczniami`;
  const btn = el("button", { type: "button", className: `tc-eye${t.hidden ? " active" : ""}`, title: label },
    icon(t.hidden ? "i-eye-off" : "i-eye"));
  btn.setAttribute("aria-label", label);
  btn.setAttribute("aria-pressed", String(!!t.hidden));
  btn.draggable = false;
  btn.addEventListener("click", async ev => {
    ev.stopPropagation();
    btn.disabled = true;
    try {
      await api("POST", `${roomApi()}/tasks/${t.number}/hidden`, { hidden: !t.hidden });
    } catch (e) {
      ui.toast(e.message, "error");
      btn.disabled = false;
    }
  });
  return btn;
}

async function moveTask(from, to, refocus = false) {
  movingTask = true;
  try {
    await api("POST", `${roomApi()}/tasks/${from}/move`, { to });
  } catch (e) {
    ui.toast(e.message, "error");
  } finally {
    movingTask = false;
    // Serwer przysłał już (albo zaraz przyśle) dashboard z nową kolejnością – rysujemy z najnowszego.
    redraw();
    if (refocus) $("stats").querySelector(`.task-card[data-number="${to}"]`)?.focus();
  }
}

const stats = $("stats");
stats.addEventListener("dragstart", ev => {
  const card = ev.target.closest?.(".task-card");
  if (!card?.draggable) return;
  draggedTask = Number(card.dataset.number);
  card.classList.add("dragging");
  ev.dataTransfer.effectAllowed = "move";
  ev.dataTransfer.setData("text/plain", String(draggedTask));
});
// Podgląd na żywo: przeciągany kafelek przesuwa się między pozostałe.
function previewAt(ev) {
  const dragged = stats.querySelector(".task-card.dragging");
  const target = ev.target.closest?.("#stats .task-card");
  if (!dragged || !target || target === dragged) return;
  const r = target.getBoundingClientRect();
  const after = ev.clientX > r.left + r.width / 2;
  target[after ? "after" : "before"](dragged);
}
// Nasłuchujemy na całej stronie: kafelek puszczony obok (margines, odstęp pod kafelkami) też zostaje tam, gdzie
// pokazuje go podgląd – inaczej widoczna już zmiana po cichu by przepadła.
document.addEventListener("dragover", ev => {
  if (draggedTask === null) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = "move";
  previewAt(ev);
});
document.addEventListener("drop", ev => {
  if (draggedTask === null) return;
  ev.preventDefault();
  previewAt(ev); // przy szybkim ruchu ostatni dragover bywa jeszcze nad innym kafelkiem
  const dragged = stats.querySelector(".task-card.dragging");
  const from = draggedTask;
  const to = [...stats.children].indexOf(dragged) + 1;
  dragged?.classList.remove("dragging");
  draggedTask = null;
  if (to >= 1 && to !== from) moveTask(from, to);
  else redraw();
});
stats.addEventListener("dragend", () => {
  if (draggedTask === null) return; // upuszczone – obsłużył drop
  draggedTask = null; // Esc albo puszczone poza stroną – wracamy do kolejności z serwera
  redraw();
});

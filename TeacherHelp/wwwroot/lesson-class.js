// Panel nauczyciela, aplikacja „Lekcja” – tryb „Klasa idzie razem”: granica klasy, kto już skończył i „Idziemy dalej”.
import { $, el, api } from "./teacher-common.js";
import { state, roomApi } from "./lesson-state.js";
import { taskLabel, absence } from "./lesson-format.js";

const progressOf = (s, number) => s.progress?.[number - 1];
const visibleTasks = d => d.tasks.filter(t => !t.hidden);
const nextTask = d => visibleTasks(d).find(t => t.number > d.classTask);
const missing = d => d.students.filter(s => progressOf(s, d.classTask)?.status !== "Approved");

export function renderClass(d) {
  const on = d.classTask != null;
  $("class-bar").classList.toggle("hidden", !on);
  if (!on) return;
  const rest = missing(d);
  const n = d.students.length;
  $("class-state").textContent = `Zadanie ${d.classTask}: gotowych ${n - rest.length} z ${n}`;
  const names = rest.map(s => s.connected ? s.name : `${s.name} (${absence(s).toLowerCase()})`).join(", ");
  $("class-missing").textContent = !n ? "" : rest.length ? `Brakuje: ${names}` : "Wszyscy gotowi.";
  const next = nextTask(d);
  $("class-next").disabled = !next;
  $("class-next").textContent = next ? "Idziemy dalej →" : "To ostatnie zadanie";
  $("class-next").title = next ? `Otwórz zadanie ${next.number} tym, którzy skończyli` : "";
}

async function setClassTask(number) {
  await api("PUT", `${roomApi()}/class-task`, { number });
}

$("class-next").addEventListener("click", async () => {
  const d = state.lastDashboard;
  const next = d && nextTask(d);
  if (!next) return;
  const n = d.students.length;
  const ok = await ui.confirm(`Otworzyć zadanie ${next.number}?\nGotowych ${n - missing(d).length} z ${n}. `
    + "Pozostali kończą swoje zadania i przejdą dalej bez czekania.", { yes: "Idziemy dalej" });
  if (!ok) return;
  // Numer bezwzględny – podwójne kliknięcie nie przeskoczy dwóch zadań.
  try { await setClassTask(next.number); } catch (e) { ui.toast(e.message, "error"); }
});

// Podpowiedź granicy: najdalsze zadanie, do którego doszła co najmniej połowa uczniów.
function suggestedTask(d) {
  const tasks = visibleTasks(d);
  const reached = tasks.filter(t => d.students.length
    && d.students.filter(s => progressOf(s, t.number)?.locked === false).length * 2 >= d.students.length);
  return (reached.at(-1) ?? tasks[0])?.number;
}

export function openClassDialog() {
  const d = state.lastDashboard;
  if (!d) return;
  if (!visibleTasks(d).length) { ui.toast("Wszystkie zadania są ukryte – najpierw odkryj któreś.", "error"); return; }
  const select = $("class-task");
  select.replaceChildren(...visibleTasks(d).map(t => el("option", { value: String(t.number), textContent: taskLabel(t) })));
  select.value = String(d.classTask ?? suggestedTask(d));
  $("class-off").classList.toggle("hidden", d.classTask == null);
  $("class-save").textContent = d.classTask == null ? "Włącz" : "Zapisz";
  $("class-error").textContent = "";
  $("class-dialog").showModal();
}

$("class-change").addEventListener("click", openClassDialog);

$("class-form").addEventListener("submit", async ev => {
  if (ev.submitter?.value === "cancel") return; // dialog zamyka się sam
  ev.preventDefault();
  try {
    await setClassTask(ev.submitter?.value === "off" ? null : Number($("class-task").value));
    $("class-dialog").close();
  } catch (e) {
    $("class-error").textContent = e.message;
  }
});

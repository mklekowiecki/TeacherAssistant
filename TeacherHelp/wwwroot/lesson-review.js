// Panel nauczyciela, aplikacja „Lekcja” – sprawdzanie zgłoszeń: kolejka nad tabelą, okno ucznia × zadanie
// i okno „do poprawy” z komentarzem.
import { $, el, api } from "./teacher-common.js";
import { state, roomApi } from "./lesson-state.js";
import { taskLabel, formatTime } from "./lesson-format.js";

export const STATUS_LABELS = {
  New: "Nowe",
  Submitted: "⏳ Czeka na zatwierdzenie",
  NeedsWork: "↺ Do poprawy",
  Approved: "✓ Zatwierdzone",
};

const resultImageUrl = id => `api/result-images/${encodeURIComponent(id)}`;

function resultImages(ids) {
  return ids.map(id => {
    const link = el("a", { href: resultImageUrl(id), target: "_blank", rel: "noopener", className: "result-thumb" },
      el("img", { src: resultImageUrl(id), alt: "Obrazek z odpowiedzi ucznia" }));
    link.addEventListener("click", ev => {
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return; // świadome otwarcie w nowej karcie/oknie
      ev.preventDefault();
      openImage(link.href);
    });
    return link;
  });
}

// ---- Podgląd obrazka – okno nad bieżącym widokiem; klik w obrazek przełącza: dopasowany / pełny rozmiar ----

function openImage(src) {
  $("image-view").classList.remove("zoomed");
  $("image-full").src = src;
  $("image-dialog").showModal();
}

$("image-full").addEventListener("click", ev => {
  // Przybliżamy w miejsce kliknięcia.
  const img = ev.currentTarget, view = $("image-view"), r = img.getBoundingClientRect();
  const x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
  if (!view.classList.toggle("zoomed")) return;
  view.scrollLeft = x * img.offsetWidth - view.clientWidth / 2;
  view.scrollTop = y * img.offsetHeight - view.clientHeight / 2;
});
$("image-close").addEventListener("click", () => $("image-dialog").close());
$("image-dialog").addEventListener("click", ev => {
  if (ev.target === ev.currentTarget || ev.target === $("image-view")) $("image-dialog").close(); // klik w tło obok obrazka
});
$("image-dialog").addEventListener("close", () => {
  if (!$("image-dialog").open) $("image-full").removeAttribute("src"); // „close” przychodzi z opóźnieniem – mógł się już otworzyć następny
});

const studentApi = (studentId, number, action) =>
  `${roomApi()}/students/${encodeURIComponent(studentId)}/tasks/${number}/${action}`;

// Zgłoszenia czekające na nauczyciela – najstarsze na górze (uczniowie czekają na odblokowanie).
export function renderQueue(d) {
  const tasksByNumber = new Map(d.tasks.map(t => [t.number, t]));
  const items = d.students.flatMap(s => (s.progress ?? [])
    .filter(p => p.status === "Submitted")
    .map(p => ({ s, p, t: tasksByNumber.get(p.number) })))
    .sort((a, b) => (a.p.submittedAt ?? "").localeCompare(b.p.submittedAt ?? ""));
  $("queue").classList.toggle("hidden", items.length === 0);
  $("queue-head").textContent = `Do sprawdzenia · ${items.length}`;
  $("queue-list").replaceChildren(...items.map(({ s, p, t }) => {
    const approve = el("button", { type: "button", className: "success", textContent: "✓ Zatwierdź" });
    approve.addEventListener("click", () => approveTask(s.id, p.number));
    const reject = el("button", { type: "button", className: "danger", textContent: "↺ Do poprawy" });
    reject.addEventListener("click", () => openReject(s, t));
    const main = el("div", { className: "queue-main" },
      el("div", {}, el("b", { textContent: s.name }), el("span", { className: "muted", textContent: ` · ${taskLabel(t)} · ${formatTime(p.submittedAt)}` })));
    if (p.text) main.append(el("p", { className: "result-text", textContent: p.text }));
    if (p.images.length) main.append(el("div", { className: "result-images" }, ...resultImages(p.images)));
    if (!p.text && !p.images.length) main.append(el("span", { className: "muted", textContent: "bez odpowiedzi" }));
    if (p.comment) main.append(el("span", { className: "muted", textContent: `Wcześniej: „${p.comment}”` }));
    return el("li", { className: "queue-item" }, main, el("div", { className: "queue-actions" }, reject, approve));
  }));
}

// ---- Okno ucznia × zadanie (z komórki tabeli) – odświeżane przy każdym dashboardzie, dopóki jest otwarte ----

let openedCell = null; // { studentId, number }

export function openCell(studentId, number) {
  openedCell = { studentId, number };
  $("cell-error").textContent = "";
  fillCell();
  if (!$("cell-dialog").open) $("cell-dialog").showModal();
}

export function fillCell() {
  const d = state.lastDashboard;
  const s = d?.students.find(x => x.id === openedCell?.studentId);
  const t = d?.tasks.find(x => x.number === openedCell?.number);
  const p = s?.progress?.[openedCell.number - 1];
  if (!s || !t || !p) { $("cell-dialog").close(); return; }
  $("cell-title").textContent = `${s.name} · ${taskLabel(t)}`;
  const locked = p.locked && p.status !== "Approved";
  $("cell-status").textContent = locked ? (p.held ? "🤝 Czeka na resztę klasy – otworzy się po „Idziemy dalej”" : "🔒 Zablokowane – poprzednie zadanie nie jest zatwierdzone") : STATUS_LABELS[p.status];
  $("cell-status").className = "task-status " + ({ Approved: "done", Submitted: "pending", NeedsWork: "needs" }[p.status] ?? "");
  $("cell-comment").classList.toggle("hidden", !p.comment);
  $("cell-comment-text").textContent = p.comment ?? "";
  $("cell-result-title").textContent = p.submittedAt ? `Ostatnie zgłoszenie (${formatTime(p.submittedAt)})` : "Ostatnie zgłoszenie";
  $("cell-text").textContent = p.text ?? "";
  $("cell-text").classList.toggle("hidden", !p.text);
  $("cell-images").replaceChildren(...resultImages(p.images));
  $("cell-empty").textContent = !p.submittedAt ? "Uczeń jeszcze nie zgłosił tego zadania." : !p.text && !p.images.length ? "Zgłoszone bez odpowiedzi." : "";
  $("cell-empty").classList.toggle("hidden", !$("cell-empty").textContent);
  $("cell-approve").classList.toggle("hidden", p.status === "Approved");
  $("cell-approve").textContent = p.status === "Submitted" ? "✓ Zatwierdź" : "✓ Zatwierdź bez zgłoszenia";
  $("cell-reject").classList.toggle("hidden", !(p.status === "Submitted" || p.status === "Approved"));
  $("cell-unlock").classList.toggle("hidden", !locked);
}

async function approveTask(studentId, number) {
  try {
    await api("POST", studentApi(studentId, number, "approve"));
    $("cell-dialog").close(); // po akcji okno znika – żeby nie kliknąć przypadkiem czegoś jeszcze
  } catch (e) {
    if ($("cell-dialog").open) $("cell-error").textContent = e.message; else ui.toast(e.message, "error");
  }
}

$("cell-approve").addEventListener("click", () => approveTask(openedCell.studentId, openedCell.number));
$("cell-unlock").addEventListener("click", async () => {
  try {
    await api("POST", studentApi(openedCell.studentId, openedCell.number, "unlock"));
    $("cell-dialog").close();
  } catch (e) {
    $("cell-error").textContent = e.message;
  }
});
$("cell-reject").addEventListener("click", () => {
  const s = state.lastDashboard.students.find(x => x.id === openedCell.studentId);
  const t = state.lastDashboard.tasks.find(x => x.number === openedCell.number);
  if (s && t) openReject(s, t);
});
$("cell-dialog").addEventListener("close", () => { openedCell = null; });

// ---- Okno „do poprawy” ----

let rejected = null; // { studentId, number }

function openReject(s, t) {
  rejected = { studentId: s.id, number: t.number };
  $("reject-who").textContent = `${s.name} · ${taskLabel(t)}`;
  $("reject-comment").value = "";
  $("reject-error").textContent = "";
  $("reject-dialog").showModal();
  $("reject-comment").focus();
}

$("reject-form").addEventListener("submit", async ev => {
  if (ev.submitter?.value !== "ok") return; // Anuluj – dialog zamyka się sam
  ev.preventDefault();
  $("reject-error").textContent = "";
  try {
    await api("POST", studentApi(rejected.studentId, rejected.number, "reject"), { comment: $("reject-comment").value });
    $("reject-dialog").close();
    $("cell-dialog").close(); // jeśli „do poprawy” otwarto z okna ucznia × zadanie
  } catch (e) {
    $("reject-error").textContent = e.message;
  }
});

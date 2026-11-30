// Panel nauczyciela, aplikacja „Lekcja” – sprawdzanie zgłoszeń: lista zgłoszeń, okno ucznia × zadanie
// i okno „do poprawy” z komentarzem.
import { $, el, api } from "./teacher-common.js";
import { state, roomApi } from "./lesson-state.js";
import { taskLabel, formatTime, formatWait, plural } from "./lesson-format.js";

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
    ui.bindImageLink(link);
    return link;
  });
}

const studentApi = (studentId, number, action) =>
  `${roomApi()}/students/${encodeURIComponent(studentId)}/tasks/${number}/${action}`;

// ---- Lista „Do sprawdzenia”: jeden wiersz na zgłoszenie, najstarsze na górze. Dotknięcie otwiera okno ucznia × zadanie. ----
// Nieotwarte zgłoszenie miga (tu i w tabeli), dopóki nauczyciel raz go nie otworzy; potem czeka bez migania.

const SHORT_LIST = 3; // tyle wierszy widać bez rozwijania – lista ma stałą wysokość, więc nic pod palcem nie skacze

let queueItems = [];
let queueExpanded = false;
let queueSignature = null;
let queueReceivedAt = 0;

/** Zgłoszenie, którego nauczyciel jeszcze nie otworzył. */
export const isUnseen = p => p?.status === "Submitted" && !p.seen;

/** Miganie w jednym rytmie: element narysowany od nowa włącza się w trwającą fazę. */
export function blink(node) {
  node.classList.add("unseen");
  node.style.animationDelay = `-${Math.round(performance.now() % 1200)}ms`;
}

// Zapis wczytany po dniach: zamiast setek minut – godzina zgłoszenia.
const waitText = (p, elapsed) => p.waitingSeconds + elapsed < 3600 ? formatWait(p.waitingSeconds + elapsed) : formatTime(p.submittedAt);

function tickQueue() {
  const elapsed = (performance.now() - queueReceivedAt) / 1000;
  const times = $("queue-list").querySelectorAll(".queue-time");
  times.forEach((node, i) => { if (queueItems[i]) node.textContent = waitText(queueItems[i].p, elapsed); });
}
setInterval(tickQueue, 1000);

export function renderQueue(d) {
  queueItems = d.students.flatMap(s => (s.progress ?? [])
    .filter(p => p.status === "Submitted")
    .map(p => ({ s, p, t: d.tasks.find(t => t.number === p.number) })))
    .sort((a, b) => (a.p.submittedAt ?? "").localeCompare(b.p.submittedAt ?? ""));
  queueReceivedAt = performance.now();
  if (queueItems.length <= SHORT_LIST) queueExpanded = false;
  // Bez zmian nie rysujemy od nowa – wymiana wiersza w trakcie dotknięcia zgubiłaby kliknięcie.
  const signature = JSON.stringify([state.room, queueItems.map(({ s, p, t }) => [s.id, s.name, p.number, t?.title, p.submittedAt, p.seen])]);
  if (signature !== queueSignature) {
    queueSignature = signature;
    drawQueue();
  } else tickQueue();
}

function drawQueue() {
  const unseen = queueItems.filter(x => isUnseen(x.p)).length;
  $("queue-head").textContent = `Do sprawdzenia · ${queueItems.length}` + (unseen ? ` (nowe: ${unseen})` : "");
  $("queue-empty").classList.toggle("hidden", queueItems.length > 0);
  const shown = queueExpanded ? queueItems : queueItems.slice(0, SHORT_LIST);
  $("queue-list").replaceChildren(...shown.map(({ s, p, t }) => {
    const row = el("button", { type: "button", className: "queue-row",
      title: `${s.name} · ${taskLabel(t)}${isUnseen(p) ? " – nowe" : " – otwarte, czeka na decyzję"}` },
      el("span", { className: "queue-dot", ariaHidden: "true" }),
      el("span", { className: "queue-name", textContent: s.name }),
      el("span", { className: "muted", textContent: `zad. ${p.number}` }),
      el("span", { className: "muted queue-time" }),
      el("span", { ariaHidden: "true", textContent: "›" }));
    row.setAttribute("aria-label", row.title);
    if (isUnseen(p)) blink(row);
    row.addEventListener("click", () => openCell(s.id, p.number));
    return el("li", {}, row);
  }));
  const more = $("queue-more"), rest = queueItems.slice(SHORT_LIST);
  more.classList.toggle("off", rest.length === 0); // miejsce zostaje
  more.textContent = queueExpanded ? "Zwiń" : `+ ${rest.length} ${plural(rest.length, "kolejne", "kolejne", "kolejnych")}`;
  more.classList.remove("unseen");
  if (!queueExpanded && rest.some(x => isUnseen(x.p))) blink(more);
  more.setAttribute("aria-expanded", String(queueExpanded));
  tickQueue();
}
$("queue-more").addEventListener("click", () => { queueExpanded = !queueExpanded; drawQueue(); });

function markSeen(studentId, number) {
  // Zgłoszenie mogło zostać cofnięte albo rozpatrzone na innym urządzeniu – wtedy nie ma czego oznaczać.
  api("POST", studentApi(studentId, number, "seen")).catch(() => {});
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
  if (isUnseen(p)) markSeen(s.id, t.number); // także gdy nowe zgłoszenie przyszło przy otwartym oknie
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

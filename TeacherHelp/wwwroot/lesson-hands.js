// Panel nauczyciela, aplikacja „Lekcja” – rączka: prośby o pomoc, najdłużej czekający na górze.
// Liczniki czasu odlicza klient od chwili odebrania dashboardu.
import { $, el, api } from "./teacher-common.js";
import { roomApi } from "./lesson-state.js";
import { formatWait, plural } from "./lesson-format.js";
import { renderExpanded } from "./lesson-ui.js";

let handsByStudent = new Map();
let handsReceivedAt = 0;

/** Prośba ucznia o pomoc (undefined = nie prosi). */
export const handOf = studentId => handsByStudent.get(studentId);

export const handTask = h => h.taskNumber ? `zadanie ${h.taskNumber}` : "wszystkie zrobione";

function tickHands() {
  const elapsed = (performance.now() - handsReceivedAt) / 1000;
  for (const span of $("hands-list").querySelectorAll("[data-wait]"))
    span.textContent = formatWait(Number(span.dataset.wait) + elapsed);
}
setInterval(tickHands, 1000);

export function renderHands(d) {
  const hands = d.hands ?? [];
  handsByStudent = new Map(hands.map(h => [h.studentId, h]));
  handsReceivedAt = performance.now();
  $("hands").classList.toggle("hidden", hands.length === 0);
  $("hands-head").textContent = `${hands.length} ${plural(hands.length, "prośba", "prośby", "próśb")} o pomoc:`;
  $("hands-names").textContent = hands.map(h => `${h.name} (${h.taskNumber ? `zad. ${h.taskNumber}` : "wszystko zrobione"})`).join(", ");
  renderExpanded("hands");
  $("hands-list").replaceChildren(...hands.map(h => {
    const lower = el("button", { type: "button", className: "secondary", textContent: "Opuść rękę",
      title: "Podszedłeś albo prośba jest nieaktualna – uczeń zobaczy opuszczoną rękę" });
    lower.addEventListener("click", () => lowerHand(h, lower));
    const time = el("span", { className: "muted hand-time", textContent: formatWait(h.waitingSeconds) });
    time.dataset.wait = h.waitingSeconds;
    const main = el("div", { className: "queue-main" },
      el("div", {}, el("b", { textContent: h.name }), el("span", { className: "muted", textContent: ` · ${handTask(h)} · czeka ` }), time));
    return el("li", { className: "queue-item" }, main, el("div", { className: "queue-actions" }, lower));
  }));
}

export async function lowerHand(h, btn) {
  if (btn) btn.disabled = true;
  try { await api("DELETE", `${roomApi()}/students/${encodeURIComponent(h.studentId)}/hand`); }
  catch (e) { ui.toast(e.message, "error"); if (btn) btn.disabled = false; }
}

export async function setHelpVisible(visible) {
  try {
    await api("PUT", `${roomApi()}/help-visible`, { visible });
    ui.toast(visible ? "Klasa widzi prośby o pomoc" : "Prośby o pomoc widzi tylko nauczyciel", "success");
  } catch (e) {
    ui.toast(e.message, "error");
  }
}

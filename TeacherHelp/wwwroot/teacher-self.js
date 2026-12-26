// Panel nauczyciela – „Samoocena” (#samoocena): start i koniec w dzisiejszych sesjach Zamka, wyniki na żywo i opisy ocen 1–6.
import { $, el, api, dashboardHub, setTileInfo, emptyState } from "./teacher-common.js";
import { roomPage } from "./lesson-state.js";
import { lessonText, refreshHistory } from "./teacher-door-history.js";
import { selfResults, sentText } from "./teacher-self-results.js";

let last = { sessions: [], descriptions: [] };
let dirty = false; // niezapisane opisy – zmiany z serwera ich nie nadpisują

const hub = dashboardHub("hubs/self-assessment-teacher", d => { last = d; render(); refreshHistory(); });

export const start = () => hub.start();
export const stop = () => hub.stop();
export function onShow() { render(); }

function render() {
  const active = last.sessions.find(s => s.active);
  setTileInfo("samoocena", active ? `Trwa: ${active.className} · ${sentText(active)}` : "Nie trwa", !!active,
    active ? [{ text: `${active.className} · ${sentText(active)}`, href: "#samoocena" }] : []);
  $("self-sessions").replaceChildren(...(last.sessions.length
    ? last.sessions.map(s => sessionCard(s, active))
    : [emptyState({ icon: "🔒", title: "Dziś nie było jeszcze lekcji w Zamku",
        text: "Otwórz wejście dla klasy w Zamku jej pokoju. Sesja pojawi się tutaj, gdy ktoś wejdzie." })]));
  if (!dirty) fillDescriptions();
}

function sessionCard(s, active) {
  const button = s.active
    ? el("button", { type: "button", className: "danger", textContent: "Zakończ" })
    : el("button", { type: "button", className: "success", textContent: s.sent.length ? "Wznów samoocenę" : "Rozpocznij samoocenę",
        disabled: !!active, title: active ? `Najpierw zakończ samoocenę klasy ${active.className}${active.roomName ? ` (pokój ${active.roomName})` : ""}` : "" });
  button.addEventListener("click", async () => {
    button.disabled = true;
    try { await api("POST", `api/teacher/self-assessment/sessions/${s.id}/${s.active ? "end" : "start"}`); }
    catch (e) { ui.toast(e.message, "error"); button.disabled = false; }
  });
  const card = el("div", { className: "door-panel" + (s.active ? " is-open" : "") },
    el("div", { className: "door-open-row" },
      el("span", {}, "Klasa ", el("b", { textContent: s.className }), ` · ${lessonText(s.lesson)} · ${s.panelName}`,
        ...(s.room ? [" · pokój ", el("a", { href: roomPage(`zamek/historia/${s.id}`, s.room), textContent: s.roomName ?? s.room })] : [])),
      ...(s.active ? [el("span", { className: "live-pill", textContent: "trwa" })] : []),
      el("span", { className: "spacer" }), button));
  if (s.active || s.sent.length) card.append(selfResults(s, render));
  return card;
}

// ---------- Opisy ocen ----------

const inputs = () => [...$("self-descriptions").querySelectorAll("input")];

function fillDescriptions() {
  if (!inputs().length)
    $("self-descriptions").replaceChildren(...Array.from({ length: 6 }, (_, i) =>
      el("label", { className: "self-description" }, el("span", { className: "self-badge", textContent: i + 1 }),
        el("input", { maxLength: 200, ariaLabel: `Opis oceny ${i + 1}` }))));
  inputs().forEach((input, i) => {
    const value = last.descriptions[i] ?? "";
    if (input.value !== value) input.value = value;
  });
}

$("self-descriptions-form").addEventListener("input", () => { dirty = true; });
$("self-descriptions-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  const descriptions = inputs().map(i => i.value);
  try {
    await api("PUT", "api/teacher/self-assessment/descriptions", { descriptions });
    dirty = false;
    ui.toast("Zapisano opisy ocen.", "success");
  } catch (e) { ui.toast(e.message, "error"); }
});

// Wyniki samooceny jednej sesji – wspólne dla aplikacji Samoocena i historii Zamka. Domyślnie widać tylko licznik,
// bo panel bywa na rzutniku; oceny i imiona dopiero po „Pokaż”. Przejście na inny ekran znów je chowa.
import { el, api } from "./teacher-common.js";

const revealed = new Set();
addEventListener("hashchange", () => revealed.clear());

export const sentText = v => `wysłało ${v.sent.length} z ${v.sent.length + v.missing.length}`;

export function selfResults(v, rerender) {
  const open = revealed.has(v.id);
  const toggle = el("button", { type: "button", className: "secondary", textContent: open ? "Ukryj wyniki" : "Pokaż wyniki" });
  toggle.addEventListener("click", () => {
    if (open) revealed.delete(v.id); else revealed.add(v.id);
    rerender();
  });
  const box = el("div", { className: "self-results" },
    el("div", { className: "door-row" }, el("b", { textContent: `Samoocena: ${sentText(v)}` }), el("span", { className: "spacer" }), toggle));
  if (!open) return box;
  if (v.missing.length) box.append(el("p", { className: "door-note" }, el("b", { textContent: "Brakuje: " }), v.missing.join(", ")));
  box.append(...v.sent.map(r => row(v, r)));
  if (!v.sent.length) box.append(el("p", { className: "muted door-note", textContent: "Jeszcze nikt nie wysłał." }));
  return box;
}

function row(v, r) {
  const undo = el("button", { type: "button", className: "btn-ghost", textContent: "Cofnij" });
  undo.addEventListener("click", async () => {
    const after = v.active ? "Uczeń będzie mógł wysłać ją jeszcze raz." : "Samoocena jest zakończona – uczeń wyśle ją ponownie dopiero po wznowieniu.";
    if (!await ui.confirm(`Cofnąć samoocenę: ${r.name}?\nOcena i uzasadnienie zostaną usunięte. ${after}`, { yes: "Cofnij", danger: true })) return;
    try { await api("DELETE", `api/teacher/self-assessment/sessions/${v.id}/students/${r.studentId}`); }
    catch (e) { ui.toast(e.message, "error"); }
  });
  return el("div", { className: "self-row" },
    el("span", { className: "self-badge", textContent: r.grade }),
    el("div", { className: "self-text" }, el("b", { textContent: r.name }), el("p", { textContent: r.reason })),
    undo);
}

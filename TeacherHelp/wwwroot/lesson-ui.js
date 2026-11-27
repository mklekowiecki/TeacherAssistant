// Panel nauczyciela, aplikacja „Lekcja” – wspólne elementy interfejsu: ikony, awatary, menu rozwijane,
// zwijane paski i kopiowanie linku.
import { $, el } from "./teacher-common.js";

// Ikona z zestawu <symbol> w teacher.html.
export function icon(id, className = "", title = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", `ic ${className}`.trim());
  if (title) {
    const t = document.createElementNS("http://www.w3.org/2000/svg", "title");
    t.textContent = title;
    svg.append(t);
  } else svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#${id}`);
  svg.append(use);
  return svg;
}

// Inicjały i stały kolor awatara ucznia (z imienia i nazwiska).
const AVATAR_TONES = ["tone-blue", "tone-green", "tone-amber", "tone-red", "tone-teal", "tone-violet"];
export function avatar(s) {
  const first = (s.firstName || s.name || "?").trim();
  const last = (s.lastName || "").trim();
  const initials = (first[0] ?? "") + (last[0] ?? first[1] ?? "");
  let hash = 0;
  for (const ch of s.name ?? "") hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return el("span", { className: `avatar-sm ${AVATAR_TONES[hash % AVATAR_TONES.length]}`, textContent: initials.toLocaleUpperCase("pl-PL"), ariaHidden: "true" });
}

// navigator.clipboard działa tylko w bezpiecznym kontekście (HTTPS / localhost) – po zwykłym HTTP z sieci szkolnej
// zostaje stare execCommand("copy") na ukrytym polu tekstowym.
export async function copyLink(link) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(link);
    ok = true;
  } catch {
    const area = el("textarea", { value: link, readOnly: true });
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.append(area);
    area.select();
    try { ok = document.execCommand("copy"); } catch { /* zostaje komunikat */ }
    area.remove();
  }
  if (ok) ui.toast("Skopiowano link dla uczniów", "success");
  else ui.toast("Nie udało się skopiować – zaznacz link i skopiuj ręcznie.", "error");
}

// ---- Menu rozwijane (nagłówek lekcji, wiersz ucznia): items = [{ label, onClick, danger, checked, title }] albo "-" ----

let openedMenu = null;

function closeMenu() {
  if (!openedMenu) return;
  openedMenu.menu.remove();
  openedMenu.anchor.setAttribute("aria-expanded", "false");
  openedMenu = null;
}

export function openMenu(anchor, items) {
  const again = openedMenu?.anchor === anchor;
  closeMenu();
  if (again) return;
  const menu = el("div", { className: "menu", role: "menu" });
  for (const item of items) {
    if (item === "-") { menu.append(el("div", { className: "menu-sep", role: "separator" })); continue; }
    const btn = el("button", { type: "button", role: item.checked === undefined ? "menuitem" : "menuitemcheckbox",
      className: "menu-item" + (item.danger ? " danger" : ""), title: item.title ?? "" },
      el("span", { className: "menu-check", textContent: item.checked ? "✓" : "" }),
      el("span", { textContent: item.label }));
    if (item.checked !== undefined) btn.setAttribute("aria-checked", String(!!item.checked));
    btn.addEventListener("click", () => { closeMenu(); item.onClick(); });
    menu.append(btn);
  }
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const width = menu.offsetWidth;
  menu.style.top = `${r.bottom + scrollY + 6}px`;
  menu.style.left = `${Math.max(8, Math.min(r.right - width, innerWidth - width - 8)) + scrollX}px`;
  anchor.setAttribute("aria-expanded", "true");
  openedMenu = { menu, anchor };
  menu.querySelector("button")?.focus();
}

document.addEventListener("pointerdown", ev => {
  if (openedMenu && !openedMenu.menu.contains(ev.target) && !openedMenu.anchor.contains(ev.target)) closeMenu();
});
document.addEventListener("keydown", ev => {
  if (!openedMenu) return;
  if (ev.key === "Escape") { const a = openedMenu.anchor; closeMenu(); a.focus(); return; }
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    const buttons = [...openedMenu.menu.querySelectorAll("button")];
    const i = buttons.indexOf(document.activeElement);
    buttons[(i + (ev.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    ev.preventDefault();
  }
});
addEventListener("resize", closeMenu);
addEventListener("hashchange", closeMenu);

// ---- Paski nad kafelkami (prośby o pomoc, zgłoszenia do sprawdzenia): „Pokaż” rozwija listę, stan zostaje przy odświeżeniu ----

const expanded = { hands: false, queue: false };
for (const key of Object.keys(expanded)) {
  $(`${key}-toggle`).addEventListener("click", () => {
    expanded[key] = !expanded[key];
    renderExpanded(key);
  });
}

export function renderExpanded(key) {
  $(`${key}-list`).classList.toggle("hidden", !expanded[key]);
  $(`${key}-toggle`).textContent = expanded[key] ? "Ukryj" : "Pokaż";
  $(`${key}-toggle`).setAttribute("aria-expanded", String(expanded[key]));
}

// Okna z przyciskiem data-close (np. „Zamknij”) zamykają się same.
for (const btn of document.querySelectorAll("dialog [data-close]"))
  btn.addEventListener("click", () => btn.closest("dialog").close());

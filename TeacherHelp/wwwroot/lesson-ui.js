// Panel nauczyciela, aplikacja „Lekcja” – wspólne elementy interfejsu: ikony, awatary, znaczki klas, menu, listy wyboru
// i kopiowanie linku.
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

// Kolorowy znaczek klasy („7b”) przed jej nazwą albo lekcją; z długiej nazwy zostają dwie pierwsze litery.
// Kolor z nazwy, więc zawsze ten sam; równoległe klasy (7a, 7b) dostają różne.
const CLASS_FILLS = ["fill-violet", "fill-green", "fill-teal", "fill-blue", "fill-amber"];
export const isShortClass = name => name.length <= 4;
export function classBadge(name) {
  const sum = [...name].reduce((n, ch) => n + ch.codePointAt(0), 0);
  return el("span", { className: `home-icon class-badge ${CLASS_FILLS[sum % CLASS_FILLS.length]}`, ariaHidden: "true",
    textContent: isShortClass(name) ? name : name.slice(0, 2) });
}

/** Nazwa obok znaczka: „Klasa 7b”, żeby nie stało dwa razy samo „7b”; długą nazwę zostawiamy. */
export const classTitle = name => isShortClass(name) ? `Klasa ${name}` : name;

/** Lista wyboru w stylu panelu (.picker): options – [wartość, nazwa, liczba?]; liczba stoi przy nazwie na rozwiniętej liście. */
export function fillPicker(select, options, value) {
  select.replaceChildren(
    // Własny wygląd listy (appearance: base-select w teacher-home.css); inne przeglądarki pokazują zwykłą listę.
    ...(CSS.supports("appearance", "base-select") ? [el("button", {}, el("selectedcontent"))] : []),
    ...options.map(([key, name, count]) => el("option", { value: key }, el("span", { textContent: name }),
      ...(count === undefined ? [] : [" ", el("span", { className: "count", textContent: count })]))));
  select.value = value;
}

// ---- Menu „⋮” na kafelku i w wierszu listy (Popover API: pozycję i zamykanie ma przeglądarka) ----

function menuEntry(item, menu) {
  if (item === "-") return el("hr");
  if (typeof item === "string") return el("p", { className: "home-note", textContent: item });
  const content = [icon(item.icon), el("span", {}, item.label, ...(item.hint ? [el("small", { textContent: item.hint })] : []))];
  if (item.href) return el("a", { href: item.href }, ...content);
  const button = el("button", { type: "button", className: item.danger ? "danger" : "", disabled: !!item.disabled }, ...content);
  button.addEventListener("click", () => { menu.hidePopover(); item.onClick(); });
  return button;
}

/**
 * [przycisk „⋮”, menu] do wstawienia obok siebie. items() – pozycje, tworzone przy każdym otwarciu:
 * { icon, label, hint, href albo onClick, danger, disabled }, "-" (kreska) albo tekst (uwaga).
 */
export function moreMenu(label, items) {
  const menu = el("div", { className: "pop home-menu", popover: "auto" });
  menu.addEventListener("beforetoggle", ev => {
    if (ev.newState === "open") menu.replaceChildren(...items().map(item => menuEntry(item, menu)));
  });
  const button = el("button", { type: "button", className: "home-more", title: "Więcej", popoverTargetElement: menu }, icon("i-more"));
  button.setAttribute("aria-label", `Więcej: ${label}`);
  return [button, menu];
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

// ---- Menu trwającej lekcji (nagłówek, wiersz ucznia): items = [{ label, onClick, danger, checked, title, disabled, hint }] albo "-".
// hint – wyjaśnienie pod nazwą, np. dlaczego pozycja jest wyłączona (na tablecie nie ma dymków). ----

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
      el("span", { textContent: item.label }, ...(item.hint ? [el("span", { className: "menu-hint", textContent: item.hint })] : [])));
    btn.disabled = !!item.disabled;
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
  menu.querySelector("button:enabled")?.focus();
}

document.addEventListener("pointerdown", ev => {
  if (openedMenu && !openedMenu.menu.contains(ev.target) && !openedMenu.anchor.contains(ev.target)) closeMenu();
});
document.addEventListener("keydown", ev => {
  if (!openedMenu) return;
  if (ev.key === "Escape") { const a = openedMenu.anchor; closeMenu(); a.focus(); return; }
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    const buttons = [...openedMenu.menu.querySelectorAll("button:enabled")];
    const i = buttons.indexOf(document.activeElement);
    buttons[(i + (ev.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    ev.preventDefault();
  }
});
addEventListener("resize", closeMenu);
addEventListener("hashchange", closeMenu);
// Przejście na inną stronę panelu z menu „⋮” albo z paska pokoju (odnośnik) też je zamyka.
addEventListener("hashchange", () => { for (const menu of document.querySelectorAll(".pop:popover-open")) menu.hidePopover(); });

// Okna z przyciskiem data-close (np. „Zamknij”) zamykają się same.
for (const btn of document.querySelectorAll("dialog [data-close]"))
  btn.addEventListener("click", () => btn.closest("dialog").close());

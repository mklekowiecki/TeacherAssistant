// Motyw jasny / ciemny / systemowy. Ładowany w <head> (bez defer), żeby strona nie mignęła złym kolorem.
// Ustawia <html data-theme="light|dark">; style.css i pozostałe arkusze używają [data-theme="dark"].
// Wybór zapamiętuje przeglądarka (localStorage „theme”). Przycisk trafia do nagłówka (header .header-right), chyba że strona
// ma motyw we własnym menu (data-theme-menu, panel nauczyciela) i woła window.theme.
(() => {
  const KEY = "theme";
  const MODES = ["system", "light", "dark"];
  const LABELS = { system: "Motyw: systemowy", light: "Motyw: jasny", dark: "Motyw: ciemny" };
  const ICONS = {
    system: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
    light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    dark: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  };
  const media = matchMedia("(prefers-color-scheme: dark)");

  function stored() {
    try { const v = localStorage.getItem(KEY); return MODES.includes(v) ? v : "system"; } catch { return "system"; }
  }
  let mode = stored();

  function apply() {
    const dark = mode === "dark" || (mode === "system" && media.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    const btn = document.getElementById("theme-toggle");
    if (btn) {
      btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[mode]}</svg>`;
      btn.title = `${LABELS[mode]} – kliknij, aby zmienić`;
      btn.setAttribute("aria-label", LABELS[mode]);
    }
  }

  function set(next) {
    mode = next;
    try { localStorage.setItem(KEY, mode); } catch { /* tryb prywatny – motyw do zamknięcia karty */ }
    apply();
  }

  media.addEventListener("change", () => { if (mode === "system") apply(); });
  // Zmiana w innej karcie tej samej strony.
  addEventListener("storage", e => { if (e.key === KEY) { mode = stored(); apply(); } });
  apply();

  document.addEventListener("DOMContentLoaded", () => {
    const slot = document.querySelector("header .header-right");
    if (!slot || slot.hasAttribute("data-theme-menu")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "theme-toggle";
    btn.className = "secondary icon-button theme-toggle";
    btn.addEventListener("click", () => set(MODES[(MODES.indexOf(mode) + 1) % MODES.length]));
    slot.append(btn);
    apply();
  });

  window.theme = { get: () => mode, set };
})();

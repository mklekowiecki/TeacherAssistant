// Panel nauczyciela – „Zamek szyfrowy” (#zamek): tablety przy drzwiach, wspólne dla wszystkich pokoi – nazwy, komunikaty, stan
// i usuwanie. Wejście otwiera się w pokoju (lesson-door.js); ten moduł ma połączenie z serwerem i kartę tabletu dla obu stron.
import { $, el, api, dashboardHub, setTileInfo, studentBase, emptyState, shrinkImage } from "./teacher-common.js";
import { state, roomPage } from "./lesson-state.js";
import { renderNotice, fitNotice, imageUrl, TITLE_MAX, TEXT_MAX } from "./zamek-komunikat.js";

const FLASH_MS = 4000;
// Zdjęcie z aparatu (kilka MB) zmniejszamy w przeglądarce, zanim trafi na serwer i tablet.
const IMAGE_SIDE = 1280;
const IMAGE_MAX_BYTES = 3 * 1024 * 1024; // jak DoorLockService.MaxImageBytes

let last = null;           // stan z serwera { panels, classes }; null – jeszcze nie przyszedł
const flashes = new Map(); // id panelu → { label, timer }
const listeners = [];

const hub = dashboardHub("hubs/door-teacher", render, {
  handlers: { entered: onEntered },
});

export const start = () => hub.start();
export const stop = () => { last = null; return hub.stop(); };
export const addressPath = () => "/zamek";

/** Tablety i klasy wszystkich pokoi (null przed połączeniem) – dla stron w pokoju. */
export const doorState = () => last;
/** Tablety z wejściem otwartym dla klas tego pokoju. */
export const roomEntrances = code => (last?.panels ?? []).filter(p => p.classId && p.room === code);
export const enteredText = p => `${p.present.length} z ${p.present.length + p.absent.length}`;
/** listener() – po każdej zmianie stanu i gdy pojawia się albo znika zielony komunikat o wejściu. */
export function onDoorChange(listener) { listeners.push(listener); }

export function onShow(sub) {
  if (sub) location.replace("#zamek"); // dawne #zamek/klasa/… i #zamek/historia – klasy i historia są teraz w pokojach
  else drawRoomLinks();
}

export const timeText = iso => iso ? new Date(iso).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) : "";

function render(d) {
  last = d;
  const open = d.panels.filter(p => p.classId);
  const active = d.panels.filter(p => p.online).length;
  setTileInfo("zamek",
    open.length ? `Otwarte: ${open.map(p => p.className).join(", ")}`
      : d.panels.length ? `Aktywne panele: ${active} z ${d.panels.length}` : "Brak paneli – otwórz /zamek na tablecie",
    open.length > 0,
    open.map(p => ({
      text: `${p.className} · ${p.absent.length ? `brakuje: ${p.absent.length}` : "są wszyscy"} · ${p.name}`,
      href: p.room ? roomPage("zamek", p.room) : "#zamek",
    })));
  changed();
}

function changed() {
  if (!last) return;
  $("door-panels").replaceChildren(...(last.panels.length ? last.panels.map(tabletCard) : [noPanels()]));
  for (const listener of listeners) listener();
}

/** Skróty do Zamka w każdym pokoju (lista pokoi przychodzi z huba lekcji). */
export function drawRoomLinks() {
  $("door-rooms").replaceChildren(...(state.rooms.length
    ? state.rooms.map(r => el("a", { className: "button-link secondary-link", href: roomPage("zamek", r.code), textContent: r.name }))
    : [el("a", { className: "button-link", href: "#lekcja", textContent: "Dodaj pokój" })]));
}

export const noPanels = () => emptyState({
  icon: "🔒", title: "Brak paneli",
  text: "Otwórz ten adres na tablecie przy drzwiach – pojawi się tutaj jako nowy panel.",
  code: studentBase() + "/zamek",
});

function tabletCard(p) {
  const rename = el("button", { type: "button", className: "btn-ghost icon-only", title: "Zmień nazwę" });
  rename.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-edit"/></svg>';
  rename.addEventListener("click", async () => {
    const name = await ui.prompt("Nazwa panelu (np. „Sala 12”):", p.name);
    if (name === null) return;
    try { await api("PUT", `api/teacher/door/panels/${p.id}`, { name }); } catch (e) { ui.toast(e.message, "error"); }
  });
  const remove = el("button", { type: "button", className: "btn-ghost icon-only", title: "Usuń panel" });
  remove.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-trash"/></svg>';
  remove.addEventListener("click", async () => {
    if (!await ui.confirm(`Usunąć ${p.name}?\nTablet, który jest w sieci, wróci na listę jako nowy panel (zamknięty i bez nazwy).`, { yes: "Usuń", danger: true })) return;
    try { await api("DELETE", `api/teacher/door/panels/${p.id}`); } catch (e) { ui.toast(e.message, "error"); }
  });

  return panelCard(p, [rename, remove], [p.classId
    ? el("p", { className: "door-busy" }, "Otwarty dla klasy ", el("b", { textContent: p.className }), ", pokój ",
        el("a", { href: roomPage("zamek", p.room), textContent: p.roomName }), ` · weszło ${enteredText(p)}`,
        p.opened ? ` · od ${timeText(p.opened)}` : "")
    : el("p", { className: "muted door-note", textContent: "Zamknięty – tablet pokazuje „Zamek nieczynny”." })]);
}

/** Karta tabletu: nazwa, stan, zielony komunikat o wejściu, treść (content) i komunikat na ekranie. tools – przyciski obok nazwy. */
export function panelCard(p, tools, content) {
  const status = el("span", { className: "live-pill" + (p.online ? "" : " door-offline"), textContent: p.online ? "aktywny" : "rozłączony" });
  const card = el("div", { className: "door-panel" + (p.classId ? " is-open" : "") },
    el("div", { className: "door-panel-head" },
      el("div", { className: "door-panel-title" },
        el("b", { textContent: p.name }),
        el("span", { className: "muted door-code", textContent: `kod ${p.code}` }),
        status),
      el("div", { className: "door-panel-tools" }, ...tools)));
  const flash = flashes.get(p.id);
  if (flash) card.append(el("div", { className: "door-flash", role: "status" }, "✓ ", el("b", { textContent: flash.label }), " otworzył(a) drzwi"));
  card.append(...content, messageRow(p));
  return card;
}

// Komunikat na ekranie zamkniętego panelu (tytuł, tekst, obrazek) – wisi, dopóki go nie skasujemy.
function messageRow(p) {
  const has = !!(p.title || p.message || p.image);
  const set = el("button", { type: "button", className: "secondary", textContent: has ? "Zmień" : "📢 Komunikat na panelu" });
  set.addEventListener("click", () => editNotice(p));
  if (!has) return el("div", { className: "door-message-row" }, set);
  const clear = el("button", { type: "button", className: "btn-ghost", textContent: "Skasuj" });
  clear.addEventListener("click", async () => {
    try { await api("PUT", `api/teacher/door/panels/${p.id}/message`, { text: "" }); } catch (e) { ui.toast(e.message, "error"); }
  });
  const thumb = p.image ? [el("img", { className: "door-message-thumb", src: imageUrl(p.image), alt: "" })] : [];
  return el("div", { className: "door-message-row has-message" },
    ...(thumb.length ? thumb : [el("span", { className: "door-message-icon", textContent: "📢" })]),
    el("div", { className: "door-message-text" },
      ...(p.title ? [el("b", { textContent: p.title })] : []),
      ...(p.message ? [el("div", { textContent: p.message })] : []),
      ...(!p.title && !p.message ? [el("div", { className: "muted", textContent: "Sam obrazek" })] : []),
      ...(p.classId ? [el("small", { className: "muted", textContent: "Schowany, dopóki wejście jest otwarte." })] : [])),
    el("div", { className: "door-message-tools" }, set, clear));
}

// Okno komunikatu: tytuł, tekst i obrazek z komputera, z podglądem ekranu panelu. Zapis wysyła całość naraz.
function editNotice(p) {
  // Obrazek: dotychczasowy z serwera (keep), nowy z dysku (blob, już zmniejszony) albo żaden.
  let image = p.image ? { keep: true, src: imageUrl(p.image) } : null;

  const field = (label, value, max, rows) => {
    const area = el("textarea", { rows, maxLength: max, value: value ?? "", className: "ui-dialog-input" });
    return { area, label: el("label", { className: "door-notice-field" }, el("span", { textContent: label }), area) };
  };
  const title = field("Tytuł – duży napis (może mieć kilka wierszy)", p.title, TITLE_MAX, 2);
  const text = field("Tekst – mniejszy, pod tytułem (bez tytułu – duży)", p.message, TEXT_MAX, 3);
  const file = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", className: "hidden" });
  const pick = el("button", { type: "button", className: "secondary", textContent: "🖼 Wybierz obrazek…" });
  const drop = el("button", { type: "button", className: "btn-ghost", textContent: "Usuń obrazek" });
  const imageInfo = el("span", { className: "muted" });
  const screen = el("div");
  const preview = el("div", { className: "door-notice-preview", ariaLabel: "Podgląd ekranu panelu" },
    el("div", { className: "door-notice-screen" }, screen),
    el("div", { className: "door-notice-closed", textContent: "🔒 Zamek nieczynny" }));
  const error = el("p", { className: "door-notice-error", role: "alert" });
  const cancel = el("button", { type: "button", className: "secondary", textContent: "Anuluj" });
  const save = el("button", { type: "submit", textContent: "Pokaż na panelu" });

  const form = el("form", { className: "confirm-body door-notice-body" },
    el("h2", { textContent: `Komunikat na panelu ${p.name}` }),
    el("p", { className: "muted", textContent: "Pokazuje się, gdy wejście jest zamknięte. Wisi, dopóki go nie skasujesz. Ctrl+Enter – zapisz." }),
    title.label, text.label,
    el("div", { className: "door-notice-image" }, pick, drop, imageInfo, file),
    el("div", { className: "door-notice-label", textContent: "Podgląd" }), preview,
    error,
    el("div", { className: "confirm-actions" }, cancel, save));
  const dlg = el("dialog", { className: "confirm door-notice-dialog" }, form);
  document.body.append(dlg);

  const update = () => {
    drop.classList.toggle("hidden", !image);
    imageInfo.textContent = image ? (image.keep ? "obrazek na panelu" : image.name) : "bez obrazka";
    renderNotice(screen, { title: title.area.value.trim(), text: text.area.value.trim(), src: image?.src });
  };
  const resize = () => fitNotice(screen);
  title.area.addEventListener("input", update);
  text.area.addEventListener("input", update);
  pick.addEventListener("click", () => file.click());
  drop.addEventListener("click", () => { image = null; update(); });
  file.addEventListener("change", async () => {
    const chosen = file.files[0];
    file.value = "";
    if (!chosen) return;
    error.textContent = "";
    try {
      const blob = await shrinkImage(chosen, IMAGE_SIDE, IMAGE_MAX_BYTES);
      if (image?.blob) URL.revokeObjectURL(image.src);
      image = { blob, name: chosen.name, src: URL.createObjectURL(blob) };
      update();
    } catch (e) {
      error.textContent = e.message;
    }
  });
  form.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); form.requestSubmit(); }
  });
  cancel.addEventListener("click", () => dlg.close());
  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    const body = new FormData();
    body.append("title", title.area.value);
    body.append("text", text.area.value);
    if (image?.keep) body.append("keepImage", "1");
    if (image?.blob) body.append("image", image.blob, image.blob.type === "image/png" ? "obrazek.png" : "obrazek.jpg");
    save.disabled = true;
    error.textContent = "";
    try {
      await api("PUT", `api/teacher/door/panels/${p.id}/message`, body);
      dlg.close();
    } catch (e) {
      error.textContent = e.message;
      save.disabled = false;
    }
  });
  addEventListener("resize", resize);
  dlg.addEventListener("close", () => {
    removeEventListener("resize", resize);
    if (image?.blob) URL.revokeObjectURL(image.src);
    dlg.remove();
  });
  dlg.showModal();
  update(); // po showModal – dopasowanie czcionek potrzebuje widocznego podglądu
  title.area.focus();
}

function onEntered(panelId, label) {
  const old = flashes.get(panelId);
  if (old) clearTimeout(old.timer);
  flashes.set(panelId, {
    label,
    timer: setTimeout(() => { flashes.delete(panelId); changed(); }, FLASH_MS),
  });
  changed();
}

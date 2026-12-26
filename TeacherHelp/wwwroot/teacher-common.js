// Wspólne narzędzia modułów panelu nauczyciela (teacher.js, teacher-lesson.js, teacher-survey.js).

export const $ = id => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// Results.BadRequest("...") zwraca tekst jako JSON-owy string (w cudzysłowach).
export async function errorText(res) {
  const text = await res.text();
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed === "string") return parsed;
  } catch { /* zwykły tekst */ }
  return text || res.statusText;
}

// Po 401 (np. wygasło cookie) panel wraca do ekranu logowania – ustawia to teacher.js.
let onUnauthorized = () => {};
export function setUnauthorizedHandler(handler) { onUnauthorized = handler; }
export function unauthorized() { return onUnauthorized(); }

// body: obiekt (wysyłany jako JSON) albo FormData (formularz z plikami – typ ustawia przeglądarka).
export async function api(method, url, body) {
  const form = body instanceof FormData;
  const res = await fetch(url, {
    method,
    headers: body === undefined || form ? {} : { "Content-Type": "application/json" },
    body: body === undefined || form ? body : JSON.stringify(body),
  });
  if (res.status === 401) {
    await unauthorized();
    throw new Error("Wymagane logowanie");
  }
  if (!res.ok) throw new Error(await errorText(res));
  return res;
}

// Obrazek z dysku → najwyżej side px na dłuższym boku. Typy z keepAlpha idą jako PNG (przezroczystość), reszta – JPEG;
// PNG większy niż maxBytes też zamienia się w JPEG.
export async function shrinkImage(file, side, maxBytes, keepAlpha = ["image/png"]) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error("Tego pliku nie da się otworzyć jako obrazka (obsługiwane: JPEG, PNG, WebP)."); }
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = el("canvas", { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const encode = (type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality));
  let blob = keepAlpha.includes(file.type) ? await encode("image/png") : null;
  if (!blob || blob.size > maxBytes) blob = await encode("image/jpeg", 0.85);
  if (!blob || blob.size > maxBytes) throw new Error("Obrazek jest za duży nawet po zmniejszeniu.");
  return blob;
}

// Adresy, pod którymi uczniowie widzą serwer (ustawia teacher.js) – do linków z kodem pokoju.
let studentBases = [];
let onAddressChange = () => {};
export function setStudentBases(bases) { studentBases = bases; }
export const studentBase = () => studentBases[0] ?? location.origin;
export const allStudentBases = () => studentBases.length ? studentBases : [location.origin];
export function setAddressHandler(handler) { onAddressChange = handler; }
// Moduł zmienił adres dla uczniów (np. wszedł do pokoju) – pasek aplikacji rysuje go od nowa.
export function refreshAddress() { onAddressChange(); }

// Jeden wskaźnik połączenia w nagłówku dla wszystkich hubów panelu.
const offline = new Set();
let connected = false;

function renderStatus() {
  const status = $("status");
  status.textContent = !connected ? "" : offline.size ? "Brak połączenia – łączę ponownie…" : "Połączono";
  status.classList.toggle("offline", connected && offline.size > 0);
}

export function setStatusError(message) {
  $("status").textContent = message;
  $("status").classList.add("offline");
}

// Hub z „dashboardem”: po połączeniu i po każdym wznowieniu pobiera pełny widok, potem dostaje zmiany.
// extra.handlers: dodatkowe wiadomości serwera ({ nazwa: funkcja }); extra.onConnected(connection) – po połączeniu i wznowieniu.
// extra.args() – argumenty GetDashboard (np. kod pokoju lekcji).
export function dashboardHub(url, render, extra = {}) {
  let connection = null;
  const args = () => extra.args?.() ?? [];
  return {
    // Wywołanie metody huba (null, gdy hub nie jest połączony).
    async invoke(name, ...params) {
      return connection ? connection.invoke(name, ...params) : null;
    },
    async start() {
      await this.stop();
      connection = new signalR.HubConnectionBuilder()
        .withUrl(url)
        .withAutomaticReconnect({ nextRetryDelayInMilliseconds: () => 2000 })
        .build();
      connection.on("dashboard", render);
      for (const [name, handler] of Object.entries(extra.handlers ?? {})) connection.on(name, handler);
      connection.onreconnecting(() => { offline.add(url); renderStatus(); });
      connection.onreconnected(async () => {
        offline.delete(url);
        renderStatus();
        render(await connection.invoke("GetDashboard", ...args()));
        await extra.onConnected?.(connection);
      });
      await connection.start();
      connected = true;
      renderStatus();
      render(await connection.invoke("GetDashboard", ...args()));
      await extra.onConnected?.(connection);
    },
    async stop() {
      offline.delete(url);
      if (connection) {
        const c = connection;
        connection = null;
        await c.stop().catch(() => {});
      }
    },
  };
}

export function resetStatus() {
  connected = false;
  offline.clear();
  renderStatus();
}

// Krótki stan aplikacji dla ekranu wyboru (np. „Otwarta · odpowiedzi: 8”). live – coś właśnie trwa: stan jest na kafelku,
// a w pasku „Teraz” – running: [{ text, href }], domyślnie jeden wpis z tym samym tekstem.
const tileInfos = new Map();
let onTileInfo = () => {};
export function setTileInfoHandler(handler) { onTileInfo = handler; }
export const tileInfo = app => tileInfos.get(app);
export function setTileInfo(app, text, live, running = live ? [{ text, href: `#${app}` }] : []) {
  tileInfos.set(app, { text, live: !!live, running });
  onTileInfo(app);
}
export function clearTileInfo() { tileInfos.clear(); }

// Stan pusty: ikona, tytuł, podpowiedź i (opcjonalnie) adres dla uczniów albo przycisk. Styl: .empty-state w style.css.
export function emptyState({ icon, title, text, code, action } = {}) {
  return el("div", { className: "empty-state" },
    ...(icon ? [el("div", { className: "empty-icon", textContent: icon, ariaHidden: "true" })] : []),
    el("b", { textContent: title }),
    ...(text ? [el("span", { className: "muted", textContent: text })] : []),
    ...(code ? [el("code", { textContent: code })] : []),
    ...(action ? [action] : []));
}

// Wiersz tabeli z samym stanem pustym na całą szerokość.
export const emptyRow = (columns, options) =>
  el("tr", {}, el("td", { colSpan: columns, className: "empty-cell" }, emptyState(options)));

// Czy sekcja aplikacji jest teraz na ekranie (focus() w ukrytej sekcji nie działa).
export const isVisible = id => !$(id).closest(".hidden");

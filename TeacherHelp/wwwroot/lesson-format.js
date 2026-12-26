// Panel nauczyciela, aplikacja „Lekcja” – formatowanie tekstów (bez DOM).

export function taskLabel(t) {
  return t.title ? `${t.number}. ${t.title}` : `Zadanie ${t.number}`;
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// "2026-11-25" -> "25.11.2026"
export function formatDate(iso) {
  const [y, m, d] = (iso ?? "").split("-");
  return d ? `${d}.${m}.${y}` : "";
}

// "2026-12-11" → „dzisiaj”, „wczoraj” albo „pt., 11 grudnia” (z rokiem, gdy inny niż bieżący).
export function dayText(iso, now = new Date()) {
  const date = new Date(`${iso}T12:00:00`);
  if (isNaN(date)) return "";
  const days = Math.round((new Date(now).setHours(12, 0, 0, 0) - date) / 864e5);
  if (days === 0) return "dzisiaj";
  if (days === 1) return "wczoraj";
  return date.toLocaleDateString("pl-PL", { weekday: "short", day: "numeric", month: "long",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

export function formatTime(iso) {
  return iso ? new Date(iso).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) : "";
}

// Czas oczekiwania „m:ss”.
export function formatWait(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// „ · 📖 treść (+A, C)” na kafelku zadania – czy zadanie ma treść i dla których grup są warianty.
export function contentLabel(t) {
  const groups = Object.keys(t.groupDescriptions ?? {});
  const approval = t.requiresApproval ? " · ✔ zatwierdzanie" : "";
  if (!t.description && !groups.length) return approval;
  return " · 📖 treść" + (groups.length ? ` (+${groups.join(", ")})` : "") + approval;
}

export function groupsLabel(categories) {
  return categories.length ? `grupa ${categories.join(", ")}` : "wszyscy";
}

// Uczeń bez otwartej strony: jeszcze nikt go nie wybrał z listy klasy albo był na lekcji i się rozłączył.
export const absence = s => s.joined ? "Rozłączony" : "Jeszcze nie wszedł";

// 1 prośba, 2–4 prośby, 5+ próśb (12–14 jak 5+).
export function plural(n, one, few, many) {
  if (n === 1) return one;
  const d = n % 10, dd = n % 100;
  return d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14) ? few : many;
}

// Porównanie bez wielkości liter i polskich znaków („zolc” znajdzie „Żółć”).
export const fold = text => text.toLocaleLowerCase("pl-PL").normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");

// Rzeczownik męskoosobowy: 1 uczeń, 2 / 5 uczniów.
export const pupilsText = n => `${n} ${n === 1 ? "uczeń" : "uczniów"}`;

// Komunikat nauczyciela na zamkniętym panelu Zamka: tytuł, tekst i obrazek. Wspólny dla tabletu (zamek.js)
// i podglądu w pilocie nauczyciela (teacher-door.js), żeby podgląd wyglądał dokładnie jak ekran przy drzwiach.
// Układ (wygląd w zamek-komunikat.css):
//   tytuł + tekst  → tytuł na 2/3 wysokości, pod nim mały tekst (czcionka TEXT_RATIO razy mniejsza);
//   sam tytuł albo sam tekst → duży napis na całą wysokość;
//   obrazek + napis → obrazek po lewej (najwyżej połowa szerokości, w swoich proporcjach), napis obok;
//   sam obrazek → na cały ekran.
// Czcionki dobieramy połówkowo: największe, przy których wszystko się mieści.

export const TITLE_MAX = 80;  // jak DoorLockService.MaxTitleLength
export const TEXT_MAX = 200;  // jak DoorLockService.MaxMessageLength
const TEXT_RATIO = 2.5;       // tytuł ma czcionkę 2,5 razy większą niż tekst
const IMAGE_SHARE = 0.5;      // obrazek obok napisu – najwyżej połowa szerokości
const MIN_FONT = 10;
const MAX_FONT = 260;

export const imageUrl = name => `api/door/images/${encodeURIComponent(name)}`;

// Czy jest co pokazać (src – adres obrazka, gotowy do <img>).
export const hasNotice = n => !!(n && (n.title || n.text || n.src));

function block(className, text) {
  const area = document.createElement("div");
  area.className = className;
  const span = document.createElement("span");
  span.textContent = text;
  area.append(span);
  return area;
}

/**
 * Rysuje komunikat { title, text, src } w pudełku box (pudełko musi mieć wymiary – jest widoczne).
 * onImageError – obrazek się nie wczytał (np. tablet bez sieci po restarcie); wołający zwykle rysuje komunikat bez niego.
 */
export function renderNotice(box, { title, text, src } = {}, { onImageError } = {}) {
  box.replaceChildren();
  box.className = "notice";
  if (!title && !text && !src) return;
  if (src) {
    const cell = document.createElement("div");
    cell.className = "notice-image";
    const img = document.createElement("img");
    img.alt = "";
    img.addEventListener("load", () => fitNotice(box));
    img.addEventListener("error", () => onImageError?.());
    img.src = src;
    cell.append(img);
    box.append(cell);
    box.classList.add(title || text ? "with-image" : "image-only");
  }
  if (title || text) {
    const words = document.createElement("div");
    words.className = "notice-words";
    if (title) words.append(block("notice-title", title));
    if (text) words.append(block(title ? "notice-text" : "notice-text notice-alone", text));
    box.append(words);
  }
  fitNotice(box);
}

/** Dopasowuje rozmiar obrazka i czcionek do pudełka (np. po zmianie rozmiaru okna). */
export function fitNotice(box) {
  if (!box.clientHeight || !box.clientWidth) return;
  const cell = box.querySelector(".notice-image");
  const img = cell?.querySelector("img");
  if (cell && box.classList.contains("with-image")) {
    // Szerokość obrazka z jego proporcji, ale nie więcej niż połowa pudełka; do wczytania – połowa.
    const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
    cell.style.width = `${Math.round(Math.min(box.clientWidth * IMAGE_SHARE, box.clientHeight * ratio))}px`;
  }
  const title = box.querySelector(".notice-title");
  const text = box.querySelector(".notice-text");
  if (!title && !text) return;
  const areas = [title, text].filter(Boolean);
  for (const a of areas) a.classList.remove("squeezed");
  // Za długie słowo wystaje z napisu w bok (scrollWidth), za dużo wierszy – z ramki w dół.
  const fits = a => {
    const span = a.firstElementChild;
    return span.scrollWidth <= span.clientWidth && span.offsetHeight <= a.clientHeight;
  };
  // Jedna skala dla obu napisów: tytuł = size, tekst = size / TEXT_RATIO (sam tekst – size).
  const apply = size => {
    if (title) title.style.fontSize = `${size}px`;
    if (text) text.style.fontSize = `${title ? size / TEXT_RATIO : size}px`;
  };
  const allFit = () => areas.every(fits);
  let lo = MIN_FONT, hi = Math.max(lo + 1, Math.min(box.clientHeight, MAX_FONT));
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    apply(mid);
    if (allFit()) lo = mid; else hi = mid;
  }
  apply(lo);
  // Słowa łamiemy w środku tylko wtedy, gdy nawet najmniejsza czcionka nie pomogła.
  for (const a of areas) if (!fits(a)) a.classList.add("squeezed");
}

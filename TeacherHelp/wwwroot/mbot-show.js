// mBot2 – pokaz na wspólnej planszy: nauczyciel uruchamia naraz wszystkie zgłoszone programy (docs/mbot2-wspolna-plansza.md).
// Wspólne dla strony ucznia (mbot.js) i panelu nauczyciela (teacher-mbot-editor.js). O początku i końcu decyduje serwer.

/** Pokaz z serwera (czasy „za ile ms”) → czasy zegara tej strony; null – ćwiczenia. */
export function fromServer(show) {
  const now = performance.now();
  return show && { number: show.number, finished: show.phase === "Finished", startAt: now + show.startsIn, endAt: now + show.endsIn };
}

const SCORE_WORD = /punkt|pkt|wynik|score|point/gi;
const NUMBER = /(?:(?<=^|[\s:=])-)?\d+(?:[.,]\d+)?/g;       // minus tylko po odstępie: „Punkty: -2”, ale nie „A-2”
const MAX_SCORE = 999_999;                                  // jak MbotResult.Max na serwerze

/**
 * Wynik, który program pokazał na ekranie robota: ostatni napis ze słowem „punkty”, „pkt” albo „wynik” i liczbą,
 * a gdy takiego nie ma – ostatnia sama liczba. Innych liczb nie bierzemy, bo „Odległość: 23” to nie punkty. Null – brak wyniku.
 */
export function screenScore(screen) {
  const texts = (screen.mode === "label" ? screen.labels.map(l => l.text) : [...screen.console]).reverse();
  const found = texts.map(namedScore).find(n => n) ?? texts.map(t => t.trim()).find(t => /^-?\d+([.,]\d+)?$/.test(t));
  const n = found ? Math.round(Number(found.replace(",", "."))) : NaN;
  return Math.abs(n) <= MAX_SCORE ? n : null;
}

/** Liczba po ostatnim słowie „punkty” („Punkty: 5”), a jak po nim nic nie ma – ostatnia w napisie („5 punktów”). */
function namedScore(text) {
  const word = [...text.matchAll(SCORE_WORD)].at(-1);
  return word && (text.slice(word.index).match(NUMBER)?.[0] ?? text.match(NUMBER)?.at(-1));
}

/** Ile pól zaliczył robot. Symulator liczy dla każdej sondy osobno: wynik programu jest dobry, jeśli zgadza się z którąkolwiek. */
export const realScore = (points, robot) => Object.values(points).includes(robot) ? robot : points.L1;

/** Podpis robota z wynikiem, który sam podał. */
export const withScore = (label, points) => points == null ? String(label) : `${label} · ${points} pkt`;

export function showText(show) {
  const now = performance.now();
  if (show.finished) return "Koniec pokazu";
  if (now < show.startAt) return `Pokaz za ${Math.ceil((show.startAt - now) / 1000)}…`;
  const left = Math.max(0, Math.ceil((show.endAt - now) / 1000));
  return `Pokaz trwa – zostało ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

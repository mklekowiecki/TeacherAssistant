// Szachy 3D – zegar szachowy: tempo, liczenie czasu i zapis czasu tekstem. Bez rysowania (to robi chess-clock-3d.js),
// więc korzysta z niego także panel nauczyciela.
//
// Stan zegara: { minutes, increment, w, b, running, since, paused, result }
//   w, b     – pozostały czas białych i czarnych w ms w chwili since,
//   running  – czyj czas płynie albo popłynie po przerwie; null – czarne nie uruchomiły jeszcze partii,
//   since    – od kiedy płynie (performance.now(), może być w przyszłości – czekamy na obrót planszy); null – stoi,
//   paused   – null, "players" (przerwa za zgodą obu), "teacher" albo "restart" (serwera),
//   result   – tekst wyniku, gdy skończył się czas (tylko gra na jednym ekranie; przez sieć wynik podaje serwer).

export const TEMPOS = [{ minutes: 5, increment: 3 }, { minutes: 10, increment: 5 }, { minutes: 15, increment: 10 }];
export const MAX_MINUTES = 180, MAX_INCREMENT = 60;

export const sameTempo = (a, b) => a?.minutes === b?.minutes && a?.increment === b?.increment;
export const validTempo = t => Number.isInteger(t?.minutes) && t.minutes >= 1 && t.minutes <= MAX_MINUTES
  && Number.isInteger(t.increment) && t.increment >= 0 && t.increment <= MAX_INCREMENT;
export const tempoText = t => !t ? "bez zegara" : `${t.minutes} min` + (t.increment ? ` + ${t.increment} s za ruch` : " bez dodatku");

export const other = side => side === "w" ? "b" : "w";

export const newClock = ({ minutes, increment }) =>
  ({ minutes, increment, w: minutes * 60_000, b: minutes * 60_000, running: null, since: null, paused: null, result: null });

/** Zegar ze stanu partii z serwera; receivedAt – performance.now() z chwili, gdy stan przyszedł. */
export const fromServer = (c, receivedAt) => c && { minutes: c.minutes, increment: c.increment, w: c.whiteMs, b: c.blackMs,
  running: c.running, since: c.ticking ? receivedAt : null, paused: c.paused, result: null };

/** Pozostały czas gracza w ms. */
export function left(clock, side, now = performance.now()) {
  const passed = clock.since !== null && clock.running === side ? Math.max(0, now - clock.since) : 0;
  return Math.max(0, clock[side] - passed);
}

/** Zatrzymuje zegar: zapisuje czas, który został graczowi na ruchu. */
export function stop(clock, now = performance.now()) {
  if (clock.since === null) return;
  clock[clock.running] = left(clock, clock.running, now);
  clock.since = null;
}

/** Uruchamia czas gracza side; delay – o ile ms później (obrót planszy do przeciwnika nie zabiera mu czasu). */
export function run(clock, side, delay = 0, now = performance.now()) {
  clock.running = side;
  clock.since = now + delay;
}

/** Naciśnięcie po ruchu: stop, dodatek za ruch, rusza czas przeciwnika. */
export function press(clock, delay = 0, now = performance.now()) {
  const side = clock.running;
  stop(clock, now);
  clock[side] += clock.increment * 1000;
  run(clock, other(side), delay, now);
}

/** 9:41, 1:05:00, a poniżej 10 sekund z dziesiątymi: 9,4. Zaokrąglamy w górę – 0:00 dopiero, gdy czas naprawdę minął. */
export function timeText(ms) {
  if (ms <= 0) return "0:00";
  const tenths = Math.ceil(ms / 100);
  if (tenths < 100) return `${Math.floor(tenths / 10)},${tenths % 10}`;
  const s = Math.ceil(ms / 1000);
  const two = n => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

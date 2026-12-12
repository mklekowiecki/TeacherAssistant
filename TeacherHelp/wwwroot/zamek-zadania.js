// Zamek szyfrowy – generator zadań panelu przy drzwiach. Losuje i sprawdza przeglądarka panelu (to zabawa, nie sprawdzian).
// Zadanie: { prompt: "2 h 15 min", unit: "min", answer: 135 } – panel pokazuje „2 h 15 min = [ ] min”.
// Ustawienia klasy (z serwera): { topics: [...], maxNumber, decimals }. Klucze TOPICS muszą się zgadzać
// z DoorLockService.TopicKeys na serwerze.

export const TOPICS = {
  add: "Dodawanie",
  sub: "Odejmowanie",
  mul: "Mnożenie",
  div: "Dzielenie",
  length: "Długość (mm, cm, dm, m, km)",
  mass: "Masa (g, dag, kg, t)",
  time: "Czas (s, min, h, doba, tydzień)",
  capacity: "Pojemność (ml, l)",
  money: "Pieniądze (gr, zł)",
  percent: "Procenty – podstawowe (50% z 100)",
  percentExt: "Procenty – rozszerzone, z ułamkami (4% z 10)",
};

const rand = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
const pick = list => list[Math.floor(Math.random() * list.length)];

// Liczba po polsku: przecinek dziesiętny, bez zbędnych zer, odstęp tysięcy dopiero od 10 000 (jak w podręcznikach).
export function fmt(n) {
  const rounded = Math.round(n * 1000) / 1000;
  const [int, frac] = String(Math.abs(rounded)).split(".");
  const grouped = int.length > 4 ? int.replace(/\B(?=(\d{3})+(?!\d))/g, " ") : int;
  return (rounded < 0 ? "−" : "") + grouped + (frac ? "," + frac : "");
}

// Odmiana: 1 doba, 2 doby, 5 dób.
function plural(n, one, few, many) {
  if (!Number.isInteger(n)) return few; // 1,5 doby
  if (n === 1) return one;
  const d = n % 10, dd = n % 100;
  return d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? few : many;
}

// Jednostka: skrót albo słowo z odmianą.
const U = {
  mm: "mm", cm: "cm", dm: "dm", m: "m", km: "km",
  g: "g", dag: "dag", kg: "kg", t: "t",
  ml: "ml", l: "l",
  s: "s", min: "min", h: "h",
  doba: n => plural(n, "doba", "doby", "dób"),
  tydzien: n => plural(n, "tydzień", "tygodnie", "tygodni"),
  dzien: n => plural(n, "dzień", "dni", "dni"),
  gr: "gr", zl: "zł",
};
const unit = (key, n) => typeof U[key] === "function" ? U[key](n) : U[key];
const amount = (n, key) => `${fmt(n)} ${unit(key, n)}`;
// Jednostka po „= ?” – liczby nie znamy, więc forma jak dla „kilku”.
const answerUnit = key => typeof U[key] === "function" ? U[key](5) : U[key];

// [większa, mniejsza, ile mniejszych w większej, czy da się zapisać „a większa b mniejsza”]
const CONVERSIONS = {
  length: [["cm", "mm", 10, true], ["dm", "cm", 10, false], ["m", "cm", 100, true], ["m", "dm", 10, false],
    ["km", "m", 1000, true], ["m", "mm", 1000, false]],
  mass: [["dag", "g", 10, true], ["kg", "dag", 100, true], ["kg", "g", 1000, true], ["t", "kg", 1000, true]],
  capacity: [["l", "ml", 1000, true]],
  time: [["min", "s", 60, true], ["h", "min", 60, true], ["doba", "h", 24, true], ["tydzien", "dzien", 7, true]],
  money: [["zl", "gr", 100, true]],
};

// Ułamki „przyjazne” dla danego przelicznika: dziesiąte, a dla 60 i 24 – połówki i ćwiartki.
function fractionsFor(factor) {
  if (factor === 7) return [];
  if (factor === 60) return [0.5, 0.25, 0.75];
  if (factor === 24) return [0.5, 0.25];
  return [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.25, 0.75].filter(f => Number.isInteger(Math.round(f * factor * 1000) / 1000));
}

// Ile „większych” jednostek w zadaniu – zależy od zakresu liczb klasy.
const unitsLimit = max => (max <= 20 ? 10 : max <= 100 ? 20 : 50);

function conversion(topic, s) {
  const [big, small, factor, compound] = pick(CONVERSIONS[topic]);
  const limit = Math.min(unitsLimit(s.maxNumber), factor === 1000 ? 20 : 99);
  const fractions = s.decimals ? fractionsFor(factor) : [];
  const kind = pick(["down", "up", ...(compound ? ["compound"] : []), ...(fractions.length ? ["decDown", "decUp"] : [])]);
  const n = rand(1, limit);
  switch (kind) {
    case "down": // 3 m = ? cm
      return { prompt: amount(n, big), unit: answerUnit(small), answer: n * factor };
    case "up": // 300 cm = ? m
      return { prompt: amount(n * factor, small), unit: answerUnit(big), answer: n };
    case "compound": { // 2 h 15 min = ? min
      const rest = rand(1, factor - 1);
      return { prompt: `${amount(n, big)} ${amount(rest, small)}`, unit: answerUnit(small), answer: n * factor + rest };
    }
    case "decDown": { // 2,5 m = ? cm
      const value = rand(0, Math.min(limit, 9)) + pick(fractions);
      return { prompt: amount(value, big), unit: answerUnit(small), answer: Math.round(value * factor) };
    }
    default: { // 250 cm = ? m
      const value = rand(0, Math.min(limit, 9)) + pick(fractions);
      return { prompt: amount(Math.round(value * factor), small), unit: answerUnit(big), answer: value };
    }
  }
}

// Działania. Z ułamkami (s.decimals) co drugie zadanie jest na liczbach z jedną cyfrą po przecinku –
// liczymy w dziesiątych, żeby uniknąć błędów zaokrągleń.
function arithmetic(topic, s) {
  const max = s.maxNumber;
  const tenths = s.decimals && Math.random() < 0.5 && max <= 1000;
  const scale = tenths ? 10 : 1;
  const show = n => fmt(n / scale);
  switch (topic) {
    case "add": {
      const top = max * scale;
      const a = rand(1, top - 1), b = rand(1, top - a);
      return { prompt: `${show(a)} + ${show(b)}`, unit: "", answer: (a + b) / scale };
    }
    case "sub": {
      const top = max * scale;
      const a = rand(2, top), b = rand(1, a - 1);
      return { prompt: `${show(a)} − ${show(b)}`, unit: "", answer: (a - b) / scale };
    }
    default: {
      // Tabliczka mnożenia (do 10 × 10), przy dużym zakresie także liczba dwucyfrowa razy jednocyfrowa.
      let a, b;
      do {
        a = max >= 1000 && Math.random() < 0.4 ? rand(11, 99) : rand(2, 10);
        b = rand(2, 10);
      } while (a * b > max && !(a === 2 && b === 2));
      // Z ułamkami: 0,3 · 4 = 1,2 (jeden czynnik w dziesiątych).
      const dec = s.decimals && Math.random() < 0.4 && a <= 10;
      const fa = dec ? a / 10 : a;
      const product = Math.round(fa * b * 10) / 10;
      return topic === "mul"
        ? { prompt: `${fmt(fa)} · ${fmt(b)}`, unit: "", answer: product }
        : { prompt: `${fmt(product)} : ${fmt(b)}`, unit: "", answer: fa };
    }
  }
}

// Procenty do policzenia w pamięci: p% z n = p · n : 100 – mnożymy i skreślamy dwa zera
// (50% z 100 → 50 · 100 = 5000 → 50; 4% z 10 → 4 · 10 = 40 → 0,40 = 0,4).
// Podstawowe: wynik całkowity. Rozszerzone: wynik jest ułamkiem dziesiętnym (0,4; 0,25; 1,5).
// Iloczyn p · n zostaje „na tabliczkę mnożenia” – jedna liczba jednocyfrowa albo okrągła (dziesiątki, setki).
function percent(topic, s) {
  const pairs = [];
  if (topic === "percent") {
    const top = Math.max(20, Math.min(s.maxNumber, 1000));
    const numbers = [];
    for (let n = 2; n <= Math.min(top, 20); n++) numbers.push(n);
    for (let n = 30; n <= Math.min(top, 100); n += 10) numbers.push(n);
    for (let n = 200; n <= top; n += 100) numbers.push(n);
    for (const p of [1, 2, 5, 10, 20, 25, 50, 75, 100])
      for (const n of numbers)
        if ((p * n) % 100 === 0 && (p < 10 || n <= 100 || p % 10 === 0 && n % 100 === 0)) pairs.push([p, n]);
  } else {
    const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const tens = [10, 20, 30, 40, 50, 60, 70, 80, 90];
    for (const p of digits) for (const n of [...digits, ...tens]) pairs.push([p, n]); // 4% z 10, 8% z 5
    for (const p of [...tens, 25]) for (const n of digits) pairs.push([p, n]);     // 30% z 5, 25% z 3
    pairs.splice(0, pairs.length, ...pairs.filter(([p, n]) => (p * n) % 100 !== 0));
  }
  // Najpierw procent, potem liczba – żeby „100% z …” nie trafiało się częściej niż „5% z …”.
  const p = pick([...new Set(pairs.map(([q]) => q))]);
  const n = pick(pairs.filter(([q]) => q === p))[1];
  return { prompt: `${p}% z ${fmt(n)}`, unit: "", answer: Math.round(p * n) / 100 };
}

export function generate(settings) {
  const s = { topics: ["add"], maxNumber: 100, decimals: false, ...settings };
  const topics = s.topics.filter(t => t in TOPICS);
  const topic = pick(topics.length ? topics : ["add"]);
  if (topic === "percent" || topic === "percentExt") return percent(topic, s);
  return CONVERSIONS[topic] ? conversion(topic, s) : arithmetic(topic, s);
}

// Odpowiedź z klawiatury („2,5”, „135”) – czy równa wynikowi.
export function isCorrect(task, input) {
  const text = String(input).trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(text)) return false;
  return Math.abs(Number(text) - task.answer) < 1e-6;
}

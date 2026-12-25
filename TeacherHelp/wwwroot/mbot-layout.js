// mBot2 – geometria układu wspólnej planszy (docs/mbot2-wspolna-plansza.md): czy element da się postawić w danym miejscu
// i gotowe rozstawienia robotów. Bez DOM. Jednostki jak w mbot-arena.js: cm, kierunek 0° = w prawo, 90° = w górę.

// Te same liczby co w mbot-run.py (bodyFrontCm, bodyBackCm, bodyWidthCm).
export const ROBOT = { front: 9, back: 6, width: 13, wheel: 6.4 };

/** „robot nr 3” albo „robot (Ola)”. */
export const robotLabel = r => r.name ? `robot (${r.name})` : `robot nr ${r.id}`;

const LIVE_MARGIN = 3;        // jadący robot jest już trochę dalej, niż pokazuje ostatnia wiadomość z serwera

/** Rogi robota; margin – o ile cm powiększyć obrys z każdej strony. */
function robotPoints({ x, y, heading }, margin = 0) {
  const a = heading * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const f = ROBOT.front + margin, b = -ROBOT.back - margin, h = ROBOT.width / 2 + margin;
  return [[f, h], [f, -h], [b, -h], [b, h]].map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]);
}

const rectPoints = r => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([u, v]) => [r.x + u * r.w / 2, r.y + v * r.h / 2]);

/** Czy dwa prostokąty (dane rogami) na siebie nachodzą – osie obu boków każdego z nich. */
function overlap(a, b) {
  for (const p of [a, b]) {
    for (const i of [0, 1]) {
      const ax = p[i + 1][0] - p[i][0], ay = p[i + 1][1] - p[i][1];
      const span = pts => pts.map(([x, y]) => x * ax + y * ay);
      const sa = span(a), sb = span(b);
      if (Math.max(...sa) <= Math.min(...sb) || Math.max(...sb) <= Math.min(...sa)) return false;
    }
  }
  return true;
}

export function robotOnObstacle(robot, ob, margin = 0) {
  if (ob.kind !== "circle") return overlap(robotPoints(robot, margin), rectPoints(ob));
  const a = robot.heading * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = ob.x - robot.x, dy = ob.y - robot.y;
  const f = dx * c + dy * s, l = -dx * s + dy * c;
  const h = ROBOT.width / 2 + margin;
  const nf = Math.max(-ROBOT.back - margin, Math.min(ROBOT.front + margin, f)), nl = Math.max(-h, Math.min(h, l));
  return (f - nf) ** 2 + (l - nl) ** 2 < ob.r ** 2;
}

const robotsTouch = (a, b) => overlap(robotPoints(a), robotPoints(b));
const inside = (layout, pose, slack = 0) =>
  robotPoints(pose).every(([x, y]) => x >= -slack && x <= layout.w + slack && y >= -slack && y <= layout.h + slack);

/**
 * Powód (dla nauczyciela), dla którego zmienionego elementu nie może tu być; null = w porządku.
 * sel = { type: "obstacle" | "start" | …, i } albo null (zmienił się rozmiar planszy); robots – roboty uczniów.
 */
export function conflict(layout, sel, robots) {
  if (!sel) {
    const items = [...layout.obstacles, ...layout.zones].every(o => o.x <= layout.w && o.y <= layout.h);
    return items && layout.starts.every(p => inside(layout, p)) && robots.every(p => inside(layout, p, 1)) ? null
      : "Na mniejszej planszy nie zmieszczą się wszystkie elementy – najpierw odsuń je od prawej i górnej krawędzi.";
  }
  if (sel.type === "obstacle") {
    const ob = layout.obstacles[sel.i];
    const robot = robots.find(r => robotOnObstacle(r, ob, LIVE_MARGIN));
    if (robot) return `W tym miejscu jest ${robotLabel(robot)} – przeszkody nie da się na nim postawić.`;
    const start = layout.starts.findIndex(s => robotOnObstacle(s, ob));
    return start < 0 ? null : `W tym miejscu startuje robot nr ${start + 1}.`;
  }
  if (sel.type === "start") {
    const start = layout.starts[sel.i];
    if (!inside(layout, start)) return "Robot nie zmieści się tak blisko ściany planszy.";
    if (layout.obstacles.some(ob => robotOnObstacle(start, ob))) return "W tym miejscu stoi przeszkoda.";
    const other = layout.starts.findIndex((s, i) => i !== sel.i && robotsTouch(s, start));
    return other < 0 ? null : `W tym miejscu startuje już robot nr ${other + 1}.`;
  }
  return null;
}

const EDGE = 20;              // odstęp startów od ściany planszy
const GAP = 4;                // odstęp startu od przeszkody i od drugiego startu

export const ARRANGEMENTS = [["around", "dookoła, przodem do środka"], ["rows", "w rzędach"], ["line", "na jednej linii"], ["random", "losowo"]];

/** Miejsca startowe dla count robotów w gotowym układzie; null = tylu się nie zmieści. */
export function arrange(kind, count, layout, random = Math.random) {
  const { w, h } = layout;
  const iw = w - 2 * EDGE, ih = h - 2 * EDGE;
  if (iw <= 0 || ih <= 0) return null;
  const starts = [];
  const free = p => inside(layout, p) && !layout.obstacles.some(ob => robotOnObstacle(p, ob, GAP))
    && !starts.some(s => overlap(robotPoints(s, GAP / 2), robotPoints(p, GAP / 2)));
  const around = d => {                                      // d – droga wzdłuż obwodu od lewego dolnego rogu
    d = ((d % (2 * (iw + ih))) + 2 * (iw + ih)) % (2 * (iw + ih));
    if (d < iw) return { x: EDGE + d, y: EDGE, heading: 90 };
    if (d < iw + ih) return { x: w - EDGE, y: EDGE + d - iw, heading: 180 };
    if (d < 2 * iw + ih) return { x: w - EDGE - (d - iw - ih), y: h - EDGE, heading: 270 };
    return { x: EDGE, y: h - EDGE - (d - 2 * iw - ih), heading: 0 };
  };
  const cols = Math.max(1, Math.min(count, Math.round(Math.sqrt(count * w / h)))), rows = Math.ceil(count / cols);
  const spot = {
    around: (i, shift) => around((i + 0.5) * 2 * (iw + ih) / count + shift),
    rows: (i, shift) => ({ x: w * (i % cols + 0.5) / cols + shift, y: h - h * (Math.floor(i / cols) + 0.5) / rows, heading: 0 }),
    line: (i, shift) => ({ x: EDGE, y: h - h * (i + 0.5) / count + shift, heading: 0 }),
    random: () => ({ x: EDGE + random() * iw, y: EDGE + random() * ih, heading: Math.floor(random() * 24) * 15 }),
  }[kind];
  for (let i = 0; i < count; i++) {
    let place = null;
    // Zajęte miejsce (przeszkoda, inny start) – szukamy najbliższego wolnego: 0, +3, −3, +6, −6… cm.
    for (let k = 0; k < 200 && !place; k++) {
      const p = spot(i, (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 3);
      const rounded = { x: Math.round(p.x), y: Math.round(p.y), heading: p.heading };
      if (free(rounded)) place = rounded;
    }
    if (!place) return null;
    starts.push(place);
  }
  return starts;
}

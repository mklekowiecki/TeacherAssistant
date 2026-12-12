// mBot2 – plansza (etapy 3–4 symulatora, docs/mbot2-symulator.md): widok z góry i edytor.
// Elementy: przeszkody (prostokąt, walec), linie z taśmy, kolorowe pola na podłodze, start robota
// i montaż czujnika Quad RGB (pod spodem / z przodu).
// Jednostki: centymetry, początek w lewym dolnym rogu, y w górę; kierunek 0° = w prawo, 90° = w górę
// (tak samo liczy mbot-run.py). Plansza zapisuje się w przeglądarce i można ją zapisać / wczytać jako .json.

const STORAGE_KEY = "mbot.arena";
const COLORS = [
  ["white", "biały", "#f4f5f7", "#8a8f99"], ["black", "czarny", "#25272b", "#000"],
  ["red", "czerwony", "#e53935", "#9b1d1b"], ["yellow", "żółty", "#fdd835", "#a68b00"],
  ["green", "zielony", "#43a047", "#24692a"], ["cyan", "błękitny", "#26c6da", "#13808e"],
  ["blue", "niebieski", "#1e63d6", "#123f8a"], ["purple", "fioletowy", "#8e44ad", "#5b2a70"],
];
const FILL = Object.fromEntries(COLORS.map(([v, , f, s]) => [v, [f, s]]));
// Robot i czujnik – te same liczby co w mbot-run.py (bodyFrontCm, bodyBackCm, bodyWidthCm, quad…).
const ROBOT = { front: 9, back: 6, width: 13, wheel: 6.4 };
const QUAD = { forward: 6, offsets: [2.4, 0.8, -0.8, -2.4], frontRange: 6 };
const PROBES = ["L2", "L1", "R1", "R2"];

function stadium(cx, cy, a, r, n = 12) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const t = -Math.PI / 2 + Math.PI * i / n; pts.push([cx + a + r * Math.cos(t), cy + r * Math.sin(t)]); }
  for (let i = 0; i <= n; i++) { const t = Math.PI / 2 + Math.PI * i / n; pts.push([cx - a + r * Math.cos(t), cy + r * Math.sin(t)]); }
  pts.push(pts[0]);
  return pts.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
}

const base = (start, extra = {}) => ({ w: 200, h: 150, start, quadMount: "bottom", obstacles: [], lines: [], zones: [], ...extra });

export const PRESETS = [
  { title: "Pusta plansza", arena: base({ x: 30, y: 75, heading: 0 }) },
  { title: "Ściana na wprost", arena: base({ x: 30, y: 75, heading: 0 }, {
    obstacles: [{ kind: "rect", x: 150, y: 75, w: 4, h: 100, color: "white" }] }) },
  { title: "Kolorowe przeszkody", arena: base({ x: 25, y: 75, heading: 0 }, {
    obstacles: [
      { kind: "rect", x: 100, y: 75, w: 10, h: 10, color: "red" },
      { kind: "circle", x: 150, y: 120, r: 6, color: "blue" },
      { kind: "rect", x: 160, y: 35, w: 20, h: 8, color: "green" },
      { kind: "circle", x: 60, y: 125, r: 5, color: "yellow" }] }) },
  { title: "Korytarz z zakrętem", arena: base({ x: 20, y: 25, heading: 0 }, {
    obstacles: [
      { kind: "rect", x: 75, y: 50, w: 130, h: 4, color: "white" },
      { kind: "rect", x: 160, y: 85, w: 4, h: 130, color: "white" },
      { kind: "rect", x: 105, y: 110, w: 4, h: 80, color: "white" }] }) },
  { title: "Trasa po linii (owal)", arena: base({ x: 100, y: 30, heading: 0 }, {
    lines: [{ points: stadium(100, 75, 45, 45), width: 2, color: "black" }] }) },
  { title: "Kolorowe pola na podłodze", arena: base({ x: 20, y: 75, heading: 0 }, {
    zones: [
      { x: 70, y: 75, w: 20, h: 60, color: "green" },
      { x: 120, y: 75, w: 20, h: 60, color: "yellow" },
      { x: 170, y: 75, w: 20, h: 60, color: "red" }] }) },
  { title: "Kolor przeszkody – czujnik z przodu", arena: base({ x: 25, y: 75, heading: 0 }, {
    quadMount: "front",
    obstacles: [{ kind: "rect", x: 100, y: 75, w: 10, h: 30, color: "red" }] }) },
];

const clone = o => JSON.parse(JSON.stringify(o));
const round1 = v => Math.round(v * 10) / 10;

function normalize(a) {
  if (!a || !(a.w >= 20) || !(a.h >= 20) || !a.start || !Array.isArray(a.obstacles)) return null;
  a.lines = Array.isArray(a.lines) ? a.lines.filter(l => Array.isArray(l.points) && l.points.length >= 2) : [];
  a.zones = Array.isArray(a.zones) ? a.zones : [];
  a.quadMount = a.quadMount === "front" ? "front" : "bottom";
  return a;
}

function segDist(x, y, [x1, y1], [x2, y2]) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2)) : 0;
  return Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
}

/** Plansza na <canvas>: rysowanie, edycja myszą, panel właściwości zaznaczonego elementu. */
export function createArena({ canvas, props, tools, colorSelect, onChange }) {
  let arena = load();
  let tool = "select";
  let sel = null;               // { type: "robot" | "obstacle" | "line" | "zone", i }
  let drag = null;
  let draft = null;             // rysowana linia: { points, cursor }
  let locked = false;
  let taskMode = false;         // pokazujemy planszę zadania (tylko podgląd), własna czeka w ownArena
  let ownArena = null;
  let run = null;               // { pose, trail[], bumps[], bumping, us, leds, probes }
  let showTrail = true;
  let scale = 4;

  for (const [v, label] of COLORS) colorSelect.add(new Option(label, v));
  colorSelect.value = "red";

  function load() {
    try {
      const a = normalize(JSON.parse(localStorage.getItem(STORAGE_KEY)));
      if (a) return a;
    } catch { /* brak lub uszkodzony zapis */ }
    return clone(PRESETS[2].arena);
  }

  function save() {
    if (taskMode) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(arena)); } catch { /* tryb prywatny */ }
    onChange?.();
  }

  function edited() {
    run = null;                // po zmianie planszy pokazujemy robota na starcie
    save();
    renderProps();
    draw();
  }

  const item = s => !s ? null : s.type === "robot" ? arena.start
    : s.type === "obstacle" ? arena.obstacles[s.i] : s.type === "line" ? arena.lines[s.i] : arena.zones[s.i];

  // ---------- rozmiar i przeliczanie współrzędnych ----------

  function resize() {
    const maxW = canvas.parentElement.clientWidth;
    const maxH = Math.max(240, window.innerHeight * 0.62);
    scale = Math.min(maxW / arena.w, maxH / arena.h);
    const cssW = Math.floor(arena.w * scale), cssH = Math.floor(arena.h * scale);
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = cssW + "px";
    canvas.style.height = cssH + "px";
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    draw();
  }

  const toPx = (x, y) => [x * scale, (arena.h - y) * scale];

  function toCm(e) {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / scale, arena.h - (e.clientY - r.top) / scale];
  }

  // ---------- rysowanie ----------

  function draw() {
    const ctx = canvas.getContext("2d");
    const dpr = canvas.width / (arena.w * scale) || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = arena.w * scale, H = arena.h * scale;
    ctx.fillStyle = "#fbfbf8";
    ctx.fillRect(0, 0, W, H);
    arena.zones.forEach((z, i) => drawZone(ctx, z, sel?.type === "zone" && sel.i === i));
    if (drag?.preview?.zone) drawZone(ctx, drag.preview.zone, true);
    // siatka co 10 cm, grubsza co 50 cm (na polach też widoczna)
    for (let cm = 10; cm < Math.max(arena.w, arena.h); cm += 10) {
      ctx.strokeStyle = cm % 50 === 0 ? "rgba(120,128,140,.28)" : "rgba(120,128,140,.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (cm < arena.w) { ctx.moveTo(cm * scale + .5, 0); ctx.lineTo(cm * scale + .5, H); }
      if (cm < arena.h) { const y = (arena.h - cm) * scale + .5; ctx.moveTo(0, y); ctx.lineTo(W, y); }
      ctx.stroke();
    }
    arena.lines.forEach((l, i) => drawLine(ctx, l, sel?.type === "line" && sel.i === i));
    if (draft) drawLine(ctx, { points: [...draft.points, draft.cursor].filter(Boolean), width: 2, color: colorSelect.value }, true);
    arena.obstacles.forEach((ob, i) => drawObstacle(ctx, ob, sel?.type === "obstacle" && sel.i === i));
    if (drag?.preview?.obstacle) drawObstacle(ctx, drag.preview.obstacle, true);

    ctx.fillStyle = "#6b7280";
    ctx.font = "12px system-ui, sans-serif";
    ctx.fillRect(8, H - 12, 10 * scale, 3);
    ctx.fillText("10 cm", 8, H - 16);

    if (run) {
      if (showTrail && run.trail.length > 1) {
        ctx.strokeStyle = "rgba(47, 111, 223, .55)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        run.trail.forEach(([x, y], i) => { const [px, py] = toPx(x, y); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
        ctx.stroke();
      }
      drawRobot(ctx, arena.start, { ghost: true });
      if (run.us) drawBeam(ctx, run.us);
      drawRobot(ctx, run.pose, { bump: !!run.bumping, leds: run.leds, probes: run.probes });
      for (const b of run.bumps) drawBump(ctx, b);
    } else {
      drawRobot(ctx, arena.start, { selected: sel?.type === "robot" });
    }
    ctx.strokeStyle = "#8a8f99";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, W - 2, H - 2);
  }

  function outline(ctx) {
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = "#2f6fdf";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  function drawZone(ctx, z, isSelected) {
    const [fill] = FILL[z.color] ?? FILL.white;
    const [x, y] = toPx(z.x - z.w / 2, z.y + z.h / 2);
    ctx.globalAlpha = z.color === "white" ? 1 : 0.85;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.rect(x, y, z.w * scale, z.h * scale);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (z.color === "white") { ctx.strokeStyle = "#c9ccd2"; ctx.lineWidth = 1; ctx.stroke(); }
    if (isSelected) outline(ctx);
  }

  function drawLine(ctx, l, isSelected) {
    if (l.points.length < 2) return;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    l.points.forEach(([x, y], i) => { const [px, py] = toPx(x, y); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    if (isSelected) {
      ctx.strokeStyle = "rgba(47, 111, 223, .45)";
      ctx.lineWidth = (l.width + 2.5) * scale;
      ctx.stroke();
    }
    ctx.strokeStyle = (FILL[l.color] ?? FILL.black)[0];
    ctx.lineWidth = Math.max(1, l.width * scale);
    ctx.stroke();
    ctx.restore();
  }

  function drawObstacle(ctx, ob, isSelected) {
    const [fill, stroke] = FILL[ob.color] ?? FILL.white;
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (ob.kind === "circle") {
      const [cx, cy] = toPx(ob.x, ob.y);
      ctx.arc(cx, cy, ob.r * scale, 0, Math.PI * 2);
    } else {
      const [x, y] = toPx(ob.x - ob.w / 2, ob.y + ob.h / 2);
      ctx.rect(x, y, ob.w * scale, ob.h * scale);
    }
    ctx.fill();
    ctx.stroke();
    if (isSelected) outline(ctx);
  }

  function drawRobot(ctx, pose, { ghost = false, selected: isSel = false, bump = false, leds = null, probes = null } = {}) {
    const [px, py] = toPx(pose.x, pose.y);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-pose.heading * Math.PI / 180);
    ctx.scale(scale, scale);                 // od tego miejsca rysujemy w cm, oś x = przód robota
    ctx.globalAlpha = ghost ? 0.25 : 1;
    const hw = ROBOT.width / 2;
    const front = arena.quadMount === "front";
    // koła
    ctx.fillStyle = "#1c1d20";
    ctx.fillRect(-ROBOT.wheel / 2, -hw - 1.2, ROBOT.wheel, 2.2);
    ctx.fillRect(-ROBOT.wheel / 2, hw - 1, ROBOT.wheel, 2.2);
    // obudowa
    ctx.fillStyle = "#2f6fdf";
    ctx.strokeStyle = bump ? "#e53935" : "#173b80";
    ctx.lineWidth = (bump ? 2.5 : 1.2) / scale * 2;
    ctx.beginPath();
    ctx.roundRect(-ROBOT.back, -hw, ROBOT.front + ROBOT.back, ROBOT.width, 1.5);
    ctx.fill();
    ctx.stroke();
    // CyberPi z diodami
    ctx.fillStyle = "#2b2f36";
    ctx.fillRect(-4.5, -3.5, 6, 7);
    leds?.forEach(([r, g, b], i) => {
      if (!(r || g || b)) return;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.arc(-4.9, -2.8 + i * 1.4, 0.55, 0, Math.PI * 2);
      ctx.fill();
    });
    // czujnik ultradźwiękowy (dwa „oczy”) i strzałka kierunku
    ctx.fillStyle = "#e8eaee";
    for (const y of [-2.6, 2.6]) { ctx.beginPath(); ctx.arc(ROBOT.front - 1.2, y, 1.6, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.moveTo(5.3, 0); ctx.lineTo(2.6, -1.6); ctx.lineTo(2.6, 1.6); ctx.closePath();
    ctx.fill();
    // Quad RGB: 4 sondy (oś y w tym układzie rośnie w prawo robota, więc przesunięcie „w lewo” ma minus)
    const qx = front ? ROBOT.front + 0.6 : QUAD.forward;
    if (front) {
      ctx.fillStyle = "#3b3f46";
      ctx.fillRect(ROBOT.front - 0.2, -3.4, 1.2, 6.8);
    }
    QUAD.offsets.forEach((off, i) => {
      const seen = probes?.[PROBES[i]];
      ctx.fillStyle = seen ? (FILL[seen] ?? FILL.white)[0] : "#cfd3da";
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 0.25;
      ctx.beginPath();
      ctx.arc(qx, -off, 0.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
    if (isSel) {
      ctx.setLineDash([.9, .7]);
      ctx.strokeStyle = "#2f6fdf";
      ctx.lineWidth = 0.5;
      ctx.strokeRect(-ROBOT.back - 1.5, -hw - 2.5, ROBOT.front + ROBOT.back + 3, ROBOT.width + 5);
    }
    ctx.restore();
  }

  function drawBeam(ctx, us) {
    const [x1, y1] = toPx(us.x, us.y), [x2, y2] = toPx(us.x2, us.y2);
    ctx.save();
    ctx.strokeStyle = "rgba(38, 198, 218, .8)";
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    if (us.hit) {
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(38, 198, 218, .9)";
      ctx.beginPath(); ctx.arc(x2, y2, 3.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function drawBump(ctx, b) {
    const [x, y] = toPx(b.x, b.y);
    ctx.save();
    ctx.strokeStyle = "#e53935";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x - 6, y - 6); ctx.lineTo(x + 6, y + 6);
    ctx.moveTo(x + 6, y - 6); ctx.lineTo(x - 6, y + 6);
    ctx.stroke();
    ctx.restore();
  }

  // ---------- edycja myszą ----------

  function robotHit(x, y) {
    const s = arena.start, a = s.heading * Math.PI / 180;
    const dx = x - s.x, dy = y - s.y;
    const f = dx * Math.cos(a) + dy * Math.sin(a), l = -dx * Math.sin(a) + dy * Math.cos(a);
    return f >= -ROBOT.back - 1 && f <= ROBOT.front + 1 && Math.abs(l) <= ROBOT.width / 2 + 1;
  }

  // Co jest pod kursorem – od góry: robot, przeszkody, linie, pola.
  function hitTest(x, y) {
    if (robotHit(x, y)) return { type: "robot" };
    for (let i = arena.obstacles.length - 1; i >= 0; i--) {
      const o = arena.obstacles[i];
      if (o.kind === "circle" ? (x - o.x) ** 2 + (y - o.y) ** 2 <= o.r ** 2
        : Math.abs(x - o.x) <= o.w / 2 && Math.abs(y - o.y) <= o.h / 2) return { type: "obstacle", i };
    }
    const tol = 3 / scale + 1;
    for (let i = arena.lines.length - 1; i >= 0; i--) {
      const l = arena.lines[i];
      for (let k = 1; k < l.points.length; k++) {
        if (segDist(x, y, l.points[k - 1], l.points[k]) <= l.width / 2 + tol) return { type: "line", i };
      }
    }
    for (let i = arena.zones.length - 1; i >= 0; i--) {
      const z = arena.zones[i];
      if (Math.abs(x - z.x) <= z.w / 2 && Math.abs(y - z.y) <= z.h / 2) return { type: "zone", i };
    }
    return null;
  }

  const clampX = v => Math.min(arena.w, Math.max(0, v));
  const clampY = v => Math.min(arena.h, Math.max(0, v));
  const snap = v => Math.round(v);

  function moveBy(s, dx, dy) {
    if (s.type === "line") {
      const l = arena.lines[s.i];
      l.points = l.points.map(([x, y]) => [round1(x + dx), round1(y + dy)]);
    } else {
      const it = item(s);
      it.x = clampX(round1(it.x + dx));
      it.y = clampY(round1(it.y + dy));
    }
  }

  canvas.addEventListener("pointerdown", e => {
    if (locked || taskMode) return;
    canvas.focus({ preventScroll: true });
    const [x, y] = toCm(e);
    if (tool === "line") {
      lineClick(snap(x), snap(y));
      return;
    }
    try { canvas.setPointerCapture(e.pointerId); } catch { /* wskaźnik już nieaktywny */ }
    if (tool !== "select") {
      drag = { mode: tool, x0: snap(x), y0: snap(y) };
      return;
    }
    sel = hitTest(x, y);
    if (sel) drag = { mode: "move", x, y };
    renderProps();
    draw();
  });

  canvas.addEventListener("pointermove", e => {
    const [x, y] = toCm(e);
    if (draft) {
      draft.cursor = [snap(x), snap(y)];
      draw();
      return;
    }
    if (!drag) {
      canvas.style.cursor = locked || taskMode ? "default" : tool !== "select" ? "crosshair" : hitTest(x, y) ? "move" : "default";
      return;
    }
    if (drag.mode === "move") {
      const dx = snap(x - drag.x), dy = snap(y - drag.y);
      if (!dx && !dy) return;
      moveBy(sel, dx, dy);
      drag.x += dx;
      drag.y += dy;
      drag.moved = true;
      run = null;
      renderProps();
    } else {
      drag.preview = shapeFromDrag(drag, snap(x), snap(y));
    }
    draw();
  });

  canvas.addEventListener("pointerup", e => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.mode === "move") {
      if (d.moved) edited();
      return;
    }
    const [x, y] = toCm(e);
    const shape = shapeFromDrag(d, snap(clampX(x)), snap(clampY(y)), true);
    if (shape.zone) {
      arena.zones.push(shape.zone);
      sel = { type: "zone", i: arena.zones.length - 1 };
    } else {
      arena.obstacles.push(shape.obstacle);
      sel = { type: "obstacle", i: arena.obstacles.length - 1 };
    }
    setTool("select");
    edited();
  });
  canvas.addEventListener("pointercancel", () => { drag = null; draw(); });

  function shapeFromDrag(d, x, y, final = false) {
    const color = colorSelect.value;
    if (d.mode === "circle") {
      let r = Math.round(Math.hypot(x - d.x0, y - d.y0));
      if (final && r < 2) r = 5;
      return { obstacle: { kind: "circle", x: d.x0, y: d.y0, r: Math.max(r, 1), color } };
    }
    let w = Math.abs(x - d.x0), h = Math.abs(y - d.y0);
    let rect;
    if (final && w < 2 && h < 2) rect = { x: d.x0, y: d.y0, w: d.mode === "zone" ? 20 : 10, h: d.mode === "zone" ? 20 : 10 };
    else {
      w = Math.max(w, 1); h = Math.max(h, 1);
      rect = { x: Math.min(x, d.x0) + w / 2, y: Math.min(y, d.y0) + h / 2, w, h };
    }
    return d.mode === "zone" ? { zone: { ...rect, color } } : { obstacle: { kind: "rect", ...rect, color } };
  }

  // Linia: kolejne kliknięcia dodają punkty; dwuklik, Enter albo kliknięcie w pierwszy punkt kończy, Esc przerywa.
  function lineClick(x, y) {
    if (!draft) {
      draft = { points: [[x, y]], cursor: null };
      renderProps();
      draw();
      return;
    }
    const first = draft.points[0], last = draft.points.at(-1);
    if (draft.points.length >= 2 && Math.hypot(x - first[0], y - first[1]) <= 2) {
      draft.points.push([...first]);
      finishLine();
    } else if (x !== last[0] || y !== last[1]) {
      draft.points.push([x, y]);
      draw();
    }
  }

  function finishLine() {
    const pts = draft?.points ?? [];
    draft = null;
    if (pts.length >= 2) {
      arena.lines.push({ points: pts, width: 2, color: colorSelect.value });
      sel = { type: "line", i: arena.lines.length - 1 };
      setTool("select");
      edited();
    } else {
      renderProps();
      draw();
    }
  }

  canvas.addEventListener("dblclick", () => { if (draft) finishLine(); });

  canvas.addEventListener("keydown", e => {
    if (locked || taskMode) return;
    if (draft) {
      if (e.key === "Enter") { e.preventDefault(); finishLine(); }
      if (e.key === "Escape") { e.preventDefault(); draft = null; renderProps(); draw(); }
      return;
    }
    if (!sel) return;
    if ((e.key === "Delete" || e.key === "Backspace") && sel.type !== "robot") {
      e.preventDefault();
      removeSelected();
      return;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (step) {
      e.preventDefault();
      moveBy(sel, ...step);
      edited();
    }
  });

  function removeSelected() {
    if (!sel || sel.type === "robot") return;
    ({ obstacle: arena.obstacles, line: arena.lines, zone: arena.zones })[sel.type].splice(sel.i, 1);
    sel = null;
    edited();
  }

  // ---------- narzędzia i panel właściwości ----------

  function setTool(name) {
    if (draft && name !== "line") finishLine();
    tool = name;
    if (name !== "select") sel = null;      // kolor z listy dotyczy wtedy nowego elementu, nie zaznaczonego
    if (name === "line" && colorSelect.value === "red") colorSelect.value = "black";   // taśma zwykle czarna
    for (const b of tools.querySelectorAll("[data-tool]")) b.setAttribute("aria-pressed", String(b.dataset.tool === name));
    renderProps();
    draw();
  }
  for (const b of tools.querySelectorAll("[data-tool]")) b.addEventListener("click", () => setTool(b.dataset.tool));

  colorSelect.addEventListener("change", () => {
    const it = sel && sel.type !== "robot" ? item(sel) : null;
    if (it) {
      it.color = colorSelect.value;
      edited();
    }
  });

  function numField(label, value, onInput, { min = 0, max = 1000, step = 1, unit = "cm" } = {}) {
    const wrap = document.createElement("label");
    wrap.className = "arena-field";
    const input = document.createElement("input");
    Object.assign(input, { type: "number", min, max, step, value: round1(value) });
    input.addEventListener("change", () => {
      const v = Number(input.value);
      if (!Number.isFinite(v)) return;
      onInput(Math.min(max, Math.max(min, v)));
      edited();
    });
    wrap.append(label, input, unit ? ` ${unit}` : "");
    return wrap;
  }

  function button(text, onClick, cls = "secondary") {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.textContent = text;
    b.addEventListener("click", onClick);
    return b;
  }

  function hint(text) {
    const span = document.createElement("span");
    span.className = "muted";
    span.textContent = text;
    return span;
  }

  function renderProps() {
    props.innerHTML = "";
    const title = document.createElement("strong");
    const it = item(sel);
    if (taskMode) {
      title.textContent = "Plansza zadania";
      props.append(title, hint(`– tylko do podglądu (czujnik Quad RGB ${arena.quadMount === "front" ? "z przodu" : "pod spodem"}). ` +
        "Własna plansza wróci po zakończeniu zadania."));
      return;
    }
    if (tool === "line") {
      title.textContent = "Nowa linia:";
      props.append(title, hint(draft
        ? `punktów: ${draft.points.length}. Klikaj dalej; dwuklik albo Enter kończy, kliknięcie w pierwszy punkt zamyka pętlę, Esc przerywa.`
        : "kliknij na planszy, gdzie zaczyna się taśma, a potem kolejne punkty zakrętów."));
    } else if (tool === "rect" || tool === "circle" || tool === "zone") {
      title.textContent = { rect: "Nowa przeszkoda:", circle: "Nowy walec:", zone: "Nowe pole na podłodze:" }[tool];
      props.append(title, hint(tool === "circle" ? "kliknij środek i przeciągnij, żeby ustawić promień."
        : "przeciągnij na planszy, żeby narysować prostokąt (samo kliknięcie – domyślny rozmiar)."));
    } else if (sel?.type === "robot") {
      const s = arena.start;
      title.textContent = "Robot – start:";
      const mount = document.createElement("label");
      mount.className = "arena-field";
      const ms = document.createElement("select");
      ms.add(new Option("pod spodem (linia, kolory podłogi)", "bottom"));
      ms.add(new Option("z przodu (kolor przeszkody)", "front"));
      ms.value = arena.quadMount;
      ms.addEventListener("change", () => { arena.quadMount = ms.value; edited(); });
      mount.append("Quad RGB", ms);
      props.append(title,
        numField("x", s.x, v => { s.x = v; }, { max: arena.w }),
        numField("y", s.y, v => { s.y = v; }, { max: arena.h }),
        numField("kierunek", s.heading, v => { s.heading = ((v % 360) + 360) % 360; }, { min: -360, max: 720, step: 15, unit: "°" }),
        button("⟲ 15°", () => { s.heading = (s.heading + 15) % 360; edited(); }),
        button("⟳ 15°", () => { s.heading = (s.heading + 345) % 360; edited(); }),
        mount,
        hint("0° = w prawo →, 90° = w górę ↑"));
    } else if (it && sel.type === "line") {
      colorSelect.value = it.color;
      title.textContent = "Linia:";
      props.append(title,
        numField("grubość", it.width, v => { it.width = v; }, { min: 0.5, max: 20, step: 0.5 }),
        hint(`punktów: ${it.points.length}`),
        button("Usuń", removeSelected, "danger"));
    } else if (it) {
      colorSelect.value = it.color;
      title.textContent = sel.type === "zone" ? "Pole na podłodze:" : it.kind === "circle" ? "Walec:" : "Prostokąt:";
      props.append(title,
        numField("x", it.x, v => { it.x = v; }, { max: arena.w }),
        numField("y", it.y, v => { it.y = v; }, { max: arena.h }));
      if (it.kind === "circle") props.append(numField("promień", it.r, v => { it.r = v; }, { min: 1, max: 100 }));
      else props.append(numField("szer.", it.w, v => { it.w = v; }, { min: 1, max: arena.w }),
        numField("wys.", it.h, v => { it.h = v; }, { min: 1, max: arena.h }));
      props.append(button("Usuń", removeSelected, "danger"));
    } else {
      title.textContent = "Plansza:";
      props.append(title,
        numField("szerokość", arena.w, v => { arena.w = v; clampAll(); }, { min: 40, max: 600 }),
        numField("wysokość", arena.h, v => { arena.h = v; clampAll(); }, { min: 40, max: 600 }),
        hint(`Czujnik Quad RGB: ${arena.quadMount === "front" ? "z przodu" : "pod spodem"} (zmiana po kliknięciu robota). ` +
          "Kliknij element, żeby go przesunąć lub zmienić; Delete usuwa."));
    }
    for (const el of props.querySelectorAll("input, button, select")) el.disabled = locked;
  }

  function clampAll() {
    for (const o of [arena.start, ...arena.obstacles, ...arena.zones]) { o.x = clampX(o.x); o.y = clampY(o.y); }
    resize();
  }

  window.addEventListener("resize", resize);
  new ResizeObserver(resize).observe(canvas.parentElement);
  renderProps();
  resize();

  return {
    get: () => clone(arena),
    set(a) {
      const n = normalize(clone(a));
      if (!n) throw new Error("To nie jest plik planszy.");
      arena = n;
      sel = null;
      draft = null;
      edited();
      resize();
    },
    setLocked(v) {
      locked = v;
      drag = null;
      draft = null;
      if (v) { sel = null; setTool("select"); }
      for (const b of tools.querySelectorAll("button, select")) b.disabled = v || taskMode;
      renderProps();
      draw();
    },
    setTrail(v) { showTrail = v; draw(); },
    /** Tryb zadania: pokazuje planszę wariantu (bez edycji); exitTask() przywraca własną planszę. */
    showTaskArena(a) {
      const n = normalize(clone(a));
      if (!n) return;
      if (!taskMode) { ownArena = arena; taskMode = true; }
      arena = n;
      sel = null; draft = null; run = null;
      setTool("select");
      for (const b of tools.querySelectorAll("button, select")) b.disabled = true;
      renderProps();
      resize();
    },
    exitTask() {
      if (!taskMode) return;
      arena = ownArena;
      taskMode = false;
      run = null;
      for (const b of tools.querySelectorAll("button, select")) b.disabled = locked;
      renderProps();
      resize();
    },
    /** Odtworzenie przejazdu ze sprawdzania: ślad, zderzenia i miejsce, w którym robot skończył. */
    replay(r) {
      run = { pose: r.pose, trail: r.trail, bumps: r.bumps, bumping: null, us: null, leds: r.leds, probes: null };
      draw();
    },
    startRun() {
      run = { pose: { ...arena.start }, trail: [[arena.start.x, arena.start.y]], bumps: [], bumping: null, us: null, leds: null, probes: null };
      draw();
    },
    update(st) {
      if (!run) return;
      const last = run.trail.at(-1);
      if (Math.hypot(st.pose.x - last[0], st.pose.y - last[1]) > 0.5) run.trail.push([st.pose.x, st.pose.y]);
      Object.assign(run, { pose: st.pose, bumps: st.bumps, bumping: st.bumping, us: st.us, leds: st.leds, probes: st.probes });
      draw();
    },
  };
}

// mBot2 – plansza (etap 3 symulatora, docs/mbot2-symulator.md): widok z góry i edytor przeszkód.
// Jednostki: centymetry, początek w lewym dolnym rogu, y w górę; kierunek 0° = w prawo, 90° = w górę
// (tak samo liczy mbot-run.py). Plansza zapisuje się w przeglądarce i można ją pobrać / wczytać jako .json.

const STORAGE_KEY = "mbot.arena";
const COLORS = [
  ["white", "biały", "#f4f5f7", "#8a8f99"], ["black", "czarny", "#25272b", "#000"],
  ["red", "czerwony", "#e53935", "#9b1d1b"], ["yellow", "żółty", "#fdd835", "#a68b00"],
  ["green", "zielony", "#43a047", "#24692a"], ["cyan", "błękitny", "#26c6da", "#13808e"],
  ["blue", "niebieski", "#1e63d6", "#123f8a"], ["purple", "fioletowy", "#8e44ad", "#5b2a70"],
];
const FILL = Object.fromEntries(COLORS.map(([v, , f, s]) => [v, [f, s]]));
// Obrys robota względem osi kół – te same liczby co w mbot-run.py (bodyFrontCm, bodyBackCm, bodyWidthCm).
const ROBOT = { front: 9, back: 6, width: 13, wheel: 6.4 };

export const PRESETS = [
  { title: "Pusta plansza", arena: { w: 200, h: 150, start: { x: 30, y: 75, heading: 0 }, obstacles: [] } },
  {
    title: "Ściana na wprost",
    arena: { w: 200, h: 150, start: { x: 30, y: 75, heading: 0 }, obstacles: [
      { kind: "rect", x: 150, y: 75, w: 4, h: 100, color: "white" }] },
  },
  {
    title: "Kolorowe przeszkody",
    arena: { w: 200, h: 150, start: { x: 25, y: 75, heading: 0 }, obstacles: [
      { kind: "rect", x: 100, y: 75, w: 10, h: 10, color: "red" },
      { kind: "circle", x: 150, y: 120, r: 6, color: "blue" },
      { kind: "rect", x: 160, y: 35, w: 20, h: 8, color: "green" },
      { kind: "circle", x: 60, y: 125, r: 5, color: "yellow" }] },
  },
  {
    title: "Korytarz z zakrętem",
    arena: { w: 200, h: 150, start: { x: 20, y: 25, heading: 0 }, obstacles: [
      { kind: "rect", x: 75, y: 50, w: 130, h: 4, color: "white" },
      { kind: "rect", x: 160, y: 85, w: 4, h: 130, color: "white" },
      { kind: "rect", x: 105, y: 110, w: 4, h: 80, color: "white" }] },
  },
];

const clone = o => JSON.parse(JSON.stringify(o));
const round1 = v => Math.round(v * 10) / 10;

/** Plansza na <canvas>: rysowanie, edycja myszą, panel właściwości zaznaczonego elementu. */
export function createArena({ canvas, props, tools, colorSelect, onChange }) {
  let arena = load();
  let tool = "select";
  let selected = null;          // "robot" | indeks przeszkody | null
  let drag = null;
  let locked = false;
  let run = null;               // { pose, trail[], bumps[], bumping, us }
  let showTrail = true;
  let scale = 4;

  for (const [v, label] of COLORS) colorSelect.add(new Option(label, v));
  colorSelect.value = "red";

  function load() {
    try {
      const a = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (valid(a)) return a;
    } catch { /* brak lub uszkodzony zapis */ }
    return clone(PRESETS[2].arena);
  }

  function valid(a) {
    return a && a.w >= 20 && a.h >= 20 && a.start && Array.isArray(a.obstacles);
  }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(arena)); } catch { /* tryb prywatny */ }
    onChange?.();
  }

  function edited() {
    run = null;                // po zmianie planszy pokazujemy robota na starcie
    save();
    renderProps();
    draw();
  }

  // ---------- rozmiar i przeliczanie współrzędnych ----------

  function resize() {
    const wrap = canvas.parentElement;
    const maxW = wrap.clientWidth;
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
    // siatka co 10 cm, grubsza co 50 cm
    for (let cm = 10; cm < Math.max(arena.w, arena.h); cm += 10) {
      ctx.strokeStyle = cm % 50 === 0 ? "#d5d8de" : "#eceef1";
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (cm < arena.w) { ctx.moveTo(cm * scale + .5, 0); ctx.lineTo(cm * scale + .5, H); }
      if (cm < arena.h) { const y = (arena.h - cm) * scale + .5; ctx.moveTo(0, y); ctx.lineTo(W, y); }
      ctx.stroke();
    }
    // skala
    ctx.fillStyle = "#6b7280";
    ctx.font = "12px system-ui, sans-serif";
    ctx.fillRect(8, H - 12, 10 * scale, 3);
    ctx.fillText("10 cm", 8, H - 26 + 10);

    arena.obstacles.forEach((ob, i) => drawObstacle(ctx, ob, i === selected));
    if (drag?.preview) drawObstacle(ctx, drag.preview, true);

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
      drawRobot(ctx, run.pose, { bump: !!run.bumping, leds: run.leds });
      for (const b of run.bumps) drawBump(ctx, b);
    } else {
      drawRobot(ctx, arena.start, { selected: selected === "robot" });
    }
    ctx.strokeStyle = "#8a8f99";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, W - 2, H - 2);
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
    if (isSelected) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = "#2f6fdf";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawRobot(ctx, pose, { ghost = false, selected: sel = false, bump = false, leds = null } = {}) {
    const [px, py] = toPx(pose.x, pose.y);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-pose.heading * Math.PI / 180);
    ctx.scale(scale, scale);                 // od tego miejsca rysujemy w cm, oś x = przód robota
    ctx.globalAlpha = ghost ? 0.25 : 1;
    const hw = ROBOT.width / 2;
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
    if (leds) {
      leds.forEach(([r, g, b], i) => {
        if (!(r || g || b)) return;
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.beginPath();
        ctx.arc(-4.9, -2.8 + i * 1.4, 0.55, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    // czujnik ultradźwiękowy (dwa „oczy”) i strzałka kierunku
    ctx.fillStyle = "#e8eaee";
    for (const y of [-2.6, 2.6]) { ctx.beginPath(); ctx.arc(ROBOT.front - 1.2, y, 1.6, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.moveTo(5.3, 0); ctx.lineTo(2.6, -1.6); ctx.lineTo(2.6, 1.6); ctx.closePath();
    ctx.fill();
    if (sel) {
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

  function obstacleAt(x, y) {
    for (let i = arena.obstacles.length - 1; i >= 0; i--) {
      const o = arena.obstacles[i];
      if (o.kind === "circle" ? (x - o.x) ** 2 + (y - o.y) ** 2 <= o.r ** 2
        : Math.abs(x - o.x) <= o.w / 2 && Math.abs(y - o.y) <= o.h / 2) return i;
    }
    return -1;
  }

  const clampX = v => Math.min(arena.w, Math.max(0, v));
  const clampY = v => Math.min(arena.h, Math.max(0, v));
  const snap = v => Math.round(v);

  canvas.addEventListener("pointerdown", e => {
    if (locked) return;
    canvas.focus();
    const [x, y] = toCm(e);
    canvas.setPointerCapture(e.pointerId);
    if (tool === "rect" || tool === "circle") {
      drag = { mode: tool, x0: snap(x), y0: snap(y) };
      return;
    }
    if (robotHit(x, y)) {
      selected = "robot";
      drag = { mode: "move", dx: arena.start.x - x, dy: arena.start.y - y };
    } else {
      const i = obstacleAt(x, y);
      selected = i >= 0 ? i : null;
      if (i >= 0) drag = { mode: "move", dx: arena.obstacles[i].x - x, dy: arena.obstacles[i].y - y };
    }
    renderProps();
    draw();
  });

  canvas.addEventListener("pointermove", e => {
    const [x, y] = toCm(e);
    if (!drag) {
      canvas.style.cursor = locked ? "default" : tool !== "select" ? "crosshair"
        : robotHit(x, y) || obstacleAt(x, y) >= 0 ? "move" : "default";
      return;
    }
    if (drag.mode === "move") {
      const item = selected === "robot" ? arena.start : arena.obstacles[selected];
      if (!item) return;
      item.x = clampX(snap(x + drag.dx));
      item.y = clampY(snap(y + drag.dy));
      drag.moved = true;
      run = null;
      renderProps();
    } else {
      drag.preview = shapeFromDrag(drag, snap(x), snap(y));
    }
    draw();
  });

  const finishDrag = e => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.mode === "move") {
      if (d.moved) edited();
      return;
    }
    const [x, y] = toCm(e);
    const shape = shapeFromDrag(d, snap(x), snap(y), true);
    arena.obstacles.push(shape);
    selected = arena.obstacles.length - 1;
    setTool("select");
    edited();
  };
  canvas.addEventListener("pointerup", finishDrag);
  canvas.addEventListener("pointercancel", () => { drag = null; draw(); });

  function shapeFromDrag(d, x, y, final = false) {
    const color = colorSelect.value;
    if (d.mode === "circle") {
      let r = Math.round(Math.hypot(x - d.x0, y - d.y0));
      if (final && r < 2) r = 5;
      return { kind: "circle", x: d.x0, y: d.y0, r: Math.max(r, 1), color };
    }
    let w = Math.abs(x - d.x0), h = Math.abs(y - d.y0);
    if (final && w < 2 && h < 2) return { kind: "rect", x: d.x0, y: d.y0, w: 10, h: 10, color };
    w = Math.max(w, 1); h = Math.max(h, 1);
    return { kind: "rect", x: Math.min(x, d.x0) + w / 2, y: Math.min(y, d.y0) + h / 2, w, h, color };
  }

  canvas.addEventListener("keydown", e => {
    if (locked || selected === null) return;
    if ((e.key === "Delete" || e.key === "Backspace") && selected !== "robot") {
      e.preventDefault();
      removeSelected();
      return;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (step) {
      e.preventDefault();
      const item = selected === "robot" ? arena.start : arena.obstacles[selected];
      item.x = clampX(item.x + step[0]);
      item.y = clampY(item.y + step[1]);
      edited();
    }
  });

  function removeSelected() {
    if (typeof selected !== "number") return;
    arena.obstacles.splice(selected, 1);
    selected = null;
    edited();
  }

  // ---------- narzędzia i panel właściwości ----------

  function setTool(name) {
    tool = name;
    for (const b of tools.querySelectorAll("[data-tool]")) b.setAttribute("aria-pressed", String(b.dataset.tool === name));
  }
  for (const b of tools.querySelectorAll("[data-tool]")) b.addEventListener("click", () => setTool(b.dataset.tool));

  colorSelect.addEventListener("change", () => {
    if (typeof selected === "number") {
      arena.obstacles[selected].color = colorSelect.value;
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

  function renderProps() {
    props.innerHTML = "";
    const title = document.createElement("strong");
    if (selected === "robot") {
      const s = arena.start;
      title.textContent = "Robot – start:";
      props.append(title,
        numField("x", s.x, v => { s.x = v; }, { max: arena.w }),
        numField("y", s.y, v => { s.y = v; }, { max: arena.h }),
        numField("kierunek", s.heading, v => { s.heading = ((v % 360) + 360) % 360; }, { min: -360, max: 720, step: 15, unit: "°" }),
        button("⟲ 15°", () => { s.heading = (s.heading + 15) % 360; edited(); }),
        button("⟳ 15°", () => { s.heading = (s.heading + 345) % 360; edited(); }));
      const hint = document.createElement("span");
      hint.className = "muted";
      hint.textContent = "0° = w prawo →, 90° = w górę ↑";
      props.append(hint);
    } else if (typeof selected === "number" && arena.obstacles[selected]) {
      const o = arena.obstacles[selected];
      colorSelect.value = o.color;
      title.textContent = o.kind === "circle" ? "Walec:" : "Prostokąt:";
      props.append(title,
        numField("x", o.x, v => { o.x = v; }, { max: arena.w }),
        numField("y", o.y, v => { o.y = v; }, { max: arena.h }));
      if (o.kind === "circle") props.append(numField("promień", o.r, v => { o.r = v; }, { min: 1, max: 100 }));
      else props.append(numField("szer.", o.w, v => { o.w = v; }, { min: 1, max: arena.w }),
        numField("wys.", o.h, v => { o.h = v; }, { min: 1, max: arena.h }));
      props.append(button("Usuń", removeSelected, "danger"));
    } else {
      title.textContent = "Plansza:";
      props.append(title,
        numField("szerokość", arena.w, v => { arena.w = v; clampAll(); }, { min: 40, max: 600 }),
        numField("wysokość", arena.h, v => { arena.h = v; clampAll(); }, { min: 40, max: 600 }));
      const hint = document.createElement("span");
      hint.className = "muted";
      hint.textContent = "Kliknij robota albo przeszkodę, żeby je przesunąć lub zmienić. Delete usuwa przeszkodę.";
      props.append(hint);
    }
    for (const el of props.querySelectorAll("input, button")) el.disabled = locked;
  }

  function clampAll() {
    for (const o of [arena.start, ...arena.obstacles]) { o.x = clampX(o.x); o.y = clampY(o.y); }
    resize();
  }

  window.addEventListener("resize", resize);
  new ResizeObserver(resize).observe(canvas.parentElement);
  renderProps();
  resize();

  return {
    get: () => clone(arena),
    set(a) {
      if (!valid(a)) throw new Error("To nie jest plik planszy.");
      arena = clone(a);
      selected = null;
      edited();
      resize();
    },
    setLocked(v) {
      locked = v;
      drag = null;
      if (v) selected = null;
      for (const b of tools.querySelectorAll("button, select")) b.disabled = v;
      renderProps();
      draw();
    },
    setTrail(v) { showTrail = v; draw(); },
    startRun() {
      run = { pose: { ...arena.start }, trail: [[arena.start.x, arena.start.y]], bumps: [], bumping: null, us: null, leds: null };
      draw();
    },
    update(st) {
      if (!run) return;
      const last = run.trail.at(-1);
      if (Math.hypot(st.pose.x - last[0], st.pose.y - last[1]) > 0.5) run.trail.push([st.pose.x, st.pose.y]);
      Object.assign(run, { pose: st.pose, bumps: st.bumps, bumping: st.bumping, us: st.us, leds: st.leds });
      draw();
    },
  };
}

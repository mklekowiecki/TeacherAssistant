// mBot2 – plansza (etapy 3–4 symulatora, docs/mbot2-symulator.md): widok z góry i edytor.
// Elementy: przeszkody (prostokąt, walec), linie z taśmy, kolorowe pola na podłodze, start robota
// i montaż czujnika Quad RGB (pod spodem / z przodu).
// Jednostki: centymetry, początek w lewym dolnym rogu, y w górę; kierunek 0° = w prawo, 90° = w górę
// (tak samo liczy mbot-run.py). Plansza zapisuje się w przeglądarce i można ją zapisać / wczytać jako .json.

import { ROBOT, conflict } from "./mbot-layout.js";
import { withScore } from "./mbot-show.js";

const STORAGE_KEY = "mbot.arena";
const COLORS = [
  ["white", "biały", "#f4f5f7", "#8a8f99"], ["black", "czarny", "#25272b", "#000"],
  ["red", "czerwony", "#e53935", "#9b1d1b"], ["yellow", "żółty", "#fdd835", "#a68b00"],
  ["green", "zielony", "#43a047", "#24692a"], ["cyan", "błękitny", "#26c6da", "#13808e"],
  ["blue", "niebieski", "#1e63d6", "#123f8a"], ["purple", "fioletowy", "#8e44ad", "#5b2a70"],
];
const FILL = Object.fromEntries(COLORS.map(([v, , f, s]) => [v, [f, s]]));
// Czujnik – te same liczby co w mbot-run.py (quad…).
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

function normalize(a, starts = "start") {
  if (!a || !(a.w >= 20) || !(a.h >= 20) || !a[starts] || !Array.isArray(a.obstacles)) return null;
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

const VIEW_KEY = "mbot.view";             // ostatnio wybrany widok: "2d" albo "3d"
const EFFECTS_KEY = "mbot.effects";       // "0" – 3D bez cieni i połysku, dla słabszych komputerów
const HINT_3D = "przeciągnij, żeby obrócić (prawym przyciskiem – przesunąć); Ctrl i kółko przybliża";
const memory = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* tryb prywatny */ } },
};

const CLOSE_CM = { w: 200, h: 150 };      // tyle planszy widać z bliska – jak cała plansza w wersji dla jednej osoby
const CLOSEST_CM = 40;                    // największe powiększenie: tyle widać w pionie

/**
 * Plansza na <canvas>: rysowanie, edycja myszą, panel właściwości zaznaczonego elementu.
 * shared – edytor wspólnej planszy w panelu nauczyciela: wiele miejsc startowych (arena.starts), roboty uczniów na żywo,
 * nic nie zapisuje się w przeglądarce. Zmiany idą do onChange(układ), a niemożliwe są cofane z powodem w onReject.
 * viewBar – pasek przycisków widoku: data-dim (2d, 3d), data-view (me, all, in, out), [data-hint] i pole [data-effects].
 * pan – widok z góry daje się przesuwać i powiększać (duża wspólna plansza); w 3D można zawsze.
 * screen – płótno z ekranem CyberPi, które w 3D widać na robocie; po każdej zmianie trzeba zawołać screenDrawn().
 */
export function createArena({ canvas, props, tools, colorSelect, onChange, onReject, viewBar, shared = false, pan: canPan = true, screen = null }) {
  let arena = load();
  let tool = "select";
  let sel = null;               // { type: "robot" | "start" | "obstacle" | "line" | "zone", i }
  let drag = null;
  let draft = null;             // rysowana linia: { points: [początek], cursor }
  let locked = false;
  let taskMode = false;         // pokazujemy planszę zadania (tylko podgląd), własna czeka w ownArena
  let ownArena = null;
  let run = null;               // { pose, trail[], bumps[], bumping, us, leds, probes }
  let showTrail = true;
  let scale = 4;                // piksele na cm – tyle, ile widać teraz (patrz „widok”)
  let others = [];              // roboty innych uczniów (wspólna plansza): { id, x, y, heading, to } – jadą płynnie do „to”
  let othersRaf = 0;
  const tagSpots = new Map();   // które miejsce miał ostatnio podpis robota (drawTags)
  let myId = null;
  let myName = null;            // podpis naszego robota (imię z listy klasy), null – sam numer
  let myPoints = null;          // wynik naszego robota w pokazie
  const view = { mode: "all", x: 0, y: 0, s: null };     // mode: all, me (nasz robot), free; s = null – zwykłe zbliżenie
  const cam = { x: 0, y: 0 };   // środek tego, co widać teraz (cm)
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  let fit = 4;                  // skala, przy której mieści się cała plansza
  let viewW = 0, viewH = 0;     // rozmiar płótna (px)
  let offX = 0, offY = 0;       // lewy górny róg widoku w pikselach całej planszy
  let snapView = true;          // następne rysowanie bez płynnego dojazdu
  let viewRaf = 0;
  let accepted = null;          // shared: ostatni poprawny układ – do niego wracamy po niemożliwej zmianie
  let dim = "2d";
  let box = null;               // miejsce na widok 3D – powstaje przy pierwszym włączeniu, od razu z ekranem wczytywania
  let scene = null;             // widok 3D (mbot-3d.js) w tym miejscu; null – jeszcze się wczytuje

  for (const [v, label] of COLORS) colorSelect.add(new Option(label, v));
  colorSelect.value = "red";

  function load() {
    if (shared) return { w: 400, h: 300, quadMount: "bottom", obstacles: [], lines: [], zones: [], starts: [] };
    try {
      const a = normalize(JSON.parse(localStorage.getItem(STORAGE_KEY)));
      if (a) return a;
    } catch { /* brak lub uszkodzony zapis */ }
    return clone(PRESETS[2].arena);
  }

  function save() {
    if (taskMode) return;
    if (shared) {
      accepted = clone(arena);
      onChange?.(clone(arena));
      return;
    }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(arena)); } catch { /* tryb prywatny */ }
    onChange?.();
  }

  function edited() {
    const problem = shared && moved() ? conflict(arena, sel, others.map(o => ({ id: o.id, name: o.name, ...o.to }))) : null;
    if (problem) {
      arena = clone(accepted);
      if (sel && !item(sel)) sel = null;
      onReject?.(problem);
      renderProps();
      resize();
      return;
    }
    run = null;                // po zmianie planszy pokazujemy robota na starcie
    save();
    renderProps();
    draw();
  }

  /** Czy zmieniło się miejsce albo rozmiar (elementu albo planszy) – sam kolor i usunięcie są zawsze możliwe. */
  function moved() {
    if (!sel) return arena.w !== accepted.w || arena.h !== accepted.h;
    const now = item(sel), before = { obstacle: accepted.obstacles, start: accepted.starts }[sel.type]?.[sel.i];
    return ["x", "y", "w", "h", "r", "heading"].some(k => now[k] !== before?.[k]);
  }

  const item = s => !s ? null : s.type === "robot" ? arena.start : s.type === "start" ? arena.starts[s.i]
    : s.type === "obstacle" ? arena.obstacles[s.i] : s.type === "line" ? arena.lines[s.i] : arena.zones[s.i];

  // ---------- rozmiar i przeliczanie współrzędnych ----------

  function resize() {
    const maxW = canvas.parentElement.clientWidth;
    if (!maxW) return;                    // plansza jest ukryta – policzymy, gdy się pokaże (ResizeObserver)
    const maxH = Math.max(240, window.innerHeight * 0.62);
    const scale = Math.min(maxW / arena.w, maxH / arena.h);
    const cssW = Math.floor(arena.w * scale), cssH = Math.floor(arena.h * scale);
    const dpr = window.devicePixelRatio || 1;
    if (view.s) view.s *= cssH / (viewH || cssH);       // po zmianie okna widać ten sam kawałek planszy
    [viewW, viewH] = [cssW, cssH];
    fit = Math.min(cssW / arena.w, cssH / arena.h);
    snapView = true;
    canvas.style.width = cssW + "px";
    canvas.style.height = cssH + "px";
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    draw();
  }

  const toPx = (x, y) => [x * scale, (arena.h - y) * scale];

  function toCm(e) {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left + offX) / scale, arena.h - (e.clientY - r.top + offY) / scale];
  }

  // ---------- widok: cała plansza, nasz robot z bliska (jedzie za nim) albo miejsce wybrane przez przeciąganie ----------
  // Tylko przy pan (wspólna plansza). Płótno ma zawsze ten sam rozmiar, zmienia się skala i to, co na nim widać.

  const zoomed = () => scale > fit * 1.001;
  const inside = (v, span, size) => span >= size ? size / 2 : Math.min(size - span / 2, Math.max(span / 2, v));

  /** Dokąd ma patrzeć kamera: środek (cm) i skala; nigdy poza planszę. */
  function target() {
    if (!canPan || view.mode === "all") return { x: arena.w / 2, y: arena.h / 2, s: fit };
    const close = Math.min(viewW / CLOSE_CM.w, viewH / CLOSE_CM.h);
    const s = Math.max(fit, Math.min(viewH / CLOSEST_CM, view.s ?? close));
    const at = view.mode === "me" ? run?.pose ?? arena.start : view;
    return { s, x: inside(at.x, viewW / s, arena.w), y: inside(at.y, viewH / s, arena.h) };
  }

  /** Kamera dojeżdża do celu płynnie – także gdy robot wraca na start na drugim końcu planszy. */
  function moveCamera(dpr) {
    const t = target();
    const there = Math.abs(t.s / scale - 1) < 0.003 && Math.hypot(t.x - cam.x, t.y - cam.y) * scale < 0.5;
    const k = there || snapView || calm.matches ? 1 : 0.18;
    snapView = false;
    scale = k === 1 ? t.s : scale * (t.s / scale) ** k;
    cam.x = inside(cam.x + (t.x - cam.x) * k, viewW / scale, arena.w);
    cam.y = inside(cam.y + (t.y - cam.y) * k, viewH / scale, arena.h);
    offX = Math.round(Math.max(0, cam.x * scale - viewW / 2) * dpr) / dpr;
    offY = Math.round(Math.max(0, (arena.h - cam.y) * scale - viewH / 2) * dpr) / dpr;
    if (k < 1) viewRaf ||= requestAnimationFrame(() => { viewRaf = 0; draw(); });
  }

  function setView(mode) {
    Object.assign(view, { mode, s: null });
    scene?.setMode(mode);
    showView();
  }

  // ---------- widok 3D: ten sam stan planszy, inny rysunek; zmienia się ją tylko w widoku z góry ----------

  const hint2d = viewBar.querySelector("[data-hint]").textContent;

  function showDim() {
    const on = dim === "3d";
    canvas.hidden = on;
    if (box) box.hidden = !on;
    for (const b of viewBar.querySelectorAll("[data-dim]")) b.setAttribute("aria-pressed", String(b.dataset.dim === dim));
    for (const el of viewBar.querySelectorAll("[data-view], [data-hint]")) el.hidden = !on && !canPan;
    viewBar.querySelector("[data-hint]").textContent = on ? HINT_3D : hint2d;
    viewBar.querySelector("[data-effects]").parentElement.hidden = !on;
  }

  function setDim(next) {
    dim = next;
    if (next === "3d") {
      sel = null; draft = null; drag = null;
      if (tool !== "select") setTool("select");
      if (!box) load3d();
    }
    if (view.mode === "free") setView("all");       // miejsce wybrane przeciąganiem należy do tamtego widoku
    showDim();
    renderProps();
    resize();
    showView();
  }

  /** Pierwsze włączenie 3D: ekran wczytywania widać od razu, a three.js, scena i programy karty graficznej dochodzą pod nim. */
  async function load3d() {
    const splash = Object.assign(document.createElement("div"), { className: "arena-loading" });
    splash.setAttribute("role", "status");
    const spinner = Object.assign(document.createElement("span"), { className: "arena-spinner" });
    splash.append(spinner, Object.assign(document.createElement("span"), { textContent: "Wczytuję widok 3D…" }));
    box = Object.assign(document.createElement("div"), { className: "arena-3d" });
    box.append(splash);
    canvas.parentElement.append(box);
    try {
      const { createArena3d } = await import("./mbot-3d.js");
      // Tworzenie sceny na chwilę zajmuje stronę, więc najpierw musi się narysować ekran wczytywania.
      await new Promise(done => requestAnimationFrame(() => setTimeout(done)));
      scene = createArena3d({ el: box, colors: FILL, screen, effects: effects.checked,
        overlay: drawOverlay, onFree: () => { view.mode = "free"; showView(); },
        onReady() { splash.classList.add("done"); setTimeout(() => splash.remove(), 300); } });
      scene.setMode(view.mode);
      draw();
    } catch (e) {
      console.error(e);
      box.remove();
      box = null;
      if (dim !== "3d") return;             // w czasie wczytywania ktoś wrócił do 2D
      window.ui.toast("Ta przeglądarka nie pokazuje widoku 3D – zostaje widok z góry", "error");
      setDim("2d");
    }
  }

  const show3d = () => scene.show({ arena, run, me: shared ? null : run?.pose ?? arena.start, others,
    starts: shared ? arena.starts : run ? [arena.start] : [], trail: showTrail && run ? run.trail : null });

  /** Na wierzchu widoku 3D: miejsca zderzeń i podpisy robotów – tak samo jak w widoku z góry. */
  function drawOverlay(ctx, spot, point, box) {
    for (const b of run?.bumps ?? []) {
      const p = point(b.x, b.y, 5);
      if (p) drawBump(ctx, p.x, p.y);
    }
    if (hasTags()) drawTags(ctx, spot, box);
  }

  for (const b of viewBar.querySelectorAll("[data-dim]")) b.addEventListener("click", () => {
    if (!shared) memory.set(VIEW_KEY, b.dataset.dim);         // edytor nauczyciela zawsze otwiera się w widoku z góry
    setDim(b.dataset.dim);
  });
  const effects = viewBar.querySelector("[data-effects]");
  effects.checked = memory.get(EFFECTS_KEY) !== "0";
  effects.addEventListener("change", () => { memory.set(EFFECTS_KEY, effects.checked ? "1" : "0"); scene?.setEffects(effects.checked); });

  function showView() {
    if (view.mode === "free") [view.x, view.y] = [target().x, target().y];      // nie zbieramy przesunięć poza planszę
    for (const b of viewBar.querySelectorAll("[data-view]"))
      if (b.hasAttribute("aria-pressed")) b.setAttribute("aria-pressed", String(b.dataset.view === view.mode));
    draw();
  }

  /** Powiększa wokół punktu płótna (piksele); w widoku za robotem – wokół robota. */
  function zoomBy(factor, px = viewW / 2, py = viewH / 2) {
    if (dim === "3d") return scene?.zoom(factor);
    const before = target();
    const s = Math.min(Math.max(fit, viewH / CLOSEST_CM), before.s * factor);
    if (s <= fit * 1.001) return setView("all");
    if (view.mode !== "me") {
      const shift = 1 / before.s - 1 / s;
      Object.assign(view, { mode: "free", x: before.x + (px - viewW / 2) * shift, y: before.y - (py - viewH / 2) * shift });
    }
    view.s = s;
    showView();
  }

  function pan(dxPx, dyPx) {
    if (!zoomed()) return;
    Object.assign(view, { mode: "free", s: scale, x: cam.x - dxPx / scale, y: cam.y + dyPx / scale });
    snapView = true;
    showView();
  }

  const actions = { in: () => zoomBy(1.3), out: () => zoomBy(1 / 1.3) };
  for (const b of viewBar.querySelectorAll("[data-view]"))
    b.addEventListener("click", actions[b.dataset.view] ?? (() => setView(b.dataset.view)));
  if (canPan) {
    // Samo kółko przewija stronę; z Ctrl (i gest szczypania na gładziku) powiększa planszę zamiast całej strony.
    canvas.addEventListener("wheel", e => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      zoomBy(Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.004), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
  }

  // ---------- rysowanie ----------

  function draw() {
    if (dim === "3d" && scene) return show3d();
    if (!viewW) return;
    const ctx = canvas.getContext("2d");
    const dpr = canvas.width / viewW || 1;
    moveCamera(dpr);
    ctx.setTransform(dpr, 0, 0, dpr, -offX * dpr, -offY * dpr);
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

    ctx.font = "12px system-ui, sans-serif";
    if (zoomed()) {                       // z bliska podziałka może wypaść na kolorowym polu
      ctx.fillStyle = "rgba(255, 255, 255, .85)";
      ctx.fillRect(offX + 4, offY + viewH - 30, Math.max(40, 10 * scale + 8), 24);
    }
    ctx.fillStyle = "#6b7280";
    ctx.fillRect(offX + 8, offY + viewH - 12, 10 * scale, 3);
    ctx.fillText("10 cm", offX + 8, offY + viewH - 16);

    if (shared) arena.starts.forEach((s, i) => drawRobot(ctx, s, { ghost: true, selected: sel?.type === "start" && sel.i === i }));
    for (const o of others) drawRobot(ctx, o, { other: true });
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
      for (const b of run.bumps) drawBump(ctx, ...toPx(b.x, b.y));
    } else if (!shared) {
      drawRobot(ctx, arena.start, { selected: sel?.type === "robot" });
    }
    if (hasTags()) drawTags(ctx, tagSpot, { x: offX, y: offY, w: viewW, h: viewH });
    ctx.strokeStyle = "#8a8f99";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, W - 2, H - 2);
  }

  const hasTags = () => shared || myId != null || others.length > 0;

  /** Środek robota na płótnie, jego promień i wysokość podpisu nad nim i pod nim. */
  function tagSpot(pose) {
    const [x, y] = toPx(pose.x, pose.y);
    return { x, y, r: ROBOT.front * scale, above: y - 12 * scale, below: y + 12 * scale + 9 };
  }

  /**
   * Podpisy robotów na wspólnej planszy. Przy całej klasie nie mieszczą się wszystkie w pełnej postaci, więc każdy szuka miejsca:
   * nad robotem, pod nim, potem to samo z krótszym tekstem. Podpis bez miejsca znika – robot pod spodem jest ważniejszy.
   * spotOf(pozycja) – miejsce podpisu jak z tagSpot albo null (poza kadrem); view – widoczny kawałek płótna.
   */
  function drawTags(ctx, spotOf, view) {
    const me = myId == null ? null : run?.pose ?? arena.start;
    const bodies = [...others, ...(me ? [me] : [])].map(spotOf).filter(Boolean).map(({ x, y, r }) => [x - r, y - r, x + r, y + r]);
    const taken = [];
    const hits = (a, list, gap) => list.some(b => a[0] < b[2] + gap && a[2] > b[0] - gap && a[1] < b[3] + gap && a[3] > b[1] - gap);
    ctx.save();
    ctx.font = "600 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    const put = (key, pose, texts, always = false) => {
      const at = spotOf(pose);
      if (!at || at.x < view.x - at.r || at.x > view.x + view.w + at.r || at.y < view.y - at.r || at.y > view.y + view.h + at.r) return;
      const spots = texts.flatMap(text => {
        const w = ctx.measureText(text).width + 10;
        const x = Math.min(Math.max(at.x, view.x + w / 2 + 2), view.x + view.w - w / 2 - 2);     // przy krawędzi podpis zostaje cały
        const above = Math.max(view.y + 18, at.above), below = Math.min(view.y + view.h - 6, at.below);
        return [above, below].map(base => ({ text, x, base, box: [x - w / 2, base - 13, x + w / 2, base + 4] }));
      });
      const last = tagSpots.get(key) ?? 0;
      // Lepsze miejsce niż ostatnio musi mieć trochę luzu – inaczej podpis jadącego robota migałby między dwoma.
      const free = (list) => spots.findIndex((s, i) => !hits(s.box, list, i < last ? 6 : 0));
      let i = always ? 0 : free([...taken, ...bodies]);
      if (i < 0) i = free(taken);
      if (i < 0) return;
      tagSpots.set(key, i);
      const { text, x, base, box } = spots[i];
      taken.push(box);
      ctx.fillStyle = "rgba(255, 255, 255, .85)";
      ctx.fillRect(box[0], box[1], box[2] - box[0], 17);
      ctx.fillStyle = "#25272b";
      ctx.fillText(text, x, base);
    };
    if (me) put("me", me, [withScore(`${myName ?? myId} – Ty`, myPoints)], true);
    for (const o of others) {
      const name = String(o.name ?? o.id);
      put(o.id, o, o.points == null ? [name] : [withScore(name, o.points), `${name} ${o.points}`, name]);
    }
    if (shared) arena.starts.forEach((s, i) => {
      if (!others.some(o => o.id === i + 1 && Math.hypot(o.x - s.x, o.y - s.y) < 12)) put(`start${i}`, s, [String(i + 1)]);
    });
    ctx.restore();
  }

  /** Pozycje cudzych robotów przychodzą 20 razy na sekundę – między nimi przesuwamy rysunek płynnie. */
  function glide() {
    othersRaf = 0;
    let moving = false;
    for (const o of others) {
      const dx = o.to.x - o.x, dy = o.to.y - o.y;
      const turn = ((o.to.heading - o.heading) % 360 + 540) % 360 - 180;
      const jump = Math.hypot(dx, dy) > 30;                      // powrót na start, nie jazda
      if (jump || (Math.hypot(dx, dy) < 0.05 && Math.abs(turn) < 0.2)) {
        Object.assign(o, o.to);
        continue;
      }
      o.x += dx * 0.35;
      o.y += dy * 0.35;
      o.heading += turn * 0.35;
      moving = true;
    }
    draw();
    if (moving) othersRaf = requestAnimationFrame(glide);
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

  function drawRobot(ctx, pose, { ghost = false, selected: isSel = false, bump = false, leds = null, probes = null, other = false } = {}) {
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
    ctx.fillStyle = other ? "#e8892b" : "#2f6fdf";
    ctx.strokeStyle = bump ? "#e53935" : other ? "#8a4b0f" : "#173b80";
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
      ctx.globalAlpha = 1;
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

  function drawBump(ctx, x, y) {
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

  function robotHit(s, x, y) {
    const a = s.heading * Math.PI / 180;
    const dx = x - s.x, dy = y - s.y;
    const f = dx * Math.cos(a) + dy * Math.sin(a), l = -dx * Math.sin(a) + dy * Math.cos(a);
    return f >= -ROBOT.back - 1 && f <= ROBOT.front + 1 && Math.abs(l) <= ROBOT.width / 2 + 1;
  }

  // Co jest pod kursorem – od góry: robot, przeszkody, linie, pola.
  function hitTest(x, y) {
    if (shared) {
      const i = arena.starts.findLastIndex(s => robotHit(s, x, y));
      if (i >= 0) return { type: "start", i };
    } else if (robotHit(arena.start, x, y)) return { type: "robot" };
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

  function startPan(e) {
    if (!canPan || !zoomed() || e.button) return;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* wskaźnik już nieaktywny */ }
    drag = { mode: "pan", x: e.clientX, y: e.clientY };
    canvas.style.cursor = "grabbing";
  }

  canvas.addEventListener("pointerdown", e => {
    if (locked || taskMode) return startPan(e);
    canvas.focus({ preventScroll: true });
    const [x, y] = toCm(e);
    if (tool === "line") {
      lineClick(snap(x), snap(y));
      return;
    }
    try { canvas.setPointerCapture(e.pointerId); } catch { /* wskaźnik już nieaktywny */ }
    if (tool === "start") {
      addStart(snap(x), snap(y));
      return;
    }
    if (tool !== "select") {
      drag = { mode: tool, x0: snap(x), y0: snap(y) };
      return;
    }
    sel = hitTest(x, y);
    if (sel) drag = { mode: "move", x, y };
    else startPan(e);                       // za puste miejsce przesuwa się widok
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
      const empty = canPan && zoomed() ? "grab" : "default";
      canvas.style.cursor = locked || taskMode ? empty : tool !== "select" ? "crosshair" : hitTest(x, y) ? "move" : empty;
      return;
    }
    if (drag.mode === "pan") {
      pan(e.clientX - drag.x, e.clientY - drag.y);
      [drag.x, drag.y] = [e.clientX, e.clientY];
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
    if (d.mode === "pan") { canvas.style.cursor = "grab"; return; }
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

  // Linia: jeden prosty odcinek – pierwsze kliknięcie to początek, drugie koniec.
  // Narzędzie zostaje włączone: trzecie kliknięcie zaczyna nową, osobną linię. Esc przerywa, a bez zaczętej linii wyłącza narzędzie.
  function lineClick(x, y) {
    if (!draft) {
      draft = { points: [[x, y]], cursor: null };
      renderProps();
      draw();
      return;
    }
    const [start] = draft.points;
    if (x === start[0] && y === start[1]) return;      // dwuklik w miejscu – czekamy na koniec odcinka
    draft = null;
    arena.lines.push({ points: [start, [x, y]], width: 2, color: colorSelect.value });
    edited();
  }

  canvas.addEventListener("keydown", e => {
    // Bez zaznaczonego elementu strzałki przesuwają widok; w trakcie jazdy to przyciski robota.
    const by = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
    if (canPan && by && !locked && !sel && !draft && zoomed()) {
      e.preventDefault();
      pan(...by);
      return;
    }
    if (locked || taskMode) return;
    if (draft) {
      if (e.key === "Escape") { e.preventDefault(); draft = null; renderProps(); draw(); }
      return;
    }
    if (tool === "line" && e.key === "Escape") {
      e.preventDefault();
      setTool("select");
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
    if (!sel || sel.type === "robot" || (sel.type === "start" && !canRemoveStart(sel.i))) return;
    ({ obstacle: arena.obstacles, line: arena.lines, zone: arena.zones, start: arena.starts })[sel.type].splice(sel.i, 1);
    sel = null;
    edited();
  }

  // Usunięcie miejsca przesuwa numery następnych, więc nie może ich zajmować żaden robot.
  const canRemoveStart = i => arena.starts.length > 1 && !others.some(o => o.id > i);

  function addStart(x, y) {
    const toCenter = Math.atan2(arena.h / 2 - y, arena.w / 2 - x) * 180 / Math.PI;
    arena.starts.push({ x, y, heading: (Math.round(toCenter / 45) * 45 + 360) % 360 });
    sel = { type: "start", i: arena.starts.length - 1 };
    edited();
  }

  // ---------- narzędzia i panel właściwości ----------

  function setTool(name) {
    if (name !== "line") draft = null;
    tool = name;
    if (name !== "select") sel = null;      // kolor z listy dotyczy wtedy nowego elementu, nie zaznaczonego
    if (name === "line" && (shared || colorSelect.value === "red")) colorSelect.value = "black";   // taśma zwykle czarna
    // Na wspólnej planszy przeszkoda to deska albo pudełko, a kolor ma pole za punkty.
    if (shared && (name === "rect" || name === "circle")) colorSelect.value = "white";
    if (shared && name === "zone") colorSelect.value = "red";
    for (const b of tools.querySelectorAll("[data-tool]")) b.setAttribute("aria-pressed", String(b.dataset.tool === name));
    renderProps();
    draw();
  }
  for (const b of tools.querySelectorAll("[data-tool]")) b.addEventListener("click", () => {
    if (dim === "3d") setDim("2d");
    setTool(b.dataset.tool);
  });

  colorSelect.addEventListener("change", () => {
    const it = sel && sel.type !== "robot" && sel.type !== "start" ? item(sel) : null;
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
    if (myId != null) {
      props.append(hint("Niebieski robot jest Twój, pomarańczowe należą do innych. Czujnik odległości widzi je jak przeszkody."));
      return;
    }
    if (taskMode) {
      title.textContent = "Plansza zadania";
      props.append(title, hint(`– tylko do podglądu (czujnik Quad RGB ${arena.quadMount === "front" ? "z przodu" : "pod spodem"}). ` +
        "Własna plansza wróci po zakończeniu zadania."));
      return;
    }
    if (dim === "3d") {
      title.textContent = "Widok 3D";
      props.append(title, hint("jest do oglądania. Żeby zmienić planszę, wybierz narzędzie albo wróć do 2D."));
      return;
    }
    if (tool === "line") {
      title.textContent = "Nowa linia:";
      props.append(title, hint(draft
        ? "kliknij, gdzie linia się kończy (Esc przerywa)."
        : "kliknij początek, a potem koniec; następne kliknięcie zaczyna nową linię (Esc kończy rysowanie)."));
    } else if (tool === "rect" || tool === "circle" || tool === "zone") {
      title.textContent = { rect: "Nowa przeszkoda:", circle: "Nowy walec:", zone: "Nowe pole na podłodze:" }[tool];
      props.append(title, hint(tool === "circle" ? "kliknij środek i przeciągnij, żeby ustawić promień."
        : "przeciągnij na planszy, żeby narysować prostokąt (samo kliknięcie – domyślny rozmiar)."));
    } else if (tool === "start") {
      title.textContent = "Nowe miejsce robota:";
      props.append(title, hint("kliknij na planszy; robot ustawi się przodem do środka."));
    } else if (sel?.type === "robot" || sel?.type === "start") {
      const s = it;
      title.textContent = shared ? `Start robota nr ${sel.i + 1}:` : "Robot – start:";
      props.append(title,
        numField("x", s.x, v => { s.x = v; }, { max: arena.w }),
        numField("y", s.y, v => { s.y = v; }, { max: arena.h }),
        numField("kierunek", s.heading, v => { s.heading = ((v % 360) + 360) % 360; }, { min: -360, max: 720, step: 15, unit: "°" }),
        button("⟲ 15°", () => { s.heading = (s.heading + 15) % 360; edited(); }),
        button("⟳ 15°", () => { s.heading = (s.heading + 345) % 360; edited(); }));
      if (shared) {
        if (canRemoveStart(sel.i)) props.append(button("Usuń miejsce", removeSelected, "danger"));
      } else props.append(quadMountField());
      props.append(hint("0° = w prawo →, 90° = w górę ↑"));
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
        numField("szerokość", arena.w, v => { arena.w = v; clampAll(); }, { min: 40, max: shared ? 1000 : 600 }),
        numField("wysokość", arena.h, v => { arena.h = v; clampAll(); }, { min: 40, max: shared ? 1000 : 600 }));
      if (shared) props.append(quadMountField(), hint("Kliknij element, żeby go przesunąć lub zmienić; Delete usuwa."));
      else props.append(hint(`Czujnik Quad RGB: ${arena.quadMount === "front" ? "z przodu" : "pod spodem"} (zmiana po kliknięciu robota). ` +
          "Kliknij element, żeby go przesunąć lub zmienić; Delete usuwa."));
    }
    for (const el of props.querySelectorAll("input, button, select")) el.disabled = locked;
  }

  function quadMountField() {
    const mount = document.createElement("label");
    mount.className = "arena-field";
    const ms = document.createElement("select");
    ms.add(new Option("pod spodem (linia, kolory podłogi)", "bottom"));
    ms.add(new Option("z przodu (kolor przeszkody)", "front"));
    ms.value = arena.quadMount;
    ms.addEventListener("change", () => { arena.quadMount = ms.value; edited(); });
    mount.append("Quad RGB", ms);
    return mount;
  }

  function clampAll() {
    if (shared) { resize(); return; }        // za mała plansza jest odrzucana w edited()
    for (const o of [arena.start, ...arena.obstacles, ...arena.zones]) { o.x = clampX(o.x); o.y = clampY(o.y); }
    resize();
  }

  window.addEventListener("resize", resize);
  new ResizeObserver(resize).observe(canvas.parentElement);
  showDim();
  renderProps();
  resize();
  if (!shared && memory.get(VIEW_KEY) === "3d") setDim("3d");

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
    /** Wspólna plansza ucznia: nauczyciel zmienił układ – trwająca jazda i ślad zostają. */
    changeArena(a) {
      const n = normalize(clone(a));
      if (!n) return;
      arena = n;
      resize();
    },
    /** Edytor wspólnej planszy: układ z serwera. */
    showLayout(layout) {
      arena = normalize(clone(layout), "starts");
      accepted = clone(arena);
      sel = null; draft = null; drag = null;
      setTool("select");
      resize();
    },
    /** Edytor wspólnej planszy: nowe miejsca startowe (gotowe rozstawienie). */
    setStarts(starts) {
      arena.starts = starts;
      sel = null;
      save();
      renderProps();
      draw();
    },
    /** Widok: "all" – cała plansza, "me" – nasz robot z bliska; "free" ustawia się sam po przesunięciu. */
    setView,
    get viewMode() { return view.mode; },
    /** Czy nauczyciel właśnie coś przeciąga albo rysuje. */
    get busy() { return !!(drag || draft); },
    /** Odtworzenie przejazdu ze sprawdzania: ślad, zderzenia i miejsce, w którym robot skończył. */
    replay(r) {
      run = { pose: r.pose, trail: r.trail, bumps: r.bumps, bumping: null, us: null, leds: r.leds, probes: null };
      draw();
    },
    /** Wspólna plansza: numer, podpis i wynik naszego robota oraz roboty innych uczniów [{ id, x, y, heading, name, points }]. */
    setOthers(id, list, name = null, points = null) {
      myName = name;
      myPoints = points;
      if (myId !== id) { myId = id; renderProps(); }      // id = null – zszedł z planszy
      others = list.map(r => {
        const to = { x: r.x, y: r.y, heading: r.heading };
        const old = others.find(o => o.id === r.id);
        return { id: r.id, name: r.name, points: r.points, ...(old ? { x: old.x, y: old.y, heading: old.heading } : to), to };
      });
      othersRaf ||= requestAnimationFrame(glide);
    },
    /** Robot wraca na start, a ślad i zderzenia z ostatniej jazdy zostają na planszy. */
    goHome() {
      if (run) Object.assign(run, { pose: { ...arena.start }, bumping: null, us: null, leds: null, probes: null });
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
      Object.assign(run, { pose: st.pose, bumps: st.bumps, bumping: st.bumping, us: st.us, leds: st.leds, probes: st.probes, wheels: st.wheels, t: st.t });
      draw();
    },
    /** Zmienił się ekran CyberPi (płótno screen). */
    screenDrawn() { scene?.screenDrawn(); },
  };
}

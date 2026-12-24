// Cztery środki trójkąta – pokaz 3D na tablicę multimedialną (three.js, bez serwera).
// Pokaz składa się ze scen, a scena z kroków. Po każdym kroku animacja czeka na dotknięcie, żeby klasa mogła zgadywać.
// Każdy krok to funkcja draw(p, t): p – postęp 0…1, t – sekundy od początku kroku (rośnie też po jego zakończeniu).
// Klatka powstaje od zera: reset() sceny, wcześniejsze kroki w stanie końcowym, potem bieżący. Dzięki temu
// cofanie i skoki między scenami nie wymagają osobnego kodu.
import * as THREE from "three";

const $ = id => document.getElementById(id);
const COLORS = { G: "#4ade80", O: "#60a5fa", I: "#facc15", H: "#fb7185", white: "#f4f7ff", muted: "#a9b6d6" };
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches; // bez kołysania kamery

// ===== Matematyka (punkty na płaszczyźnie: [x, y]) =====
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = x => { x = clamp(x); return x * x * (3 - 2 * x); };
const part = (x, a, b) => clamp((x - a) / (b - a));       // jaka część odcinka czasu a…b już minęła
const mix = (a, b, k) => a + (b - a) * k;
const mix2 = (a, b, k) => [mix(a[0], b[0], k), mix(a[1], b[1], k)];
const mixTri = (s, t, k) => s.map((p, i) => mix2(p, t[i], k));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = v => Math.hypot(v[0], v[1]);
const dist = (a, b) => len(sub(a, b));
const mid = (a, b) => mix2(a, b, .5);
const along = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k];
const unit = v => { const l = len(v) || 1; return [v[0] / l, v[1] / l]; };
const foot = (p, a, b) => { const d = sub(b, a), q = sub(p, a); return along(a, d, (q[0] * d[0] + q[1] * d[1]) / (d[0] ** 2 + d[1] ** 2)); };
const opposite = [[1, 2], [2, 0], [0, 1]];                // bok naprzeciw wierzchołka A, B, C

function centers([A, B, C]) {
  const G = [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3];
  const s = p => p[0] ** 2 + p[1] ** 2;
  const D = 2 * (A[0] * (B[1] - C[1]) + B[0] * (C[1] - A[1]) + C[0] * (A[1] - B[1]));
  const O = [(s(A) * (B[1] - C[1]) + s(B) * (C[1] - A[1]) + s(C) * (A[1] - B[1])) / D,
    (s(A) * (C[0] - B[0]) + s(B) * (A[0] - C[0]) + s(C) * (B[0] - A[0])) / D];
  const H = [3 * G[0] - 2 * O[0], 3 * G[1] - 2 * O[1]];
  const a = dist(B, C), b = dist(C, A), c = dist(A, B), sum = a + b + c;
  const I = [(a * A[0] + b * B[0] + c * C[0]) / sum, (a * A[1] + b * B[1] + c * C[1]) / sum];
  return { G, O, H, I, R: dist(O, A), r: D / 2 / sum };   // D / 2 = dwa pola trójkąta
}

const TRI = [[-4, -2.6], [4.4, -2.2], [-1.2, 3.6]];

// ===== Widok =====
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas: $("view"), antialias: true }); }
catch (e) { $("error").hidden = false; throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5)); // tablice 4K: z daleka różnicy nie widać
renderer.shadowMap.enabled = true;
const world = new THREE.Scene();
world.background = new THREE.Color("#070b1c");
world.fog = new THREE.Fog("#070b1c", 24, 60);
const camera = new THREE.PerspectiveCamera(40, 1, .1, 200);
world.add(new THREE.HemisphereLight("#cfdcff", "#1b2140", 1.5));
const sun = new THREE.DirectionalLight("#fff3dd", 2.6);
sun.position.set(6, 14, 7);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 40 });
sun.shadow.bias = -.0006;
sun.shadow.normalBias = .03;
world.add(sun);

// Podłoga i gwiazdy – wspólne dla wszystkich scen.
{
  const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 72), new THREE.MeshStandardMaterial({ color: "#141c3c", roughness: .85 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const grid = new THREE.PolarGridHelper(26, 24, 13, 96, "#2c3a72", "#222d5c");
  grid.position.y = .01;
  const N = 1400, pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const a = Math.random() * 7, e = Math.random() * 1.5, r = 75;
    pos.set([r * Math.cos(e) * Math.cos(a), r * Math.sin(e) - 4, r * Math.cos(e) * Math.sin(a)], i * 3);
  }
  const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(pos, 3)),
    new THREE.PointsMaterial({ color: "#c9d6ff", size: .22, fog: false, transparent: true, opacity: .8 }));
  world.add(floor, grid, stars);
}

// ===== Klocki do budowania scen =====
// Płaszczyzna trójkąta leży poziomo: punkt [x, y] na wysokości h to (x, h, −y).
const P = (p, h = 0) => new THREE.Vector3(p[0], h, -p[1]);
const UP = new THREE.Vector3(0, 1, 0);
const glowMap = (() => {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d"), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(.25, "rgba(255,255,255,.45)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();
const flat = (color, extra) => new THREE.MeshBasicMaterial({ color, transparent: true, fog: false, ...extra });
const solid = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: .7, flatShading: true, ...extra });
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 12);

/** Świecący pręt. set(a, b, k) rysuje go od a do k-tej części drogi do b. */
function bar(parent, color, r = .055) {
  const m = new THREE.Mesh(cylinder, flat(color));
  m.set = (a, b, k = 1, opacity = 1) => {
    const d = new THREE.Vector3().subVectors(b, a).multiplyScalar(clamp(k)), l = d.length();
    m.visible = l > 1e-3 && opacity > .01;
    if (!m.visible) return;
    m.position.copy(a).addScaledVector(d, .5);
    m.quaternion.setFromUnitVectors(UP, d.divideScalar(l));
    m.scale.set(r, l, r);
    m.material.opacity = opacity;
  };
  parent.add(m);
  return m;
}

/** Świecący punkt z poświatą. */
function dot(parent, color, r = .17) {
  const g = new THREE.Group();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), flat(color));
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowMap, color, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, fog: false }));
  g.add(ball, glow);
  g.set = (pos, k = 1, shine = 1) => {
    g.visible = k > .01;
    g.position.copy(pos);
    ball.scale.setScalar(Math.max(r * k, 1e-4));
    glow.scale.setScalar(r * 8 * k * shine);
  };
  parent.add(g);
  return g;
}

/** Płaski okrąg o stałej grubości linii. */
function ring(parent, color, width = .1) {
  const N = 128, geo = new THREE.BufferGeometry(), pos = new THREE.BufferAttribute(new Float32Array((N + 1) * 6), 3), idx = [];
  for (let i = 0; i < N; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  geo.setAttribute("position", pos); geo.setIndex(idx);
  const m = new THREE.Mesh(geo, flat(color, { side: THREE.DoubleSide, depthWrite: false }));
  m.frustumCulled = false;
  m.set = (c, r, h = 0, opacity = 1, from = 0, to = Math.PI * 2) => {
    m.visible = r > .01 && opacity > .01 && to > from;
    if (!m.visible) return;
    for (let i = 0; i <= N; i++) {
      const a = mix(from, to, i / N), x = Math.cos(a), y = Math.sin(a), r0 = Math.max(0, r - width / 2), r1 = r + width / 2;
      pos.setXYZ(i * 2, c[0] + x * r0, h, -c[1] - y * r0);
      pos.setXYZ(i * 2 + 1, c[0] + x * r1, h, -c[1] - y * r1);
    }
    pos.needsUpdate = true;
    m.material.opacity = opacity;
  };
  parent.add(m);
  return m;
}

/** Bryła między dwoma trójkątami (płyta, a przy mniejszym górnym – usypany piasek). */
function prism(parent, material) {
  const geo = new THREE.BufferGeometry(), pos = new THREE.BufferAttribute(new Float32Array(72), 3);
  geo.setAttribute("position", pos);
  const m = new THREE.Mesh(geo, material);
  m.castShadow = m.receiveShadow = true;
  m.frustumCulled = false;
  m.set = (low, h0, top, h1) => {
    m.visible = true;
    const a = low.map(p => P(p, h0)), b = top.map(p => P(p, h1));
    const v = [b[0], b[1], b[2], a[0], a[2], a[1]];
    for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; v.push(a[i], a[j], b[j], a[i], b[j], b[i]); }
    v.forEach((q, i) => pos.setXYZ(i, q.x, q.y, q.z));
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  };
  parent.add(m);
  return m;
}

function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  parent.add(m);
  return m;
}

/** Podpis w HTML przypięty do punktu w przestrzeni; dx, dy – odsunięcie w szerokościach podpisu / wysokościach wiersza. */
const tags = [];
function tag(parent, text, color, vertex = false) {
  const e = document.createElement("div");
  e.className = vertex ? "tag vertex" : "tag";
  e.style.setProperty("--c", color);
  e.textContent = text;
  $("tags").append(e);
  const t = { e, parent, k: 0, pos: new THREE.Vector3(), dx: 0, dy: 0,
    set(pos, k = 1, dx = 0, dy = -1.1) { t.pos.copy(pos); t.k = k; t.dx = dx; t.dy = dy; } };
  tags.push(t);
  return t;
}

/** Trójkąt: płyta, świecące krawędzie i podpisy A, B, C. */
function triangle(parent, material, thick = .22) {
  const body = prism(parent, material);
  const edges = [0, 1, 2].map(() => bar(parent, COLORS.white, .05));
  const names = ["A", "B", "C"].map(n => tag(parent, n, COLORS.white, true));
  return {
    body,
    set(tri, h = 0, label = 1) {
      body.set(tri, h, tri, h + thick);
      const { G } = centers(tri);
      tri.forEach((p, i) => {
        edges[i].set(P(p, h + thick), P(tri[(i + 1) % 3], h + thick));
        names[i].set(P(along(p, unit(sub(p, G)), .55), h + thick), label, 0, 0);
      });
    },
  };
}

function scene(name, color, build) {
  const group = new THREE.Group();
  group.visible = false;
  world.add(group);
  return { name, color, group, ...build(group) };
}

const glass = () => new THREE.MeshStandardMaterial({ color: "#3b55b8", roughness: .35, metalness: .1, transparent: true, opacity: .8, flatShading: true });

// ===== Sceny =====
const scenes = [
  // ---------- Wstęp ----------
  scene("Cztery środki trójkąta", COLORS.white, g => {
    const spin = new THREE.Group(); g.add(spin);
    const tri = triangle(spin, glass(), .3);
    return {
      steps: [{
        dur: 2.5, cam: [[0, 9, 8.5], [0, 1.6, 0]],
        now: "Koło ma jeden środek. A trójkąt?", end: "Gdzie jest środek tego trójkąta? Pokaż palcem.", ask: true,
        draw(p, t) {
          tri.set(TRI, 0, 0);
          spin.position.y = 1.6 + Math.sin(t * 1.2) * .15;
          spin.rotation.y = (1 - smooth(p)) * -2.5 + Math.sin(t * .5) * .12;
          spin.scale.setScalar(.3 + .7 * smooth(p));
        },
      }],
    };
  }),

  // ---------- Środek ciężkości: płyta na szpilce ----------
  scene("Punkt równowagi", COLORS.G, g => {
    const N = 3.2, c = centers(TRI), wrong = [c.G[0] + 1.35, c.G[1] + .55];
    const plate = new THREE.Group(); g.add(plate);
    const tri = triangle(plate, solid("#c98d4b", { roughness: .6 }), .22);
    const needle = mesh(g, new THREE.ConeGeometry(.2, N, 24), solid("#f2f5ff", { roughness: .3, flatShading: false }), 0, N / 2, 0);
    mesh(g, new THREE.CylinderGeometry(.9, 1.1, .25, 40), solid("#7683ad", { flatShading: false }), 0, .125, 0);
    needle.receiveShadow = true;
    const medians = TRI.map(() => bar(plate, COLORS.G, .06)), mids = TRI.map(() => dot(plate, COLORS.white, .1));
    const point = dot(plate, COLORS.G), label = tag(plate, "środek ciężkości", COLORS.G), test = dot(plate, COLORS.H, .13);
    // Ustawia płytę tak, żeby jej punkt q (spód) znalazł się w miejscu w, przy obrocie quat.
    const pose = (q, w, quat) => { plate.quaternion.copy(quat); plate.position.copy(w).sub(P(q).applyQuaternion(quat)); };
    const flatQ = new THREE.Quaternion(), q1 = new THREE.Quaternion();
    const dir = P(sub(c.G, wrong)).normalize(), axis = new THREE.Vector3().crossVectors(UP, dir);
    const lowest = (q, quat) => Math.min(...TRI.map(p => P(sub(p, q)).applyQuaternion(quat).y));
    const TILT = .85, SLIP = 1.7;
    function fall(t) {
      let angle, x = 0, y = N;
      if (t < SLIP) angle = TILT * (t / SLIP) ** 3;
      else {
        const s = t - SLIP;
        x = 6.6 * (1 - (1 - part(s, 0, .9)) ** 2);
        angle = TILT * (1 - part(s, .45, .95) ** 2) + .07 * Math.sin(part(s, .95, 1.25) * Math.PI);
        y = Math.max(0, N - x * Math.tan(TILT) - 6 * s * s);
      }
      q1.setFromAxisAngle(axis, angle);
      if (t >= SLIP) y = Math.max(y, -lowest(wrong, q1)); // krawędź opiera się o podłogę
      return dir.clone().multiplyScalar(x).setY(y);
    }
    return {
      reset() { [...medians, ...mids, point, test].forEach(o => o.visible = false); },
      steps: [
        {
          dur: 3.5, cam: [[0, 7.5, 12.5], [0, 2.2, 0]],
          now: "Kładziemy płytę na czubku szpilki…", end: "Podpieramy ją w tym miejscu. Utrzyma się czy spadnie?", ask: true,
          draw(p) {
            tri.set(TRI, 0, 1);
            test.set(P(wrong, .24), 1);
            pose(wrong, new THREE.Vector3(0, N + mix(3.2, .12, smooth(p)), 0), flatQ);
          },
        },
        {
          dur: 3.4, cam: [[-2.5, 9, 16], [-4.2, .9, .6]],
          now: "Puszczamy!", end: "Spadła. Z jednej strony szpilki było za dużo płyty.",
          draw(p, t) { const w = fall(Math.min(t, 3.4)); pose(wrong, w, q1); },
        },
        {
          dur: 9.5, cam: [[0, 11.5, 7.5], [0, 3.4, -.3]],
          now: "Łączymy każdy wierzchołek ze środkiem przeciwległego boku. To środkowe – każda dzieli trójkąt na dwie części o równych polach.",
          end: "Środkowe przecięły się w jednym punkcie. A gdyby podeprzeć płytę właśnie tutaj?", ask: true,
          draw(p, t) {
            const w = fall(3.4), k = smooth(part(t, 0, 1.8)), target = new THREE.Vector3(0, N + 1.2, 0).add(P(sub(wrong, c.G)));
            pose(wrong, w.lerp(target, k), flatQ);
            plate.position.y += Math.sin(k * Math.PI) * 1.2;
            test.set(P(wrong, .24), 1 - k);
            TRI.forEach((v, i) => {
              const m = mid(...opposite[i].map(j => TRI[j])), s = 2 + i * 2.2;
              mids[i].set(P(m, .24), smooth(part(t, s, s + .5)));
              medians[i].set(P(v, .24), P(m, .24), smooth(part(t, s + .5, s + 1.9)));
            });
            point.set(P(c.G, .24), smooth(part(t, 8.5, 9.2)), 1 + .25 * Math.sin(t * 4));
          },
        },
        {
          dur: 5.5, cam: [[0, 6.6, 12.5], [0, 2.4, 0]],
          now: "Opuszczamy… i puszczamy.", end: "Stoi! To środek ciężkości – punkt, w którym trójkąt jest w równowadze.",
          draw(p, t) {
            const down = smooth(part(t, 0, 2)), s = Math.max(0, t - 2.2), wob = .13 * Math.exp(-s * .9) * Math.sin(s * 6);
            q1.setFromAxisAngle(axis, wob).multiply(new THREE.Quaternion().setFromAxisAngle(UP, .35 * Math.max(0, s - 1.5) ** 2 / (1 + Math.max(0, s - 1.5))));
            pose(c.G, new THREE.Vector3(0, N + mix(1.2, 0, down), 0), q1);
            label.set(P(c.G, .5), smooth(part(t, 4.6, 5.4)), 0, -1.6);
          },
        },
      ],
    };
  }),

  // ---------- Środek okręgu opisanego: fale i maszt ----------
  scene("Tak samo daleko od wierzchołków", COLORS.O, g => {
    const [A, B, C] = TRI, h = .24, base = mid(A, B), rad = dist(A, B) / 2, ab = Math.atan2(B[1] - A[1], B[0] - A[0]);
    const right = [A, B, along(base, [Math.cos(1.85 + ab), Math.sin(1.85 + ab)], rad)], obtuse = [A, B, [-.7, -.2]];
    const tri = triangle(g, solid("#2f7d53"), .2);
    const houses = TRI.map((_, i) => {
      const house = new THREE.Group(); g.add(house);
      mesh(house, new THREE.BoxGeometry(.62, .5, .55), solid("#f3e3c3"), 0, .25, 0);
      mesh(house, new THREE.ConeGeometry(.56, .42, 4), solid(["#ef6f53", "#e8a33d", "#b57be0"][i]), 0, .71, 0).rotation.y = Math.PI / 4;
      return house;
    });
    const waves = TRI.map(() => [0, 1, 2, 3].map(i => ring(g, COLORS.O, i ? .05 : .13)));
    const bisectors = TRI.map(() => bar(g, "#c4dcff", .045)), radii = TRI.map(() => bar(g, COLORS.O, .06));
    const circle = ring(g, COLORS.O, .14), point = dot(g, COLORS.O);
    const mast = mesh(g, new THREE.CylinderGeometry(.05, .13, 1, 10), solid("#e8eeff", { metalness: .4 })), lamp = dot(g, "#ff5b5b", .13);
    const label = tag(g, "środek okręgu opisanego", "#d3e5ff");
    let tr = TRI, c = centers(TRI);
    function place(t3) {
      tr = t3; c = centers(t3);
      tri.set(t3, 0);
      t3.forEach((p, i) => houses[i].position.copy(P(p, .2)));
    }
    // Symetralna boku rośnie tak, jak przecinają się fale z jego końców.
    function lines(r, opacity = 1) {
      TRI.forEach((_, i) => {
        const [a, b] = opposite[i].map(j => tr[j]), m = mid(a, b), half = dist(a, b) / 2, d = unit(sub(b, a)), n = [-d[1], d[0]];
        const s = sub(c.O, m), o = s[0] * n[0] + s[1] * n[1], reach = Math.sqrt(Math.max(0, r * r - half * half));
        bisectors[i].set(P(along(m, n, Math.max(-reach, Math.min(-1.2, o - .7))), h), P(along(m, n, Math.min(reach, Math.max(1.2, o + .7))), h), 1, opacity);
      });
    }
    function done(t, k = 1) {
      tr.forEach((p, i) => radii[i].set(P(p, h + .02), P(c.O, h + .02), k));
      circle.set(c.O, c.R, h, k);
      mast.visible = k > .01; mast.scale.y = 2.4 * k + .001; mast.position.copy(P(c.O, 1.2 * k));
      lamp.set(P(c.O, 2.4 * k + .1), k, 1 + .5 * Math.sin(t * 5));
      point.set(P(c.O, h), k);
      label.set(P(c.O, h), part(k, .7, 1), 0, 1.2);
    }
    const ripple = (r, opacity) => waves.forEach((w, i) => w.forEach((ringMesh, j) =>
      ringMesh.set(tr[i], r - j * .45, h + .01 * j, opacity * [1, .5, .3, .15][j])));
    return {
      reset() {
        place(TRI); mast.visible = false;
        [...waves.flat(), ...bisectors, ...radii, circle, point, lamp].forEach(o => o.visible = false);
      },
      steps: [
        {
          dur: 2.5, cam: [[0, 9, 11.5], [0, .2, 0]],
          now: "Trzy miejscowości i jeden maszt.", end: "Gdzie postawić maszt, żeby do każdej miejscowości było tak samo daleko?", ask: true,
          draw(p, t) { houses.forEach((o, i) => o.scale.setScalar(Math.max(.001, smooth(part(t, .3 + i * .5, 1 + i * .5))))); },
        },
        {
          dur: 6, cam: [[0, 12, 8.5], [0, .2, 0]],
          now: "Z każdej miejscowości rusza fala – wszystkie w tej samej chwili i z tą samą prędkością.",
          end: "Gdzie spotkają się wszystkie trzy?", ask: true,
          draw(p) { const r = c.R * .93 * p; ripple(r, 1); lines(r); },
        },
        {
          dur: 6, cam: [[0, 9, 11], [0, .5, 0]],
          now: "Tam, gdzie spotykają się dwie fale, rysuje się symetralna boku. Trzy symetralne przecinają się w jednym punkcie…",
          end: "Tu stanie maszt! Przez wszystkie trzy wierzchołki przechodzi okrąg, dlatego to środek okręgu opisanego.",
          draw(p, t) {
            const r = c.R * mix(.93, 1, part(t, 0, 1.2)), k = smooth(part(t, 3, 5.5));
            ripple(r, 1 - part(t, 2, 3.5)); lines(r, mix(1, .45, k)); done(t, k);
          },
        },
        {
          dur: 5, cam: [[0, 11.5, 12], [0, .3, 1]],
          now: "Przesuwamy jedną miejscowość, aż trójkąt stanie się prostokątny.",
          end: "Maszt stanął dokładnie w połowie najdłuższego boku. Co będzie, gdy kąt stanie się rozwarty?", ask: true,
          draw(p, t) { place(mixTri(TRI, right, smooth(p))); lines(c.R, .45); done(t); },
        },
        {
          dur: 5, cam: [[0, 17, 15.5], [0, 0, 3.2]],
          now: "Kąt robi się rozwarty…", end: "Maszt uciekł poza trójkąt, a do każdej miejscowości ma nadal tak samo daleko!",
          draw(p, t) { place(mixTri(right, obtuse, smooth(p))); lines(c.R, .45); done(t); },
        },
      ],
    };
  }),

  // ---------- Środek okręgu wpisanego: piasek ----------
  scene("Najdalej od brzegu", COLORS.I, g => {
    const c = centers(TRI), H0 = 1.2, SLOPE = .95, PEAK = c.r * SLOPE, TOP = H0 + .22;
    const tri = triangle(g, solid("#50619c"), .22);
    mesh(g, new THREE.CylinderGeometry(.5, .8, H0, 32), solid("#38467a", { flatShading: false }), c.G[0], H0 / 2, -c.G[1]);
    const sand = prism(g, solid("#e9bd6b", { roughness: 1, transparent: true }));
    const ridges = TRI.map(() => bar(g, COLORS.I, .06)), radii = TRI.map(() => bar(g, COLORS.white, .05));
    const arcs = TRI.map(() => ring(g, COLORS.I, .07)), circle = ring(g, COLORS.I, .15), point = dot(g, COLORS.I);
    const label = tag(g, "środek okręgu wpisanego", COLORS.I);
    // Odległość od najbliższego boku i kierunek do niego.
    const sides = TRI.map((a, i) => { const d = unit(sub(TRI[(i + 1) % 3], a)); return { a, n: [-d[1], d[0]] }; });
    const edge = p => { let best = 1e9, n; for (const s of sides) { const v = sub(p, s.a), d = v[0] * s.n[0] + v[1] * s.n[1]; if (d < best) { best = d; n = s.n; } } return { d: best, n }; };
    const COUNT = 2200, grains = [], pos = new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3);
    for (let i = 0; i < COUNT; i++) {
      let u = Math.random(), v = Math.random(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const p = along(along(TRI[0], sub(TRI[1], TRI[0]), u), sub(TRI[2], TRI[0]), v);
      grains.push({ p, ...edge(p), at: Math.random() });
    }
    const rain = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", pos), new THREE.PointsMaterial({ color: "#ffd98a", size: .075 }));
    rain.frustumCulled = false;
    g.add(rain);
    const FALL = .55; // jaka część cyklu ziarna to spadanie; reszta to zsuwanie się ze stoku
    function pour(t, level, stop) {
      rain.visible = t < stop + 1.6;
      if (!rain.visible) return;
      grains.forEach((q, i) => {
        const cycle = 1.6, n = Math.floor(t / cycle - q.at), k = t / cycle - q.at - n, born = (n + q.at) * cycle;
        const ground = Math.min(q.d * SLOPE, level);
        let x = q.p[0], y = q.p[1], h = -50;
        if (born >= 0 && born < stop) {
          if (k < FALL) h = mix(8.5, TOP + ground, (k / FALL) ** 2);
          else if (q.d * SLOPE <= level + .02) { // tu stok jest już pełny – ziarno zjeżdża i spada z płyty
            const s = (k - FALL) / (1 - FALL) * (q.d + 1), over = Math.max(0, s - q.d);
            x -= q.n[0] * s; y -= q.n[1] * s;
            h = over ? Math.max(.03, TOP - 5 * over * over) : TOP + (q.d - s) * SLOPE;
          }
        }
        pos.setXYZ(i, x, h, -y);
      });
      pos.needsUpdate = true;
    }
    function heap(level, opacity = 1) {
      sand.visible = level > .005 && opacity > .01;
      if (!sand.visible) return;
      sand.set(TRI, TOP, TRI.map(p => mix2(p, c.I, level / PEAK)), TOP + level);
      sand.material.opacity = opacity;
      sand.material.depthWrite = opacity > .9;
      sand.castShadow = opacity > .5;
    }
    return {
      reset() { tri.set(TRI, H0); rain.visible = sand.visible = false; [...ridges, ...radii, ...arcs, circle, point].forEach(o => o.visible = false); },
      steps: [
        {
          dur: 8, cam: [[0, 10, 10.5], [0, 1.5, 0]],
          now: "Na trójkątną płytę równo sypie się piasek. Nadmiar zsuwa się z brzegów.",
          end: "Usypuje się góra. Nad którym miejscem płyty będzie jej szczyt?", ask: true,
          draw(p, t) { const l = PEAK * .62 * p; heap(l); pour(t, l, 7.6); },
        },
        {
          dur: 7, cam: [[2.5, 11, 9], [0, 1.4, 0]],
          now: "Sypiemy dalej…", end: "Szczyt jest tam, skąd do brzegu jest najdalej. A dokąd biegną grzbiety tej góry?", ask: true,
          draw(p, t) {
            const l = PEAK * mix(.62, 1, part(t, 0, 4.5)), k = smooth(part(t, 5, 6.6));
            heap(l); pour(t, l, 4.5);
            TRI.forEach((v, i) => ridges[i].set(P(v, TOP), P(c.I, TOP + PEAK), k));
            point.set(P(c.I, TOP + PEAK), smooth(part(t, 6.3, 6.9)));
          },
        },
        {
          dur: 5, cam: [[0, 14, 4.2], [0, 1, -.1]],
          now: "Patrzymy z góry…", end: "Każdy grzbiet dzieli kąt na dwie równe części. To dwusieczne kątów.",
          draw(p, t) {
            const k = smooth(part(t, 1.2, 3.4)), top = mix(TOP + PEAK, TOP + .03, k);
            heap(PEAK, 1 - k);
            TRI.forEach((v, i) => {
              ridges[i].set(P(v, TOP + .03), P(c.I, top));
              const [a, b] = [TRI[(i + 1) % 3], TRI[(i + 2) % 3]].map(q => Math.atan2(q[1] - v[1], q[0] - v[0]));
              arcs[i].set(v, 1.15, TOP + .02, smooth(part(t, 3.4, 4.6)), a, b < a ? b + Math.PI * 2 : b);
            });
            point.set(P(c.I, top));
          },
        },
        {
          dur: 5.5, cam: [[0, 10.5, 8.5], [0, .9, 0]],
          now: "Z tego punktu do każdego boku jest tak samo daleko. Rośnie z niego okrąg…",
          end: "Dotknął wszystkich trzech boków! To największe koło, jakie zmieści się w trójkącie, a jego środek to środek okręgu wpisanego.",
          draw(p, t) {
            TRI.forEach((a, i) => radii[i].set(P(c.I, TOP + .04), P(foot(c.I, a, TRI[(i + 1) % 3]), TOP + .04), smooth(part(t, .3, 3))));
            circle.set(c.I, c.r * smooth(part(t, .3, 3)), TOP + .05);
            point.set(P(c.I, TOP + .05), 1, 1 + .3 * Math.sin(t * 4));
            label.set(P(c.I, TOP + .1), smooth(part(t, 4, 5)), 0, -1.6);
          },
        },
      ],
    };
  }),

  // ---------- Ortocentrum: trójkąt przetacza się po bokach, a pion rysuje wysokości ----------
  scene("Tajemniczy punkt", COLORS.H, g => {
    const right = [TRI[0], TRI[1], null], obtuse = [TRI[0], TRI[1], [.7, .1]];
    { const m = mid(TRI[0], TRI[1]), r = dist(TRI[0], TRI[1]) / 2; right[2] = along(m, [Math.cos(1.75), Math.sin(1.75)], r); }
    const roll = new THREE.Group(), upright = new THREE.Group(); // upright stawia płaszczyznę trójkąta pionowo
    upright.rotation.x = Math.PI / 2; roll.add(upright); g.add(roll);
    const tri = triangle(upright, solid("#8a5bd1"), .22);
    const heights = TRI.map(() => bar(upright, COLORS.H, .06)), bobs = TRI.map(() => dot(upright, COLORS.white, .16));
    const extra = TRI.map(() => bar(upright, COLORS.H, .035)), extraSide = TRI.map(() => bar(upright, COLORS.muted, .03));
    const point = dot(upright, COLORS.H), label = tag(upright, "ortocentrum", COLORS.H);
    const F = .3, angle = i => { const [a, b] = [TRI[i], TRI[(i + 1) % 3]]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
    // Obroty, przy których na stole leży kolejno bok AB, BC, CA i znowu AB.
    const turns = [-angle(0), -angle(1), -angle(2), -angle(0) - Math.PI * 2];
    for (let i = 1; i < 3; i++) while (turns[i] > turns[i - 1]) turns[i] -= Math.PI * 2;
    let tr = TRI;
    function stand(a) {
      const { G } = centers(tr), co = Math.cos(a), si = Math.sin(a);
      roll.rotation.z = a;
      roll.position.set(-(G[0] * co - G[1] * si), .05 - Math.min(...tr.map(p => p[0] * si + p[1] * co)), 0);
    }
    // Wysokość z wierzchołka v; pion spada, gdy k rośnie od 0 do 1.
    function height(v, k, bobOn = 0) {
      const [a, b] = opposite[v].map(j => tr[j]), f = foot(tr[v], a, b);
      heights[v].set(P(tr[v], F), P(f, F), k);
      bobs[v].set(P(mix2(tr[v], f, k), F), bobOn);
      return f;
    }
    function crossing(t, k) {
      const { H } = centers(tr);
      point.set(P(H, F), k, 1 + .3 * Math.sin(t * 4));
      TRI.forEach((_, v) => { // przedłużenia wysokości i boków, gdy punkt wychodzi poza trójkąt
        const f = height(v, 1), [a, b] = opposite[v].map(j => tr[j]), out = d => dist(f, d) > .05;
        extra[v].set(P(tr[v], F), P(H, F), 1, .7);
        const d = sub(b, a), s = (sub(f, a)[0] * d[0] + sub(f, a)[1] * d[1]) / len(d) ** 2;
        extraSide[v].set(P(s < 0 ? a : b, F), P(f, F), 1, (s < 0 || s > 1) && out(a) && out(b) ? .8 : 0);
      });
      return H;
    }
    const cam = [[0, 5, 16.5], [0, 3.5, 0]];
    const plumb = (i, v) => (p, t) => {
      stand(i ? mix(turns[i - 1], turns[i], smooth(part(t, 0, 2.2))) : turns[0]);
      const s = i ? 2.4 : 1.2;
      height(v, part(t, s, s + 1.3) ** 2, part(t, s - .6, s - .2) * (1 - part(t, s + 2, s + 2.6)));
    };
    return {
      reset() { tr = TRI; tri.set(tr, 0); stand(turns[0]); [...heights, ...bobs, ...extra, ...extraSide, point].forEach(o => o.visible = false); },
      steps: [
        { dur: 4, cam, now: "Stawiamy trójkąt na boku i z wierzchołka spuszczamy ciężarek na nitce.", end: "Nitka wyznaczyła wysokość trójkąta – tę samą, której używasz do obliczania pola.", draw: plumb(0, 2) },
        { dur: 5, cam, now: "Przewracamy trójkąt na drugi bok…", end: "Druga wysokość przecięła pierwszą. Gdzie przejdzie trzecia?", ask: true, draw: plumb(1, 0) },
        {
          dur: 6.5, cam, now: "I jeszcze na trzeci bok…", end: "Przez ten sam punkt! To ortocentrum – punkt przecięcia wysokości.",
          draw(p, t) {
            plumb(2, 1)(p, t);
            const H = centers(tr).H;
            point.set(P(H, F), smooth(part(t, 4.4, 5)), 1 + .3 * Math.sin(t * 4));
            label.set(P(H, F), smooth(part(t, 5, 6)), .65, 0);
          },
        },
        {
          dur: 7, cam: [[0, 5, 16.5], [0, 3.6, 0]], now: "Obniżamy wierzchołek C…",
          end: "W trójkącie prostokątnym ortocentrum leży w wierzchołku kąta prostego, a w rozwartokątnym ucieka na zewnątrz.",
          draw(p, t) {
            tr = t < 4 ? mixTri(TRI, right, smooth(part(t, 1.6, 4))) : mixTri(right, obtuse, smooth(part(t, 4.6, 6.6)));
            tri.set(tr, 0);
            stand(mix(turns[2], turns[3], smooth(part(t, 0, 1.6))));
            label.set(P(crossing(t, 1), F), 1, .65, 0);
          },
        },
        {
          dur: 1.5, cam: [[0, 5, 16.5], [0, 3.6, 0]], now: "", end: "Ten punkt niczego nie podpiera i nie wyznacza żadnego z naszych okręgów. Po co więc komu ortocentrum?", ask: true,
          draw(p, t) { label.set(P(crossing(t, 1), F), 1, .65, 0); },
        },
      ],
    };
  }),

  // ---------- Finał: prosta Eulera ----------
  scene("Wielki finał", COLORS.white, g => {
    const h = .5, F = h + .24;
    const s0 = [[-5, -2.5], [5, -2.5], [-2.8, 4]], equal = [[-3.98, -2.3], [3.98, -2.3], [0, 4.6]];
    const path = [s0, [[-5.2, -1.3], [5.3, -2.5], [-3, 1.1]], [[-5, -2], [5, -2], [.8, 3.8]], [[-5.3, -3.1], [5.4, -.8], [3.8, 1]]];
    const tri = triangle(g, glass(), .22);
    // Punkty bywają blisko siebie, więc mają tylko numery (jak przyciski scen), a nazwy są w legendzie.
    const NAMES = { G: "środek ciężkości", O: "środek okręgu opisanego", I: "środek okręgu wpisanego", H: "ortocentrum" };
    const keys = Object.keys(NAMES), dots = {}, labels = {};
    keys.forEach((k, i) => { dots[k] = dot(g, COLORS[k], .2); labels[k] = tag(g, i + 1, COLORS[k]); });
    const legend = (count, extra = "") => info(keys.slice(0, count).map((k, i) => `<b style="color:${COLORS[k]}">${i + 1}</b> ${NAMES[k]}`).join("<br>") + extra);
    const euler = bar(g, "#ffffff", .07), one = tag(g, "jeden wspólny środek", COLORS.white);
    const shock = [0, 1, 2].map(i => ring(g, [COLORS.G, COLORS.O, COLORS.H][i], .16));
    const COUNT = 700, v = [], pos = new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3), col = new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3);
    for (let i = 0; i < COUNT; i++) {
      const a = Math.random() * 7, e = Math.random() * 1.3 + .2, s = 4 + Math.random() * 6;
      v.push([Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s, Math.sin(a) * Math.cos(e) * s]);
      const q = new THREE.Color(COLORS[keys[i % 4]]); col.setXYZ(i, q.r, q.g, q.b);
    }
    const sparks = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", pos).setAttribute("color", col),
      new THREE.PointsMaterial({ size: .2, map: glowMap, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    sparks.frustumCulled = false; g.add(sparks);
    let tr = s0, angle = 0;
    function points(show, names = 1) {
      const c = centers(tr);
      keys.forEach((k, i) => {
        const s = typeof show === "number" ? show : show[i];
        dots[k].set(P(c[k], F), s);
        labels[k].set(P(c[k], F), s * names, 0, k === "I" ? 1.05 : -1.05);
      });
      return c;
    }
    function line(k, opacity = 1) {
      const c = centers(tr), d = sub(c.H, c.O), l = len(d), dir = l > .02 ? unit(d) : [1, 0], a = P(along(c.G, dir, -8), F), b = P(along(c.G, dir, 8), F);
      const o = opacity * part(l, .02, .5);
      euler.set(a, b, k, o);
      return c;
    }
    const num = x => x.toFixed(2).replace(".", ",");
    return {
      reset() { tr = s0; tri.set(tr, h); sparks.visible = euler.visible = false; [...shock, ...Object.values(dots)].forEach(o => o.visible = false); },
      steps: [
        {
          dur: 7, cam: [[0, 12.5, 8.6], [0, .2, .2]],
          now: "Zaznaczamy w jednym trójkącie wszystkie cztery środki.", end: "Przyjrzyjcie się tym punktom. Czy coś jest w nich niezwykłego?", ask: true,
          draw(p, t) {
            points(keys.map((_, i) => smooth(part(t, .6 + i * 1.5, 1.2 + i * 1.5))));
            legend(Math.min(4, Math.floor((t + .9) / 1.5)));
          },
        },
        {
          dur: 4, cam: [[0, 12.5, 8.6], [0, .2, .2]],
          now: "Prowadzimy prostą…", end: "Punkty 1, 2 i 4 leżą na jednej prostej. A punkt 3? Co się stanie, gdy zmienimy trójkąt?", ask: true,
          draw(p, t) { line(smooth(part(t, .3, 3))); legend(4); },
        },
        {
          dur: 22, cam: [[1.5, 14.5, 9.5], [1.5, .2, .2]],
          now: "Trójkąt się zmienia, a trzy punkty wciąż trzymają się jednej prostej. Ucieka tylko punkt 3.",
          end: "To prosta Eulera. Ortocentrum jest zawsze dwa razy dalej od środka ciężkości niż środek okręgu opisanego!",
          draw(p) {
            const x = clamp(p) * (path.length - 1), i = Math.min(path.length - 2, Math.floor(x));
            tr = mixTri(path[i], path[i + 1], smooth(x - i)); tri.set(tr, h);
            points(1); const c = line(1);
            const og = dist(c.O, c.G);
            legend(4, `<hr>od 4 do 1: ${num(2 * og)}<br>od 1 do 2: ${num(og)}<br>zawsze 2 : 1`);
          },
        },
        {
          dur: 1.5, cam: [[1.5, 14.5, 9.5], [1.5, .2, .2]], now: "", end: "Czy istnieje trójkąt, w którym wszystkie cztery środki się spotkają?", ask: true,
          draw() { legend(4); },
        },
        {
          dur: 9.5, cam: [[0, 13.5, 7.5], [0, .4, -.5]],
          now: "Wyrównujemy boki…", end: "Tak – trójkąt równoboczny! Cztery różne środki stają się jednym.",
          draw(p, t) {
            const k = smooth(part(t, .3, 5.5)), s = Math.max(0, t - 5.5);
            tr = mixTri(path.at(-1), equal, k); tri.set(tr, h);
            const c = points(1, 1 - part(t, 3.6, 4.8)); line(1);
            if (s > 0) {
              keys.forEach(q => dots[q].set(P(c.G, F), q === "G" ? 1.3 : 0));
              dots.G.children[1].scale.setScalar(3 + 6 * Math.exp(-s * 1.4) + .4 * Math.sin(t * 3));
            }
            one.set(P(c.G, F), smooth(part(s, .8, 1.6)), 0, 1.4);
            shock.forEach((q, i) => { const r = Math.max(0, s - i * .35) * 6; q.set(c.G, r, F, clamp(1 - r / 13)); });
            sparks.visible = s > 0 && s < 3.6;
            if (sparks.visible) {
              v.forEach((q, i) => pos.setXYZ(i, c.G[0] + q[0] * s * .9, Math.max(.05, F + q[1] * s - 2.6 * s * s), -c.G[1] + q[2] * s * .9));
              pos.needsUpdate = true;
              sparks.material.opacity = clamp(1.2 - s / 3);
            }
          },
        },
      ],
    };
  }),
];

// ===== Odtwarzanie =====
let sceneNo = 0, stepNo = 0, time = 0, fadeT = 1, last = 0;
let camFrom = null;                                       // kamera na początku kroku
const camNow = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
let infoHtml = "";
function info(html) { infoHtml = html; }

function setText(id, text) { if ($(id).textContent !== text) $(id).textContent = text; }

function go(s, k, t = 0) {
  const jump = s !== sceneNo || k < stepNo || !camFrom;
  scenes[sceneNo].group.visible = false;
  camFrom = jump ? null : { pos: camNow.pos.clone(), look: camNow.look.clone() };
  if (s !== sceneNo) fadeT = 0;
  sceneNo = s; stepNo = k; time = t;
  scenes[s].group.visible = true;
  [...$("nav").children].forEach((b, i) => b.setAttribute("aria-current", i === s));
  history.replaceState(null, "", `#${s}.${k}`);
}
const step = () => scenes[sceneNo].steps[stepNo];
const finished = () => time >= step().dur;
const atEnd = () => sceneNo === scenes.length - 1 && stepNo === scenes[sceneNo].steps.length - 1;

function next(skip) {
  if (!finished()) { if (skip) time = step().dur; return; } // przycisk i klawisz pomijają animację, dotknięcie obrazu – nie
  if (stepNo < scenes[sceneNo].steps.length - 1) go(sceneNo, stepNo + 1);
  else if (sceneNo < scenes.length - 1) go(sceneNo + 1, 0);
}
function prev() {
  if (stepNo > 0) go(sceneNo, stepNo - 1);
  else if (sceneNo > 0) go(sceneNo - 1, scenes[sceneNo - 1].steps.length - 1);
  else time = 0;
}

const eye = new THREE.Vector3(), projected = new THREE.Vector3();
function draw() {
  const sc = scenes[sceneNo], st = step();
  tags.forEach(t => t.k = 0);
  sc.reset?.();
  for (let i = 0; i < stepNo; i++) sc.steps[i].draw(1, sc.steps[i].dur);
  infoHtml = "";                                          // panel należy tylko do bieżącego kroku
  st.draw(clamp(time / st.dur), time);

  // Na węższym ekranie kamera się odsuwa; dolny pas zostaje na tekst.
  const [pos, look] = st.cam.map(a => new THREE.Vector3(...a)), k = camFrom ? smooth(time / 2) : 1;
  camNow.pos.copy(camFrom?.pos ?? pos).lerp(pos, k);
  camNow.look.copy(camFrom?.look ?? look).lerp(look, k);
  eye.subVectors(camNow.pos, camNow.look).multiplyScalar(1.12 * Math.max(1, 1.7 / camera.aspect));
  if (!calm) eye.applyAxisAngle(UP, Math.sin(performance.now() / 5200) * .05);
  camera.position.copy(camNow.look).add(eye);
  camera.lookAt(camNow.look);
  renderer.render(world, camera);

  const w = innerWidth, ht = innerHeight;
  for (const t of tags) {
    const on = t.k > .02 && sc.group.visible && isInside(t.parent, sc.group);
    t.e.hidden = !on;
    if (!on) continue;
    projected.copy(t.pos);
    t.parent.localToWorld(projected).project(camera);
    t.e.style.opacity = t.k;
    t.e.style.transform = `translate(${(projected.x + 1) / 2 * w}px,${(1 - projected.y) / 2 * ht}px) translate(${(t.dx - .5) * 100}%,${(t.dy - .5) * 100}%)`;
  }
  const end = finished();
  setText("title", sc.name);
  setText("text", end ? st.end : st.now);
  $("text").classList.toggle("ask", end && !!st.ask);
  setText("next", end ? "Dalej ▶" : "Pomiń ⏭");
  $("next").disabled = end && atEnd();
  $("info").hidden = !infoHtml;
  if ($("info").dataset.html !== infoHtml) $("info").innerHTML = $("info").dataset.html = infoHtml;
  $("fade").style.opacity = 1 - fadeT;
}
function isInside(o, root) { while (o && o !== root) o = o.parent; return !!o; }

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.setViewOffset(w, h, 0, h * .06, w, h);
}
addEventListener("resize", resize);
resize();

scenes.forEach((s, i) => {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = i === 0 ? "△" : i === scenes.length - 1 ? "★" : i;
  b.style.setProperty("--c", s.color);
  b.setAttribute("aria-label", `Scena ${i}: ${s.name}`);
  b.onclick = () => go(i, 0);
  $("nav").append(b);
});
const full = document.createElement("button");
full.type = "button"; full.textContent = "⛶"; full.setAttribute("aria-label", "Pełny ekran");
full.onclick = fullscreen;
$("top").querySelector("nav").after(full);
full.style.cssText = "pointer-events:auto;margin-left:calc(var(--u)*.7)";
$("title").style.flex = "1";
function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}

// Tablice potrafią zgłosić jedno dotknięcie dwa razy – drugie w ciągu 0,4 s pomijamy.
let lastTap = -1e9;
const tap = fn => e => { if (e.timeStamp - lastTap < 400) return; lastTap = e.timeStamp; fn(); };
$("next").onclick = tap(() => next(true));
$("prev").onclick = tap(prev);
$("view").addEventListener("click", tap(() => next(false)));
addEventListener("keydown", e => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
  const onButton = e.target instanceof HTMLButtonElement && (e.key === " " || e.key === "Enter");
  if (onButton) return;
  if ([" ", "Enter", "ArrowRight", "PageDown"].includes(e.key)) { e.preventDefault(); next(true); }
  else if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); prev(); }
  else if (/^[0-5]$/.test(e.key)) go(+e.key, 0);
  else if (e.key.toLowerCase() === "f") fullscreen();
});

// Adres /srodki#3.1 otwiera wskazaną scenę i krok (np. po odświeżeniu strony).
{
  const m = /^#(\d+)\.(\d+)$/.exec(location.hash), s = m && scenes[m[1]];
  if (s?.steps[m[2]]) go(+m[1], +m[2]); else go(0, 0);
}
renderer.setAnimationLoop(now => {
  const dt = Math.min(.1, (now - last) / 1000 || 0);
  last = now;
  time += dt;
  fadeT = Math.min(1, fadeT + dt / .6);
  draw();
});

// Do podglądu z konsoli: srodki.go(scena, krok, sekunda); srodki.centers(trójkąt).
window.srodki = { go(s, k, t) { go(s, k, t); fadeT = 1; draw(); }, centers, scenes };

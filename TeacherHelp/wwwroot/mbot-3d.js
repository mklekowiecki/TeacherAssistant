// mBot2 – plansza w 3D: podłoga z siatką, polami i taśmą, drewniane ściany, przeszkody i roboty (mbot-robot-3d.js).
// Światło, odbicia i cienie są wspólne z Szachami 3D (createView). Tylko do oglądania – planszę zmienia się w widoku z góry.
// Stan daje mbot-arena.js (show), a tu jest rysunek i kamera. Rysujemy tylko wtedy, gdy coś się rusza.
// Jednostki sceny to centymetry planszy: x tak samo, y planszy to −z, a wysokość to y sceny.
// Strona musi mieć mapę importów z "three"; moduł wczytuje się dopiero po włączeniu 3D.
import { THREE, createView } from "./chess-models.js";
import { materialTile } from "./chess-board.js";
import { createRobot, createOthers, block, BEAM_HEIGHT } from "./mbot-robot-3d.js";

const WALL = { height: 6, width: 2 };       // ściany planszy – deski; niskie, żeby nie zasłaniały robota
const OBSTACLE_HEIGHT = 8;
const MAT = 0.6;                            // grubość podłogi planszy
const FOV = 40;
const SUN = new THREE.Vector3(-6.5, 10, -2.5).normalize();      // jak w Szachach: z boku, trochę zza planszy
const RAD = Math.PI / 180;
const HOME = { all: { yaw: 90, pitch: 54 }, me: { yaw: 0, pitch: 34, dist: 92 } };     // w „me” yaw liczy się od kierunku robota
const LOOK_AHEAD = 15;                      // za robotem kamera patrzy tyle cm przed jego koła
const ZOOM = { min: 22, max: 1.5 };         // najbliżej (cm) i najdalej (względem całej planszy)
const PITCH = { min: 8, max: 88 };

const canvasOf = (width, height) => Object.assign(document.createElement("canvas"), { width, height });
const turnTo = (from, to) => ((to - from) % 360 + 540) % 360 - 180;

/** Podłoga: matowa, z ledwie widocznym ziarnem, żeby duża jasna płaszczyzna nie wyglądała jak kartka z komputera. */
function floorTexture() {
  const S = 256;
  const canvas = canvasOf(S, S);
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(S, S);
  let s = 7;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const v = 238 + (s / 4294967296) ** 2 * 17;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Siatka co 10 cm, grubsza co 50 cm – jeden kafelek 50 × 50 cm. */
function gridTexture(anisotropy) {
  const S = 1000, step = S / 5;
  const canvas = canvasOf(S, S);
  const ctx = canvas.getContext("2d");
  for (let i = 0; i <= 5; i++) {
    const strong = i % 5 === 0;
    ctx.fillStyle = strong ? "rgba(74, 84, 102, .5)" : "rgba(74, 84, 102, .26)";
    const w = strong ? 9 : 5;
    ctx.fillRect(i * step - w / 2, 0, w, S);
    ctx.fillRect(0, i * step - w / 2, S, w);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  return texture;
}

/** Obrys z normalnymi: prostokąt o zaokrąglonych rogach albo koło – [x, z, nx, nz]. */
function outline(w, d, r, steps = 6) {
  const points = [];
  for (const [sx, sz, from] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]])
    for (let i = 0; i <= steps; i++) {
      const a = (from + 90 * i / steps) * RAD, nx = Math.cos(a), nz = Math.sin(a);
      points.push([sx * (w / 2 - r) + nx * r, sz * (d / 2 - r) + nz * r, nx, nz]);
    }
  return points;
}

/** Cień przy podstawie: pasek wokół obrysu, który gaśnie na zewnątrz (reach > 0) albo do środka (reach < 0). */
function softEdge(points, reach, strength) {
  const position = [], color = [], index = [];
  const n = points.length;
  points.forEach(([x, z, nx, nz], i) => {
    for (const [k, alpha] of [[-0.15, strength], [0, strength], [0.35, strength * 0.42], [1, 0]]) {     // zaczyna się pod ściętą krawędzią
      position.push(x + nx * reach * k, 0, z + nz * reach * k);
      color.push(0, 0, 0, alpha);
    }
    const a = i * 4, b = (i + 1) % n * 4;
    for (const k of [0, 1, 2]) index.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 4));
  geometry.setIndex(index);
  return geometry;
}

/** Taśma: prostokąt na każdy odcinek i krążek w każdym punkcie (zaokrąglone końce i zakręty). */
function tapeGeometry(points, width) {
  const position = [], index = [];
  const r = width / 2, STEPS = 20;
  points.forEach(([x, y], i) => {
    const c = position.length / 3;
    position.push(x, 0, -y);
    for (let k = 0; k < STEPS; k++) {
      const a = k * 2 * Math.PI / STEPS;
      position.push(x + r * Math.cos(a), 0, -y - r * Math.sin(a));
      index.push(c, c + 1 + k, c + 1 + (k + 1) % STEPS);
    }
    if (!i) return;
    const [px, py] = points[i - 1];
    const len = Math.hypot(x - px, y - py);
    if (!len) return;
    const nx = -(y - py) / len * r, ny = (x - px) / len * r;
    const q = position.length / 3;
    position.push(px + nx, 0, -(py + ny), px - nx, 0, -(py - ny), x + nx, 0, -(y + ny), x - nx, 0, -(y - ny));
    index.push(q, q + 1, q + 2, q + 2, q + 1, q + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(position.map((_, i) => i % 3 === 1 ? 1 : 0), 3));
  geometry.setIndex(index);
  return geometry;
}

/** Ślad przejazdu: wstążka, do której dopisujemy tylko nowe punkty (długi przejazd to tysiące punktów). */
function createTrail() {
  const HALF = 0.45;
  const material = new THREE.MeshBasicMaterial({ color: 0x2f6fdf, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false,
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5 });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 500;
  let capacity = 0, done = 0, source = null;
  function grow(n) {
    capacity = Math.max(512, 2 * n);
    const index = new Uint32Array(6 * capacity);
    for (let i = 0; i < capacity - 1; i++) index.set([2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3], 6 * i);
    mesh.geometry.dispose();
    mesh.geometry = new THREE.BufferGeometry();
    mesh.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6 * capacity), 3));
    mesh.geometry.setIndex(new THREE.BufferAttribute(index, 1));
    done = 0;
  }
  return {
    mesh,
    show(points) {
      mesh.visible = !!points && points.length > 1;
      if (!mesh.visible) return;
      if (points !== source || points.length < done) { source = points; done = 0; }
      if (points.length > capacity) grow(points.length);
      if (done === points.length) return;
      const position = mesh.geometry.attributes.position;
      const from = Math.max(0, done - 1);                     // ostatni punkt dostaje teraz kierunek do następnego
      for (let i = from; i < points.length; i++) {
        const [ax, ay] = points[Math.max(0, i - 1)], [bx, by] = points[Math.min(points.length - 1, i + 1)], [x, y] = points[i];
        const len = Math.hypot(bx - ax, by - ay) || 1;
        const nx = -(by - ay) / len * HALF, ny = (bx - ax) / len * HALF;
        position.setXYZ(2 * i, x + nx, 0.12, -(y + ny));
        position.setXYZ(2 * i + 1, x - nx, 0.12, -(y - ny));
      }
      position.addUpdateRange(6 * from, 6 * (points.length - from));
      position.needsUpdate = true;
      done = points.length;
      mesh.geometry.setDrawRange(0, 6 * (done - 1));
    },
  };
}

/** Miejsce startowe narysowane na podłodze: obrys robota ze strzałką. */
function createStarts(capacity = 41) {
  const canvas = canvasOf(300, 260), ctx = canvas.getContext("2d");          // 20 px na cm: 15 × 13 cm
  ctx.strokeStyle = ctx.fillStyle = "#fff";
  ctx.globalAlpha = 0.28;
  ctx.beginPath(); ctx.roundRect(5, 5, 290, 250, 34); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 9;
  ctx.beginPath(); ctx.roundRect(6, 6, 288, 248, 32); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(236, 130); ctx.lineTo(170, 86); ctx.lineTo(186, 130); ctx.lineTo(170, 174); ctx.closePath(); ctx.fill();
  const map = new THREE.CanvasTexture(canvas);
  map.anisotropy = 8;
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(15, 13).rotateX(-Math.PI / 2).translate(1.5, 0.1, 0),
    new THREE.MeshBasicMaterial({ color: 0x2f6fdf, map, transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -3 }), capacity);
  mesh.frustumCulled = false;
  mesh.renderOrder = 300;
  const o = new THREE.Object3D();
  return {
    mesh,
    show(list) {
      mesh.count = Math.min(capacity, list.length);
      for (let i = 0; i < mesh.count; i++) {
        o.position.set(list[i].x, 0, -list[i].y);
        o.rotation.y = list[i].heading * RAD;
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

/** Wiązka czujnika odległości: od „oczu” robota do miejsca, od którego się odbiła. */
function createBeam() {
  const material = new THREE.MeshBasicMaterial({ color: 0x26c6da, transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false });
  const group = new THREE.Group();
  const ray = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1, 10, 1, true).rotateZ(Math.PI / 2).translate(0.5, 0, 0), material);
  const hit = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), material);
  group.add(ray, hit);
  group.position.y = BEAM_HEIGHT;
  return {
    group,
    show(us) {
      group.visible = !!us;
      if (!us) return;
      const dx = us.x2 - us.x, dy = us.y2 - us.y;
      group.position.x = us.x;
      group.position.z = -us.y;
      group.rotation.y = Math.atan2(dy, dx);
      ray.scale.x = Math.max(0.01, Math.hypot(dx, dy));
      hit.position.x = ray.scale.x;
      hit.visible = us.hit;
    },
  };
}

/** Wszystko, co stoi albo leży na planszy (bez robotów); nowa plansza = nowa grupa. */
function createWorld(colors, anisotropy) {
  const group = new THREE.Group();
  const own = [];                                             // bryły i tekstury tej planszy – do zwolnienia przy następnej
  const floor = floorTexture(), grid = gridTexture(anisotropy);
  const wood = new THREE.CanvasTexture(materialTile("wood", [196, 158, 112], 37, 1024, 128));
  wood.colorSpace = THREE.SRGBColorSpace;
  wood.wrapS = wood.wrapT = THREE.MirroredRepeatWrapping;
  wood.repeat.set(1 / 70, 1 / 9);                             // cm → kafelek; słoje wzdłuż deski
  wood.anisotropy = anisotropy;
  const flat = { transparent: true, depthWrite: false, polygonOffset: true };
  const materials = {
    floor: new THREE.MeshStandardMaterial({ color: 0xd9dee6, roughness: 0.82, map: floor }),
    grid: new THREE.MeshBasicMaterial({ map: grid, ...flat, polygonOffsetFactor: -2, toneMapped: false }),
    wood: new THREE.MeshPhysicalMaterial({ map: wood, roughness: 0.52, clearcoatRoughness: 0.3, userData: { coat: 0.3 } }),
    shade: new THREE.MeshBasicMaterial({ vertexColors: true, ...flat, polygonOffsetFactor: -4, toneMapped: false, side: THREE.DoubleSide }),
    table: new THREE.MeshStandardMaterial({ color: 0x34302d, roughness: 0.75, transparent: true, dithering: true }),
  };
  const fade = canvasOf(256, 256), f = fade.getContext("2d");
  const g = f.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [stop, v] of [[0, 255], [0.45, 235], [0.7, 110], [0.9, 18], [1, 0]]) g.addColorStop(stop, `rgb(${v},${v},${v})`);
  f.fillStyle = g;
  f.fillRect(0, 0, 256, 256);
  materials.table.alphaMap = new THREE.CanvasTexture(fade);
  const painted = {}, paper = {}, tape = {};
  // Światło lampy jest ciepłe, więc biel dostaje chłodny odcień – inaczej na ekranie wychodzi kremowa.
  const css = name => name === "white" ? 0xe2edfd : (colors[name] ?? colors.white)[0];
  // Połysk słaby: odbicie lamp nie może zmieniać koloru, który program ma rozpoznać.
  const paintOf = name => painted[name] ??= new THREE.MeshPhysicalMaterial({ color: css(name), roughness: 0.6, specularIntensity: 0.6, clearcoatRoughness: 0.3, userData: { coat: 0.12 } });
  const paperOf = name => paper[name] ??= new THREE.MeshStandardMaterial({ color: css(name), roughness: 0.8, ...flat, polygonOffsetFactor: -1 });
  const tapeOf = name => tape[name] ??= new THREE.MeshPhysicalMaterial({ color: css(name), roughness: 0.75, specularIntensity: 0.25, ...flat, polygonOffsetFactor: -3 });

  const add = (geometry, material, x, y, z, { order = 0, casts = false } = {}) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.renderOrder = order;
    mesh.castShadow = casts;
    mesh.receiveShadow = !material.isMeshBasicMaterial;
    own.push(geometry);
    group.add(mesh);
    return mesh;
  };
  const plane = (w, h) => new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2);

  return {
    group,
    build({ w, h, obstacles, zones, lines }) {
      for (const o of own.splice(0)) o.dispose();
      group.clear();
      add(plane(w, h), materials.floor, w / 2, 0, -h / 2);
      floor.repeat.set(w / 32, h / 32);
      add(plane(w, h), materials.grid, w / 2, 0.06, -h / 2, { order: 100 });
      grid.repeat.set(w / 50, h / 50);
      const size = Math.hypot(w, h);
      add(new THREE.CircleGeometry(size * 1.15, 72).rotateX(-Math.PI / 2), materials.table, w / 2, -MAT, -h / 2, { order: -1 });

      // Ściany: cztery deski na styk; dwie dłuższe zachodzą na narożniki.
      const t = WALL.width, high = WALL.height + MAT;
      for (const z of [t / 2, -h - t / 2]) add(block(w + 2 * t, high, t, 0.3, 0.25), materials.wood, w / 2, -MAT, z, { casts: true });
      for (const x of [-t / 2, w + t / 2]) add(block(h, high, t, 0.3, 0.25), materials.wood, x, -MAT, -h / 2, { casts: true }).rotation.y = Math.PI / 2;
      add(softEdge(outline(w, h, 0.01, 1), -5, 0.34), materials.shade, w / 2, 0.1, -h / 2, { order: 350 });
      add(softEdge(outline(w + 2 * t, h + 2 * t, 0.3), 9, 0.5), materials.shade, w / 2, 0.02 - MAT, -h / 2, { order: 0 });

      zones.forEach((zone, i) => add(plane(zone.w, zone.h), paperOf(zone.color), zone.x, 0.04, -zone.y, { order: 10 + i }));
      lines.forEach((line, i) => add(tapeGeometry(line.points, line.width), tapeOf(line.color), 0, 0.08, 0, { order: 200 + i }));
      for (const ob of obstacles) {
        const round = ob.kind === "circle";
        const geometry = round ? cylinder(ob.r) : block(ob.w, OBSTACLE_HEIGHT, ob.h, 0.5, 0.35);
        add(geometry, paintOf(ob.color), ob.x, 0, -ob.y, { casts: true });
        const base = round ? outline(2 * ob.r, 2 * ob.r, ob.r, 12) : outline(ob.w, ob.h, Math.min(0.5, ob.w / 2, ob.h / 2));
        add(softEdge(base, 3.5, 0.5), materials.shade, ob.x, 0.1, -ob.y, { order: 350 });
      }
    },
  };
}

/** Walec ze ściętą krawędzią. */
function cylinder(r) {
  const b = Math.min(0.35, r / 3), H = OBSTACLE_HEIGHT;
  const profile = [[r, 0], [r, H - b], [r - b * 0.3, H - b * 0.3], [r - b, H], [0, H]];
  const parts = [];
  for (let i = 1; i < profile.length; i++) parts.push(profile[i - 1], profile[i]);         // ostre krawędzie między pasami
  const geometry = new THREE.LatheGeometry(parts.map(p => new THREE.Vector2(...p)), 64);
  return geometry;
}

/**
 * Widok 3D wewnątrz el (.arena-3d). colors – kolory elementów, screen – płótno z ekranem CyberPi,
 * overlay(ctx, spot, point, box) – rysuje podpisy i znaczniki zderzeń na wierzchu; onFree() – użytkownik przesunął widok na bok;
 * onReady() – narysowała się pierwsza klatka. Bez WebGL rzuca wyjątek.
 * show(stan): { arena, run, me – pozycja naszego robota albo null, others, starts, trail }.
 */
export function createArena3d({ el, colors, screen, overlay, onFree, onReady, effects = true }) {
  const canvas = Object.assign(document.createElement("canvas"), { tabIndex: 0 });
  canvas.setAttribute("aria-label", "Plansza z robotem w 3D. Strzałki obracają widok, plus i minus przybliżają i oddalają.");
  const top = document.createElement("canvas");
  top.setAttribute("aria-hidden", "true");
  el.append(canvas, top);
  let raf = 0, then = 0;
  const view = createView(canvas, { loop: () => wake(), effects });
  const { scene, camera, sun, renderer } = view;
  camera.fov = FOV;
  camera.near = 4;
  camera.far = 6000;
  scene.add(sun.target);

  const world = createWorld(colors, Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  const robot = createRobot(screen), others = createOthers(), trail = createTrail(), starts = createStarts(), beam = createBeam();
  scene.add(world.group, robot.group, others.group, trail.mesh, starts.mesh, beam.group);

  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  let state = null, fresh = false;          // fresh – przyszedł nowy stan, trzeba go przenieść na scenę
  let built = "";                           // plansza, która już stoi w scenie
  let casters = true, lit = "";             // czy przeliczyć cienie i dla jakiego kawałka planszy są policzone

  // ---------- kamera ----------
  // Patrzy na punkt podłogi (x, y) z kierunku yaw (0° = w prawo planszy) i wysokości pitch. „orbit” to ustawienie użytkownika,
  // a „cam” dojeżdża do niego płynnie – także gdy robot jedzie, skręca albo wraca na start.
  let mode = "all";
  let orbit = { ...HOME.all, dist: null };  // dist = null – tyle, żeby zmieściła się cała plansza
  const focus = { x: 0, y: 0 };             // mode "free"
  let cam = null;

  /** Punkt na podłodze i odległość, przy których z danego kierunku widać całą planszę z jej ścianami. */
  function fit({ yaw, pitch }) {
    const { w, h } = state.arena, t = WALL.width;
    const tanV = Math.tan(FOV / 2 * RAD), tanH = tanV * camera.aspect;
    const p = Math.max(pitch, 20) * RAD, cosP = Math.cos(p), sinP = Math.sin(p), cos = Math.cos(yaw * RAD), sin = Math.sin(yaw * RAD);
    // Każdy róg planszy musi leżeć po dobrej stronie czterech ścian ostrosłupa widzenia – stąd najbliższe położenie kamery.
    let right = -Infinity, left = -Infinity, up = -Infinity, down = -Infinity;
    for (const x of [-t, w + t]) for (const y of [-t, h + t]) for (const z of [0, WALL.height]) {
      const ahead = x * cos + y * sin, aside = x * sin - y * cos;
      const depth = ahead * cosP - z * sinP, rise = ahead * sinP + z * cosP;
      right = Math.max(right, aside - depth * tanH); left = Math.max(left, -aside - depth * tanH);
      up = Math.max(up, rise - depth * tanV); down = Math.max(down, -rise - depth * tanV);
    }
    const aside = (right - left) / 2, rise = (up - down) / 2;
    const depth = -Math.max((right + left) / 2 / tanH, (up + down) / 2 / tanV);
    const dist = (rise * cosP - depth * sinP) / sinP;         // wysokość kamery / sin – odległość do podłogi wzdłuż spojrzenia
    const ahead = depth * cosP + rise * sinP + dist * cosP;
    return { x: ahead * cos + aside * sin, y: ahead * sin - aside * cos, dist: dist * 1.05 };
  }

  function goal() {
    const farthest = fit(HOME.all).dist * ZOOM.max;
    if (mode === "all" || mode === "me" && !state.me) {
      const whole = fit(orbit);
      return { ...orbit, x: whole.x, y: whole.y, dist: orbit.dist == null ? whole.dist : Math.min(orbit.dist, farthest) };
    }
    const dist = Math.min(orbit.dist, farthest);
    if (mode === "free") return { ...orbit, ...focus, dist };
    const a = state.me.heading * RAD;
    return { ...orbit, dist, x: state.me.x + LOOK_AHEAD * Math.cos(a), y: state.me.y + LOOK_AHEAD * Math.sin(a), yaw: state.me.heading + orbit.yaw };
  }

  /** Zwraca true, gdy kamera jest już na miejscu. */
  function moveCamera(dt) {
    const to = goal();
    // Przy wyłączonych animacjach w systemie kamera nie przelatuje między widokami, tylko zmienia ujęcie; za robotem jedzie zawsze.
    const jump = calm.matches && (Math.hypot(to.x - cam?.x, to.y - cam?.y) > 40 || Math.abs(to.pitch - cam?.pitch) > 5 || Math.abs(to.dist / cam?.dist - 1) > 0.05);
    if (!cam || jump) { cam = to; return true; }
    const near = (time) => 1 - Math.exp(-dt / time);
    const turn = turnTo(cam.yaw, to.yaw);
    const there = Math.hypot(to.x - cam.x, to.y - cam.y) < 0.02 && Math.abs(turn) < 0.05 && Math.abs(to.pitch - cam.pitch) < 0.05
      && Math.abs(to.dist / cam.dist - 1) < 0.0005;
    if (there) { cam = to; return true; }
    cam.x += (to.x - cam.x) * near(0.14);
    cam.y += (to.y - cam.y) * near(0.14);
    cam.yaw += turn * near(mode === "me" ? 0.4 : 0.16);       // za robotem wolniej – jazda po linii nie kołysze obrazem
    cam.pitch += (to.pitch - cam.pitch) * near(0.16);
    cam.dist *= (to.dist / cam.dist) ** near(0.16);
    return false;
  }

  function placeCamera() {
    const flat = Math.cos(cam.pitch * RAD) * cam.dist;
    camera.position.set(cam.x - flat * Math.cos(cam.yaw * RAD), Math.sin(cam.pitch * RAD) * cam.dist, -(cam.y - flat * Math.sin(cam.yaw * RAD)));
    camera.lookAt(cam.x, 0, -cam.y);
    camera.updateMatrixWorld();
  }

  /** Mapa cieni obejmuje tylko to, co widać z bliska – inaczej na dużej planszy cień robota byłby rozmyty. */
  function aimSun() {
    const { w, h } = state.arena;
    const whole = Math.hypot(w, h) / 2 + 12;
    const reach = Math.min(whole, Math.max(70, cam.dist * 1.25));
    const half = reach === whole ? whole : 20 * Math.ceil(reach / 20);
    const step = half / 8;                                    // środek skacze co kawałek, żeby cienie nie drżały przy każdym ruchu
    const x = half >= whole ? w / 2 : Math.round(cam.x / step) * step, y = half >= whole ? h / 2 : Math.round(cam.y / step) * step;
    const key = `${x},${y},${half}`;
    if (key === lit) return;
    lit = key;
    casters = true;
    const far = 2 * half + 60;
    sun.target.position.set(x, 0, -y);
    sun.position.copy(SUN).multiplyScalar(far / 2).add(sun.target.position);
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.normalBias = half / 1024 * 1.6;
  }

  // ---------- stan → scena ----------

  let sceneRun = null, wheelTime = 0, probesKey = "", ledsKey = "";
  function apply() {
    const { arena, run, me } = state;
    const key = JSON.stringify([arena.w, arena.h, arena.obstacles, arena.zones, arena.lines]);
    if (key !== built) {
      const resized = !built || built.split(",", 2).join() !== key.split(",", 2).join();
      built = key;
      world.build(arena);
      if (resized) lit = "";
    }
    robot.setMount(arena.quadMount);
    others.setMount(arena.quadMount);
    robot.group.visible = !!me;
    if (me) robot.setPose(me);
    if (run !== sceneRun) { sceneRun = run; wheelTime = run?.t ?? 0; }
    if (run?.wheels) {
      const cm = (run.t - wheelTime) / 60 * Math.PI * 6.4;    // obr/min → cm na obwodzie koła
      robot.roll(run.wheels[0] * cm, run.wheels[1] * cm);
      wheelTime = run.t;
    }
    const leds = JSON.stringify(run?.leds ?? null);
    if (leds !== ledsKey) { ledsKey = leds; robot.setLeds(run?.leds); }
    const probes = JSON.stringify(run?.probes ?? null);
    if (probes !== probesKey) {
      probesKey = probes;
      robot.setProbes(run?.probes && Object.fromEntries(Object.entries(run.probes).map(([p, c]) => [p, (colors[c] ?? colors.white)[0]])));
    }
    robot.setBump(!!run?.bumping);
    others.show(state.others);
    starts.show(state.starts);
    trail.show(state.trail);
    beam.show(run?.us ?? null);
    casters = true;
  }

  // ---------- rysowanie ----------

  const v = new THREE.Vector3();
  /** Punkt planszy na ekranie: { x, y – piksele, cm – ile pikseli ma tam centymetr } albo null, gdy jest za kamerą. */
  function point(x, y, height = 0) {
    v.set(x, height, -y).applyMatrix4(camera.matrixWorldInverse);
    const depth = -v.z;
    if (depth < camera.near) return null;
    const cm = canvas.clientHeight / 2 / (depth * Math.tan(FOV / 2 * RAD));
    return { x: canvas.clientWidth / 2 + v.x * cm, y: canvas.clientHeight / 2 - v.y * cm, cm };
  }
  /** Miejsce na podpis robota: nad nim i pod nim. */
  function spot({ x, y }) {
    const floor = point(x, y), roof = point(x, y, 11);
    return floor && roof && { x: floor.x, y: floor.y, r: 9 * floor.cm, above: roof.y - 5, below: floor.y + 8 * floor.cm + 14 };
  }

  function drawOverlay() {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1;
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (top.width !== pw || top.height !== ph) { top.width = pw; top.height = ph; }
    const ctx = top.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    overlay(ctx, spot, point, { x: 0, y: 0, w, h });
  }

  // Programy karty graficznej powstają przed pierwszą klatką: za pierwszym razem trwa to od ułamka sekundy do kilku sekund.
  // Robią się w tle, żeby ekran wczytywania się ruszał, a strona odpowiadała.
  let prepared = "no";
  async function prepare() {
    if (prepared !== "no") return;
    prepared = "working";
    try { await view.compile(); }
    finally { prepared = "yes"; wake(); }
  }

  function step(now) {
    raf = 0;
    if (!state || !canvas.clientWidth) return;
    const dt = Math.min(0.05, (now - then) / 1000);
    then = now;
    if (fresh) { fresh = false; apply(); }
    const settled = moveCamera(dt);
    placeCamera();
    aimSun();
    if (prepared !== "yes") { prepare(); return; }
    view.render(casters);
    casters = false;
    drawOverlay();
    onReady?.();
    onReady = null;
    if (!settled) wake();
  }
  function wake() {
    if (raf) return;
    if (performance.now() - then > 100) then = performance.now() - 16;       // pierwszy krok po przerwie – zwykłej długości
    raf = requestAnimationFrame(step);
  }

  // ---------- mysz, palce i klawisze ----------

  const limit = (value, { min, max }) => Math.min(max, Math.max(min, value));
  function rotate(yaw, pitch, now = true) {
    const before = orbit.pitch;
    orbit.yaw += yaw;
    orbit.pitch = limit(orbit.pitch + pitch, PITCH);
    if (now && cam) { cam.yaw += yaw; cam.pitch = limit(cam.pitch + orbit.pitch - before, PITCH); }      // obraz idzie za palcem bez opóźnienia
    wake();
  }
  function zoom(factor) {
    if (!state) return;
    orbit.dist = limit((orbit.dist ?? fit(orbit).dist) / factor, { min: ZOOM.min, max: fit(HOME.all).dist * ZOOM.max });
    wake();
  }
  /** Przesuwa punkt, na który patrzymy; od tej chwili widok nie jedzie za robotem. */
  function pan(dx, dy) {
    if (!cam) return;
    const cm = 2 * cam.dist * Math.tan(FOV / 2 * RAD) / canvas.clientHeight, a = cam.yaw * RAD;
    const ahead = dy * cm / Math.max(0.35, Math.sin(cam.pitch * RAD)), aside = -dx * cm;
    if (mode !== "free") {
      orbit = { yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist };
      mode = "free";
      onFree();
    }
    focus.x = cam.x = limit(cam.x + ahead * Math.cos(a) + aside * Math.sin(a), { min: 0, max: state.arena.w });
    focus.y = cam.y = limit(cam.y + ahead * Math.sin(a) - aside * Math.cos(a), { min: 0, max: state.arena.h });
    wake();
  }

  const touches = new Map();
  const spread = () => { const [a, b] = [...touches.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; };
  canvas.addEventListener("pointerdown", e => {
    canvas.focus({ preventScroll: true });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* wskaźnik już nieaktywny */ }
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button > 0 || e.shiftKey });
    el.classList.add("grabbed");
  });
  canvas.addEventListener("pointermove", e => {
    const t = touches.get(e.pointerId);
    if (!t || !state) return;
    const two = touches.size === 2 ? spread() : null;
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    t.x = e.clientX;
    t.y = e.clientY;
    if (two) {
      const now = spread();
      if (two.d > 0 && now.d > 0) zoom(now.d / two.d);
      if (Math.hypot(now.x - two.x, now.y - two.y) > 0.5) pan(now.x - two.x, now.y - two.y);
    } else if (touches.size === 1) {
      if (t.pan) pan(dx, dy);
      else rotate(dx * 0.3, dy * 0.25);
    }
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
    canvas.addEventListener(type, e => { touches.delete(e.pointerId); if (!touches.size) el.classList.remove("grabbed"); });
  canvas.addEventListener("contextmenu", e => e.preventDefault());
  // Jak w widoku z góry: samo kółko przewija stronę, z Ctrl (i szczypanie na gładziku) przybliża.
  canvas.addEventListener("wheel", e => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoom(Math.exp(-limit(e.deltaY, { min: -100, max: 100 }) * 0.004));
  }, { passive: false });
  canvas.addEventListener("keydown", e => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;           // w trakcie programu strzałki to przyciski robota
    const act = { ArrowLeft: () => rotate(-12, 0, false), ArrowRight: () => rotate(12, 0, false), ArrowUp: () => rotate(0, 8, false),
      ArrowDown: () => rotate(0, -8, false), "+": () => zoom(1.25), "=": () => zoom(1.25), "-": () => zoom(0.8) }[e.key];
    if (!act) return;
    e.preventDefault();
    act();
  });

  return {
    zoom,
    show(next) { state = next; fresh = true; wake(); },
    /** "all" – cała plansza, "me" – za naszym robotem; ponowne wybranie cofa obrót i przybliżenie. */
    setMode(next) {
      if (next === "free") return;
      mode = next;
      orbit = { dist: null, ...HOME[mode] };
      wake();
    },
    setEffects(on) { view.setEffects(on); casters = true; wake(); },
    screenDrawn() { robot.screenDrawn(); wake(); },
  };
}

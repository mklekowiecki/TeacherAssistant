// Tablica misji 3D – materiały i bryły: ściana, korek, drewniana rama, kartki, pinezki, włóczka, kłódki, pieczątka…
// Wszystko powstaje w przeglądarce, bez plików graficznych (jak w Szachach). Scenę z tych części składa board-3d.js.
// Jednostka sceny to 100 pikseli strony; tablica leży w płaszczyźnie z = 0, a z rośnie w stronę patrzącego.
import { THREE } from "./chess-models.js";
import { materialTile, noise2 } from "./chess-board.js";

export const U = 100;
/** Pinezka siedzi tyle poniżej górnej krawędzi kartki; wokół niej kartka się obraca. */
export const PIN_DROP = 0.1;

const canvasOf = (width, height = width) => Object.assign(document.createElement("canvas"), { width, height });
const seeded = seed => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

function textureOf(canvas, { srgb = false, repeat = true, anisotropy = 1 } = {}) {
  const texture = new THREE.CanvasTexture(canvas);
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  if (repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  return texture;
}

/** Mapa wypukłości z jasności obrazka (jasne = wyżej); krawędzie schodzą się bez szwu. */
function normalMap(source, strength) {
  const { width: w, height: h } = source;
  const from = source.getContext("2d").getImageData(0, 0, w, h).data;
  const canvas = canvasOf(w, h), ctx = canvas.getContext("2d"), out = ctx.createImageData(w, h);
  const at = (x, y) => from[(((y + h) % h) * w + (x + w) % w) * 4] / 255;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const nx = (at(x - 1, y) - at(x + 1, y)) * strength, ny = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(nx, ny, 1), i = (y * w + x) * 4;
      out.data[i] = (nx / len * 0.5 + 0.5) * 255;
      out.data[i + 1] = (ny / len * 0.5 + 0.5) * 255;
      out.data[i + 2] = (1 / len * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  ctx.putImageData(out, 0, 0);
  return canvas;
}

/** Korek: tysiące sprasowanych okruchów w kilku odcieniach i ciemne kawałki kory. Kafelek ma 4 × 4 jednostki. */
function corkTile() {
  const S = 1024;
  const color = canvasOf(S), height = canvasOf(S);
  const c = color.getContext("2d"), h = height.getContext("2d", { willReadFrequently: true });
  c.fillStyle = "#b98d5c"; c.fillRect(0, 0, S, S);
  h.fillStyle = "#6a6a6a"; h.fillRect(0, 0, S, S);
  const random = seeded(41);
  const crumb = (r, stretch, fill, tone) => {
    const x = random() * S, y = random() * S, turn = random() * 7, n = 5 + Math.floor(random() * 4);
    const points = Array.from({ length: n }, (_, i) => {
      const a = i / n * 2 * Math.PI, d = r * (0.72 + 0.5 * random());
      const px = Math.cos(a) * d * stretch, py = Math.sin(a) * d;
      return [px * Math.cos(turn) - py * Math.sin(turn), px * Math.sin(turn) + py * Math.cos(turn)];
    });
    const reach = r * 1.3 * stretch;
    for (const dx of [0, x < reach ? S : x > S - reach ? -S : null])
      for (const dy of [0, y < reach ? S : y > S - reach ? -S : null]) {
        if (dx === null || dy === null) continue;
        for (const ctx of [c, h]) {
          ctx.beginPath();
          points.forEach(([px, py], i) => ctx[i ? "lineTo" : "moveTo"](x + dx + px, y + dy + py));
          ctx.closePath();
        }
        c.fillStyle = fill; c.fill();
        c.strokeStyle = "rgba(84, 52, 22, .13)"; c.lineWidth = 1; c.stroke();
        h.fillStyle = tone; h.fill();
      }
  };
  for (let i = 0; i < 16000; i++) {
    const v = 120 + Math.floor(random() * 70);
    crumb(3 + random() ** 2 * 7.5, 1 + random() * 0.5, `hsl(${29 + random() * 6} ${35 + random() * 10}% ${54 + random() * 11}%)`, `rgb(${v},${v},${v})`);
  }
  for (let i = 0; i < 950; i++) crumb(1.5 + random() ** 3 * 5, 1 + random() * 1.2, `hsl(${22 + random() * 8} 38% ${27 + random() * 14}%)`, "#4a4a4a");
  for (let i = 0; i < 500; i++) crumb(2 + random() * 3, 1.2, `hsl(37 48% ${70 + random() * 7}%)`, "#c4c4c4");
  return { color, height };
}

/** Ściana malowana wałkiem: gładka z daleka, z bliska drobna faktura. Kafelek ma 2,5 × 2,5 jednostki. */
function plasterTile() {
  const S = 256, canvas = canvasOf(S), ctx = canvas.getContext("2d", { willReadFrequently: true }), img = ctx.createImageData(S, S);
  const fbm = noise2(17);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const v = 255 * (0.65 * fbm(x / S * 32, y / S * 32, 3, 32) + 0.35 * fbm(x / S * 8 + 3, y / S * 8 + 5, 2, 8));
      const i = (y * S + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Włókna papieru: ledwie widoczne jaśniejsze i ciemniejsze kreski – nakładane na każdą kartkę pod tekstem. */
export function paperGrain() {
  const canvas = canvasOf(512), ctx = canvas.getContext("2d"), random = seeded(9);
  for (let i = 0; i < 5200; i++) {
    const x = random() * 512, y = random() * 512, a = random() * 7, r = 2 + random() * 6;
    ctx.strokeStyle = random() < 0.5 ? `rgba(90, 70, 40, ${0.02 + random() * 0.05})` : `rgba(255, 255, 255, ${0.05 + random() * 0.12})`;
    ctx.lineWidth = 0.6 + random() * 0.8;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); ctx.stroke();
  }
  return canvas;
}

/** Biały prostokąt o rozmytych brzegach (przezroczystość miękkiego cienia pod kartką). */
function softBox() {
  const S = 128, canvas = canvasOf(S), ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, S, S);
  ctx.shadowColor = "#fff";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetX = 2 * S;                       // sam cień prostokąta narysowanego poza płótnem
  ctx.fillStyle = "#fff";
  ctx.fillRect(26 - 2 * S, 26, S - 52, S - 52);
  return canvas;
}

function yarnTile() {
  const canvas = canvasOf(32), ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 32, 32);
  for (let i = -32; i < 64; i += 16) {
    const g = ctx.createLinearGradient(i, 0, i + 16, 0);
    g.addColorStop(0, "rgba(0,0,0,.55)"); g.addColorStop(0.45, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,.55)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + 16, 0); ctx.lineTo(i + 48, 32); ctx.lineTo(i + 32, 32); ctx.fill();
  }
  return canvas;
}

/** Materiały sceny – jeden komplet na tablicę. Lakier (userData.coat) włącza i wyłącza widok z chess-models.js. */
export function createMaterials(anisotropy) {
  const standard = props => new THREE.MeshStandardMaterial(props);
  const coated = (coat, props) => new THREE.MeshPhysicalMaterial({ clearcoatRoughness: 0.2, ...props, userData: { coat } });
  const cork = corkTile(), plaster = plasterTile();
  const wood = (base, repeat) => {
    const texture = textureOf(materialTile("wood", base, 37, 1024, 128), { srgb: true, anisotropy });
    texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
    texture.repeat.set(...repeat);
    return texture;
  };
  const corkMap = textureOf(cork.color, { srgb: true, anisotropy }), corkBumps = textureOf(normalMap(cork.height, 1.5), { anisotropy });
  corkMap.repeat.set(1 / 4, 1 / 4);
  corkBumps.repeat.copy(corkMap.repeat);
  const plasterBumps = textureOf(normalMap(plaster, 2.2), { anisotropy });
  plasterBumps.repeat.set(1 / 2.5, 1 / 2.5);
  const yarn = textureOf(yarnTile());
  const pins = {};
  return {
    wall: standard({ color: 0xd6d0c4, roughness: 0.95, normalMap: plasterBumps, normalScale: new THREE.Vector2(0.35, 0.35) }),
    cork: standard({ map: corkMap, normalMap: corkBumps, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.94 }),
    frame: coated(0.45, { map: wood([126, 80, 46], [1 / 5, 1 / 0.62]), roughness: 0.46 }),
    handle: coated(0.7, { map: wood([150, 58, 40], [1, 1]), roughness: 0.35 }),
    block: coated(0.4, { map: wood([206, 164, 112], [1 / 2, 1 / 0.5]), roughness: 0.5 }),
    rubber: standard({ color: 0x3a2a2a, roughness: 0.9 }),
    brass: standard({ color: 0xcfa04a, metalness: 1, roughness: 0.32 }),
    steel: standard({ color: 0xc9ced6, metalness: 1, roughness: 0.25 }),
    dark: standard({ color: 0x17130f, roughness: 0.8 }),
    card: standard({ color: 0x2f6fdf, roughness: 0.85, side: THREE.DoubleSide }),
    folder: standard({ color: 0xcf9a45, roughness: 0.85, side: THREE.DoubleSide }),
    blank: standard({ color: 0xf7f3e8, roughness: 0.92, side: THREE.DoubleSide }),
    tape: standard({ color: 0xf6e7b4, roughness: 0.5, transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide }),
    yarn: standard({ color: 0xd0352c, map: yarn, roughness: 0.95 }),
    thread: standard({ color: 0xe9dcc3, map: yarn, roughness: 0.95 }),
    cover: coated(0.35, { color: 0x24446b, roughness: 0.6 }),
    lamp: standard({ color: 0x1fa257, emissive: 0x25d06c, emissiveIntensity: 0.9, roughness: 0.3 }),
    fill: coated(1, { color: 0x1fa257, roughness: 0.3 }),
    glass: coated(1, { color: 0xffffff, roughness: 0.1, transparent: true, opacity: 0.16, depthWrite: false }),
    shade: new THREE.MeshBasicMaterial({ color: 0x1c0f04, alphaMap: textureOf(softBox(), { repeat: false }), transparent: true, opacity: 0.55, depthWrite: false }),
    pin: color => pins[color] ??= coated(1, { color, roughness: 0.28, clearcoatRoughness: 0.08 }),
  };
}

// ===== Bryły =====

// Przekrój ramy od korka na zewnątrz: [część szerokości listwy, wysokość]; null – ostra krawędź.
const FRAME_PROFILE = [[0, -0.02], [0, 0.17], null, [0, 0.17], [0.05, 0.205], [0.13, 0.215], [0.2, 0.2], [0.24, 0.165], null, [0.24, 0.165], [0.3, 0.165], null,
  [0.3, 0.165], [0.36, 0.23], [0.46, 0.3], [0.6, 0.345], [0.74, 0.35], [0.87, 0.325], [0.96, 0.27], [1, 0.2], null, [1, 0.2], [1, -0.26]];

/** Rama z profilowanej listwy, narożniki na ucios: wewnątrz w × h (lewy górny róg w zerze), szerokość listwy band. */
export function frameGeometry(w, h, band) {
  const position = [], uv = [], index = [];
  const strips = [[]];
  let along = 0, last = null;
  for (const point of FRAME_PROFILE) {
    if (!point) { strips.push([]); continue; }
    const at = [point[0] * band, point[1]];
    if (last) along += Math.hypot(at[0] - last[0], at[1] - last[1]);
    last = at;
    strips.at(-1).push([...at, along]);
  }
  const corner = (k, o) => [[-o, o], [w + o, o], [w + o, -h - o], [-o, -h - o]][k % 4];
  for (let side = 0; side < 4; side++)
    for (const strip of strips)
      strip.forEach(([o, z, v], i) => {
        const first = position.length / 3;
        for (const [k, end] of [[side, 0], [side + 1, 1]]) {
          const [x, y] = corner(k, o);
          position.push(x, y, z);
          const length = side % 2 ? h : w;
          uv.push(end ? length + o : -o, v + side * 0.37);
        }
        if (i) index.push(first - 2, first - 1, first, first - 1, first + 1, first);
      });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Prostokąt w płaszczyźnie tablicy; wzór materiału liczony w jednostkach sceny (nie rozciąga się z rozmiarem). */
export function flatGeometry(x, y, w, h) {
  const geometry = new THREE.PlaneGeometry(w, h).translate(x + w / 2, y - h / 2, 0);
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) uv.setXY(i, position.getX(i), position.getY(i));
  return geometry;
}

// Jak wygina się kartka: wysokość nad korkiem w punkcie (u, t) – u od −1 do 1 w poprzek, t od 0 (góra) do 1 (dół).
// a, b, c – stałe losowe 0..1 kartki.
const CURLS = {
  note: (u, t, [a, b, c]) => 0.02 + 0.035 * Math.sin(Math.PI * t) + t ** 2.4 * (0.05 + Math.abs(u) ** 2.2 * (u < 0 ? 0.08 + 0.17 * a : 0.08 + 0.17 * b))
    + (1 - t) ** 3 * Math.abs(u) ** 2 * (0.03 + 0.05 * c),
  sticky: (u, t, [a, b]) => 0.02 + t ** 2.2 * (0.16 + 0.1 * a) + t ** 3 * Math.abs(u) ** 3 * 0.1 * b,
  folder: (u, t) => 0.06 + 0.07 * (1 - t) ** 1.5 + 0.012 * u * u,
  card: (u, t, [a, b, c]) => 0.02 + 0.02 * Math.sin(Math.PI * t) + t ** 3 * (0.03 + Math.abs(u) ** 3 * (u < 0 ? 0.05 + 0.1 * a : 0.05 + 0.1 * b))
    + (1 - t) ** 3 * Math.abs(u) ** 2 * (0.02 + 0.04 * c),
  strip: (u, t, [a, b]) => 0.02 + 0.012 * Math.sin(Math.PI * t) + 0.02 * t ** 2 * Math.abs(u) ** 2 * (u < 0 ? a : b),
  page: () => 0.085,
  // Otwarta misja (board-3d-window.js): równa pod tekstem, wyraźnie podwinięte są tylko dolne rogi; c – jak mocno.
  leaf: (u, t, [a, b, c]) => 0.02 + 0.03 * t ** 3 + t ** 9 * Math.abs(u) ** 12 * c * (u < 0 ? 0.3 + 0.15 * a : 0.12 + 0.08 * b),
  memo: (u, t, [a]) => 0.012 + t ** 3 * (0.05 + 0.05 * a),
  backing: (u, t, [a, b]) => 0.012 + t ** 3 * Math.abs(u) ** 3 * (u < 0 ? 0.05 * a : 0.05 * b),
  flat: () => 0,
};

/**
 * Kartka w × h wisząca na pinezce: pinezka w zerze, PIN_DROP pod górną krawędzią. curl – rodzaj wygięcia z CURLS.
 * height(x, y) mówi, jak wysoko jest papier w punkcie liczonym od lewego górnego rogu (do stawiania na nim innych brył).
 */
export function sheetGeometry(w, h, curl, random) {
  const bend = CURLS[curl];
  const N = curl === "flat" || curl === "page" ? 1 : curl === "leaf" ? 40 : 16;
  const geometry = new THREE.PlaneGeometry(w, h, N, N).translate(0, PIN_DROP - h / 2, 0);
  const position = geometry.attributes.position;
  const height = (x, y) => bend(2 * x / w - 1, Math.min(1, Math.max(0, y / h)), random);
  for (let i = 0; i < position.count; i++) position.setZ(i, height(position.getX(i) + w / 2, PIN_DROP - position.getY(i)));
  geometry.computeVertexNormals();
  return { geometry, height };
}

function roundedRect(w, h, r) {
  const x = w / 2, y = h / 2, s = new THREE.Shape();
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y); s.absarc(x - r, -y + r, r, -Math.PI / 2, 0);
  s.lineTo(x, y - r); s.absarc(x - r, y - r, r, 0, Math.PI / 2);
  s.lineTo(-x + r, y); s.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI);
  s.lineTo(-x, -y + r); s.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5);
  return s;
}

/** Płytka ze ściętą krawędzią, środek w zerze, spód na z = 0. Tekstura leży na niej jak naklejka. */
export function plateGeometry(w, h, depth, radius, bevel = Math.min(depth / 3, 0.02)) {
  const r = Math.max(0.001, Math.min(radius, w / 2 - bevel, h / 2 - bevel) - bevel);
  const geometry = new THREE.ExtrudeGeometry(roundedRect(w - 2 * bevel, h - 2 * bevel, r),
    { depth: depth - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 8 }).translate(0, 0, bevel);
  stickMap(geometry, w, h);
  return geometry;
}

function stickMap(geometry, w, h) {
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) uv.setXY(i, position.getX(i) / w + 0.5, position.getY(i) / h + 0.5);
}

/** Bryła obrotowa z osią w stronę patrzącego; profile – [promień, wysokość]. */
const turned = (profile, segments = 32) => new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(...p)), segments).rotateX(Math.PI / 2);

/** Teczka: tylna okładka z zakładką po lewej u góry; front w × h (pinezka w zerze) nakłada się osobno. */
export function folderBackGeometry(w, h) {
  const x = w / 2, top = PIN_DROP + 0.05, tab = top + 0.13, r = 0.05, s = new THREE.Shape();
  s.moveTo(-x, PIN_DROP - h);
  s.lineTo(x, PIN_DROP - h);
  s.lineTo(x, top - r); s.quadraticCurveTo(x, top, x - r, top);
  s.lineTo(-x + w * 0.46, top); s.lineTo(-x + w * 0.4, tab);
  s.lineTo(-x + r, tab); s.quadraticCurveTo(-x, tab, -x, tab - r);
  return new THREE.ShapeGeometry(s).translate(0, 0, 0.012);
}

/** Miękki cień: środek w zerze, rozmycie stałej szerokości niezależnie od rozmiaru. */
export function shadeGeometry(w, h, reach = 0.17) {
  const xs = [-w / 2 - reach, -w / 2 + reach, w / 2 - reach, w / 2 + reach], ys = [h / 2 + reach, h / 2 - reach, -h / 2 + reach, -h / 2 - reach];
  const at = [0, 0.41, 0.59, 1], position = [], uv = [], index = [];
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { position.push(xs[i], ys[j], 0); uv.push(at[i], 1 - at[j]); }
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { const a = j * 4 + i; index.push(a, a + 4, a + 1, a + 1, a + 4, a + 5); }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

/** Pas włóczki przez podane punkty; koniec można odsłaniać stopniowo (setDrawRange). */
export function yarnGeometry(points, radius) {
  const curve = new THREE.CatmullRomCurve3(points);
  const length = curve.getLength(), steps = Math.max(12, Math.ceil(length / 0.09));
  const geometry = new THREE.TubeGeometry(curve, steps, radius, 7);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * length / (radius * 7), uv.getY(i));
  return geometry;
}

/** Spinacz wsunięty na górną krawędź kartki (y = 0): duża pętla z przodu, mała z tyłu, a łuk między nimi wystaje nad papier. */
function clipGeometry() {
  const FRONT = 0.03, BACK = -0.09, points = [];
  const arc = (x, y, r, from, to, z0, z1) => {
    for (let i = 0; i <= 8; i++) { const k = i / 8, a = from + (to - from) * k; points.push(new THREE.Vector3(x + r * Math.cos(a), y + r * Math.sin(a), z0 + (z1 - z0) * k)); }
  };
  points.push(new THREE.Vector3(0.095, -0.12, FRONT));
  arc(0, -0.44, 0.095, 0, -Math.PI, FRONT, FRONT);
  arc(-0.018, 0.07, 0.077, Math.PI, 0, FRONT, BACK);
  arc(0.002, -0.34, 0.057, 0, -Math.PI, BACK, BACK);
  points.push(new THREE.Vector3(-0.055, -0.1, BACK));
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, "centripetal"), 140, 0.0145, 10);
}

/** Bryły używane wiele razy – jeden komplet na tablicę. */
export function createShapes() {
  const shackle = new THREE.CurvePath();
  shackle.add(new THREE.LineCurve3(new THREE.Vector3(-0.08, -0.02, 0), new THREE.Vector3(-0.08, 0.07, 0)));
  shackle.add(new THREE.QuadraticBezierCurve3(new THREE.Vector3(-0.08, 0.07, 0), new THREE.Vector3(-0.08, 0.16, 0), new THREE.Vector3(0, 0.16, 0)));
  shackle.add(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0.16, 0), new THREE.Vector3(0.08, 0.16, 0), new THREE.Vector3(0.08, 0.07, 0)));
  shackle.add(new THREE.LineCurve3(new THREE.Vector3(0.08, 0.07, 0), new THREE.Vector3(0.08, -0.02, 0)));
  return {
    pin: turned([[0, 0.012], [0.084, 0.012], [0.095, 0.022], [0.095, 0.036], [0.082, 0.05], [0.05, 0.062], [0.04, 0.09], [0.042, 0.13], [0.056, 0.165],
      [0.08, 0.185], [0.089, 0.205], [0.088, 0.226], [0.075, 0.243], [0.045, 0.252], [0, 0.254]]),
    tack: turned([[0.055, 0], [0.055, 0.03], [0.05, 0.048], [0.032, 0.062], [0, 0.068]], 24),
    loop: new THREE.TorusGeometry(0.052, 0.02, 8, 24),
    lockBody: plateGeometry(0.27, 0.21, 0.085, 0.045, 0.018),
    lockShackle: new THREE.TubeGeometry(shackle, 40, 0.021, 10),
    keyhole: new THREE.CircleGeometry(0.026, 20),
    keyslot: new THREE.PlaneGeometry(0.02, 0.06),
    screw: turned([[0.06, 0], [0.06, 0.012], [0.05, 0.026], [0.025, 0.034], [0, 0.036]], 28),
    slot: new THREE.PlaneGeometry(0.085, 0.014),
    ring: new THREE.TorusGeometry(1, 0.1, 10, 48),
    clip: clipGeometry(),
    coil: new THREE.TorusGeometry(0.095, 0.013, 8, 24).rotateY(Math.PI / 2),
    rod: new THREE.CylinderGeometry(1, 1, 1, 24, 1, true).rotateZ(Math.PI / 2),
    ball: new THREE.SphereGeometry(1, 24, 16),
    knob: turned([[0.1, 0], [0.13, 0.05], [0.12, 0.12], [0.075, 0.2], [0.068, 0.34], [0.09, 0.48], [0.15, 0.6], [0.19, 0.74], [0.185, 0.88], [0.13, 0.99], [0.06, 1.03], [0, 1.035]], 40),
  };
}

/** Okrągła przypinka: lekko wypukły front o promieniu r, tekstura rzutowana na wprost. */
export function badgeGeometry(r) {
  const profile = [];
  for (let i = 0; i <= 14; i++) { const k = i / 14; profile.push([r * Math.sin(k * Math.PI / 2), 0.05 + 0.1 * Math.cos(k * Math.PI / 2)]); }
  profile.push([r, 0]);
  const geometry = turned(profile.reverse(), 64);
  stickMap(geometry, 2 * r, 2 * r);
  return geometry;
}

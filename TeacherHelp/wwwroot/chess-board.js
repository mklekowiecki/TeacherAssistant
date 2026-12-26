// Szachy 3D – wygląd planszy i figur (kilka gotowych stylów), generowany w przeglądarce: bez plików graficznych,
// bez pobierania i bez licencji. Wierzch planszy (pola, intarsja, opis) to jedna płyta z jedną teksturą, a brzeg –
// profilowana listwa. Figury dostają materiał „lity”: wzór liczy się w bryle, jakby wycięto ją z jednego kawałka.
import * as THREE from "three";
import { COLORS } from "./chess-models.js";

/**
 * Gotowe style (plansza i, osobno, figury). pattern – wzór: słoje drewna, żyłki marmuru albo ziarno granitu.
 * light / dark – pola, frame – rama, grain – siła wzoru (mała: z daleka ma być widać kolor pola, nie słoje),
 * text – opis pól, white / black – materiał figur (jaśniejszy i ciemniejszy od pól, żeby figura nie zlewała się
 * z polem), gloss – połysk lakieru albo poleru (0..1).
 * Nowy styl = nowy wpis tutaj; zapisany w przeglądarce klucz, którego już nie ma, wraca do "wood".
 */
export const BOARD_STYLES = {
  wood: { label: "Dąb", pattern: "wood", light: [202, 170, 126], dark: [128, 88, 60], frame: [74, 46, 30], grain: 0.13,
    text: "#ecd6ae", white: [244, 224, 186], black: [50, 31, 23], gloss: 0.45 },
  walnut: { label: "Orzech", pattern: "wood", light: [184, 155, 120], dark: [98, 67, 49], frame: [52, 35, 26], grain: 0.12,
    text: "#e6c99c", white: [240, 214, 172], black: [38, 24, 18], gloss: 0.45 },
  ebony: { label: "Klon i heban", pattern: "wood", light: [214, 196, 162], dark: [84, 66, 56], frame: [44, 34, 29], grain: 0.1,
    text: "#ecdcb8", white: [246, 234, 208], black: [30, 24, 22], gloss: 0.6 },
  marble: { label: "Marmur zielony", pattern: "marble", light: [206, 204, 194], dark: [58, 92, 78], frame: [36, 52, 46], grain: 0.3,
    text: "#dfe4da", white: [240, 238, 230], black: [26, 48, 40], gloss: 0.9 },
  marbleBw: { label: "Marmur czarno-biały", pattern: "marble", light: [208, 206, 202], dark: [78, 78, 84], frame: [40, 40, 44],
    grain: 0.3, text: "#e4e2dc", white: [242, 240, 236], black: [28, 28, 32], gloss: 0.9 },
  granite: { label: "Granit", pattern: "granite", light: [188, 183, 176], dark: [96, 92, 92], frame: [58, 56, 58], grain: 0.17,
    text: "#e6e4df", white: [234, 229, 220], black: [44, 43, 46], gloss: 0.7 },
};
const styleKey = key => BOARD_STYLES[key] ? key : "wood";
const styleOf = key => BOARD_STYLES[styleKey(key)];

const PX = 224;              // pikseli na pole – 9 pól (8 + 2 × pół pola ramy) = 2016 px, ok. 22 MB w karcie graficznej
const SIZE = 9 * PX;
const TILE = 512;            // kafelek materiału, z którego wycinamy pola i listwy ramy
const UNIT = 2;              // tyle jednostek wzoru (1 = pole planszy) mieści się w kafelku

// ===== Szum wartości (value noise) – deterministyczny, żeby plansza wyglądała zawsze tak samo =====
export function noise2(seed) {
  const N = 256;
  const values = new Float32Array(N * N);
  let s = seed >>> 0;
  for (let i = 0; i < values.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; values[i] = s / 4294967296; }
  const smooth = t => t * t * (3 - 2 * t);
  // period – co ile się powtarza (potęga dwójki); potrzebne teksturze szumu, która ma się układać bez szwu.
  const value = (x, y, period) => {
    const m = period - 1;
    const xi = Math.floor(x), yi = Math.floor(y), fx = smooth(x - xi), fy = smooth(y - yi);
    const y0 = (yi & m) * N, y1 = ((yi + 1) & m) * N, x0 = xi & m, x1 = (xi + 1) & m;
    const a = values[y0 + x0], b = values[y0 + x1], c = values[y1 + x0], d = values[y1 + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  /** Suma oktaw, zawsze 0..1 (średnio 0,5). */
  return (x, y, octaves = 4, period = N) => {
    let sum = 0, amp = 0.5, f = 1, total = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * value(x * f, y * f, Math.min(N, period * f));
      total += amp; amp *= 0.5; f *= 2;
    }
    return sum / total;
  };
}

const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const smoothstep = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Jeden słój: powoli ciemnieje, potem szybko wraca do jasnego (jak drewno wczesne i późne). */
const ring = f => smoothstep(0, 0.8, f) * (1 - smoothstep(0.88, 1, f));

// Kafelek materiału: drewno – słoje wzdłuż osi X; marmur – rzadkie, przerywane żyłki; granit – drobne ziarno.
// Wzór tylko lekko zmienia jasność: kolor pola ma być widoczny pierwszy, rysunek materiału dopiero z bliska.
export function materialTile(style, base, seed, width = TILE, height = width) {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(width, height);
  const fbm = noise2(seed);
  const { pattern, grain: strength } = styleOf(style);
  const q = UNIT / TILE;
  // Na ciemnym kamieniu żyłki i ziarna są jaśniejsze od tła, na jasnym – ciemniejsze.
  const sign = pattern !== "wood" && base[0] + base[1] + base[2] < 384 ? 1.6 : -1;
  for (let py = 0; py < height; py++)
    for (let px = 0; px < width; px++) {
      const x = px * q, y = py * q;
      let k;
      if (pattern === "wood") {
        const t = y * 9 + fbm(x * 0.3, y * 1.1, 2) * 3.2; // prawie proste słoje – pofalowane robią z planszy zebrę
        const fibre = fbm(x * 2.2, y * 70, 2) - 0.5;
        const pore = smoothstep(0.7, 0.86, fbm(x * 6 + 40, y * 60 + 9, 1)) * ring(t - Math.floor(t));
        const tone = fbm(x * 0.7 + 7, y * 1.1 + 3, 2) - 0.5;
        k = 1 - strength * ring(t - Math.floor(t)) * (0.55 + 0.9 * tone) - strength * 0.4 * pore + 0.14 * fibre + 0.12 * tone;
      } else if (pattern === "granite") {
        const speck = smoothstep(0.56, 0.8, fbm(x * 72, y * 72, 2));
        const spark = smoothstep(0.6, 0.85, fbm(x * 60 + 90, y * 60 + 17, 2));
        k = 1 + strength * (sign * speck * 0.8 - sign * spark * 0.5) + 0.12 * (fbm(x * 1.6, y * 1.6, 3) - 0.5);
      } else {
        const warp = fbm(x * 1.1, y * 1.1, 5);
        const line = 1 - Math.abs(Math.sin((x * 0.8 + y * 1.3) * 1.5 + warp * 8));
        const broken = smoothstep(0.45, 0.68, fbm(x * 1.5 + 31, y * 1.5 + 57, 3));
        const cloud = fbm(x * 0.9 + 11, y * 0.9 + 5, 4) - 0.5;
        k = 1 + sign * strength * (line ** 14 * 0.9 + line ** 4 * 0.25) * broken + 0.22 * cloud;
      }
      const i = (py * width + px) * 4;
      img.data[i] = base[0] * k; // tablica sama przycina do 0..255
      img.data[i + 1] = base[1] * k;
      img.data[i + 2] = base[2] * k;
      img.data[i + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Próbka stylu do okna wyboru: jasne i ciemne pole obok siebie; figury – z połyskiem, jak na wałku. */
export function swatch(style, kind = "board") {
  const p = styleOf(style);
  const canvas = Object.assign(document.createElement("canvas"), { width: 96, height: 48 });
  const ctx = canvas.getContext("2d");
  const [a, b] = kind === "pieces" ? [p.white, p.black] : [p.light, p.dark];
  ctx.drawImage(materialTile(style, a, 11, 128), 0, 0, 48, 48);
  ctx.drawImage(materialTile(style, b, 23, 128), 48, 0, 48, 48);
  if (kind === "pieces")
    for (const x of [0, 48]) {
      const shine = ctx.createLinearGradient(x, 0, x + 48, 0);
      shine.addColorStop(0, "rgba(0,0,0,.35)");
      shine.addColorStop(0.3, "rgba(255,255,255,.3)");
      shine.addColorStop(0.5, "rgba(255,255,255,0)");
      shine.addColorStop(1, "rgba(0,0,0,.45)");
      ctx.fillStyle = shine;
      ctx.fillRect(x, 0, 48, 48);
    }
  return canvas;
}

// ===== Figury: materiał lity =====
// STL nie ma współrzędnych tekstury, a rzut 2D zostawia szwy i smugi na zaokrągleniach. Dlatego wzór liczy karta
// graficzna z położenia punktu w bryle – jak w figurze wytoczonej z jednego klocka. Szum bierze z małej tekstury
// (z mipmapami), więc z daleka drobny rysunek sam się wygładza zamiast migotać.
let noiseTexture = null;
function solidNoise() {
  if (noiseTexture) return noiseTexture;
  const N = 256;
  const data = new Uint8Array(N * N * 2);
  const soft = noise2(5), fine = noise2(91);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 2;
      data[i] = 255 * soft(x / N * 8, y / N * 8, 4, 8);         // R – łagodne chmury
      data[i + 1] = 255 * fine(x / N * 64, y / N * 64, 2, 64);  // G – drobne ziarno
    }
  noiseTexture = new THREE.DataTexture(data, N, N, THREE.RGFormat);
  noiseTexture.wrapS = noiseTexture.wrapT = THREE.RepeatWrapping;
  noiseTexture.magFilter = THREE.LinearFilter;
  noiseTexture.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTexture.generateMipmaps = true;
  noiseTexture.needsUpdate = true;
  return noiseTexture;
}

// p – punkt figury w polach planszy (y w górę figury), grain – siła wzoru, veins – kolor żyłek (kamień).
const SOLID_GLSL = {
  wood: /* glsl */`
    float warp = texture2D(solidNoise, vec2(p.y * .16, (p.x + p.z) * .12)).r - .5;
    float r = length(p.xz + vec2(1.3, .75)) * 11. + warp * 3.;
    float f = fract(r);
    float late = smoothstep(0., .8, f) * (1. - smoothstep(.88, 1., f)) * (1. - smoothstep(.3, 1., fwidth(r)));
    float fibre = texture2D(solidNoise, vec2(p.x * .9 + p.z * 1.3, p.y * .07)).g - .5;
    c *= 1. - solidGrain * late + .22 * fibre + .2 * warp;`,
  marble: /* glsl */`
    float n = (texture2D(solidNoise, p.xy * .16).r + texture2D(solidNoise, p.zy * .16 + .37).r + texture2D(solidNoise, p.xz * .16 + .71).r) / 3.;
    float broken = texture2D(solidNoise, p.zy * .22 + p.x * .2 + .13).r;
    float line = 1. - abs(sin(dot(p, vec3(1.5, 2.2, 1.1)) + n * 13.));
    float vein = (pow(line, 14.) * .9 + pow(line, 4.) * .3) * smoothstep(.42, .62, broken);
    c = mix(c, solidVeins, clamp(solidGrain * 2.2 * vein, 0., 1.)) * (1. + .3 * (n - .5));`,
  granite: /* glsl */`
    float g = (texture2D(solidNoise, p.xy * .42).g + texture2D(solidNoise, p.zy * .42 + .37).g + texture2D(solidNoise, p.xz * .42 + .71).g) / 3.;
    c = mix(c, solidVeins, solidGrain * smoothstep(.52, .68, g)) * (1. + solidGrain * .8 * smoothstep(.5, .34, g));`,
};

/**
 * Wygląd materiału figury (z pieceMaterial): styl z BOARD_STYLES albo null – gładki kolor.
 * Materiał jest ten sam dla zwykłej siatki i InstancedMesh.
 */
export function paintPiece(material, style, color) {
  const p = style ? styleOf(style) : null;
  const gloss = p ? p.gloss : 0.4;
  material.roughness = 0.52 - 0.26 * gloss;
  material.userData.coat = 0.25 + 0.6 * gloss; // lakier – włącza go i wyłącza widok (createView → setEffects)
  material.clearcoatRoughness = 0.3 - 0.2 * gloss;
  // Te same obiekty przez całe życie materiału: three.js po powrocie do wcześniejszego wzoru używa starego programu
  // i nie woła onBeforeCompile – nowe wartości muszą więc trafić do uniformów, które już ma.
  const solid = material.userData.solid ??= { solidNoise: { value: solidNoise() }, solidGrain: { value: 0 }, solidVeins: { value: new THREE.Color() } };
  if (!p) {
    material.color.setHex(COLORS[color]);
    material.onBeforeCompile = shader => { Object.assign(shader.uniforms, solid); };
    material.customProgramCacheKey = () => "plain";
  } else {
    const [r, g, b] = p[color];
    material.color.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
    const dark = r + g + b < 384;
    solid.solidGrain.value = p.grain * (dark ? 0.8 : 1.1);
    solid.solidVeins.value.setRGB(...(dark ? [0.74, 0.76, 0.72] : [r / 255 * 0.52, g / 255 * 0.53, b / 255 * 0.55]), THREE.SRGBColorSpace);
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, solid);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vSolid;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          float solidScale = length(modelMatrix[0].xyz);
          #ifdef USE_INSTANCING
            solidScale *= length(instanceMatrix[0].xyz);
          #endif
          vSolid = position * solidScale;`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
          varying vec3 vSolid;
          uniform sampler2D solidNoise;
          uniform float solidGrain;
          uniform vec3 solidVeins;
          vec3 solidColor(vec3 c, vec3 p) {${SOLID_GLSL[p.pattern]}
            return c;
          }`)
        .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = solidColor(diffuseColor.rgb, vSolid);");
    };
    material.customProgramCacheKey = () => `solid-${p.pattern}`;
  }
  material.needsUpdate = true;
}

// ===== Plansza =====

/** Tekstura wierzchu: rama z narożnikami na ucios, jasna żyłka intarsji, 64 pola i opis a–h, 1–8. */
function boardTexture(style, renderer, frameTile) {
  const p = styleOf(style);
  const canvas = Object.assign(document.createElement("canvas"), { width: SIZE, height: SIZE });
  const ctx = canvas.getContext("2d");
  const tiles = { light: materialTile(style, p.light, 11), dark: materialTile(style, p.dark, 23) };
  let rnd = 7;
  const random = () => { rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; return rnd / 0x7fffffff; };
  const m = PX / 2;
  const c = SIZE / 2;

  // Rama: cztery listwy (trapezy), słoje biegną wzdłuż każdej, narożniki schodzą się pod kątem 45°.
  for (let side = 0; side < 4; side++) {
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(side * Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(-c, -c); ctx.lineTo(c, -c); ctx.lineTo(c - m, -c + m); ctx.lineTo(-c + m, -c + m); ctx.closePath();
    ctx.clip();
    ctx.drawImage(frameTile, -c, -c, SIZE / 2, m);
    ctx.scale(-1, 1);
    ctx.drawImage(frameTile, -c, -c, SIZE / 2, m);
    ctx.restore();
  }
  ctx.strokeStyle = "rgba(0,0,0,.35)";
  ctx.lineWidth = 1.5;
  for (const [x, y] of [[0, 0], [SIZE, 0], [0, SIZE], [SIZE, SIZE]]) {
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x ? SIZE - m : m, y ? SIZE - m : m); ctx.stroke();
  }

  // Pola: każde z innego miejsca kafelka (czasem odbite), słoje wszystkich w tę samą stronę – jak na prawdziwej
  // szachownicy z forniru. Pola różnią się odrobinę odcieniem, więc nie wyglądają jak powielone.
  for (let f = 0; f < 8; f++)
    for (let r = 0; r < 8; r++) {
      const light = (f + r) % 2 === 1;
      const x = m + f * PX, y = m + (7 - r) * PX;
      const sx = random() * (TILE - PX), sy = random() * (TILE - PX);
      ctx.save();
      ctx.translate(x + PX / 2, y + PX / 2);
      ctx.rotate(Math.PI / 2);
      ctx.scale(random() < 0.5 ? -1 : 1, random() < 0.5 ? -1 : 1);
      ctx.drawImage(light ? tiles.light : tiles.dark, sx, sy, PX, PX, -PX / 2, -PX / 2, PX, PX);
      const tone = random() - 0.5;
      ctx.fillStyle = tone < 0 ? `rgba(0,0,0,${-tone * 0.13})` : `rgba(255,255,255,${tone * 0.09})`;
      ctx.fillRect(-PX / 2, -PX / 2, PX, PX);
      ctx.restore();
    }
  // Fugi: cienka ciemna rysa z jasną krawędzią obok – pola wyglądają na osobne płytki.
  for (let i = 0; i <= 8; i++)
    for (const [shift, width, stroke] of [[1.5, 1.5, "rgba(255,255,255,.10)"], [0, 1.8, "rgba(0,0,0,.42)"]]) {
      const a = m + i * PX + shift;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(a, m); ctx.lineTo(a, SIZE - m); ctx.moveTo(m, a); ctx.lineTo(SIZE - m, a); ctx.stroke();
    }
  // Żyłka intarsji wokół pola gry: jasna, z ciemnym brzegiem po obu stronach.
  const inlay = (offset, width, stroke) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.strokeRect(m - offset, m - offset, 8 * PX + 2 * offset, 8 * PX + 2 * offset);
  };
  inlay(8, 16, "rgba(0,0,0,.55)");
  inlay(9, 6, `rgb(${p.light.map(v => Math.round(v * 0.86)).join(",")})`);

  // Opis pól: litery przy obu brzegach, cyfry po bokach (dla czarnych obrócone, żeby dało się je czytać z drugiej strony).
  ctx.fillStyle = p.text;
  ctx.globalAlpha = 0.88;
  ctx.font = `600 ${Math.round(PX * 0.27)}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const text = (t, x, y, flip) => { ctx.save(); ctx.translate(x, y); if (flip) ctx.rotate(Math.PI); ctx.fillText(t, 0, 0); ctx.restore(); };
  const edge = m * 0.45; // środek napisu – między żyłką a krawędzią
  for (let i = 0; i < 8; i++) {
    const at = m + PX * (i + 0.5);
    text(String.fromCharCode(97 + i), at, SIZE - edge, false);
    text(String.fromCharCode(97 + i), at, edge, true);
    text(String(8 - i), edge, at, false);
    text(String(8 - i), SIZE - edge, at, true);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Filtrowanie anizotropowe – plansza oglądana pod kątem nie rozmywa się w oddali (tani koszt, duża różnica).
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

/** Wysokość planszy: tak głęboko pod polami leży blat stołu. */
export const BOARD_HEIGHT = 0.42;
// Przekrój brzegu planszy od wierzchu do stołu: [odległość od środka, wysokość]; null – ostra krawędź.
const PROFILE = [[4.5, 0], [4.54, -0.008], [4.572, -0.03], [4.585, -0.065], null, [4.585, -0.065], [4.585, -0.19], null,
  [4.585, -0.19], [4.61, -0.2], [4.625, -0.235], [4.66, -0.275], [4.71, -0.3], [4.735, -0.325], null,
  [4.735, -0.325], [4.735, -BOARD_HEIGHT]];

/** Profilowana listwa dookoła planszy (cztery boki, narożniki na ucios) – jedna siatka. */
function edgeGeometry() {
  const position = [], uv = [], index = [];
  const strips = [[]];
  for (const point of PROFILE) point ? strips.at(-1).push(point) : strips.push([]);
  for (let side = 0; side < 4; side++) {
    const cos = Math.round(Math.cos(side * Math.PI / 2)), sin = Math.round(Math.sin(side * Math.PI / 2));
    for (const strip of strips)
      strip.forEach(([d, y], i) => {
        const first = position.length / 3;
        for (const s of [-d, d]) {
          position.push(s * cos + d * sin, y, -s * sin + d * cos);
          uv.push(s / 4.5, (d - y) * 2);
        }
        if (i) index.push(first - 2, first, first - 1, first - 1, first, first + 1);
      });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Biały krąg gasnący ku brzegom: przezroczystość blatu i cieni pod figurami. */
function fadeTexture(stops) {
  const canvas = Object.assign(document.createElement("canvas"), { width: 256, height: 256 });
  const ctx = canvas.getContext("2d");
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [at, v] of stops) g.addColorStop(at, `rgb(${v},${v},${v})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Miękkie przyciemnienie pola tuż pod figurą (tam dociera mało światła) – bez niego figura „wisi” nad planszą.
 * Jedno wywołanie rysowania na wszystkie figury: set(i, pozycja, szerokość podstawy), na końcu commit(liczba).
 */
export function createContactShadows(capacity) {
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
    color: 0x000000, alphaMap: fadeTexture([[0, 200], [0.5, 170], [0.62, 95], [0.8, 28], [1, 0]]),
    transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false,
  }), capacity);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2; // nad podświetleniem pola
  mesh.count = 0;
  const matrix = new THREE.Matrix4();
  mesh.set = (i, position, width) => {
    const s = width * 1.6 * Math.max(0, 1 - position.y); // figura w locie traci styk z planszą
    mesh.setMatrixAt(i, matrix.makeScale(s, 1, s).setPosition(position.x, 0.012, position.z));
  };
  mesh.commit = count => { mesh.count = count; mesh.instanceMatrix.needsUpdate = true; };
  return mesh;
}

/**
 * Plansza do sceny: płyta 9 × 9 z teksturą (wierzch na wysokości 0 – na nim stoją figury), profilowany brzeg
 * i blat stołu, który gaśnie w tle strony. setStyle zmienia wygląd bez przebudowy sceny.
 */
export function createBoardMesh(renderer, style = "wood") {
  const group = new THREE.Group();
  const top = new THREE.Mesh(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), new THREE.MeshPhysicalMaterial());
  const edge = new THREE.Mesh(edgeGeometry(), new THREE.MeshPhysicalMaterial());
  const table = new THREE.Mesh(new THREE.CircleGeometry(17, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({
    color: 0x2b2826, roughness: 0.7, transparent: true, dithering: true,
    alphaMap: fadeTexture([[0, 255], [0.35, 235], [0.6, 120], [0.85, 20], [1, 0]]),
  }));
  table.position.y = -BOARD_HEIGHT;
  table.renderOrder = -1;
  edge.castShadow = true;
  top.receiveShadow = edge.receiveShadow = table.receiveShadow = true;
  group.add(top, edge, table);
  let shown = null;
  group.setStyle = s => {
    const next = styleKey(s);
    if (next === shown) return next; // tekstura 2016 px – nie generujemy jej drugi raz bez potrzeby
    shown = next;
    const p = BOARD_STYLES[next];
    const frame = materialTile(next, p.frame, 37, TILE, PX / 2);
    const side = new THREE.CanvasTexture(frame);
    side.colorSpace = THREE.SRGBColorSpace;
    side.wrapS = side.wrapT = THREE.MirroredRepeatWrapping;
    side.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    for (const [mesh, map] of [[top, boardTexture(next, renderer, frame)], [edge, side]]) {
      const material = mesh.material;
      material.map?.dispose();
      material.map = map;
      // Pola bardziej matowe niż figury – lustrzany odblask na planszy utrudniałby czytanie pozycji.
      material.roughness = 0.62 - 0.22 * p.gloss;
      material.userData.coat = 0.12 + 0.3 * p.gloss;
      material.clearcoatRoughness = 0.35 - 0.2 * p.gloss;
      material.needsUpdate = true;
    }
    return next;
  };
  group.setStyle(style);
  return group;
}

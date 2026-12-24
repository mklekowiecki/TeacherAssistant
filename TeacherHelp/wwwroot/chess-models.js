// Szachy 3D – wspólny kod konfiguratora (panel nauczyciela) i gry (/szachy): wczytanie modeli STL zestawu,
// ustawienie ich na planszy (oś Z do góry → Y do góry, środek podstawy w zerze) i wspólna skala zestawu.
// Strona musi mieć mapę importów z "three" → lib/three/three.module.js (patrz lib/README.md).
import * as THREE from "three";
import { STLLoader } from "./lib/three/addons/STLLoader.js";

export { THREE };

export const PIECE_TYPES = ["pawn", "rook", "knight", "bishop", "queen", "king"];
export const PIECE_NAMES = { pawn: "Pion", rook: "Wieża", knight: "Skoczek", bishop: "Goniec", queen: "Hetman", king: "Król" };
// Litery figur jak w chess.js.
export const PIECE_LETTERS = { pawn: "p", rook: "r", knight: "n", bishop: "b", queen: "q", king: "k" };
export const LETTER_TYPES = Object.fromEntries(Object.entries(PIECE_LETTERS).map(([t, l]) => [l, t]));

// Dwa stałe kolory figur i pól planszy.
export const COLORS = { white: 0xf1e6cf, black: 0x34363d, light: 0xe9d6b0, dark: 0x8b6544, frame: 0x4a3222 };

/** Bok pola planszy w jednostkach sceny. */
export const SQUARE = 1;
/** Typowa (środkowa) podstawa w zestawie zajmuje taką część pola – najszersze figury wychodzą wtedy ok. 0,75–0,85 pola. */
const MEDIAN_FOOTPRINT = 0.66;
/** Figura szersza niż taka część pola wystaje na sąsiednie pola – konfigurator ostrzega. */
export const MAX_FOOTPRINT = 0.98;

const loader = new STLLoader();
const cache = new Map(); // adres modelu (z wersją zestawu) → Promise<BufferGeometry>

/**
 * Adres modelu figury; ?v= z chwilą wgrania TEJ figury – podmieniony model nie przyjdzie z pamięci podręcznej,
 * a zmiana autorów, skali czy nazwy zestawu nie każe pobierać i przeliczać modeli od nowa (przy 20 MB na figurę
 * i wolnym łączu to robi różnicę). Zestawy sprzed tej zmiany nie mają daty – wtedy stała wersja.
 */
export const pieceUrl = (set, type, color = "white") => {
  const black = ownBlack(set, type, color);
  return `api/chess/sets/${set.id}/${black ? "black/" : ""}${type}.stl?v=${encodeURIComponent(pieceInfo(set, type, color)?.uploaded ?? "0")}`;
};

/** Kolory figur w kolejności: white, black. */
export const PIECE_COLORS = ["white", "black"];
/** Czy ta czarna figura ma własny model (zestaw z osobnymi figurami czarnych); bez niego wygląda jak biała. */
const ownBlack = (set, type, color) => color === "black" && !!set.separateBlack && !!set.blackPieces?.[type]?.file;
/** Opis figury (plik, autorzy, skala), która naprawdę stoi na planszy w danym kolorze. */
export const pieceInfo = (set, type, color) => ownBlack(set, type, color) ? set.blackPieces[type] : set.pieces[type];
/** Czy zestaw ma choć jedną osobną figurę czarnych. */
export const hasOwnBlack = set => PIECE_TYPES.some(t => ownBlack(set, t, "black"));
/** Autorzy wszystkich figur zestawu, bez powtórzeń. */
export const setAuthors = set =>
  [...new Set(PIECE_COLORS.flatMap(c => PIECE_TYPES.flatMap(t => pieceInfo(set, t, c)?.authors ?? [])))];

/**
 * Model gotowy do postawienia na polu: STL ma oś Z do góry (jak w drukarkach 3D), scena – Y.
 * Środek podstawy trafia w (0, 0, 0), więc figura stoi na planszy niezależnie od tego, gdzie leżała w pliku.
 */
export function prepare(geometry) {
  geometry.rotateX(-Math.PI / 2);
  // Normalne liczymy sami – wiele programów zapisuje w STL zera albo bzdury, a wtedy figura wychodzi czarna.
  geometry.deleteAttribute("normal");
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  const b = geometry.boundingBox;
  geometry.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  addBoxUVs(geometry);
  return geometry;
}

/**
 * Współrzędne tekstury (STL ich nie ma) – rzut na sześcian, liczony raz przy wczytaniu, więc rysowanie nic
 * nie kosztuje. Każdy trójkąt bierze teksturę z kierunku, w który najbardziej patrzy; na bokach U biegnie
 * w górę figury (słoje drewna wzdłuż figury). Cała figura mieści się w jednym kafelku (0..1), bez powtórzeń.
 * Na zaokrągleniach bywa widoczny szew – cena za zerowy koszt rysowania.
 */
function addBoxUVs(geometry) {
  const pos = geometry.attributes.position;
  const b = geometry.boundingBox;
  const size = b.getSize(new THREE.Vector3());
  const d = Math.max(size.x, size.y, size.z) || 1;
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3(), b2 = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  const nx = v => (v.x - b.min.x) / d, ny = v => (v.y - b.min.y) / d, nz = v => (v.z - b.min.z) / d;
  for (let i = 0; i + 2 < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b2.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    n.subVectors(c, b2).cross(a.clone().sub(b2));
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    [a, b2, c].forEach((v, k) => {
      const j = (i + k) * 2;
      if (ay >= ax && ay >= az) { uv[j] = nx(v); uv[j + 1] = nz(v); }       // góra / spód
      else if (ax >= az) { uv[j] = ny(v); uv[j + 1] = nz(v); }               // boki lewo / prawo
      else { uv[j] = ny(v); uv[j + 1] = nx(v); }                             // przód / tył
    });
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

export function loadGeometry(url) {
  if (!cache.has(url)) {
    const promise = fetch(url)
      .then(res => { if (!res.ok) throw new Error(`Nie udało się pobrać modelu (${res.status}).`); return res.arrayBuffer(); })
      .then(data => prepare(loader.parse(data)));
    promise.catch(() => cache.delete(url));
    cache.set(url, promise);
  }
  return cache.get(url);
}

/**
 * Modele figur zestawu: { white: { typ: BufferGeometry }, black: { … } } (brakujące i uszkodzone pomijane).
 * Czarna figura bez własnego modelu to ten sam obiekt co biała – nic nie pobiera się dwa razy.
 */
export async function loadSet(set) {
  const load = async color => Object.fromEntries((await Promise.all(
    PIECE_TYPES.filter(t => pieceInfo(set, t, color)?.file).map(async t => {
      try { return [t, await loadGeometry(pieceUrl(set, t, color))]; }
      catch (e) { console.warn(`Model ${t} (${color}):`, e); return null; }
    }))).filter(Boolean));
  const [white, black] = await Promise.all(PIECE_COLORS.map(load));
  return { white, black };
}

/** Szerokość podstawy modelu w jego własnych jednostkach (bez skali). */
const modelWidth = geometry => {
  const size = geometry.boundingBox.getSize(new THREE.Vector3());
  return Math.max(size.x, size.z);
};

const median = values => {
  const v = [...values].sort((a, b) => a - b), mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
};

/**
 * Skala każdej figury ({ white: { typ: skala }, black: { … } }): jedna wspólna dla koloru, pomnożona przez korektę figury z konfiguratora.
 * Wspólną skalę wyznacza mediana szerokości modeli PRZED korektą – dzięki temu korekta zmienia tylko swoją
 * figurę (pozostałe stoją w miejscu), a jedna figura w innych jednostkach nie psuje skali reszty.
 * Proporcje między figurami zostają takie, jak zrobili je uczniowie.
 * Osobne figury czarnych mają własną wspólną skalę (mogą być w innych jednostkach niż białe): są tak szerokie,
 * jak białe tych samych typów – dzięki temu także pojedyncze czarne modele pasują do reszty.
 */
export function pieceScales(set, geometries) {
  const footprint = SQUARE * MEDIAN_FOOTPRINT;
  const baseFor = (models, size) => models.length ? size / Math.max(median(models.map(modelWidth)), 1e-9) : 1;
  const whiteBase = baseFor(Object.values(geometries.white), footprint);
  const own = Object.keys(geometries.black).filter(t => ownBlack(set, t, "black"));
  const paired = own.length > 0 && own.every(t => geometries.white[t]);
  const blackBase = baseFor(own.map(t => geometries.black[t]),
    paired ? whiteBase * median(own.map(t => modelWidth(geometries.white[t]))) : footprint);
  const scalesOf = color => Object.fromEntries(Object.keys(geometries[color]).map(t =>
    [t, (ownBlack(set, t, color) ? blackBase : whiteBase) * (pieceInfo(set, t, color)?.scale ?? 1)]));
  return { white: scalesOf("white"), black: scalesOf("black") };
}

/** Figury jednego koloru, których podstawa wychodzi poza pole: { typ: szerokość w polach }. */
export function oversizedPieces(geometries, scales) {
  return Object.fromEntries(Object.keys(geometries)
    .map(t => [t, modelWidth(geometries[t]) * scales[t] / SQUARE])
    .filter(([, w]) => w > MAX_FOOTPRINT));
}

export const pieceMaterial = color => new THREE.MeshLambertMaterial({ color: COLORS[color] });

/**
 * Renderer oszczędny dla tablic interaktywnych: gęstość pikseli najwyżej 1,5 (na ekranie 4K różnicy z daleka
 * nie widać, a pikseli do policzenia jest dużo mniej), bez cieni. Rysuje tylko na żądanie (requestRender).
 */
export function createView(canvas, { background = null, onResize = null } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: background === null });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  const scene = new THREE.Scene();
  if (background !== null) scene.background = new THREE.Color(background);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x60584c, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(3, 8, 5);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);

  let pending = false;
  const view = {
    renderer, scene, camera,
    requestRender() {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; renderer.render(scene, camera); });
    },
    resize() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      onResize?.(w / h);
      view.requestRender();
    },
    dispose() { observer.disconnect(); renderer.dispose(); },
  };
  const observer = new ResizeObserver(() => view.resize());
  observer.observe(canvas);
  view.resize();
  return view;
}

/** Pole planszy (płaska płytka) o środku w (x, 0, z); jasne albo ciemne. */
export function squareMesh(x, z, light, height = 0.08) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(SQUARE, height, SQUARE),
    new THREE.MeshLambertMaterial({ color: light ? COLORS.light : COLORS.dark }));
  mesh.position.set(x, -height / 2, z);
  return mesh;
}

/** Figura jako osobny obiekt (podgląd, ekran twórców); czarne są obrócone przodem do białych. */
export function pieceMesh(geometry, scale, color) {
  const mesh = new THREE.Mesh(geometry, pieceMaterial(color));
  mesh.scale.setScalar(scale);
  if (color === "black") mesh.rotation.y = Math.PI;
  return mesh;
}

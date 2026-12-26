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
  smoothNormals(geometry);
  geometry.computeBoundingBox();
  const b = geometry.boundingBox;
  geometry.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Ściany nachylone do siebie mniej niż o tyle stopni to jedna gładka powierzchnia, bardziej – ostra krawędź. */
const CREASE_ANGLE = 40;

/**
 * Wygładzone cieniowanie: STL zapisuje bryłę jako osobne trójkąty, więc walec z 20 boków błyszczy jak kryształ.
 * Uśredniamy normalne ścian schodzących się w wierzchołku (z wagą kąta), ale tylko prawie równoległych – krawędzie
 * sześcianów i podstaw zostają ostre. Kształt modelu się nie zmienia. Liczone raz, przy wczytaniu.
 */
export function smoothNormals(geometry) {
  const pos = geometry.attributes.position.array;
  const corners = pos.length / 3;
  const faces = corners / 3;

  // Normalna ściany i kąt trójkąta przy każdym rogu.
  const faceNormal = new Float32Array(faces * 3);
  const angle = new Float32Array(corners);
  const e = new Float64Array(9); // krawędzie: AB, BC, CA
  for (let f = 0; f < faces; f++) {
    const o = f * 9;
    for (let k = 0; k < 9; k++) e[k] = pos[o + (k + 3) % 9] - pos[o + k];
    const x = e[1] * e[5] - e[2] * e[4], y = e[2] * e[3] - e[0] * e[5], z = e[0] * e[4] - e[1] * e[3];
    const len = Math.hypot(x, y, z);
    if (!(len > 0)) continue; // trójkąt bez pola – zerowa normalna i waga
    faceNormal[f * 3] = x / len; faceNormal[f * 3 + 1] = y / len; faceNormal[f * 3 + 2] = z / len;
    for (let k = 0; k < 3; k++) {
      const u = k * 3, v = (k + 2) % 3 * 3; // krawędź wychodząca z rogu i wchodząca do niego
      const dot = -(e[u] * e[v] + e[u + 1] * e[v + 1] + e[u + 2] * e[v + 2]);
      angle[f * 3 + k] = Math.atan2(len, dot);
    }
  }

  // Sklejanie rogów o tym samym położeniu (tablica mieszająca na liczbach – napisy przy 900 tys. rogów trwałyby sekundy).
  // Siatka 1/100 000 rozmiaru modelu wyrównuje błędy zaokrągleń z eksportu.
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const step = Math.max(max.x - min.x, max.y - min.y, max.z - min.z) / 100000 || 1;
  let size = 1;
  while (size < corners * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const key = new Int32Array(corners * 3);
  const vertex = new Int32Array(corners); // róg → pierwszy róg w tym samym miejscu
  const next = new Int32Array(corners).fill(-1); // lista rogów w tym samym miejscu
  const count = new Int32Array(corners);
  for (let i = 0; i < corners; i++) {
    const a = key[i * 3] = Math.round((pos[i * 3] - min.x) / step);
    const b = key[i * 3 + 1] = Math.round((pos[i * 3 + 1] - min.y) / step);
    const c = key[i * 3 + 2] = Math.round((pos[i * 3 + 2] - min.z) / step);
    let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791);
    h = (h ^ h >>> 15) & size - 1;
    for (;;) {
      const j = table[h];
      if (j < 0) { table[h] = vertex[i] = i; break; }
      if (key[j * 3] === a && key[j * 3 + 1] === b && key[j * 3 + 2] === c) {
        vertex[i] = j;
        next[i] = next[j];
        next[j] = i;
        break;
      }
      h = h + 1 & size - 1;
    }
    count[vertex[i]]++;
  }

  const normal = new Float32Array(corners * 3);
  const limit = Math.cos(THREE.MathUtils.degToRad(CREASE_ANGLE));
  for (let i = 0; i < corners; i++) {
    const f = Math.floor(i / 3) * 3;
    const fx = faceNormal[f], fy = faceNormal[f + 1], fz = faceNormal[f + 2];
    let x = 0, y = 0, z = 0;
    // Wachlarz setek trójkątów w jednym punkcie to zwykle środek płaskiego denka – zostaje płaski.
    if (count[vertex[i]] <= 512)
      for (let j = vertex[i]; j >= 0; j = next[j]) {
        const g = Math.floor(j / 3) * 3;
        const nx = faceNormal[g], ny = faceNormal[g + 1], nz = faceNormal[g + 2];
        if (nx * fx + ny * fy + nz * fz < limit) continue;
        x += nx * angle[j]; y += ny * angle[j]; z += nz * angle[j];
      }
    const len = Math.hypot(x, y, z);
    normal[i * 3] = len > 0 ? x / len : fx;
    normal[i * 3 + 1] = len > 0 ? y / len : fy;
    normal[i * 3 + 2] = len > 0 ? z / len : fz;
  }
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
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
export const modelWidth = geometry => {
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

/** Materiał figury: lakierowany albo polerowany; kolor i wzór ustawia paintPiece (chess-board.js). */
export const pieceMaterial = color => new THREE.MeshPhysicalMaterial({ color: COLORS[color], roughness: 0.42, clearcoatRoughness: 0.2,
  userData: { coat: 0.5 } });

/**
 * Otoczenie, które odbija się w lakierze: ciemny pokój z dużymi lampami studyjnymi. To podłużne odblaski na bokach
 * figur pokazują ich kształt – zwłaszcza czarnych. Symetryczne względem środka planszy, więc obaj gracze widzą to samo.
 */
function studioEnvironment(renderer) {
  const studio = new THREE.Scene();
  const box = new THREE.BoxGeometry();
  const materials = [];
  const add = (color, power, size, position) => {
    const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide });
    materials.push(material);
    const mesh = new THREE.Mesh(box, material);
    mesh.scale.set(...size);
    mesh.position.set(...position);
    studio.add(mesh);
  };
  add(0x59524a, 0.5, [30, 16, 30], [0, 6, 0]);                     // ściany pokoju
  add(0x14110f, 0.5, [11, 0.2, 29], [0, 13.6, 0]);                 // ciemny środek sufitu
  add(0x2a211a, 0.6, [29, 0.2, 29], [0, -1.8, 0]);                 // ciemna podłoga
  add(0xa08c74, 0.9, [11, 0.2, 11], [0, -1.6, 0]);                 // światło odbite od planszy – rozjaśnia spody figur
  // Lampy pod sufitem po bokach, a nie pośrodku – w widoku z góry odbiłyby się wprost w kamerę i plansza by zszarzała.
  for (const x of [-9, 9]) add(0xfff3e0, 8, [4.5, 0.2, 13], [x, 13, 0]);
  add(0xffe6c4, 9, [0.2, 7, 5], [-13, 6, 0]);                      // ciepłe okno z lewej
  add(0xcfe0ff, 5, [0.2, 7, 5], [13, 6, 0]);                       // chłodne z prawej
  for (const z of [-13, 13]) add(0xfff1dd, 4, [12, 2.2, 0.2], [0, 8, z]); // pasy za plecami graczy
  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(studio, 0.02);
  generator.dispose();
  box.dispose();
  for (const material of materials) material.dispose();
  return target;
}

/** Lampa z przodu, z lewej – ekran twórców i podgląd zestawu (figury ogląda się tam tylko od przodu). */
export const FRONT_LIGHT = [-6, 9, 6.5];

/**
 * Widok 3D rysowany tylko na żądanie (requestRender): światło studyjne, odbicia w lakierze i miękkie cienie.
 * Mapa cieni liczy się od nowa tylko po ruchu figur (castersMoved) – sam obrót kamery jej nie rusza.
 * effects: false – tryb oszczędny dla słabszych tablic: bez cieni i lakieru, gęstość pikseli 1 zamiast najwyżej 1,5
 * (na ekranie 4K z daleka różnicy prawie nie widać, a pikseli do policzenia jest dużo mniej).
 * sunFrom – skąd świeci główna lampa. Domyślnie z boku, trochę zza planszy: cienie układają się w poprzek i pokazują
 * bryłę obu graczom; widoki oglądane tylko z przodu podają FRONT_LIGHT.
 * loop – widok z własną pętlą animacji (mBot2): wołane zamiast rysowania na żądanie, a klatkę rysuje się przez render().
 * sharpest – najwyższa gęstość pikseli przy pełnych efektach (tablica misji ma na sobie drobny tekst, więc chce więcej).
 */
export function createView(canvas, { background = null, onResize = null, effects = true, sunFrom = [-6.5, 10, -2.5], loop = null, sharpest = 1.5 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: background === null });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const scene = new THREE.Scene();
  if (background !== null) scene.background = new THREE.Color(background);
  const environment = studioEnvironment(renderer);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.75;
  const sun = new THREE.DirectionalLight(0xfff0dc, 2.6);
  sun.position.set(...sunFrom);
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -7.5, right: 7.5, top: 7.5, bottom: -7.5, near: 1, far: 28 });
  sun.shadow.radius = 3.5;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.025;
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);

  let pending = false;
  // Lakier mają materiały z userData.coat; zmiana z zera i do zera przełącza program karty graficznej sama.
  const applyCoat = () => scene.traverse(o => {
    if (o.material?.userData.coat !== undefined) o.material.clearcoat = effects ? o.material.userData.coat : 0;
  });
  const setPixelRatio = () => renderer.setPixelRatio(Math.min(devicePixelRatio || 1, effects ? sharpest : 1));
  const view = {
    renderer, scene, camera, sun,
    /** Przygotowuje w tle programy karty graficznej – bez tego robi to pierwsza klatka i na ten czas zatrzymuje stronę. */
    compile() {
      applyCoat();
      return renderer.compileAsync(scene, camera);
    },
    /** Rysuje od razu – dla widoku z własną pętlą (loop). casters – ruszyło się coś, co rzuca cień. */
    render(casters = false) {
      if (casters) renderer.shadowMap.needsUpdate = effects;
      applyCoat();
      renderer.render(scene, camera);
    },
    requestRender() {
      if (loop) return loop();
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; view.render(); });
    },
    /** Zmieniło się coś, co rzuca cień – przelicz mapę cieni przy najbliższym rysowaniu. */
    castersMoved() {
      renderer.shadowMap.needsUpdate = effects;
      view.requestRender();
    },
    setEffects(on) {
      effects = on;
      sun.castShadow = on;
      setPixelRatio();
      view.resize();
      view.castersMoved();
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
    dispose() { observer.disconnect(); environment.dispose(); renderer.dispose(); },
  };
  const observer = new ResizeObserver(() => view.resize());
  observer.observe(canvas);
  view.setEffects(effects);
  return view;
}

/** Pole planszy (płaska płytka) o środku w (x, 0, z); jasne albo ciemne. */
export function squareMesh(x, z, light, height = 0.08) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(SQUARE, height, SQUARE),
    new THREE.MeshStandardMaterial({ color: light ? COLORS.light : COLORS.dark, roughness: 0.55 }));
  mesh.position.set(x, -height / 2, z);
  mesh.receiveShadow = true;
  return mesh;
}

/** Figura jako osobny obiekt (podgląd, ekran twórców); czarne są obrócone przodem do białych. */
export function pieceMesh(geometry, scale, color) {
  const mesh = new THREE.Mesh(geometry, pieceMaterial(color));
  mesh.scale.setScalar(scale);
  mesh.castShadow = mesh.receiveShadow = true;
  if (color === "black") mesh.rotation.y = Math.PI;
  return mesh;
}

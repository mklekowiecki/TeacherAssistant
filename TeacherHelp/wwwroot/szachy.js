// Szachy 3D – partia na tablicę interaktywną figurami z modeli STL uczniów.
// Ekrany: wybór zestawu → twórcy zestawu → partia. Zasady: chess.js. Plansza rysowana tylko przy zmianie
// (render na żądanie), figury jako InstancedMesh – po jednym na typ i kolor (12 wywołań rysowania).
// Stan partii (lista ruchów) zapisuje się w przeglądarce osobno dla każdego zestawu.
// Partia przez sieć (?partia=KOD, widz: ?ogladaj=KOD): ruchy idą przez serwer (/hubs/chess), który pilnuje
// kolejności; legalność sprawdza chess.js w obu przeglądarkach.
import { Chess } from "./lib/chess/chess.js";
import * as M from "./chess-models.js";
import { createBoardMesh, createContactShadows, paintPiece, swatch, BOARD_STYLES } from "./chess-board.js";
import * as Sound from "./chess-sound.js";

const { THREE } = M;
const $ = id => document.getElementById(id);

// ===== Pamięć: localStorage z pamięcią zastępczą (np. tryb prywatny) =====
const Store = {
  mem: {},
  get(k) { try { const v = localStorage.getItem(k); if (v !== null) return v; } catch { /* pamięć zastępcza */ } return k in this.mem ? this.mem[k] : null; },
  set(k, v) { this.mem[k] = v; try { localStorage.setItem(k, v); } catch { /* pamięć zastępcza */ } },
  del(k) { delete this.mem[k]; try { localStorage.removeItem(k); } catch { /* pamięć zastępcza */ } },
};
const gameKey = id => `teacherhelp.szachy.partia.${id}`;
const BROWSER_KEY = "teacherhelp.szachy.przegladarka";
const NAME_KEY = "teacherhelp.szachy.imie";
const MY_GAMES_KEY = "teacherhelp.szachy.moje-partie";
// getRandomValues działa też po zwykłym HTTP (crypto.randomUUID wymaga HTTPS).
const browserId = Store.get(BROWSER_KEY) ?? (() => {
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
  Store.set(BROWSER_KEY, id);
  return id;
})();
const SETTINGS_KEY = "teacherhelp.szachy.ustawienia";

// pieces: "plain" (gładkie), "board" (jak plansza) albo klucz stylu z BOARD_STYLES.
// flat – widok 2D: plansza z góry, figury położone na polach profilem do góry (jak na diagramie szachowym).
// effects – cienie i lakier; false – tryb oszczędny dla słabszych tablic.
const settings = Object.assign({ autoRotate: true, free: false, top: false, flat: false, side: "w", board: "wood", sound: true, effects: true },
  (() => { try { return JSON.parse(Store.get(SETTINGS_KEY)) ?? {}; } catch { return {}; } })());
settings.pieces ??= settings.pieceTexture ? "board" : "plain"; // ustawienie sprzed wyboru stylów
delete settings.pieceTexture;
if (!BOARD_STYLES[settings.board]) settings.board = "wood";
if (!["plain", "board"].includes(settings.pieces) && !BOARD_STYLES[settings.pieces]) settings.pieces = "plain";
settings.looks ??= {}; // wybór ucznia dla konkretnego zestawu: { idZestawu: { board, pieces } }

const validLook = l => l && BOARD_STYLES[l.board] && (["plain", "board"].includes(l.pieces) || BOARD_STYLES[l.pieces]) ? l : null;
/**
 * Wygląd planszy i figur: wybór ucznia dla tego zestawu → domyślny wygląd zestawu od nauczyciela →
 * ostatni wybór na tym urządzeniu (settings.board / settings.pieces).
 */
function look() {
  return validLook(settings.looks[set?.id]) ?? validLook(set?.look) ?? { board: settings.board, pieces: settings.pieces };
}
function setLook(change) {
  const next = { ...look(), ...change };
  if (set) settings.looks[set.id] = next;
  settings.board = next.board;
  settings.pieces = next.pieces;
  saveSettings();
  applyLook();
}
/** Przerysowuje planszę i figury w bieżącym wyglądzie (po zmianie wyboru albo po wczytaniu innego zestawu). */
function applyLook() {
  if (!board) return;
  board.setBoardStyle(look().board);
  board.refreshPieceLook();
}
const saveSettings = () => Store.set(SETTINGS_KEY, JSON.stringify(settings));

const COLOR_NAMES = { w: "białe", b: "czarne" };
const CAPACITY = { pawn: 8, rook: 10, knight: 10, bishop: 10, queen: 9, king: 1 };
// Notacja po polsku: S – skoczek, G – goniec, W – wieża, H – hetman, K – król.
const PL_SAN = { N: "S", B: "G", R: "W", Q: "H", K: "K" };
const toPolish = san => san.replace(/[NBRQK]/g, c => PL_SAN[c]);

let set = null;
let geometries = null; // { white: { typ: model }, black: { … } }
let scales = null;     // tak samo
let game = new Chess();
let selected = null;   // zaznaczone pole
let legal = [];        // dozwolone ruchy z zaznaczonego pola
let animating = false;
// Partia przez sieć: { code, color: "w" | "b" | null (widz), view: stan z serwera, flagged, endShown }; null – jeden ekran.
let net = null;

// ===== Ekrany =====
function showScreen(id) {
  for (const s of ["screen-sets", "screen-join", "screen-credits", "screen-game"]) $(s).hidden = s !== id;
}
const loading = on => { $("loading").hidden = !on; };

function confirmBox(text) {
  return new Promise(resolve => {
    $("confirm-text").textContent = text;
    $("dlg-confirm").hidden = false;
    const done = answer => () => {
      $("dlg-confirm").hidden = true;
      $("confirm-yes").onclick = $("confirm-no").onclick = null;
      resolve(answer);
    };
    $("confirm-yes").onclick = done(true);
    $("confirm-no").onclick = done(false);
  });
}

// ===== Start: zestaw z adresu (?zestaw=) albo lista =====
async function boot() {
  const q = new URLSearchParams(location.search);
  if (q.get("partia")) await joinGame(q.get("partia"), null);
  else if (q.get("ogladaj")) await watchGame(q.get("ogladaj"));
  else if (q.get("zestaw")) await openSet(q.get("zestaw"));
  else await showSets();
}

async function showSets(message = "") {
  loading(true);
  let sets = [];
  try {
    const res = await fetch("api/chess/sets");
    if (res.ok) sets = await res.json();
  } catch { /* pusta lista */ }
  loading(false);
  renderMyGames();
  const list = $("set-list");
  list.replaceChildren();
  if (message) list.append(Object.assign(document.createElement("p"), { className: "error", textContent: message }));
  if (!sets.length) {
    list.append(Object.assign(document.createElement("p"), { className: "muted",
      textContent: "Nie ma jeszcze kompletnego zestawu figur. Nauczyciel tworzy go w panelu: Gry → Szachy 3D." }));
  }
  for (const s of sets) {
    const authors = M.setAuthors(s);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.append(Object.assign(document.createElement("b"), { textContent: s.name }),
      Object.assign(document.createElement("span"), { textContent: authors.length ? `Autorzy: ${authors.join(", ")}` : "Autorzy nie zostali wpisani" }));
    btn.addEventListener("click", () => {
      history.replaceState(null, "", `?zestaw=${s.id}`);
      openSet(s.id);
    });
    list.append(btn);
  }
  showScreen("screen-sets");
}

/** Wczytuje zestaw i jego modele (wyjątek z komunikatem dla ucznia, gdy się nie da). */
async function useSet(id) {
  if (set?.id === id && geometries) return;
  const res = await fetch(`api/chess/sets/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error("Nie ma takiego zestawu – mógł zostać usunięty.");
  const loaded = await res.json();
  if (!loaded.complete) throw new Error(`Zestaw „${loaded.name}” nie ma jeszcze wszystkich figur.`);
  const geo = await M.loadSet(loaded);
  const broken = M.PIECE_TYPES.filter(t => !geo.white[t] || !geo.black[t]);
  if (broken.length) throw new Error(`Nie udało się wczytać figur: ${broken.map(t => M.PIECE_NAMES[t].toLowerCase()).join(", ")}.`);
  set = loaded;
  geometries = geo;
  scales = M.pieceScales(set, geometries);
  document.title = `Szachy 3D – ${set.name}`;
}

async function openSet(id) {
  loading(true);
  try {
    await useSet(id);
    loadGame();
    if (board) board.rebuildPieces();
    showCredits();
  } catch (e) {
    history.replaceState(null, "", location.pathname);
    await showSets(e.message);
  } finally {
    loading(false);
  }
}

// ===== Zapis partii =====
function loadGame() {
  game = new Chess();
  let moves = [];
  try { moves = JSON.parse(Store.get(gameKey(set.id)))?.moves ?? []; } catch { /* nowa partia */ }
  for (const mv of moves) {
    try { game.move(mv); } catch { break; } // uszkodzony zapis – zostaje to, co się dało odtworzyć
  }
  selected = null;
  legal = [];
}

function saveGame() {
  if (net) return; // partia sieciowa jest na serwerze
  const moves = game.history({ verbose: true }).map(m => ({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) }));
  Store.set(gameKey(set.id), JSON.stringify({ moves }));
}

// ===== Twórcy zestawu =====
let credits = null;

function showCredits() {
  $("credits-title").textContent = set.name;
  $("credits-error").textContent = "";
  $("credits-names").replaceChildren(...M.PIECE_TYPES.map(t => {
    const div = document.createElement("div");
    div.append(Object.assign(document.createElement("b"), { textContent: M.PIECE_NAMES[t] }));
    // Osobne figury czarnych: autorzy obu kolorów, każdy ze swoim znacznikiem.
    const two = M.hasOwnBlack(set);
    for (const color of two ? M.PIECE_COLORS : ["white"]) {
      const authors = M.pieceInfo(set, t, color).authors;
      const span = Object.assign(document.createElement("span"), { className: authors.length ? "" : "muted" });
      if (two) span.append(Object.assign(document.createElement("i"), { className: "turn-dot " + color,
        title: color === "white" ? "Białe" : "Czarne" }));
      span.append(authors.length ? authors.join(", ") : "autor nieznany");
      div.append(span);
    }
    return div;
  }));
  const started = game.history().length > 0 || !!net;
  $("credits-continue").hidden = !started;
  $("credits-continue").textContent = net ? "Wróć do partii" : "Kontynuuj partię";
  $("credits-new").hidden = $("credits-net").hidden = !!net;
  $("credits-new").classList.toggle("primary", !started);
  $("credits-new").textContent = started ? "Nowa partia" : "Zagraj na tym ekranie";
  showScreen("screen-credits");
  credits ??= createCredits();
  credits.show();
}

// Figury w rzędzie, kolumny wyrównane z podpisami pod spodem: białe, a w zestawie z osobnymi czarnymi – pary.
function createCredits() {
  let spacing = 1.3;
  const fov = 30;
  let top = 1;
  const fit = aspect => {
    if (!view) return;
    const t = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const dWidth = (M.PIECE_TYPES.length * spacing / 2) / (t * aspect);
    const dHeight = (top * 1.25 / 2) / t;
    const d = Math.max(dWidth, dHeight);
    view.camera.position.set(0, top * 0.55 + d * 0.12, d);
    view.camera.lookAt(0, top * 0.45, 0);
  };
  let view = null;
  view = M.createView($("credits-canvas"), { onResize: fit, effects: settings.effects, sunFrom: M.FRONT_LIGHT });
  view.camera.fov = fov;
  const group = new THREE.Group();
  view.scene.add(group);
  return {
    setEffects: on => view.setEffects(on),
    show() {
      for (const child of [...group.children]) { child.material.dispose(); group.remove(child); }
      top = 0.5;
      const two = M.hasOwnBlack(set);
      const squares = BOARD_STYLES[look().board]; // płytki pod figurami w kolorach planszy
      spacing = two ? 2.3 : 1.3;
      M.PIECE_TYPES.forEach((t, i) => {
        for (const color of two ? M.PIECE_COLORS : ["white"]) {
          const x = (i - (M.PIECE_TYPES.length - 1) / 2) * spacing + (two ? (color === "white" ? -0.52 : 0.52) : 0);
          const mesh = M.pieceMesh(geometries[color][t], scales[color][t], color);
          applyPieceLook(mesh.material, color);
          mesh.position.set(x, 0, 0);
          mesh.rotation.y = -0.45; // trochę z boku – widać, że to bryła
          group.add(mesh);
          const light = two ? color === "black" : i % 2 === 0;
          const base = M.squareMesh(x, 0, light);
          base.material.color.setRGB(...squares[light ? "light" : "dark"].map(v => v / 255), THREE.SRGBColorSpace);
          base.scale.set(two ? 1.04 : 1.1, 1, 1.1);
          group.add(base);
          top = Math.max(top, geometries[color][t].boundingBox.max.y * scales[color][t]);
        }
      });
      view.resize();
      fit(view.camera.aspect);
      view.castersMoved();
    },
  };
}

$("credits-continue").addEventListener("click", () => enterGame());
$("credits-new").addEventListener("click", async () => {
  if (game.history().length && !await confirmBox("Zacząć nową partię? Obecna zostanie skasowana.")) return;
  newGame();
  enterGame();
});
$("credits-sets").addEventListener("click", () => { location.href = "szachy"; });
$("credits-net").addEventListener("click", () => showJoin("create"));

function newGame() {
  game = new Chess();
  selected = null;
  legal = [];
  Store.del(gameKey(set.id));
}

// ===== Plansza 3D =====
let board = null;

function enterGame() {
  showScreen("screen-game");
  board ??= createBoard();
  applyLook(); // zestaw mógł mieć inny domyślny wygląd niż poprzedni
  board.rebuildPieces();
  board.view.resize();
  board.setCamera(false);
  refresh();
}

const fileOf = sq => sq.charCodeAt(0) - 97;
const rankOf = sq => Number(sq[1]) - 1;
const squarePos = sq => new THREE.Vector3(fileOf(sq) - 3.5, 0, 3.5 - rankOf(sq));
const squareAt = (x, z) => {
  const f = Math.floor(x + 4), r = Math.floor(4 - z);
  return f >= 0 && f < 8 && r >= 0 && r < 8 ? String.fromCharCode(97 + f) + (r + 1) : null;
};

function createBoard() {
  let cameraFit = () => {};
  const view = M.createView($("board-canvas"), { onResize: aspect => cameraFit(aspect), effects: settings.effects });
  const { scene, camera } = view;

  // Plansza z ramą i opisem pól (a–h, 1–8) na blacie stołu (chess-board.js).
  const boardMesh = createBoardMesh(view.renderer, look().board);
  scene.add(boardMesh);

  // Figury: InstancedMesh na typ i kolor. userData.squares[i] – pole i-tej kopii (do wskazywania palcem).
  const meshes = {};
  for (const type of M.PIECE_TYPES) {
    meshes[type] = {};
    for (const color of ["white", "black"]) {
      const mesh = new THREE.InstancedMesh(new THREE.BufferGeometry(), M.pieceMaterial(color), CAPACITY[type]);
      mesh.userData.squares = [];
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
      meshes[type][color] = mesh;
    }
  }
  const contacts = createContactShadows(32);
  scene.add(contacts);
  const dummy = new THREE.Object3D();

  // Widok 2D: figura położona na polu, wierzchołkiem w stronę „góry” ekranu, przodem do kamery – z góry widać
  // jej profil. Jedna skala dla całego zestawu (najwyższa figura mieści się w polu), więc proporcje między
  // figurami zostają; zbyt szeroka figura jest dodatkowo zmniejszana. flatFit[kolor][typ] = { s: skala, half, lift }.
  let flatFit = {};
  function computeFlat() {
    const sizeOf = (color, t) => geometries[color][t].boundingBox.getSize(new THREE.Vector3());
    const fit = 0.84 / Math.max(...M.PIECE_COLORS.flatMap(c => M.PIECE_TYPES.map(t => sizeOf(c, t).y * scales[c][t])));
    flatFit = Object.fromEntries(M.PIECE_COLORS.map(c => [c, Object.fromEntries(M.PIECE_TYPES.map(t => {
      const size = sizeOf(c, t);
      const s = scales[c][t] * Math.min(fit, 0.86 / Math.max(size.x * scales[c][t], 1e-9));
      return [t, { s, half: size.y * s / 2, lift: size.z * s / 2 + 0.01 }];
    }))]));
  }
  const flatOffset = new THREE.Vector3();
  const flatTurn = new THREE.Quaternion();
  const flatPose = new THREE.Quaternion();
  const LAY_DOWN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

  function refreshPieceLook() {
    for (const type of M.PIECE_TYPES)
      for (const color of ["white", "black"]) applyPieceLook(meshes[type][color].material, color);
    view.requestRender();
  }
  refreshPieceLook();

  function rebuildPieces() {
    for (const type of M.PIECE_TYPES)
      for (const color of ["white", "black"]) meshes[type][color].geometry = geometries[color][type];
    computeFlat();
    placePieces();
  }

  // Ustawia kopie figur wg pozycji w chess.js; anim: { paths: { pole docelowe: pozycja startowa }, t: 0..1 }.
  function placePieces(anim = null) {
    // W 2D figury „stoją” w stronę góry ekranu – także w trakcie obrotu planszy (idą za kamerą).
    const flatOn = settings.flat && !controls;
    if (flatOn) {
      flatTurn.setFromAxisAngle(Y_AXIS, Math.atan2(-camera.up.x, -camera.up.z));
      flatPose.multiplyQuaternions(flatTurn, LAY_DOWN);
    }
    for (const type of M.PIECE_TYPES)
      for (const color of ["white", "black"]) { meshes[type][color].count = 0; meshes[type][color].userData.squares = []; }
    let standing = 0;
    for (const row of game.board()) for (const p of row) {
      if (!p) continue;
      const type = M.LETTER_TYPES[p.type];
      const color = p.color === "w" ? "white" : "black";
      const mesh = meshes[type][color];
      if (mesh.count >= CAPACITY[type]) continue;
      const pos = squarePos(p.square);
      const from = anim?.paths[p.square];
      if (from) {
        const e = anim.t < 0.5 ? 2 * anim.t * anim.t : 1 - (-2 * anim.t + 2) ** 2 / 2;
        pos.lerpVectors(from, pos, e);
        pos.y = Math.sin(Math.PI * anim.t) * 0.5;
      }
      if (flatOn) {
        const f = flatFit[color][type];
        dummy.position.copy(pos).add(flatOffset.set(0, f.lift, f.half).applyQuaternion(flatTurn));
        dummy.quaternion.copy(flatPose);
        dummy.scale.setScalar(f.s);
      } else {
        dummy.position.copy(pos);
        dummy.rotation.set(0, color === "black" ? Math.PI : 0, 0);
        dummy.scale.setScalar(scales[color][type]);
        if (standing < 32) contacts.set(standing++, pos, M.modelWidth(geometries[color][type]) * scales[color][type]);
      }
      dummy.updateMatrix();
      mesh.setMatrixAt(mesh.count, dummy.matrix);
      mesh.userData.squares[mesh.count] = p.square;
      mesh.count++;
    }
    for (const type of M.PIECE_TYPES)
      for (const color of ["white", "black"]) {
        const mesh = meshes[type][color];
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
    contacts.commit(standing);
    view.castersMoved();
  }

  // Podświetlenia: ostatni ruch, zaznaczone pole, dozwolone ruchy, szach.
  const marks = new THREE.Group();
  scene.add(marks);
  const flat = new THREE.PlaneGeometry(SQ, SQ).rotateX(-Math.PI / 2);
  const dot = new THREE.CircleGeometry(0.16, 24).rotateX(-Math.PI / 2);
  const ring = new THREE.RingGeometry(0.36, 0.47, 32).rotateX(-Math.PI / 2);
  const mat = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });
  const MATS = { last: mat(0xffc93c, 0.5), selected: mat(0x4fb3ff, 0.6), move: mat(0x2f9e5b, 0.85),
    capture: mat(0xe0533f, 0.85), check: mat(0xff3030, 0.6) };

  function updateMarks() {
    marks.clear();
    const add = (geometry, material, sq, y = 0.004) => {
      const m = new THREE.Mesh(geometry, material);
      m.position.copy(squarePos(sq)).setY(y);
      m.renderOrder = 1;
      marks.add(m);
    };
    const last = game.history({ verbose: true }).at(-1);
    if (last) { add(flat, MATS.last, last.from); add(flat, MATS.last, last.to); }
    if (game.inCheck()) {
      const king = game.board().flat().find(p => p && p.type === "k" && p.color === game.turn());
      if (king) add(flat, MATS.check, king.square, 0.005);
    }
    if (selected) add(flat, MATS.selected, selected, 0.006);
    for (const m of legal) add(m.captured ? ring : dot, m.captured ? MATS.capture : MATS.move, m.to, 0.008);
    view.requestRender();
  }

  // Kamera: od strony białych / czarnych albo z góry; odległość dopasowana do proporcji ekranu.
  let controls = null;
  const camTween = { active: false, id: 0 }; // id – nowsza animacja kamery przerywa starszą
  function presetFor() {
    const side = net?.color ?? (settings.autoRotate ? game.turn() : settings.side);
    const s = side === "w" ? 1 : -1;
    const k = Math.max(1, 1.3 / camera.aspect);
    // 2D: bardzo wąski kąt widzenia z daleka – prawie rzut prostokątny (bez perspektywy), ten sam kadr co „z góry”.
    if (settings.flat) return { pos: new THREE.Vector3(0, 16 * k * FLAT_ZOOM, 0.01 * s), target: new THREE.Vector3(0, 0, 0), up: new THREE.Vector3(0, 0, -s) };
    if (settings.top) return { pos: new THREE.Vector3(0, 16 * k, 0.01 * s), target: new THREE.Vector3(0, 0, 0), up: new THREE.Vector3(0, 0, -s) };
    return { pos: new THREE.Vector3(0, 9.7 * k, 9.8 * k * s), target: new THREE.Vector3(0, 0.25, 0.25 * s), up: new THREE.Vector3(0, 1, 0) };
  }
  let target = new THREE.Vector3();
  /** Obiektyw: zwykły (3D) albo prawie prostokątny (2D); bliska i daleka płaszczyzna ciasno – bez migotania znaczników. */
  function setLens() {
    const on = settings.flat && !controls;
    const fov = on ? FLAT_FOV : 40;
    if (camera.fov === fov) return false;
    camera.fov = fov;
    camera.near = on ? 16 * FLAT_ZOOM * 0.5 : 0.05;
    camera.far = on ? 16 * FLAT_ZOOM * 4 : 200;
    camera.updateProjectionMatrix();
    return true;
  }
  function setCamera(animate = true) {
    if (controls && animate) return; // swobodny widok – kamerą steruje użytkownik
    if (setLens()) animate = false; // przejście 2D ↔ 3D bez animacji – figury i tak zmieniają ułożenie
    const p = presetFor();
    const id = ++camTween.id;
    if (!animate) {
      camTween.active = false;
      camera.position.copy(p.pos); camera.up.copy(p.up); target.copy(p.target); camera.lookAt(target);
      view.requestRender();
      return;
    }
    const from = { pos: camera.position.clone(), up: camera.up.clone(), target: target.clone() };
    const start = performance.now();
    camTween.active = true;
    const step = now => {
      if (id !== camTween.id) return;
      const t = Math.min(1, (now - start) / 700);
      const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      // Obrót wokół planszy (po łuku), nie na wprost przez środek.
      const a0 = Math.atan2(from.pos.x, from.pos.z), a1 = Math.atan2(p.pos.x, p.pos.z);
      let da = a1 - a0; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
      if (Math.abs(p.pos.z) > 1 && Math.abs(from.pos.z) > 1 && Math.sign(p.pos.z) !== Math.sign(from.pos.z)) da = Math.sign(da || 1) * Math.PI;
      const r = THREE.MathUtils.lerp(Math.hypot(from.pos.x, from.pos.z), Math.hypot(p.pos.x, p.pos.z), e);
      const a = a0 + da * e;
      camera.position.set(Math.sin(a) * r, THREE.MathUtils.lerp(from.pos.y, p.pos.y, e), Math.cos(a) * r);
      // Widok z góry → z góry dla drugiego gracza: „góra” ekranu obraca się razem z kamerą (lerp przeszedłby przez zero).
      if (Math.abs(from.up.y) < 0.5 && Math.abs(p.up.y) < 0.5) camera.up.copy(from.up).applyAxisAngle(Y_AXIS, da * e);
      else camera.up.lerpVectors(from.up, p.up, e).normalize();
      target.lerpVectors(from.target, p.target, e);
      camera.lookAt(target);
      if (settings.flat) placePieces(); // figury obracają się razem z planszą
      view.requestRender();
      if (t < 1) requestAnimationFrame(step);
      else camTween.active = false;
    };
    requestAnimationFrame(step);
  }
  cameraFit = () => { if (!camTween.active && !controls) setCamera(false); };

  // Swobodny widok: OrbitControls tworzymy dopiero przy włączeniu – zapamiętuje kierunek „góry” kamery z chwili
  // utworzenia, a widok z góry ma go inny (plansza byłaby odwrócona). Najpierw więc kamera z boku, „góra” = Y.
  let OrbitControls = null;
  function setFree(on) {
    if (!on) {
      controls?.dispose();
      controls = null;
      setCamera(true);
      return;
    }
    if (!OrbitControls || controls) return;
    settings.top = false;
    settings.flat = false;
    setCamera(false);
    placePieces();
    controls = new OrbitControls(camera, view.renderer.domElement);
    controls.target.copy(target);
    controls.maxPolarAngle = Math.PI / 2 - 0.08;
    controls.minDistance = 5;
    controls.maxDistance = 30;
    controls.enablePan = false;
    controls.addEventListener("change", () => { target.copy(controls.target); view.requestRender(); });
    controls.update();
  }
  import("./lib/three/addons/OrbitControls.js").then(m => {
    OrbitControls = m.OrbitControls;
    if (settings.free) setFree(true);
  });

  // Dotknięcie: krótkie kliknięcie bez przesuwania (przeciągnięcie obraca widok w trybie swobodnym).
  const raycaster = new THREE.Raycaster();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let down = null;
  const canvas = view.renderer.domElement;
  canvas.addEventListener("pointerdown", ev => { down = { x: ev.clientX, y: ev.clientY }; });
  canvas.addEventListener("pointerup", ev => {
    if (!down || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 12) { down = null; return; }
    down = null;
    const rect = canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(
      (ev.clientX - rect.left) / rect.width * 2 - 1, -(ev.clientY - rect.top) / rect.height * 2 + 1), camera);
    const pieceMeshes = Object.values(meshes).flatMap(m => [m.white, m.black]);
    const hit = raycaster.intersectObjects(pieceMeshes, false)[0];
    let sq = hit ? hit.object.userData.squares[hit.instanceId] : null;
    if (!sq) {
      const point = raycaster.ray.intersectPlane(ground, new THREE.Vector3());
      sq = point ? squareAt(point.x, point.z) : null;
    }
    onTap(sq);
  });

  return {
    view, rebuildPieces, placePieces, updateMarks, setCamera,
    setFree,
    setEffects: on => view.setEffects(on),
    setBoardStyle(style) { const used = boardMesh.setStyle(style); view.requestRender(); return used; },
    refreshPieceLook,
  };
}

const SQ = M.SQUARE;
const FLAT_FOV = 6;
const FLAT_ZOOM = Math.tan(THREE.MathUtils.degToRad(20)) / Math.tan(THREE.MathUtils.degToRad(FLAT_FOV / 2));

// ===== Wygląd figur: gładki kolor albo materiał (jak plansza albo wybrany styl) =====
function applyPieceLook(material, color) {
  const { board: boardStyle, pieces } = look();
  paintPiece(material, pieces === "plain" ? null : pieces === "board" ? boardStyle : pieces, color);
}
const Y_AXIS = new THREE.Vector3(0, 1, 0);

// ===== Ruchy =====
function onTap(sq) {
  if (animating || !sq) { if (!sq) clearSelection(); return; }
  if (selected && legal.some(m => m.to === sq)) { tryMove(selected, sq); return; }
  const piece = game.get(sq);
  if (!piece) { clearSelection(); return; }
  showCaption(piece);
  if (piece.color === game.turn() && !game.isGameOver() && canMove() && selected !== sq) {
    selected = sq;
    legal = game.moves({ square: sq, verbose: true });
  } else {
    selected = null;
    legal = [];
  }
  board.updateMarks();
}

function clearSelection() {
  selected = null;
  legal = [];
  hideCaption();
  board.updateMarks();
}

async function tryMove(from, to) {
  const candidates = legal.filter(m => m.to === to);
  let promotion;
  if (candidates.some(m => m.promotion)) {
    promotion = await choosePromotion(game.turn());
    if (!promotion) return;
  }
  if (!canMove()) return; // w czasie wyboru promocji przyszła zmiana z serwera
  const ply = game.history().length;
  let move;
  try { move = game.move({ from, to, promotion }); } catch { return; }
  selected = null;
  legal = [];
  saveGame();
  hideCaption();
  if (net) sendMove(ply, move);
  await animateMove(move);
  afterMove();
}

/** Animacja: przesuwana figura (przy roszadzie także wieża) leci z pola startowego. */
async function animateMove(move) {
  // Karta w tle nie dostaje klatek animacji – ruch przeciwnika ma się pojawić od razu, a koniec partii zgłosić.
  if (document.hidden) return;
  const paths = { [move.to]: squarePos(move.from) };
  if (move.flags.includes("k") || move.flags.includes("q")) {
    const rank = move.color === "w" ? "1" : "8";
    const [rf, rt] = move.flags.includes("k") ? ["h", "f"] : ["a", "d"];
    paths[rt + rank] = squarePos(rf + rank);
  }
  animating = true;
  board.updateMarks();
  const start = performance.now();
  await new Promise(resolve => {
    const step = now => {
      const t = Math.min(1, (now - start) / 380);
      board.placePieces({ paths, t });
      if (t < 1) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
  animating = false;
  // Dźwięk w chwili, gdy figura ląduje (bicie w przelocie też ma captured).
  if (settings.sound) Sound.play(move.captured ? "capture" : "move");
}

// Przeglądarka wpuszcza dźwięk dopiero po geście – pierwsze dotknięcie strony go odblokowuje
// (ważne w grze przez sieć: ruch przeciwnika przychodzi bez dotknięcia).
document.addEventListener("pointerdown", () => { if (settings.sound) Sound.unlock(); });

const soundLabel = () => {
  $("menu-sound").textContent = settings.sound ? "🔊 Dźwięk: włączony" : "🔇 Dźwięk: wyłączony";
  $("menu-sound").setAttribute("aria-pressed", String(settings.sound));
};
soundLabel();
$("menu-sound").addEventListener("click", () => {
  settings.sound = !settings.sound;
  saveSettings();
  soundLabel();
  if (settings.sound) Sound.play("move"); // próbka – od razu słychać, czy działa
});

const effectsLabel = () => {
  $("menu-effects").textContent = settings.effects ? "✨ Cienie i połysk: włączone" : "⚡ Cienie i połysk: wyłączone";
  $("menu-effects").setAttribute("aria-pressed", String(settings.effects));
};
effectsLabel();
$("menu-effects").addEventListener("click", () => {
  settings.effects = !settings.effects;
  saveSettings();
  effectsLabel();
  board?.setEffects(settings.effects);
  credits?.setEffects(settings.effects);
});

function afterMove() {
  refresh();
  if (net) {
    reportEnd();
    if (pendingView) { const v = pendingView; pendingView = null; applyServer(v); }
    else if (!net.color && settings.autoRotate) board.setCamera(true);
    return;
  }
  if (game.isGameOver()) showEnd();
  else if (settings.autoRotate) board.setCamera(true);
}

function choosePromotion(color) {
  return new Promise(resolve => {
    const glyphs = color === "w" ? { q: "♕", r: "♖", b: "♗", n: "♘" } : { q: "♛", r: "♜", b: "♝", n: "♞" };
    const close = value => { $("dlg-promo").hidden = true; resolve(value); };
    $("promo-choices").replaceChildren(...["q", "r", "b", "n"].map(l => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.append(Object.assign(document.createElement("span"), { textContent: glyphs[l] }), M.PIECE_NAMES[M.LETTER_TYPES[l]]);
      btn.addEventListener("click", () => close(l));
      return btn;
    }));
    $("promo-cancel").onclick = () => close(null);
    $("dlg-promo").hidden = false;
  });
}

// ===== Podpis figury =====
let captionTimer = 0;
function showCaption(piece) {
  const type = M.LETTER_TYPES[piece.type];
  const authors = M.pieceInfo(set, type, piece.color === "w" ? "white" : "black").authors;
  const caption = $("caption");
  caption.replaceChildren(Object.assign(document.createElement("b"), { textContent: M.PIECE_NAMES[type] }),
    ` (${COLOR_NAMES[piece.color]}) – ${authors.length ? authors.join(", ") : "autor nieznany"}`);
  caption.hidden = false;
  clearTimeout(captionTimer);
  captionTimer = setTimeout(hideCaption, 5000);
}
function hideCaption() { $("caption").hidden = true; }

// ===== Stan gry na ekranie =====
function statusText() {
  if (game.isCheckmate()) return `Mat! Wygrywają ${COLOR_NAMES[game.turn() === "w" ? "b" : "w"]}`;
  if (game.isStalemate()) return "Pat – remis";
  if (game.isInsufficientMaterial()) return "Remis – za mało figur, żeby dać mata";
  if (game.isThreefoldRepetition()) return "Remis – trzykrotne powtórzenie pozycji";
  if (game.isDrawByFiftyMoves()) return "Remis – 50 ruchów bez bicia i ruchu pionem";
  if (game.isDraw()) return "Remis";
  return game.inCheck() ? "Szach!" : "";
}

function refresh() {
  const turn = game.turn();
  const over = game.isGameOver();
  $("turn-dot").className = "turn-dot " + (turn === "w" ? "white" : "black");
  $("turn-text").textContent = over ? "Koniec partii" : `Ruch: ${COLOR_NAMES[turn]}`;
  $("status-text").textContent = statusText();
  $("btn-undo").disabled = game.history().length === 0;
  if (net) netUi();
  $("btn-auto").setAttribute("aria-pressed", String(settings.autoRotate));
  $("btn-free").setAttribute("aria-pressed", String(settings.free));
  $("btn-flat").setAttribute("aria-pressed", String(settings.flat));
  const history = game.history();
  const parts = [];
  for (let i = Math.max(0, history.length - 6 - (history.length % 2)); i < history.length; i += 2)
    parts.push(`${i / 2 + 1}. ${toPolish(history[i])}${history[i + 1] ? " " + toPolish(history[i + 1]) : ""}`);
  $("moves").textContent = parts.join("   ");
  board.placePieces();
  board.updateMarks();
}

function showEnd() {
  if (net) { showNetEnd(); return; }
  for (const id of ["end-new", "end-undo"]) $(id).hidden = false;
  const text = statusText();
  $("end-title").textContent = text;
  $("end-text").textContent = game.isCheckmate() ? "Gratulacje! Partia zapisana – można ją jeszcze cofnąć albo zacząć nową." : "Partia zakończona.";
  $("dlg-end").hidden = false;
}

// ===== Przyciski =====
function undo() {
  if (net) { netOffer("undo"); return; }
  if (!game.history().length) return;
  game.undo();
  selected = null;
  legal = [];
  saveGame();
  $("dlg-end").hidden = true;
  refresh();
  if (settings.autoRotate) board.setCamera(true);
}

$("btn-undo").addEventListener("click", undo);
$("end-undo").addEventListener("click", undo);

// Widok: przy obrocie po ruchu – przełącza perspektywę / z góry; bez obrotu – białe, czarne, z góry (białe), z góry (czarne).
// W widoku 2D: bez obrotu po ruchu – strona białych / czarnych; z obrotem (albo gracz w sieci) – powrót do 3D.
$("btn-view").addEventListener("click", () => {
  if (settings.flat) {
    if (settings.autoRotate || net?.color) settings.flat = false;
    else settings.side = settings.side === "w" ? "b" : "w";
  } else if (settings.autoRotate || net?.color) settings.top = !settings.top;
  else {
    const order = [["w", false], ["b", false], ["w", true], ["b", true]];
    const i = order.findIndex(([s, t]) => s === settings.side && t === settings.top);
    [settings.side, settings.top] = order[(i + 1) % order.length];
  }
  settings.free = false;
  saveSettings();
  board.setFree(false);
  refresh();
});
$("btn-auto").addEventListener("click", () => {
  settings.autoRotate = !settings.autoRotate;
  settings.side = game.turn();
  saveSettings();
  refresh();
  board.setCamera(true);
});
$("btn-flat").addEventListener("click", () => {
  settings.flat = !settings.flat;
  settings.free = false;
  saveSettings();
  board.setFree(false);
  refresh();
});
$("btn-free").addEventListener("click", () => {
  settings.free = !settings.free;
  saveSettings();
  board.setFree(settings.free);
  refresh();
});

$("btn-menu").addEventListener("click", () => { $("dlg-menu").hidden = false; });
$("menu-close").addEventListener("click", () => { $("dlg-menu").hidden = true; });
$("menu-credits").addEventListener("click", () => { $("dlg-menu").hidden = true; showCredits(); });
$("end-credits").addEventListener("click", () => { $("dlg-end").hidden = true; showCredits(); });
$("end-close").addEventListener("click", () => { $("dlg-end").hidden = true; });
$("menu-sets").addEventListener("click", () => { location.href = "szachy"; });
// Okno „Wygląd”: próbki stylów planszy i figur (generowane raz, przy pierwszym otwarciu).
let lookBuilt = false;
function choice(group, value, label, picture, onPick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.dataset.value = value;
  btn.setAttribute("role", "radio");
  btn.append(picture, label);
  btn.addEventListener("click", () => { onPick(value); markLook(); });
  $(group).append(btn);
}
function markLook() {
  const current = look();
  for (const [group, value] of [["look-board", current.board], ["look-pieces", current.pieces]])
    for (const b of $(group).children) {
      const on = b.dataset.value === value;
      b.setAttribute("aria-pressed", String(on));
      b.setAttribute("aria-checked", String(on));
    }
  // Powrót do wyglądu nauczyciela – gdy zestaw go ma, a uczeń wybrał tu coś swojego.
  const teacher = validLook(set?.look);
  $("look-teacher").hidden = !teacher || !settings.looks[set.id];
}
function openLook() {
  if (!lookBuilt) {
    lookBuilt = true;
    // Figury „jak plansza” idą za planszą (applyLook odświeża jedno i drugie).
    for (const [key, s] of Object.entries(BOARD_STYLES)) choice("look-board", key, s.label, swatch(key), value => setLook({ board: value }));
    const pickPieces = value => setLook({ pieces: value });
    choice("look-pieces", "plain", "Gładkie", Object.assign(document.createElement("span"), { className: "plain" }), pickPieces);
    const same = document.createElement("span");
    same.className = "plain";
    same.style.background = "repeating-linear-gradient(45deg, #777 0 6px, #999 6px 12px)";
    choice("look-pieces", "board", "Jak plansza", same, pickPieces);
    for (const [key, s] of Object.entries(BOARD_STYLES)) choice("look-pieces", key, s.label, swatch(key, "pieces"), pickPieces);
  }
  markLook();
  $("dlg-menu").hidden = true;
  $("dlg-look").hidden = false;
}
$("menu-look").addEventListener("click", openLook);
$("look-close").addEventListener("click", () => { $("dlg-look").hidden = true; });
$("look-teacher").addEventListener("click", () => {
  delete settings.looks[set.id];
  saveSettings();
  applyLook();
  markLook();
});
const askNewGame = async () => {
  $("dlg-menu").hidden = true;
  $("dlg-end").hidden = true;
  if (game.history().length && !game.isGameOver() && !await confirmBox("Zacząć nową partię? Obecna zostanie skasowana.")) return;
  newGame();
  refresh();
  board.setCamera(true);
};
$("menu-new").addEventListener("click", askNewGame);
$("end-new").addEventListener("click", askNewGame);

// ===== Partia przez sieć =====
let hub = null;
let pendingView = null;   // stan z serwera, który przyszedł w trakcie animacji
let joinMode = "join";    // "join" | "create"
let joinColor = "r";

/** Czy ta przeglądarka może teraz ruszyć figurą (jeden ekran – zawsze; sieć – tylko swoim kolorem, gdy partia trwa). */
function canMove() {
  if (!net) return true;
  return !!net.color && net.view.status === "playing" && !net.view.result && game.turn() === net.color && !net.broken;
}

const myGames = () => { try { return JSON.parse(Store.get(MY_GAMES_KEY)) ?? []; } catch { return []; } };
function rememberGame(view, color) {
  const list = myGames().filter(g => g.code !== view.code);
  list.unshift({ code: view.code, set: view.setName, color });
  Store.set(MY_GAMES_KEY, JSON.stringify(list.slice(0, 6)));
}
function forgetGame(code) { Store.set(MY_GAMES_KEY, JSON.stringify(myGames().filter(g => g.code !== code))); }

function renderMyGames() {
  $("my-games").replaceChildren(...myGames().map(g => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = `↩ Wróć do partii ${g.code} – ${g.set} (${COLOR_NAMES[g.color] ?? "widz"})`;
    btn.addEventListener("click", () => { location.href = `szachy?partia=${g.code}`; });
    return btn;
  }));
}
$("sets-join").addEventListener("click", () => showJoin("join"));

// ----- Ekran zakładania / dołączania -----
function showJoin(mode, code = "", error = "") {
  joinMode = mode;
  const create = mode === "create";
  $("join-title").textContent = create ? "Nowa partia przez sieć" : "Dołącz do partii";
  $("join-intro").textContent = create
    ? `Zestaw „${set.name}”. Po założeniu dostaniesz kod – przeciwnik wpisze go na swoim urządzeniu.`
    : "Wpisz kod, który widzi przeciwnik na swoim ekranie.";
  $("join-code-row").hidden = create;
  $("join-code").value = code;
  $("join-name").value = Store.get(NAME_KEY) ?? "";
  $("join-colors").hidden = !create;
  $("join-go").textContent = create ? "Załóż partię" : "Dołącz";
  $("join-watch").hidden = create;
  $("join-error").textContent = error;
  showScreen("screen-join");
  (create || code ? $("join-name") : $("join-code")).focus();
}
$("join-colors").addEventListener("click", ev => {
  const btn = ev.target.closest("button[data-color]");
  if (!btn) return;
  joinColor = btn.dataset.color;
  for (const b of $("join-colors").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === btn));
});
$("join-back").addEventListener("click", () => {
  history.replaceState(null, "", location.pathname);
  if (joinMode === "create" && set) showCredits(); else showSets();
});
$("join-code").addEventListener("input", () => { $("join-code").value = $("join-code").value.toUpperCase().replace(/[^A-Z0-9]/g, ""); });
$("join-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  const name = $("join-name").value.trim();
  if (!name) { $("join-error").textContent = "Wpisz swoje imię."; $("join-name").focus(); return; }
  Store.set(NAME_KEY, name);
  if (joinMode === "create") await createGame(name);
  else {
    const code = $("join-code").value.trim();
    if (code.length !== 4) { $("join-error").textContent = "Kod ma 4 znaki."; $("join-code").focus(); return; }
    await joinGame(code, name);
  }
});
$("join-watch").addEventListener("click", () => {
  const code = $("join-code").value.trim();
  if (code.length !== 4) { $("join-error").textContent = "Kod ma 4 znaki."; return; }
  watchGame(code);
});

// ----- Połączenie z serwerem -----
async function connectHub() {
  if (hub) return hub;
  hub = new signalR.HubConnectionBuilder()
    .withUrl("hubs/chess")
    .withAutomaticReconnect({ nextRetryDelayInMilliseconds: () => 2000 })
    .build();
  hub.on("game", view => { if (net && view.code === net.code) applyServer(view); });
  hub.on("deleted", code => {
    if (net?.code !== code) return;
    forgetGame(code);
    info("Nauczyciel usunął tę partię.", () => { location.href = "szachy"; });
  });
  hub.on("kicked", code => {
    if (net?.code !== code) return;
    forgetGame(code);
    net.color = null;
    clearSelection();
    info("Nauczyciel odłączył cię od tej partii. Możesz ją dalej oglądać.");
    refresh();
  });
  hub.onreconnecting(() => { if (net) { net.offline = true; netUi(); } });
  hub.onreconnected(async () => {
    if (!net) return;
    net.offline = false;
    // Nowe połączenie – trzeba na nowo wejść do grupy partii (i dostać aktualny stan).
    const res = net.color ? await hub.invoke("Join", browserId, net.code, null) : await hub.invoke("Watch", net.code);
    if (res.ok) applyServer(res.game); else netUi();
  });
  hub.onclose(() => { if (net) { net.offline = true; netUi(); } });
  for (let attempt = 0; ; attempt++) {
    try { await hub.start(); return hub; }
    catch (e) {
      if (attempt >= 4) { hub = null; throw new Error("Nie udało się połączyć z serwerem."); }
      await new Promise(r => setTimeout(r, 1500));
    }
  }
}

async function call(method, ...args) {
  try {
    const res = await (await connectHub()).invoke(method, ...args);
    return res;
  } catch (e) {
    return { ok: false, error: e.message || "Brak połączenia z serwerem." };
  }
}

async function createGame(name) {
  loading(true);
  const res = await call("Create", browserId, set.id, name, joinColor === "r" ? null : joinColor);
  loading(false);
  if (!res.ok) { $("join-error").textContent = res.error; return; }
  await startNet(res);
}

/** Dołączenie z kodem; name == null – próba powrotu na swoje miejsce (adres ?partia=KOD po odświeżeniu). */
async function joinGame(code, name) {
  loading(true);
  const res = await call("Join", browserId, code, name);
  loading(false);
  if (res.ok) { await startNet(res); return; }
  if (/Nie ma partii/.test(res.error)) forgetGame(code.toUpperCase());
  history.replaceState(null, "", location.pathname);
  // Bez imienia serwer nie posadzi nowego gracza – pokaż formularz z wpisanym kodem.
  showJoin("join", code.toUpperCase(), name === null && /Wpisz imię/.test(res.error) ? "" : res.error);
  $("join-watch").hidden = !/oglądać/.test(res.error);
}

async function watchGame(code) {
  loading(true);
  const res = await call("Watch", code);
  loading(false);
  if (!res.ok) {
    history.replaceState(null, "", location.pathname);
    await showSets(res.error);
    return;
  }
  await startNet(res);
}

async function startNet(res) {
  const view = res.game;
  try {
    loading(true);
    await useSet(view.setId);
  } catch (e) {
    loading(false);
    await showSets(e.message);
    return;
  }
  loading(false);
  net = { code: view.code, color: res.color, view, flagged: new Set(), endShown: !!view.result, broken: false, offline: false };
  if (res.color) rememberGame(view, res.color);
  history.replaceState(null, "", `?${res.color ? "partia" : "ogladaj"}=${view.code}`);
  document.title = `Szachy 3D – partia ${view.code}`;
  game = new Chess();
  selected = null;
  legal = [];
  enterGame();
  applyServer(view);
}

// ----- Stan z serwera -----
const moveKey = m => `${m.from}${m.to}${m.promotion ?? ""}`;

/**
 * Dopasowuje partię do listy ruchów z serwera. Jeden nowy ruch (przeciwnika) – z animacją; inna różnica
 * (cofnięcie, powrót po przerwie) – odtworzenie od początku. Nielegalny ruch: zgłoszenie dla nauczyciela.
 */
function applyServer(view) {
  if (animating) { pendingView = view; return; }
  net.view = view;
  const mine = game.history({ verbose: true }).map(moveKey);
  const theirs = view.moves.map(moveKey);
  let same = 0;
  while (same < mine.length && same < theirs.length && mine[same] === theirs[same]) same++;

  if (same === mine.length && theirs.length === mine.length + 1 && !net.broken) {
    const m = view.moves.at(-1);
    let move = null;
    try { move = game.move({ from: m.from, to: m.to, promotion: m.promotion ?? undefined }); } catch { /* niżej */ }
    if (move) {
      clearSelection();
      animateMove(move).then(afterMove);
      return;
    }
  }
  if (same !== mine.length || theirs.length !== mine.length) {
    game = new Chess();
    net.broken = false;
    for (let i = 0; i < view.moves.length; i++) {
      const m = view.moves[i];
      try { game.move({ from: m.from, to: m.to, promotion: m.promotion ?? undefined }); }
      catch { net.broken = true; flagMove(i, m); break; }
    }
    selected = null;
    legal = [];
  }
  refresh();
  reportEnd();
  netCamera();
}

/** Widz z obrotem po ruchu: kamera do strony, która ma ruch. Gracz patrzy zawsze od swojej strony. */
function netCamera() {
  if (!net.color && settings.autoRotate) board.setCamera(true);
}

function flagMove(ply, m) {
  if (net.flagged.has(ply) || !net.color) return;
  net.flagged.add(ply);
  call("Flag", browserId, net.code, ply, `nielegalny ruch ${m.from}-${m.to}${m.promotion ?? ""}`);
}

function sendMove(ply, move) {
  call("Move", browserId, net.code, ply, move.from, move.to, move.promotion ?? null).then(res => {
    // Serwer odrzucił (np. partia zmieniła się w międzyczasie) – wracamy do jego stanu.
    if (!res.ok) { if (res.game) applyServer(res.game); info(res.error); }
  });
}

/** Koniec z zasad (mat, pat, remisy) zgłaszają przeglądarki graczy – serwer zapisuje wynik. */
function reportEnd() {
  if (!net?.color || net.view.result || !game.isGameOver()) return;
  const kind = game.isCheckmate() ? "checkmate" : game.isStalemate() ? "stalemate" : game.isInsufficientMaterial() ? "insufficient"
    : game.isThreefoldRepetition() ? "threefold" : game.isDrawByFiftyMoves() ? "fifty" : null;
  if (kind) call("ReportEnd", browserId, net.code, game.history().length, kind);
}

async function netOffer(kind) {
  if (!net?.color) return;
  if (kind === "resign" && !await confirmBox("Na pewno poddać partię?")) return;
  if (kind === "draw" && !await confirmBox("Zaproponować przeciwnikowi remis?")) return;
  const res = kind === "resign" ? await call("Resign", browserId, net.code) : await call("Offer", browserId, net.code, kind);
  if (!res.ok) info(res.error);
}
$("btn-draw").addEventListener("click", () => netOffer("draw"));
$("btn-resign").addEventListener("click", () => netOffer("resign"));
$("offer-yes").addEventListener("click", () => { $("dlg-offer").hidden = true; call("Answer", browserId, net.code, true); });
$("offer-no").addEventListener("click", () => { $("dlg-offer").hidden = true; call("Answer", browserId, net.code, false); });

function info(text, then = null) {
  $("info-text").textContent = text;
  $("dlg-info").hidden = false;
  $("info-ok").onclick = () => { $("dlg-info").hidden = true; then?.(); };
}

const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };

/** Pasek graczy, kod, oczekiwanie na przeciwnika, prośby – po każdej zmianie stanu. */
function netUi() {
  const v = net.view;
  const player = (side, seat) => el("div", { className: "player" + (net.color === side ? " me" : "") },
    el("span", { className: "turn-dot " + (side === "w" ? "white" : "black") }),
    el("b", { textContent: seat.name ?? "— wolne miejsce —" }),
    seat.name ? el("span", { className: seat.online ? "online" : "offline", textContent: seat.online ? "● połączony" : "○ rozłączony" }) : "");
  const bar = $("net-bar");
  bar.replaceChildren(player("w", v.white), player("b", v.black),
    el("div", { className: "meta", textContent: `Partia ${v.code}${v.spectators ? ` · oglądających: ${v.spectators}` : ""}` }));
  if (net.offline) bar.append(el("div", { className: "warn", textContent: "Brak połączenia z serwerem – łączę ponownie…" }));
  if (net.broken) bar.append(el("div", { className: "warn", textContent: "Nielegalny ruch – zgłoszony nauczycielowi" }));
  bar.hidden = false;

  const over = !!v.result;
  const playing = !!net.color && !over;
  $("btn-undo").hidden = $("btn-draw").hidden = $("btn-resign").hidden = !playing;
  $("btn-undo").querySelector(".lbl").textContent = "Poproś o cofnięcie";
  $("btn-undo").title = "Poproś przeciwnika o cofnięcie twojego ostatniego ruchu";
  const myMoves = Math.floor((game.history().length + (net.color === "w" ? 1 : 0)) / 2);
  $("btn-undo").disabled = !playing || v.status !== "playing" || !!v.offer || myMoves === 0;
  $("btn-draw").disabled = !playing || v.status !== "playing" || !!v.offer;
  $("btn-resign").disabled = !playing || v.status !== "playing";
  $("btn-auto").hidden = !!net.color;
  $("menu-new").hidden = true;
  $("menu-sets").textContent = "Wyjdź z partii";

  if (over) $("turn-text").textContent = "Koniec partii";
  else if (v.status === "waiting") $("turn-text").textContent = "Czekamy na drugiego gracza";
  else if (net.color) $("turn-text").textContent = game.turn() === net.color ? "Twój ruch" : "Ruch przeciwnika";
  if (over) $("status-text").textContent = v.result;

  // Okienko na środku / u dołu: kod do przekazania, prośba czekająca na odpowiedź.
  const note = $("net-note");
  note.className = "net-note";
  if (!over && v.status === "waiting") {
    const link = `${location.origin}${location.pathname}?partia=${v.code}`;
    note.replaceChildren(el("p", { textContent: net.color ? "Kod tej partii – przeciwnik wpisuje go w Szachy 3D → Dołącz:" : "Partia czeka na drugiego gracza. Kod:" }),
      el("div", { className: "code", textContent: v.code }), el("p", { className: "link", textContent: link }));
    note.hidden = false;
  } else if (!over && v.offer) {
    const what = v.offer.kind === "undo" ? "cofnięcie ruchu" : "remis";
    if (v.offer.by === net.color) {
      const cancel = el("button", { type: "button", textContent: "Wycofaj prośbę" });
      cancel.addEventListener("click", () => call("CancelOffer", browserId, net.code));
      note.replaceChildren(el("p", { textContent: `Czekasz na odpowiedź przeciwnika: ${what}.` }), cancel);
    } else note.replaceChildren(el("p", { textContent: `${COLOR_NAMES[v.offer.by] === "białe" ? "Białe" : "Czarne"} proszą o ${what}.` }));
    note.classList.add("bottom");
    note.hidden = false;
  } else note.hidden = true;

  // Prośba przeciwnika – okno z odpowiedzią (tylko u gracza, który odpowiada).
  const ask = !over && v.offer && net.color && v.offer.by !== net.color;
  if (ask) $("offer-text").textContent = v.offer.kind === "undo"
    ? `${v[v.offer.by === "w" ? "white" : "black"].name} prosi o cofnięcie ostatniego ruchu. Zgadzasz się?`
    : `${v[v.offer.by === "w" ? "white" : "black"].name} proponuje remis. Zgadzasz się?`;
  $("dlg-offer").hidden = !ask;

  if (over && !net.endShown) { net.endShown = true; showNetEnd(); }
  if (!over) { net.endShown = false; }
}

function showNetEnd() {
  const v = net.view;
  if (!v.result) return;
  const won = net.color && (v.score === "1-0" ? "w" : v.score === "0-1" ? "b" : null);
  $("end-title").textContent = v.result;
  $("end-text").textContent = !net.color ? `${v.white.name ?? "białe"} – ${v.black.name ?? "czarne"}: ${v.score.replaceAll("1/2", "½")}`
    : won === net.color ? "Gratulacje – wygrana!" : won ? "Tym razem przegrana – gratulacje dla przeciwnika." : "Partia zakończona remisem.";
  $("end-new").hidden = $("end-undo").hidden = true;
  $("dlg-end").hidden = false;
}

boot();

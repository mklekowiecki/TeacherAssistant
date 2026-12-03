// Szachy 3D – partia na tablicę interaktywną figurami z modeli STL uczniów.
// Ekrany: wybór zestawu → twórcy zestawu → partia. Zasady: chess.js. Plansza rysowana tylko przy zmianie
// (render na żądanie), figury jako InstancedMesh – po jednym na typ i kolor (12 wywołań rysowania).
// Stan partii (lista ruchów) zapisuje się w przeglądarce osobno dla każdego zestawu.
import { Chess } from "./lib/chess/chess.js";
import * as M from "./chess-models.js";
import { createBoardMesh, pieceTextures, BOARD_STYLES } from "./chess-board.js";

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
const SETTINGS_KEY = "teacherhelp.szachy.ustawienia";

const settings = Object.assign({ autoRotate: true, free: false, top: false, side: "w", board: "wood", pieceTexture: false },
  (() => { try { return JSON.parse(Store.get(SETTINGS_KEY)) ?? {}; } catch { return {}; } })());
const saveSettings = () => Store.set(SETTINGS_KEY, JSON.stringify(settings));

const COLOR_NAMES = { w: "białe", b: "czarne" };
const CAPACITY = { pawn: 8, rook: 10, knight: 10, bishop: 10, queen: 9, king: 1 };
// Notacja po polsku: S – skoczek, G – goniec, W – wieża, H – hetman, K – król.
const PL_SAN = { N: "S", B: "G", R: "W", Q: "H", K: "K" };
const toPolish = san => san.replace(/[NBRQK]/g, c => PL_SAN[c]);

let set = null;
let geometries = null;
let scales = null;
let game = new Chess();
let selected = null;   // zaznaczone pole
let legal = [];        // dozwolone ruchy z zaznaczonego pola
let animating = false;

// ===== Ekrany =====
function showScreen(id) {
  for (const s of ["screen-sets", "screen-credits", "screen-game"]) $(s).hidden = s !== id;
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
  const id = new URLSearchParams(location.search).get("zestaw");
  if (id) await openSet(id);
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
  const list = $("set-list");
  list.replaceChildren();
  if (message) list.append(Object.assign(document.createElement("p"), { className: "error", textContent: message }));
  if (!sets.length) {
    list.append(Object.assign(document.createElement("p"), { className: "muted",
      textContent: "Nie ma jeszcze kompletnego zestawu figur. Nauczyciel tworzy go w panelu: Gry → Szachy 3D." }));
  }
  for (const s of sets) {
    const authors = [...new Set(M.PIECE_TYPES.flatMap(t => s.pieces[t]?.authors ?? []))];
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

async function openSet(id) {
  loading(true);
  try {
    const res = await fetch(`api/chess/sets/${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error("Nie ma takiego zestawu – mógł zostać usunięty.");
    const loaded = await res.json();
    if (!loaded.complete) throw new Error(`Zestaw „${loaded.name}” nie ma jeszcze wszystkich figur.`);
    const geo = await M.loadSet(loaded);
    const broken = M.PIECE_TYPES.filter(t => !geo[t]);
    if (broken.length) throw new Error(`Nie udało się wczytać figur: ${broken.map(t => M.PIECE_NAMES[t].toLowerCase()).join(", ")}.`);
    set = loaded;
    geometries = geo;
    scales = M.pieceScales(set, geometries);
    document.title = `Szachy 3D – ${set.name}`;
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
  const moves = game.history({ verbose: true }).map(m => ({ from: m.from, to: m.to, ...(m.promotion ? { promotion: m.promotion } : {}) }));
  Store.set(gameKey(set.id), JSON.stringify({ moves }));
}

// ===== Twórcy zestawu =====
let credits = null;

function showCredits() {
  $("credits-title").textContent = set.name;
  $("credits-error").textContent = "";
  $("credits-names").replaceChildren(...M.PIECE_TYPES.map(t => {
    const authors = set.pieces[t].authors;
    const div = document.createElement("div");
    div.append(Object.assign(document.createElement("b"), { textContent: M.PIECE_NAMES[t] }),
      Object.assign(document.createElement("span"), { textContent: authors.length ? authors.join(", ") : "autor nieznany",
        className: authors.length ? "" : "muted" }));
    return div;
  }));
  const started = game.history().length > 0;
  $("credits-continue").hidden = !started;
  $("credits-new").classList.toggle("primary", !started);
  $("credits-new").textContent = started ? "Nowa partia" : "Zagraj";
  showScreen("screen-credits");
  credits ??= createCredits();
  credits.show();
}

// Figury w rzędzie (białe), kolumny wyrównane z podpisami pod spodem.
function createCredits() {
  const SPACING = 1.3;
  const fov = 30;
  let top = 1;
  const fit = aspect => {
    if (!view) return;
    const t = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const dWidth = (M.PIECE_TYPES.length * SPACING / 2) / (t * aspect);
    const dHeight = (top * 1.25 / 2) / t;
    const d = Math.max(dWidth, dHeight);
    view.camera.position.set(0, top * 0.55 + d * 0.12, d);
    view.camera.lookAt(0, top * 0.45, 0);
  };
  let view = null;
  view = M.createView($("credits-canvas"), { onResize: fit });
  view.camera.fov = fov;
  const group = new THREE.Group();
  view.scene.add(group);
  return {
    show() {
      for (const child of [...group.children]) { child.material.dispose(); group.remove(child); }
      top = 0.5;
      M.PIECE_TYPES.forEach((t, i) => {
        const x = (i - (M.PIECE_TYPES.length - 1) / 2) * SPACING;
        const mesh = M.pieceMesh(geometries[t], scales[t], "white");
        applyPieceLook(mesh.material, "white", view.renderer);
        mesh.position.set(x, 0, 0);
        mesh.rotation.y = -0.45; // trochę z boku – widać, że to bryła
        group.add(mesh);
        const base = M.squareMesh(x, 0, i % 2 === 0);
        base.scale.set(1.1, 1, 1.1);
        group.add(base);
        top = Math.max(top, geometries[t].boundingBox.max.y * scales[t]);
      });
      view.resize();
      fit(view.camera.aspect);
      view.requestRender();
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
  const view = M.createView($("board-canvas"), { onResize: aspect => cameraFit(aspect) });
  const { scene, camera } = view;

  // Plansza z ramą i opisem pól (a–h, 1–8) – jedna płyta z teksturą drewna albo marmuru (chess-board.js).
  const boardMesh = createBoardMesh(view.renderer, settings.board);
  scene.add(boardMesh);

  // Figury: InstancedMesh na typ i kolor. userData.squares[i] – pole i-tej kopii (do wskazywania palcem).
  const meshes = {};
  for (const type of M.PIECE_TYPES) {
    meshes[type] = {};
    for (const color of ["white", "black"]) {
      const mesh = new THREE.InstancedMesh(new THREE.BufferGeometry(), M.pieceMaterial(color), CAPACITY[type]);
      mesh.userData.squares = [];
      mesh.frustumCulled = false;
      scene.add(mesh);
      meshes[type][color] = mesh;
    }
  }
  const dummy = new THREE.Object3D();
  function refreshPieceLook() {
    for (const type of M.PIECE_TYPES)
      for (const color of ["white", "black"]) applyPieceLook(meshes[type][color].material, color, view.renderer);
    view.requestRender();
  }
  refreshPieceLook();

  function rebuildPieces() {
    for (const type of M.PIECE_TYPES)
      for (const color of ["white", "black"]) meshes[type][color].geometry = geometries[type];
    placePieces();
  }

  // Ustawia kopie figur wg pozycji w chess.js; anim: { paths: { pole docelowe: pozycja startowa }, t: 0..1 }.
  function placePieces(anim = null) {
    for (const type of M.PIECE_TYPES)
      for (const color of ["white", "black"]) { meshes[type][color].count = 0; meshes[type][color].userData.squares = []; }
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
      dummy.position.copy(pos);
      dummy.rotation.set(0, color === "black" ? Math.PI : 0, 0);
      dummy.scale.setScalar(scales[type]);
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
    view.requestRender();
  }

  // Podświetlenia: ostatni ruch, zaznaczone pole, dozwolone ruchy, szach.
  const marks = new THREE.Group();
  scene.add(marks);
  const flat = new THREE.PlaneGeometry(SQ, SQ).rotateX(-Math.PI / 2);
  const dot = new THREE.CircleGeometry(0.16, 24).rotateX(-Math.PI / 2);
  const ring = new THREE.RingGeometry(0.36, 0.47, 32).rotateX(-Math.PI / 2);
  const mat = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  const MATS = { last: mat(0xf5d76e, 0.45), selected: mat(0x4fb3ff, 0.6), move: mat(0x2f9e5b, 0.85),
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
    const side = settings.autoRotate ? game.turn() : settings.side;
    const s = side === "w" ? 1 : -1;
    const k = Math.max(1, 1.3 / camera.aspect);
    if (settings.top) return { pos: new THREE.Vector3(0, 16 * k, 0.01 * s), target: new THREE.Vector3(0, 0, 0), up: new THREE.Vector3(0, 0, -s) };
    return { pos: new THREE.Vector3(0, 10 * k, 9.2 * k * s), target: new THREE.Vector3(0, 0, 0.5 * s), up: new THREE.Vector3(0, 1, 0) };
  }
  let target = new THREE.Vector3();
  function setCamera(animate = true) {
    if (controls && animate) return; // swobodny widok – kamerą steruje użytkownik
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
    setCamera(false);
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
    setBoardStyle(style) { const used = boardMesh.setStyle(style); view.requestRender(); return used; },
    refreshPieceLook,
  };
}

const SQ = M.SQUARE;

// ===== Wygląd figur: gładki kolor albo tekstura (drewno / marmur jak plansza) =====
// Tekstury są wspólne dla planszy i ekranu twórców; powstają przy pierwszym włączeniu i przy zmianie stylu.
let pieceTex = null; // { style, white, black }
function currentPieceTextures(renderer) {
  if (!settings.pieceTexture) return null;
  if (pieceTex?.style !== settings.board) {
    pieceTex?.white.dispose();
    pieceTex?.black.dispose();
    pieceTex = { style: settings.board, ...pieceTextures(settings.board, renderer) };
  }
  return pieceTex;
}
function applyPieceLook(material, color, renderer) {
  const tex = currentPieceTextures(renderer);
  material.map = tex ? tex[color] : null;
  material.color.setHex(tex ? 0xffffff : M.COLORS[color]);
  material.needsUpdate = true;
}
const Y_AXIS = new THREE.Vector3(0, 1, 0);

// ===== Ruchy =====
function onTap(sq) {
  if (animating || !sq) { if (!sq) clearSelection(); return; }
  if (selected && legal.some(m => m.to === sq)) { tryMove(selected, sq); return; }
  const piece = game.get(sq);
  if (!piece) { clearSelection(); return; }
  showCaption(piece);
  if (piece.color === game.turn() && !game.isGameOver() && selected !== sq) {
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
  let move;
  try { move = game.move({ from, to, promotion }); } catch { return; }
  selected = null;
  legal = [];
  saveGame();
  hideCaption();
  // Animacja: przesuwana figura (przy roszadzie także wieża) leci z pola startowego.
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
  refresh();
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
  const authors = set.pieces[type].authors;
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
  $("btn-auto").setAttribute("aria-pressed", String(settings.autoRotate));
  $("btn-free").setAttribute("aria-pressed", String(settings.free));
  const history = game.history();
  const parts = [];
  for (let i = Math.max(0, history.length - 6 - (history.length % 2)); i < history.length; i += 2)
    parts.push(`${i / 2 + 1}. ${toPolish(history[i])}${history[i + 1] ? " " + toPolish(history[i + 1]) : ""}`);
  $("moves").textContent = parts.join("   ");
  board.placePieces();
  board.updateMarks();
}

function showEnd() {
  const text = statusText();
  $("end-title").textContent = text;
  $("end-text").textContent = game.isCheckmate() ? "Gratulacje! Partia zapisana – można ją jeszcze cofnąć albo zacząć nową." : "Partia zakończona.";
  $("dlg-end").hidden = false;
}

// ===== Przyciski =====
function undo() {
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
$("btn-view").addEventListener("click", () => {
  if (settings.autoRotate) settings.top = !settings.top;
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
$("menu-sets").addEventListener("click", () => { location.href = "szachy"; });
const boardLabel = () => { $("menu-board").textContent = `Plansza: ${BOARD_STYLES[settings.board] ?? BOARD_STYLES.wood}`; };
boardLabel();
$("menu-board").addEventListener("click", () => {
  const styles = Object.keys(BOARD_STYLES);
  const next = styles[(styles.indexOf(settings.board) + 1) % styles.length];
  settings.board = board ? board.setBoardStyle(next) : next;
  saveSettings();
  boardLabel();
  board?.refreshPieceLook(); // tekstura figur idzie za stylem planszy
});
const piecesLabel = () => {
  $("menu-pieces").textContent = settings.pieceTexture ? "Figury: z teksturą" : "Figury: gładkie";
  $("menu-pieces").setAttribute("aria-pressed", String(settings.pieceTexture));
};
piecesLabel();
$("menu-pieces").addEventListener("click", () => {
  settings.pieceTexture = !settings.pieceTexture;
  saveSettings();
  piecesLabel();
  board?.refreshPieceLook();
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

boot();

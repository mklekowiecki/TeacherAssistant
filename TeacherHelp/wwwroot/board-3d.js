// Lekcja – tablica misji w 3D: korkowa tablica w drewnianej ramie wisi na ścianie, a misje to kartki przypięte pinezkami.
// Światło, odbicia i cienie są wspólne z Szachami 3D (createView). createBoard() to sama scena; co na niej wisi, mówi collect():
// dla ucznia – missions() na końcu pliku, dla nauczyciela – board-3d-lesson.js.
//
// Układ, treść i obsługa zostają w HTML (lekcja.html, student.js): scena czyta z niego położenie i zawartość kartek
// (board-3d-paint.js) i rysuje je jako bryły, a sam HTML leży na wierzchu niewidoczny – łapie kliknięcia, klawiaturę
// i czytniki ekranu. Punkt tablicy z = 0 jest zawsze dokładnie pod swoim elementem: gdy kamera się odchyla, HTML dostaje
// to samo przekształcenie (matrix3d). Rysujemy tylko wtedy, gdy coś się zmienia.
// Strona musi mieć mapę importów z "three"; moduł wczytuje się przez import() – bez WebGL zostaje tablica płaska.
import { THREE, createView } from "./chess-models.js";
import { scan, paint, paintStamp, signature, STAMP_TURN } from "./board-3d-paint.js";
import * as Models from "./board-3d-models.js";
import { createWindow } from "./board-3d-window.js";

const { U, PIN_DROP } = Models;
const RAD = Math.PI / 180;
const FOV = 30;
const SWAY = { yaw: 5.5, pitch: 3.5 };      // odchylenie kamery za myszą (stopnie)
const INTRO = { yaw: -24, pitch: 9, zoom: 1.22 }; // skąd kamera podchodzi na początku
const CARRY = 0.75;                         // tak wysoko nad tablicą niesie się kartkę
const BLINK = 600;                          // co tyle ms miga nieotwarte zgłoszenie (jak unseen-blink w style.css)
const DRAG = { yaw: 42, pitch: 24 };        // najdalej przeciągnięciem; po puszczeniu widok wraca na wprost
const SUN = new THREE.Vector3(-0.5, 0.78, 1).normalize();
const THEMES = {
  light: { wall: 0xe3ded4, sun: 0xfffaf2, power: 3.5, around: 1 },
  dark: { wall: 0x66707f, sun: 0xffe2bd, power: 2.9, around: 0.5 },
};

export const PIN = { open: 0xe0382f, locked: 0x8b9098, blue: 0x2f6fdf, green: 0x2c9a58 };

const ease = t => 1 - (1 - t) ** 3;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const hash = text => { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };
const randoms = key => { const h = hash(key); return [0, 8, 16, 24].map(s => (h >>> s & 255) / 255); };

/**
 * Tablica 3D dla elementu board (.board). motion() – czy animacje są włączone; onReady() – narysowała się pierwsza klatka;
 * onLost() – karta graficzna zabrała obraz (np. iPad po długiej przerwie), scenę trzeba utworzyć od nowa.
 * collect({ board, place }) – co wisi na tablicy: { items, chain }. items to argumenty createItem().update() z kluczem key
 * i rodzajem item; chain – misje połączone włóczką. place(el) – położenie elementu na tablicy.
 * live – selektor części, której treść zostaje widocznym HTML-em położonym na bryle (dziennik nauczyciela: pola, listy i tabela).
 * Nad nią kamera stoi na wprost, a płótno przewija się razem ze stroną, żeby papier nie odjeżdżał spod tekstu.
 * opens: { dialog, card } – okno, które otwiera się jako kartka zdjęta z tablicy (board-3d-window.js); card() – klucz tej kartki.
 * Bez WebGL rzuca wyjątek.
 */
export function createBoard({ board, collect, motion, onReady, onLost, sway = SWAY, intro = INTRO, live: liveHtml = null, opens = null }) {
  const room = Object.assign(document.createElement("div"), { className: `mission-room${liveHtml ? " sliding" : ""}` });
  const canvas = document.createElement("canvas");
  room.setAttribute("aria-hidden", "true");
  room.append(canvas);
  document.body.prepend(room);

  let raf = 0, then = 0, closed = false;
  let stale = true;                         // HTML się zmienił – przeczytać go przy najbliższej klatce
  let live = false;                         // pierwsza klatka już jest; do tej pory widać tablicę płaską
  let quality = 2;                          // 2 – pełna, 1 – bez cieni i lakieru, 0 – dodatkowo nieruchoma kamera
  let view;
  try { view = createView(canvas, { loop: () => wake(), onResize: resized, sharpest: 2 }); }
  catch (e) { room.remove(); throw e; }
  const { scene, camera, sun, renderer } = view;
  camera.fov = FOV;
  scene.add(sun.target);
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const M = Models.createMaterials(anisotropy), S = Models.createShapes();
  const grain = Models.paperGrain();
  let casters = true;

  function addMesh(parent, geometry, material, { casts = true, receives = true, order = 0 } = {}) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = casts;
    mesh.receiveShadow = receives;
    mesh.renderOrder = order;
    parent.add(mesh);
    return mesh;
  }

  // ===== Ściana, korek i rama =====
  const wall = addMesh(scene, new THREE.BufferGeometry(), M.wall, { casts: false });
  const cork = addMesh(scene, new THREE.BufferGeometry(), M.cork);
  const frame = addMesh(scene, new THREE.BufferGeometry(), M.frame);
  const wallShade = addMesh(scene, new THREE.BufferGeometry(), M.shade, { casts: false, receives: false });
  wall.position.z = -0.27;
  wallShade.position.z = -0.26;
  let built = "";
  function buildBoard({ w, h, band }) {
    const key = [w, h, band].map(v => v.toFixed(3)).join();
    if (key === built) return;
    built = key;
    for (const mesh of [wall, cork, frame, wallShade]) mesh.geometry.dispose();
    const inner = { w: w - 2 * band, h: h - 2 * band };
    wall.geometry = Models.flatGeometry(-40, 30, w + 80, h + 60);
    cork.geometry = Models.flatGeometry(band - 0.02, -band + 0.02, inner.w + 0.04, inner.h + 0.04);
    frame.geometry = Models.frameGeometry(inner.w, inner.h, band);
    frame.position.set(band, -band, 0);
    wallShade.geometry = Models.shadeGeometry(w, h, 0.42);
    wallShade.position.set(w / 2 + 0.05, -h / 2 - 0.1, -0.26);
    casters = true;
  }

  // ===== Kartki i inne rzeczy na tablicy =====

  /** Płótno z teksturą dopasowaną do rozmiaru elementu; draw(ctx) rysuje w pikselach strony. */
  function createFace() {
    const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
    let texture = null;
    return {
      get texture() { return texture; },
      /** Zwraca true, gdy powstała nowa tekstura (trzeba ją podać materiałowi). */
      draw(w, h, draw, scale = sharpness()) {
        const pw = Math.max(1, Math.round(w * scale)), ph = Math.max(1, Math.round(h * scale));
        const fresh = !texture || canvas.width !== pw || canvas.height !== ph;
        if (fresh) {
          canvas.width = pw;
          canvas.height = ph;
          texture?.dispose();
          texture = new THREE.CanvasTexture(canvas);
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.generateMipmaps = false;         // tekst jest prawie 1 : 1 z ekranem; mipmapy tylko by go rozmyły
          texture.minFilter = THREE.LinearFilter;
          texture.anisotropy = anisotropy;
        }
        ctx.setTransform(pw / w, 0, 0, ph / h, 0, 0);
        ctx.clearRect(0, 0, w, h);
        draw(ctx, scale);
        texture.needsUpdate = true;
        return fresh;
      },
      dispose() { texture?.dispose(); },
    };
  }
  const sharpness = () => { const dpr = devicePixelRatio || 1; return quality < 2 ? Math.max(1.5, dpr) : dpr <= 1 ? 2 : Math.min(3, dpr * 1.5); };

  function paintPaper(ctx, w, h, color, random) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.fillStyle = ctx.createPattern(grain, "repeat");
    ctx.translate(-Math.floor(random[0] * 256), -Math.floor(random[1] * 256));
    ctx.scale(0.5, 0.5);
    ctx.fillRect(0, 0, 2 * (w + 256), 2 * (h + 256));
    ctx.restore();
    ctx.strokeStyle = "rgba(70, 45, 15, .16)";       // krawędź papieru
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  }

  function paintFocus(ctx, el, w, h) {
    if (!el.matches(":focus-visible")) return;
    ctx.strokeStyle = "#2f6fdf";
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, w - 8, h - 8);
  }

  /** Na jakiej wysokości leży przycisk p (piksele kartki). Kartka jest wygięta: szeroki musi wystawać ponad nią także przy podwiniętych rogach. */
  const buttonHeight = (height, p) => {
    const at = (kx, ky) => height((p.x + p.w * kx) / U, (p.y + p.h * ky) / U);
    return Math.max(at(0.5, 0.5) + 0.004, Math.max(at(0, 0), at(1, 0), at(0, 1), at(1, 1)) - 0.035);
  };

  /** Prawdziwy przycisk na kartce: plastikowa płytka, która się wciska. */
  function createButton(parent) {
    const face = createFace();
    const material = new THREE.MeshPhysicalMaterial({ roughness: 0.42, clearcoatRoughness: 0.15, userData: { coat: 0.6 } });
    const mesh = addMesh(parent, new THREE.BufferGeometry(), material);
    let size = "", drawn = "", rest = 0, el = null, press = 0;
    return {
      update(part, x, y, z) {
        el = part.el;
        const style = getComputedStyle(el), look = scan(el);
        const { w, h } = part, key = `${w.toFixed(1)},${h.toFixed(1)}`;
        if (key !== size) {
          size = key;
          mesh.geometry.dispose();
          mesh.geometry = Models.plateGeometry(w / U, h / U, 0.075, Math.max(0.05, Math.min(h / 2, parseFloat(style.borderTopLeftRadius) || 0) / U), 0.02);
        }
        const mx = x + w / U / 2, my = y - h / U / 2;
        if (Math.abs(mx - mesh.position.x) + Math.abs(my - mesh.position.y) + Math.abs(z - rest) > 0.001) casters = true;
        mesh.position.set(mx, my, mesh.position.z);
        rest = z;
        const plain = /, 0\)$|^transparent$/.test(style.backgroundColor);
        const lit = el.matches(".unseen") && (!blinks() || performance.now() % (2 * BLINK) >= BLINK);
        const hover = !el.disabled && el.matches(":hover"), focus = el.matches(":focus-visible");
        const state = [signature(look), style.color, style.opacity, hover, focus, lit, sharpness()].join("|");
        if (state === drawn) return false;
        drawn = state;
        const fresh = face.draw(w, h, ctx => {
          ctx.fillStyle = "#fbf8ef";
          ctx.fillRect(0, 0, w, h);
          if (lit || !plain) { ctx.fillStyle = lit ? "#ffb41f" : style.backgroundColor; ctx.fillRect(0, 0, w, h); }
          if (hover) { ctx.fillStyle = plain ? "rgba(47, 111, 223, .10)" : "rgba(255, 255, 255, .14)"; ctx.fillRect(0, 0, w, h); }
          ctx.globalAlpha = Math.max(0.45, Number(style.opacity));
          paint(ctx, look.ops);
          ctx.globalAlpha = 1;
          if (focus) { ctx.strokeStyle = plain ? "#2f6fdf" : "#fff"; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(4, 4, w - 8, h - 8, 5); ctx.stroke(); }
        });
        if (fresh) { material.map = face.texture; material.needsUpdate = true; }
        return true;
      },
      tick(dt) {
        const to = el?.matches(":active") && !el.disabled ? 1 : el?.getAttribute("aria-pressed") === "true" ? 0.6 : 0; // wciśnięty zostaje niżej
        const moving = Math.abs(to - press) > 0.01;
        press = moving ? press + (to - press) * (1 - Math.exp(-dt / 0.04)) : to;
        mesh.position.z = rest - 0.05 * press;
        return moving;
      },
      dispose() { mesh.removeFromParent(); mesh.geometry.dispose(); material.dispose(); face.dispose(); },
    };
  }

  /**
   * Jedna rzecz na tablicy. kind: "sheet" – kartka na pinezce, "tape" – kartka na taśmie, "folder" – teczka,
   * "plaque" – przykręcona tabliczka, "badge" – okrągła przypinka z punktami, "notebook" – kołonotatnik na spirali.
   * glide – przy zmianie miejsca przesuwa się płynnie i można ją nieść za kursorem (hold).
   */
  function createItem(key, { kind, curl = "flat", pinAt = 0.5, glide = false }) {
    const random = randoms(key);
    const root = new THREE.Group();          // stoi w miejscu pinezki
    const body = new THREE.Group();          // to, co wisi: obraca się wokół pinezki
    scene.add(root);
    root.add(body);
    const face = createFace();
    const material = kind === "badge" || kind === "plaque"
      ? new THREE.MeshPhysicalMaterial({ roughness: 0.35, clearcoatRoughness: 0.06, userData: { coat: kind === "badge" ? 1 : 0.5 } })
      : new THREE.MeshStandardMaterial({ roughness: 0.93, side: THREE.DoubleSide });
    const sheet = addMesh(body, new THREE.BufferGeometry(), material);
    const shade = addMesh(root, new THREE.BufferGeometry(), M.shade, { casts: false, receives: false, order: 1 });
    shade.position.z = 0.006;
    let pin = null, backing = null, lock = null, height = () => 0, size = "", drawn = "", stamped = null, first = true;
    let w = 1, h = 1, data = null;
    let lift = 0, tilt = 0, tiltTo = 0, arrive = motion() ? 0 : 1, wait = 0, shake = 0, lean = 0;
    const goal = new THREE.Vector2();
    let held = null, carry = 0;             // dokąd kursor niesie kartkę; carry – jak wysoko już jest (0..1)
    const buttons = [], rings = [], own = [];
    let bar = null, lamp = null;

    const part = (geometry, mat, options) => { own.push(geometry); return addMesh(body, geometry, mat, options); };

    function rebuild() {
      for (const g of own.splice(0)) g.dispose();
      for (const child of [...body.children]) if (child !== sheet && child.userData.fixed) child.removeFromParent();
      const fixed = mesh => { mesh.userData.fixed = true; return mesh; };
      sheet.geometry.dispose();
      shade.geometry.dispose();
      const middle = (0.5 - pinAt) * w;       // pinezka nie zawsze jest pośrodku
      if (kind === "badge") {
        sheet.geometry = Models.badgeGeometry(w / 2);
        sheet.position.y = PIN_DROP - h / 2;
        height = () => 0.1;
        const rim = fixed(addMesh(body, S.ring, M.brass));
        rim.scale.set(w / 2, w / 2, 0.35);
        rim.position.set(0, PIN_DROP - h / 2, 0.045);
      } else if (kind === "plaque") {
        sheet.geometry = Models.plateGeometry(w, h, 0.09, 0.07, 0.022);
        sheet.position.set(0, PIN_DROP - h / 2, 0.02);
        height = () => 0.11;
        for (const x of [-1, 1]) {
          const screw = fixed(addMesh(body, S.screw, M.brass)), slot = fixed(addMesh(body, S.slot, M.dark, { casts: false }));
          screw.position.set(x * (w / 2 - 0.19), PIN_DROP - h / 2, 0.11);
          slot.position.copy(screw.position).setZ(0.1465);
          slot.rotation.z = 0.7 + x * 0.5;
        }
      } else {
        const made = Models.sheetGeometry(w, h, curl, random);
        sheet.geometry = made.geometry;
        sheet.position.x = middle;
        height = made.height;
        if (kind === "folder") {
          const back = fixed(part(Models.folderBackGeometry(w, h), M.folder));
          back.position.x = middle;
          [[0.05, -0.02, 0.012], [-0.04, 0.02, -0.014]].forEach(([dx, dy, turn], i) => {
            const page = fixed(part(new THREE.PlaneGeometry(w * 0.88, h * 0.9), M.blank));
            page.position.set(middle + dx, PIN_DROP - h / 2 + 0.085 + dy, 0.028 + i * 0.012);
            page.rotation.z = turn;
          });
        }
        if (kind === "tape" && curl === "strip") { // pasek przyklejony za oba końce
          for (const x of [-1, 1]) {
            const strip = fixed(part(new THREE.PlaneGeometry(0.44, 0.22), M.tape, { casts: false, order: 3 }));
            strip.position.set(x * (w / 2 - 0.02), PIN_DROP - h / 2 + x * 0.02, 0.06);
            strip.rotation.z = x * 0.09 + 0.03;
          }
        } else if (kind === "tape") {
          const strip = fixed(part(new THREE.PlaneGeometry(0.95, 0.27), M.tape, { casts: false, order: 3 }));
          strip.position.set(0.04, PIN_DROP - 0.01, 0.075);
          strip.rotation.z = 0.05;
        }
        if (kind === "notebook") {
          const cover = fixed(part(Models.plateGeometry(w + 0.14, h + 0.1, 0.05, 0.07, 0.015), M.cover));
          cover.position.set(0, PIN_DROP - h / 2 - 0.02, 0.012);
          const under = fixed(part(new THREE.PlaneGeometry(w, h), M.blank)); // następna strona, lekko wysunięta
          under.position.set(0.03, PIN_DROP - h / 2 - 0.03, 0.074);
          const coils = coilsAt(), spiral = new THREE.InstancedMesh(S.coil, M.steel, coils.length), at = new THREE.Matrix4();
          coils.forEach((x, i) => spiral.setMatrixAt(i, at.makeTranslation(x - w / 2, PIN_DROP, 0.07)));
          spiral.castShadow = spiral.receiveShadow = true;
          spiral.frustumCulled = false;
          fixed(spiral);
          body.add(spiral);
          for (const x of [-1, 1]) {
            const pin = fixed(addMesh(body, S.pin, M.pin(PIN.blue)));
            pin.position.set(x * (w / 2 - 0.2), 0, 0.075);
            pin.rotation.set(0.12, x * 0.14, 0);
          }
        }
      }
      shade.geometry = kind === "badge" ? Models.shadeGeometry(w * 0.86, h * 0.86, 0.22) : Models.shadeGeometry(w, h);
      shade.position.set(middle + 0.02, PIN_DROP - h / 2 - 0.035, 0.006);
      if (backing) { backing.geometry.dispose(); backing.geometry = backingGeometry(); }
    }
    /** Kółka spirali kołonotatnika: odległości od lewego brzegu; brzegi zostają na pinezki. */
    const coilsAt = () => {
      const n = Math.max(2, Math.round((w - 1) / 0.27));
      return Array.from({ length: n }, (_, i) => 0.5 + (w - 1) * i / (n - 1));
    };
    const backingGeometry = () => Models.sheetGeometry(w + 0.18, h + 0.18, "backing", random).geometry;

    function setPin(color) {
      if (color == null) return;
      if (!pin) {
        pin = addMesh(root, S.pin, M.pin(color));
        pin.rotation.set((random[0] - 0.5) * 0.35, (random[1] - 0.5) * 0.35, 0);
        pin.position.z = height(w * pinAt, PIN_DROP) - 0.012;
      }
      pin.material = M.pin(color);
      pin.position.z = height(w * pinAt, PIN_DROP) - 0.012;
    }

    /** Bieżąca misja leży na niebieskiej podkładce – widać ją od razu. */
    function setCurrent(on) {
      if (on === !!backing) return;
      if (on) {
        backing = addMesh(body, backingGeometry(), M.card);
        backing.position.y = 0.09;
        backing.position.z = 0.004;
      } else { backing.geometry.dispose(); backing.removeFromParent(); backing = null; }
      casters = true;
    }

    function setLocked(on) {
      if (on && !lock) {
        lock = new THREE.Group();
        addMesh(lock, S.lockBody, M.brass).position.set(0, -0.12, 0);
        addMesh(lock, S.lockShackle, M.steel).position.set(0, -0.02, 0.042);
        const hole = addMesh(lock, S.keyhole, M.dark, { casts: false }), slot = addMesh(lock, S.keyslot, M.dark, { casts: false });
        hole.position.set(0, -0.105, 0.0862);
        slot.position.set(0, -0.14, 0.0862);
        body.add(lock);
      }
      if (lock) lock.position.set(w / 2 - 0.3, PIN_DROP - h + 0.34, height(w - 0.3, h - 0.34) + 0.012);
      if (lock) lock.rotation.z = (random[2] - 0.5) * 0.3;
      if (!on && lock) {
        const open = lock;
        lock = null;
        if (first || !motion()) open.removeFromParent();
        else dropLock(open);
      }
    }

    function drawFace() {
      const { look, el, stamp } = data;
      return face.draw(look.w, look.h, (ctx, scale) => {
        if (kind === "badge") paintBadge(ctx, look);
        else if (kind === "plaque") paintPlaque(ctx, look);
        else paintPaper(ctx, look.w, look.h, look.color, random);
        if (kind === "notebook") paintPage(ctx, look);
        if (data.bar) paintGroove(ctx, data.bar);
        paint(ctx, look.ops);
        if (stamp && stamped === stamp.key) paintStamp(ctx, { ...stamp, scale });
        if (el.tabIndex >= 0) paintFocus(ctx, el, look.w, look.h);
      }, kind === "notebook" ? 1 : sharpness()); // na stronie notatnika nie ma tekstu, a jest wielka
    }

    /** Strona notatnika: czerwony margines i dziurki na spiralę. */
    function paintPage(ctx, { h }) {
      ctx.fillStyle = "rgba(224, 68, 62, .5)";
      ctx.fillRect(11, 0, 2, h);
      ctx.fillStyle = "#2a2622";
      for (const x of coilsAt()) { ctx.beginPath(); ctx.arc(x * U, 9, 3.6, 0, 7); ctx.fill(); }
    }

    function paintBadge(ctx, { w, h, color }) {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, "#fffdf3"); g.addColorStop(0.74, color); g.addColorStop(0.78, "#e7c260"); g.addColorStop(1, "#b98524");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    function paintPlaque(ctx, { w, h }) {
      paintPaper(ctx, w, h, "#fbf6e8", random);
      ctx.strokeStyle = "rgba(122, 79, 29, .5)";
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.roundRect(8, 8, w - 16, h - 16, 4); ctx.stroke();
    }

    /** Rowek, w którym leży pasek postępu. */
    function paintGroove(ctx, p) {
      const g = ctx.createLinearGradient(0, p.y, 0, p.y + p.h);
      g.addColorStop(0, "#6f6552"); g.addColorStop(0.45, "#b3a88f"); g.addColorStop(1, "#d8cfb9");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.roundRect(p.x, p.y, p.w, p.h, p.h / 2); ctx.fill();
    }

    /** Pasek postępu: zielony wałek pod szkłem, w rowku tabliczki albo kartki. */
    function updateBar() {
      const p = data.bar;
      if (!bar) {
        bar = { group: new THREE.Group(), shown: 0, to: 0 };
        bar.rod = addMesh(bar.group, S.rod, M.fill);
        bar.start = addMesh(bar.group, S.ball, M.fill);
        bar.end = addMesh(bar.group, S.ball, M.fill);
        bar.glass = addMesh(bar.group, S.rod, M.glass, { casts: false, receives: false, order: 4 });
        body.add(bar.group);
      }
      const r = p.h / U / 2;
      bar.w = p.w / U;
      bar.r = r * 0.78;
      const top = x => height(x / U, p.y / U + r);
      bar.group.position.set(p.x / U - w * pinAt, PIN_DROP - p.y / U - r, Math.max(top(p.x), top(p.x + p.w / 2), top(p.x + p.w)) - 0.002);
      bar.glass.scale.set(bar.w - 2 * r, r, r);
      bar.glass.position.x = bar.w / 2;
      bar.to = p.value;
      if (first || !motion()) bar.shown = bar.to;
      showBar();
    }
    function showBar() {
      const { r, shown, w: length } = bar, from = r * 1.3, to = Math.max(from, length - r * 1.3), at = from + (to - from) * shown;
      for (const mesh of [bar.rod, bar.start, bar.end]) mesh.visible = shown > 0.001;
      bar.start.scale.setScalar(r); bar.end.scale.setScalar(r);
      bar.start.position.x = from;
      bar.end.position.x = at;
      bar.rod.scale.set(Math.max(0.001, at - from), r, r);
      bar.rod.position.x = (from + at) / 2;
    }

    return {
      key, root, kind, glide,
      get el() { return data.el; },
      get stampPlace() { return data.stamp && { x: data.stamp.x / U - w / 2, y: PIN_DROP - data.stamp.y / U, w: data.stamp.w / U, h: data.stamp.h / U }; },
      get body() { return body; },
      get sheet() { return sheet; },
      get w() { return w; },
      get h() { return h; },
      /** Kartka zdjęta z tablicy (otwarta misja): zostaje po niej pinezka. */
      take(off) { sheet.visible = shade.visible = !off; casters = true; },
      /** Niesie kartkę do punktu { x, y } sceny; null – puszcza, wraca na swoje miejsce. */
      hold(at) { held = at; },
      /** Zwraca na siebie uwagę: kartka się zakołysze. */
      nudge(strength = 1) { if (motion()) shake = Math.max(shake, strength); },
      /**
       * next: { el, x, y – lewy górny róg na tablicy, look – ze scan(), tilt, locked – z kłódką, current – na niebieskiej podkładce,
       * pin – kolor pinezki, bar – pasek postępu { x, y, w, h, value 0..1 }, lamp – dioda { x, y }, liftable – unosi się pod myszą,
       * stamp – pieczątka { key, text, color, x, y, w, h, quiet – od razu odbita, bez stempla } }. snap – od razu na miejsce.
       */
      update(next, snap = false) {
        data = next;
        const { look } = next;
        w = look.w / U;
        h = look.h / U;
        goal.set(next.x / U + w * pinAt, -next.y / U - PIN_DROP);
        if (first || snap || !glide || !motion()) root.position.set(goal.x, goal.y, root.position.z);
        const newSize = `${look.w.toFixed(1)},${look.h.toFixed(1)}`;
        const resized = newSize !== size;
        if (resized) { size = newSize; rebuild(); casters = true; }
        tiltTo = next.tilt * RAD;
        if (first || !motion()) tilt = tiltTo;
        setPin(next.pin);
        setCurrent(!!next.current);
        setLocked(!!next.locked);
        // Nowa pieczątka: najpierw przychodzi stempel (strike), a odcisk zostaje dopiero po nim.
        let strike = false;
        if (next.stamp?.key !== stamped) {
          if (next.stamp && !next.stamp.quiet && !first && motion()) strike = true;
          else {
            if (next.stamp && !first && motion()) shake = 0.6;
            stamped = next.stamp?.key ?? null;
          }
        }
        const state = [signature(look), stamped, next.stamp?.color, next.el.matches(":focus-visible"), sharpness()].join("|");
        if (state !== drawn) {
          drawn = state;
          if (drawFace()) { material.map = face.texture; material.needsUpdate = true; }
        }
        if (next.bar) updateBar();
        if (next.lamp) {
          lamp ??= addMesh(body, S.ball, M.lamp, { casts: false });
          lamp.scale.setScalar(0.042);
          lamp.position.set(next.lamp.x / U - w * pinAt, PIN_DROP - next.lamp.y / U, height(next.lamp.x / U, next.lamp.y / U) + 0.008);
        }
        if (lamp) lamp.visible = !!next.lamp;
        const keys = look.parts.filter(p => p.el.localName === "button");
        while (buttons.length > keys.length) buttons.pop().dispose();
        keys.forEach((p, i) => {
          buttons[i] ??= createButton(body);
          buttons[i].update(p, p.x / U - w * pinAt, PIN_DROP - p.y / U, buttonHeight(height, p));
        });
        // Odznaki dostają złoty rant.
        const medals = next.medals ?? [];
        while (rings.length > medals.length) rings.pop().removeFromParent();
        medals.forEach((m, i) => {
          rings[i] ??= addMesh(body, S.ring, M.brass);
          rings[i].scale.set(m.w / U / 2, m.w / U / 2, 0.24);
          rings[i].position.set((m.x + m.w / 2) / U - w * pinAt, PIN_DROP - (m.y + m.h / 2) / U, height((m.x + m.w / 2) / U, (m.y + m.h / 2) / U) + 0.012);
        });
        if (first) { wait = next.delay ?? 0; first = false; }
        return strike;
      },
      /** Stempel dotknął kartki. */
      stampNow() {
        stamped = data.stamp?.key ?? null;
        drawn = "";
        if (drawFace()) { material.map = face.texture; material.needsUpdate = true; }
        shake = 1;
      },
      tick(dt) {
        let moving = false;
        if (!motion()) { wait = 0; arrive = 1; shake = 0; }
        if (wait > 0) { wait -= dt; moving = true; }
        else if (arrive < 1) { arrive = Math.min(1, arrive + dt / 0.55); moving = casters = true; }
        if (kind === "notebook") data.el.classList.toggle("landed", arrive === 1); // tekst na stronie dopiero, gdy notatnik już wisi
        if (glide) {
          const to = held ?? goal, dx = to.x - root.position.x, dy = to.y - root.position.y, up = held ? 1 : 0;
          const k = motion() ? 1 - Math.exp(-dt / (held ? 0.045 : 0.1)) : 1;
          if (Math.abs(dx) + Math.abs(dy) > 0.002) { root.position.x += dx * k; root.position.y += dy * k; moving = casters = true; }
          else { root.position.x = to.x; root.position.y = to.y; }
          if (Math.abs(up - carry) > 0.004) { carry = motion() ? carry + (up - carry) * (1 - Math.exp(-dt / 0.08)) : up; moving = casters = true; }
          else carry = up;
          const swing = clamp(-dx * 0.5, -0.3, 0.3) * carry;                  // niesiona kartka zostaje z tyłu za ręką
          lean = Math.abs(swing - lean) > 0.002 ? lean + (swing - lean) * (1 - Math.exp(-dt / 0.06)) : swing;
          shade.visible = carry < 0.15;
        }
        if (tilt !== tiltTo) {                                                // w nowym miejscu kartka wisi trochę inaczej
          tilt = Math.abs(tiltTo - tilt) > 0.0005 ? tilt + (tiltTo - tilt) * (1 - Math.exp(-dt / 0.1)) : tiltTo;
          moving = casters = true;
        }
        const up = data.liftable && !dialogOpen && !held
          ? data.el.matches(":active") ? 0.45 : data.el.matches(":hover, :focus-visible") ? 1 : 0 : 0;
        if (Math.abs(up - lift) > 0.004) {
          lift = motion() ? lift + (up - lift) * (1 - Math.exp(-dt / 0.075)) : up;
          moving = casters = true;
        } else lift = up;
        if (shake > 0) { shake = Math.max(0, shake - dt / 0.45); moving = casters = true; }
        const a = ease(arrive);
        root.visible = arrive > 0;
        root.position.z = (1 - a) * 2.6 + carry * CARRY;
        // Kartka odchyla się od tablicy dołem, wisząc na pinezce.
        body.rotation.z = tilt * (1 - 0.8 * lift) + lean + (1 - a) * (random[3] - 0.5) * 0.9 + Math.sin(shake * 22) * shake * 0.02;
        body.rotation.x = -0.17 * lift;
        body.scale.setScalar(1 + 0.035 * lift);
        for (const b of buttons) if (b.tick(dt)) moving = casters = true;
        if (bar && Math.abs(bar.to - bar.shown) > 0.0005) {
          bar.shown += (bar.to - bar.shown) * (1 - Math.exp(-dt / 0.28));
          if (Math.abs(bar.to - bar.shown) < 0.001) bar.shown = bar.to;
          showBar();
          moving = casters = true;
        }
        return moving;
      },
      dispose() {
        root.removeFromParent();
        data?.el.classList.remove("landed");
        for (const g of own) g.dispose();
        for (const b of buttons) b.dispose();
        sheet.geometry.dispose();
        shade.geometry.dispose();
        backing?.geometry.dispose();
        material.dispose();
        face.dispose();
      },
    };
  }

  // ===== Włóczka między pinezkami =====
  // Zrobiona misja: gruba czerwona włóczka do następnej pinezki, dalej – cienka jasna nitka. Na końcu rzędu włóczka
  // zawija na dwóch mosiężnych pinezkach i wraca przerwą między rzędami, żeby nie zasłaniać kartek.
  const strings = new THREE.Group();
  scene.add(strings);
  const NECK = 0.125, TACK = 0.045;
  let strung = "";
  let growing = null;                       // { mesh, count, t } – włóczka właśnie dochodzi do następnej misji
  let doneBefore = null;

  function layStrings(notes) {
    const key = JSON.stringify(notes.map(n => [Math.round(n.x), Math.round(n.y), Math.round(n.w), Math.round(n.h), n.done]));
    if (key === strung) return;
    strung = key;
    for (const mesh of strings.children) if (mesh.userData.own) mesh.geometry.dispose();
    strings.clear();
    growing = null;
    casters = true;
    const pinOf = n => new THREE.Vector3((n.x + n.w / 2) / U, -n.y / U - PIN_DROP, NECK);
    const span = (a, b, sag) => {
      const n = Math.max(3, Math.round(a.distanceTo(b) / 0.35));
      return Array.from({ length: n }, (_, i) => { const t = i / n, p = a.clone().lerp(b, t); p.y -= sag * 4 * t * (1 - t); return p; });
    };
    notes.slice(1).forEach((to, i) => {
      const from = notes[i], a = pinOf(from), b = pinOf(to);
      let path;
      if (to.y - from.y < Math.min(from.h, to.h) * 0.6) path = [...span(a, b, 0.03 + a.distanceTo(b) * 0.008), b];
      else {
        const row = notes.filter(n => Math.abs(n.y - from.y) < from.h * 0.6), below = notes.filter(n => Math.abs(n.y - to.y) < to.h * 0.6);
        const gap = -(Math.max(...row.map(n => n.y + n.h)) + Math.min(...below.map(n => n.y))) / 2 / U;
        const x = (from.x + from.w) / U + 0.14;
        const corners = [new THREE.Vector3(x, a.y - 0.05, TACK), new THREE.Vector3(x, gap, TACK)];
        path = [...span(a, corners[0], 0.03), ...span(corners[0], corners[1], 0), ...span(corners[1], b, 0.04), b];
        for (const c of corners) addMesh(strings, S.tack, M.brass).position.set(c.x, c.y, 0);
      }
      const fresh = from.done && doneBefore && !doneBefore.has(from.number) && motion();
      for (const done of fresh ? [false, true] : [from.done]) {
        const mesh = addMesh(strings, Models.yarnGeometry(path, done ? 0.021 : 0.0105), done ? M.yarn : M.thread);
        mesh.userData.own = true;
        if (done && fresh) { growing = { mesh, count: mesh.geometry.index.count, t: 0 }; mesh.geometry.setDrawRange(0, 0); }
      }
      for (const [at, done] of [[a, from.done], [b, from.done]]) {
        if (!done) continue;
        const loop = addMesh(strings, S.loop, M.yarn);
        loop.position.copy(at);
      }
    });
    doneBefore = new Set(notes.filter(n => n.done).map(n => n.number));
  }

  // ===== Stempel i spadające kłódki =====
  const stamper = new THREE.Group();
  stamper.visible = false;
  scene.add(stamper);
  const knob = addMesh(stamper, S.knob, M.handle);
  const block = addMesh(stamper, new THREE.BufferGeometry(), M.block), rubber = addMesh(stamper, new THREE.BufferGeometry(), M.rubber);
  knob.position.z = 0.24;
  block.position.z = 0.05;
  const strikes = [];                       // kartki czekające na stempel
  let strike = null;                        // { item, t, hit }

  function tickStamper(dt) {
    if (!strike) {
      if (win?.active) return false;         // stempel czeka, aż kartka wróci na tablicę
      const item = strikes.shift();
      if (!item) return false;
      const place = item.stampPlace;
      if (!place || !items.has(item.key)) return true;
      block.geometry.dispose(); rubber.geometry.dispose();
      block.geometry = Models.plateGeometry(place.w + 0.1, place.h + 0.1, 0.2, 0.05, 0.03);
      rubber.geometry = Models.plateGeometry(place.w + 0.04, place.h + 0.04, 0.06, 0.03, 0.005);
      strike = { item, t: 0, hit: false, at: item.body.localToWorld(new THREE.Vector3(place.x, place.y, 0.09)) };
      stamper.visible = true;
    }
    strike.t += dt;
    const { t, at } = strike;
    // Uderzenie, chwila docisku i powrót; ręka przychodzi z prawej strony, z góry.
    const away = t < 0.32 ? 1 - (t / 0.32) ** 3 : t < 0.46 ? 0 : ((t - 0.46) / 0.42) ** 2;
    stamper.position.set(at.x + away * 1.1, at.y + away * 0.5, at.z + away * 5);
    stamper.rotation.set(-0.35 * away, 0.45 * away, STAMP_TURN * -1 + 0.3 * away);
    casters = true;
    if (t >= 0.32 && !strike.hit) { strike.hit = true; strike.item.stampNow(); }
    if (t > 0.88 || !motion()) {
      if (!strike.hit) strike.item.stampNow();
      strike = null;
      stamper.visible = false;
    }
    return true;
  }

  const falling = [];
  function dropLock(lock) {
    scene.attach(lock);
    falling.push({ lock, t: 0, x: 0.35 + Math.random() * 0.4, spin: 2 + Math.random() * 3 });
  }
  function tickFalling(dt) {
    for (const f of [...falling]) {
      f.t += dt;
      const t = Math.max(0, f.t - 0.25);     // najpierw szarpnięcie kłódki, potem spada
      f.lock.position.x += t ? f.x * dt : Math.sin(f.t * 60) * 0.006;
      f.lock.position.z += t ? 1.4 * dt : 0.3 * dt;
      f.lock.position.y -= t * 14 * dt;
      f.lock.rotation.z -= t ? f.spin * dt : 0;
      f.lock.rotation.x += t ? f.spin * 0.6 * dt : 0;
      if (f.t > 1.6) { f.lock.removeFromParent(); falling.splice(falling.indexOf(f), 1); }
      casters = true;
    }
    return falling.length > 0;
  }

  // ===== HTML → scena =====
  const items = new Map();
  let layout = null;                        // tablica na stronie: left, top (od początku strony), w, h, band
  let dialogOpen = false;                   // otwarte jest jakieś okno
  let covered = false;                      // …i to nie okno misji – ono jest częścią sceny
  const win = opens && createWindow({
    scene, M, S, addMesh, createFace, createButton, paintPaper, buttonHeight, motion,
    item: key => items.get(key), live: () => live && !!layout, moved: () => { casters = true; },
  }, opens);

  // Miganie zależy też od ustawień systemu, tak samo jak miganie komórek w tabeli (unseen-blink w style.css).
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const blinks = () => motion() && !reduced.matches;
  let blinking = 0;
  function read() {
    stale = false;
    const own = board.style.transform;
    board.style.transform = "none";
    const r = board.getBoundingClientRect();
    if (!r.width || !canvas.clientWidth) { board.style.transform = own; layout = null; return; }
    const place = el => { const b = el.getBoundingClientRect(); return { x: b.left - r.left, y: b.top - r.top }; };
    const band = parseFloat(getComputedStyle(board).borderLeftWidth) / U;
    const before = built;
    layout = { left: r.left + scrollX, top: r.top + scrollY, w: r.width / U, h: r.height / U, band };
    const { items: next, chain = [] } = collect({ board, place });
    buildBoard(layout);
    const snap = built !== before;          // zmienił się rozmiar tablicy – rzeczy od razu na nowych miejscach
    const seen = new Set(next.map(n => n.key));
    for (const [key, item] of items) if (!seen.has(key)) { item.dispose(); items.delete(key); casters = true; }
    for (const n of next) {
      let item = items.get(n.key);
      if (!item) { items.set(n.key, item = createItem(n.key, n.item)); casters = true; }
      if (item.update(n, snap) && strike?.item !== item && !strikes.includes(item)) strikes.push(item);
    }
    board.style.transform = own;            // dopiero tu: createButton().update() też czyta HTML
    layStrings(chain);
    clearTimeout(blinking);
    if (blinks() && next.some(n => n.look.parts.some(p => p.el.matches(".unseen"))))
      blinking = setTimeout(refresh, BLINK - performance.now() % BLINK + 15);
  }

  // ===== Kamera =====
  // Na wprost piksel strony to 1/100 jednostki na płaszczyźnie tablicy, więc tekst ma ten sam rozmiar co w HTML.
  const cam = { yaw: 0, pitch: 0, zoom: 1 };
  const aim = { yaw: 0, pitch: 0 };         // dokąd zmierza: za myszą
  const drag = { on: false, id: null, x: 0, y: 0, yaw: 0, pitch: 0 };
  let lit = "";

  function moveCamera(dt) {
    const still = !motion() || quality === 0 || covered || dialogOpen && !win?.active;
    const yaw = drag.on ? drag.yaw : still ? 0 : aim.yaw, pitch = drag.on ? drag.pitch : still ? 0 : aim.pitch;
    const near = 1 - Math.exp(-dt / (drag.on ? 0.05 : 0.22));
    const done = Math.abs(yaw - cam.yaw) < 0.01 && Math.abs(pitch - cam.pitch) < 0.01 && Math.abs(cam.zoom - 1) < 0.0005;
    if (done || !motion() && !drag.on) { cam.yaw = yaw; cam.pitch = pitch; cam.zoom = 1; return !done; }
    cam.yaw += (yaw - cam.yaw) * near;
    cam.pitch += (pitch - cam.pitch) * near;
    cam.zoom += (1 - cam.zoom) * (1 - Math.exp(-dt / 0.3));
    return true;
  }

  const target = new THREE.Vector3(), toPage = new THREE.Matrix4(), page = new THREE.Matrix4();
  /** Przekształcenie CSS elementu, którego lewy górny róg jest w punkcie (left, top) okna; plane – z pikseli elementu do sceny. */
  function css(plane, left, top) {
    const W = canvas.clientWidth, H = canvas.clientHeight, V = liveHtml ? innerHeight : H;
    page.set(W / 2, 0, 0, W / 2 - left, 0, -H / 2, 0, V / 2 - top, 0, 0, 1, 0, 0, 0, 0, 1);      // obraz → piksele od rogu elementu
    toPage.copy(plane).premultiply(camera.matrixWorldInverse).premultiply(camera.projectionMatrix).premultiply(page);
    return `matrix3d(${toPage.elements.map(v => v.toFixed(9)).join()})`;
  }

  const boardPlane = new THREE.Matrix4().makeScale(1 / U, -1 / U, 1 / U);
  function placeCamera() {
    // H – wysokość płótna; przy przewijanym (liveHtml) wystaje ono poza okno z góry i z dołu, a widok liczymy dla samego okna (V).
    const W = canvas.clientWidth, H = canvas.clientHeight, V = liveHtml ? innerHeight : H;
    if (liveHtml) canvas.style.transform = `translateY(${scrollY - (H - V) / 2}px)`;
    camera.fov = 2 * Math.atan(H / V * Math.tan(FOV / 2 * RAD)) / RAD;
    const dist = V / 2 / U / Math.tan(FOV / 2 * RAD) * cam.zoom;
    const left = layout.left - scrollX, top = layout.top - scrollY;            // tablica w oknie, w pikselach
    target.set((W / 2 - left) / U, -(V / 2 - top) / U, 0);
    const yaw = cam.yaw * RAD, pitch = cam.pitch * RAD;
    camera.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(dist).add(target);
    camera.near = dist * 0.25;
    camera.far = dist * 6;
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    camera.lookAt(target);
    camera.updateMatrixWorld();

    // Niewidoczny HTML leży dokładnie na narysowanej tablicy – inaczej przy odchylonej kamerze klikałoby się obok kartek.
    const straight = Math.abs(cam.yaw) < 0.01 && Math.abs(cam.pitch) < 0.01 && cam.zoom < 1.001;
    board.style.transform = !live || straight ? "none" : css(boardPlane, left, top);
    return { target, dist: dist / cam.zoom, W, V, straight, css };
  }

  /** Punkt sceny na wysokości z nad tablicą, który widać pod punktem okna (x, y). */
  function pointAt(x, y, z) {
    const H = canvas.clientHeight, V = liveHtml ? innerHeight : H;
    const p = new THREE.Vector3(x / canvas.clientWidth * 2 - 1, (V / 2 - y) / (H / 2), 0.5).unproject(camera).sub(camera.position);
    return p.multiplyScalar((z - camera.position.z) / p.z).add(camera.position);
  }

  /** Mapa cieni obejmuje to, co widać, z zapasem na przewijanie – przeliczamy ją co kawałek, a nie co klatkę. */
  const lightView = new THREE.Matrix4(), corner = new THREE.Vector3();
  function aimSun() {
    const halfW = canvas.clientWidth / 2 / U + 1.6, halfH = canvas.clientHeight / 2 / U + 2.6;
    const x = Math.round(target.x), y = Math.round(target.y / 2) * 2;
    const key = [x, y, halfW.toFixed(2), halfH.toFixed(2)].join();
    if (key === lit) return;
    lit = key;
    casters = true;
    sun.target.position.set(x, y, 0);
    sun.position.copy(SUN).multiplyScalar(30).add(sun.target.position);
    sun.target.updateMatrixWorld();
    lightView.lookAt(sun.position, sun.target.position, sun.up).setPosition(sun.position).invert();
    const box = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity, near: Infinity, far: -Infinity };
    for (const cx of [x - halfW, x + halfW]) for (const cy of [y - halfH, y + halfH]) for (const cz of [-0.3, 3]) {
      corner.set(cx, cy, cz).applyMatrix4(lightView);
      box.left = Math.min(box.left, corner.x); box.right = Math.max(box.right, corner.x);
      box.bottom = Math.min(box.bottom, corner.y); box.top = Math.max(box.top, corner.y);
      box.near = Math.min(box.near, -corner.z); box.far = Math.max(box.far, -corner.z);
    }
    // Kartka misji obraca się w locie wyżej niż wszystko inne – mapa musi ją objąć, żeby rzucała cały cień.
    if (win) for (const cx of [x - halfW, x + halfW]) for (const cy of [y - halfH, y + halfH])
      box.near = Math.min(box.near, -corner.set(cx, cy, 8).applyMatrix4(lightView).z);
    box.near = Math.max(0.5, box.near - 1);
    box.far += 1;
    Object.assign(sun.shadow.camera, box);
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.normalBias = 0.012;
    sun.shadow.bias = -0.0006;
  }

  function applyTheme() {
    const theme = THEMES[document.documentElement.dataset.theme] ?? THEMES.light;
    M.wall.color.setHex(theme.wall);
    sun.color.setHex(theme.sun);
    sun.intensity = theme.power;
    scene.environmentIntensity = theme.around;
    refresh();
  }

  // ===== Klatki =====
  let prepared = "no";
  async function prepare() {
    if (prepared !== "no") return;
    prepared = "working";
    try { await view.compile(); }
    finally { prepared = "yes"; wake(); }
  }

  // Słaby komputer: gdy klatki długo trwają, najpierw wyłączamy cienie i lakier, potem ruch kamery za myszą.
  let slow = 0;
  function watchSpeed(ms) {
    if (ms > 1000) { slow = 0; return; }     // karta w tle, a nie wolna grafika
    slow = ms > 42 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow < 24 || quality === 0) return;
    slow = 0;
    quality--;
    if (quality === 1) view.setEffects(false);
    refresh();
  }

  function step(now) {
    raf = 0;
    if (closed) return;
    const passed = now - then, dt = clamp(passed / 1000, 0, 0.05);
    then = now;
    if (stale) { read(); win?.refresh(); }
    room.classList.toggle("empty", !layout);
    if (!layout) { win?.drop(); return; }
    if (prepared !== "yes") { placeCamera(); aimSun(); prepare(); return; }
    let moving = moveCamera(dt);
    live = true;
    const shot = placeCamera();
    aimSun();
    for (const item of items.values()) if (item.tick(dt)) moving = true;
    if (win?.tick(dt)) moving = true;
    win?.place(shot);
    if (tickStamper(dt)) moving = true;
    if (tickFalling(dt)) moving = true;
    if (growing) {
      growing.t = Math.min(1, growing.t + dt / 0.9);
      growing.mesh.geometry.setDrawRange(0, Math.floor(growing.count * ease(growing.t) / 6) * 6);
      if (growing.t === 1) growing = null;
      moving = casters = true;
    }
    view.render(casters);
    casters = false;
    onReady?.();
    onReady = null;
    if (moving) { watchSpeed(passed); wake(); }
  }
  function wake() {
    if (raf || closed) return;
    if (performance.now() - then > 100) then = performance.now() - 16;       // pierwszy krok po przerwie – zwykłej długości
    raf = requestAnimationFrame(step);
  }
  function refresh() { stale = true; wake(); }
  /** Zmiana rozmiaru czyści płótno, więc rysujemy od razu – inaczej tablica mrugałaby przy każdej zmianie wielkości okna. */
  function resized() {
    refresh();
    if (!live) return;
    cancelAnimationFrame(raf);
    step(performance.now());
  }

  // ===== Zdarzenia =====
  const stop = new AbortController();
  const on = (el, type, handler, options = {}) => el.addEventListener(type, handler, { signal: stop.signal, ...options });
  const changes = new MutationObserver(records => {
    // Sygnał o nowej prośbie albo zgłoszeniu (lesson-alerts.js) – karteczka się kołysze.
    for (const { target: el, attributeName } of records)
      if (attributeName === "class" && el.matches(".alert-flash")) items.get(el.id)?.nudge(3);
    refresh();
  });
  changes.observe(board, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "disabled", "aria-valuenow", "aria-pressed"] });
  const themes = new MutationObserver(applyTheme);
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const dialogs = new MutationObserver(() => {
    const open = [...document.querySelectorAll("dialog[open]")];
    dialogOpen = open.length > 0;
    win?.sync();
    covered = open.some(dialog => dialog !== win?.dialog);
    aim.yaw = aim.pitch = 0;
    wake();
  });
  dialogs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
  const sizes = new ResizeObserver(refresh);
  sizes.observe(board);
  sizes.observe(document.body);              // tablica przesuwa się też wtedy, gdy zmieni się wysokość nagłówka
  const pages = new MutationObserver(refreshWindow);
  if (win) {
    pages.observe(win.dialog, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "disabled", "aria-pressed"] });
    sizes.observe(win.dialog);
    for (const type of ["pointerover", "pointerout", "pointerdown", "pointerup", "focusin", "focusout", "keyup"]) on(win.dialog, type, refreshWindow);
  }
  function refreshWindow() { if (win.active) { win.refresh(); wake(); } }
  on(board, "load", refresh, { capture: true });                             // obrazki nagród
  on(board, "scroll", refresh, { capture: true, passive: true });            // lista przewijana na karteczce
  on(document, "animationend", e => { if (e.target.contains(board)) refresh(); });                // wejście sekcji przesuwa tablicę
  // Ruch myszy po tabeli dziennika nic nie zmienia w scenie, a zmienia element co chwilę.
  for (const type of ["pointerover", "pointerout", "pointerdown", "pointerup", "focusin", "focusout", "keyup"])
    on(board, type, e => { if (!liveHtml || !e.target.closest(`${liveHtml} table`)) refresh(); });
  on(window, "pointerup", refresh);
  on(window, "scroll", wake, { passive: true });
  on(document, "visibilitychange", wake);

  let settling = 0;
  on(window, "pointermove", e => {
    if (drag.on && e.pointerId === drag.id) {
      drag.yaw = clamp(drag.yaw - (e.clientX - drag.x) * 0.14, -DRAG.yaw, DRAG.yaw);
      if (e.pointerType === "mouse") drag.pitch = clamp(drag.pitch + (e.clientY - drag.y) * 0.1, -DRAG.pitch, DRAG.pitch);
      drag.x = e.clientX;
      drag.y = e.clientY;
      wake();
    } else if (e.pointerType === "mouse") {
      // Nad otwartą kartką kamera stoi na wprost; obok niej odchyla się, a gdy mysz się zatrzyma, wraca – tekst znów jest ostry.
      const still = liveHtml && e.target.closest?.(liveHtml) || win?.active && (e.target !== win.dialog || document.activeElement?.localName === "textarea");
      clearTimeout(settling);
      if (win?.active) settling = setTimeout(() => { aim.yaw = aim.pitch = 0; wake(); }, 900);
      aim.yaw = still ? 0 : clamp(e.clientX / innerWidth * 2 - 1, -1, 1) * sway.yaw;
      aim.pitch = still ? 0 : -clamp(e.clientY / innerHeight * 2 - 1, -1, 1) * sway.pitch;
      wake();
    }
  }, { passive: true });
  on(document.documentElement, "pointerleave", () => { aim.yaw = aim.pitch = 0; wake(); });
  // Obrót: myszą za puste miejsce tablicy albo ściany, palcem – w poziomie, także zaczynając na kartce (pionowo strona się przewija).
  const area = board.parentElement;
  on(window, "pointerdown", e => {
    if (e.button || !(win?.active && e.target === win.dialog || area.contains(e.target) || e.target === document.body || e.target === document.documentElement || e.target === area.parentElement)) return;
    if (e.pointerType === "mouse" && e.target.closest("a, button, input, textarea, [tabindex]")) return;
    if (e.target.closest("[draggable=true]") || liveHtml && e.target.closest(liveHtml)) return;
    Object.assign(drag, { on: true, id: e.pointerId, x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch });
    document.body.classList.toggle("board-grabbed", e.pointerType === "mouse");
    wake();
  });
  for (const type of ["pointerup", "pointercancel"]) on(window, type, e => {
    if (e.pointerId !== drag.id) return;
    drag.on = false;
    drag.id = null;
    if (e.pointerType !== "mouse") aim.yaw = aim.pitch = 0;
    document.body.classList.remove("board-grabbed");
    wake();
  });
  // Zmiana kolejności kartek (draggable w HTML): kartka odrywa się od tablicy i idzie za kursorem, a pozostałe się rozsuwają.
  let carried = null;                       // { item, dx, dy } – dx, dy: od kursora do pinezki
  const nothing = Object.assign(new Image(), { src: "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" });
  on(board, "dragstart", e => {
    const item = live && [...items.values()].find(i => i.glide && i.el === e.target);
    if (!item) return;
    e.dataTransfer.setDragImage(nothing, 0, 0);
    const at = pointAt(e.clientX, e.clientY, 0);
    carried = { item, dx: item.root.position.x - at.x, dy: item.root.position.y - at.y };
  });
  on(document, "dragover", e => {
    if (!carried) return;
    const at = pointAt(e.clientX, e.clientY, CARRY);
    carried.item.hold({ x: at.x + carried.dx, y: at.y + carried.dy });
    wake();
  });
  for (const type of ["drop", "dragend"]) on(document, type, () => { carried?.item.hold(null); carried = null; refresh(); });

  on(canvas, "webglcontextlost", () => { dispose(); onLost?.(); });

  function dispose() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    clearTimeout(blinking);
    clearTimeout(settling);
    stop.abort();
    for (const o of [changes, themes, dialogs, sizes, pages]) o.disconnect();
    win?.dispose();
    document.body.classList.remove("board-grabbed");
    board.style.transform = "";
    for (const item of items.values()) item.dispose();
    scene.traverse(o => { o.geometry?.dispose(); if (o.material) { for (const v of Object.values(o.material)) if (v?.isTexture) v.dispose(); o.material.dispose(); } });
    view.dispose();
    renderer.forceContextLoss();             // przeglądarka trzyma tylko kilkanaście obrazów WebGL naraz
    room.remove();
  }

  // Pierwsze ujęcie: kamera podchodzi z boku i staje na wprost, a kartki przypinają się po kolei.
  if (motion()) Object.assign(cam, intro);
  applyTheme();
  return { dispose, refresh };
}

/** Pieczątka na kartce z jej elementu HTML (część ze scan()). */
export const stampOf = (part, quiet = false) => part && {
  key: part.el.textContent, text: part.el.textContent, color: getComputedStyle(part.el).color, quiet,
  x: part.x + part.w / 2, y: part.y + part.h / 2, w: part.w, h: part.h,
};

// ===== Tablica misji ucznia (lekcja.html) =====

// Rzeczy z boku i u góry tablicy: Id elementu, rodzaj bryły, przekrzywienie i kolor pinezki.
const EXTRAS = [
  { id: "progress", kind: "plaque", tilt: 0 },
  { id: "class-note", kind: "tape", curl: "note", tilt: 0.8 },
  { id: "hands-bar", kind: "sheet", curl: "sticky", tilt: -1.4, pin: PIN.blue },
  { id: "materials", kind: "folder", curl: "folder", tilt: 1.2, pin: PIN.blue, pinAt: 0.8 },
  { id: "points", kind: "badge", tilt: 6 },
  { id: "my-awards", kind: "sheet", curl: "note", tilt: -0.8, pin: PIN.green },
];

function missions({ board, place }) {
  const items = [];
  const chain = [...board.querySelectorAll(".note")].map((el, i) => {
    const look = scan(el, ".note-pin, .stamp, .note-lock"), at = place(el), number = el.dataset.number;
    const locked = el.matches(".note-locked");
    items.push({
      key: `note-${number}`, item: { kind: "sheet", curl: "note" }, el, look, ...at, locked, liftable: !locked,
      tilt: -parseFloat(el.style.getPropertyValue("--tilt")) || 0, current: el.matches(".note-current"),
      pin: locked ? PIN.locked : PIN.open, delay: 0.12 + Math.min(i, 14) * 0.045, stamp: stampOf(look.parts.find(p => p.el.matches(".stamp"))),
    });
    return { number, ...at, w: look.w, h: look.h, done: el.matches(".note-done") };
  });
  for (const extra of EXTRAS) {
    const el = document.getElementById(extra.id);
    if (!el?.offsetWidth) continue;
    const look = scan(el, "button, .progress-bar"), at = place(el);
    const medals = [...el.querySelectorAll(".award-pic")].map(m => { const b = m.getBoundingClientRect(), p = place(m); return { x: p.x - at.x, y: p.y - at.y, w: b.width, h: b.height }; });
    const bar = look.parts.find(p => p.el.matches(".progress-bar"));
    items.push({ key: extra.id, item: extra, el, look, ...at, tilt: extra.tilt, pin: extra.pin, medals, delay: 0.3,
      bar: bar && { ...bar, value: Number(bar.el.getAttribute("aria-valuenow")) / 100 } });
  }
  return { items, chain };
}

export const createMissionBoard = options => createBoard({ ...options, collect: missions });

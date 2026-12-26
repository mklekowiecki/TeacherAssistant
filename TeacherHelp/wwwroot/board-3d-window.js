// Okno misji w scenie 3D: kartka odrywa się od tablicy, odwraca w locie i staje przed uczniem jako strona z zeszytu
// ze spinaczem i zakładkami; po zamknięciu wraca pod swoją pinezkę. Scenę i kamerę daje board-3d.js.
//
// Okno (<dialog>) zostaje zwykłym HTML-em: scena rysuje papier, zakładki, żółtą karteczkę i przyciski, a tekst, linie, pola
// i przewijanie leżą na wierzchu. Na wprost okno nie ma żadnego przekształcenia, więc tekst jest ostry; w locie i przy
// odchylonej kamerze dostaje to samo przekształcenie co kartka. Klasa in-scene (style.css) chowa to, co rysuje scena.
import { THREE } from "./chess-models.js";
import * as Models from "./board-3d-models.js";

const { U, PIN_DROP } = Models;
const Z = 1.6;                              // tak wysoko nad tablicą trzyma się otwartą kartkę
const ARC = 0.5;                            // taki odstęp od tablicy ma w połowie lotu, gdy jest zwrócona do niej krawędzią
const OPEN = 0.75, CLOSE = 0.5;             // czas lotu (s)
const DIM = 0.5;                            // przyciemnienie tablicy pod kartką
const TEXT = 0.03;                          // wysokość, na której leży HTML – jak papier pośrodku kartki
const TUCK = 0.16;                          // tyle zakładki chowa się za kartką
const LEAF = [0.6, 0.4, 1, 0];              // „losowe” wygięcie – zawsze to samo, żeby rogi nie wchodziły na przyciski
const UNDER = [0.6, 0.4, 0.45, 0];          // następne strony są podwinięte słabiej, inaczej przebijałyby przez róg pierwszej
// Lampa nad kartką: o tyle papier jest jaśniejszy niż rzeczy na tablicy – to ma się wygodnie czytać, także w ciemnym motywie.
const LAMP = { light: [1.04, 1.05, 1.08], dark: [1.3, 1.45, 1.8] };

const ease = t => 1 - (1 - t) ** 3;
const UP = new THREE.Vector3(0, 1, 0), STRAIGHT = new THREE.Quaternion();

/**
 * stage – scena z createBoard(); dialog – okno, card() – klucz kartki, z której się otwiera.
 * Okno śledzi samo atrybut open (sync), więc strona dalej używa zwykłego showModal() i close().
 */
export function createWindow(stage, { dialog, card }) {
  const { scene, M, S, addMesh, createFace, createButton, paintPaper, buttonHeight, motion } = stage;
  const form = dialog.querySelector(".task-form"), comment = dialog.querySelector(".teacher-comment");
  const tabs = [...dialog.querySelectorAll(".task-tabs button")];

  const root = new THREE.Group();           // środek kartki
  const back = new THREE.Group();           // kartka z tablicy: odwrotna strona otwartej
  const page = new THREE.Group();           // otwarta kartka
  root.visible = false;
  root.add(back, page);
  scene.add(root);
  back.rotation.y = Math.PI;

  const nothing = new THREE.BufferGeometry();
  const paper = color => new THREE.MeshStandardMaterial({ color, roughness: 0.93, side: THREE.DoubleSide });
  const nextPages = paper(0xffffff);
  const cardMesh = addMesh(back, nothing, M.blank);
  const face = createFace();
  const leaf = addMesh(page, new THREE.BufferGeometry(), paper(0xffffff));
  const under = [[0.035, -0.045, -0.022, 0.005], [-0.03, -0.06, -0.044, -0.006]].map(([x, y, z, turn]) => { // następne strony, lekko wysunięte
    const mesh = addMesh(page, new THREE.BufferGeometry(), nextPages);
    mesh.userData.shift = [x, y, z];
    mesh.rotation.z = turn;
    return mesh;
  });
  const flaps = tabs.map(el => ({ el, mesh: addMesh(page, new THREE.BufferGeometry(), paper(0xffffff)), size: "" }));
  const memo = addMesh(page, new THREE.BufferGeometry(), paper(0xffffff));
  const tape = addMesh(memo, new THREE.PlaneGeometry(0.7, 0.19), M.tape, { casts: false, order: 5 });
  const clip = addMesh(page, S.clip, M.steel);
  const shade = addMesh(page, new THREE.BufferGeometry(), M.shade, { casts: false, receives: false, order: 3 });
  const dim = addMesh(scene, new THREE.PlaneGeometry(300, 300),
    new THREE.MeshBasicMaterial({ color: 0x1c1006, transparent: true, opacity: 0, depthWrite: false }), { casts: false, receives: false, order: 2 });
  dim.position.z = 0.35;                    // nad pinezkami, a pod kartką
  dim.visible = false;
  const buttons = new Map();                // element → przycisk na kartce

  let on = false;                           // kartka jest w powietrzu albo otwarta
  let key = null;                           // kartka, z której się otworzyła
  let t = 0;                                // 0 – na tablicy, 1 – przed uczniem
  let stale = true, layout = null, size = "", drawn = "", height = () => 0, memoSize = "";

  function read() {
    stale = false;
    if (!dialog.open) return;               // po zamknięciu kartka wraca z ostatnim wyglądem
    const own = dialog.style.transform;
    dialog.style.transform = "none";
    const d = dialog.getBoundingClientRect(), f = form.getBoundingClientRect();
    if (f.width) {
      layout = { left: d.left, top: d.top, x: f.left - d.left, y: f.top - d.top, cx: f.left + f.width / 2, cy: f.top + f.height / 2, w: f.width / U, h: f.height / U };
      build(f);
    }
    dialog.style.transform = own;
  }

  function build(f) {
    const { w, h } = layout, style = getComputedStyle(form), css = name => style.getPropertyValue(name).trim(), margin = parseFloat(css("--margin-at"));
    const place = el => { const b = el.getBoundingClientRect(); return { el, x: b.left - f.left, y: b.top - f.top, w: b.width, h: b.height }; };
    const shape = `${f.width.toFixed(1)},${f.height.toFixed(1)}`;
    if (shape !== size) {
      size = shape;
      const made = Models.sheetGeometry(w, h, "leaf", LEAF);
      leaf.geometry.dispose();
      shade.geometry.dispose();
      leaf.geometry = made.geometry;
      height = made.height;
      leaf.position.y = h / 2 - PIN_DROP;
      for (const mesh of under) {
        const [x, y, z] = mesh.userData.shift;
        mesh.geometry.dispose();
        mesh.geometry = Models.sheetGeometry(w, h, "leaf", UNDER).geometry;
        mesh.position.set(x, h / 2 - PIN_DROP + y, z);
      }
      shade.geometry = Models.shadeGeometry(w, h, 0.5);
      shade.position.set(0.12, -0.24, -0.4);
      stage.moved();
    }
    const lamp = LAMP[document.documentElement.dataset.theme] ?? LAMP.light;
    const tint = (material, color) => { const c = material.color.set(color); c.setRGB(c.r * lamp[0], c.g * lamp[1], c.b * lamp[2]); };
    tint(leaf.material, "#fff");
    tint(nextPages, css("--next-page"));
    const paint = [size, css("--paper"), css("--margin-line"), margin, devicePixelRatio].join("|");
    if (paint !== drawn) {
      drawn = paint;
      const fresh = face.draw(f.width, f.height, ctx => {
        paintPaper(ctx, f.width, f.height, css("--paper"), LEAF);
        ctx.fillStyle = css("--margin-line");
        ctx.fillRect(margin, 0, 2, f.height);
      }, Math.max(1, devicePixelRatio || 1));
      if (fresh) { leaf.material.map = face.texture; leaf.material.needsUpdate = true; }
    }

    for (const flap of flaps) {
      const p = place(flap.el), active = flap.el.matches(".active"), tall = p.h / U + TUCK, next = `${p.w.toFixed(1)},${p.h.toFixed(1)}`;
      if (next !== flap.size) {
        flap.size = next;
        flap.mesh.geometry.dispose();
        flap.mesh.geometry = Models.plateGeometry(p.w / U, tall, 0.025, 0.09, 0.006);
      }
      flap.mesh.position.set((p.x + p.w / 2) / U - w / 2, h / 2 - p.y / U - tall / 2, active ? -0.012 : -0.075);
      tint(flap.mesh.material, css(active ? "--paper" : flap.el.matches(":hover") ? "--next-page" : "--secret"));
    }

    memo.visible = !!comment.offsetWidth;
    if (memo.visible) {
      const p = place(comment), turn = new DOMMatrixReadOnly(getComputedStyle(comment).transform), next = `${comment.offsetWidth},${comment.offsetHeight}`;
      const mw = comment.offsetWidth / U, mh = comment.offsetHeight / U, mx = (p.x + p.w / 2) / U, my = (p.y + p.h / 2) / U;
      if (next !== memoSize) {
        memoSize = next;
        memo.geometry.dispose();
        memo.geometry = Models.sheetGeometry(mw, mh, "memo", LEAF).geometry.translate(0, mh / 2 - PIN_DROP, 0);
      }
      memo.position.set(mx - w / 2, h / 2 - my, height(mx, my));
      memo.rotation.z = -Math.atan2(turn.b, turn.a);
      tint(memo.material, css("--sticky"));
      tape.position.set(0, mh / 2, 0.03);
      tape.rotation.z = 0.05;
    }

    clip.visible = margin > 40;             // spinacz siedzi na marginesie, bo tam nie ma tekstu; na telefonie się nie mieści
    clip.position.set(margin / 2 / U - w / 2, h / 2, 0.02);
    clip.rotation.z = 0.06;

    const shown = [...dialog.querySelectorAll(".hand-button, .confirm-actions button")].filter(el => el.offsetWidth);
    for (const [el, button] of buttons) if (!shown.includes(el)) { button.dispose(); buttons.delete(el); }
    for (const el of shown) {
      if (!buttons.has(el)) buttons.set(el, createButton(page));
      const p = place(el);
      buttons.get(el).update(p, p.x / U - w / 2, h / 2 - p.y / U, buttonHeight(height, p));
    }
  }

  function begin() {
    stage.item(key)?.take(false);
    key = card();
    on = true;
    t = 0;
    stale = true;
    dialog.classList.add("in-scene");
    if (motion() && stage.item(key)) dialog.style.opacity = "0"; // do połowy obrotu widać jeszcze kartkę z tablicy
    stage.item(key)?.take(true);
    root.visible = dim.visible = true;
  }

  function finish() {
    if (!on) return;
    on = false;
    const item = stage.item(key);
    item?.take(false);
    if (!dialog.open) item?.nudge();
    key = null;
    t = 0;
    cardMesh.geometry = nothing;
    root.visible = dim.visible = false;
    dialog.classList.remove("in-scene");
    dialog.style.transform = dialog.style.opacity = "";
    // Zdjęcie klasy nie przerywa przejścia display i overlay – bez tego na koniec mignęłoby płaskie okno z tłem.
    if (!dialog.open) for (const showing of dialog.getAnimations()) showing.cancel();
    document.body.classList.remove("window-3d");
    stage.moved();
  }

  const from = new THREE.Vector3(), goal = new THREE.Vector3(), last = new THREE.Vector3();
  const turn = new THREE.Quaternion(), flip = new THREE.Quaternion(), grown = new THREE.Vector3(), flat = new THREE.Matrix4();

  return {
    dialog,
    /** Kartka jest poza tablicą: leci albo leży przed uczniem. */
    get active() { return on; },
    /** Okno się otworzyło albo zamknęło – wywołać od razu, zanim przeglądarka je pokaże. */
    sync() {
      if (dialog.open && stage.live() && (!on || card() !== key)) begin();
      if (on && dialog.open) document.body.classList.add("window-3d"); // nagłówek strony ustępuje kartce miejsca
    },
    /** Treść albo wygląd okna się zmieniły. */
    refresh() { stale = true; },
    tick(dt) {
      if (!on) return false;
      if (stale) read();
      const to = dialog.open ? 1 : 0, before = t;
      if (!motion() || !stage.item(key)) t = to;
      else t = Math.min(1, Math.max(0, t + (to ? dt / OPEN : -dt / CLOSE)));
      if (!to && t === 0) { finish(); return true; }
      let moving = t !== before;
      for (const button of buttons.values()) if (button.tick(dt)) moving = true;
      if (moving) stage.moved();
      return moving;
    },
    /** Po ustawieniu kamery: target i dist – jej cel i odległość na wprost, W × V – okno, straight – patrzy na wprost, css() – z createBoard(). */
    place({ target, dist, W, V, straight, css }) {
      if (!on || !layout) return;
      const k = (dist - Z) / dist, e = ease(t), { w, h } = layout; // k: bliżej kamery kartka musi być mniejsza, żeby zgadzała się z HTML
      goal.set(target.x + (layout.cx - W / 2) / U * k, target.y - (layout.cy - V / 2) / U * k, Z);
      root.position.copy(goal);
      root.quaternion.identity();
      page.scale.set(k, k, k);
      const item = stage.item(key);
      if (e < 1 && item) {
        item.body.updateWorldMatrix(true, false);
        item.body.matrixWorld.decompose(from, turn, grown);
        from.set(0, PIN_DROP - item.h / 2, 0).applyMatrix4(item.body.matrixWorld);
        root.position.lerpVectors(from, goal, e);
        root.quaternion.copy(turn).slerp(STRAIGHT, e).multiply(flip.setFromAxisAngle(UP, (from.x < goal.x ? 1 : -1) * Math.PI * (1 - e)));
        const wide = item.w * grown.x * (1 - e) + w * k * e, tall = item.h * grown.y * (1 - e) + h * k * e;
        root.position.z += Math.sin(Math.PI * e) * (wide / 2 + ARC); // szeroka kartka obraca się wyżej, żeby nie zahaczyć o tablicę
        page.scale.set(wide / w, tall / h, k);
        back.scale.set(wide / item.w, tall / item.h, 1);
        cardMesh.geometry = item.sheet.geometry;
        cardMesh.material = item.sheet.material;
        cardMesh.position.y = item.h / 2 - PIN_DROP;
      }
      page.visible = e >= 0.5;              // zamiana stron, gdy kartka jest zwrócona do nas krawędzią
      back.visible = !page.visible;
      if (!dialog.open && back.visible) document.body.classList.remove("window-3d");
      dim.position.x = target.x;
      dim.position.y = target.y;
      dim.material.opacity = DIM * e;
      if (last.distanceToSquared(root.position) > 1e-6) { last.copy(root.position); stage.moved(); }

      dialog.style.opacity = page.visible ? "" : "0";
      if (t === 1 && straight) { dialog.style.transform = "none"; return; }
      page.updateWorldMatrix(true, false);
      flat.makeScale(1 / U, -1 / U, 1 / U).setPosition(-layout.x / U - w / 2, layout.y / U + h / 2, TEXT).premultiply(page.matrixWorld);
      dialog.style.transform = css(flat, layout.left, layout.top);
    },
    /** Kartka od razu na tablicy (koniec lekcji, wyłączone 3D). Otwarte okno zostaje – w płaskiej wersji. */
    drop: finish,
    dispose() {
      finish();
      for (const button of buttons.values()) button.dispose();
      buttons.clear();
      face.dispose();
    },
  };
}

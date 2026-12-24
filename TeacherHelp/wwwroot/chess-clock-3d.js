// Szachy 3D – elektroniczny zegar szachowy na blacie obok planszy: dwa wyświetlacze i dwa przyciski, każdy przy swoim
// graczu (białe z przodu, czarne z tyłu). Przycisk gracza, którego czas płynie, jest podniesiony i świeci – jego trzeba
// nacisnąć. Cyfry i napisy są zwrócone do swojego gracza, więc przeciwnik widzi je do góry nogami – jak na prawdziwym
// zegarze leżącym na stole. Tylko w widoku 2D (diagram) oba wyświetlacze czyta się od strony patrzącego.
// Czas liczy chess-clock.js.
import { THREE } from "./chess-models.js";
import { BOARD_HEIGHT } from "./chess-board.js";
import { left, timeText } from "./chess-clock.js";

// Zegar leży po prawej stronie białych (jak zwykle na turniejach – z boku, pośrodku planszy).
const X = 6.1, WIDTH = 2.1, LENGTH = 4.1, HEIGHT = 0.5;
const DISPLAY = { w: 1.8, h: 1.14, z: 0.68 };
const BUTTON = { w: 1.5, h: 0.5, z: 1.62, up: 0.17, down: 0.05 };
/** Od takich proporcji ekranu zegar mieści się obok planszy w zwykłym widoku; na węższych kamera musi się oddalić. */
export const CLOCK_ASPECT = 1.6;

const PX = 300; // pikseli tekstury na jednostkę sceny

/** Prostokąt o zaokrąglonych rogach z fazą, leżący na wysokości 0. */
function slab(width, length, height, radius, bevel) {
  const w = width / 2 - bevel, l = length / 2 - bevel, r = radius;
  const shape = new THREE.Shape();
  shape.moveTo(-w + r, -l);
  shape.lineTo(w - r, -l); shape.quadraticCurveTo(w, -l, w, -l + r);
  shape.lineTo(w, l - r); shape.quadraticCurveTo(w, l, w - r, l);
  shape.lineTo(-w + r, l); shape.quadraticCurveTo(-w, l, -w, l - r);
  shape.lineTo(-w, -l + r); shape.quadraticCurveTo(-w, -l, -w + r, -l);
  return new THREE.ExtrudeGeometry(shape, { depth: height - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: 3, curveSegments: 6 }).rotateX(-Math.PI / 2).translate(0, bevel, 0);
}

// Cyfry siedmiosegmentowe jak na prawdziwym wyświetlaczu: góra, prawa góra, prawy dół, dół, lewy dół, lewa góra, środek.
const SEGMENTS = { 0: "abcdef", 1: "bc", 2: "abged", 3: "abgcd", 4: "fgbc", 5: "afgcd", 6: "afgedc", 7: "abc", 8: "abcdefg", 9: "abcdfg" };

function drawDigit(ctx, x, y, w, h, digit, on, off) {
  const t = w * 0.2, g = t * 0.14, m = h / 2;
  const across = cy => [[t * 0.5 + g, cy], [t + g, cy - t / 2], [w - t - g, cy - t / 2], [w - t * 0.5 - g, cy], [w - t - g, cy + t / 2], [t + g, cy + t / 2]];
  const down = (cx, y0, y1) => [[cx, y0 + g], [cx + t / 2, y0 + t / 2 + g], [cx + t / 2, y1 - t / 2 - g], [cx, y1 - g], [cx - t / 2, y1 - t / 2 - g], [cx - t / 2, y0 + t / 2 + g]];
  const shapes = { a: across(t / 2), g: across(m), d: across(h - t / 2),
    f: down(t / 2, t / 2, m), b: down(w - t / 2, t / 2, m), e: down(t / 2, m, h - t / 2), c: down(w - t / 2, m, h - t / 2) };
  for (const [name, points] of Object.entries(shapes)) {
    ctx.fillStyle = SEGMENTS[digit].includes(name) ? on : off;
    ctx.beginPath();
    points.forEach(([px, py], i) => ctx[i ? "lineTo" : "moveTo"](x + px, y + py));
    ctx.fill();
  }
}

/** Czas wyśrodkowany w polu o podanej szerokości; dwukropek i przecinek są wąskie. */
function drawTime(ctx, text, left, top, width, height, on, off) {
  const narrow = c => c === ":" || c === ",";
  const units = [...text].reduce((sum, c) => sum + (narrow(c) ? 0.42 : 1.16), -0.16);
  const w = Math.min(height * 0.56, width / units);
  const h = Math.min(height, w / 0.5);
  let x = left + (width - units * w) / 2;
  const y = top + (height - h) / 2;
  for (const c of text) {
    if (narrow(c)) {
      const s = w * 0.17;
      ctx.fillStyle = on;
      for (const cy of c === ":" ? [0.32, 0.68] : [0.94]) ctx.fillRect(x + w * 0.13 - s / 2, y + h * cy - s / 2, s, s);
      x += w * 0.42;
    } else {
      drawDigit(ctx, x, y, w, h, c, on, off);
      x += w * 1.16;
    }
  }
}

const NAMES = { w: "BIAŁE", b: "CZARNE" };
const LCD = { running: "#d3e0b0", stopped: "#98a48a", over: "#e8a08e" };
const INK = "#1b2118";

function drawDisplay(ctx, { side, text, state, note }) {
  const { width: W, height: H } = ctx.canvas;
  ctx.fillStyle = LCD[state];
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(0, 0, 0, .45)";
  ctx.lineWidth = 10;
  ctx.strokeRect(0, 0, W, H);
  ctx.font = `700 ${H * 0.15}px "Segoe UI", system-ui, sans-serif`;
  ctx.textBaseline = "middle";
  const y = H * 0.16;
  ctx.beginPath();
  ctx.arc(W * 0.08, y, H * 0.055, 0, 2 * Math.PI);
  ctx.fillStyle = side === "w" ? "#fffaf0" : INK;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.textAlign = "left";
  ctx.fillText(NAMES[side], W * 0.14, y + 2);
  ctx.textAlign = "right";
  ctx.fillText(note, W * 0.95, y + 2);
  drawTime(ctx, text, W * 0.06, H * 0.31, W * 0.88, H * 0.58, INK, "rgba(0, 0, 0, .055)");
}

/**
 * Zegar do sceny. show(zegar albo null, koniec partii) odświeża wyświetlacze i przyciski – zwraca, czy trzeba
 * przerysować ("casters": przesunął się też cień). hit(raycaster) – dotknięta połowa zegara i odległość.
 */
export function createClock() {
  const group = new THREE.Group();
  group.position.set(X, -BOARD_HEIGHT, 0);
  group.visible = false;
  const plastic = new THREE.MeshPhysicalMaterial({ color: 0x2b2f38, roughness: 0.5, clearcoatRoughness: 0.4 });
  plastic.userData.coat = 0.25;
  const body = new THREE.Mesh(slab(WIDTH, LENGTH, HEIGHT, 0.24, 0.05), plastic);
  body.castShadow = body.receiveShadow = true;
  group.add(body);

  const buttonShape = slab(BUTTON.w, BUTTON.h, 0.3, 0.14, 0.04);
  const halves = {};
  let flat = false;
  for (const [side, dir] of [["w", 1], ["b", -1]]) {
    const canvas = Object.assign(document.createElement("canvas"), { width: DISPLAY.w * PX, height: DISPLAY.h * PX });
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    const display = new THREE.Mesh(new THREE.PlaneGeometry(DISPLAY.w, DISPLAY.h).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
    display.position.set(0, HEIGHT + 0.004, dir * DISPLAY.z);
    display.onBeforeRender = (renderer, scene, camera) => {
      const turn = (flat ? camera.position.z < 0 : side === "b") ? Math.PI : 0;
      if (display.rotation.y === turn) return;
      display.rotation.y = turn;
      display.updateMatrixWorld();
    };
    const button = new THREE.Mesh(buttonShape, new THREE.MeshPhysicalMaterial({ color: 0x5b616d, roughness: 0.45, clearcoatRoughness: 0.3 }));
    button.material.userData.coat = 0.3;
    button.position.set(0, 0, dir * BUTTON.z);
    button.castShadow = button.receiveShadow = true;
    group.add(display, button);
    halves[side] = { ctx: canvas.getContext("2d"), texture, button, key: "", up: null };
  }

  return {
    group,
    /** Widok 2D: napisy obu graczy „do góry” dla patrzącego; w 3D każdy wyświetlacz jest zwrócony do swojego gracza. */
    setFlat(on) { flat = on; },
    show(clock, over = false) {
      if (!clock) {
        const was = group.visible;
        group.visible = false;
        return was ? "casters" : null;
      }
      let changed = group.visible ? null : "casters";
      group.visible = true;
      const now = performance.now();
      const active = over ? null : clock.running ?? "b"; // przed startem do naciśnięcia jest przycisk czarnych
      for (const side of ["w", "b"]) {
        const half = halves[side];
        const text = timeText(left(clock, side, now));
        const state = text === "0:00" ? "over" : clock.since !== null && clock.running === side ? "running" : "stopped";
        const note = clock.paused ? "PAUZA" : clock.increment ? `+${clock.increment} s` : "";
        const key = `${text}|${state}|${note}`;
        if (key !== half.key) {
          half.key = key;
          drawDisplay(half.ctx, { side, text, state, note });
          half.texture.needsUpdate = true;
          changed ??= "display";
        }
        const up = active === side;
        if (up !== half.up) {
          half.up = up;
          half.button.position.y = HEIGHT - 0.3 + (up ? BUTTON.up : BUTTON.down);
          half.button.material.color.setHex(up ? 0xe0a84a : 0x5b616d);
          changed = "casters";
        }
      }
      return changed;
    },
    hit(raycaster) {
      if (!group.visible) return null;
      const at = raycaster.intersectObject(group, true)[0];
      return at ? { side: at.point.z >= 0 ? "w" : "b", distance: at.distance } : null;
    },
  };
}

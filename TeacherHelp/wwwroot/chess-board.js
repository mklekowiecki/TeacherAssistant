// Szachy 3D – plansza z teksturą generowaną w przeglądarce (drewno albo marmur): bez plików graficznych,
// bez pobierania i bez licencji. Cała plansza z ramą i opisem pól to JEDNA płyta z jedną teksturą
// (1 wywołanie rysowania zamiast 64 pól) plus prostopadłościan pod spodem.
import * as THREE from "three";

export const BOARD_STYLES = { wood: "drewno", marble: "marmur" };

const PX = 160;              // pikseli na pole – 9 pól (8 + 2 × pół pola ramy) = 1440 px, ok. 11 MB w karcie graficznej
const SIZE = 9 * PX;
const TILE = 256;            // kafelek materiału, z którego wycinamy pola i listwy ramy

// Kolory: [jasny, ciemny] materiał pola, rama, żyłki/słoje, opis pól i bok płyty.
const PALETTE = {
  wood: { light: [222, 190, 140], dark: [112, 68, 38], frame: [70, 42, 24], grain: 0.32, text: "#f1dfbd", side: 0x3b2414 },
  marble: { light: [236, 233, 226], dark: [70, 88, 84], frame: [44, 46, 52], grain: 0.55, text: "#e8e6e1", side: 0x26282d },
};

// ===== Szum wartości (value noise) – deterministyczny, żeby plansza wyglądała zawsze tak samo =====
function noise2(seed) {
  const N = 256;
  const values = new Float32Array(N * N);
  let s = seed >>> 0;
  for (let i = 0; i < values.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; values[i] = s / 4294967296; }
  const at = (x, y) => values[(y & (N - 1)) * N + (x & (N - 1))];
  const smooth = t => t * t * (3 - 2 * t);
  const value = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = smooth(x - xi), fy = smooth(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  return (x, y, octaves = 4) => {
    let sum = 0, amp = 0.5, f = 1;
    for (let o = 0; o < octaves; o++) { sum += amp * value(x * f, y * f); amp *= 0.5; f *= 2; }
    return sum; // ~0..1
  };
}

const mix = (a, b, t) => a + (b - a) * t;

// Kafelek materiału: drewno – słoje wzdłuż osi X; marmur – ukośne żyłki.
// size > TILE – ten sam wzór w większej rozdzielczości (figury oglądane z bliska).
function materialTile(style, base, seed, size = TILE) {
  const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(size, size);
  const fbm = noise2(seed);
  const strength = PALETTE[style].grain;
  const q = TILE / size;
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const x = px * q, y = py * q;
      let shade;
      if (style === "wood") {
        const n = fbm(x / 90, y / 14);
        const rings = 0.5 + 0.5 * Math.sin((y / TILE * 6 + n * 2.4) * Math.PI * 2);
        const fibre = fbm(x / 6, y / 1.2, 2);
        shade = 1 - strength * (rings ** 4) - 0.08 * (fibre - 0.5);
      } else {
        const n = fbm(x / 48, y / 48, 5);
        const vein = 1 - Math.abs(Math.sin((x + y) / 70 + n * 7));
        const cloud = fbm(x / 120, y / 120, 3);
        shade = 1 - strength * (vein ** 10) - 0.12 * (cloud - 0.5);
      }
      const i = (py * size + px) * 4;
      // Żyłki/słoje ciemniejsze na jasnym materiale, jaśniejsze na ciemnym marmurze.
      const k = style === "marble" && base[0] < 128 ? 2 - shade : shade;
      img.data[i] = Math.min(255, base[0] * k);
      img.data[i + 1] = Math.min(255, base[1] * k);
      img.data[i + 2] = Math.min(255, base[2] * k);
      img.data[i + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// Materiał figur: jaśniejszy i ciemniejszy od pól planszy, żeby figura nie zlewała się z polem.
const PIECE_PALETTE = {
  wood: { white: [238, 214, 168], black: [64, 42, 28] },     // bukszpan / heban
  marble: { white: [242, 240, 234], black: [44, 48, 52] },
};

/**
 * Tekstury figur (opcja w grze): po jednej na kolor, 512 px (~2,8 MB w karcie graficznej razem).
 * Współrzędne tekstury dostają figury przy wczytaniu (chess-models.js, rzut na sześcian).
 */
export function pieceTextures(style, renderer) {
  const p = PIECE_PALETTE[style] ?? PIECE_PALETTE.wood;
  const make = (base, seed) => {
    const texture = new THREE.CanvasTexture(materialTile(PIECE_PALETTE[style] ? style : "wood", base, seed, 512));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    return texture;
  };
  return { white: make(p.white, 51), black: make(p.black, 67) };
}

/** Tekstura całej planszy: rama, 64 pola (słoje na przemian wzdłuż i w poprzek, jak w intarsji) i opis a–h, 1–8. */
export function boardTexture(style, renderer) {
  const p = PALETTE[style] ?? PALETTE.wood;
  const canvas = Object.assign(document.createElement("canvas"), { width: SIZE, height: SIZE });
  const ctx = canvas.getContext("2d");
  const tiles = { light: materialTile(style, p.light, 11), dark: materialTile(style, p.dark, 23), frame: materialTile(style, p.frame, 37) };
  let rnd = 7;
  const random = () => { rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; return rnd / 0x7fffffff; };

  // Rama: cztery listwy z materiału rozciągniętego wzdłuż (słoje biegną wzdłuż listwy).
  const m = PX / 2;
  const strip = (x, y, w, h, vertical) => {
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    if (vertical) { ctx.translate(x + w, y); ctx.rotate(Math.PI / 2); ctx.drawImage(tiles.frame, 0, 0, h, w); }
    else ctx.drawImage(tiles.frame, x, y, w, h);
    ctx.restore();
  };
  strip(0, 0, SIZE, m, false);
  strip(0, SIZE - m, SIZE, m, false);
  strip(0, m, m, SIZE - 2 * m, true);
  strip(SIZE - m, m, m, SIZE - 2 * m, true);

  // Pola: wycinek kafelka w losowym miejscu, co drugie pole obrócone o 90°.
  const cut = PX;
  for (let f = 0; f < 8; f++)
    for (let r = 0; r < 8; r++) {
      const light = (f + r) % 2 === 1;
      const x = m + f * PX, y = m + (7 - r) * PX;
      const sx = random() * (TILE - cut * 0.9), sy = random() * (TILE - cut * 0.9);
      ctx.save();
      ctx.translate(x + PX / 2, y + PX / 2);
      if ((f + r) % 2 === 0) ctx.rotate(Math.PI / 2);
      ctx.drawImage(light ? tiles.light : tiles.dark, sx, sy, cut * 0.9, cut * 0.9, -PX / 2, -PX / 2, PX, PX);
      ctx.restore();
    }
  // Cienkie fugi między polami i obwódka pola gry.
  ctx.strokeStyle = "rgba(0,0,0,.28)";
  ctx.lineWidth = 2;
  for (let i = 0; i <= 8; i++) {
    ctx.beginPath(); ctx.moveTo(m + i * PX, m); ctx.lineTo(m + i * PX, SIZE - m); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(m, m + i * PX); ctx.lineTo(SIZE - m, m + i * PX); ctx.stroke();
  }
  ctx.strokeStyle = "rgba(0,0,0,.5)";
  ctx.lineWidth = 6;
  ctx.strokeRect(m - 3, m - 3, 8 * PX + 6, 8 * PX + 6);

  // Opis pól: litery przy obu brzegach, cyfry po bokach (dla czarnych obrócone, żeby dało się je czytać z drugiej strony).
  ctx.fillStyle = p.text;
  ctx.font = `bold ${Math.round(PX * 0.36)}px Segoe UI, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const text = (t, x, y, flip) => { ctx.save(); ctx.translate(x, y); if (flip) ctx.rotate(Math.PI); ctx.fillText(t, 0, 0); ctx.restore(); };
  for (let i = 0; i < 8; i++) {
    const c = m + PX * (i + 0.5);
    text(String.fromCharCode(97 + i), c, SIZE - m / 2, false);
    text(String.fromCharCode(97 + i), c, m / 2, true);
    text(String(8 - i), m / 2, c, false);
    text(String(8 - i), SIZE - m / 2, c, true);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Filtrowanie anizotropowe – plansza oglądana pod kątem nie rozmywa się w oddali (tani koszt, duża różnica).
  texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

/**
 * Plansza do sceny: płyta 9 × 9 z teksturą (wierzch na wysokości 0 – na nim stoją figury) i boki pod spodem.
 * setStyle zmienia wygląd bez przebudowy sceny.
 */
export function createBoardMesh(renderer, style = "wood") {
  const group = new THREE.Group();
  const top = new THREE.Mesh(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial());
  const side = new THREE.Mesh(new THREE.BoxGeometry(9, 0.3, 9), new THREE.MeshLambertMaterial());
  side.position.y = -0.151;
  group.add(top, side);
  group.setStyle = s => {
    const next = PALETTE[s] ? s : "wood";
    top.material.map?.dispose();
    top.material.map = boardTexture(next, renderer);
    top.material.needsUpdate = true;
    side.material.color.setHex(PALETTE[next].side);
    return next;
  };
  group.setStyle(style);
  return group;
}

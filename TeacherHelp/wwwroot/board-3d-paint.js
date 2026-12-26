// Tablica misji 3D – przenoszenie HTML na papier: scan() czyta z ułożonego przez przeglądarkę elementu teksty, tła i obrazki
// (z miejscem i stylem), a paint() rysuje je na płótnie, które staje się teksturą kartki. Dzięki temu układ, treść i style
// są w jednym miejscu (lekcja.html, style.css), a scena niczego nie powtarza.
// Element ma być bez obrotów i skali (transform), za to może być niewidoczny (opacity: 0).

const probe = document.createElement("canvas").getContext("2d");
const metrics = new Map(); // czcionka → { up, down } – wysokość nad i pod linią pisma

function fontMetrics(font) {
  if (!metrics.has(font)) {
    probe.font = font;
    const m = probe.measureText("Ag");
    metrics.set(font, { up: m.fontBoundingBoxAscent, down: m.fontBoundingBoxDescent });
  }
  return metrics.get(font);
}

const visible = color => color && color !== "transparent" && !/^rgba\(.*, 0\)$/.test(color);
const px = value => parseFloat(value) || 0;

/** Wiersze z węzła tekstowego: { rect, right, words: [[słowo, x], …] } – każde słowo tam, gdzie położyła je przeglądarka. */
function textLines(node) {
  const range = document.createRange();
  const lines = [];
  const put = (text, rect, joined = false) => {
    let line = lines.at(-1);
    if (!line || Math.abs(line.rect.top - rect.top) >= 2) lines.push(line = { rect, right: 0, words: [] });
    line.right = rect.right;
    if (joined && line.words.length) line.words.at(-1)[0] += text;
    else line.words.push([text, rect.left]);
  };
  for (const word of node.data.matchAll(/\S+/g)) {
    const from = word.index, to = from + word[0].length;
    range.setStart(node, from);
    range.setEnd(node, to);
    const rects = range.getClientRects();
    if (rects.length === 1) { put(word[0], rects[0]); continue; }
    // Słowo dłuższe niż wiersz (overflow-wrap) – szukamy miejsca złamania znak po znaku.
    let at = from, first = true;
    if (rects.length) for (const char of word[0]) {
      range.setStart(node, at);
      range.setEnd(node, at + char.length);
      const rect = range.getBoundingClientRect();
      if (rect.width) { put(char, rect, !first); first = false; }
      at += char.length;
    }
  }
  return lines;
}

/** Ikona z zestawu <symbol> strony jako ścieżki: kreski w siatce 24 × 24. */
const icons = new Map();
function iconPaths(id) {
  if (!icons.has(id)) icons.set(id, [...document.getElementById(id)?.children ?? []].map(node => {
    const at = name => Number(node.getAttribute(name) ?? 0), path = new Path2D(node.localName === "path" ? node.getAttribute("d") : undefined);
    if (node.localName === "circle") path.arc(at("cx"), at("cy"), at("r"), 0, 7);
    if (node.localName === "rect") path.roundRect(at("x"), at("y"), at("width"), at("height"), at("rx"));
    return path;
  }));
  return icons.get(id);
}

/**
 * Zawartość elementu: { w, h, color – jego tło, ops – co narysować, parts – elementy z selektora apart, których nie rysujemy
 * na kartce, bo w scenie są osobnymi bryłami: { el, x, y, w, h } }. Położenia w pikselach od lewego górnego rogu elementu.
 * Lista przewijana w środku elementu: widać tylko to, co mieści się w jej oknie, z paskiem przewijania.
 */
export function scan(root, apart = null) {
  const origin = root.getBoundingClientRect();
  const ops = [], parts = [];

  function walk(el, clip, pane, alpha) {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return;
    const r = el.getBoundingClientRect();
    const box = { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
    const add = op => { if (alpha < 1) op.alpha = alpha; if (pane) op.pane = pane; ops.push(op); return op; };
    if (el !== root) {
      alpha *= Number(style.opacity);
      if (apart && el.matches(apart)) {
        if (!pane || box.y > pane.y - 6 && box.y + box.h < pane.y + pane.h + 6) parts.push({ el, ...box });
        return;
      }
      const radius = Math.min(style.borderTopLeftRadius.endsWith("%") ? Infinity : px(style.borderTopLeftRadius), box.w / 2, box.h / 2);
      const border = px(style.borderTopWidth) && visible(style.borderTopColor) ? { width: px(style.borderTopWidth), color: style.borderTopColor } : null;
      if (visible(style.backgroundColor) || border)
        add({ ...box, radius, fill: visible(style.backgroundColor) ? style.backgroundColor : null, border });
      if (el.localName === "img") { add({ ...box, radius, image: el }); return; }
      if (el.localName === "svg") { add({ ...box, icon: el.querySelector("use")?.getAttribute("href")?.slice(1), color: style.color }); return; }
      if (el.matches("a:focus-visible")) add({ x: box.x - 4, y: box.y - 3, w: box.w + 8, h: box.h + 6, radius: 4, fill: null, border: { width: 2, color: "#2f6fdf" } });
    }
    if (style.overflowY === "auto" && el.scrollHeight > el.clientHeight + 1) {
      pane = box;
      const h = box.h * el.clientHeight / el.scrollHeight;
      add({ x: box.x + box.w - 7, y: box.y + el.scrollTop / el.scrollHeight * box.h, w: 5, h, radius: 2.5, fill: "rgba(60, 45, 20, .35)", border: null });
    }
    const cut = style.overflow === "hidden" ? { bottom: r.bottom, right: r.right, last: null, dots: style.textOverflow === "ellipsis" } : clip;
    for (const child of el.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) { walk(child, cut, pane, alpha); continue; }
      if (child.nodeType !== Node.TEXT_NODE || !child.data.trim()) continue;
      const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const { up, down } = fontMetrics(font);
      for (const line of textLines(child)) {
        if (cut && line.rect.bottom > cut.bottom + 3) { // wiersz ucięty przez -webkit-line-clamp
          if (cut.last) cut.last.more = cut.right - origin.left;
          break;
        }
        const upper = style.textTransform === "uppercase";
        const op = {
          words: line.words.map(([text, x]) => [upper ? text.toLocaleUpperCase("pl") : text, x - origin.left]),
          x: line.rect.left - origin.left, y: line.rect.top - origin.top + (line.rect.height - up - down) / 2 + up,
          font, color: style.color, line: style.textDecorationLine.includes("underline") ? line.right - line.rect.left : 0,
        };
        add(op);
        if (cut) cut.last = op;
        if (cut?.dots && line.right > cut.right + 1) op.more = cut.right - origin.left; // text-overflow: ellipsis
      }
    }
  }
  walk(root, null, null, 1);
  return { w: origin.width, h: origin.height, color: getComputedStyle(root).backgroundColor, ops, parts };
}

/** Skrót zawartości: ten sam napis = nie trzeba malować od nowa. */
export const signature = ({ w, h, color, ops }) =>
  JSON.stringify([w, h, color, ops], (key, value) => key === "image" ? [value.currentSrc, value.complete] : value);

function shape(ctx, { x, y, w, h, radius }) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

/** Ostatni widoczny wiersz uciętego tekstu: z wielokropkiem, skrócony tak, żeby się zmieścił. */
function shorten(ctx, { words, more }) {
  const kept = words.map(w => [...w]);
  for (;;) {
    const last = kept.at(-1);
    while (last[0] && last[1] + ctx.measureText(`${last[0]}…`).width > more + 1) last[0] = [...last[0]].slice(0, -1).join("");
    if (last[0] || kept.length === 1) { last[0] += "…"; return kept; }
    kept.pop();
  }
}

/** Rysuje zawartość ze scan(). Płótno ma być już przeskalowane do pikseli strony. */
export function paint(ctx, ops) {
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  const base = ctx.globalAlpha;
  for (const op of ops) {
    ctx.save();
    if (op.pane) { ctx.beginPath(); ctx.rect(op.pane.x, op.pane.y, op.pane.w, op.pane.h); ctx.clip(); }
    ctx.globalAlpha = base * (op.alpha ?? 1);
    if (op.icon) {
      ctx.translate(op.x, op.y);
      ctx.scale(op.w / 24, op.h / 24);
      ctx.strokeStyle = op.color;
      ctx.lineWidth = 2;
      ctx.lineCap = ctx.lineJoin = "round";
      for (const path of iconPaths(op.icon)) ctx.stroke(path);
    } else if (op.words) {
      ctx.font = op.font;
      ctx.fillStyle = op.color;
      for (const [text, x] of op.more ? shorten(ctx, op) : op.words) ctx.fillText(text, x, op.y);
      if (op.line) ctx.fillRect(op.x, op.y + 2, op.line, 1);
    } else if (op.image) {
      const img = op.image;
      if (!img.complete || !img.naturalWidth) { ctx.restore(); continue; }
      shape(ctx, op);
      ctx.clip();
      const k = Math.max(op.w / img.naturalWidth, op.h / img.naturalHeight); // jak object-fit: cover
      const w = img.naturalWidth * k, h = img.naturalHeight * k;
      ctx.drawImage(img, op.x + (op.w - w) / 2, op.y + (op.h - h) / 2, w, h);
    } else {
      const b = op.border?.width ?? 0;
      if (op.fill) { shape(ctx, op); ctx.fillStyle = op.fill; ctx.fill(); }
      if (b) {
        shape(ctx, { x: op.x + b / 2, y: op.y + b / 2, w: op.w - b, h: op.h - b, radius: Math.max(0, op.radius - b / 2) });
        ctx.strokeStyle = op.border.color;
        ctx.lineWidth = b;
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

/** Odcisk pieczątki: nierówno odbity tusz, lekko przekrzywiony. at – środek i wymiary, color – tusz. */
export function paintStamp(ctx, { x, y, w, h, text, color, scale }) {
  const pad = 4;
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.ceil((w + 2 * pad) * scale), height: Math.ceil((h + 2 * pad) * scale) });
  const ink = canvas.getContext("2d");
  ink.scale(scale, scale);
  ink.translate(pad, pad);
  ink.strokeStyle = ink.fillStyle = color;
  ink.lineWidth = 2.6;
  ink.beginPath(); ink.roundRect(1.3, 1.3, w - 2.6, h - 2.6, 4); ink.stroke();
  ink.lineWidth = 0.8;
  ink.beginPath(); ink.roundRect(4, 4, w - 8, h - 8, 2); ink.stroke();
  ink.textAlign = "center";
  ink.textBaseline = "middle";
  let size = 12.5;
  const font = () => { ink.font = `800 ${size}px system-ui, "Segoe UI", sans-serif`; };
  font();
  const room = w - 16, letters = [...text.toLocaleUpperCase("pl")], GAP = 0.6;
  const width = () => letters.reduce((sum, c) => sum + ink.measureText(c).width + GAP, -GAP);
  while (width() > room && size > 7) { size -= 0.5; font(); }
  ink.textAlign = "left";
  let at = (w - width()) / 2;
  for (const c of letters) { ink.fillText(c, at, h / 2 + 0.8); at += ink.measureText(c).width + GAP; }
  // Ubytki tuszu: drobne kropki i jeden słabiej dociśnięty róg. Zawsze takie same dla tego samego napisu.
  ink.globalCompositeOperation = "destination-out";
  let seed = text.length * 7919 + Math.round(w) * 31;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < w * h / 9; i++) {
    ink.fillStyle = `rgba(0,0,0,${0.25 + 0.6 * random()})`;
    ink.beginPath(); ink.arc(random() * w, random() * h, 0.25 + random() ** 3 * 1.1, 0, 7); ink.fill();
  }
  const weak = ink.createLinearGradient(0, 0, w, h * 2);
  weak.addColorStop(0, "rgba(0,0,0,.32)");
  weak.addColorStop(0.45, "rgba(0,0,0,0)");
  ink.fillStyle = weak;
  ink.fillRect(-pad, -pad, w + 2 * pad, h + 2 * pad);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(STAMP_TURN);
  ctx.globalCompositeOperation = "multiply";
  ctx.drawImage(canvas, -w / 2 - pad, -h / 2 - pad, w + 2 * pad, h + 2 * pad);
  ctx.restore();
}
export const STAMP_TURN = -8 * Math.PI / 180;

// mBot2 – ekran i diody CyberPi: rysuje je strona ucznia (mbot.js) i podgląd ucznia w panelu nauczyciela (teacher-mbot-peek.js).

export const BLANK_SCREEN = { mode: "console", console: [""], labels: [] };

/** Ekran CyberPi na płótnie; screen – stan z mbot-run.py: { mode, console: [linie], labels: [{ text, x, y, size }] }. */
export function paintScreen(canvas, screen) {
  const dpr = window.devicePixelRatio || 1;
  const px = 256 * dpr;
  if (canvas.width !== px) { canvas.width = px; canvas.height = px; }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(px / 128, 0, 0, px / 128, 0, 0);    // ekran CyberPi: 128 × 128 pikseli
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "top";
  if (screen.mode === "label") {
    for (const l of screen.labels) {
      ctx.font = `${l.size}px system-ui, "Segoe UI", sans-serif`;
      ctx.fillText(l.text, l.x, l.y);
    }
    return;
  }
  ctx.font = `12px system-ui, "Segoe UI", sans-serif`;
  const lines = [];
  for (const raw of screen.console) {
    let line = "";
    for (const ch of raw) {
      if (ctx.measureText(line + ch).width > 124) { lines.push(line); line = ""; }
      line += ch;
    }
    lines.push(line);
  }
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  const visible = lines.slice(-9);                      // 9 linii po 14 px – starsze przewijają się w górę
  visible.forEach((l, i) => ctx.fillText(l, 2, 2 + i * 14));
}

/** Pięć diod; leds – kolory [r, g, b], bez nich zgaszone. */
export function paintLeds(el, leds = []) {
  while (el.children.length < 5) el.append(document.createElement("span"));
  [...el.children].forEach((led, i) => {
    const [r, g, b] = leds[i] ?? [0, 0, 0];
    const on = r || g || b;
    led.style.background = on ? `rgb(${r},${g},${b})` : "";
    led.style.boxShadow = on ? `0 0 10px rgb(${r},${g},${b})` : "";
  });
}

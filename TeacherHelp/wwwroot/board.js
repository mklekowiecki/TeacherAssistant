"use strict";

// Tablica z kartkami (wspólna dla lekcji ucznia i gry „Budżet domowy”): obrót kartek i czerwona nitka między pinezkami.
const Board = (() => {
  // Lekki obrót zależny od numeru – zawsze ten sam dla danej kartki.
  const TILT = [-2.5, 1.8, -1.4, 2.6, -2, 1.2, -0.8, 2.2];
  const tilt = number => `${TILT[number % TILT.length]}deg`;

  // Odcinek nitki za ukończoną kartką (.note-done) jest pełny, dalej – przerywany.
  function drawString(svg, container) {
    const wall = svg.parentElement.getBoundingClientRect();
    const pins = [...container.querySelectorAll(".note")].map(n => {
      const r = n.querySelector(".note-pin").getBoundingClientRect();
      return { x: r.left + r.width / 2 - wall.left, y: r.top + r.height / 2 - wall.top, done: n.classList.contains("note-done") };
    });
    svg.setAttribute("viewBox", `0 0 ${Math.max(1, wall.width)} ${Math.max(1, wall.height)}`);
    const ns = "http://www.w3.org/2000/svg";
    svg.replaceChildren(...pins.slice(1).map((p, i) => {
      const a = pins[i];
      const line = document.createElementNS(ns, "line");
      line.setAttribute("x1", a.x); line.setAttribute("y1", a.y);
      line.setAttribute("x2", p.x); line.setAttribute("y2", p.y);
      line.setAttribute("class", a.done ? "string-done" : "string-todo");
      return line;
    }));
  }

  return { tilt, drawString };
})();

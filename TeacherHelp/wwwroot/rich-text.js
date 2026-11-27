// Treść zadań (HTML z edytora nauczyciela) – oczyszczanie wspólne dla panelu nauczyciela i strony ucznia.
// Zostawiamy tylko bezpieczne formatowanie (akapity, pogrubienia, nagłówki, listy, tabele, linki, obrazki z serwera);
// kroje, kolory, klasy i style z Worda znikają, a skrypty i ramki są usuwane razem z zawartością.
(function () {
  "use strict";

  // Usuwane razem z zawartością.
  const DROP = new Set(["SCRIPT", "STYLE", "IFRAME", "FRAME", "FRAMESET", "OBJECT", "EMBED", "NOSCRIPT", "TEMPLATE",
    "SVG", "MATH", "FORM", "INPUT", "BUTTON", "SELECT", "TEXTAREA", "LINK", "META", "TITLE", "HEAD", "BASE",
    "VIDEO", "AUDIO", "SOURCE", "TRACK", "CANVAS", "XML", "DIALOG", "PORTAL"]);

  // Dozwolone znaczniki (po prawej: na co zamieniamy). Pozostałe (span, font, o:p…) są „rozpakowywane” – zostaje ich treść.
  const TAGS = {
    P: "P", DIV: "P", BR: "BR", HR: "HR",
    B: "B", STRONG: "B", I: "I", EM: "I", U: "U", S: "S", STRIKE: "S", DEL: "S", SUB: "SUB", SUP: "SUP",
    H1: "H3", H2: "H3", H3: "H3", H4: "H4", H5: "H4", H6: "H4",
    UL: "UL", OL: "OL", LI: "LI", BLOCKQUOTE: "BLOCKQUOTE", PRE: "PRE", CODE: "CODE",
    TABLE: "TABLE", THEAD: "THEAD", TBODY: "TBODY", TFOOT: "TFOOT", TR: "TR", TH: "TH", TD: "TD",
    A: "A", IMG: "IMG",
  };

  const SERVER_IMAGE = /^api\/images\/[0-9a-f]{32}$/;
  const SERVER_IMAGE_PATH = /\/api\/images\/([0-9a-f]{32})$/;

  // Obrazek z naszego serwera jako adres względny (api/images/{id}). Przeglądarka przy kopiowaniu zapisuje w schowku
  // adres pełny (http://host:port/api/images/…) – bez tej zamiany obrazek skopiowany z innego zadania by znikał.
  // Adresy z innych serwerów odpadają.
  function serverImage(src) {
    if (SERVER_IMAGE.test(src)) return src;
    let url;
    try { url = new URL(src, document.baseURI); } catch { return null; }
    if (url.origin !== location.origin || url.search || url.hash) return null;
    const match = SERVER_IMAGE_PATH.exec(url.pathname);
    return match ? `api/images/${match[1]}` : null;
  }
  const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i;
  const SAFE_LINK = /^(https?:|mailto:)/i;

  // Szerokość obrazka ustawiona w edytorze: tylko procent szerokości treści, 10–100 (bez atrybutu = naturalny rozmiar).
  // Piksele (np. z Worda) odpadają – na projektorze i laptopie ucznia wyglądałyby inaczej.
  const MIN_IMAGE_WIDTH = 10;
  function imageWidth(value) {
    const match = /^\s*(\d{1,3})\s*%\s*$/.exec(value ?? "");
    if (!match) return null;
    const n = Number(match[1]);
    return n >= MIN_IMAGE_WIDTH && n <= 100 ? `${n}%` : null;
  }

  function copy(from, to, doc, options) {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        to.append(doc.createTextNode(node.data));
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue; // komentarze (np. warunkowe z Worda)
      const tag = node.tagName.toUpperCase();
      if (DROP.has(tag)) continue;
      const target = TAGS[tag];
      if (!target) {
        copy(node, to, doc, options);
        continue;
      }
      const el = doc.createElement(target);
      if (target === "A") {
        const href = (node.getAttribute("href") ?? "").trim();
        if (!SAFE_LINK.test(href)) { copy(node, to, doc, options); continue; }
        el.setAttribute("href", href);
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      } else if (target === "IMG") {
        const raw = (node.getAttribute("src") ?? "").trim();
        const src = serverImage(raw) ?? (options.allowDataImages && DATA_IMAGE.test(raw) ? raw : null);
        if (!src) continue;
        el.setAttribute("src", src);
        el.setAttribute("alt", (node.getAttribute("alt") ?? "").slice(0, 200));
        const width = imageWidth(node.getAttribute("width"));
        if (width) el.setAttribute("width", width);
      } else if (target === "TD" || target === "TH") {
        for (const name of ["colspan", "rowspan"]) {
          const n = Number(node.getAttribute(name));
          if (Number.isInteger(n) && n > 1 && n <= 50) el.setAttribute(name, String(n));
        }
      }
      copy(node, el, doc, options);
      to.append(el);
    }
  }

  // options.allowDataImages – przy wklejaniu: obrazki zapisane w HTML (data:) zostają, edytor wysyła je potem na serwer.
  function sanitize(html, options = {}) {
    if (!html) return "";
    // Dokumenty z DOMParser i createHTMLDocument są „martwe”: nie uruchamiają skryptów ani nie pobierają obrazków.
    const source = new DOMParser().parseFromString(String(html), "text/html");
    const doc = document.implementation.createHTMLDocument("");
    const root = doc.createElement("div");
    copy(source.body, root, doc, options);
    return root.innerHTML.trim();
  }

  // Wstawia oczyszczoną treść do elementu strony.
  function render(html, container) {
    container.innerHTML = sanitize(html);
    for (const a of container.querySelectorAll("a")) a.rel = "noopener noreferrer";
  }

  const MAX_WIDTH = 1600;
  const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

  // Zmniejsza obrazek do MAX_WIDTH przed wysłaniem (zrzuty ekranu zostają w PNG – ostre litery, zdjęcia w JPEG).
  async function shrinkImage(blob) {
    const bitmap = await createImageBitmap(blob);
    try {
      if (bitmap.width <= MAX_WIDTH && IMAGE_TYPES.includes(blob.type)) return blob;
      const scale = Math.min(1, MAX_WIDTH / bitmap.width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const type = blob.type === "image/jpeg" ? "image/jpeg" : "image/png";
      return await new Promise((resolve, reject) =>
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Nie udało się przetworzyć obrazka."))), type, 0.9));
    } finally {
      bitmap.close();
    }
  }

  window.RichText = { sanitize, render, shrinkImage, IMAGE_TYPES, MIN_IMAGE_WIDTH };
})();

// Edytor treści zadania (panel nauczyciela): pasek narzędzi, wklejanie z Worda i stron (z formatowaniem),
// zrzuty ekranu przez Ctrl+V, przeciąganie i przycisk „Obrazek”. Obrazki trafiają od razu na serwer
// (szersze niż 1600 px są zmniejszane w przeglądarce), a w treści zostaje adres api/images/{id}.
import { unauthorized, errorText } from "./teacher-common.js";

const IMAGE_TYPES = RichText.IMAGE_TYPES;

async function uploadImage(blob, uploadUrl) {
  const image = await RichText.shrinkImage(blob);
  const res = await fetch(uploadUrl(), { method: "POST", headers: { "Content-Type": image.type }, body: image });
  if (res.status === 401) { await unauthorized(); throw new Error("Wymagane logowanie"); }
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()).url;
}

// uploadUrl() – adres wysyłania obrazków (lekcja w pokoju: api/teacher/rooms/<kod>/images).
export function createEditor({ editor, toolbar, imageInput, linkBox, linkInput, linkOk, linkCancel, onError, uploadUrl }) {
  let savedRange = null;
  let busy = 0;
  document.execCommand("styleWithCSS", false, false); // <b>, <i> zamiast <span style=…>

  const saveSelection = () => {
    const sel = getSelection();
    if (sel.rangeCount && editor.contains(sel.getRangeAt(0).commonAncestorContainer)) savedRange = sel.getRangeAt(0).cloneRange();
  };
  const restoreSelection = () => {
    editor.focus();
    if (!savedRange) return;
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(savedRange);
  };
  editor.addEventListener("keyup", saveSelection);
  editor.addEventListener("mouseup", saveSelection);
  editor.addEventListener("input", saveSelection);

  const exec = (command, value = null) => {
    restoreSelection();
    document.execCommand(command, false, value);
    saveSelection();
  };
  const insertHtml = html => exec("insertHTML", html);

  // Obrazek z pliku / schowka: na serwer, potem do treści w miejscu kursora.
  async function insertImages(blobs) {
    busy++;
    editor.classList.add("busy");
    try {
      for (const blob of blobs) {
        const url = await uploadImage(blob, uploadUrl);
        insertHtml(`<img src="${url}" alt="">`);
      }
    } catch (e) {
      onError(e.message);
    } finally {
      if (--busy === 0) editor.classList.remove("busy");
    }
  }

  // Obrazki zapisane w wklejonym HTML (data:…) też wysyłamy na serwer; nieudane usuwamy.
  async function uploadInlineImages() {
    const images = [...editor.querySelectorAll('img[src^="data:"]')];
    if (!images.length) return;
    busy++;
    editor.classList.add("busy");
    try {
      for (const img of images) {
        try {
          img.src = await uploadImage(await (await fetch(img.src)).blob(), uploadUrl);
        } catch (e) {
          img.remove();
          onError(e.message);
        }
      }
    } finally {
      if (--busy === 0) editor.classList.remove("busy");
    }
  }

  editor.addEventListener("paste", ev => {
    const data = ev.clipboardData;
    const files = [...data.files].filter(f => f.type.startsWith("image/"));
    const html = data.getData("text/html");
    if (html) {
      const clean = RichText.sanitize(html, { allowDataImages: true });
      const probe = document.createElement("div");
      probe.innerHTML = RichText.sanitize(clean); // bez data: – czy zostaje coś poza obrazkami
      const hasContent = probe.textContent.trim().length > 0 || clean.includes("<img");
      // Obrazek skopiowany ze strony: w HTML jest adres z internetu (odrzucony), a sam obrazek jest w plikach schowka.
      if (!hasContent && files.length) {
        ev.preventDefault();
        insertImages(files);
        return;
      }
      ev.preventDefault();
      saveSelection();
      insertHtml(clean);
      uploadInlineImages();
      return;
    }
    if (files.length) {
      ev.preventDefault();
      saveSelection();
      insertImages(files);
    }
    // Zwykły tekst – wkleja przeglądarka.
  });

  editor.addEventListener("dragover", ev => {
    if ([...ev.dataTransfer.items].some(i => i.kind === "file")) ev.preventDefault();
  });
  editor.addEventListener("drop", ev => {
    const files = [...ev.dataTransfer.files].filter(f => f.type.startsWith("image/"));
    if (!files.length) return;
    ev.preventDefault();
    const range = document.caretRangeFromPoint?.(ev.clientX, ev.clientY);
    if (range) savedRange = range;
    insertImages(files);
  });

  // Przyciski paska: mousedown z preventDefault, żeby nie zabierać zaznaczenia z edytora.
  toolbar.addEventListener("mousedown", ev => { if (ev.target.closest("button")) ev.preventDefault(); });
  toolbar.addEventListener("click", ev => {
    const button = ev.target.closest("button[data-cmd]");
    if (!button) return;
    const cmd = button.dataset.cmd;
    if (cmd === "heading") {
      const block = document.queryCommandValue("formatBlock").toLowerCase();
      exec("formatBlock", block === "h3" ? "<p>" : "<h3>");
    } else if (cmd === "image") {
      saveSelection();
      imageInput.click();
    } else if (cmd === "link") {
      saveSelection();
      linkBox.classList.remove("hidden");
      linkInput.value = "https://";
      linkInput.focus();
      linkInput.select();
    } else {
      exec(cmd);
    }
  });

  imageInput.addEventListener("change", () => {
    const files = [...imageInput.files].filter(f => f.type.startsWith("image/"));
    imageInput.value = "";
    if (files.length) insertImages(files);
  });

  const closeLink = () => linkBox.classList.add("hidden");
  linkCancel.addEventListener("click", () => { closeLink(); restoreSelection(); });
  linkInput.addEventListener("keydown", ev => {
    if (ev.key === "Enter") { ev.preventDefault(); linkOk.click(); } // nie wysyłamy formularza zadania
    if (ev.key === "Escape") { ev.preventDefault(); linkCancel.click(); }
  });
  linkOk.addEventListener("click", () => {
    const url = linkInput.value.trim();
    closeLink();
    if (!/^(https?:\/\/|mailto:)\S+$/i.test(url)) { onError("Adres linku musi zaczynać się od http://, https:// albo mailto:."); return; }
    restoreSelection();
    if (getSelection().isCollapsed) {
      const a = document.createElement("a");
      a.href = url;
      a.textContent = url;
      insertHtml(a.outerHTML);
    } else {
      exec("createLink", url);
    }
  });

  const resizer = createImageResizer(editor);

  return {
    get busy() { return busy > 0; },
    get html() { return RichText.sanitize(editor.innerHTML); },
    set html(value) {
      resizer.hide();
      editor.innerHTML = RichText.sanitize(value);
      savedRange = null;
      closeLink();
    },
  };
}

// Zmiana rozmiaru obrazka w edytorze: kliknięty obrazek dostaje ramkę z uchwytem w rogu (przeciąganie myszką / palcem)
// i paskiem 25 / 50 / 75 % / Oryginał. Szerokość trafia do atrybutu width w procentach szerokości treści,
// więc obrazek zajmuje tę samą część ekranu u nauczyciela, ucznia i na projektorze. Ramka leży obok edytora
// (we wspólnym opakowaniu), a nie w treści – nie trafia do zapisywanego HTML.
function createImageResizer(editor) {
  const wrap = document.createElement("div");
  wrap.className = "editor-wrap";
  editor.before(wrap);
  wrap.append(editor);

  const frame = document.createElement("div");
  frame.className = "img-resize hidden";
  const bar = document.createElement("div");
  bar.className = "img-resize-bar";
  const label = document.createElement("span");
  label.className = "img-resize-label";
  for (const [text, value] of [["25%", 25], ["50%", 50], ["75%", 75], ["Oryginał", null]]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "secondary";
    b.textContent = text;
    b.title = value ? `Szerokość ${value}% treści` : "Naturalny rozmiar (najwyżej cała szerokość)";
    if (value) b.dataset.width = `${value}%`;
    b.addEventListener("click", () => setWidth(value));
    bar.append(b);
  }
  bar.prepend(label);
  const handle = document.createElement("span");
  handle.className = "img-resize-handle";
  handle.title = "Przeciągnij, aby zmienić rozmiar";
  frame.append(bar, handle);
  wrap.append(frame);
  // Kliknięcia w ramkę nie zabierają fokusu ani zaznaczenia z edytora.
  frame.addEventListener("mousedown", ev => ev.preventDefault());

  let img = null;

  // Szerokość, do której liczymy procenty: wnętrze bloku z obrazkiem (akapit, komórka tabeli, sam edytor).
  const available = () => {
    const parent = img.parentElement;
    const cs = getComputedStyle(parent);
    return parent.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  };
  const percent = () => Math.round(img.offsetWidth / available() * 100);

  function place() {
    if (!img) return;
    if (!editor.contains(img)) { hide(); return; }
    const r = img.getBoundingClientRect();
    const w = wrap.getBoundingClientRect();
    const e = editor.getBoundingClientRect();
    // Obrazek przewinięty poza widoczną część edytora – ramka znika, wraca po przewinięciu.
    const visible = r.bottom > e.top && r.top < e.bottom;
    frame.classList.toggle("hidden", !visible);
    Object.assign(frame.style, {
      left: `${r.left - w.left}px`, top: `${r.top - w.top}px`, width: `${r.width}px`, height: `${r.height}px`,
    });
    frame.classList.toggle("bar-below", r.top - e.top < 44); // przy górnej krawędzi pasek pod obrazkiem
    label.textContent = `${percent()}%`;
    const current = img.getAttribute("width");
    for (const b of bar.querySelectorAll("button")) b.classList.toggle("active", (b.dataset.width || null) === current);
  }

  function show(target) {
    img = target;
    const sel = getSelection(); // zaznaczony obrazek – Delete / Backspace go usuwa
    const range = document.createRange();
    range.selectNode(img);
    sel.removeAllRanges();
    sel.addRange(range);
    place();
  }

  function hide() {
    img = null;
    frame.classList.add("hidden");
  }

  const changed = () => editor.dispatchEvent(new Event("input", { bubbles: true }));

  function setWidth(value) {
    if (!img) return;
    if (value) img.setAttribute("width", `${value}%`);
    else img.removeAttribute("width");
    place();
    changed();
  }

  handle.addEventListener("pointerdown", ev => {
    if (!img) return;
    ev.preventDefault();
    handle.setPointerCapture(ev.pointerId);
    const startX = ev.clientX;
    const startWidth = img.offsetWidth;
    const max = available();
    const move = e => {
      const pct = Math.round(Math.min(max, Math.max(1, startWidth + e.clientX - startX)) / max * 100);
      img.setAttribute("width", `${Math.max(RichText.MIN_IMAGE_WIDTH, Math.min(100, pct))}%`);
      place();
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      place();
      changed();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });

  editor.addEventListener("click", ev => {
    if (ev.target instanceof HTMLImageElement) show(ev.target);
    else hide();
  });
  editor.addEventListener("keydown", hide);
  editor.addEventListener("blur", hide); // ramka nie zabiera fokusu (mousedown wyżej), więc blur = wyjście z edytora
  editor.addEventListener("scroll", place);
  editor.addEventListener("input", place);
  editor.addEventListener("load", place, true); // obrazek doczytał się – inne wymiary
  addEventListener("resize", place);

  return { hide };
}

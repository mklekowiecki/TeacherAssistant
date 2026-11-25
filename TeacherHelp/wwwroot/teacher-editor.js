// Edytor treści zadania (panel nauczyciela): pasek narzędzi, wklejanie z Worda i stron (z formatowaniem),
// zrzuty ekranu przez Ctrl+V, przeciąganie i przycisk „Obrazek”. Obrazki trafiają od razu na serwer
// (szersze niż MAX_WIDTH są zmniejszane w przeglądarce), a w treści zostaje adres api/images/{id}.
import { unauthorized, errorText } from "./teacher-common.js";

const MAX_WIDTH = 1600;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

// Zmniejsza obrazek do MAX_WIDTH (zrzuty ekranu zostają w PNG – ostre litery, zdjęcia w JPEG).
async function prepareImage(blob) {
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

async function uploadImage(blob) {
  const image = await prepareImage(blob);
  const res = await fetch("api/teacher/images", { method: "POST", headers: { "Content-Type": image.type }, body: image });
  if (res.status === 401) { await unauthorized(); throw new Error("Wymagane logowanie"); }
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()).url;
}

export function createEditor({ editor, toolbar, imageInput, linkBox, linkInput, linkOk, linkCancel, onError }) {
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
        const url = await uploadImage(blob);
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
          img.src = await uploadImage(await (await fetch(img.src)).blob());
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

  return {
    get busy() { return busy > 0; },
    get html() { return RichText.sanitize(editor.innerHTML); },
    set html(value) {
      editor.innerHTML = RichText.sanitize(value);
      savedRange = null;
      closeLink();
    },
  };
}

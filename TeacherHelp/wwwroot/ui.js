// Wspólne okna i komunikaty (zamiast alert/confirm/prompt przeglądarki). Zwykły skrypt – działa
// na stronach z modułami i bez nich: window.ui.confirm / ui.prompt / ui.toast.
// Wygląd: .confirm i .toast w style.css.
(() => {
  // Pierwsza linia tekstu to pytanie (tytuł), reszta – wyjaśnienie pod nim.
  function split(message) {
    const [title, ...rest] = String(message).split("\n");
    return { title, text: rest.join("\n").trim() };
  }

  function buildDialog({ title, text, yes, no, danger, input, multiline, maxLength }) {
    const dlg = document.createElement("dialog");
    dlg.className = "confirm ui-dialog";
    const form = document.createElement("form");
    form.method = "dialog";
    form.className = "confirm-body";

    const h = document.createElement("h2");
    h.textContent = title;
    form.append(h);
    if (text) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = text;
      form.append(p);
    }
    let field = null;
    if (input !== undefined) {
      field = document.createElement(multiline ? "textarea" : "input");
      if (multiline) field.rows = 4; else field.type = "text";
      if (maxLength) field.maxLength = maxLength;
      field.value = input ?? "";
      field.className = "ui-dialog-input";
      // Enter w polu = „Zapisz” (domyślnie formularz wybrałby pierwszy przycisk, czyli „Anuluj”);
      // w polu wielowierszowym Enter to nowy wiersz, a zapis – Ctrl+Enter.
      field.addEventListener("keydown", ev => {
        if (ev.key !== "Enter" || ev.isComposing || (multiline && !ev.ctrlKey && !ev.metaKey)) return;
        ev.preventDefault();
        dlg.close("yes");
      });
      form.append(field);
    }
    const actions = document.createElement("div");
    actions.className = "confirm-actions";
    if (no) {
      const noBtn = Object.assign(document.createElement("button"), { type: "submit", value: "no", className: "secondary", textContent: no });
      actions.append(noBtn);
    }
    const yesBtn = Object.assign(document.createElement("button"), { type: "submit", value: "yes", textContent: yes });
    if (danger) yesBtn.className = "danger solid";
    actions.append(yesBtn);
    form.append(actions);
    dlg.append(form);
    document.body.append(dlg);

    return new Promise(resolve => {
      dlg.addEventListener("close", () => {
        const ok = dlg.returnValue === "yes";
        resolve({ ok, value: field?.value ?? null });
        dlg.remove();
      }, { once: true });
      dlg.returnValue = "no";
      dlg.showModal();
      if (field) { field.focus(); field.select(); } else yesBtn.focus();
    });
  }

  // await ui.confirm("Usunąć plik?\nTego nie da się cofnąć.", { yes: "Usuń", danger: true }) → true/false
  async function confirm(message, { yes = "OK", no = "Anuluj", danger = false } = {}) {
    const { ok } = await buildDialog({ ...split(message), yes, no, danger });
    return ok;
  }

  // await ui.prompt("Nowa nazwa:", "stara") → tekst albo null po anulowaniu
  // { multiline: true } – pole wielowierszowe (Enter – nowy wiersz, Ctrl+Enter – zapis); maxLength – limit znaków.
  async function prompt(message, value = "", { yes = "Zapisz", no = "Anuluj", multiline = false, maxLength } = {}) {
    const { ok, value: v } = await buildDialog({ ...split(message), yes, no, input: value, multiline, maxLength });
    return ok ? v : null;
  }

  // ui.toast("Zapisano") · ui.toast(e.message, "error") · rodzaje: info, success, error
  let stack = null;
  function toast(message, kind = "info", ms) {
    if (!stack) {
      stack = document.createElement("div");
      stack.className = "toast-stack";
      document.body.append(stack);
    }
    const t = document.createElement("div");
    t.className = `toast toast-${kind}`;
    t.setAttribute("role", kind === "error" ? "alert" : "status");
    t.textContent = message;
    const close = () => {
      if (t.classList.contains("leaving")) return;
      t.classList.add("leaving");
      setTimeout(() => t.remove(), 200);
    };
    t.addEventListener("click", close);
    stack.append(t);
    setTimeout(close, ms ?? (kind === "error" ? 7000 : 3500));
  }

  // Podgląd obrazka nad bieżącym widokiem; klik w obrazek przełącza: dopasowany / pełny rozmiar.
  let image = null; // { dlg, view, img } – budowane przy pierwszym użyciu
  function buildImageDialog() {
    const dlg = Object.assign(document.createElement("dialog"), { id: "image-dialog" });
    dlg.setAttribute("aria-label", "Podgląd obrazka");
    const close = Object.assign(document.createElement("button"), { type: "button", id: "image-close", className: "secondary", textContent: "✕ Zamknij" });
    const view = Object.assign(document.createElement("div"), { id: "image-view" });
    const img = Object.assign(document.createElement("img"), { id: "image-full", title: "Kliknij, aby przełączyć pełny rozmiar" });
    view.append(img);
    dlg.append(close, view);
    document.body.append(dlg);

    img.addEventListener("click", ev => {
      // Przybliżamy w miejsce kliknięcia.
      const r = img.getBoundingClientRect();
      const x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
      if (!view.classList.toggle("zoomed")) return;
      view.scrollLeft = x * img.offsetWidth - view.clientWidth / 2;
      view.scrollTop = y * img.offsetHeight - view.clientHeight / 2;
    });
    close.addEventListener("click", () => dlg.close());
    dlg.addEventListener("click", ev => {
      if (ev.target === dlg || ev.target === view) dlg.close(); // klik w tło obok obrazka
    });
    dlg.addEventListener("close", () => {
      if (!dlg.open) img.removeAttribute("src"); // „close” przychodzi z opóźnieniem – mógł się już otworzyć następny
    });
    return { dlg, view, img };
  }

  // ui.bindImageLink(a) – klik w link z miniaturą otwiera obrazek w oknie (Ctrl/Shift+klik nadal w nowej karcie/oknie)
  function bindImageLink(link) {
    link.addEventListener("click", ev => {
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      ev.preventDefault();
      image ??= buildImageDialog();
      image.view.classList.remove("zoomed");
      image.img.alt = link.querySelector("img")?.alt ?? "";
      image.img.src = link.href;
      image.dlg.showModal();
    });
  }

  // Czy sceny 3D rysuje karta graficzna. Bez niej liczyłby je procesor – po klatce na sekundę – więc zostaje widok płaski.
  function hasGraphicsCard() {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return !!gl;
  }

  // Spełnia się po narysowaniu klatki. Tworzenie sceny 3D na chwilę zajmuje stronę, więc najpierw musi być widać ekran wczytywania.
  const painted = () => new Promise(done => requestAnimationFrame(() => setTimeout(done)));

  // Woła late(), gdy el było widać łącznie przez tyle sekund. W schowanej karcie nie ma klatek, więc ten czas się nie liczy.
  // Zwraca funkcję, która odwołuje czekanie.
  function whenLate(el, seconds, late) {
    const timer = setInterval(() => {
      if (document.hidden || !el.offsetWidth || --seconds > 0) return;
      clearInterval(timer);
      late();
    }, 1000);
    return () => clearInterval(timer);
  }

  window.ui = { confirm, prompt, toast, bindImageLink, hasGraphicsCard, painted, whenLate };
})();

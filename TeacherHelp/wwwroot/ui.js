// Wspólne okna i komunikaty (zamiast alert/confirm/prompt przeglądarki). Zwykły skrypt – działa
// na stronach z modułami i bez nich: window.ui.confirm / ui.prompt / ui.toast.
// Wygląd: .confirm i .toast w style.css.
(() => {
  // Pierwsza linia tekstu to pytanie (tytuł), reszta – wyjaśnienie pod nim.
  function split(message) {
    const [title, ...rest] = String(message).split("\n");
    return { title, text: rest.join("\n").trim() };
  }

  function buildDialog({ title, text, yes, no, danger, input }) {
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
      field = document.createElement("input");
      field.type = "text";
      field.value = input ?? "";
      field.className = "ui-dialog-input";
      // Enter w polu = „Zapisz” (domyślnie formularz wybrałby pierwszy przycisk, czyli „Anuluj”).
      field.addEventListener("keydown", ev => {
        if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); dlg.close("yes"); }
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
  async function prompt(message, value = "", { yes = "Zapisz", no = "Anuluj" } = {}) {
    const { ok, value: v } = await buildDialog({ ...split(message), yes, no, input: value });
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

  window.ui = { confirm, prompt, toast };
})();

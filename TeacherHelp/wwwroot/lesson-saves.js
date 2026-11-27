// Panel nauczyciela, aplikacja „Lekcja” – okno startowe pokoju: nowa lekcja, zapisane lekcje (wczytanie, szablon,
// ZIP, usunięcie) oraz wczytanie lekcji z ZIP-a i z pliku CSV.
import { $, el, api, errorText, unauthorized } from "./teacher-common.js";
import { roomApi, saveUrl } from "./lesson-state.js";
import { formatDate } from "./lesson-format.js";

// POST bez rzucania przy błędzie – wywołujący sprawdza status (409 z { exists } = zapis o tej nazwie już jest).
async function post(url, body) {
  const form = body instanceof FormData;
  const res = await fetch(url, {
    method: "POST",
    headers: form || body === undefined ? {} : { "Content-Type": "application/json" },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    await unauthorized();
    throw new Error("Wymagane logowanie");
  }
  return res;
}

// Okno „Ta lekcja już jest zapisana”: "overwrite", "load" albo "cancel".
function askExists(name) {
  const dialog = $("exists-dialog");
  $("exists-name").textContent = `„${name}”`;
  dialog.returnValue = "cancel";
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue || "cancel"), { once: true }));
}

// Rozpoczyna lekcję (nową, z CSV, z ZIP-a albo z szablonu). send(overwrite) wysyła żądanie.
// Gdy zapis o tej nazwie już jest – pytamy: nadpisać, wczytać istniejący czy zrezygnować. False = rezygnacja.
async function startLesson(send) {
  let res = await send(false);
  if (res.status === 409) {
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* zwykły tekst */ }
    if (!data?.exists) throw new Error(typeof data === "string" ? data : text);
    const choice = await askExists(data.exists);
    if (choice === "overwrite") res = await send(true);
    else if (choice === "load") res = await post(saveUrl(data.exists, "/load"));
    else return false;
  }
  if (!res.ok) throw new Error(await errorText(res));
  return true;
}

// Formularz startu lekcji z komunikatem błędu pod nim. run() zwraca true, gdy lekcja się zaczęła (wtedy done()).
function onStartSubmit(formId, errorId, run, done) {
  $(formId).addEventListener("submit", async ev => {
    if (ev.submitter?.value === "cancel") return; // Anuluj w oknie – dialog zamyka się sam
    ev.preventDefault();
    $(errorId).textContent = "";
    try {
      if (await run(ev)) done?.();
    } catch (e) {
      $(errorId).textContent = e.message;
    }
  });
}

onStartSubmit("start-form", "start-error",
  () => startLesson(overwrite => post(`${roomApi()}/session/start`, {
    taskCount: Number($("task-count").value),
    className: $("start-class").value,
    topic: $("start-topic").value,
    overwrite,
    helpVisible: $("start-help-visible").checked,
    pointsPerTask: Number($("start-points-task").value),
    pointsPerHelp: Number($("start-points-help").value),
  })),
  () => { $("start-topic").value = ""; });

onStartSubmit("import-form", "import-error",
  () => startLesson(overwrite => {
    const form = new FormData();
    form.append("file", $("import-input").files[0]);
    form.append("className", $("import-class").value);
    form.append("topic", $("import-topic").value);
    form.append("overwrite", String(overwrite));
    return post(`${roomApi()}/session/import`, form);
  }),
  () => { $("import-input").value = ""; });

// Wczytanie lekcji z ZIP-a: plik idzie w treści żądania; ta sama nazwa zapisu = pytanie o nadpisanie.
onStartSubmit("zip-form", "zip-error", async ev => {
  const button = ev.submitter;
  button.disabled = true;
  button.textContent = "Wczytywanie…";
  try {
    return await startLesson(overwrite => fetch(`${roomApi()}/saves/import?overwrite=${overwrite}`, {
      method: "POST",
      headers: { "Content-Type": "application/zip" },
      body: $("zip-input").files[0],
    }).then(async res => {
      if (res.status === 401) { await unauthorized(); throw new Error("Wymagane logowanie"); }
      if (res.status === 413) throw new Error("Plik jest za duży (limit 1 GB).");
      return res;
    }));
  } finally {
    button.disabled = false;
    button.textContent = "Wczytaj z ZIP-a";
  }
}, () => { $("zip-input").value = ""; });

// ---- Zapisane lekcje ----

export async function loadSaves() {
  $("saves-error").textContent = "";
  try {
    const { path, saves } = await (await api("GET", `${roomApi()}/saves`)).json();
    $("saves-path").textContent = path;
    renderSaves(saves);
  } catch (e) {
    $("saves-error").textContent = e.message;
  }
}

function renderSaves(saves) {
  $("saves-empty").classList.toggle("hidden", saves.length > 0);
  $("saves-wrap").classList.toggle("hidden", saves.length === 0);
  $("saves-list").replaceChildren(...saves.map(s => {
    const button = (text, className, onClick) => {
      const b = el("button", { type: "button", className, textContent: text });
      b.addEventListener("click", onClick);
      return b;
    };
    const actions = el("td", { className: "actions" });
    if (!s.broken) {
      actions.append(
        button("Wczytaj", "", () => loadSave(s)),
        button("Szablon", "secondary", () => openTemplate(s)),
        button("ZIP", "secondary", () => { location.href = saveUrl(s.name, "/zip"); }));
    }
    actions.append(button("Usuń", "danger", () => deleteSave(s)));
    const modified = new Date(s.modified).toLocaleString("pl-PL", { dateStyle: "short", timeStyle: "short" });
    if (s.broken) {
      return el("tr", {},
        el("td", { className: "broken", colSpan: 6, textContent: `${s.name} – uszkodzony zapis` }),
        el("td", { textContent: modified }),
        actions);
    }
    return el("tr", {},
      el("td", { textContent: s.className }),
      el("td", { textContent: formatDate(s.date) }),
      el("td", { textContent: s.topic }),
      el("td", { textContent: s.tasks }),
      el("td", { textContent: s.students }),
      el("td", { textContent: s.files }),
      el("td", { textContent: modified }),
      actions);
  }));
}

async function loadSave(s) {
  $("saves-error").textContent = "";
  try { await api("POST", saveUrl(s.name, "/load")); } catch (e) { $("saves-error").textContent = e.message; }
}

async function deleteSave(s) {
  if (!await ui.confirm(`Usunąć zapis „${s.name}”?\nTego nie da się cofnąć.`, { yes: "Usuń", danger: true })) return;
  $("saves-error").textContent = "";
  try { await api("DELETE", saveUrl(s.name)); } catch (e) { $("saves-error").textContent = e.message; }
  await loadSaves();
}

// ---- Szablon: zadania z zapisu dla innej klasy ----

let templateSource = null;

function openTemplate(s) {
  templateSource = s;
  $("template-source").textContent = `Zadania z „${s.name}” – bez uczniów i wyników, z dzisiejszą datą.`;
  $("template-class").value = "";
  $("template-topic").value = s.topic;
  $("template-error").textContent = "";
  $("template-dialog").showModal();
  $("template-class").focus();
}

onStartSubmit("template-form", "template-error",
  () => startLesson(overwrite => post(saveUrl(templateSource.name, "/template"), {
    className: $("template-class").value,
    topic: $("template-topic").value,
    overwrite,
  })),
  () => $("template-dialog").close());

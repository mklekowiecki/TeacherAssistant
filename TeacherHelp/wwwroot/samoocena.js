"use strict";
// Samoocena – strona ucznia: wybór siebie z listy obecnych, ocena 1–6 z opisem i uzasadnienie. Jedno wysłanie na sesję.

const BROWSER_KEY = "teacherHelp.selfBrowser";
const $ = id => document.getElementById(id);

function storageGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function storageSet(key, value) { try { localStorage.setItem(key, value); } catch { /* tryb prywatny */ } }

// getRandomValues zamiast randomUUID – działa też po zwykłym HTTP w sieci szkolnej.
const browserId = storageGet(BROWSER_KEY) ?? (() => {
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
  storageSet(BROWSER_KEY, id);
  return id;
})();

let view = null;
let me = null;          // wybrany uczeń { id, label }
let draftSession = null; // sesja, której dotyczy formularz
let sending = false;

const connection = new signalR.HubConnectionBuilder()
  .withUrl("hubs/self-assessment")
  .withAutomaticReconnect({ nextRetryDelayInMilliseconds: () => 2000 })
  .build();

function show(section) {
  for (const id of ["waiting", "pick", "open", "sent"]) $(id).classList.toggle("hidden", id !== section);
}

function setStatus(text, offline) {
  $("status").textContent = text;
  $("status").classList.toggle("offline", !!offline);
}

function resetForm() {
  me = null;
  $("reason").value = "";
  $("submit-error").textContent = "";
  for (const input of document.querySelectorAll('input[name="grade"]')) input.checked = false;
}

const grade = () => Number(document.querySelector('input[name="grade"]:checked')?.value ?? 0);

function render(next) {
  view = next;
  $("class-name").textContent = view.className ? `– klasa ${view.className}` : "";
  if (view.state === "waiting") {
    // Koniec w trakcie pisania: tekst zostaje w formularzu i wróci, gdy nauczyciel wznowi samoocenę.
    $("waiting-title").textContent = me ? "Samoocena została zakończona" : "Poczekaj, aż nauczyciel rozpocznie samoocenę";
    $("waiting-text").textContent = me
      ? "Twoja ocena nie została wysłana. Powiedz nauczycielowi i nie zamykaj strony – to, co napisano, wróci po wznowieniu."
      : "Strona przełączy się sama.";
    show("waiting");
    return;
  }
  if (view.sessionId !== draftSession) {
    resetForm();
    draftSession = view.sessionId;
  }
  if (view.state === "sent") {
    resetForm();
    show("sent");
    return;
  }
  renderStudents();
  renderGrades();
  if (me) {
    const listed = view.students.some(s => s.id === me.id);
    if (!listed && !sending) $("submit-error").textContent = SUBMIT_ERRORS.StudentAlreadySent;
    else if (listed && $("submit-error").textContent === SUBMIT_ERRORS.StudentAlreadySent) $("submit-error").textContent = "";
  }
  updateSubmit();
  show(me ? "open" : "pick");
}

function renderStudents() {
  $("students").replaceChildren(...view.students.map(s => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "secondary", textContent: s.label });
    b.addEventListener("click", () => {
      me = s;
      $("who").textContent = s.label;
      $("submit-error").textContent = "";
      render(view);
      scrollTo(0, 0);
    });
    return b;
  }));
  $("nobody").classList.toggle("hidden", view.students.length > 0);
}

// Opisy mogą się zmienić w trakcie – zaznaczona ocena zostaje.
function renderGrades() {
  const box = $("grades");
  const key = JSON.stringify(view.descriptions);
  if (box.dataset.key === key) return;
  const checked = grade();
  box.dataset.key = key;
  box.replaceChildren(...view.descriptions.map((text, i) => {
    const input = Object.assign(document.createElement("input"),
      { type: "radio", name: "grade", value: String(i + 1), id: `grade-${i + 1}`, checked: checked === i + 1 });
    input.addEventListener("change", updateSubmit);
    const label = Object.assign(document.createElement("label"), { className: "self-grade", htmlFor: input.id });
    label.append(input,
      Object.assign(document.createElement("b"), { textContent: i + 1 }),
      Object.assign(document.createElement("span"), { textContent: text }));
    return label;
  }));
}

function updateSubmit() {
  const missing = [...(grade() ? [] : ["ocenę"]), ...($("reason").value.trim() ? [] : ["uzasadnienie"])];
  const listed = !!me && !!view?.students.some(s => s.id === me.id);
  $("submit").disabled = sending || missing.length > 0 || !listed;
  $("submit").textContent = missing.length ? `Wyślij (uzupełnij ${missing.join(" i ")})` : "Wyślij";
}

async function refresh() {
  render(await connection.invoke("GetView", browserId));
}

const SUBMIT_ERRORS = {
  NotOpen: "Samoocena została już zakończona.",
  BrowserAlreadySent: "Z tej przeglądarki już wysłano samoocenę.",
  StudentAlreadySent: "Tego imienia nie ma już na liście – ktoś wysłał samoocenę jako Ty albo zmieniono obecność. Powiedz nauczycielowi.",
  UnknownStudent: "Nie jesteś na liście obecnych. Powiedz nauczycielowi.",
  Invalid: "Wybierz ocenę i napisz uzasadnienie (do 1000 znaków).",
};

$("reason").addEventListener("input", updateSubmit);
$("not-me").addEventListener("click", () => { resetForm(); render(view); });

$("self-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  if ($("submit").disabled) return;
  const student = me;
  const value = grade();
  if (!await ui.confirm(`Wysłać samoocenę?\n${student.label}, ocena ${value}. Po wysłaniu nie da się jej zmienić.`, { yes: "Wyślij", no: "Jeszcze nie" })) return;
  $("submit-error").textContent = "";
  sending = true;
  updateSubmit();
  try {
    const status = await connection.invoke("Submit", browserId, draftSession, student.id, value, $("reason").value);
    sending = false;
    await refresh();
    if (status !== "Ok") $("submit-error").textContent = SUBMIT_ERRORS[status] ?? status;
  } catch {
    $("submit-error").textContent = "Brak połączenia z serwerem – spróbuj ponownie.";
  } finally {
    sending = false;
    updateSubmit();
  }
});

connection.on("changed", () => refresh().catch(() => {}));
connection.onreconnecting(() => setStatus("Brak połączenia – łączę ponownie…", true));
connection.onreconnected(async () => {
  setStatus("Połączono");
  await refresh().catch(() => {});
});

async function start() {
  try {
    await connection.start();
    setStatus("Połączono");
    await refresh();
  } catch {
    setStatus("Brak połączenia – łączę ponownie…", true);
    setTimeout(start, 2000);
  }
}
start();

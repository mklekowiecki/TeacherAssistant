// Panel nauczyciela, aplikacja „Lekcja” – wybór klasy dla nowej lekcji i lekcji z szablonu: przyciski z klasami tego pokoju
// (z listą uczniów) albo „Bez listy” – sama nazwa wpisana ręcznie. Klasa, dla której jest otwarte wejście w Zamku, zaznacza się sama.
import { $, el, api } from "./teacher-common.js";
import { state, roomApi } from "./lesson-state.js";
import { onDoorChange, roomEntrances } from "./teacher-door.js";

// Przedrostki Id w teacher.html: <p>-classes (przyciski), <p>-class (pole tekstowe), <p>-class-label (jego podpis).
const FORMS = ["start", "template"];
const NO_LIST = "";

let classes = []; // klasy pokoju: { id, name, students }
let loadedRoom = null; // pokój, z którego są
const picked = { start: null, template: null }; // wybór nauczyciela: id klasy, NO_LIST albo null – jeszcze nie wybrał
let onStartClass = () => {};

/** listener(klasa albo null) – po każdej zmianie wyboru w formularzu nowej lekcji. */
export function setStartClassHandler(listener) { onStartClass = listener; }

export async function loadClasses() {
  const { room } = state;
  let next = null;
  try { next = await (await api("GET", `${roomApi()}/classes`)).json(); }
  catch { /* zostaje poprzednia lista; lekcję bez listy i tak da się rozpocząć */ }
  if (room !== state.room) return;
  if (next) classes = next; else if (loadedRoom !== room) classes = [];
  loadedRoom = room;
  FORMS.forEach(fill);
}

const known = id => classes.some(c => c.id === id);
const entering = () => roomEntrances(state.room).map(p => p.classId).find(known) ?? null;

// Klasa zaznaczona w formularzu: wybór nauczyciela, a przed nim – w nowej lekcji – klasa, która właśnie wchodzi.
function current(form) {
  if (!classes.length || picked[form] === NO_LIST) return NO_LIST;
  return known(picked[form]) ? picked[form] : form === "start" ? entering() : null;
}

function fill(form) {
  const pill = (value, name, count) => {
    const radio = el("input", { type: "radio", name: `${form}-class-id`, value, required: true });
    radio.addEventListener("change", () => {
      picked[form] = value;
      update(form);
      if (value === NO_LIST) $(`${form}-class`).focus();
    });
    return el("label", {}, radio, name, ...(count === undefined ? [] : [" ", el("span", { textContent: count })]));
  };
  $(`${form}-classes`).querySelector(".pick").replaceChildren(
    ...(classes.length ? [...classes.map(c => pill(c.id, c.name, c.students.length)), pill(NO_LIST, "Bez listy")] : []));
  update(form);
}

// Nazwę wpisuje się tylko bez wybranej klasy. Gdy w pokoju nie ma klas, zostaje samo pole tekstowe.
function update(form) {
  const value = current(form);
  $(`${form}-classes`).classList.toggle("hidden", !classes.length);
  for (const radio of $(`${form}-classes`).querySelectorAll("input")) radio.checked = radio.value === value;
  const input = $(`${form}-class`);
  input.parentElement.classList.toggle("hidden", value !== NO_LIST);
  input.disabled = value !== NO_LIST; // ukryte wymagane pole nie blokuje formularza
  $(`${form}-class-label`).textContent = classes.length ? "Nazwa klasy" : "Klasa";
  if (form !== "start") return;
  const cls = classes.find(c => c.id === value) ?? null;
  $("start-class-note").textContent = cls ? (picked.start !== value ? `${cls.name} właśnie wchodzi (otwarte wejście w Zamku).` : "")
    : value === NO_LIST ? "Uczniowie dopiszą się sami." : "";
  $("start-class-add").classList.toggle("hidden", classes.length > 0);
  onStartClass(cls);
}

// Po otwarciu albo zamknięciu wejścia w Zamku. Bez zmiany klasy nic nie ruszamy – ktoś może właśnie wypełniać formularz.
let lastEntering = null;
onDoorChange(() => {
  if (loadedRoom !== state.room || entering() === lastEntering) return;
  lastEntering = entering();
  update("start");
});

// Znów bez wyboru – następna lekcja nie zacznie się przypadkiem z poprzednią klasą.
export function resetClassChoice(form) {
  picked[form] = null;
  update(form);
}

/** Nowa lekcja z tą klasą (menu na stronie „Klasy”). */
export function pickStartClass(id) {
  picked.start = id;
  update("start");
}

// Dla serwera: id klasy pokoju (nazwę bierze z niej) albo wpisana nazwa.
export function classChoice(form) {
  const classId = current(form) || null;
  return { classId, className: classId ? null : $(`${form}-class`).value };
}

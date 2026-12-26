// Panel nauczyciela, aplikacja „Lekcja” – wybór klasy dla nowej lekcji i lekcji z szablonu: klasa z Zamka szyfrowego
// (z listą uczniów) albo sama nazwa wpisana ręcznie, bez listy.
import { $, api } from "./teacher-common.js";

// Przedrostki Id w teacher.html: <p>-class-id (lista), <p>-class (pole tekstowe), <p>-class-label (jego podpis).
const FORMS = ["start", "template"];

let classes = []; // klasy z Zamka: { id, name, students }

export async function loadClasses() {
  try { classes = await (await api("GET", "api/teacher/door/classes")).json(); }
  catch { return; } // zostaje poprzednia lista; lekcję bez listy i tak da się rozpocząć
  FORMS.forEach(fill);
}

function fill(form) {
  const select = $(`${form}-class-id`);
  const value = select.value;
  select.replaceChildren(new Option("Bez listy – wpiszę nazwę", ""),
    ...classes.map(c => new Option(`${c.name} (${c.students.length})`, c.id)));
  select.value = classes.some(c => c.id === value) ? value : "";
  update(form);
}

// Nazwę wpisuje się tylko bez wybranej klasy. Gdy w Zamku nie ma klas, zostaje samo pole tekstowe.
function update(form) {
  const select = $(`${form}-class-id`);
  const input = $(`${form}-class`);
  select.parentElement.classList.toggle("hidden", !classes.length);
  input.parentElement.classList.toggle("hidden", !!select.value);
  input.disabled = !!select.value; // ukryte wymagane pole nie blokuje formularza
  $(`${form}-class-label`).textContent = classes.length ? "Nazwa klasy" : "Klasa";
}

for (const form of FORMS) $(`${form}-class-id`).addEventListener("change", () => {
  update(form);
  if (!$(`${form}-class-id`).value) $(`${form}-class`).focus();
});

// Znów „Bez listy” – następna lekcja nie zacznie się przypadkiem z poprzednią klasą.
export function resetClassChoice(form) {
  $(`${form}-class-id`).value = "";
  update(form);
}

// Dla serwera: id klasy z Zamka (nazwę bierze z niej) albo wpisana nazwa.
export function classChoice(form) {
  const classId = $(`${form}-class-id`).value || null;
  return { classId, className: classId ? null : $(`${form}-class`).value };
}

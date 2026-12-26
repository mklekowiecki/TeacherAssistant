"use strict";
// Nagrody poza lekcją: link od nauczyciela (/nagrody?klucz=…) otwiera listę klasy, a wybrany uczeń widzi swoje odznaki.
// Wybrany uczeń jest w adresie (#id), więc działa „Wstecz” i odświeżenie strony.
const $ = id => document.getElementById(id);
const key = new URLSearchParams(location.search).get("klucz")?.trim() ?? "";

let group = null; // { className, students: [{ id, label }] }
let seq = 0;      // numer ostatniego wyboru – spóźniona odpowiedź nie pokaże cudzych nagród

function show(section) {
  for (const id of ["message", "pick", "awards"]) $(id).classList.toggle("hidden", id !== section);
}

function message(title, text, retry = false) {
  $("message-title").textContent = title;
  $("message-text").textContent = text;
  $("retry").classList.toggle("hidden", !retry);
  show("message");
}

const badLink = () => message("Ten link już nie działa", "Poproś nauczyciela o nowy link do nagród.");
const offline = () => message("Brak połączenia z serwerem", "Sprawdź internet i spróbuj ponownie.", true);

// Null = nie ma takiego adresu (zły albo zmieniony link).
async function get(path) {
  const res = await fetch(`api/awards/${encodeURIComponent(key)}${path}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(res.statusText);
  return res.json();
}

async function load() {
  if (!key) return badLink();
  try {
    group = await get("");
  } catch { return offline(); }
  if (!group) return badLink();
  $("class-name").textContent = `– klasa ${group.className}`;
  $("students").replaceChildren(...group.students.map(s => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "secondary", textContent: s.label });
    b.addEventListener("click", () => { location.hash = s.id; });
    return b;
  }));
  await route();
}

async function route() {
  if (!group) return;
  const current = ++seq;
  const student = group.students.find(s => s.id === location.hash.slice(1));
  if (!student) return show("pick");
  let data;
  try {
    data = await get(`/students/${encodeURIComponent(student.id)}`);
  } catch {
    if (current === seq) offline();
    return;
  }
  if (current !== seq) return;
  if (!data) return badLink();
  $("who").textContent = student.label;
  $("list").replaceChildren(data.awards.length ? Awards.list(data.awards, data.currentYear)
    : Object.assign(document.createElement("p"), { className: "awards-none", textContent: "Tu pojawią się Twoje nagrody." }));
  show("awards");
  scrollTo(0, 0);
}

$("back").addEventListener("click", () => { location.hash = ""; });
$("retry").addEventListener("click", load);
addEventListener("hashchange", route);
load();

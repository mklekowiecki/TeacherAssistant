// Panel nauczyciela, aplikacja „Lekcja” – nagrody w pokoju: strona „Nagrody” (#lekcja/<kod>/nagrody) z przeglądem klasy
// i katalogiem oraz okno przyznania nagrody, wspólne z tabelą uczniów w trwającej lekcji. Drugi widok strony, „Punkty”
// (#lekcja/<kod>/nagrody/punkty), jest w lesson-points.js.
import { $, el, api, emptyState, studentBase, shrinkImage } from "./teacher-common.js";
import { state, roomApi } from "./lesson-state.js";
import { icon, avatar, copyLink, fillPicker } from "./lesson-ui.js";
import { plural } from "./lesson-format.js";
import { showPoints } from "./lesson-points.js";

const IMAGE_SIDE = 512;
const IMAGE_MAX_BYTES = 3 * 1024 * 1024; // jak ClassAwards.MaxImageBytes
const MAX_ROW_PICS = 12;
const EMOJIS = ["🏅", "🏆", "🥇", "⭐", "🎯", "🤝", "🛠️", "💻", "🤖", "🧠", "💡", "🚀", "🎨", "📚", "🔬", "🧩", "🦉", "🐞", "🌱", "🔥", "💪", "🎤", "🧭", "❤️"];

let data = null; // strona „Nagrody” z serwera: { currentYear, kinds, classes, orphans }
let dataRoom = null; // pokój, z którego jest data
let loadSeq = 0;
let pageOpen = false;
let pointsView = false; // widok „Punkty” zamiast nagród
let classId = null; // wybrana klasa
let year = null; // wybrany rok szkolny (null = bieżący)

const awardsApi = () => `${roomApi()}/awards`;
const shownYear = () => year ?? data.currentYear;
const inYear = awards => awards.filter(a => a.year === shownYear());
const awardsText = n => `${n} ${plural(n, "nagroda", "nagrody", "nagród")}`;

// Ostatnio oglądana klasa, osobno dla pokoju.
const classKey = () => `teacherhelp.awardsClass.${state.room}`;
const rememberedClass = () => { try { return localStorage.getItem(classKey()); } catch { return null; } };
const rememberClass = id => { try { localStorage.setItem(classKey(), id); } catch { /* bez zapamiętywania */ } };

async function load() {
  const seq = ++loadSeq;
  const room = state.room;
  const next = await (await api("GET", awardsApi())).json();
  if (seq !== loadSeq || room !== state.room) return false;
  data = next;
  dataRoom = room;
  return true;
}

// ---- Strona „Nagrody” ----

let wantedClass = null; // klasa wskazana na stronie „Klasy”
export function pickAwardsClass(id) { wantedClass = id; }

export async function openAwards(sub) {
  const switched = pageOpen && dataRoom === state.room; // przejście między widokami strony – zostaje wybrana klasa
  pageOpen = true;
  pointsView = sub === "punkty";
  $("awards").classList.toggle("show-points", pointsView);
  for (const link of $("awards-views").children) {
    if (link.dataset.page.endsWith("/punkty") === pointsView) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
  }
  $("awards-error").textContent = "";
  if (dataRoom !== state.room) {
    data = null;
    year = null;
    $("awards-body").classList.add("hidden");
  }
  // Domyślnie klasa trwającej lekcji.
  if (wantedClass || !switched) classId = wantedClass ?? (state.idle === false ? state.lastDashboard?.classId : null) ?? rememberedClass();
  wantedClass = null;
  await refresh();
}

export function closeAwards() { pageOpen = false; }

async function refresh() {
  try {
    if (await load()) { $("awards-error").textContent = ""; render(); }
  } catch (e) {
    if (pageOpen) $("awards-error").textContent = e.message;
  }
}

// Sygnał z serwera (code – pokój): ktoś zmienił nagrody albo klasę; także po odzyskaniu połączenia.
export function onAwardsChanged(code) {
  if (pageOpen && code === state.room) refresh();
}

function render() {
  if (!data) return;
  $("awards-body").classList.remove("hidden");
  renderClass();
  renderOrphans();
  renderKinds();
  if ($("award-student-dialog").open) renderStudentDialog();
}

function selectedClass() {
  return data.classes.find(c => c.id === classId)
    ?? data.classes.find(c => c.students.some(s => s.awards.length)) ?? data.classes[0] ?? null;
}

function renderClass() {
  const cls = selectedClass();
  $("awards-no-class").classList.toggle("hidden", !!cls);
  $("awards-class-box").classList.toggle("hidden", !cls);
  $("awards-tools").classList.toggle("hidden", !cls);
  if (!cls) return;
  fillPicker($("awards-class"), data.classes.map(c => [c.id, c.name, c.students.length]), cls.id);
  if (pointsView) { showPoints(cls, openStudent); return; }

  const oldest = Math.min(data.currentYear, ...cls.students.flatMap(s => s.awards.map(a => a.year)));
  if (year !== null && (year < oldest || year > data.currentYear)) year = null;
  const years = Array.from({ length: data.currentYear - oldest + 1 }, (_, i) => data.currentYear - i);
  fillPicker($("awards-year"), years.map(y => [y, Awards.yearLabel(y)]), shownYear());
  $("awards-year").classList.toggle("hidden", years.length < 2);

  const without = cls.students.filter(s => !inYear(s.awards).length).length;
  $("awards-summary").textContent = !cls.students.length ? "" : without ? `Bez nagrody: ${without} z ${cls.students.length}` : "Każdy ma nagrodę";
  renderLink(cls);
  $("awards-students").replaceChildren(...(cls.students.length ? cls.students.map(s => studentRow(cls, s))
    : [emptyState({ icon: "👩‍🎓", title: "Ta klasa nie ma uczniów", text: "Dopisz ich na stronie „Klasy”." })]));
}

function studentRow(cls, s) {
  const awards = inYear(s.awards);
  const name = el("button", { type: "button", className: "awards-name", title: "Zobacz nagrody ucznia" }, avatar(s), el("span", { textContent: s.name }));
  name.addEventListener("click", () => openStudent(s.id));
  const give = el("button", { type: "button", className: "secondary", textContent: "Przyznaj", ariaLabel: `Przyznaj nagrodę: ${s.name}` });
  give.addEventListener("click", () => openGive({ classId: cls.id, studentId: s.id, name: s.name }));
  const pics = awards.slice(0, MAX_ROW_PICS).map(a => {
    const pic = Awards.picture(a, "small");
    pic.title = `${a.title} · ${Awards.meta(a)}`;
    return pic;
  });
  if (awards.length > MAX_ROW_PICS) pics.push(el("span", { className: "muted", textContent: `+${awards.length - MAX_ROW_PICS}` }));
  return el("li", { className: "awards-row" }, name,
    el("span", { className: `awards-count${awards.length ? "" : " none"}`, textContent: awards.length ? awardsText(awards.length) : "brak" }),
    el("div", { className: "awards-pics" }, ...pics), give);
}

$("awards-class").addEventListener("change", () => {
  classId = $("awards-class").value;
  rememberClass(classId);
  year = null;
  renderClass();
});
$("awards-year").addEventListener("change", () => { year = Number($("awards-year").value); renderClass(); });

// ---- Link dla uczniów ----

function renderLink(cls) {
  const button = (text, className, onClick) => {
    const b = el("button", { type: "button", className, textContent: text });
    b.addEventListener("click", onClick);
    return b;
  };
  if (!cls.linkKey) {
    $("awards-link").replaceChildren(button("Utwórz link dla uczniów", "secondary", () => newLink(cls)),
      el("p", { className: "muted", textContent: "Z linkiem uczniowie obejrzą swoje nagrody także poza lekcją." }));
    return;
  }
  const link = `${studentBase()}/nagrody?klucz=${encodeURIComponent(cls.linkKey)}`;
  $("awards-link").replaceChildren(el("code", { textContent: link }),
    button("Kopiuj", "secondary", () => copyLink(link)), button("Zmień link", "secondary", () => newLink(cls)),
    el("p", { className: "muted", textContent: `Kto ma ten link, obejrzy nagrody każdego ucznia klasy ${cls.name}, razem z opisami. Nazwiska są skrócone („Ania K.”).` }));
}

async function newLink(cls) {
  if (cls.linkKey && !await ui.confirm(`Zmienić link klasy ${cls.name}?\nDotychczasowy od razu przestanie działać – nowy trzeba będzie podać uczniom.`,
    { yes: "Zmień link" })) return;
  await change(() => api("POST", `${awardsApi()}/classes/${encodeURIComponent(cls.id)}/link`));
}

// Zmiana na serwerze i świeże dane; błąd w komunikacie. True, gdy się udało.
async function change(action, done) {
  try { await action(); }
  catch (e) {
    ui.toast(e.message, "error");
    refresh(); // np. nagrodę usunięto już w innej karcie
    return false;
  }
  if (done) ui.toast(done, "success");
  await refresh();
  return true;
}

// ---- Okno ucznia: wszystkie nagrody, cofnięcie pomyłki ----

let studentId = null;

function openStudent(id) {
  studentId = id;
  if (renderStudentDialog()) $("award-student-dialog").showModal();
}

function renderStudentDialog() {
  const cls = data.classes.find(c => c.students.some(s => s.id === studentId));
  const s = cls?.students.find(x => x.id === studentId);
  if (!s) { $("award-student-dialog").close(); return false; }
  $("award-student-name").textContent = s.name;
  $("award-student-class").textContent = `${cls.name} · łącznie ${awardsText(s.awards.length)}`;
  $("award-student-list").replaceChildren(s.awards.length ? Awards.list(s.awards, data.currentYear, a => [takeBackButton(s, a)])
    : emptyState({ icon: "🏅", title: "Nie ma jeszcze nagród" }));
  $("award-student-give").onclick = () => openGive({ classId: cls.id, studentId: s.id, name: s.name });
  return true;
}

function takeBackButton(s, a) {
  const b = el("button", { type: "button", className: "icon-button", title: "Cofnij nagrodę", ariaLabel: `Cofnij: ${a.title}, ${Awards.meta(a)}` }, icon("i-trash"));
  b.addEventListener("click", async () => {
    if (!await ui.confirm(`Cofnąć nagrodę „${a.title}”?\n${s.name}, ${Awards.meta(a)}. Zniknie bez powiadomienia ucznia.`, { yes: "Cofnij nagrodę", danger: true })) return;
    await change(() => api("DELETE", `${awardsApi()}/given/${encodeURIComponent(a.id)}`));
  });
  return b;
}

// ---- Okno przyznania: ze strony „Nagrody” i z tabeli uczniów w lekcji ----

let target = null; // { classId, studentId, name }

export async function openGive(student) {
  target = student;
  $("award-give-error").textContent = "";
  try { await load(); }
  catch (e) { ui.toast(e.message, "error"); return; }
  if (!data.kinds.length) {
    ui.toast("Katalog nagród jest pusty – dodaj nagrodę na stronie „Nagrody”.", "error");
    return;
  }
  $("award-give-name").textContent = student.name;
  $("award-give-kinds").replaceChildren(...data.kinds.map(k => el("label", {},
    el("input", { type: "radio", name: "award-kind", value: k.id, required: true }), Awards.picture(k, "small"), el("span", { textContent: k.title }))));
  $("award-give-note").value = "";
  updateGive();
  $("award-give-dialog").showModal();
}

const chosenKind = () => data.kinds.find(k => k.id === document.querySelector('input[name="award-kind"]:checked')?.value);

function updateGive() {
  $("award-give-submit").disabled = !chosenKind();
  $("award-give-left").textContent = `${$("award-give-note").value.length}/200`;
}

$("award-give-form").addEventListener("input", updateGive);
$("award-give-form").addEventListener("submit", async ev => {
  if (ev.submitter?.value === "cancel") return; // dialog zamyka się sam
  ev.preventDefault();
  const kind = chosenKind();
  if (!kind) return;
  const { classId: cls, studentId: id, name } = target;
  $("award-give-submit").disabled = true;
  $("award-give-error").textContent = "";
  try {
    await api("POST", `${awardsApi()}/classes/${encodeURIComponent(cls)}/students/${encodeURIComponent(id)}`,
      { kindId: kind.id, note: $("award-give-note").value });
    $("award-give-dialog").close();
    ui.toast(`${name}: „${kind.title}”`, "success");
    year = null; // nowa nagroda jest z bieżącego roku, a nauczyciel mógł oglądać poprzedni
    if (pageOpen) refresh();
  } catch (e) {
    $("award-give-error").textContent = e.message;
    updateGive();
  }
});

// ---- Bez ucznia na liście: przeniesienie po literówce albo zmianie klasy ----

function renderOrphans() {
  $("awards-orphans").classList.toggle("hidden", !data.orphans.length);
  $("awards-orphans-list").replaceChildren(...data.orphans.map(o => {
    const move = el("button", { type: "button", className: "secondary", textContent: "Przenieś do…" });
    move.addEventListener("click", () => openMove(o));
    const remove = el("button", { type: "button", className: "danger", textContent: "Usuń trwale" });
    remove.addEventListener("click", async () => {
      if (!await ui.confirm(`Usunąć trwale nagrody: ${o.name}?\nKlasa ${o.className}, ${awardsText(o.awards.length)}. Tego nie da się cofnąć.`,
        { yes: "Usuń trwale", danger: true })) return;
      await change(() => api("DELETE", `${awardsApi()}/orphans/${encodeURIComponent(o.id)}`));
    });
    return el("li", { className: "awards-orphan" },
      el("div", {}, el("b", { textContent: o.name }), el("div", { className: "muted", textContent: `${o.className} · ${awardsText(o.awards.length)}` })),
      el("div", { className: "awards-pics" }, ...o.awards.slice(0, MAX_ROW_PICS).map(a => Awards.picture(a, "small"))), move, remove);
  }));
}

let moved = null; // uczeń spoza listy, którego odznaki przenosimy

function openMove(orphan) {
  if (!data.classes.some(c => c.students.length)) { ui.toast("Nie ma żadnego ucznia na listach klas w tym pokoju.", "error"); return; }
  moved = orphan;
  $("award-move-who").textContent = `${orphan.name} (${orphan.className}), ${awardsText(orphan.awards.length)}`;
  $("award-move-error").textContent = "";
  // Najpierw klasa o tej samej nazwie – zwykle chodzi o poprawione nazwisko.
  const classes = data.classes.filter(c => c.students.length);
  $("award-move-class").replaceChildren(...classes.map(c => new Option(c.name, c.id)));
  $("award-move-class").value = (classes.find(c => c.name === orphan.className) ?? classes[0]).id;
  fillMoveStudents();
  $("award-move-dialog").showModal();
}

function fillMoveStudents() {
  const cls = data.classes.find(c => c.id === $("award-move-class").value);
  $("award-move-student").replaceChildren(new Option("Wybierz ucznia", ""), ...cls.students.map(s => new Option(s.name, s.id)));
}

$("award-move-class").addEventListener("change", fillMoveStudents);
$("award-move-form").addEventListener("submit", async ev => {
  if (ev.submitter?.value === "cancel") return;
  ev.preventDefault();
  $("award-move-error").textContent = "";
  try {
    await api("POST", `${awardsApi()}/orphans/${encodeURIComponent(moved.id)}/move`,
      { classId: $("award-move-class").value, studentId: $("award-move-student").value });
    $("award-move-dialog").close();
    ui.toast("Przeniesiono nagrody", "success");
  } catch (e) { $("award-move-error").textContent = e.message; }
  await refresh();
});

// ---- Katalog ----

$("awards-catalog").addEventListener("click", () => { if (data) $("awards-catalog-dialog").showModal(); });

function renderKinds() {
  const button = (iconId, label, onClick) => {
    const b = el("button", { type: "button", className: "icon-button", title: label }, icon(iconId));
    b.setAttribute("aria-label", label);
    b.addEventListener("click", onClick);
    return b;
  };
  $("award-kinds").replaceChildren(...data.kinds.map(k => el("li", {}, Awards.picture(k), el("b", { textContent: k.title }),
    button("i-edit", `Zmień: ${k.title}`, () => openKind(k)), button("i-trash", `Usuń: ${k.title}`, () => removeKind(k)))));
}

async function removeKind(k) {
  if (!await ui.confirm(`Usunąć „${k.title}” z katalogu?\nNie da się jej więcej przyznać. Uczniowie, którzy ją mają, zachowają ją.`, { yes: "Usuń", danger: true })) return;
  await change(() => api("DELETE", `${awardsApi()}/kinds/${encodeURIComponent(k.id)}`));
}

let editedKind = null; // null = nowa nagroda
let look = { emoji: EMOJIS[0] }; // wybrany wygląd: { emoji } albo { image } z katalogu, albo { blob, url } nowego pliku

function setLook(next) {
  if (look.url) URL.revokeObjectURL(look.url);
  look = next;
  const preview = Awards.picture(look, "big");
  if (look.url) preview.replaceChildren(el("img", { src: look.url, alt: "" }));
  $("award-kind-preview").replaceChildren(preview);
  for (const b of $("award-kind-emojis").children) b.setAttribute("aria-pressed", String(b.textContent === look.emoji));
  const own = look.emoji && !EMOJIS.includes(look.emoji) ? look.emoji : "";
  if ($("award-kind-emoji").value.trim() !== own) $("award-kind-emoji").value = own;
}

function openKind(kind) {
  editedKind = kind;
  $("award-kind-heading").textContent = kind ? "Zmień nagrodę" : "Nowa nagroda";
  $("award-kind-hint").classList.toggle("hidden", !kind);
  $("award-kind-title").value = kind?.title ?? "";
  $("award-kind-error").textContent = "";
  setLook(kind ? (kind.image ? { image: kind.image } : { emoji: kind.emoji }) : { emoji: EMOJIS[0] });
  $("award-kind-dialog").showModal();
}

$("award-kind-emojis").replaceChildren(...EMOJIS.map(emoji => {
  const b = el("button", { type: "button", textContent: emoji });
  b.addEventListener("click", () => setLook({ emoji }));
  return b;
}));
$("award-kind-emoji").addEventListener("input", () => {
  const emoji = $("award-kind-emoji").value.trim();
  if (emoji) setLook({ emoji });
});
$("award-kind-pick").addEventListener("click", () => $("award-kind-file").click());
$("award-kind-file").addEventListener("change", async () => {
  const [file] = $("award-kind-file").files;
  $("award-kind-file").value = "";
  if (!file) return;
  $("award-kind-error").textContent = "";
  try {
    // Naklejki WebP bywają przezroczyste, więc idą jako PNG.
    const blob = await shrinkImage(file, IMAGE_SIDE, IMAGE_MAX_BYTES, ["image/png", "image/webp"]);
    setLook({ blob, url: URL.createObjectURL(blob) });
  } catch (e) { $("award-kind-error").textContent = e.message; }
});
$("award-kind-form").addEventListener("submit", async ev => {
  if (ev.submitter?.value === "cancel") return;
  ev.preventDefault();
  const body = new FormData();
  body.append("title", $("award-kind-title").value);
  if (look.blob) body.append("image", look.blob, "nagroda");
  else if (look.image) body.append("keepImage", "1");
  else body.append("emoji", look.emoji);
  $("award-kind-save").disabled = true;
  $("award-kind-error").textContent = "";
  try {
    await api(editedKind ? "PUT" : "POST", `${awardsApi()}/kinds${editedKind ? `/${encodeURIComponent(editedKind.id)}` : ""}`, body);
    $("award-kind-dialog").close();
    await refresh();
  } catch (e) { $("award-kind-error").textContent = e.message; }
  finally { $("award-kind-save").disabled = false; }
});
$("award-kind-new").addEventListener("click", () => openKind(null));

// Panel nauczyciela – aplikacja „Lekcja”: pokoje, a w pokoju sesja zadań, uczniowie, pliki i zapisy.
// #lekcja – lista pokoi, #lekcja/<kod> – lekcja w pokoju (każdy pokój ma własną lekcję i własne zapisy).
import { $, el, api, errorText, unauthorized, dashboardHub, setTileInfo, studentBase, refreshAddress, emptyRow } from "./teacher-common.js";
import { createEditor } from "./teacher-editor.js";

let lastVersion = -1;
let idle = null; // czy widać okno startowe (lista zapisów odświeżana przy wejściu na nie)
let currentSave = null; // nazwa zapisu trwającej lekcji
let room = null; // kod otwartego pokoju (null = lista pokoi)
let rooms = []; // lista pokoi z serwera
let roomsLoaded; // obietnica pierwszej listy pokoi (wejście z adresu #lekcja/<kod> czeka na nią)
let resolveRoomsLoaded;
const resetRoomsLoaded = () => { roomsLoaded = new Promise(resolve => { resolveRoomsLoaded = resolve; }); };
resetRoomsLoaded();
let enterSeq = 0;

// Ostatni pokój tej przeglądarki – do niego wchodzimy bez pytania „W tym pokoju trwa lekcja…”.
const LAST_ROOM_KEY = "teacherhelp.lastRoom";
const lastRoom = () => { try { return localStorage.getItem(LAST_ROOM_KEY); } catch { return null; } };
const rememberRoom = code => { try { localStorage.setItem(LAST_ROOM_KEY, code); } catch { /* bez zapamiętywania */ } };

const roomApi = () => `api/teacher/rooms/${encodeURIComponent(room)}`;
const roomLink = code => `${studentBase()}/lekcja?pokoj=${encodeURIComponent(code)}`;

function show(section) {
  for (const id of ["rooms", "idle", "session"]) $(id).classList.toggle("hidden", id !== section);
  // W trwającej lekcji pokój i kod są w nagłówku lekcji (ścieżka „Aplikacje › pokój › lekcja”).
  $("room-bar").classList.toggle("hidden", section !== "idle" || !room);
}

// ---- Pokoje ----

function renderRooms(list) {
  rooms = list ?? [];
  $("rooms-loading").classList.add("hidden");
  resolveRoomsLoaded();
  drawRooms();

  // Pokój otwarty w panelu: nowa nazwa w nagłówku albo powrót do listy, gdy ktoś go usunął.
  if (room) {
    const current = rooms.find(r => r.code === room);
    if (!current) {
      ui.toast("Ten pokój został usunięty.", "error");
      location.hash = "#lekcja";
    } else renderRoomBar(current);
  }
}

function drawRooms() {
  const live = rooms.filter(r => r.lessonActive).length;
  setTileInfo("lekcja", live ? `Trwające lekcje: ${live}` : rooms.length ? `Pokoje: ${rooms.length} · brak lekcji` : "Brak pokoi", live > 0);

  $("rooms-empty").classList.toggle("hidden", rooms.length > 0);
  $("rooms-wrap").classList.remove("hidden"); // kafelek „Nowy pokój” jest zawsze
  $("rooms-list").replaceChildren(...rooms.map(roomTile));
}

// Kafelek pokoju: nazwa, kod, stan (trwająca lekcja – zielony), link dla uczniów z kopiowaniem, akcje.
function roomTile(r) {
  const button = (content, className, onClick, label) => {
    const b = el("button", { type: "button", className, title: label ?? "" });
    if (label) b.setAttribute("aria-label", label);
    b.append(content);
    b.addEventListener("click", onClick);
    return b;
  };
  const live = r.lessonActive;
  const remove = button(icon("i-trash"), "icon-button room-delete", () => deleteRoom(r),
    live ? "Najpierw zakończ lekcję w tym pokoju" : "Usuń pokój (zapisy zostają na dysku)");
  remove.disabled = live;
  const link = roomLink(r.code);
  return el("article", { className: `room-tile${live ? " live" : ""}` },
    el("div", { className: "room-tile-head" },
      el("span", { className: `app-icon ${live ? "tone-green" : "tone-blue"}` }, icon("i-door")),
      el("code", { className: "room-tile-code", title: "Kod pokoju", textContent: r.code })),
    el("h3", { className: "room-tile-name", textContent: r.name }),
    el("span", {
      className: "room-tile-state",
      textContent: live ? (r.lesson ? `trwa: ${r.lesson.className} · ${r.lesson.topic}` : "trwa lekcja") : "wolny",
    }),
    el("div", { className: "room-tile-link" },
      el("code", { title: link }, el("bdi", { dir: "ltr", textContent: link })), // bdi: adres czytany od lewej mimo direction: rtl
      button(icon("i-copy"), "icon-button", () => copyLink(link), "Kopiuj link dla uczniów")),
    el("div", { className: "room-tile-actions" },
      button("Wejdź", live ? "grow" : "grow secondary", () => { location.hash = `#lekcja/${encodeURIComponent(r.code)}`; }),
      button(icon("i-edit"), "icon-button", () => renameRoom(r), "Zmień nazwę"),
      remove));
}

// navigator.clipboard działa tylko w bezpiecznym kontekście (HTTPS / localhost) – po zwykłym HTTP z sieci szkolnej
// zostaje stare execCommand("copy") na ukrytym polu tekstowym.
async function copyLink(link) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(link);
    ok = true;
  } catch {
    const area = el("textarea", { value: link, readOnly: true });
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.append(area);
    area.select();
    try { ok = document.execCommand("copy"); } catch { /* zostaje komunikat */ }
    area.remove();
  }
  if (ok) ui.toast("Skopiowano link dla uczniów", "success");
  else ui.toast("Nie udało się skopiować – zaznacz link i skopiuj ręcznie.", "error");
}

function renderRoomBar(r) {
  $("room-name").textContent = r.name;
  $("room-code").textContent = r.code;
  $("crumb-room").textContent = r.name;
  $("session-code").textContent = r.code;
}

async function loadRooms() {
  try { renderRooms(await (await api("GET", "api/teacher/rooms")).json()); }
  catch (e) { $("rooms-error").textContent = e.message; }
}

$("room-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("rooms-error").textContent = "";
  try {
    await api("POST", "api/teacher/rooms", { name: $("room-new-name").value });
    $("room-new-name").value = "";
    await loadRooms();
  } catch (e) {
    $("rooms-error").textContent = e.message;
  }
});

async function renameRoom(r) {
  const name = await ui.prompt(`Nowa nazwa pokoju „${r.name}”\nKod ${r.code} i zapisy się nie zmienią.`, r.name);
  if (name === null || name.trim() === r.name) return;
  $("rooms-error").textContent = "";
  try {
    await api("PUT", `api/teacher/rooms/${encodeURIComponent(r.code)}`, { name });
    await loadRooms();
  } catch (e) {
    $("rooms-error").textContent = e.message;
  }
}

async function deleteRoom(r) {
  if (!await ui.confirm(`Usunąć pokój „${r.name}” (${r.code})?\nZniknie z listy, a link dla uczniów przestanie działać. Zapisy lekcji zostają na dysku – administrator może przywrócić pokój w pliku pokoje.json.`, { yes: "Usuń pokój", danger: true })) return;
  $("rooms-error").textContent = "";
  try {
    await api("DELETE", `api/teacher/rooms/${encodeURIComponent(r.code)}`);
    await loadRooms();
  } catch (e) {
    $("rooms-error").textContent = e.message;
  }
}

function showRoomList() {
  enterSeq++;
  if (room) {
    room = null;
    hub.invoke("GetDashboard", null).catch(() => {});
  }
  currentSave = null;
  show("rooms");
  refreshAddress();
}

// Wejście do pokoju z adresu #lekcja/<kod>. Do pokoju z trwającą lekcją (nie ostatniego z tej przeglądarki) – z pytaniem.
async function enterRoom(code) {
  if (code === room) return;
  const seq = ++enterSeq;
  await roomsLoaded;
  if (seq !== enterSeq) return;
  const target = rooms.find(r => r.code === code.toLowerCase());
  if (!target) {
    ui.toast(`Nie ma pokoju o kodzie „${code}”.`, "error");
    location.hash = "#lekcja";
    return;
  }
  if (target.lessonActive && lastRoom() !== target.code) {
    const lesson = target.lesson ? ` („${target.lesson.className} · ${target.lesson.topic}”)` : "";
    const ok = await ui.confirm(`W pokoju „${target.name}” trwa lekcja${lesson}.\nNa pewno wejść?`, { yes: "Wejdź" });
    if (seq !== enterSeq) return;
    if (!ok) {
      location.hash = "#lekcja";
      return;
    }
  }
  room = target.code;
  rememberRoom(room);
  lastVersion = -1;
  idle = null;
  saveStatus = null;
  renderRoomBar(target);
  refreshAddress();
  try {
    render(await hub.invoke("GetDashboard", room));
    onSaveStatus(await hub.invoke("GetSaveStatus", room));
  } catch (e) {
    ui.toast(e.message, "error");
  }
}

// Wywoływane przez teacher.js przy każdym wejściu na #lekcja[/<kod>].
export function onShow(code) {
  if (code) enterRoom(code);
  else showRoomList();
}

// Adres dla uczniów na pasku aplikacji: w pokoju – link prosto do niego.
export const addressPath = () => room ? `/lekcja?pokoj=${encodeURIComponent(room)}` : "/lekcja";

// Adresy kart sieciowych przyszły z serwera – linki pokoi rysujemy od nowa.
export function onAddresses() {
  drawRooms();
  const current = rooms.find(r => r.code === room);
  if (current) renderRoomBar(current);
}

function taskLabel(t) {
  return t.title ? `${t.number}. ${t.title}` : `Zadanie ${t.number}`;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// "2026-11-25" -> "25.11.2026"
function formatDate(iso) {
  const [y, m, d] = (iso ?? "").split("-");
  return d ? `${d}.${m}.${y}` : "";
}

// „ · 📖 treść (+A, C)” na kafelku statystyk – czy zadanie ma treść i dla których grup są warianty.
function contentLabel(t) {
  const groups = Object.keys(t.groupDescriptions ?? {});
  const approval = t.requiresApproval ? " · ✔ zatwierdzanie" : "";
  if (!t.description && !groups.length) return approval;
  return " · 📖 treść" + (groups.length ? ` (+${groups.join(", ")})` : "") + approval;
}

function groupsLabel(categories) {
  return categories.length ? `grupa ${categories.join(", ")}` : "wszyscy";
}

function renderFiles(d) {
  $("files-count").textContent = d.files.length;
  if ($("task-dialog").open) renderTaskFiles();

  const tasksByNumber = new Map(d.tasks.map(t => [t.number, t]));
  $("files-list").replaceChildren(...d.files.map(f => {
    const remove = el("button", { type: "button", className: "danger", textContent: "Usuń" });
    remove.addEventListener("click", () => removeFile(f));
    const target = f.taskNumber == null ? "materiały ogólne" : taskLabel(tasksByNumber.get(f.taskNumber));
    return el("li", {},
      el("a", { href: `api/files/${encodeURIComponent(f.id)}`, download: f.name, textContent: f.name }),
      el("span", { className: "muted", textContent: ` ${formatSize(f.size)} · ${target} · ${groupsLabel(f.categories)} ` }),
      remove);
  }));
}

async function removeFile(f) {
  if (!await ui.confirm(`Usunąć plik „${f.name}”?`, { yes: "Usuń", danger: true })) return;
  try { await api("DELETE", `${roomApi()}/files/${encodeURIComponent(f.id)}`); } catch (e) { ui.toast(e.message, "error"); }
}

// code – pokój, z którego przyszedł dashboard (brak = odpowiedź na GetDashboard dla otwartego pokoju).
function render(d, code) {
  if (!d || !room || (code && code !== room)) return; // lista pokoi albo wiadomość z poprzedniego pokoju
  if (d.version < lastVersion) return; // spóźniona wiadomość
  lastVersion = d.version;

  if (!d.active) {
    show("idle");
    if (idle !== true) loadSaves();
    idle = true;
    return;
  }
  show("session");
  idle = false;
  lastDashboard = d;

  const lesson = d.lesson;
  currentSave = lesson?.saveName ?? null;
  $("lesson-zip").classList.toggle("hidden", !lesson);
  $("lesson-title").textContent = lesson ? `${lesson.className} · ${lesson.topic}` : "Lekcja";
  $("lesson-live").textContent = lesson ? `Trwa · ${formatDate(lesson.date).slice(0, 5)}` : "Trwa";
  $("lesson-live").title = lesson ? `Lekcja z ${formatDate(lesson.date)}` : "";
  renderSaveStatus();

  renderFiles(d);

  // Kolumna „Grupa” tylko przy podziale na grupy (wczytana lista klasy albo ktoś ma już grupę).
  const groups = d.rosterOnly || d.students.some(s => s.category);
  const counts = ["A", "B", "C"].map(c => `${c}: ${d.students.filter(s => s.category === c).length}`);
  const noGroup = d.students.filter(s => !s.category).length;
  $("roster-state").textContent = groups
    ? `(${counts.join(" · ")}${noGroup ? ` · bez grupy: ${noGroup}` : ""})`
    : "(nie wczytano)";

  renderTaskCards(d);

  $("lesson-thead").replaceChildren(el("tr", {},
    el("th", { textContent: "Uczeń" }),
    ...(groups ? [el("th", { textContent: "Grupa", title: "Uczeń widzi tylko pliki swojej grupy i pliki dla wszystkich" })] : []),
    ...d.tasks.map(t => {
      const th = el("th", { className: `task${t.hidden ? " hidden-task" : ""}`, textContent: `Zad. ${t.number}`,
        title: `${taskLabel(t)}${t.hidden ? " · ukryte przed uczniami" : ""} – kliknij, aby edytować` });
      th.addEventListener("click", () => openTask(t));
      return th;
    }),
    el("th", { className: "progress-col", textContent: "Postęp" }),
    el("th", { className: "row-menu-col" })));

  renderHands(d);
  renderQueue(d);
  if ($("cell-dialog").open) fillCell();
  renderStudents(d, groups);
}

// ---- Kafelki zadań; przed rozpoczęciem lekcji (nikt nic nie zgłosił) można je przeciągać, żeby zmienić kolejność ----

let draggedTask = null; // numer przeciąganego zadania (w trakcie przeciągania nie rysujemy kafelków od nowa)
let movingTask = false; // czekamy na odpowiedź serwera po upuszczeniu

const canReorder = d => !d.started && d.tasks.length > 1;

function renderTaskCards(d) {
  if (draggedTask !== null || movingTask) return; // dorysuje się po upuszczeniu
  const n = d.students.length;
  const reorder = canReorder(d);
  $("stats").classList.toggle("reorderable", reorder);
  $("reorder-hint").classList.toggle("hidden", !reorder);

  // Kafelki zadań: numer, tytuł, „N czeka” albo kłódka (zadanie zablokowane u wszystkich), pasek zatwierdzonych.
  const statsByNumber = new Map(d.stats.map(s => [s.number, s]));
  $("stats").replaceChildren(...d.tasks.map(t => {
    const s = statsByNumber.get(t.number);
    const bar = el("span");
    bar.style.width = `${n ? s.percent : 0}%`;
    const lockedForAll = !t.hidden && n > 0 && d.students.every(st => {
      const p = st.progress?.[t.number - 1];
      return p?.locked && p.status !== "Approved";
    });
    const head = el("div", { className: "tc-head" }, el("span", { className: "tc-num", textContent: t.number }));
    const side = el("div", { className: "tc-side" });
    if (s.pendingCount) side.append(el("span", { className: "tc-badge", textContent: `${s.pendingCount} czeka` }));
    else if (t.hidden) side.append(el("span", { className: "tc-hidden-tag", textContent: "ukryte" }));
    else if (lockedForAll) side.append(icon("i-lock", "tc-lock", "Zablokowane u wszystkich – poprzednie zadanie nie jest zatwierdzone"));
    side.append(hideButton(t));
    head.append(side);
    const hint = reorder ? " · przeciągnij (albo Alt+←/→), aby zmienić kolejność" : "";
    const hiddenLabel = t.hidden ? " · ukryte przed uczniami" : "";
    const card = el("div", { className: `task-card${t.hidden ? " hidden-task" : ""}`,
      title: `${taskLabel(t)}${contentLabel(t)}${hiddenLabel} – kliknij, aby edytować${hint}`, tabIndex: 0 },
      head,
      el("div", { className: "tc-title", textContent: t.title || `Zadanie ${t.number}` }),
      el("div", { className: "tc-bar" }, bar),
      el("div", { className: "tc-count" }, el("b", { textContent: s.doneCount }), ` / ${n} zatwierdzone`));
    card.dataset.number = t.number;
    card.draggable = reorder;
    card.addEventListener("click", () => openTask(t));
    card.addEventListener("keydown", ev => {
      if (ev.target !== card) return; // Enter na przycisku „ukryj” go klika, nie otwiera edytora
      if (ev.key === "Enter") openTask(t);
      else if (reorder && ev.altKey && (ev.key === "ArrowLeft" || ev.key === "ArrowRight")) {
        ev.preventDefault();
        const to = t.number + (ev.key === "ArrowLeft" ? -1 : 1);
        if (to >= 1 && to <= d.tasks.length) moveTask(t.number, to, true);
      }
    });
    return card;
  }));
}

// Oko na kafelku: ukrywa zadanie przed całą klasą albo je odkrywa (w dowolnym momencie lekcji).
function hideButton(t) {
  const label = t.hidden ? `Odkryj zadanie ${t.number} – uczniowie je zobaczą` : `Ukryj zadanie ${t.number} przed uczniami`;
  const btn = el("button", { type: "button", className: `tc-eye${t.hidden ? " active" : ""}`, title: label },
    icon(t.hidden ? "i-eye-off" : "i-eye"));
  btn.setAttribute("aria-label", label);
  btn.setAttribute("aria-pressed", String(!!t.hidden));
  btn.draggable = false;
  btn.addEventListener("click", async ev => {
    ev.stopPropagation();
    btn.disabled = true;
    try {
      await api("POST", `${roomApi()}/tasks/${t.number}/hidden`, { hidden: !t.hidden });
    } catch (e) {
      ui.toast(e.message, "error");
      btn.disabled = false;
    }
  });
  return btn;
}

async function moveTask(from, to, refocus = false) {
  movingTask = true;
  try {
    await api("POST", `${roomApi()}/tasks/${from}/move`, { to });
  } catch (e) {
    ui.toast(e.message, "error");
  } finally {
    movingTask = false;
    // Serwer przysłał już (albo zaraz przyśle) dashboard z nową kolejnością – rysujemy z najnowszego.
    if (lastDashboard?.active) renderTaskCards(lastDashboard);
    if (refocus) $("stats").querySelector(`.task-card[data-number="${to}"]`)?.focus();
  }
}

const stats = $("stats");
stats.addEventListener("dragstart", ev => {
  const card = ev.target.closest?.(".task-card");
  if (!card?.draggable) return;
  draggedTask = Number(card.dataset.number);
  card.classList.add("dragging");
  ev.dataTransfer.effectAllowed = "move";
  ev.dataTransfer.setData("text/plain", String(draggedTask));
});
// Podgląd na żywo: przeciągany kafelek przesuwa się między pozostałe.
stats.addEventListener("dragover", ev => {
  if (draggedTask === null) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = "move";
  const dragged = stats.querySelector(".task-card.dragging");
  const target = ev.target.closest?.(".task-card");
  if (!dragged || !target || target === dragged) return;
  const r = target.getBoundingClientRect();
  const after = ev.clientX > r.left + r.width / 2;
  target[after ? "after" : "before"](dragged);
});
stats.addEventListener("drop", ev => {
  if (draggedTask === null) return;
  ev.preventDefault();
  const dragged = stats.querySelector(".task-card.dragging");
  const from = draggedTask;
  const to = [...stats.children].indexOf(dragged) + 1;
  dragged?.classList.remove("dragging");
  draggedTask = null;
  if (to >= 1 && to !== from) moveTask(from, to);
  else if (lastDashboard?.active) renderTaskCards(lastDashboard);
});
stats.addEventListener("dragend", () => {
  if (draggedTask === null) return; // upuszczone w kafelkach – obsłużył drop
  draggedTask = null; // upuszczone poza nimi – wracamy do kolejności z serwera
  if (lastDashboard?.active) renderTaskCards(lastDashboard);
});

// ---- Tabela uczniów z wyszukiwaniem i filtrem stanu (filtr zostaje przy kolejnych zmianach z serwera) ----

let studentQuery = "";
let studentShow = "all";

const hasStatus = (s, status) => (s.progress ?? []).some(p => p?.status === status);
const STUDENT_FILTERS = {
  all: () => true,
  pending: s => hasStatus(s, "Submitted"),
  needs: s => hasStatus(s, "NeedsWork"),
  help: s => handsByStudent.has(s.id),
  offline: s => !s.connected,
};

// Ikona z zestawu <symbol> w teacher.html.
function icon(id, className = "", title = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", `ic ${className}`.trim());
  if (title) {
    const t = document.createElementNS("http://www.w3.org/2000/svg", "title");
    t.textContent = title;
    svg.append(t);
  } else svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#${id}`);
  svg.append(use);
  return svg;
}

// Inicjały i stały kolor awatara ucznia (z imienia i nazwiska).
const AVATAR_TONES = ["tone-blue", "tone-green", "tone-amber", "tone-red", "tone-teal", "tone-violet"];
function avatar(s) {
  const first = (s.firstName || s.name || "?").trim();
  const last = (s.lastName || "").trim();
  const initials = (first[0] ?? "") + (last[0] ?? first[1] ?? "");
  let hash = 0;
  for (const ch of s.name ?? "") hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return el("span", { className: `avatar-sm ${AVATAR_TONES[hash % AVATAR_TONES.length]}`, textContent: initials.toLocaleUpperCase("pl-PL"), ariaHidden: "true" });
}

// Porównanie bez wielkości liter i polskich znaków („zolc” znajdzie „Żółć”).
const fold = text => text.toLocaleLowerCase("pl-PL").normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");

function renderStudents(d, groups) {
  for (const btn of $("student-show").querySelectorAll("button")) {
    const key = btn.dataset.show;
    btn.querySelector(".pill-count").textContent = d.students.filter(STUDENT_FILTERS[key]).length;
    btn.setAttribute("aria-pressed", String(key === studentShow));
  }
  const query = fold(studentQuery.trim());
  const visible = d.students.filter(s => STUDENT_FILTERS[studentShow](s) && (!query || fold(s.name).includes(query)));
  const filtered = visible.length !== d.students.length;
  $("student-filter-count").textContent = filtered ? `Widać ${visible.length} z ${d.students.length}` : "";

  const columns = 3 + (groups ? 1 : 0) + d.tasks.length;
  if (!visible.length) {
    $("lesson-tbody").replaceChildren(d.students.length === 0
      ? emptyRow(columns, { icon: "👋", title: "Nikt jeszcze nie dołączył", text: "Uczniowie wchodzą pod adres:", code: roomLink(room) })
      : emptyRow(columns, { icon: "🔍", title: "Nikt nie pasuje do filtra", action: clearFilterButton() }));
    return;
  }

  $("lesson-tbody").replaceChildren(...visible.map(s => {
    const progress = s.progress ?? [];
    const done = progress.filter(p => p?.status === "Approved").length;
    const percent = d.tasks.length ? Math.round(done * 100 / d.tasks.length) : 0;
    // „W toku” – pierwsze odblokowane, jeszcze niezgłoszone zadanie ucznia z otwartą przeglądarką.
    const current = s.connected ? progress.findIndex((p, i) => p?.status === "New" && !p.locked && !d.tasks[i]?.hidden) + 1 : 0;

    const hand = handsByStudent.get(s.id);
    const sub = hand ? el("span", { className: "student-sub help", textContent: "Prosi o pomoc", title: `Prosi o pomoc – ${handTask(hand)}` })
      : !s.connected ? el("span", { className: "student-sub offline", textContent: "Niepołączony" })
      : null;
    const who = el("div", { className: "student-cell" }, avatar(s),
      el("div", { className: "student-text" }, el("span", { className: "student-name", textContent: s.name }), ...(sub ? [sub] : [])));

    const bar = el("span");
    bar.style.width = `${percent}%`;
    const progressCell = el("td", { className: "progress-cell", title: `Zatwierdzone zadania: ${done} z ${d.tasks.length}` },
      el("div", { className: "row-progress" }, el("span", { className: "row-bar" }, bar), el("span", { className: "row-pct", textContent: `${percent}%` })));

    const menu = el("button", { type: "button", className: "row-menu", title: "Odłącz albo usuń ucznia", ariaLabel: `Więcej: ${s.name}`, ariaHasPopup: "menu" },
      icon("i-more"));
    menu.addEventListener("click", () => openMenu(menu, [
      ...(s.connected ? [{ label: "Odłącz od komputera", title: "Uczeń wybierze siebie z listy na ekranie logowania – postęp zostaje",
        onClick: () => disconnectStudent(s) }] : []),
      ...(hand ? [{ label: "Opuść rękę", onClick: () => lowerHand(hand) }] : []),
      { label: "Usuń z lekcji", danger: true, onClick: () => removeStudent(s) },
    ]));

    return el("tr", { className: s.connected ? "" : "offline" },
      el("td", { className: "student-col" }, who),
      ...(groups ? [categoryCell(s)] : []),
      ...d.tasks.map(t => cellFor(s, t, t.number === current)),
      progressCell,
      el("td", { className: "row-menu-col" }, menu));
  }));
}

// ---- Menu rozwijane (nagłówek lekcji, wiersz ucznia): items = [{ label, onClick, danger, checked, title }] ----

let openedMenu = null;

function closeMenu() {
  if (!openedMenu) return;
  openedMenu.menu.remove();
  openedMenu.anchor.setAttribute("aria-expanded", "false");
  openedMenu = null;
}

function openMenu(anchor, items) {
  const again = openedMenu?.anchor === anchor;
  closeMenu();
  if (again) return;
  const menu = el("div", { className: "menu", role: "menu" });
  for (const item of items) {
    if (item === "-") { menu.append(el("div", { className: "menu-sep", role: "separator" })); continue; }
    const btn = el("button", { type: "button", role: item.checked === undefined ? "menuitem" : "menuitemcheckbox",
      className: "menu-item" + (item.danger ? " danger" : ""), title: item.title ?? "" },
      el("span", { className: "menu-check", textContent: item.checked ? "✓" : "" }),
      el("span", { textContent: item.label }));
    if (item.checked !== undefined) btn.setAttribute("aria-checked", String(!!item.checked));
    btn.addEventListener("click", () => { closeMenu(); item.onClick(); });
    menu.append(btn);
  }
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const width = menu.offsetWidth;
  menu.style.top = `${r.bottom + scrollY + 6}px`;
  menu.style.left = `${Math.max(8, Math.min(r.right - width, innerWidth - width - 8)) + scrollX}px`;
  anchor.setAttribute("aria-expanded", "true");
  openedMenu = { menu, anchor };
  menu.querySelector("button")?.focus();
}

document.addEventListener("pointerdown", ev => {
  if (openedMenu && !openedMenu.menu.contains(ev.target) && !openedMenu.anchor.contains(ev.target)) closeMenu();
});
document.addEventListener("keydown", ev => {
  if (!openedMenu) return;
  if (ev.key === "Escape") { const a = openedMenu.anchor; closeMenu(); a.focus(); return; }
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    const buttons = [...openedMenu.menu.querySelectorAll("button")];
    const i = buttons.indexOf(document.activeElement);
    buttons[(i + (ev.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    ev.preventDefault();
  }
});
addEventListener("resize", closeMenu);
addEventListener("hashchange", closeMenu);

function clearFilterButton() {
  const btn = el("button", { type: "button", className: "secondary", textContent: "Pokaż wszystkich" });
  btn.addEventListener("click", () => {
    studentQuery = "";
    studentShow = "all";
    $("student-search").value = "";
    rerenderStudents();
  });
  return btn;
}

function rerenderStudents() {
  const d = lastDashboard;
  if (!d?.active) return;
  renderStudents(d, d.rosterOnly || d.students.some(s => s.category));
}

$("student-search").addEventListener("input", () => { studentQuery = $("student-search").value; rerenderStudents(); });
$("student-search").addEventListener("keydown", ev => {
  if (ev.key === "Escape" && studentQuery) { ev.preventDefault(); $("student-search").value = ""; studentQuery = ""; rerenderStudents(); }
});
$("student-show").addEventListener("click", ev => {
  const btn = ev.target.closest("button[data-show]");
  if (!btn) return;
  studentShow = btn.dataset.show;
  rerenderStudents();
});
// „/” – szukaj ucznia (gdy lekcja jest na ekranie, nic nie jest edytowane i nie ma otwartego okna).
document.addEventListener("keydown", ev => {
  if (ev.key !== "/" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (ev.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
  if ($("session").closest(".hidden") || $("session").classList.contains("hidden")) return;
  ev.preventDefault();
  $("student-search").focus();
});

function categoryCell(s) {
  const select = el("select", { title: `Grupa: ${s.name}` },
    el("option", { value: "", textContent: "—" }),
    ...["A", "B", "C"].map(c => el("option", { value: c, textContent: c })));
  select.value = s.category ?? "";
  select.addEventListener("change", async () => {
    try {
      await api("PUT", `${roomApi()}/students/${encodeURIComponent(s.id)}/category`, { category: select.value || null });
    } catch (e) {
      ui.toast(e.message, "error");
      select.value = s.category ?? "";
    }
  });
  return el("td", { className: "category" }, select);
}

// ---- Panel zadania: tytuł i treść dla ucznia ----

const taskEditor = createEditor({
  editor: $("task-editor"),
  toolbar: $("editor-toolbar"),
  imageInput: $("editor-image"),
  linkBox: $("link-box"),
  linkInput: $("link-input"),
  linkOk: $("link-ok"),
  linkCancel: $("link-cancel"),
  onError: message => { $("task-error").textContent = message; },
  uploadUrl: () => `${roomApi()}/images`,
});
let editedTask = null;
// Treść wspólna ("") i warianty dla grup A/B/C – jeden edytor, zakładki przełączają, który fragment edytujemy.
let drafts = {};
let currentTab = "";

const TAB_HINTS = {
  "": "Widzą wszyscy uczniowie. Uczeń z grupą widzi pod spodem także wariant swojej grupy.",
  A: "Dodatkowa treść tylko dla grupy A – uczeń widzi ją pod treścią wspólną (nazwy grupy nie widzi).",
  B: "Dodatkowa treść tylko dla grupy B – uczeń widzi ją pod treścią wspólną (nazwy grupy nie widzi).",
  C: "Dodatkowa treść tylko dla grupy C – uczeń widzi ją pod treścią wspólną (nazwy grupy nie widzi).",
};

// Czy fragment treści coś zawiera (pusty edytor zostawia <p><br></p>).
function hasContent(html) {
  const probe = document.createElement("div");
  probe.innerHTML = RichText.sanitize(html ?? "");
  return probe.textContent.trim() !== "" || probe.querySelector("img, table, hr") !== null;
}

function renderTabs() {
  for (const tab of $("task-tabs").querySelectorAll("button")) {
    const group = tab.dataset.group;
    tab.classList.toggle("active", group === currentTab);
    tab.setAttribute("aria-selected", String(group === currentTab));
    tab.classList.toggle("filled", hasContent(drafts[group]));
  }
  $("task-tab-hint").textContent = TAB_HINTS[currentTab];
}

function switchTab(group) {
  if (group === currentTab) return;
  if (taskEditor.busy) {
    $("task-error").textContent = "Poczekaj, aż obrazki się wyślą.";
    return;
  }
  drafts[currentTab] = taskEditor.html;
  currentTab = group;
  taskEditor.html = drafts[group] ?? "";
  renderTabs();
}

$("task-tabs").addEventListener("click", ev => {
  const tab = ev.target.closest("button[data-group]");
  if (tab) switchTab(tab.dataset.group);
});
$("task-editor").addEventListener("input", () => {
  drafts[currentTab] = $("task-editor").innerHTML;
  renderTabs();
});

// Pliki zadania: nowe czekają w przeglądarce, usunięte są tylko zaznaczone – serwer dostaje zmiany po „Zapisz”.
let newFiles = []; // { file, categories: Set }
let removedFiles = new Set(); // id plików już udostępnionych, które usuwamy

function groupBoxes(categories, onChange) {
  return el("span", { className: "groups", title: "Bez zaznaczenia plik widzą wszyscy uczniowie" }, "dla grup:",
    ...["A", "B", "C"].map(g => {
      const box = el("input", { type: "checkbox", checked: categories.has(g) });
      box.addEventListener("change", () => { box.checked ? categories.add(g) : categories.delete(g); onChange?.(); });
      return el("label", {}, box, ` ${g}`);
    }));
}

function renderTaskFiles() {
  const existing = (lastDashboard?.files ?? []).filter(f => f.taskNumber === editedTask);
  const rows = existing.map(f => {
    const removed = removedFiles.has(f.id);
    const toggle = el("button", { type: "button", className: removed ? "secondary" : "danger", textContent: removed ? "Przywróć" : "Usuń" });
    toggle.addEventListener("click", () => {
      removed ? removedFiles.delete(f.id) : removedFiles.add(f.id);
      renderTaskFiles();
    });
    return el("li", { className: removed ? "removed" : "" },
      el("a", { href: `api/files/${encodeURIComponent(f.id)}`, download: f.name, textContent: f.name }),
      el("span", { className: "muted", textContent: ` ${formatSize(f.size)} · ${removed ? "zostanie usunięty" : groupsLabel(f.categories)} ` }),
      toggle);
  });
  rows.push(...newFiles.map(item => {
    const remove = el("button", { type: "button", className: "secondary", textContent: "Usuń" });
    remove.addEventListener("click", () => {
      newFiles = newFiles.filter(x => x !== item);
      renderTaskFiles();
    });
    return el("li", { className: "pending" },
      el("span", { textContent: item.file.name }),
      el("span", { className: "muted", textContent: ` ${formatSize(item.file.size)} · nowy ` }),
      groupBoxes(item.categories), remove);
  }));
  if (!rows.length) rows.push(el("li", { className: "muted", textContent: "Brak plików." }));
  $("task-files").replaceChildren(...rows);
}

$("task-file-add").addEventListener("click", () => $("task-file-input").click());
$("task-file-input").addEventListener("change", () => {
  // Nowy plik dostaje grupę z otwartej zakładki treści (np. „Grupa A”) – zwykle o to chodzi.
  for (const file of $("task-file-input").files)
    newFiles.push({ file, categories: new Set(currentTab ? [currentTab] : []) });
  $("task-file-input").value = "";
  renderTaskFiles();
});

async function uploadFiles(files, task, categories) {
  const form = new FormData();
  for (const file of files) form.append("files", file);
  form.append("task", task == null ? "" : String(task));
  for (const c of categories) form.append("categories", c);
  const res = await fetch(`${roomApi()}/files`, { method: "POST", body: form });
  if (res.status === 401) { await unauthorized(); throw new Error("Zaloguj się ponownie."); }
  if (res.status === 413) throw new Error("Plik jest za duży (limit 200 MB).");
  if (!res.ok) throw new Error(await errorText(res));
}

// Zmiany plików zadania; co się udało, znika z kolejki (ponowne „Zapisz” wyśle tylko resztę).
async function saveTaskFiles(number, save) {
  for (const id of [...removedFiles]) {
    try { await api("DELETE", `${roomApi()}/files/${encodeURIComponent(id)}`); }
    catch (e) { if (!/not found/i.test(e.message)) throw e; } // już usunięty (np. w oknie „Pliki dla uczniów”)
    removedFiles.delete(id);
  }
  const batches = new Map();
  for (const item of newFiles) {
    const key = [...item.categories].sort().join("");
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(item);
  }
  let i = 0;
  for (const [key, items] of batches) {
    save.textContent = `Wysyłanie plików… (${++i}/${batches.size})`;
    await uploadFiles(items.map(x => x.file), number, [...key]);
    newFiles = newFiles.filter(x => !items.includes(x));
  }
}

function openTask(t) {
  editedTask = t.number;
  newFiles = [];
  removedFiles = new Set();
  renderTaskFiles();
  drafts = { "": t.description ?? "", ...(t.groupDescriptions ?? {}) };
  currentTab = "";
  $("task-dialog-title").textContent = `Zadanie ${t.number}`;
  $("task-title").value = t.title ?? "";
  $("task-approval").checked = !!t.requiresApproval;
  $("task-hidden").checked = !!t.hidden;
  taskEditor.html = drafts[""];
  renderTabs();
  $("task-error").textContent = "";
  $("task-dialog").showModal();
  $("task-title").focus();
}

$("task-cancel").addEventListener("click", () => $("task-dialog").close());

$("task-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  if (taskEditor.busy) {
    $("task-error").textContent = "Poczekaj, aż obrazki się wyślą.";
    return;
  }
  drafts[currentTab] = taskEditor.html;
  const groupDescriptions = Object.fromEntries(["A", "B", "C"].map(g => [g, RichText.sanitize(drafts[g] ?? "")]));
  $("task-error").textContent = "";
  const save = $("task-save");
  save.disabled = true;
  try {
    await api("PUT", `${roomApi()}/tasks/${editedTask}`, {
      title: $("task-title").value,
      description: RichText.sanitize(drafts[""] ?? ""),
      groupDescriptions,
      requiresApproval: $("task-approval").checked,
      hidden: $("task-hidden").checked,
    });
    await saveTaskFiles(editedTask, save);
    $("task-dialog").close();
  } catch (e) {
    $("task-error").textContent = e.message;
    renderTaskFiles();
  } finally {
    save.disabled = false;
    save.textContent = "Zapisz";
  }
});

// ---- Statusy zadań: kolejka zgłoszeń, komórki tabeli i okno ucznia × zadanie ----

let lastDashboard = null;
let openedCell = null; // { studentId, number } w oknie komórki

const STATUS_LABELS = {
  New: "Nowe",
  Submitted: "⏳ Czeka na zatwierdzenie",
  NeedsWork: "↺ Do poprawy",
  Approved: "✓ Zatwierdzone",
};

const resultImageUrl = id => `api/result-images/${encodeURIComponent(id)}`;

function formatTime(iso) {
  return iso ? new Date(iso).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) : "";
}

function resultImages(ids) {
  return ids.map(id => el("a", { href: resultImageUrl(id), target: "_blank", rel: "noopener", className: "result-thumb" },
    el("img", { src: resultImageUrl(id), alt: "Obrazek z odpowiedzi ucznia" })));
}

// Komórka ucznia × zadanie: przycisk w kolorze stanu (legenda pod tabelą).
function cellFor(s, t, current) {
  const p = s.progress?.[t.number - 1];
  const [kind, text, label] = p?.status === "Approved" ? ["yes", "✓", STATUS_LABELS.Approved]
    : p?.status === "Submitted" ? ["pending", "Sprawdź", STATUS_LABELS.Submitted]
    : p?.status === "NeedsWork" ? ["needs", "Popraw", STATUS_LABELS.NeedsWork]
    : p?.locked ? ["locked", "Zablok.", "zablokowane"]
    : current ? ["doing", "W toku", "w toku"]
    : ["todo", "—", "jeszcze nie zaczęte"];
  const btn = el("button", { type: "button", className: `cell-pill ${kind}`, textContent: text, title: `${s.name} · ${taskLabel(t)}: ${label}` });
  btn.addEventListener("click", () => openCell(s.id, t.number));
  return el("td", { className: `cell${t.hidden ? " hidden-task" : ""}` }, btn);
}

// ---- Rączka: prośby o pomoc – najdłużej czekający na górze; liczniki odlicza klient od chwili odebrania dashboardu ----

let handsByStudent = new Map();
let handsReceivedAt = 0;

const handTask = h => h.taskNumber ? `zadanie ${h.taskNumber}` : "wszystkie zrobione";

function formatWait(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function tickHands() {
  const elapsed = (performance.now() - handsReceivedAt) / 1000;
  for (const span of $("hands-list").querySelectorAll("[data-wait]"))
    span.textContent = formatWait(Number(span.dataset.wait) + elapsed);
}
setInterval(tickHands, 1000);

// 1 prośba, 2–4 prośby, 5+ próśb (12–14 jak 5+).
function plural(n, one, few, many) {
  if (n === 1) return one;
  const d = n % 10, dd = n % 100;
  return d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14) ? few : many;
}

// Paski nad kafelkami (prośby o pomoc, zgłoszenia do sprawdzenia): „Pokaż” rozwija listę, stan zostaje przy odświeżeniu.
const expanded = { hands: false, queue: false };
for (const key of ["hands", "queue"]) {
  $(`${key}-toggle`).addEventListener("click", () => {
    expanded[key] = !expanded[key];
    renderExpanded(key);
  });
}
function renderExpanded(key) {
  $(`${key}-list`).classList.toggle("hidden", !expanded[key]);
  $(`${key}-toggle`).textContent = expanded[key] ? "Ukryj" : "Pokaż";
  $(`${key}-toggle`).setAttribute("aria-expanded", String(expanded[key]));
}

function renderHands(d) {
  const hands = d.hands ?? [];
  handsByStudent = new Map(hands.map(h => [h.studentId, h]));
  handsReceivedAt = performance.now();
  $("hands").classList.toggle("hidden", hands.length === 0);
  $("hands-head").textContent = `${hands.length} ${plural(hands.length, "prośba", "prośby", "próśb")} o pomoc:`;
  $("hands-names").textContent = hands.map(h => `${h.name} (${h.taskNumber ? `zad. ${h.taskNumber}` : "wszystko zrobione"})`).join(", ");
  renderExpanded("hands");
  $("hands-list").replaceChildren(...hands.map(h => {
    const lower = el("button", { type: "button", className: "secondary", textContent: "Opuść rękę",
      title: "Podszedłeś albo prośba jest nieaktualna – uczeń zobaczy opuszczoną rękę" });
    lower.addEventListener("click", () => lowerHand(h, lower));
    const time = el("span", { className: "muted hand-time", textContent: formatWait(h.waitingSeconds) });
    time.dataset.wait = h.waitingSeconds;
    const main = el("div", { className: "queue-main" },
      el("div", {}, el("b", { textContent: h.name }), el("span", { className: "muted", textContent: ` · ${handTask(h)} · czeka ` }), time));
    return el("li", { className: "queue-item" }, main, el("div", { className: "queue-actions" }, lower));
  }));
}

async function lowerHand(h, btn) {
  if (btn) btn.disabled = true;
  try { await api("DELETE", `${roomApi()}/students/${encodeURIComponent(h.studentId)}/hand`); }
  catch (e) { ui.toast(e.message, "error"); if (btn) btn.disabled = false; }
}

async function setHelpVisible(visible) {
  try {
    await api("PUT", `${roomApi()}/help-visible`, { visible });
    ui.toast(visible ? "Klasa widzi prośby o pomoc" : "Prośby o pomoc widzi tylko nauczyciel", "success");
  } catch (e) {
    ui.toast(e.message, "error");
  }
}

// ---- Nagłówek lekcji: kod pokoju, menu „⋯”, okna plików i listy klasy ----

$("lesson-menu").addEventListener("click", () => {
  const d = lastDashboard;
  openMenu($("lesson-menu"), [
    { label: "Dodaj zadanie", onClick: addTask },
    { label: `Pliki dla uczniów (${d?.files.length ?? 0})`, onClick: () => $("files-dialog").showModal() },
    { label: "Lista klasy i grupy", onClick: () => $("roster-dialog").showModal() },
    { label: "Klasa widzi prośby o pomoc", checked: !!d?.helpVisible,
      title: "Uczniowie widzą, kto prosi o pomoc, i mogą kliknąć „Idę pomóc”", onClick: () => setHelpVisible(!d?.helpVisible) },
    "-",
    { label: "Zakończ lekcję", danger: true, onClick: endLesson },
  ]);
});

for (const btn of document.querySelectorAll("dialog [data-close]"))
  btn.addEventListener("click", () => btn.closest("dialog").close());

$("code-show").addEventListener("click", () => {
  $("code-big").textContent = room;
  $("code-links").replaceChildren(el("li", {}, el("code", { textContent: roomLink(room) })));
  $("code-dialog").showModal();
});

$("code-copy").addEventListener("click", () => copyLink(roomLink(room)));

async function addTask() {
  const title = await ui.prompt("Nowe zadanie\nTytuł (można zostawić pusty i uzupełnić później).", "", { yes: "Dodaj" });
  if (title === null) return;
  try { await api("POST", `${roomApi()}/tasks`, { title }); } catch (e) { ui.toast(e.message, "error"); }
}

async function endLesson() {
  if (!await ui.confirm("Zakończyć lekcję?\nStan i udostępnione pliki są zapisane na serwerze – wczytasz je z listy „Zapisane lekcje”.", { yes: "Zakończ" })) return;
  try { await api("POST", `${roomApi()}/session/end`); } catch (e) { ui.toast(e.message, "error"); }
}

// Zgłoszenia czekające na nauczyciela – najstarsze na górze (uczniowie czekają na odblokowanie).
function renderQueue(d) {
  const tasksByNumber = new Map(d.tasks.map(t => [t.number, t]));
  const items = d.students.flatMap(s => (s.progress ?? [])
    .filter(p => p.status === "Submitted")
    .map(p => ({ s, p, t: tasksByNumber.get(p.number) })))
    .sort((a, b) => (a.p.submittedAt ?? "").localeCompare(b.p.submittedAt ?? ""));
  $("queue").classList.toggle("hidden", items.length === 0);
  $("queue-head").textContent = `${items.length} ${plural(items.length, "zgłoszenie czeka", "zgłoszenia czekają", "zgłoszeń czeka")} na sprawdzenie:`;
  const names = items.map(({ s, p }) => `${s.name} (zad. ${p.number})`);
  $("queue-names").textContent = names.length > 4 ? `${names.slice(0, 4).join(", ")} i ${names.length - 4} więcej` : names.join(", ");
  renderExpanded("queue");
  $("queue-list").replaceChildren(...items.map(({ s, p, t }) => {
    const approve = el("button", { type: "button", className: "success", textContent: "✓ Zatwierdź" });
    approve.addEventListener("click", () => approveTask(s.id, p.number));
    const reject = el("button", { type: "button", className: "danger", textContent: "↺ Do poprawy" });
    reject.addEventListener("click", () => openReject(s, t));
    const main = el("div", { className: "queue-main" },
      el("div", {}, el("b", { textContent: s.name }), el("span", { className: "muted", textContent: ` · ${taskLabel(t)} · ${formatTime(p.submittedAt)}` })));
    if (p.text) main.append(el("p", { className: "result-text", textContent: p.text }));
    if (p.images.length) main.append(el("div", { className: "result-images" }, ...resultImages(p.images)));
    if (!p.text && !p.images.length) main.append(el("span", { className: "muted", textContent: "bez odpowiedzi" }));
    if (p.comment) main.append(el("span", { className: "muted", textContent: `Wcześniej: „${p.comment}”` }));
    return el("li", { className: "queue-item" }, main, el("div", { className: "queue-actions" }, reject, approve));
  }));
}

function openCell(studentId, number) {
  openedCell = { studentId, number };
  $("cell-error").textContent = "";
  fillCell();
  if (!$("cell-dialog").open) $("cell-dialog").showModal();
}

function fillCell() {
  const s = lastDashboard?.students.find(x => x.id === openedCell?.studentId);
  const t = lastDashboard?.tasks.find(x => x.number === openedCell?.number);
  const p = s?.progress?.[openedCell.number - 1];
  if (!s || !t || !p) { $("cell-dialog").close(); return; }
  $("cell-title").textContent = `${s.name} · ${taskLabel(t)}`;
  const locked = p.locked && p.status !== "Approved";
  $("cell-status").textContent = locked ? "🔒 Zablokowane – poprzednie zadanie nie jest zatwierdzone" : STATUS_LABELS[p.status];
  $("cell-status").className = "task-status " + ({ Approved: "done", Submitted: "pending", NeedsWork: "needs" }[p.status] ?? "");
  $("cell-comment").classList.toggle("hidden", !p.comment);
  $("cell-comment-text").textContent = p.comment ?? "";
  $("cell-result-title").textContent = p.submittedAt ? `Ostatnie zgłoszenie (${formatTime(p.submittedAt)})` : "Ostatnie zgłoszenie";
  $("cell-text").textContent = p.text ?? "";
  $("cell-text").classList.toggle("hidden", !p.text);
  $("cell-images").replaceChildren(...resultImages(p.images));
  $("cell-empty").textContent = !p.submittedAt ? "Uczeń jeszcze nie zgłosił tego zadania." : !p.text && !p.images.length ? "Zgłoszone bez odpowiedzi." : "";
  $("cell-empty").classList.toggle("hidden", !$("cell-empty").textContent);
  $("cell-approve").classList.toggle("hidden", p.status === "Approved");
  $("cell-approve").textContent = p.status === "Submitted" ? "✓ Zatwierdź" : "✓ Zatwierdź bez zgłoszenia";
  $("cell-reject").classList.toggle("hidden", !(p.status === "Submitted" || p.status === "Approved"));
  $("cell-unlock").classList.toggle("hidden", !locked);
}

async function approveTask(studentId, number) {
  try {
    await api("POST", `${roomApi()}/students/${encodeURIComponent(studentId)}/tasks/${number}/approve`);
  } catch (e) {
    if ($("cell-dialog").open) $("cell-error").textContent = e.message; else ui.toast(e.message, "error");
  }
}

$("cell-approve").addEventListener("click", () => approveTask(openedCell.studentId, openedCell.number));
$("cell-unlock").addEventListener("click", async () => {
  try {
    await api("POST", `${roomApi()}/students/${encodeURIComponent(openedCell.studentId)}/tasks/${openedCell.number}/unlock`);
  } catch (e) {
    $("cell-error").textContent = e.message;
  }
});
$("cell-reject").addEventListener("click", () => {
  const s = lastDashboard.students.find(x => x.id === openedCell.studentId);
  const t = lastDashboard.tasks.find(x => x.number === openedCell.number);
  if (s && t) openReject(s, t);
});
$("cell-dialog").addEventListener("close", () => { openedCell = null; });

let rejected = null; // { studentId, number } w oknie „do poprawy”

function openReject(s, t) {
  rejected = { studentId: s.id, number: t.number };
  $("reject-who").textContent = `${s.name} · ${taskLabel(t)}`;
  $("reject-comment").value = "";
  $("reject-error").textContent = "";
  $("reject-dialog").showModal();
  $("reject-comment").focus();
}

$("reject-form").addEventListener("submit", async ev => {
  if (ev.submitter?.value !== "ok") return; // Anuluj – dialog zamyka się sam
  ev.preventDefault();
  $("reject-error").textContent = "";
  try {
    await api("POST", `${roomApi()}/students/${encodeURIComponent(rejected.studentId)}/tasks/${rejected.number}/reject`,
      { comment: $("reject-comment").value });
    $("reject-dialog").close();
  } catch (e) {
    $("reject-error").textContent = e.message;
  }
});

async function removeStudent(s) {
  if (!await ui.confirm(`Usunąć ucznia „${s.name}” z sesji?\nJego postęp zostanie utracony.`, { yes: "Usuń", danger: true })) return;
  try { await api("DELETE", `${roomApi()}/students/${encodeURIComponent(s.id)}`); } catch (e) { ui.toast(e.message, "error"); }
}

async function disconnectStudent(s) {
  if (!await ui.confirm(`Odłączyć ucznia „${s.name}” od komputera?\nPostęp zostaje, a uczeń wybierze siebie z listy przy ponownym wejściu.`, { yes: "Odłącz" })) return;
  try { await api("POST", `${roomApi()}/students/${encodeURIComponent(s.id)}/disconnect`); } catch (e) { ui.toast(e.message, "error"); }
}

// Stan autozapisu w nagłówku lekcji: „Zapisano 12:25:26 jako „…”” albo czerwony błąd zapisu.
let saveStatus = null;

function renderSaveStatus() {
  const span = $("lesson-save");
  const status = saveStatus?.name === currentSave ? saveStatus : null;
  span.classList.toggle("save-error", !!status?.error);
  // Dyskretnie: sama ikona, szczegóły w dymku; tylko błąd zapisu jest widoczny jako tekst.
  let tip;
  if (!currentSave) { span.textContent = "💾"; tip = "Bez autozapisu"; }
  else if (!status) { span.textContent = "💾"; tip = `Autozapis jako „${currentSave}”`; }
  else if (status.error) { span.textContent = `⚠ Nie udało się zapisać lekcji: ${status.error}`; tip = status.error; }
  else {
    span.textContent = "✓";
    tip = `Zapisano ${new Date(status.at).toLocaleTimeString("pl-PL")} jako „${currentSave}”`;
  }
  span.title = tip;
}

function onSaveStatus(status, code) {
  if (code && code !== room) return;
  saveStatus = status;
  renderSaveStatus();
}

const hub = dashboardHub("hubs/teacher", render, {
  args: () => [room],
  handlers: { saveStatus: onSaveStatus, rooms: renderRooms },
  onConnected: async connection => {
    renderRooms(await connection.invoke("GetRooms"));
    if (room) onSaveStatus(await connection.invoke("GetSaveStatus", room));
  },
});

export async function start() {
  lastVersion = -1;
  idle = null;
  await hub.start();
}

// Wylogowanie: po ponownym zalogowaniu pokój z adresu otwieramy od nowa (z pytaniem, jeśli trzeba).
export async function stop() {
  enterSeq++;
  room = null;
  rooms = [];
  resetRoomsLoaded();
  await hub.stop();
}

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

const saveUrl = (name, action = "") => `${roomApi()}/saves/${encodeURIComponent(name)}${action}`;

// Okno „Ta lekcja już jest zapisana”: "overwrite", "load" albo "cancel".
function askExists(name) {
  const dialog = $("exists-dialog");
  $("exists-name").textContent = `„${name}”`;
  dialog.returnValue = "cancel";
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue || "cancel"), { once: true }));
}

// Rozpoczyna lekcję (nową, z CSV albo z szablonu). send(overwrite) wysyła żądanie.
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

$("start-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("start-error").textContent = "";
  try {
    const started = await startLesson(overwrite => post(`${roomApi()}/session/start`, {
      taskCount: Number($("task-count").value),
      className: $("start-class").value,
      topic: $("start-topic").value,
      overwrite,
      helpVisible: $("start-help-visible").checked,
    }));
    if (started) $("start-topic").value = "";
  } catch (e) {
    $("start-error").textContent = e.message;
  }
});

// ---- Zapisane lekcje ----

async function loadSaves() {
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

// Wczytanie lekcji z ZIP-a: plik idzie w treści żądania; ta sama nazwa zapisu = pytanie o nadpisanie.
$("zip-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("zip-error").textContent = "";
  const input = $("zip-input");
  const button = ev.submitter;
  button.disabled = true;
  button.textContent = "Wczytywanie…";
  try {
    const started = await startLesson(overwrite => fetch(`${roomApi()}/saves/import?overwrite=${overwrite}`, {
      method: "POST",
      headers: { "Content-Type": "application/zip" },
      body: input.files[0],
    }).then(async res => {
      if (res.status === 401) { await unauthorized(); throw new Error("Wymagane logowanie"); }
      if (res.status === 413) throw new Error("Plik jest za duży (limit 1 GB).");
      return res;
    }));
    if (started) input.value = "";
  } catch (e) {
    $("zip-error").textContent = e.message;
  } finally {
    button.disabled = false;
    button.textContent = "Wczytaj z ZIP-a";
  }
});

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

$("template-form").addEventListener("submit", async ev => {
  if (ev.submitter?.value !== "ok") return; // Anuluj – dialog zamyka się sam
  ev.preventDefault();
  $("template-error").textContent = "";
  try {
    const started = await startLesson(overwrite => post(saveUrl(templateSource.name, "/template"), {
      className: $("template-class").value,
      topic: $("template-topic").value,
      overwrite,
    }));
    if (started) $("template-dialog").close();
  } catch (e) {
    $("template-error").textContent = e.message;
  }
});

$("import-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("import-error").textContent = "";
  const input = $("import-input");
  try {
    const started = await startLesson(overwrite => {
      const form = new FormData();
      form.append("file", input.files[0]);
      form.append("className", $("import-class").value);
      form.append("topic", $("import-topic").value);
      form.append("overwrite", String(overwrite));
      return post(`${roomApi()}/session/import`, form);
    });
    if (started) input.value = "";
  } catch (e) {
    $("import-error").textContent = e.message;
  }
});

$("upload-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("upload-error").textContent = "";
  const input = $("upload-input");
  const form = new FormData();
  for (const file of input.files) form.append("files", file);
  form.append("task", "");
  const checked = [...document.querySelectorAll('input[name="upload-category"]:checked')];
  for (const box of checked) form.append("categories", box.value);
  const button = ev.submitter;
  button.disabled = true;
  button.textContent = "Wysyłanie…";
  try {
    const res = await fetch(`${roomApi()}/files`, { method: "POST", body: form });
    if (res.status === 401) { await unauthorized(); return; }
    if (res.status === 413) throw new Error("Plik jest za duży (limit 200 MB).");
    if (!res.ok) throw new Error(await errorText(res));
    input.value = "";
    for (const box of checked) box.checked = false;
  } catch (e) {
    $("upload-error").textContent = e.message;
  } finally {
    button.disabled = false;
    button.textContent = "Udostępnij";
  }
});

$("roster-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("roster-error").textContent = "";
  $("roster-result").textContent = "";
  const input = $("roster-input");
  const form = new FormData();
  form.append("file", input.files[0]);
  try {
    const res = await fetch(`${roomApi()}/roster`, { method: "POST", body: form });
    if (res.status === 401) { await unauthorized(); return; }
    if (!res.ok) throw new Error(await errorText(res));
    const r = await res.json();
    $("roster-result").textContent = `Wczytano: nowych uczniów ${r.added}, dopasowanych do już obecnych ${r.matched}.`;
    input.value = "";
  } catch (e) {
    $("roster-error").textContent = e.message;
  }
});

$("lesson-zip").addEventListener("click", () => { if (currentSave) location.href = saveUrl(currentSave, "/zip"); });

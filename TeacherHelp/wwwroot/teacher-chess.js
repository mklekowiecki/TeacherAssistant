// Panel nauczyciela – Szachy 3D: konfigurator zestawów figur z modeli STL uczniów.
// #szachy – lista zestawów, #szachy/<id> – edycja zestawu (6 figur: plik, autorzy, korekta skali) z podglądem 3D.
// Sama gra jest osobną stroną (/szachy) – na tablicę, bez logowania. Pod zestawami: partie przez sieć na żywo
// (hub /hubs/chess-teacher) – pokaż na tablicy, odłącz gracza, usuń partię, zatrzymaj zegar (jednej albo wszystkim).
// Domyślny zegar nowych partii i blokada wyboru: /api/chess/clock (zapis za hasłem).
import { $, el, api, errorText, unauthorized, setTileInfo, emptyState, dashboardHub } from "./teacher-common.js";
import * as Clock from "./chess-clock.js";

const TYPES = ["pawn", "rook", "knight", "bishop", "queen", "king"];
const NAMES = { pawn: "Pion", rook: "Wieża", knight: "Skoczek", bishop: "Goniec", queen: "Hetman", king: "Król" };
const MAX_BYTES = 20 * 1024 * 1024;
const MIN_SCALE = 0.001, MAX_SCALE = 1000;

let sets = [];
let current = null;  // edytowany zestaw
let preview = null;  // podgląd 3D – three.js ładowany dopiero przy pierwszej edycji
let previewToken = 0;
let boardModule = null; // chess-board.js (style i materiały) – ładowany razem z podglądem
let games = [];      // partie przez sieć (z huba)
let clocks = [];     // widoczne czasy partii: { clock, side, node } – odświeżane, gdy któryś zegar chodzi
let clockTimer = 0;

const missing = set => TYPES.filter(t => !set.pieces[t]?.file).length;
// Figury jednego koloru w zestawie (edycja) – czarne mają własne wpisy, używane przy włączonym separateBlack.
const piecesOf = (set, color) => color === "black" ? set.blackPieces : set.pieces;
const ownBlackCount = set => set.separateBlack ? TYPES.filter(t => set.blackPieces[t]?.file).length : 0;
const complete = set => missing(set) === 0;
const plural = (n, one, few, many) =>
  n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
const missingText = n => `brakuje ${n} ${plural(n, "figury", "figur", "figur")}`;
const dateText = iso => new Date(iso).toLocaleString("pl-PL", { dateStyle: "medium", timeStyle: "short" });

function show(section) {
  for (const id of ["chess-list", "chess-edit"]) $(id).classList.toggle("hidden", id !== section);
}

const hub = dashboardHub("hubs/chess-teacher", list => {
  const now = performance.now();
  games = list.map(g => ({ ...g, clockState: Clock.fromServer(g.clock, now) }));
  updateTile();
  renderGames();
});

export async function start() {
  await Promise.all([loadSets(), loadClock(), hub.start()]);
}

export async function stop() {
  sets = [];
  games = [];
  current = null;
  clocks = [];
  clearInterval(clockTimer);
  clockTimer = 0;
  await hub.stop();
}

export async function onShow(id) {
  if (!id) {
    current = null;
    show("chess-list");
    await loadSets();
    return;
  }
  if (current?.id !== id) {
    const res = await fetch(`api/chess/sets/${encodeURIComponent(id)}`);
    if (!res.ok) {
      ui.toast("Nie ma takiego zestawu.", "error");
      location.hash = "#szachy";
      return;
    }
    current = await res.json();
  }
  show("chess-edit");
  renderEditor();
}

async function loadSets() {
  try {
    sets = await (await api("GET", "api/teacher/chess/sets")).json();
  } catch (e) {
    ui.toast(e.message, "error");
    return;
  }
  updateTile();
  renderList();
}

function updateTile() {
  const ready = sets.filter(complete).length;
  const live = games.filter(g => g.status !== "finished").length;
  const playing = games.filter(g => g.status !== "finished" && (g.white.online || g.black.online)).length;
  setTileInfo("szachy", sets.length
    ? `Zestawów: ${sets.length} · gotowych do gry: ${ready}` + (live ? ` · partii w toku: ${live}` : "")
    : "Brak zestawów – dodaj pierwszy", live > 0,
    // „Teraz” tylko partie, przy których ktoś siedzi – niedokończona może czekać na graczy tygodniami.
    playing ? [{ text: `Partii w toku: ${playing}`, href: "#szachy" }] : []);
}

// ===== Zegar szachowy: domyślne tempo i blokada =====

const CLOCK_FIELDS = ["chess-clock-enabled", "chess-clock-minutes", "chess-clock-increment", "chess-clock-lock"];

async function loadClock() {
  try {
    showClock(await (await api("GET", "api/chess/clock")).json());
  } catch (e) { $("chess-clock-error").textContent = e.message; }
}

function showClock(s) {
  $("chess-clock-enabled").value = s.enabled ? "1" : "0";
  $("chess-clock-minutes").value = s.minutes;
  $("chess-clock-increment").value = s.increment;
  $("chess-clock-lock").checked = s.locked;
  for (const id of ["chess-clock-minutes", "chess-clock-increment"]) $(id).disabled = !s.enabled;
}

async function saveClock() {
  const body = { enabled: $("chess-clock-enabled").value === "1", minutes: $("chess-clock-minutes").valueAsNumber,
    increment: $("chess-clock-increment").valueAsNumber, locked: $("chess-clock-lock").checked };
  if (!Clock.validTempo(body)) {
    $("chess-clock-error").textContent = `Podaj od 1 do ${Clock.MAX_MINUTES} minut i od 0 do ${Clock.MAX_INCREMENT} sekund za ruch.`;
    return;
  }
  $("chess-clock-error").textContent = "";
  try {
    showClock(await (await api("PUT", "api/teacher/chess/clock", body)).json());
    ui.toast(`Nowe partie: ${Clock.tempoText(body.enabled ? body : null)}${body.locked ? ", bez możliwości zmiany" : ""}`);
  } catch (e) { $("chess-clock-error").textContent = e.message; }
}
for (const id of CLOCK_FIELDS) $(id).addEventListener("change", saveClock);

// ===== Zegary trwających partii =====

const clockAction = async path => {
  try { await api("POST", `api/teacher/chess/games/${path}`); } catch (e) { ui.toast(e.message, "error"); }
};
$("chess-clocks-pause").addEventListener("click", () => clockAction("pause"));
$("chess-clocks-resume").addEventListener("click", () => clockAction("resume"));

/** Nauczyciel zdejmuje własną przerwę i zatrzymanie po restarcie; przerwę uczniów kończą oni sami. */
const teacherCanResume = g => g.clock?.paused === "teacher" || g.clock?.paused === "restart";

function renderClocks() {
  const timed = games.filter(g => g.clock && g.status !== "finished");
  const running = timed.filter(g => g.clock.ticking).length;
  $("chess-clocks").classList.toggle("hidden", timed.length === 0);
  $("chess-clocks-info").textContent = `Partie z zegarem: ${timed.length} · zegar chodzi: ${running}`;
  $("chess-clocks-pause").disabled = timed.every(g => g.clock.paused === "teacher");
  $("chess-clocks-resume").disabled = !timed.some(teacherCanResume);
  if (running && !clockTimer) clockTimer = setInterval(tickClocks, 250);
  if (!running && clockTimer) { clearInterval(clockTimer); clockTimer = 0; }
  tickClocks();
}

function tickClocks() {
  for (const { clock, side, node } of clocks) {
    const text = Clock.timeText(Clock.left(clock, side));
    if (node.textContent !== text) node.textContent = text;
  }
}

function timeView(game, side) {
  const node = el("span", { className: "chess-time" + (game.clock.ticking && game.clock.running === side ? " running" : "") });
  clocks.push({ clock: game.clockState, side, node });
  return node;
}

const PAUSED = { teacher: "zegar zatrzymany przez ciebie", players: "przerwa graczy", restart: "zegar stoi po restarcie serwera" };

// ===== Partie przez sieć =====

const STATUS = { waiting: "czeka na gracza", playing: "w toku", finished: "zakończona" };

function seatView(game, side) {
  const seat = side === "w" ? game.white : game.black;
  const label = side === "w" ? "Białe" : "Czarne";
  const box = el("span", { className: "chess-seat" },
    el("span", { className: "chess-dot " + (side === "w" ? "white" : "black"), title: label }),
    el("b", { textContent: seat.name ?? "wolne miejsce", className: seat.name ? "" : "muted" }));
  if (seat.name) box.append(el("span", { className: "chess-online " + (seat.online ? "on" : ""), textContent: seat.online ? "połączony" : "rozłączony" }));
  if (game.clock) box.append(timeView(game, side));
  return box;
}

function renderGames() {
  clocks = [];
  renderGameList();
  renderClocks();
}

function renderGameList() {
  if (!games.length) {
    $("chess-games").replaceChildren(emptyState({ icon: "🌐", title: "Nie ma partii przez sieć",
      text: "Uczniowie zakładają je w grze – wybierają zestaw i „Zagraj przez sieć”." }));
    return;
  }
  $("chess-games").replaceChildren(...games.map(g => {
    const moves = g.moves.length;
    const turn = (g.clock?.running ?? (moves % 2 === 0 ? "w" : "b")) === "w" ? "białe" : "czarne";
    const info = g.result ?? (g.status === "waiting" ? STATUS.waiting : g.clock?.paused ? PAUSED[g.clock.paused]
      : g.clock && !g.clock.running ? "czarne nie uruchomiły jeszcze zegara" : `ruch: ${turn}`);
    const stop = [];
    if (g.clock && g.status !== "finished") {
      const resume = teacherCanResume(g);
      const btn = el("button", { type: "button", className: "secondary", textContent: resume ? "▶ Wznów zegar" : "⏸ Zatrzymaj zegar" });
      btn.addEventListener("click", () => clockAction(`${g.code}/${resume ? "resume" : "pause"}`));
      stop.push(btn);
    }
    const show = el("a", { className: "button-link", href: `szachy?ogladaj=${g.code}`, target: "_blank", rel: "noopener",
      textContent: "Pokaż na tablicy" });
    // Odłączanie ma sens tylko w trwającej partii (zakończonej nikt już nie zajmie).
    const kicks = g.status === "finished" ? [] : ["w", "b"].filter(side => (side === "w" ? g.white : g.black).name).map(side => {
      const name = (side === "w" ? g.white : g.black).name;
      const btn = el("button", { type: "button", className: "secondary", textContent: `Odłącz ${name}`,
        title: "Zwalnia miejsce – ruchy zostają, ktoś inny (albo ten sam uczeń) może dołączyć z kodem" });
      btn.addEventListener("click", async () => {
        if (!await ui.confirm(`Odłączyć ${name} od partii ${g.code}?
Ruchy zostaną, a miejsce przy ${side === "w" ? "białych" : "czarnych"} będzie wolne.`, { yes: "Odłącz" })) return;
        try { await api("POST", `api/teacher/chess/games/${g.code}/kick/${side}`); } catch (e) { ui.toast(e.message, "error"); }
      });
      return btn;
    });
    const del = el("button", { type: "button", className: "danger", textContent: "Usuń" });
    del.addEventListener("click", async () => {
      if (!await ui.confirm(`Usunąć partię ${g.code}?
Uczniowie nie będą mogli do niej wrócić.`, { yes: "Usuń", danger: true })) return;
      try { await api("DELETE", `api/teacher/chess/games/${g.code}`); } catch (e) { ui.toast(e.message, "error"); }
    });
    return el("div", { className: "chess-set-row chess-game-row" + (g.flag ? " flagged" : "") },
      el("code", { className: "chess-code", textContent: g.code }),
      el("div", { className: "chess-set-main" },
        el("div", { className: "chess-seats" }, seatView(g, "w"), el("span", { className: "muted", textContent: "–" }), seatView(g, "b")),
        el("span", { className: "muted", textContent: `${g.setName} · ${info} · ruchów: ${Math.ceil(moves / 2)}` +
          (g.clock ? ` · ${Clock.tempoText(g.clock)}` : "") +
          (g.spectators ? ` · oglądających: ${g.spectators}` : "") + ` · zmiana ${dateText(g.modified)}` }),
        ...(g.flag ? [el("span", { className: "chess-flag", textContent: `⚠ ${g.flag}` })] : [])),
      el("span", { className: "stamp " + (g.status === "finished" ? "stamp-done" : g.status === "playing" ? "stamp-doing" : "stamp-pending"),
        textContent: STATUS[g.status] }),
      el("div", { className: "actions" }, show, ...stop, ...kicks, del));
  }));
}

// ===== Lista zestawów =====

function renderList() {
  if (!sets.length) {
    $("chess-sets").replaceChildren(emptyState({
      icon: "♞", title: "Nie ma jeszcze zestawów",
      text: "Utwórz zestaw i wgraj do niego 6 modeli STL od uczniów.",
    }));
    return;
  }
  $("chess-sets").replaceChildren(...sets.map(set => {
    const n = missing(set);
    const authors = [...new Set(TYPES.flatMap(t => [...(set.pieces[t]?.authors ?? []),
      ...(set.separateBlack && set.blackPieces[t]?.file ? set.blackPieces[t].authors : [])]))];
    const play = el("a", { className: "button-link", href: `szachy?zestaw=${set.id}`, target: "_blank", rel: "noopener",
      textContent: "Zagraj" });
    play.classList.toggle("hidden", n > 0);
    const edit = el("a", { className: "button-link secondary-link", href: `#szachy/${set.id}`, textContent: "Edytuj" });
    return el("div", { className: "chess-set-row" },
      el("div", { className: "chess-set-main" },
        el("a", { className: "chess-set-name", href: `#szachy/${set.id}`, textContent: set.name }),
        el("span", { className: "muted", textContent:
          `${n ? missingText(n) : "komplet"}${set.separateBlack ? ` · osobne czarne: ${ownBlackCount(set)} / 6` : ""} · zmieniony ${dateText(set.modified)}` +
          (authors.length ? ` · autorzy: ${authors.join(", ")}` : "") })),
      el("span", { className: "stamp " + (n ? "stamp-doing" : "stamp-done"), textContent: n ? `${6 - n} / 6` : "gotowy" }),
      el("div", { className: "actions" }, edit, play));
  }));
}

$("chess-new").addEventListener("click", async () => {
  const name = await ui.prompt("Nazwa zestawu (np. klasa i rok):", "", { yes: "Utwórz" });
  if (name === null) return;
  try {
    const set = await (await api("POST", "api/teacher/chess/sets", { name })).json();
    current = set;
    location.hash = `#szachy/${set.id}`;
  } catch (e) {
    ui.toast(e.message, "error");
  }
});

// ===== Edycja zestawu =====

function renderEditor() {
  $("chess-set-name").textContent = current.name;
  const n = missing(current);
  $("chess-set-status").textContent = n ? missingText(n) : "Gotowy do gry";
  $("chess-set-status").classList.toggle("ended", n > 0);
  $("chess-play").href = `szachy?zestaw=${current.id}`;
  $("chess-play").classList.toggle("hidden", n > 0);
  $("chess-pieces").replaceChildren(...TYPES.map(t => pieceCard(t, "white")));
  $("chess-separate-black").checked = current.separateBlack;
  $("chess-pieces-black").classList.toggle("hidden", !current.separateBlack);
  $("chess-pieces-black").replaceChildren(...(current.separateBlack ? TYPES.map(t => pieceCard(t, "black")) : []));
  renderLook();
  updatePreview();
}

// ===== Domyślny wygląd zestawu w grze =====
// Style (nazwy, kolory) są w chess-board.js – ładujemy go z three.js dopiero przy edycji, jak podgląd.
let boardStyles = null;
async function renderLook() {
  boardStyles ??= (await import("./chess-board.js")).BOARD_STYLES;
  const look = current.look;
  const fill = (select, options, value) => {
    select.replaceChildren(...options.map(([v, label]) => el("option", { value: v, textContent: label })));
    select.value = value;
  };
  const styles = Object.entries(boardStyles).map(([key, s]) => [key, s.label]);
  fill($("chess-look-board"), [["", "— wybiera uczeń —"], ...styles], look?.board ?? "");
  fill($("chess-look-pieces"), [["plain", "Gładkie"], ["board", "Jak plansza"], ...styles], look?.pieces ?? "plain");
  $("chess-look-pieces").disabled = !look;
}

async function saveLook() {
  const board = $("chess-look-board").value;
  const ok = await save(board ? { look: { board, pieces: $("chess-look-pieces").value } } : { clearLook: true });
  if (ok) {
    ui.toast(board ? "Zapisano wygląd zestawu." : "Zestaw nie ma już domyślnego wyglądu.");
    renderLook();
    updatePreview();
  }
}
$("chess-look-board").addEventListener("change", saveLook);
$("chess-look-pieces").addEventListener("change", saveLook);

// Zapis zmian zestawu; po odpowiedzi serwera mamy aktualny stan (z datą zmiany – nowe adresy modeli).
async function save(body) {
  try {
    current = await (await api("PUT", `api/teacher/chess/sets/${current.id}`, body)).json();
    return true;
  } catch (e) {
    ui.toast(e.message, "error");
    return false;
  }
}

$("chess-separate-black").addEventListener("change", async ev => {
  await save({ separateBlack: ev.target.checked });
  renderEditor(); // przy błędzie zapisu przełącznik wraca do stanu z serwera
});

function pieceCard(type, color) {
  const black = color === "black";
  const piece = piecesOf(current, color)[type];
  const change = value => ({ [black ? "blackPieces" : "pieces"]: { [type]: value } });
  const name = NAMES[type] + (current.separateBlack ? (black ? " – czarne" : " – białe") : "");
  const has = !!piece.file;

  const input = el("input", { type: "file", accept: ".stl,model/stl,application/sla", className: "hidden" });
  const upload = el("button", { type: "button", className: has ? "secondary" : "", textContent: has ? "Podmień plik" : "Wgraj STL" });
  upload.addEventListener("click", () => input.click());
  input.addEventListener("change", () => { if (input.files.length) uploadPiece(type, color, input.files[0], upload); });

  const authors = el("input", { type: "text", value: piece.authors.join(", "), placeholder: "np. Ania K., Bartek M.",
    maxLength: 300 });
  authors.addEventListener("change", async () => {
    const list = authors.value.split(",").map(a => a.trim()).filter(Boolean);
    if (await save(change({ authors: list }))) ui.toast(`Zapisano autorów: ${name.toLowerCase()}.`);
    authors.value = piecesOf(current, color)[type].authors.join(", ");
  });

  const scaleTo = async value => {
    if (!(value >= MIN_SCALE && value <= MAX_SCALE)) { ui.toast(`Skala musi być od ${MIN_SCALE} do ${MAX_SCALE}.`, "error"); return; }
    if (await save(change({ scale: value }))) renderEditor();
  };
  const scale = el("input", { type: "number", min: MIN_SCALE, max: MAX_SCALE, step: "any", value: piece.scale,
    title: "Korekta skali tej figury (1 = bez zmian)" });
  scale.addEventListener("change", () => scaleTo(Number(scale.value)));
  const down = el("button", { type: "button", className: "btn-ghost", textContent: "÷10", title: "10 razy mniejsza" });
  const up = el("button", { type: "button", className: "btn-ghost", textContent: "×10", title: "10 razy większa" });
  const reset = el("button", { type: "button", className: "btn-ghost", textContent: "1", title: "Bez korekty" });
  down.addEventListener("click", () => scaleTo(round(piece.scale / 10)));
  up.addEventListener("click", () => scaleTo(round(piece.scale * 10)));
  reset.addEventListener("click", () => scaleTo(1));
  for (const b of [down, up, reset]) b.disabled = !has;
  scale.disabled = !has;

  const card = el("div", { className: "card chess-piece" + (has ? "" : " missing"), id: `chess-card-${color}-${type}` },
    el("div", { className: "chess-piece-head" },
      el("h3", { textContent: name }),
      el("span", { className: "stamp " + (has ? "stamp-done" : "stamp-todo"), textContent: has ? "jest" : black ? "jak biała" : "brak" })),
    el("p", { className: "muted chess-file", textContent: has
      ? `${piece.originalName ?? piece.file} · ${piece.triangles.toLocaleString("pl-PL")} trójkątów`
      : "Przeciągnij tu plik .stl albo kliknij „Wgraj STL”." }),
    el("div", { className: "chess-piece-actions" }, upload, input),
    el("label", { className: "chess-field" }, "Autorzy (po przecinku)", authors),
    el("div", { className: "chess-field" }, el("span", { textContent: "Korekta skali" }),
      el("div", { className: "chess-scale" }, down, scale, up, reset)),
    el("p", { className: "chess-oversize hidden", id: `chess-oversize-${color}-${type}` }));

  // Plik można też upuścić na kartę figury.
  card.addEventListener("dragover", ev => { ev.preventDefault(); card.classList.add("drop"); });
  card.addEventListener("dragleave", () => card.classList.remove("drop"));
  card.addEventListener("drop", ev => {
    ev.preventDefault();
    card.classList.remove("drop");
    const file = ev.dataTransfer.files[0];
    if (file) uploadPiece(type, color, file, upload);
  });
  return card;
}

const round = v => Number(v.toPrecision(6));

async function uploadPiece(type, color, file, button) {
  if (!/\.stl$/i.test(file.name)) { ui.toast("To nie jest plik .stl.", "error"); return; }
  if (file.size > MAX_BYTES) { ui.toast(`Plik ma ${(file.size / 1024 / 1024).toFixed(1)} MB – limit to 20 MB.`, "error"); return; }
  button.disabled = true;
  button.textContent = "Wysyłanie…";
  try {
    const res = await fetch(`api/teacher/chess/sets/${current.id}/pieces/${type}?name=${encodeURIComponent(file.name)}${color === "black" ? "&black=true" : ""}`,
      { method: "PUT", body: file });
    if (res.status === 401) { await unauthorized(); return; }
    if (!res.ok) { ui.toast(await errorText(res), "error"); return; }
    current = await res.json();
    ui.toast(`${NAMES[type]}${color === "black" ? " (czarne)" : ""}: wgrano ${file.name}.`);
  } catch (e) {
    ui.toast(e.message, "error");
  } finally {
    renderEditor();
  }
}

$("chess-rename").addEventListener("click", async () => {
  const name = await ui.prompt("Nazwa zestawu:", current.name);
  if (name === null || name.trim() === current.name) return;
  if (await save({ name })) renderEditor();
});

$("chess-delete").addEventListener("click", async () => {
  if (!await ui.confirm(`Usunąć zestaw „${current.name}”?\nModele STL zostaną usunięte z serwera – tego nie da się cofnąć.`,
    { yes: "Usuń", danger: true })) return;
  try {
    await api("DELETE", `api/teacher/chess/sets/${current.id}`);
    current = null;
    location.hash = "#szachy";
  } catch (e) {
    ui.toast(e.message, "error");
  }
});

// ===== Podgląd 3D =====

async function updatePreview() {
  const token = ++previewToken;
  const set = current;
  $("chess-preview-error").textContent = "";
  try {
    const m = await import("./chess-models.js");
    boardModule ??= await import("./chess-board.js");
    preview ??= createPreview(m);
    const geometries = await m.loadSet(set);
    if (token !== previewToken) return; // w międzyczasie kolejna zmiana
    const scales = preview.show(set, geometries);
    for (const color of m.PIECE_COLORS) showOversized(color, m.oversizedPieces(geometries[color], scales[color]));
    const broken = m.PIECE_COLORS.flatMap(c => TYPES.filter(t => m.pieceInfo(set, t, c)?.file && !geometries[c][t])
      .map(t => NAMES[t].toLowerCase() + (set.separateBlack ? (c === "black" ? " (czarne)" : " (białe)") : "")));
    if (broken.length) $("chess-preview-error").textContent =
      `Nie udało się wczytać: ${[...new Set(broken)].join(", ")}. Wgraj plik ponownie.`;
  } catch (e) {
    if (token === previewToken) $("chess-preview-error").textContent = "Podgląd niedostępny: " + e.message;
  }
}

function createPreview(m) {
  const { THREE } = m;
  const view = m.createView($("chess-preview"), { sunFrom: m.FRONT_LIGHT });
  const board = new THREE.Group();
  TYPES.forEach((_, i) => {
    board.add(m.squareMesh(i - 2.5, 0.5, i % 2 === 0));
    board.add(m.squareMesh(i - 2.5, -0.5, i % 2 === 1));
  });
  view.scene.add(board);
  const pieces = new THREE.Group();
  view.scene.add(pieces);
  view.camera.position.set(0, 3.2, 6.2);

  let controls = null;
  import("./lib/three/addons/OrbitControls.js").then(({ OrbitControls }) => {
    controls = new OrbitControls(view.camera, view.renderer.domElement);
    controls.target.set(0, 0.6, 0);
    controls.maxPolarAngle = Math.PI / 2 - 0.05; // nie zaglądamy pod planszę
    controls.minDistance = 2;
    controls.maxDistance = 20;
    controls.addEventListener("change", view.requestRender);
    controls.update();
  });

  return {
    show(set, geometries) {
      for (const child of [...pieces.children]) { child.material.dispose(); pieces.remove(child); }
      const scales = m.pieceScales(set, geometries);
      const look = set.look;
      const style = !look || look.pieces === "plain" ? null : look.pieces === "board" ? look.board : look.pieces;
      let top = 0;
      TYPES.forEach((type, i) => {
        for (const [color, z] of [["white", 0.5], ["black", -0.5]]) {
          const geometry = geometries[color][type];
          if (!geometry) continue;
          const mesh = m.pieceMesh(geometry, scales[color][type], color);
          boardModule.paintPiece(mesh.material, style, color);
          mesh.position.set(i - 2.5, 0, z);
          pieces.add(mesh);
          top = Math.max(top, geometry.boundingBox.max.y * scales[color][type]);
        }
      });
      // Kamera tak, żeby zmieściła się najwyższa figura (po korekcie skali bywa wysoka).
      if (controls) {
        controls.target.set(0, Math.min(top, 4) / 2, 0);
        controls.update();
      } else {
        view.camera.lookAt(0, Math.min(top, 4) / 2, 0);
      }
      view.castersMoved();
      return scales;
    },
  };
}

// Ostrzeżenie przy figurze, która po korekcie wystaje poza pole (zachodzi na sąsiednie figury w grze).
function showOversized(color, oversized) {
  for (const type of TYPES) {
    const note = $(`chess-oversize-${color}-${type}`);
    if (!note) continue;
    // Czarna figura bez własnego modelu to biała – ostrzeżenie jest już przy białej.
    const width = color === "black" && !current.blackPieces[type]?.file ? undefined : oversized[type];
    note.classList.toggle("hidden", !width);
    note.closest(".chess-piece")?.classList.toggle("oversize", !!width);
    if (width) note.textContent = `⚠ Wystaje poza pole (szerokość ${width.toLocaleString("pl-PL", { maximumFractionDigits: 1 })} pola) – zmniejsz korektę skali.`;
  }
}

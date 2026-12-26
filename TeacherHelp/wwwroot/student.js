"use strict";

// Token ucznia jest ważny tylko w swoim pokoju – trzymamy go osobno dla każdego pokoju.
const TOKEN_PREFIX = "teacherHelp.token.";
const ROOM_KEY = "teacherHelp.room";
const FIRST_NAME_KEY = "teacherHelp.firstName";
const LAST_NAME_KEY = "teacherHelp.lastName";
const ANIM_KEY = "teacherHelp.animations";
const DRAFTS_KEY = "teacherHelp.drafts";

function storageGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function storageSet(key, value) {
  try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch { /* tryb prywatny */ }
}

const $ = id => document.getElementById(id);

// Tablet albo telefon (główny wskaźnik to palec) – ten sam warunek pokazuje przycisk aparatu w style.css.
const touch = matchMedia("(pointer: coarse)").matches;

// Przełącznik „Animacje” w nagłówku – domyślnie włączone, niezależnie od ustawień Windows
// (na szkolnych komputerach efekty animacji bywają wyłączone, a wtedy uczeń nie widzi nagród za zadania).
const MOTION_KEY = "teacherHelp.motion";
let motion = storageGet(MOTION_KEY) !== "off";
function showMotion() {
  $("motion").setAttribute("aria-pressed", String(motion));
  $("motion").classList.toggle("off", !motion);
  document.body.classList.toggle("motion-on", motion);
  document.body.classList.toggle("no-motion", !motion);
  Celebrate.setMotion(motion);
}
$("motion").addEventListener("click", () => {
  motion = !motion;
  storageSet(MOTION_KEY, motion ? null : "off");
  showMotion();
  board3d?.refresh();
});
showMotion();

// Tablica misji w 3D (board-3d.js) – domyślnie tam, gdzie jest karta graficzna; przycisk „3D” w nagłówku wraca do płaskiej.
// HTML tablicy jest ten sam: scena rysuje jego treść, a on – niewidoczny – dalej łapie kliknięcia i klawiaturę.
// Do pierwszej klatki sceny zamiast tablicy widać ekran wczytywania (#board-splash) – płaska pokazuje się tylko wtedy, gdy ma zostać.
const BOARD_KEY = "teacherHelp.board";
let board3d = null;    // null – płaska albo 3D jeszcze się wczytuje
let stopWaiting = null; // odwołuje czekanie na pierwszą klatkę
let wants3d = storageGet(BOARD_KEY) ?? (ui.hasGraphicsCard() ? "3d" : "flat");

function setBoardLive(on) {
  document.body.classList.toggle("board-live", on);
  stopWaiting?.();
  stopWaiting = null;
}

async function showBoard3d() {
  const on = wants3d === "3d";
  $("board-3d").setAttribute("aria-pressed", String(on));
  $("board-3d").classList.toggle("off", !on);
  document.body.classList.toggle("board-3d", on);
  if (!on) {
    board3d?.dispose();
    board3d = null;
    setBoardLive(false);
    return;
  }
  const board = $("tasks").querySelector(".board");
  stopWaiting ??= ui.whenLate(board, 15, () => giveUp3d("nie narysowała się na czas"));
  try {
    const { createMissionBoard } = await import("./board-3d.js");
    await ui.painted();
    if (wants3d !== "3d" || board3d) return; // w czasie wczytywania ktoś wrócił do płaskiej
    board3d = createMissionBoard({
      board,
      motion: () => motion,
      opens: { dialog: $("task-view"), card: () => `note-${viewedTask}` }, // misja otwiera się jako kartka zdjęta z tablicy
      onReady: () => setBoardLive(true),
      onLost: () => { board3d = null; setBoardLive(false); setTimeout(showBoard3d, 500); },
    });
  } catch (e) {
    giveUp3d(e);
  }
}

/** Zostaje tablica płaska, ale tylko na tę wizytę – wyboru nie zapisujemy. */
function giveUp3d(why) {
  console.warn("Tablica 3D:", why);
  wants3d = "flat";
  showBoard3d();
}
$("board-3d").addEventListener("click", () => {
  wants3d = wants3d === "3d" ? "flat" : "3d";
  storageSet(BOARD_KEY, wants3d);
  showBoard3d();
});
showBoard3d();

// Pokój: z linku ?pokoj=<kod> (przypięty – bez wyboru) albo ostatnio wybrany w tej przeglądarce.
const pinned = new URLSearchParams(location.search).get("pokoj")?.trim().toLowerCase() || null;
let room = pinned ?? storageGet(ROOM_KEY);
const tokenKey = () => TOKEN_PREFIX + (room ?? "");

function setRoom(code) {
  if (code !== room) previousStatus = null;
  room = code;
  if (!pinned) storageSet(ROOM_KEY, code);
}

function fileLinks(files) {
  // Token ucznia w adresie: serwer wydaje tylko pliki dla jego grupy.
  const token = encodeURIComponent(storageGet(tokenKey()) ?? "");
  return files.map(f => {
    const a = document.createElement("a");
    a.href = `api/files/${encodeURIComponent(f.id)}?token=${token}`;
    a.download = f.name;
    a.textContent = `📄 ${f.name}`;
    const li = document.createElement("li");
    li.append(a);
    return li;
  });
}

// Własny dialog potwierdzenia (zamiast confirm()). Zwraca true po wybraniu przycisku „tak”.
function confirmDialog({ badge, title, text, yes, no }) {
  const dlg = $("confirm");
  $("confirm-badge").textContent = badge;
  $("confirm-title").textContent = title;
  $("confirm-text").textContent = text ?? "";
  $("confirm-text").classList.toggle("hidden", !text);
  $("confirm-yes").textContent = yes;
  $("confirm-no").textContent = no;
  return new Promise(resolve => {
    dlg.addEventListener("close", () => resolve(dlg.returnValue === "yes"), { once: true });
    dlg.returnValue = "no";
    dlg.showModal();
    $("confirm-yes").focus();
  });
}

const connection = new signalR.HubConnectionBuilder()
  .withUrl("hubs/student")
  .withAutomaticReconnect({ nextRetryDelayInMilliseconds: () => 2000 })
  .build();

function show(section) {
  for (const id of ["waiting", "rooms", "login", "tasks"]) $(id).classList.toggle("hidden", id !== section);
  $("change-room").classList.toggle("hidden", !!pinned || !room || section === "tasks" || section === "rooms");
  $("board-3d").classList.toggle("hidden", section !== "tasks");
  if (section !== "tasks") $("hand-wait").classList.add("hidden");
}

function showWaiting(title, hint, spinner = true) {
  $("waiting-title").textContent = title;
  $("waiting-hint").textContent = hint;
  $("waiting-spinner").classList.toggle("hidden", !spinner);
  $("who").textContent = "";
  previousStatus = null;
  if ($("task-view").open) $("task-view").close();
  show("waiting");
}

function renderRoomChip(name) {
  $("room-chip").textContent = name ? `🏫 ${name}` : "";
  $("room-chip").classList.toggle("hidden", !name);
  $("case-name").textContent = name ? `: ${name}` : ""; // nagłówek tablicy misji
}

// Wybór pokoju: tylko pokoje, w których trwa lekcja. Jeden taki pokój – wchodzimy bez pytania.
function renderRoomChoices(list) {
  renderRoomChip(null);
  // Kafelek jak w panelu nauczyciela: ikona i kod, nazwa pokoju, „klasa · temat” trwającej lekcji.
  const span = (className, text) => Object.assign(document.createElement("span"), { className, textContent: text });
  $("rooms-list").replaceChildren(...list.map(r => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "room-tile live room-pick";
    const head = span("room-tile-head", "");
    head.append(span("app-icon tone-green", "🏫"), span("room-tile-code", r.code));
    head.firstChild.setAttribute("aria-hidden", "true");
    const lesson = r.lesson ? [r.lesson.className, r.lesson.topic].filter(Boolean).join(" · ") : "";
    btn.append(head, span("room-tile-name", r.name), span("room-tile-state", lesson || "trwa lekcja"),
      span("room-pick-go", "Wejdź →"));
    btn.addEventListener("click", () => { setRoom(r.code); refresh(); });
    return btn;
  }));
  $("who").textContent = "";
  show("rooms");
}

function setStatus(text, offline) {
  $("status").textContent = text;
  $("status").classList.toggle("offline", !!offline);
}

function renderWho(name) {
  const avatar = document.createElement("span");
  avatar.className = "avatar";
  avatar.textContent = name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => [...w][0].toUpperCase()).join("");
  const label = document.createElement("span");
  label.textContent = name;
  $("who").replaceChildren(avatar, label);
}

function renderProgress(tasks) {
  const done = tasks.filter(t => t.done).length;
  const percent = tasks.length === 0 ? 0 : Math.round(100 * done / tasks.length);
  $("progress").classList.toggle("hidden", tasks.length === 0);
  $("progress-text").textContent = `Wykonane ${done} z ${tasks.length}`;
  $("progress-fill").style.width = `${percent}%`;
  $("progress-bar").setAttribute("aria-valuenow", String(percent));
  $("progress").classList.toggle("complete", tasks.length > 0 && done === tasks.length);
}

// Punkty ucznia na odznace, w podziale: za zadania i za pomoc (przy punktacji pomocy 0 – same zadania).
function renderPoints(view) {
  const p = view.myPoints;
  $("points").classList.toggle("hidden", !p);
  if (!p) return;
  const parts = [`zadania: ${p.taskPoints}`];
  if ((view.scoring?.perHelp ?? 1) > 0 || p.helpPoints > 0) parts.push(`pomoc: ${p.helpPoints}`);
  const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text });
  $("points").replaceChildren(el("span", "mission-badge-star", "⭐"), el("b", "mission-badge-total", `${p.total} pkt`),
    el("span", "mission-badge-parts", parts.join(" · ")), el("span", "mission-badge-name", "Twoja odznaka"));
  $("points").title = `Zatwierdzone zadania: ${p.taskCount} · pomoc innym: ${p.helpCount}`;
}

// Kartka misji na tablicy: stan (pieczątka); obrót i nitka – board.js.
function noteState(t) {
  if (t.locked) return "locked";
  switch (t.status) {
    case "Approved": return "done";
    case "Submitted": return "pending";
    case "NeedsWork": return "needs";
    default: return "new";
  }
}

function stampText(t, state, view) {
  if (state === "done") {
    const per = view?.scoring?.perTask ?? 0; // w oknie misji (bez view) – bez punktów
    return per > 0 ? `Wykonana +${per}` : "Wykonana";
  }
  if (state === "pending") return "Sprawdzana";
  if (state === "needs") return "Do poprawy";
  return "";
}

const waitsForClass = t => t.status === "Approved" && t.nextHeld;

function noteFor(t, view, current) {
  const state = noteState(t);
  const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text });
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `tile note note-${state}${current ? " note-current" : ""}`;
  btn.style.setProperty("--tilt", Board.tilt(t.number));
  btn.dataset.number = t.number;
  btn.disabled = t.locked;
  // Poprzednia misja zrobiona, tę wstrzymuje tylko granica klasy.
  const held = t.locked && view.tasks.some((p, i) => view.tasks[i + 1] === t && waitsForClass(p));
  btn.title = held ? "Otworzy ją nauczyciel, gdy klasa pójdzie dalej"
    : t.locked ? "Odblokuje się, gdy zakończysz poprzednią misję" : "Otwórz misję";
  btn.append(el("span", "note-pin", ""));
  const kicker = el("span", "note-kicker", `Misja ${t.number}`);
  if (t.files.length && !t.locked) {
    // Same pliki są w oknie zadania – na kartce tylko znak, że coś jest do pobrania.
    const clip = el("span", "note-files", ` · 📎 ${t.files.length}`);
    clip.title = `Pliki do pobrania: ${t.files.length} – w oknie misji`;
    kicker.append(clip);
  }
  btn.append(kicker);
  if (t.locked) {
    const title = el("span", "note-title", "Zablokowana");
    title.prepend(el("span", "note-lock", "🔒 ")); // w 3D na kartce wisi prawdziwa kłódka
    btn.append(title, el("span", "note-sub", held ? "Otworzy się, gdy klasa pójdzie dalej" : "Odblokuje się po poprzedniej misji"));
  } else {
    btn.append(el("span", "note-title", t.title || `Zadanie ${t.number}`));
    if (current) btn.append(el("span", "note-sub note-now", "▶ Bieżąca misja"));
    if (waitsForClass(t)) btn.append(el("span", "note-sub", "🤝 Czeka na resztę klasy"));
    if (state === "needs" && t.comment) btn.append(el("span", "note-sub", "💬 Uwaga od nauczyciela"));
  }
  const stamp = stampText(t, state, view);
  if (stamp) {
    const s = el("span", "stamp", stamp);
    // Pieczątka „spada” na kartkę, gdy status właśnie się zmienił (nie przy pierwszym widoku).
    if (previousStatus && previousStatus.has(t.number) && previousStatus.get(t.number) !== t.status) s.classList.add("stamp-drop");
    btn.append(s);
  }
  btn.addEventListener("click", () => openTaskView(t.number));
  const card = document.createElement("div");
  card.className = "tile-card";
  card.append(btn);
  return card;
}

const drawString = () => Board.drawString($("board-string"), $("tiles"));
new ResizeObserver(() => requestAnimationFrame(drawString)).observe($("tiles"));

const resultImageUrl = id => `api/result-images/${encodeURIComponent(id)}?token=${encodeURIComponent(storageGet(tokenKey()) ?? "")}`;

// Statusy z poprzedniego widoku – po zatwierdzeniu (także przez nauczyciela) gra animacja.
let previousStatus = null;

function render(view, sentToken) {
  if (view.state !== "active" && $("task-view").open) $("task-view").close();
  if (view.state === "waiting") {
    showWaiting("W tym pokoju nie trwa teraz lekcja", "Poczekaj, aż nauczyciel ją rozpocznie – strona przełączy się sama.");
    return;
  }
  if (view.state === "login") {
    // Token nieważny: nowa sesja albo nauczyciel usunął ucznia. Czyścimy tylko token, z którym
    // wysłano zapytanie - w międzyczasie uczeń mógł już dołączyć i dostać nowy.
    if (sentToken && storageGet(tokenKey()) === sentToken) storageSet(tokenKey(), null);
    $("who").textContent = "";
    previousStatus = null;
    if ($("login").classList.contains("hidden")) {
      $("first-name").value = storageGet(FIRST_NAME_KEY) ?? "";
      $("last-name").value = storageGet(LAST_NAME_KEY) ?? "";
      $("reconnect-error").textContent = "";
    }
    renderReconnect(view.disconnected, view.rosterOnly);
    show("login");
    return;
  }
  renderWho(view.name);
  renderPoints(view);
  $("materials").classList.toggle("hidden", view.files.length === 0);
  $("materials-list").replaceChildren(...fileLinks(view.files));
  // Bieżąca misja: pierwsza odblokowana, której uczeń jeszcze nie zgłosił (nowa albo do poprawy).
  const current = view.tasks.find(t => !t.locked && editable(t))?.number;
  $("tiles").replaceChildren(...view.tasks.map(t => noteFor(t, view, t.number === current)));
  renderHands(view);
  renderClassNote(view, current);
  renderProgress(view.tasks);
  celebrateApproved(view.tasks);
  lastTasks = view.tasks;
  syncDrafts(sentToken, view);
  showCooldowns();
  if ($("task-view").open) fillTaskView(); // nauczyciel zmienił treść albo status, gdy uczeń czyta zadanie
  show("tasks");
  requestAnimationFrame(drawString); // nitka po ułożeniu kartek (statusy mogły się zmienić bez zmiany rozmiaru)
}

// ---- Rączka: własna prośba o pomoc (przycisk w oknie zadania, w nagłówku tylko czas czekania)
// i prośby innych (pasek nad zadaniami) ----
// Serwer podaje, ile kto już czeka; dalej odliczamy sami od chwili odebrania widoku.

let myHand = null;
let handsReceivedAt = 0;
const handTask = h => h.taskNumber ? `zad. ${h.taskNumber}` : "wszystko zrobione";

function formatWait(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function waitSpan(seconds, prefix = "") {
  const span = document.createElement("span");
  span.className = "hand-wait";
  span.dataset.wait = seconds;
  span.dataset.prefix = prefix;
  span.textContent = prefix + formatWait(seconds);
  return span;
}

function tickHands() {
  const elapsed = (performance.now() - handsReceivedAt) / 1000;
  for (const span of document.querySelectorAll("[data-wait]"))
    span.textContent = (span.dataset.prefix ?? "") + formatWait(Number(span.dataset.wait) + elapsed);
}
setInterval(tickHands, 1000);

// Po własnym opuszczeniu ręki albo cofnięciu zgłoszenia ponowić można dopiero po chwili (pilnuje tego serwer) – przyciski odliczają.
let handCooldown = 0;
let toggling = false;
let submitting = false;
const cooldownLeft = seconds => Math.max(0, Math.ceil((seconds ?? 0) - (performance.now() - handsReceivedAt) / 1000));

function showCooldowns() {
  const hand = myHand ? 0 : cooldownLeft(handCooldown);
  for (const id of ["task-view-hand", "class-note-hand"]) {
    const btn = $(id);
    btn.disabled = toggling || hand > 0;
    if (!myHand) btn.textContent = hand ? `✋ Pomóż za ${hand} s` : "✋ Pomóż";
  }
  const t = lastTasks.find(x => x.number === viewedTask);
  const wait = t && editable(t) ? cooldownLeft(t.submitCooldown) : 0;
  $("result-submit").disabled = submitting || uploading > 0 || wait > 0;
  if (t) $("result-submit").textContent = wait ? `Wyślesz ponownie za ${wait} s`
    : t.requiresApproval ? "Wyślij do sprawdzenia" : "Zakończ zadanie ✓";
}
setInterval(showCooldowns, 1000);

// Pomoc przy zadaniu ma sens, dopóki nie jest zrobione i uczeń może je otworzyć.
const canAskHelp = t => !t.locked && t.status !== "Approved";
let helpVisible = false;

// Przycisk „Pomóż” w oknie zadania <number>.
function fillHandButton(btn, number) {
  const mine = !!myHand && myHand.taskNumber === number;
  btn.setAttribute("aria-pressed", String(mine));
  if (mine) {
    const label = document.createElement("span");
    label.textContent = "✋ Opuść rękę";
    btn.replaceChildren(label, waitSpan(myHand.waitingSeconds, "czekasz "));
    btn.title = "Już nie potrzebujesz pomocy? Opuść rękę.";
  } else {
    btn.textContent = myHand ? "✋ Pomóż – przy tym zadaniu" : "✋ Pomóż";
    btn.title = myHand ? `Przenieś prośbę o pomoc na zadanie ${number}`
      : "Poproś o pomoc – zobaczy to nauczyciel" + (helpVisible ? " i klasa" : "");
  }
}

function renderHands(view) {
  handsReceivedAt = performance.now();
  myHand = view.myHand ?? null;
  handCooldown = view.handCooldown ?? 0;
  helpVisible = !!view.helpVisible;
  // Nagłówek: tylko informacja, że czekam (i przy którym zadaniu) – rękę opuszcza się w oknie zadania.
  const wait = $("hand-wait");
  wait.classList.toggle("hidden", !myHand);
  if (myHand) {
    const prefix = `✋ ${myHand.taskNumber ? `Zad. ${myHand.taskNumber} – c` : "C"}zekasz na pomoc `;
    wait.dataset.wait = myHand.waitingSeconds;
    wait.dataset.prefix = prefix;
    wait.textContent = prefix + formatWait(myHand.waitingSeconds);
    wait.title = "Prośbę o pomoc wycofasz w oknie zadania (✋ Opuść rękę)";
  } else delete wait.dataset.wait;

  const hands = view.helpVisible ? view.hands ?? [] : [];
  const bar = $("hands-bar");
  bar.classList.toggle("hidden", hands.length === 0);
  bar.replaceChildren(bar.querySelector("h3"), ...hands.map(h => {
    const chip = document.createElement("span");
    chip.className = "hand-chip";
    const name = document.createElement("b");
    name.textContent = h.name;
    const task = document.createElement("span");
    task.className = "muted";
    task.textContent = handTask(h);
    const go = document.createElement("button");
    go.type = "button";
    go.className = "success";
    go.textContent = "Idę pomóc";
    go.addEventListener("click", () => helpWith(h, go));
    chip.append(name, task, waitSpan(h.waitingSeconds), go);
    return chip;
  }));
}

// Tryb „Klasa idzie razem”: kto skończył, dowiaduje się, że może pomagać; kto jeszcze pracuje – że może poprosić o pomoc.
let classNoteTask = null;

function renderClassNote(view, current) {
  const helpers = view.helpersReady ?? 0;
  const canAsk = !view.waitingForClass && helpers > 0 && !view.myHand && current != null;
  classNoteTask = canAsk ? current : null;
  $("class-note").classList.toggle("hidden", !view.waitingForClass && !canAsk);
  $("class-note-hand").classList.toggle("hidden", !canAsk);
  if (view.waitingForClass) {
    $("class-note-title").textContent = "🤝 Czekasz na resztę klasy";
    $("class-note-text").textContent = !view.helpVisible ? "Następną misję otworzy nauczyciel."
      : view.hands?.length ? "Gotowe! Ktoś prosi o pomoc – zobacz prośby i kliknij „Idę pomóc”."
      : "Gotowe! Gdy ktoś poprosi o pomoc, zobaczysz to tutaj.";
  } else if (canAsk) {
    $("class-note-title").textContent = "Potrzebujesz pomocy?";
    const few = helpers % 10 >= 2 && helpers % 10 <= 4 && !(helpers % 100 >= 12 && helpers % 100 <= 14);
    $("class-note-text").textContent = helpers === 1 ? "1 osoba może Ci pomóc."
      : few ? `${helpers} osoby mogą Ci pomóc.` : `${helpers} osób może Ci pomóc.`;
  }
}
$("class-note-hand").addEventListener("click", () => { if (classNoteTask) toggleHand(classNoteTask, $("class-note-hand")); });

async function toggleHand(number, btn) {
  const lower = !!myHand && myHand.taskNumber === number;
  toggling = true;
  btn.disabled = true;
  try {
    const token = storageGet(tokenKey());
    const ok = lower ? await connection.invoke("LowerHand", room, token)
      : await connection.invoke("RaiseHandFor", room, token, number);
    if (ok && !lower) ui.toast(`✋ Nauczyciel wie, że potrzebujesz pomocy przy zadaniu ${number}`, "success");
  } catch (e) {
    console.error(e);
    ui.toast("Brak połączenia z serwerem – spróbuj jeszcze raz.", "error");
  } finally {
    toggling = false;
    await refresh();
    showCooldowns();
  }
}
$("task-view-hand").addEventListener("click", () => toggleHand(viewedTask, $("task-view-hand")));

async function helpWith(h, btn) {
  if (myHand) { // serwer też to sprawdza – tu tylko szybsza podpowiedź
    ui.toast("Najpierw opuść swoją rękę – dopiero wtedy możesz pomagać innym.", "error");
    return;
  }
  btn.disabled = true;
  try {
    const error = await connection.invoke("HelpWith", room, storageGet(tokenKey()), h.studentId);
    if (error) ui.toast(error, "error");
    else ui.toast(`Idź do: ${h.name} (${handTask(h)})`, "success");
  } catch (e) {
    console.error(e);
    ui.toast("Brak połączenia z serwerem – spróbuj jeszcze raz.", "error");
  } finally {
    await refresh();
  }
}

// Ktoś kliknął „Idę pomóc” przy mojej prośbie – ręka znika, a ja widzę przez chwilę, kto idzie.
connection.on("helpComing", name => ui.toast(`✋ ${name} idzie Ci pomóc`, "success", 6000));

// Animacja przy każdym nowo zatwierdzonym zadaniu (zgłoszenie bez zatwierdzania albo decyzja nauczyciela).
function celebrateApproved(tasks) {
  const before = previousStatus;
  previousStatus = new Map(tasks.map(t => [t.number, t.status]));
  if (!before) return; // pierwszy widok po wejściu – bez fajerwerków za stare zadania
  const fresh = tasks.filter(t => t.status === "Approved" && before.has(t.number) && before.get(t.number) !== "Approved");
  if (!fresh.length) return;
  if (tasks.length > 1 && tasks.every(t => t.done)) {
    Celebrate.finale("Wszystkie zadania zrobione! 🏆");
    return;
  }
  const t = fresh[0];
  const tile = $("tiles").querySelector(`.tile[data-number="${t.number}"]`);
  const rect = tile?.getBoundingClientRect();
  const origin = rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: innerWidth / 2, y: innerHeight / 2 };
  Celebrate.play(animationFor(t.number), origin,
    t.requiresApproval ? `Brawo! Zadanie ${t.number} zatwierdzone` : `Brawo! Zadanie ${t.number} zrobione`);
}

// ---- Moje nagrody: ostatnie w ramce z boku tablicy, wszystkie w oknie; nową pokazuje animacja (tylko nagrodzonemu) ----
// Null: nie ma ucznia na liście klasy albo nauczyciel nie używa nagród – ramki wtedy nie ma.

const LATEST_AWARDS = 3;
let myAwards = null;
const celebratedAwards = new Set(); // pokazane na tej stronie – serwer mógł jeszcze nie zapisać, że uczeń je widział
let openAward = null; // { id, token } nagrody w oknie, aż do zdarzenia „close” (przychodzi chwilę po zamknięciu)

function renderAwards(data, token) {
  myAwards = data ?? null;
  $("my-awards").classList.toggle("hidden", !myAwards);
  const dialog = $("award-new");
  if (!myAwards) {
    if ($("awards-dialog").open) $("awards-dialog").close();
    if (dialog.open) dialog.close("gone");
    return;
  }
  const { awards, currentYear } = myAwards;
  const latest = awards.filter(a => a.year >= currentYear).slice(0, LATEST_AWARDS);
  $("my-awards-empty").classList.toggle("hidden", awards.length > 0);
  $("my-awards-list").replaceChildren(...latest.map(a => {
    const text = document.createElement("span");
    text.append(Object.assign(document.createElement("b"), { textContent: a.title }),
      Object.assign(document.createElement("small"), { textContent: Awards.formatDate(a.date) }));
    const li = document.createElement("li");
    li.append(Awards.picture(a, "small"), text);
    return li;
  }));
  $("my-awards-all").classList.toggle("hidden", awards.length === 0);
  $("my-awards-all").textContent = `Zobacz wszystkie (${awards.length})`;
  if ($("awards-dialog").open) fillAwardsDialog();
  // Nauczyciel cofnął nagrodę, którą uczeń właśnie ogląda.
  if (dialog.open && !awards.some(a => a.id === openAward?.id)) dialog.close("gone");
  celebrateAward(token);
}

const fillAwardsDialog = () => $("awards-list").replaceChildren(Awards.list(myAwards.awards, myAwards.currentYear));
$("my-awards-all").addEventListener("click", () => { fillAwardsDialog(); $("awards-dialog").showModal(); });

// Nowe nagrody po kolei, od najstarszej – także te z czasu, gdy ucznia nie było.
function celebrateAward(token) {
  const next = myAwards?.awards.findLast(a => !a.seen && !celebratedAwards.has(a.id));
  if (!next || openAward) return;
  celebratedAwards.add(next.id);
  openAward = { id: next.id, token };
  $("award-new-pic").replaceChildren(Awards.picture(next, "big"));
  $("award-new-title").textContent = next.title;
  $("award-new-note").textContent = next.note ?? "";
  $("award-new-note").classList.toggle("hidden", !next.note);
  $("award-new").returnValue = "";
  $("award-new").showModal();
  Celebrate.play(Celebrate.kinds[Math.floor(Math.random() * Celebrate.kinds.length)], { x: innerWidth / 2, y: innerHeight / 2 });
}
$("award-new").addEventListener("close", () => {
  const { id, token } = openAward;
  openAward = null;
  // Zerwane połączenie: uczeń zobaczy nagrodę jeszcze raz przy następnym wejściu.
  if ($("award-new").returnValue !== "gone") connection.invoke("AwardsSeen", room, token, [id]).catch(e => console.error(e));
  celebrateAward(token);
});

// Okno zadania: treść, pliki, status, komentarz nauczyciela i odpowiedź ucznia.
let lastTasks = [];
let viewedTask = null;
let taskTab = "content"; // aktywna zakładka okna zadania: "content" albo "answer"
// Szkice odpowiedzi (tekst i Id wysłanych obrazków) – nie giną, gdy uczeń zamknie okno, przyjdzie zmiana z serwera
// albo strona się przeładuje (iPad potrafi to zrobić po powrocie z aparatu).
const drafts = new Map();
let draftsToken = null;
let draftsOwner = null;
let formFor = null; // numer zadania, którego szkic jest teraz w polach formularza
let uploading = 0;

const editable = t => t.status === "New" || t.status === "NeedsWork";

// Zapis w przeglądarce razem z tokenem: szkic wraca tylko temu samemu uczniowi na tej samej lekcji.
function saveDrafts() {
  storageSet(DRAFTS_KEY, drafts.size ? JSON.stringify({ token: draftsToken, tasks: Object.fromEntries(drafts) }) : null);
}

function loadDrafts(token) {
  drafts.clear();
  try {
    const saved = JSON.parse(storageGet(DRAFTS_KEY) ?? "{}");
    if (saved.token !== token) return;
    for (const [number, d] of Object.entries(saved.tasks))
      drafts.set(Number(number), { text: String(d.text), images: [...d.images] });
  } catch { /* uszkodzony wpis */ }
}

function syncDrafts(token, view) {
  if (token !== draftsToken) {
    // Ten sam uczeń z nowym tokenem (np. po restarcie serwera wybrał siebie z listy) zostaje przy szkicach z otwartej strony.
    const owner = `${room}|${view.name}`;
    const same = owner === draftsOwner;
    draftsToken = token;
    draftsOwner = owner;
    if (same) saveDrafts();
    else { loadDrafts(token); formFor = null; }
  }
  // Zgłoszone albo zatwierdzone (także z innego urządzenia) – szkic jest już nieaktualny.
  const stale = view.tasks.filter(t => !editable(t) && drafts.delete(t.number));
  if (stale.length) saveDrafts();
}

function fillTaskView() {
  const t = lastTasks.find(x => x.number === viewedTask);
  if (!t || t.locked) { $("task-view").close(); return; }
  $("task-view-kicker").textContent = `Misja ${t.number}`;
  $("task-view-title").textContent = t.title || `Zadanie ${t.number}`;
  // Treść wspólna, a pod nią wariant dla grupy ucznia (bez podpisu z nazwą grupy).
  RichText.render(t.description ?? "", $("task-view-body"));
  RichText.render(t.groupDescription ?? "", $("task-view-group"));
  $("task-view-group").classList.toggle("hidden", !t.groupDescription);
  $("task-view-group").classList.toggle("separated", !!(t.description && t.groupDescription));
  $("task-view-files").replaceChildren(...fileLinks(t.files));
  $("task-view-files-box").classList.toggle("hidden", t.files.length === 0);

  // Status jako pieczątka – ta sama co na kartce na tablicy.
  const state = noteState(t);
  const stamp = stampText(t, state);
  $("task-view-status").textContent = stamp;
  $("task-view-status").className = `stamp stamp-${state}`;
  $("task-view-status").classList.toggle("hidden", !stamp);
  $("task-view-comment").classList.toggle("hidden", !t.comment);
  $("task-view-comment-text").textContent = t.comment ?? "";
  // Po zatwierdzeniu prośba może nadal wisieć – wtedy przycisk zostaje, żeby dało się opuścić rękę.
  $("task-view-hand").classList.toggle("hidden", !canAskHelp(t) && myHand?.taskNumber !== t.number);
  fillHandButton($("task-view-hand"), t.number);

  const canEdit = editable(t);
  $("result-edit").classList.toggle("hidden", !canEdit);
  $("result-view").classList.toggle("hidden", canEdit);
  $("result-withdraw").classList.toggle("hidden", !t.canWithdraw);
  showCooldowns();
  $("result-hint").textContent = t.nextHeld
    ? (t.requiresApproval ? "Nauczyciel sprawdzi zgłoszenie. " : "Odpowiedź nie jest obowiązkowa. ") + "Następne zadanie otworzy się, gdy klasa pójdzie dalej."
    : t.requiresApproval
    ? "Nauczyciel sprawdzi zgłoszenie – następne zadanie odblokuje się po zatwierdzeniu."
    : "Odpowiedź nie jest obowiązkowa. Następne zadanie odblokuje się po zakończeniu tego.";
  if (canEdit) {
    if (formFor !== t.number) {
      // Po cofnięciu zgłoszenia wraca poprzednia odpowiedź, po „do poprawy” – puste pole.
      if (!drafts.has(t.number)) drafts.set(t.number, { text: t.resultText ?? "", images: [...(t.resultImages ?? [])] });
      formFor = t.number;
      $("result-text").value = drafts.get(t.number).text;
      $("result-error").textContent = "";
      renderDraftImages();
    }
  } else {
    formFor = null;
    drafts.delete(t.number);
    $("result-view-text").textContent = t.resultText ?? "";
    $("result-view-text").classList.toggle("hidden", !t.resultText);
    $("result-view-images").replaceChildren(...(t.resultImages ?? []).map(id => imageThumb(id)));
    $("result-view-empty").classList.toggle("hidden", !!t.resultText || (t.resultImages ?? []).length > 0);
  }
  showTaskTab(taskTab);
}

// Zakładki okna zadania: treść zajmuje całe okno, odpowiedź jest obok.
function showTaskTab(tab) {
  taskTab = tab;
  const t = lastTasks.find(x => x.number === viewedTask);
  const canEdit = !!t && editable(t);
  const onAnswer = tab === "answer";
  for (const b of $("task-view-tabs").querySelectorAll("button")) {
    const active = b.dataset.tab === tab;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", String(active));
  }
  $("tab-content").classList.toggle("hidden", onAnswer);
  $("tab-answer").classList.toggle("hidden", !onAnswer);
  $("go-answer").classList.toggle("hidden", onAnswer || !canEdit);
  $("result-submit").classList.toggle("hidden", !onAnswer || !canEdit);
  markAnswerTab();
}
function markAnswerTab() {
  const t = lastTasks.find(x => x.number === viewedTask);
  const d = drafts.get(formFor);
  const filled = d ? (d.text.trim() !== "" || d.images.length > 0)
    : !!t && !editable(t) && (!!t.resultText || (t.resultImages ?? []).length > 0);
  $("task-view-tabs").querySelector('[data-tab="answer"]').classList.toggle("filled", filled);
}
$("task-view-tabs").addEventListener("click", ev => {
  const b = ev.target.closest("button[data-tab]");
  if (b) showTaskTab(b.dataset.tab);
});
$("go-answer").addEventListener("click", () => {
  showTaskTab("answer");
  if (!touch) $("result-text").focus(); // na tablecie klawiatura zasłoniłaby przycisk aparatu
});

function imageThumb(id, onRemove) {
  const wrap = document.createElement("span");
  wrap.className = "result-thumb";
  const link = document.createElement("a");
  link.href = resultImageUrl(id);
  link.target = "_blank";
  link.rel = "noopener";
  const img = document.createElement("img");
  img.src = resultImageUrl(id);
  img.alt = "Obrazek z odpowiedzi";
  link.append(img);
  ui.bindImageLink(link);
  wrap.append(link);
  if (onRemove) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "danger";
    remove.textContent = "×";
    remove.title = "Usuń obrazek";
    remove.addEventListener("click", onRemove);
    wrap.append(remove);
  }
  return wrap;
}

function renderDraftImages() {
  const d = drafts.get(formFor);
  $("result-images").replaceChildren(...(d?.images ?? []).map(id => imageThumb(id, () => {
    d.images = d.images.filter(x => x !== id);
    saveDrafts();
    renderDraftImages();
  })));
  $("result-busy").classList.toggle("hidden", uploading === 0);
  showCooldowns();
  markAnswerTab();
}

function openTaskView(number) {
  viewedTask = number;
  formFor = null;
  taskTab = "content";
  fillTaskView();
  if (!$("task-view").open) $("task-view").showModal();
}

// Powrót do sesji (np. wznowionej przez nauczyciela z CSV): lista uczniów, za których nikt jeszcze nie wrócił.
// Przy wczytanej liście klasy uczeń wybiera siebie z listy; kogo na niej nie ma, wpisuje imię i nazwisko (dostaje grupę A).
function renderReconnect(students, rosterOnly) {
  const returning = students.length > 0;
  $("reconnect").classList.toggle("hidden", !returning);
  $("reconnect-title").textContent = rosterOnly ? "Wybierz siebie z listy" : "Wracasz na lekcję? Wybierz siebie";
  $("join-hint").classList.toggle("hidden", !returning);
  $("join-title").textContent = !returning ? "Podaj imię i nazwisko"
    : rosterOnly ? "Nie ma Cię na liście?" : "Pierwszy raz na tej lekcji?";
  $("reconnect-list").replaceChildren(...students.map(s => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "secondary";
    btn.textContent = s.name;
    btn.addEventListener("click", () => claim(s, btn));
    return btn;
  }));
}

async function claim(student, btn) {
  const ok = await confirmDialog({
    badge: "👋", title: `Czy to na pewno Ty?`, text: student.name, yes: "Tak, to ja", no: "Wróć",
  });
  if (!ok) return;
  $("reconnect-error").textContent = "";
  btn.disabled = true;
  try {
    const result = await connection.invoke("Claim", room, student.id);
    if (result.status === "Ok") storageSet(tokenKey(), result.token);
    else if (result.status === "NotAvailable")
      $("reconnect-error").textContent = `${student.name} jest już połączony na innym komputerze. Jeśli to Ty – poproś nauczyciela o odłączenie.`;
  } catch (e) {
    $("reconnect-error").textContent = "Brak połączenia z serwerem.";
    return;
  } finally {
    btn.disabled = false;
  }
  await refresh();
}

let refreshSeq = 0;

async function refresh() {
  const seq = ++refreshSeq;
  try {
    for (;;) {
      if (!room) {
        const list = await connection.invoke("GetRooms");
        if (seq !== refreshSeq) return; // ignorujemy odpowiedzi na starsze zapytania
        if (list.length === 1) { setRoom(list[0].code); continue; }
        if (list.length === 0) {
          renderRoomChip(null);
          showWaiting("Teraz nie trwa żadna lekcja", "Poczekaj, aż nauczyciel ją rozpocznie – strona przełączy się sama.");
        } else renderRoomChoices(list);
        return;
      }
      const token = storageGet(tokenKey());
      const result = await connection.invoke("GetView", room, token);
      if (seq !== refreshSeq) return;
      if (!result) {
        // Nie ma takiego pokoju (zły link albo pokój usunięty). Bez linku – wracamy do wyboru.
        if (!pinned) { setRoom(null); continue; }
        renderRoomChip(null);
        showWaiting("Nie ma takiego pokoju", `Sprawdź link od nauczyciela (kod „${room}”).`, false);
        return;
      }
      // Lekcja w wybranym pokoju się skończyła (albo jeszcze nie zaczęła) – bez linku wracamy do wyboru pokoju.
      if (result.view.state === "waiting" && !pinned) { setRoom(null); continue; }
      renderRoomChip(result.name);
      render(result.view, token);
      renderAwards(result.view.state === "active" ? result.awards : null, token);
      return;
    }
  } catch (e) {
    console.error(e);
  }
}

// Każde zadanie dostaje losowo jedną animację i trzyma ją do końca sesji (zapis w localStorage
// razem z tokenem ucznia). Losujemy spośród najrzadziej użytych, żeby kolejne zadania się różniły.
function animationFor(number) {
  const token = storageGet(tokenKey());
  let saved = {};
  try { saved = JSON.parse(storageGet(ANIM_KEY) ?? "{}"); } catch { /* uszkodzony wpis */ }
  if (saved.token !== token) saved = { token, tasks: {} };
  if (!Celebrate.kinds.includes(saved.tasks[number])) {
    const used = Object.values(saved.tasks);
    const counts = Celebrate.kinds.map(k => used.filter(u => u === k).length);
    const min = Math.min(...counts);
    const candidates = Celebrate.kinds.filter((_, i) => counts[i] === min);
    saved.tasks[number] = candidates[Math.floor(Math.random() * candidates.length)];
    storageSet(ANIM_KEY, JSON.stringify(saved));
  }
  return saved.tasks[number];
}

const MAX_RESULT_IMAGES = 3;

async function responseError(res) {
  const text = await res.text();
  try { const data = JSON.parse(text); if (typeof data === "string") return data; } catch { /* zwykły tekst */ }
  return text || "Nie udało się wysłać obrazka.";
}

// Obrazki do odpowiedzi (Ctrl+V, przeciągnięcie, przycisk) od razu idą na serwer; w szkicu zostaje ich Id.
async function addImages(files) {
  const number = formFor;
  const d = drafts.get(number);
  const images = [...files].filter(f => RichText.IMAGE_TYPES.includes(f.type) || f.type.startsWith("image/"));
  if (!d || images.length === 0) return;
  $("result-error").textContent = "";
  for (const file of images) {
    if (d.images.length >= MAX_RESULT_IMAGES) {
      $("result-error").textContent = `Możesz dołączyć najwyżej ${MAX_RESULT_IMAGES} obrazki.`;
      break;
    }
    uploading++;
    renderDraftImages();
    try {
      const blob = await RichText.shrinkImage(file);
      const res = await fetch(`api/student/result-images?token=${encodeURIComponent(storageGet(tokenKey()) ?? "")}`, {
        method: "POST", headers: { "Content-Type": blob.type }, body: blob,
      });
      if (!res.ok) throw new Error(res.status === 413 ? "Obrazek jest za duży." : await responseError(res));
      d.images.push((await res.json()).id);
      saveDrafts();
    } catch (e) {
      $("result-error").textContent = e.message || "Nie udało się wysłać obrazka.";
    } finally {
      uploading--;
      if (formFor === number) renderDraftImages();
    }
  }
}

$("result-text").addEventListener("input", () => {
  const d = drafts.get(formFor);
  if (d) {
    d.text = $("result-text").value;
    saveDrafts();
  }
  markAnswerTab();
});
// Ctrl+V ze zrzutem ekranu działa w całym oknie – na zakładce treści przenosi do odpowiedzi.
$("task-view").addEventListener("paste", ev => {
  const files = [...(ev.clipboardData?.files ?? [])];
  if (files.length === 0 || !drafts.get(formFor)) return; // zwykły tekst wkleja się sam
  ev.preventDefault();
  if (taskTab !== "answer") showTaskTab("answer");
  addImages(files);
});
$("result-edit").addEventListener("dragover", ev => { ev.preventDefault(); });
$("result-edit").addEventListener("drop", ev => {
  if (!ev.dataTransfer?.files?.length) return;
  ev.preventDefault();
  addImages(ev.dataTransfer.files);
});
for (const [button, input] of [["result-add-image", "result-file"], ["result-take-photo", "result-camera"]]) {
  $(button).addEventListener("click", () => $(input).click());
  $(input).addEventListener("change", () => {
    addImages($(input).files);
    $(input).value = "";
  });
}
if (touch) $("result-text").placeholder = "Wpisz odpowiedź albo zrób zdjęcie, np. zeszytu…";

$("result-submit").addEventListener("click", async () => {
  const t = lastTasks.find(x => x.number === viewedTask);
  const d = drafts.get(formFor);
  if (!t || !d || uploading > 0) return;
  const empty = d.text.trim() === "" && d.images.length === 0;
  const ok = await confirmDialog({
    badge: t.number,
    title: t.requiresApproval ? "Wysłać zadanie do sprawdzenia?" : "Czy zadanie jest zrobione?",
    text: empty ? "Bez odpowiedzi – tylko informacja, że skończyłeś." : (t.title || `Zadanie ${t.number}`),
    yes: t.requiresApproval ? "Tak, wyślij" : "Tak, zrobione ✓",
    no: "Jeszcze nie",
  });
  if (!ok) return;
  submitting = true;
  showCooldowns();
  try {
    const error = await connection.invoke("Submit", room, storageGet(tokenKey()), t.number, d.text, d.images);
    if (error) {
      $("result-error").textContent = error;
      return;
    }
    drafts.delete(t.number);
    saveDrafts();
    formFor = null;
    $("task-view").close(); // po wysłaniu okno znika (animacja / status widać na kafelku)
  } catch (e) {
    console.error(e);
    $("result-error").textContent = "Brak połączenia z serwerem.";
  } finally {
    submitting = false;
    await refresh();
    showCooldowns();
  }
});

$("result-withdraw").addEventListener("click", async () => {
  const t = lastTasks.find(x => x.number === viewedTask);
  if (!t) return;
  const ok = await confirmDialog({
    badge: "↩", title: "Cofnąć zgłoszenie?", text: "Będziesz mógł poprawić odpowiedź i wysłać ją jeszcze raz.",
    yes: "Tak, cofnij", no: "Nie",
  });
  if (!ok) return;
  try {
    if (!await connection.invoke("Withdraw", room, storageGet(tokenKey()), t.number))
      $("result-error").textContent = "Nauczyciel już sprawdził to zadanie.";
  } catch (e) {
    console.error(e);
  } finally {
    await refresh();
  }
});

$("login-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  const firstName = $("first-name").value.trim();
  const lastName = $("last-name").value.trim();
  $("login-error").textContent = "";
  if (!firstName || !lastName) return;
  try {
    const result = await connection.invoke("Join", room, firstName, lastName);
    switch (result.status) {
      case "Ok":
        storageSet(tokenKey(), result.token);
        storageSet(FIRST_NAME_KEY, firstName);
        storageSet(LAST_NAME_KEY, lastName);
        break;
      case "RosterOnly":
        break; // nauczyciel właśnie wczytał listę – odświeżenie pokaże wybór z listy
      case "NameTaken":
        $("login-error").textContent = "Ktoś o tym imieniu i nazwisku już jest na lekcji. Jeśli to Ty – poproś nauczyciela o odłączenie.";
        return;
      case "InvalidName":
        $("login-error").textContent = "Imię i nazwisko muszą mieć od 1 do 40 znaków.";
        return;
      default:
        break;
    }
  } catch (e) {
    $("login-error").textContent = "Brak połączenia z serwerem.";
    return;
  }
  await refresh();
});

connection.on("changed", refresh);
connection.on("rooms", refresh); // pokój z lekcją pojawił się / zniknął

$("change-room").addEventListener("click", () => { setRoom(null); refresh(); });
connection.onreconnecting(() => setStatus("Brak połączenia – łączę ponownie…", true));
connection.onreconnected(() => { setStatus("Połączono"); refresh(); });

async function start() {
  for (;;) {
    try {
      await connection.start();
      setStatus("Połączono");
      await refresh();
      return;
    } catch {
      setStatus("Brak połączenia – łączę ponownie…", true);
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}
connection.onclose(() => start());
start();

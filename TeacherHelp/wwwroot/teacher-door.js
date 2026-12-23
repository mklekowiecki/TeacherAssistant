// Panel nauczyciela – „Zamek szyfrowy”: pilot paneli przy drzwiach (otwarcie wejścia dla klasy, zielony komunikat,
// lista nieobecnych) i klasy (lista uczniów + ustawienia generatora zadań). #zamek – pilot, #zamek/klasa/<id|nowa> – edycja klasy,
// #zamek/historia[/<id>] – zapisane sesje (kto wszedł, a kto nie).
import { $, el, api, dashboardHub, setTileInfo, studentBase, emptyState } from "./teacher-common.js";
import { TOPICS, generate, fmt } from "./zamek-zadania.js";
import { renderNotice, fitNotice, imageUrl, TITLE_MAX, TEXT_MAX } from "./zamek-komunikat.js";
import { showHistory, hideHistory, refreshHistory, lessonText } from "./teacher-door-history.js";

const FLASH_MS = 4000;
// Zdjęcie z aparatu (kilka MB) zmniejszamy w przeglądarce, zanim trafi na serwer i tablet.
const IMAGE_SIDE = 1280;
const IMAGE_MAX_BYTES = 3 * 1024 * 1024; // jak DoorLockService.MaxImageBytes
const RANGES = [20, 100, 1000, 10000];

let last = { panels: [], classes: [] };
const flashes = new Map(); // id panelu → { label, timer }
let editing = null;        // edytowana klasa (null – nowa)

const hub = dashboardHub("hubs/door-teacher", render, {
  handlers: { entered: onEntered },
});

export const start = () => hub.start();
export const stop = () => hub.stop();
export const addressPath = () => "/zamek";

export function onShow(sub) {
  const match = sub?.match(/^klasa\/(.+)$/);
  const history = sub?.match(/^historia(?:\/(.+))?$/);
  if (!history) hideHistory();
  if (history) { showSection("door-history"); showHistory(history[1] ?? null); }
  else if (match) openEditor(match[1] === "nowa" ? null : match[1]);
  else showSection("door-main");
}

function showSection(id) {
  for (const s of ["door-main", "door-class", "door-history"]) $(s).classList.toggle("hidden", s !== id);
}

const timeText = iso => iso ? new Date(iso).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) : "";
// Rzeczownik męskoosobowy: 1 uczeń, 2 / 5 uczniów.
const pupilsText = n => `${n} ${n === 1 ? "uczeń" : "uczniów"}`;

// ---------- Pilot ----------

function render(d) {
  last = d;
  const open = d.panels.filter(p => p.classId);
  const active = d.panels.filter(p => p.online).length;
  setTileInfo("zamek", d.panels.length
    ? `Aktywne panele: ${active} z ${d.panels.length}` + (open.length ? ` · otwarte: ${open.map(p => p.className).join(", ")}` : "")
    : "Brak paneli – otwórz /zamek na tablecie", open.length > 0);
  renderPanels(d);
  renderClasses(d);
  refreshHistory();
}

function renderPanels(d) {
  const box = $("door-panels");
  if (!d.panels.length) {
    box.replaceChildren(emptyState({
      icon: "🔒", title: "Brak paneli",
      text: "Otwórz ten adres na tablecie przy drzwiach – pojawi się tutaj jako nowy panel.",
      code: studentBase() + "/zamek",
    }));
    return;
  }
  box.replaceChildren(...d.panels.map(p => panelCard(p, d.classes)));
}

function panelCard(p, classes) {
  const rename = el("button", { type: "button", className: "btn-ghost icon-only", title: "Zmień nazwę" });
  rename.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-edit"/></svg>';
  rename.addEventListener("click", async () => {
    const name = await ui.prompt("Nazwa panelu (np. „Sala 12”):", p.name);
    if (name === null) return;
    try { await api("PUT", `api/teacher/door/panels/${p.id}`, { name }); } catch (e) { ui.toast(e.message, "error"); }
  });
  const remove = el("button", { type: "button", className: "btn-ghost icon-only", title: "Usuń panel" });
  remove.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-trash"/></svg>';
  remove.addEventListener("click", async () => {
    if (!await ui.confirm(`Usunąć ${p.name}?\nTablet, który jest w sieci, wróci na listę jako nowy panel (zamknięty i bez nazwy).`, { yes: "Usuń", danger: true })) return;
    try { await api("DELETE", `api/teacher/door/panels/${p.id}`); } catch (e) { ui.toast(e.message, "error"); }
  });
  const status = el("span", { className: "live-pill" + (p.online ? "" : " door-offline"), textContent: p.online ? "aktywny" : "rozłączony" });

  const head = el("div", { className: "door-panel-head" },
    el("div", { className: "door-panel-title" },
      el("b", { textContent: p.name }),
      el("span", { className: "muted door-code", textContent: `kod ${p.code}` }),
      status),
    el("div", { className: "door-panel-tools" }, rename, remove));

  const card = el("div", { className: "door-panel" + (p.classId ? " is-open" : "") }, head);
  const flash = flashes.get(p.id);
  if (flash) card.append(el("div", { className: "door-flash", role: "status" }, "✓ ", el("b", { textContent: flash.label }), " otworzył(a) drzwi"));
  card.append(messageRow(p));

  if (!p.classId) {
    if (!classes.length) {
      card.append(el("p", { className: "muted", textContent: "Najpierw dodaj klasę (niżej), żeby otworzyć wejście." }));
      return card;
    }
    const select = el("select", { className: "door-select", ariaLabel: "Klasa" },
      ...classes.map(c => el("option", { value: c.id, textContent: `${c.name} (${pupilsText(c.students)})` })));
    if (classes.some(c => c.id === p.lastClassId)) select.value = p.lastClassId;
    const openBtn = el("button", { type: "button", className: "success", textContent: "Otwórz wejście" });
    openBtn.addEventListener("click", async () => {
      openBtn.disabled = true;
      try { await api("POST", `api/teacher/door/panels/${p.id}/open`, { classId: select.value }); }
      catch (e) { ui.toast(e.message, "error"); openBtn.disabled = false; }
    });
    card.append(el("div", { className: "door-open-row" },
      el("span", { className: "muted", textContent: "Zamknięte – panel pokazuje „Zamek nieczynny”." }), select, openBtn));
    if (!p.online) card.append(el("p", { className: "muted door-note", textContent: "Tablet jest teraz rozłączony – wejście zadziała, gdy się połączy." }));
    return card;
  }

  const total = p.present.length + p.absent.length;
  const close = el("button", { type: "button", className: "danger", textContent: "Zamknij wejście" });
  close.addEventListener("click", async () => {
    if (!await ui.confirm(`Zamknąć wejście ${p.name}?\nLista obecności zostaje: wróci po ponownym otwarciu tej klasy na tej samej lekcji, a potem znajdziesz ją w historii.`, { yes: "Zamknij" })) return;
    try { await api("POST", `api/teacher/door/panels/${p.id}/close`); } catch (e) { ui.toast(e.message, "error"); }
  });
  card.append(el("div", { className: "door-open-row" },
    el("span", {}, "Klasa ", el("b", { textContent: p.className }), ` · ${lessonText(p.lesson)} · weszło `, el("b", { textContent: `${p.present.length} z ${total}` }),
      p.opened ? ` · otwarte od ${timeText(p.opened)}` : ""),
    el("span", { className: "spacer" }), close));
  if (!p.online) card.append(el("p", { className: "error door-note", textContent: "Tablet rozłączony – uczniowie widzą „Zamek nieczynny”." }));
  if (p.lockSeconds > 0) card.append(lockRow(p));

  const chip = (s, present) => {
    const b = el("button", { type: "button", className: "door-chip" + (present ? " present" : ""), textContent: present ? s.name : s.surnameFirst });
    b.addEventListener("click", async () => {
      const question = present
        ? `Cofnąć wejście: ${s.name}?\nImię wróci na listę panelu.`
        : `Zaznaczyć ${s.name} jako obecną/obecnego bez zadania?`;
      if (!await ui.confirm(question, { yes: present ? "Cofnij" : "Zaznacz" })) return;
      try { await api(present ? "DELETE" : "POST", `api/teacher/door/panels/${p.id}/present/${s.id}`); }
      catch (e) { ui.toast(e.message, "error"); }
    });
    return b;
  };
  card.append(el("div", { className: "door-lists" },
    el("div", {},
      el("h4", {}, "Nieobecni ", el("span", { className: "door-count absent", textContent: p.absent.length })),
      p.absent.length
        ? el("div", { className: "door-chips" }, ...p.absent.map(s => chip(s, false)))
        : el("p", { className: "door-all", textContent: "Wszyscy są w klasie 🎉" })),
    el("div", {},
      el("h4", {}, "Weszli ", el("span", { className: "door-count", textContent: p.present.length })),
      p.present.length
        ? el("div", { className: "door-chips" }, ...p.present.slice().reverse().map(s => chip(s, true)))
        : el("p", { className: "muted", textContent: "Jeszcze nikt." }))));
  card.append(el("p", { className: "muted door-note", textContent: "Kliknij imię, aby poprawić obecność ręcznie (np. ktoś wybrał nie swoje imię)." }));
  return card;
}

// Kara za zbyt szybkie zgadywanie: odliczanie i „Pomiń karę” (panel od razu wraca do zadania, licznik od zera).
function lockRow(p) {
  const left = el("b", { className: "door-lock-left", textContent: `${p.lockSeconds} s` });
  left.dataset.until = Date.now() + p.lockSeconds * 1000;
  const skip = el("button", { type: "button", className: "secondary", textContent: "Pomiń karę" });
  skip.addEventListener("click", async () => {
    skip.disabled = true;
    try { await api("POST", `api/teacher/door/panels/${p.id}/unlock`); }
    catch (e) { ui.toast(e.message, "error"); skip.disabled = false; }
  });
  return el("div", { className: "door-lock-row", role: "status" },
    el("span", {}, "⏳ Panel zablokowany za zbyt szybkie zgadywanie – jeszcze "), left,
    el("span", { className: "spacer" }), skip);
}

// Odliczanie kar na kartach (stan przychodzi z pulpitem tylko przy zmianach).
setInterval(() => {
  for (const left of document.querySelectorAll(".door-lock-left[data-until]")) {
    const s = Math.ceil((Number(left.dataset.until) - Date.now()) / 1000);
    if (s <= 0) left.closest(".door-lock-row")?.remove();
    else left.textContent = `${s} s`;
  }
}, 1000);

// Komunikat na ekranie zamkniętego panelu (tytuł, tekst, obrazek) – wisi, dopóki go nie skasujemy.
function messageRow(p) {
  const has = !!(p.title || p.message || p.image);
  const set = el("button", { type: "button", className: "secondary", textContent: has ? "Zmień" : "📢 Komunikat na panelu" });
  set.addEventListener("click", () => editNotice(p));
  if (!has) return el("div", { className: "door-message-row" }, set);
  const clear = el("button", { type: "button", className: "btn-ghost", textContent: "Skasuj" });
  clear.addEventListener("click", async () => {
    try { await api("PUT", `api/teacher/door/panels/${p.id}/message`, { text: "" }); } catch (e) { ui.toast(e.message, "error"); }
  });
  const thumb = p.image ? [el("img", { className: "door-message-thumb", src: imageUrl(p.image), alt: "" })] : [];
  return el("div", { className: "door-message-row has-message" },
    ...(thumb.length ? thumb : [el("span", { className: "door-message-icon", textContent: "📢" })]),
    el("div", { className: "door-message-text" },
      ...(p.title ? [el("b", { textContent: p.title })] : []),
      ...(p.message ? [el("div", { textContent: p.message })] : []),
      ...(!p.title && !p.message ? [el("div", { className: "muted", textContent: "Sam obrazek" })] : []),
      ...(p.classId ? [el("small", { className: "muted", textContent: "Schowany, dopóki wejście jest otwarte." })] : [])),
    el("div", { className: "door-message-tools" }, set, clear));
}

// Okno komunikatu: tytuł, tekst i obrazek z komputera, z podglądem ekranu panelu. Zapis wysyła całość naraz.
function editNotice(p) {
  // Obrazek: dotychczasowy z serwera (keep), nowy z dysku (blob, już zmniejszony) albo żaden.
  let image = p.image ? { keep: true, src: imageUrl(p.image) } : null;

  const field = (label, value, max, rows) => {
    const area = el("textarea", { rows, maxLength: max, value: value ?? "", className: "ui-dialog-input" });
    return { area, label: el("label", { className: "door-notice-field" }, el("span", { textContent: label }), area) };
  };
  const title = field("Tytuł – duży napis (może mieć kilka wierszy)", p.title, TITLE_MAX, 2);
  const text = field("Tekst – mniejszy, pod tytułem (bez tytułu – duży)", p.message, TEXT_MAX, 3);
  const file = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", className: "hidden" });
  const pick = el("button", { type: "button", className: "secondary", textContent: "🖼 Wybierz obrazek…" });
  const drop = el("button", { type: "button", className: "btn-ghost", textContent: "Usuń obrazek" });
  const imageInfo = el("span", { className: "muted" });
  const screen = el("div");
  const preview = el("div", { className: "door-notice-preview", ariaLabel: "Podgląd ekranu panelu" },
    el("div", { className: "door-notice-screen" }, screen),
    el("div", { className: "door-notice-closed", textContent: "🔒 Zamek nieczynny" }));
  const error = el("p", { className: "door-notice-error", role: "alert" });
  const cancel = el("button", { type: "button", className: "secondary", textContent: "Anuluj" });
  const save = el("button", { type: "submit", textContent: "Pokaż na panelu" });

  const form = el("form", { className: "confirm-body door-notice-body" },
    el("h2", { textContent: `Komunikat na panelu ${p.name}` }),
    el("p", { className: "muted", textContent: "Pokazuje się, gdy wejście jest zamknięte. Wisi, dopóki go nie skasujesz. Ctrl+Enter – zapisz." }),
    title.label, text.label,
    el("div", { className: "door-notice-image" }, pick, drop, imageInfo, file),
    el("div", { className: "door-notice-label", textContent: "Podgląd" }), preview,
    error,
    el("div", { className: "confirm-actions" }, cancel, save));
  const dlg = el("dialog", { className: "confirm door-notice-dialog" }, form);
  document.body.append(dlg);

  const update = () => {
    drop.classList.toggle("hidden", !image);
    imageInfo.textContent = image ? (image.keep ? "obrazek na panelu" : image.name) : "bez obrazka";
    renderNotice(screen, { title: title.area.value.trim(), text: text.area.value.trim(), src: image?.src });
  };
  const resize = () => fitNotice(screen);
  title.area.addEventListener("input", update);
  text.area.addEventListener("input", update);
  pick.addEventListener("click", () => file.click());
  drop.addEventListener("click", () => { image = null; update(); });
  file.addEventListener("change", async () => {
    const chosen = file.files[0];
    file.value = "";
    if (!chosen) return;
    error.textContent = "";
    try {
      const blob = await shrinkImage(chosen);
      if (image?.blob) URL.revokeObjectURL(image.src);
      image = { blob, name: chosen.name, src: URL.createObjectURL(blob) };
      update();
    } catch (e) {
      error.textContent = e.message;
    }
  });
  form.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); form.requestSubmit(); }
  });
  cancel.addEventListener("click", () => dlg.close());
  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    const body = new FormData();
    body.append("title", title.area.value);
    body.append("text", text.area.value);
    if (image?.keep) body.append("keepImage", "1");
    if (image?.blob) body.append("image", image.blob, image.blob.type === "image/png" ? "obrazek.png" : "obrazek.jpg");
    save.disabled = true;
    error.textContent = "";
    try {
      await api("PUT", `api/teacher/door/panels/${p.id}/message`, body);
      dlg.close();
    } catch (e) {
      error.textContent = e.message;
      save.disabled = false;
    }
  });
  addEventListener("resize", resize);
  dlg.addEventListener("close", () => {
    removeEventListener("resize", resize);
    if (image?.blob) URL.revokeObjectURL(image.src);
    dlg.remove();
  });
  dlg.showModal();
  update(); // po showModal – dopasowanie czcionek potrzebuje widocznego podglądu
  title.area.focus();
}

// Obrazek z dysku → najwyżej IMAGE_SIDE px na dłuższym boku. PNG zostaje PNG (przezroczystość), reszta – JPEG;
// za duży PNG też idzie jako JPEG (na ciemnym ekranie panelu czarne tło w miejscu przezroczystego nie przeszkadza).
async function shrinkImage(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error("Tego pliku nie da się otworzyć jako obrazka (obsługiwane: JPEG, PNG, WebP)."); }
  const scale = Math.min(1, IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = el("canvas", { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const encode = (type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality));
  let blob = file.type === "image/png" ? await encode("image/png") : null;
  if (!blob || blob.size > IMAGE_MAX_BYTES) blob = await encode("image/jpeg", 0.85);
  if (!blob || blob.size > IMAGE_MAX_BYTES) throw new Error("Obrazek jest za duży nawet po zmniejszeniu.");
  return blob;
}

function onEntered(panelId, label) {
  const old = flashes.get(panelId);
  if (old) clearTimeout(old.timer);
  flashes.set(panelId, {
    label,
    timer: setTimeout(() => { flashes.delete(panelId); renderPanels(last); }, FLASH_MS),
  });
  renderPanels(last);
}

function renderClasses(d) {
  const box = $("door-classes");
  if (!d.classes.length) {
    box.replaceChildren(emptyState({ icon: "👩‍🎓", title: "Brak klas", text: "Dodaj klasę: listę uczniów i rodzaje zadań na panelu." }));
    return;
  }
  box.replaceChildren(...d.classes.map(c => el("a", { className: "door-class-row", href: `#zamek/klasa/${c.id}` },
    el("b", { textContent: c.name }),
    el("span", { className: "muted", textContent: pupilsText(c.students) }),
    el("span", { className: "door-class-edit", textContent: "Edytuj →" }))));
}

// ---------- Edycja klasy ----------

function buildTopics() {
  $("door-topics").replaceChildren(...Object.entries(TOPICS).map(([key, label]) =>
    el("label", { className: "door-check" }, el("input", { type: "checkbox", value: key }), " " + label)));
  $("door-range").replaceChildren(...RANGES.map(n => el("option", { value: n, textContent: `do ${fmt(n)}` })));
}

async function openEditor(id) {
  showSection("door-class");
  if (!$("door-topics").children.length) buildTopics();
  $("door-class-error").textContent = "";
  editing = null;
  let cls = { name: "", students: [], settings: { topics: ["add", "sub"], maxNumber: 100, decimals: false, newTaskAfterError: false } };
  if (id) {
    try {
      cls = await (await api("GET", `api/teacher/door/classes/${encodeURIComponent(id)}`)).json();
      editing = cls;
    } catch (e) {
      ui.toast(e.message, "error");
      location.hash = "#zamek";
      return;
    }
  }
  $("door-class-title").textContent = editing ? `Klasa ${cls.name}` : "Nowa klasa";
  $("door-class-delete").classList.toggle("hidden", !editing);
  $("door-name").value = cls.name;
  $("door-students").value = cls.students.map(s => s.name).join("\n");
  for (const box of $("door-topics").querySelectorAll("input")) box.checked = cls.settings.topics.includes(box.value);
  if (![...$("door-range").options].some(o => Number(o.value) === cls.settings.maxNumber))
    $("door-range").append(el("option", { value: cls.settings.maxNumber, textContent: `do ${fmt(cls.settings.maxNumber)}` }));
  $("door-range").value = String(cls.settings.maxNumber);
  $("door-decimals").checked = cls.settings.decimals;
  $(cls.settings.newTaskAfterError ? "door-after-new" : "door-after-same").checked = true;
  updateCount();
  renderSamples();
  $("door-name").focus();
}

function formSettings() {
  return {
    topics: [...$("door-topics").querySelectorAll("input:checked")].map(b => b.value),
    maxNumber: Number($("door-range").value),
    decimals: $("door-decimals").checked,
    newTaskAfterError: $("door-after-new").checked,
  };
}

const studentLines = () => $("door-students").value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);

function updateCount() {
  $("door-students-count").textContent = pupilsText(studentLines().length);
}

function renderSamples() {
  const s = formSettings();
  if (!s.topics.length) {
    $("door-samples").replaceChildren(el("li", { className: "error", textContent: "Wybierz co najmniej jeden rodzaj zadań." }));
    return;
  }
  $("door-samples").replaceChildren(...Array.from({ length: 4 }, () => {
    const t = generate(s);
    return el("li", {}, `${t.prompt} = `, el("b", { textContent: fmt(t.answer) }), t.unit ? ` ${t.unit}` : "");
  }));
}

// Z dziennika lista często jest „Nazwisko Imię” – panel pokazuje „Imię N.”, więc odwracamy kolejność.
$("door-swap").addEventListener("click", () => {
  $("door-students").value = studentLines().map(line => {
    const words = line.split(/\s+/);
    // „Kowalski Jan Maria” → „Jan Maria Kowalski”: nazwisko (pierwsze słowo) na koniec.
    return words.length < 2 ? line : [...words.slice(1), words[0]].join(" ");
  }).join("\n");
});
$("door-students").addEventListener("input", updateCount);
$("door-settings").addEventListener("change", renderSamples);
$("door-samples-more").addEventListener("click", renderSamples);

$("door-class-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  $("door-class-error").textContent = "";
  const body = { name: $("door-name").value, students: studentLines(), settings: formSettings() };
  try {
    await api(editing ? "PUT" : "POST", editing ? `api/teacher/door/classes/${editing.id}` : "api/teacher/door/classes", body);
    ui.toast("Zapisano klasę.", "success");
    location.hash = "#zamek";
  } catch (e) {
    $("door-class-error").textContent = e.message;
  }
});

$("door-class-delete").addEventListener("click", async () => {
  if (!editing) return;
  const openOn = last.panels.filter(p => p.classId === editing.id).map(p => p.name);
  const extra = openOn.length ? `\nWejście jest teraz otwarte dla tej klasy (${openOn.join(", ")}) – zostanie zamknięte.` : "";
  if (!await ui.confirm(`Usunąć klasę ${editing.name} z listą uczniów?${extra}`, { yes: "Usuń", danger: true })) return;
  try {
    await api("DELETE", `api/teacher/door/classes/${editing.id}`);
    location.hash = "#zamek";
  } catch (e) {
    ui.toast(e.message, "error");
  }
});

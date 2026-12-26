// Panel nauczyciela – historia Zamka w pokoju (#lekcja/<kod>/zamek/historia): zapisane sesje jego klas (klasa, data, lekcja) i w każdej, kto wszedł, a kto nie.
// Służy do uzupełnienia dziennika: kopiowanie nieobecnych i ręczna zmiana obecności, bez statystyk.
import { $, el, api, emptyState } from "./teacher-common.js";
import { roomApi, roomPage } from "./lesson-state.js";
import { selfResults } from "./teacher-self-results.js";

const PAGE = 30;
let shown = false;    // czy historia jest na ekranie
let sessionId = null; // null – lista, inaczej jedna sesja
let limit = PAGE;
let classFilter = "";
let request = 0;      // numer ostatniego pobrania – spóźnione odpowiedzi pomijamy

export const lessonText = lesson => lesson ? `lekcja ${lesson}` : "poza lekcjami";
const dateFmt = new Intl.DateTimeFormat("pl-PL", { weekday: "short", day: "numeric", month: "long", year: "numeric" });
const dateText = iso => dateFmt.format(new Date(`${iso}T12:00:00`));

export function showHistory(id) {
  shown = true;
  sessionId = id;
  limit = PAGE;
  $("door-history-title").textContent = id ? "Sesja" : "Historia";
  $("door-history-info").textContent = "";
  $("door-history-back").href = roomPage(id ? "zamek/historia" : "zamek");
  $("door-history-body").replaceChildren();
  load();
}

export function hideHistory() { shown = false; }

/** Coś się zmieniło na zamku – odświeżamy to, co widać. */
export function refreshHistory() { if (shown) load(); }

async function load() {
  const mine = ++request;
  const id = sessionId;
  try {
    const data = await (await api("GET", `${roomApi()}/door/sessions${id ? `/${encodeURIComponent(id)}` : ""}`)).json();
    if (mine !== request || !shown) return;
    if (id) renderSession(data); else renderList(data);
  } catch (e) {
    if (mine !== request || !shown) return;
    if (id) $("door-history-body").replaceChildren(el("p", { className: "muted", textContent: "Nie ma takiej sesji w historii." }));
    else ui.toast(e.message, "error");
  }
}

function renderList(sessions) {
  $("door-history-info").textContent = "Kto wszedł, a kto nie – do uzupełnienia dziennika. Historia kasuje się sama 31 sierpnia.";
  const body = $("door-history-body");
  if (!sessions.length) {
    body.replaceChildren(emptyState({ icon: "🗓️", title: "Brak sesji", text: "Sesja pojawi się tutaj, gdy ktoś wejdzie." }));
    return;
  }
  const names = [...new Set(sessions.map(s => s.className))].sort((a, b) => a.localeCompare(b, "pl"));
  if (!names.includes(classFilter)) classFilter = "";
  const filter = el("select", { className: "door-select", ariaLabel: "Klasa" },
    el("option", { value: "", textContent: "Wszystkie klasy" }), ...names.map(n => el("option", { value: n, textContent: n })));
  filter.value = classFilter;
  filter.addEventListener("change", () => { classFilter = filter.value; limit = PAGE; renderList(sessions); });

  const matching = sessions.filter(s => !classFilter || s.className === classFilter);
  const rows = matching.slice(0, limit).map(s => el("a", { className: "door-class-row", href: roomPage(`zamek/historia/${s.id}`) },
    el("span", { className: "door-history-when", textContent: dateText(s.date) }),
    el("b", { textContent: s.className }),
    el("span", { className: "muted", textContent: `${lessonText(s.lesson)} · ${s.panelName}${s.open ? " · trwa" : ""}` }),
    el("span", { textContent: s.absent ? `nieobecni: ${s.absent}` : "wszyscy obecni" })));
  body.replaceChildren(el("div", { className: "door-row" }, filter), ...rows);
  if (matching.length > limit) {
    const more = el("button", { type: "button", className: "btn-ghost", textContent: "Pokaż starsze" });
    more.addEventListener("click", () => { limit += PAGE; renderList(sessions); });
    body.append(el("div", { className: "door-row" }, more));
  }
}

function renderSession(s) {
  $("door-history-title").textContent = `Klasa ${s.className} · ${dateText(s.date)} · ${lessonText(s.lesson)}`;
  $("door-history-info").textContent = s.panelName + (s.open ? " · sesja trwa, wejście jest otwarte" : "");

  const copy = el("button", { type: "button", textContent: "Kopiuj nieobecnych" });
  copy.addEventListener("click", async () => {
    const text = `Nieobecni – klasa ${s.className}, ${dateText(s.date)}, ${lessonText(s.lesson)}:\n`
      + (s.absent.length ? s.absent.map((a, i) => `${i + 1}. ${a.surnameFirst}`).join("\n") : "wszyscy obecni");
    if (await copyText(text)) ui.toast("Skopiowano listę do schowka.");
    else ui.toast("Nie udało się skopiować listy.", "error");
  });
  const remove = el("button", { type: "button", className: "danger", textContent: "Usuń sesję", disabled: s.open,
    title: s.open ? "Najpierw zamknij wejście" : "" });
  remove.addEventListener("click", async () => {
    if (!await ui.confirm(`Usunąć tę sesję z historii${s.self ? " razem z samooceną" : ""}?\nNie da się tego cofnąć.`, { yes: "Usuń", danger: true })) return;
    try {
      await api("DELETE", `${roomApi()}/door/sessions/${s.id}`);
      location.hash = roomPage("zamek/historia");
    } catch (e) { ui.toast(e.message, "error"); }
  });

  $("door-history-body").replaceChildren(
    el("div", { className: "door-lists" },
      list(s, "Nieobecni", s.absent, false),
      list(s, "Obecni", s.present, true)),
    el("p", { className: "muted door-note", textContent: "Kliknij ucznia, aby zmienić jego obecność." }),
    ...(s.self ? [selfResults(s.self, () => renderSession(s))] : []),
    el("div", { className: "door-row" }, copy, el("span", { className: "spacer" }), remove));
}

function list(s, title, students, present) {
  return el("div", {},
    el("h4", {}, `${title} `, el("span", { className: "door-count" + (present ? "" : " absent"), textContent: students.length })),
    students.length
      ? el("div", { className: "door-chips" }, ...students.map(x => chip(s, x, present)))
      : el("p", { className: present ? "muted" : "door-all", textContent: present ? "Nikt." : "Wszyscy obecni 🎉" }));
}

function chip(s, student, present) {
  const b = el("button", { type: "button", className: "door-chip" + (present ? " present" : ""), textContent: student.surnameFirst });
  b.addEventListener("click", async () => {
    const lastOne = present && s.present.length === 1 && !s.self?.sent.length;
    const question = `Zmienić status: ${student.surnameFirst} – ${present ? "nieobecny/a" : "obecny/a"}?`
      + (lastOne ? "\nNikt nie będzie obecny, więc sesja zniknie z historii." : "");
    if (!await ui.confirm(question, { yes: "Zmień" })) return;
    try { await api(present ? "DELETE" : "POST", `${roomApi()}/door/sessions/${s.id}/present/${student.id}`); }
    catch (e) { ui.toast(e.message, "error"); }
    if (shown) load();
  });
  return b;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Zwykłe HTTP: schowek przez zaznaczenie tekstu.
    const area = el("textarea", { value: text });
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

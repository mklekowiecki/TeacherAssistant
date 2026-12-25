// Panel nauczyciela, mBot2 – podgląd jednego ucznia na żywo: program z jego edytora i ekran CyberPi jego robota.
// Strona ucznia przysyła je tylko wtedy, gdy podgląd jest otwarty (peekView w mbot.js); serwer niczego nie zapamiętuje.
import { $, el } from "./teacher-common.js";
import { BLANK_SCREEN, paintLeds, paintScreen } from "./mbot-screen.js";

let hub = null;
let onChange = null;       // podgląd się otworzył, zamknął albo zmienił ucznia
let board = null;          // kod planszy
let who = null;            // oglądany uczeń { name, robot }; robot null – nie ma go teraz na planszy
let editor = null;
let marks = [];            // podświetlone linie: { handle, className }

export function setup(teacherHub, changed) {
  hub = teacherHub;
  onChange = changed;
}

export const isShown = person => !!who && who.name === person.name && (who.robot ?? person.robot) === person.robot;

/** Podgląd ucznia z listy „Uczniowie” (person ma numer robota). */
export function show(code, person) {
  board = code;
  who = { name: person.name, robot: null };
  $("mbot-peek").classList.remove("hidden");
  $("mbot-peek-name").textContent = person.name;
  editor ??= window.CodeMirror($("mbot-peek-code"), { mode: "python", lineNumbers: true, readOnly: true, undoDepth: 0 });
  paint({ code: "", lines: [], state: "", tone: "", crash: null, errors: [], screen: BLANK_SCREEN, leds: [] });
  editor.scrollTo(0, 0);
  editor.refresh();
  follow(person.robot);
  $("mbot-peek").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

export function close() {
  if (!who) return;
  who = null;
  $("mbot-peek").classList.add("hidden");
  hub.invoke("Unpeek").catch(() => { /* bez połączenia serwer i tak już nas nie zna */ });
  onChange();
}

/** Nowa lista uczniów: oglądany mógł wyjść, wrócić (także na inny numer) albo odświeżyć stronę. */
export function onPeople(code, people) {
  if (!who || code !== board) return;
  const here = people.filter(p => p.robot && p.name === who.name);
  follow((here.find(p => p.robot === who.robot) ?? here[0])?.robot ?? null);
}

async function follow(robot) {
  const asked = who;
  const changed = who.robot !== robot;
  who.robot = robot;
  if (changed) {
    $("mbot-peek-robot").textContent = robot ? `robot nr ${robot}` : "";
    $("mbot-peek").classList.toggle("away", !robot);
    note(robot ? "Czekam na program z komputera ucznia…" : "Tego ucznia nie ma teraz na planszy. Podgląd wróci, gdy znów wejdzie.");
    onChange();
  }
  // Pytamy za każdym razem, także o ten sam numer: po odświeżeniu strony uczeń ma nowe połączenie. Serwer pomija powtórki.
  try { await (robot ? hub.invoke("Peek", board, robot) : hub.invoke("Unpeek")); }
  catch (e) {
    console.error(e);
    if (who === asked) ui.toast("Nie udało się otworzyć podglądu – sprawdź połączenie z serwerem", "error");
  }
}

/** Podgląd z serwera; spóźniony, po przełączeniu na innego ucznia, się nie liczy. */
export function onView(code, robot, view) {
  if (!who || code !== board || robot !== who.robot) return;
  paint(view);
  note(view.submitted ? "To program zgłoszony do pokazu – ten właśnie jedzie. W edytorze uczeń ma już inną wersję." : "");
}

const note = text => { $("mbot-peek-note").textContent = text; };

/** view – to, co przysłała strona ucznia (peekView w mbot.js). */
function paint(view) {
  const crash = view.crash ? [view.crash] : [];
  setCode(view.code);
  setMarks([
    ...view.lines.map(line => ({ line, className: "mbot-line-run" })),
    ...view.errors.map(({ line }) => ({ line, className: "mbot-line-error" })),
    ...crash.map(({ line }) => ({ line, className: "mbot-line-crash" })),
  ]);
  $("mbot-peek-state").textContent = view.state;
  $("mbot-peek-state").className = `mbot-peek-state ${view.tone}`;
  $("mbot-peek-problems").replaceChildren(...[...crash, ...view.errors].map(({ text }) => el("li", { textContent: text })));
  paintScreen($("mbot-peek-screen"), view.screen);
  paintLeds($("mbot-peek-leds"), view.leds);
}

/** Zmienia tylko to, co uczeń zmienił – inaczej każda litera gubiłaby przewinięcie i zaznaczenie nauczyciela. */
function setCode(next) {
  const old = editor.getValue();
  if (old === next) return;
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let end = 0;
  while (end < Math.min(old.length, next.length) - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
  editor.replaceRange(next.slice(start, next.length - end), editor.posFromIndex(start), editor.posFromIndex(old.length - end));
}

function setMarks(next) {
  for (const m of marks) editor.removeLineClass(m.handle, "background", m.className);
  marks = next.filter(m => m.line >= 1 && m.line <= editor.lineCount())
    .map(m => ({ className: m.className, handle: editor.addLineClass(m.line - 1, "background", m.className) }));
}

$("mbot-peek-close").addEventListener("click", close);

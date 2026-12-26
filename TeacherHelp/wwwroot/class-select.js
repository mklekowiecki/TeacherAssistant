// Wybór klasy poza pokojem (mBot2, monitor Zamka): klasy wszystkich pokoi, podzielone na pokoje.
// Pierwszy jest pokój ostatnio używany w tej przeglądarce.
import { lastRoom } from "./lesson-state.js";

/**
 * groups: [{ code, name, classes: [{ id, name, students }] }] – jak GET api/teacher/classes.
 * value – klasa do zaznaczenia (domyślnie dotychczasowa), empty – podpis pozycji bez klasy (brak = nie ma takiej pozycji).
 */
export function fillClassSelect(select, groups, { value = select.value, empty } = {}) {
  const last = lastRoom();
  const ordered = [...groups].sort((a, b) => (b.code === last) - (a.code === last));
  // Zwinięta lista nie pokazuje pokoju, więc przy takiej samej nazwie w dwóch pokojach dopisujemy go do klasy.
  const names = groups.flatMap(g => g.classes.map(c => c.name));
  const text = (g, c) => `${c.name} (${c.students})` + (names.indexOf(c.name) !== names.lastIndexOf(c.name) ? ` · ${g.name}` : "");
  select.replaceChildren(...(empty ? [new Option(empty, "")] : []), ...ordered.map(g => {
    const group = document.createElement("optgroup");
    group.label = g.name;
    group.append(...g.classes.map(c => new Option(text(g, c), c.id)));
    return group;
  }));
  if ([...select.options].some(o => o.value === value)) select.value = value;
}

/** Klasy z pulpitu Zamka (każda z kodem i nazwą pokoju) → grupy dla fillClassSelect. */
export function byRoom(classes) {
  const groups = new Map();
  for (const c of classes) {
    if (!groups.has(c.room)) groups.set(c.room, { code: c.room, name: c.roomName, classes: [] });
    groups.get(c.room).classes.push(c);
  }
  return [...groups.values()];
}

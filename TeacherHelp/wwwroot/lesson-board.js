// Panel nauczyciela, aplikacja „Lekcja” – tablica trwającej lekcji w 3D (board-3d-lesson.js): wczytanie sceny i przełączniki
// „Tablica w 3D” i „Ruch tablicy” w menu „⋯”. Domyślnie 3D tam, gdzie jest karta graficzna, a ruch włączony niezależnie
// od ustawień Windows (jak „Animacje” u ucznia); wybór pamięta przeglądarka.
// HTML tablicy jest ten sam w obu wersjach, więc reszta modułów lekcji o scenie nie wie.
import { $ } from "./teacher-common.js";

const BOARD_KEY = "teacherhelp.lessonBoard", MOTION_KEY = "teacherhelp.lessonBoardMotion";
const saved = key => { try { return localStorage.getItem(key); } catch { return null; } };
const save = (key, value) => { try { localStorage.setItem(key, value); } catch { /* bez zapamiętywania */ } };

let wants3d = (saved(BOARD_KEY) ?? (ui.hasGraphicsCard() ? "3d" : "flat")) === "3d";
let moves = saved(MOTION_KEY) !== "0";
let scene = null;      // null – płaska albo 3D jeszcze się wczytuje (wtedy widać płaską)
let loading = false;

/** Pozycje menu „⋯” (lesson-header.js). */
export const boardMenu = () => [
  { label: "Tablica w 3D", checked: wants3d, title: "Wyłącz, jeśli panel działa wolno na tym komputerze", onClick: toggleBoard },
  ...(wants3d ? [{ label: "Ruch tablicy", checked: moves, title: "Kamera podąża za myszą, a kartki przesuwają się płynnie", onClick: toggleMotion }] : []),
];

/** Wołane po narysowaniu lekcji. Scenę tworzymy raz; gdy lekcji nie widać, sama się wstrzymuje. */
export async function showBoard() {
  document.body.classList.toggle("tboard-3d", wants3d);
  if (!wants3d) {
    scene?.dispose();
    scene = null;
    document.body.classList.remove("tboard-live");
    return;
  }
  if (scene || loading) return;
  loading = true;
  try {
    const { createLessonBoard } = await import("./board-3d-lesson.js");
    if (!wants3d) return; // w czasie wczytywania ktoś wrócił do płaskiej
    scene = createLessonBoard({
      board: $("session").querySelector(".board"),
      motion: () => moves,
      onReady: () => document.body.classList.add("tboard-live"),
      onLost: () => { scene = null; document.body.classList.remove("tboard-live"); setTimeout(showBoard, 500); },
    });
  } catch (e) {
    console.warn("Tablica 3D:", e);
    wants3d = false; // tylko na tę wizytę
    document.body.classList.remove("tboard-3d");
  } finally {
    loading = false;
  }
}

function toggleBoard() {
  wants3d = !wants3d;
  save(BOARD_KEY, wants3d ? "3d" : "flat");
  showBoard();
}

function toggleMotion() {
  moves = !moves;
  save(MOTION_KEY, moves ? "1" : "0");
  scene?.refresh();
}

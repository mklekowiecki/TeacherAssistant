// Panel nauczyciela, aplikacja „Lekcja” – tablica trwającej lekcji w 3D (board-3d-lesson.js): wczytanie sceny i przełączniki
// „Tablica w 3D” i „Ruch tablicy” w menu „⋯”. Domyślnie 3D tam, gdzie jest karta graficzna, a ruch włączony niezależnie
// od ustawień Windows (jak „Animacje” u ucznia); wybór pamięta przeglądarka. Do pierwszej klatki sceny zamiast tablicy widać
// ekran wczytywania (#board-splash, style w style.css) – płaska pokazuje się tylko wtedy, gdy ma zostać.
// HTML tablicy jest ten sam w obu wersjach, więc reszta modułów lekcji o scenie nie wie.
import { $ } from "./teacher-common.js";

const BOARD_KEY = "teacherhelp.lessonBoard", MOTION_KEY = "teacherhelp.lessonBoardMotion";
const saved = key => { try { return localStorage.getItem(key); } catch { return null; } };
const save = (key, value) => { try { localStorage.setItem(key, value); } catch { /* bez zapamiętywania */ } };

let wants3d = (saved(BOARD_KEY) ?? (ui.hasGraphicsCard() ? "3d" : "flat")) === "3d";
let moves = saved(MOTION_KEY) !== "0";
let scene = null;      // null – płaska albo 3D jeszcze się wczytuje
let loading = false;
let stopWaiting = null; // odwołuje czekanie na pierwszą klatkę

/** Pozycje menu „⋯” (lesson-header.js). */
export const boardMenu = () => [
  { label: "Tablica w 3D", checked: wants3d, title: "Wyłącz, jeśli panel działa wolno na tym komputerze", onClick: toggleBoard },
  ...(wants3d ? [{ label: "Ruch tablicy", checked: moves, title: "Kamera podąża za myszą, a kartki przesuwają się płynnie", onClick: toggleMotion }] : []),
];

const load = () => import("./board-3d-lesson.js");

/** Przy wejściu do pokoju: scenę pobieramy zawczasu, żeby ekran wczytywania był krótszy. */
export function preloadBoard() {
  if (wants3d) load().catch(() => { /* powie o tym showBoard */ });
}

const isLive = () => document.body.classList.contains("tboard-live");
function setLive(on) {
  document.body.classList.toggle("tboard-live", on);
  stopWaiting?.();
  stopWaiting = null;
}

/** Wołane po narysowaniu lekcji. Scenę tworzymy raz; gdy lekcji nie widać, sama się wstrzymuje. */
export async function showBoard() {
  document.body.classList.toggle("tboard-3d", wants3d);
  if (!wants3d) {
    scene?.dispose();
    scene = null;
    setLive(false);
    return;
  }
  const board = $("session").querySelector(".board");
  if (!isLive()) stopWaiting ??= ui.whenLate(board, 15, () => giveUp("nie narysowała się na czas"));
  if (scene || loading) return;
  loading = true;
  try {
    const { createLessonBoard } = await load();
    await ui.painted();
    if (!wants3d) return; // w czasie wczytywania ktoś wrócił do płaskiej
    scene = createLessonBoard({
      board,
      motion: () => moves,
      onReady: () => setLive(true),
      onLost: () => { scene = null; setLive(false); setTimeout(showBoard, 500); },
    });
  } catch (e) {
    giveUp(e);
  } finally {
    loading = false;
  }
}

/** Zostaje tablica płaska, ale tylko na tę wizytę – wyboru nie zapisujemy. */
function giveUp(why) {
  console.warn("Tablica 3D:", why);
  wants3d = false;
  showBoard();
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

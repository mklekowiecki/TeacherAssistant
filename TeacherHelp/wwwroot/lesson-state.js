// Panel nauczyciela, aplikacja „Lekcja” – stan wspólny dla modułów lesson-*.js i adresy API otwartego pokoju.
import { studentBase } from "./teacher-common.js";

export const state = {
  room: null, // kod otwartego pokoju (null = lista pokoi)
  rooms: [], // lista pokoi z serwera
  lastDashboard: null, // ostatni dashboard trwającej lekcji otwartego pokoju
  lastVersion: -1, // wersja ostatniego dashboardu (starsze wiadomości odrzucamy)
  idle: null, // czy widać okno startowe (lista zapisów odświeżana przy wejściu na nie)
  currentSave: null, // nazwa zapisu trwającej lekcji
  saveStatus: null, // ostatni autozapis otwartego pokoju { name, at, error }
};

export const currentRoom = () => state.rooms.find(r => r.code === state.room) ?? null;
/** Trwająca lekcja pokoju z listy: „7b · Ułamki”. */
export const lessonText = room => room.lesson ? `${room.lesson.className} · ${room.lesson.topic}` : "Trwa lekcja";
export const roomApi = () => `api/teacher/rooms/${encodeURIComponent(state.room)}`;
// Adres strony pokoju w panelu, np. roomPage("klasy"); bez nazwy – lekcja.
export const roomPage = (page = "", code = state.room) => `#lekcja/${encodeURIComponent(code)}${page ? `/${page}` : ""}`;
export const roomLink = code => `${studentBase()}/lekcja?pokoj=${encodeURIComponent(code)}`;
export const saveUrl = (name, action = "") => `${roomApi()}/saves/${encodeURIComponent(name)}${action}`;

// Liczniki grup w oknie „Lista klasy i grupy” tylko przy podziale na grupy (wczytana lista klasy albo ktoś ma już grupę).
export const hasGroups = d => d.rosterOnly || d.students.some(s => s.category);

// Ostatni pokój tej przeglądarki: lesson-rooms.js go wyróżnia na liście, teacher-lesson.js wchodzi do niego bez
// pytania „W tym pokoju trwa lekcja…”.
const LAST_ROOM_KEY = "teacherhelp.lastRoom";
export const lastRoom = () => { try { return localStorage.getItem(LAST_ROOM_KEY); } catch { return null; } };
export const rememberRoom = code => { try { localStorage.setItem(LAST_ROOM_KEY, code); } catch { /* bez zapamiętywania */ } };

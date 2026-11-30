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

export const roomApi = () => `api/teacher/rooms/${encodeURIComponent(state.room)}`;
export const roomLink = code => `${studentBase()}/lekcja?pokoj=${encodeURIComponent(code)}`;
export const saveUrl = (name, action = "") => `${roomApi()}/saves/${encodeURIComponent(name)}${action}`;

// Liczniki grup w oknie „Lista klasy i grupy” tylko przy podziale na grupy (wczytana lista klasy albo ktoś ma już grupę).
export const hasGroups = d => d.rosterOnly || d.students.some(s => s.category);

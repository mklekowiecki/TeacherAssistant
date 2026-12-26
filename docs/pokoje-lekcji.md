# Pokoje lekcji – specyfikacja

Status: wdrożone (ustalone w dyskusji 2026-11-25).

> Później do pokoju doszły też klasy i Zamek – patrz `klasy-w-pokoju.md`.

## Problem

Moduł Lekcja ma dziś jedną sesję na cały serwer (`SessionService` jako singleton). Gdy jeden nauczyciel
prowadzi lekcję, drugi nie może rozpocząć swojej. Zapisy lekcji leżą w jednym wspólnym katalogu.

## Założenia

- **Hasło nauczyciela zostaje jedno** (`TeacherHelp:TeacherPassword`). Odrzucona koncepcja: osobne hasła per nauczyciel.
- **Pokój** to wirtualna przestrzeń, w praktyce przypisana do jednego nauczyciela. W pokoju trwa co najwyżej jedna lekcja naraz.
- Zapisy, pliki, obrazki i uczniowie należą **do pokoju**. Pokój nie widzi zasobów innych pokoi.
- Każdy zalogowany nauczyciel widzi wszystkie pokoje i może wejść do każdego – świadomie zaakceptowane ryzyko,
  łagodzone pytaniem przy wejściu do pokoju z trwającą lekcją.
- Zmiana dotyczy **tylko modułu Lekcja**. Ankieta, budżet, obwód, wyścig i statki – bez zmian.
- Brak automatycznej migracji starych zapisów (patrz „Dotychczasowe zapisy”).

## Pokój

| Pole      | Opis |
|-----------|------|
| `code`    | Stały, unikalny kod, nadawany losowo przy tworzeniu, nigdy się nie zmienia. 6 znaków z alfabetu bez znaków mylących (`23456789abcdefghjkmnpqrstuvwxyz`), porównywany bez rozróżniania wielkości liter. Używany w linku dla ucznia i jako nazwa katalogu zapisów. |
| `name`    | Nazwa wyświetlana, np. „Sala 12 – p. Nowak”. Nie musi być unikalna, można ją zmieniać w panelu. |
| `status`  | `active` albo `deleted`. |
| `created` | Data utworzenia. |

### Plik konfiguracyjny pokoi

Osobny plik `pokoje.json` w katalogu danych aplikacji, obok zapisów (katalog programu bywa tylko do odczytu – IIS, `/opt`):

```
<SavesPath>/pokoje.json
<SavesPath>/pokoje/<code>/<zapis lekcji>/...
```

`<SavesPath>` to dotychczasowy katalog zapisów (`TeacherHelp:SavesPath`, domyślnie `%LOCALAPPDATA%\TeacherHelp\zapisy`).

```json
{
  "rooms": [
    { "code": "k7m2qx", "name": "Sala 12 – p. Nowak", "status": "active", "created": "2026-11-25T08:00:00" },
    { "code": "p4tz9a", "name": "Informatyka 2",      "status": "deleted", "created": "2026-11-20T10:15:00" }
  ]
}
```

- Serwer zapisuje plik atomowo (jak zapisy lekcji) po każdej zmianie z panelu.
- Plik jest wczytywany przy starcie serwera. Ręczna edycja (np. przywrócenie pokoju) wymaga restartu.
- Brak pliku = brak pokoi. Nauczyciel tworzy pierwszy pokój w panelu.

### Operacje

| Operacja | Kto / gdzie | Zasady |
|----------|-------------|--------|
| Utwórz   | panel | Podaje nazwę, serwer losuje kod. |
| Zmień nazwę | panel | Kod i zapisy bez zmian. |
| Usuń     | panel | Tylko zmiana statusu na `deleted`. **Niemożliwe, gdy w pokoju trwa lekcja** (najpierw trzeba ją zakończyć). Katalog zapisów zostaje na dysku. |
| Przywróć | administrator | Ręczna edycja `pokoje.json` (`"status": "active"`) i restart serwera. |

Pokoje usunięte nie są widoczne ani w panelu, ani u ucznia; ich link nie działa.

## Nauczyciel

1. Logowanie hasłem – bez zmian.
2. **Lista pokoi** (nowy ekran wejściowy modułu Lekcja): nazwa, kod, stan („trwa lekcja: 3b – Ułamki” / „wolny”),
   link dla uczniów. Przyciski: wejdź, zmień nazwę, usuń; „Dodaj pokój”. (Dziś kafelki, a link, nazwa i usuwanie są w menu „⋮”).
3. Wejście do pokoju z trwającą lekcją: pytanie *„W tym pokoju trwa lekcja. Na pewno wejść?”*.
   Pytanie nie pojawia się, jeśli ta sama przeglądarka była ostatnio w tym pokoju (zapamiętane w `localStorage`) –
   żeby nauczyciel nie był pytany przy każdym odświeżeniu własnej lekcji.
4. W pokoju działa obecny panel lekcji (start, szablony, zapisy, ZIP, zadania, uczniowie) – ograniczony do tego pokoju.
   Nagłówek pokazuje nazwę pokoju, kod i link dla uczniów oraz listę do zmiany pokoju.
5. Kilku nauczycieli (lub kilka kart) w tym samym pokoju widzi tę samą lekcję – tak jak dziś.

## Uczeń

- `/lekcja?pokoj=<code>` – bezpośrednio do pokoju (link / kod QR). Gdy w pokoju nie trwa lekcja: komunikat
  „W tym pokoju nie trwa teraz lekcja” i oczekiwanie (strona sama przejdzie dalej, gdy lekcja się zacznie).
  Nieznany lub usunięty kod: „Nie ma takiego pokoju”.
- `/lekcja` bez parametru – lista pokoi, **w których trwa lekcja**:
  - 0 pokoi → „Teraz nie trwa żadna lekcja” (oczekiwanie),
  - 1 pokój → przejście od razu, bez wyboru,
  - więcej → wybór; pokazujemy nazwę i kod (nazwy nie są unikalne).
- Po wyborze dalej jak dziś: imię i nazwisko / powrót z listy rozłączonych.
- Token ucznia jest ważny tylko w swoim pokoju; w `localStorage` trzymamy pokój i token, więc odświeżenie strony
  wraca do tego samego pokoju bez ponownego wyboru.
- Gdy lekcja w pokoju się kończy, uczeń widzi koniec lekcji jak dziś (wraca do wyboru po odświeżeniu).

## Architektura (szkic)

- `RoomRegistry` (singleton): wczytuje/zapisuje `pokoje.json`, tworzy pokoje, trzyma słownik `code → Room`.
- `Room`: kod, nazwa, status oraz komplet dotychczasowych usług lekcji dla tego pokoju –
  `SessionService`, `LessonStore` (root `<SavesPath>/pokoje/<code>`), `FileStorage`
  (`%TEMP%/TeacherHelp/files/<code>`), `LessonAutoSaver`.
  Dotychczasowe klasy zostają prawie bez zmian – zmienia się to, kto je tworzy (rejestr zamiast DI).
- Endpointy nauczyciela lekcji pod `/api/teacher/rooms/{code}/...` (np. `/rooms/{code}/session/start`)
  oraz `GET/POST /api/teacher/rooms`, `PUT/DELETE /api/teacher/rooms/{code}`.
- Pliki i obrazki (`/api/files`, `/api/images`, `/api/student/result-images`, `/api/result-images`) mają adresy
  **bez pokoju**: Id jest losowe, więc serwer szuka go we wszystkich pokojach. Dzięki temu adresy `api/images/{id}`
  zapisane w treści zadań działają po wczytaniu zapisu w każdym pokoju. Izolację zapewnia token ucznia –
  działa tylko w swoim pokoju. Listę pokoi z lekcją uczeń dostaje z huba (`GetRooms`).
- SignalR: `TeacherHub` i `StudentHub` przyjmują kod pokoju; połączenie dołącza do grupy `room:<code>`.
  `SessionNotifier` rozsyła `dashboard`, `changed` i `saveStatus` tylko do grupy danego pokoju
  (dziś: `Clients.All`). Zmiana listy pokoi / startu i końca lekcji → sygnał dla ekranów wyboru.
- Pokój z lekcją usunąć się nie da – usunięcie pokoju nie musi niczego sprzątać w pamięci poza wyrejestrowaniem.
- Endpointy lekcji są pod `/api/teacher/rooms/{room:room}/...` – ograniczenie trasy `room` (`RoomRouteConstraint`)
  przepuszcza tylko istniejący pokój (inaczej 404), a parametr `Room` wiąże się przez `Room.BindAsync`.

## Dotychczasowe zapisy

Brak automatycznej migracji. Stare zapisy zostają w `<SavesPath>/<zapis>` i nie są widoczne w żadnym pokoju.
Żeby je odzyskać, administrator przenosi katalog zapisu do `<SavesPath>/pokoje/<code>/`. Opisać to w README.

## Testy

- `RoomRegistry`: tworzenie (unikalny kod), zmiana nazwy, usunięcie z trwającą lekcją → odmowa, zapis/odczyt pliku,
  pokój `deleted` z pliku nie jest dostępny.
- Izolacja: dwie lekcje w dwóch pokojach naraz; token / plik / obrazek z pokoju A nie działa w pokoju B;
  lista zapisów pokoju A nie zawiera zapisów B.
- Lista aktywnych pokoi dla ucznia: tylko pokoje z trwającą lekcją.
- Istniejące testy `SessionServiceTests` / `LessonSaveTests` – bez zmian w logice, ewentualnie nowa konstrukcja usług.

## Otwarte kwestie (do decyzji przy wdrożeniu)

- Czy pokazywać kod QR linku w panelu (wygodne przy rzutniku)?
- Czy nauczyciel ma móc otworzyć pokój w osobnym adresie (`/?pokoj=<code>`), żeby zakładka przeglądarki prowadziła prosto do pokoju?

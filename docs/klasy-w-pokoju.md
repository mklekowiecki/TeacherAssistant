# Klasy i Zamek w pokoju – specyfikacja

Status: **wdrożone** (ustalone w dyskusji 2026-12-26).

## Problem

Przed zmianą lista klasy leżała w Zamku szyfrowym, choć korzystały z niej też Lekcja, Nagrody, Samoocena i mBot2. Była jedna na cały serwer,
a pokoje, grupy i nagrody są osobne dla każdego nauczyciela. Rekord klasy mieszał listę uczniów z ustawieniami zadań na tablet.

## Decyzje nauczyciela

1. **Pokój zostaje taki jak dziś**: sala lekcyjna albo miejsce zajęć jednego nauczyciela.
2. **Lista klasy należy do pokoju.** Kto potrzebuje tej samej 7b, tworzy ją u siebie. Listy w dwóch pokojach nic o sobie nie wiedzą.
3. **Zamek należy do pokoju**: stąd otwiera się wejście i tu jest historia obecności.
4. **Tablet na drzwiach jest wspólny** i nie ma stałego pokoju. Pokój wynika z klasy, dla której ktoś otworzył wejście.
5. **Zadania na tablet** ustawia się w Zamku pokoju, osobno dla każdej klasy – nie przy liście uczniów.
6. **mBot2** wskazuje listę z wybranego pokoju. Plansze zostają poza pokojami.
7. **Obecne klasy** przechodzą do wskazanego pokoju.

## Jak uniknąć zamieszania

- **Edycja w jednym miejscu.** Listę uczniów zmienia się tylko na stronie „Klasy” w pokoju. Gdzie indziej jest najwyżej link do niej.
- **Jeden wybór zamiast dwóch.** Nigdzie nie ustawia się pokoju osobno, bo klasa wie, do którego należy.
- **W pokoju widać tylko jego klasy.** Poza pokojem lista jest podzielona na pokoje („Sala 12: 7b, 8a”, „p. Nowak: 7b”),
  a ostatnio używany w tej przeglądarce jest na górze.

| Miejsce | Które klasy widać |
|---|---|
| Nowa lekcja, lekcja z szablonu, Nagrody, Zamek w pokoju | klasy tego pokoju |
| Monitor nauczyciela (`/zamek-nauczyciel`), nowa plansza mBot2, edytor planszy | wszystkie, podzielone na pokoje |

## Strony w pokoju

Zakładki „Klasy” i „Zamek” są obok „Nagród” na pasku pokoju, także nad tablicą trwającej lekcji. Obie strony działają też bez lekcji.

**Klasy** (`#lekcja/<kod>/klasy`)
- Klasa to nazwa i lista uczniów. Limity bez zmian: 60 znaków nazwy, 60 uczniów, 100 klas (teraz w pokoju, nie na serwerze).
- Okno „Nowa lekcja” ma link „Dodaj klasę”, gdy pokój nie ma żadnej. „Bez listy” (sama nazwa) zostaje.

**Zamek** (`#lekcja/<kod>/zamek`)
- Wszystkie tablety. Wolny można otworzyć dla klasy z tego pokoju.
- Tablet zajęty przez inny pokój pokazuje „Zajęty: 7b, pokój p. Nowak”. Można go przejąć, ale dopiero po potwierdzeniu.
  Obecność z przerwanej sesji zostaje w historii tamtego pokoju.
- Listy obecnych i nieobecnych widać tylko dla klas z tego pokoju.
- Klasy pokoju z ich zadaniami („dodawanie, odejmowanie · do 100”) i przyciskiem „Zmień”. Nowa klasa ma ustawienia domyślne,
  więc wejście można otworzyć od razu.
- Historia (`#lekcja/<kod>/zamek/historia`): tylko sesje klas z tego pokoju.

## Poza pokojem

- **Kafelek „Zamek szyfrowy”** (`#zamek`): wszystkie tablety, ich nazwy, komunikaty, stan i usuwanie. Przy otwartym wejściu jest klasa
  i pokój z linkiem do niego. Na górze są skróty do Zamka w każdym pokoju. Klas ani historii tu nie ma. Stare adresy `#zamek/klasa/…` i `#zamek/historia` prowadzą do `#zamek`.
- **Komunikat na tablecie** można ustawić także w Zamku pokoju (to samo okno). Nazwę i usuwanie tabletu – tylko na kafelku.
- **Samoocena** bez zmian: na całym serwerze trwa najwyżej jedna naraz. Przy sesji widać też nazwę pokoju, bo mogą być dwie „7b”.
- **mBot2**: plansza pamięta klasę, tak jak dziś.
- Tablet (`/zamek`), strony uczniów i ich adresy się nie zmieniają.

## Co się zmienia dla nauczyciela

- Zamek i listy uczniów w mBot2 **wymagają teraz pokoju**. Kto używał samego Zamka, musi założyć jeden.
- Zapis lekcji łączy się tylko z klasą ze swojego pokoju. Gdy klasa trafiła do innego, lekcja działa z listą, którą ma w zapisie
  (jak dziś po usunięciu klasy).
- Usunięcie pokoju zabiera z widoku jego klasy: wejścia otwarte dla nich się zamykają, a plansze mBot2 działają bez listy.
  Pytanie przy usuwaniu to mówi. Dane zostają na dysku i wracają razem z przywróconym pokojem.
- Usunięcie klasy działa jak dotąd: trwa lekcja z listą, którą ma, a historia obecności i odznaki zostają.

## Przeniesienie obecnych klas

- **Jeden pokój:** klasy przechodzą do niego same przy pierwszym starcie nowej wersji.
- **Kilka pokoi:** nad listą pokoi jest karta „Klasy bez pokoju”. Nauczyciel wskazuje pokój dla każdej klasy; podpowiadany jest ten,
  w którym klasa ma już nagrody albo grupy. Do tego czasu klasy nie da się użyć, a wejście otwarte dla niej jest zamykane.
- **Brak pokoju:** klasy czekają i przechodzą do pierwszego utworzonego.
- Klasy, które jeszcze czekają, przejdą też same, gdy po usunięciu innych zostanie dokładnie jeden pokój.
- Wejście otwarte dla klasy, która czeka na pokój, zamyka się przy starcie serwera na stałe. Po wskazaniu pokoju otwiera je nauczyciel.
- Klasa i uczniowie zachowują identyfikatory, więc grupy, nagrody, linki do nagród, historia obecności, plansze mBot2 i zapisy lekcji
  z tego pokoju działają dalej. Ustawienia zadań przechodzą do Zamka.
- Klasa trafia do jednego pokoju. Jeśli ma nagrody także w innym, tam są w „Bez ucznia na liście” i można je przenieść na listę
  utworzoną w tamtym pokoju. Nic nie jest kasowane.
- Historia klas usuniętych wcześniej: przy jednym pokoju trafia do niego, przy kilku taka klasa jest na karcie jako „tylko historia”.
- Kopia sprzed zmiany zostaje w `zamek/klasy-kopia.json`, na wypadek powrotu do starszej wersji.

## Zapisy

| Plik w katalogu zapisów | Zawartość |
|---|---|
| `pokoje/<kod>/klasy.json` | klasy pokoju: id, nazwa, uczniowie |
| `zamek/zadania.json` | ustawienia zadań: id klasy → ustawienia |
| `zamek/sesje/<id>.json` | jak dziś, z dodanym kodem pokoju |
| `zamek/klasy.json` | tylko klasy, które czekają na pokój |

- Uszkodzony `klasy.json` pokoju wyłącza jego klasy do czasu naprawy, a serwer go nie nadpisuje (jak `nagrody.json`).
- Przenoszenie najpierw zapisuje klasę w pokoju, a potem usuwa ją ze starego pliku. Przerwane w połowie, dokończy się bez dublowania.

## Poza zakresem

- Przenoszenie i kopiowanie klas między pokojami po tej zmianie (listę można wkleić).
- Samoocena w kilku pokojach naraz.
- Plansze mBot2 w pokojach.
- Osobne hasła i ukrywanie pokoi przed innymi nauczycielami.

## Kod

- `Session/RoomClasses.cs` w `Room`, obok `ClassGroups` i `ClassAwards`: klasy pokoju z zapisem atomowym i zdarzeniem zmiany.
  `DoorClass` / `DoorStudent` zmieniają nazwy na `SchoolClass` / `ClassStudent`, już bez `Settings`.
- **Zależność się odwróciła.** Dawniej pokoje słuchały Zamka. Teraz Zamek i mBot2 pytają `RoomRegistry` (`Session/ClassDirectory.cs`) o klasę po id, a `DoorLockService` słucha zmian klas z rejestru. Zdarzenia idą poza blokadami.
- `DoorLockService` zostaje jeden na serwer (tablety są wspólne): panele, sesje, zadania i samoocena, bez list klas.
- Przeniesienie klas: `Session/UnassignedClasses.cs`, uruchamiane przy starcie, po wczytaniu pokoi, a przed Zamkiem.
- Panel: `lesson-classes.js` („Klasy”), `lesson-door.js` („Zamek” w pokoju), `lesson-unassigned.js` (karta), `teacher-door.js` (kafelek
  i połączenie z serwerem), `class-select.js` (wybór klasy poza pokojem).
- API:

| Adres | Do czego |
|---|---|
| `/api/teacher/rooms/<kod>/classes[/<id>]` | klasy pokoju (zamiast `/api/teacher/door/classes`) |
| `/api/teacher/rooms/<kod>/door/classes/<id>/settings` | zadania na tablet |
| `/api/teacher/rooms/<kod>/door/sessions[/<id>]` | historia pokoju |
| `/api/teacher/classes` | wszystkie klasy podzielone na pokoje (mBot2, monitor) |
| `/api/teacher/classes/unassigned[/<id>]` | klasy bez pokoju i wskazanie pokoju |
| `/api/teacher/door/panels/<id>/open` | bez zmian; dla tabletu zajętego przez inny pokój 409, chyba że `takeOver` |

## Kolejność prac

1. Serwer: klasy w pokoju, Zamek bez list, przeniesienie danych.
2. API i huby.
3. Panel: strony „Klasy” i „Zamek” w pokoju, kafelek Zamka, karta „Klasy bez pokoju”.
4. mBot2, monitor i Samoocena: listy podzielone na pokoje i nazwy pokoi.
5. README oraz `lista-klasy-w-lekcji.md`, `nagrody-w-lekcji.md`, `pokoje-lekcji.md`, `mbot2-wspolna-plansza.md`.

## Testy

- Dwie „7b” w dwóch pokojach: zmiana jednej nie rusza drugiej, jej lekcji, nagród ani historii.
- Wejście: przejęcie zajętego tabletu tylko z `takeOver`, obecność zostaje w historii właściwego pokoju.
- Przeniesienie: jeden pokój, kilka pokoi, brak pokoju, przerwane w połowie, uszkodzony plik, klasa z nagrodami w dwóch pokojach.
- Usunięcie i przywrócenie pokoju z klasami i otwartym wejściem.
- Zapis lekcji z klasą, która trafiła do innego pokoju.
- Dotychczasowe testy Zamka, sesji, Samooceny, Lekcji z klasą, nagród i mBot2 przechodzą po zmianie sposobu zakładania klasy.

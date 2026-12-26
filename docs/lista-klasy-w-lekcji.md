# Lista klasy w Lekcji – specyfikacja

Status: wdrożone (ustalone w dyskusji 2026-12-26).

> Od zmiany opisanej w `klasy-w-pokoju.md` klasy należą do pokoju i zmienia się je na jego stronie „Klasy”. Gdzie niżej jest
> „klasa z Zamka”, chodzi teraz o klasę tego pokoju.

## Problem

Lista klas jest już wspólna dla Zamka szyfrowego, Samooceny i planszy mBot2. Tylko Lekcja ma własną: klasę wpisuje się
jako tekst, a listę uczniów można wczytać z pliku CSV dopiero w trakcie lekcji. Nauczyciel utrzymuje więc dwie listy.

## Decyzje nauczyciela

1. Klasę z Zamka wskazuje się przy tworzeniu lekcji, **opcjonalnie**. Bez niej Lekcja działa jak dotąd.
2. **Cała klasa** jest od razu w tabeli i liczy się do procentów.
3. O obecności decyduje samo **wybranie nazwiska z listy** w Lekcji. Wejść przez panel Zamka Lekcja nie sprawdza.
4. Grupy A/B/C pamięta **pokój**, osobno dla każdej klasy.
5. Uczeń dopisany do klasy w Zamku **od razu** pojawia się w trwającej lekcji.
6. Klasa nazywa się w Lekcji **tak samo** jak w Zamku.

## Okno startowe

- „Klasa” to przyciski: klasy pokoju z liczbą uczniów i „Bez listy” (z polem tekstowym na nazwę). Zaznaczona jest tylko klasa z otwartym wejściem.
- Opcjonalna jest lista uczniów. Sama nazwa klasy jest potrzebna zawsze, bo wchodzi do nazwy zapisu.
- Tak samo wybiera się klasę dla lekcji z szablonu. Wznowienie z pliku CSV ma tylko pole tekstowe – uczniowie są w pliku.
- Gdy w Zamku nie ma żadnej klasy, widać samo pole tekstowe.

## Lista w trakcie lekcji

- Lekcja sama **tylko dopisuje** uczniów. Usuwa ich zawsze nauczyciel, więc niczyje odpowiedzi nie znikają same.
- Usunięty z lekcji uczeń nie wraca przy kolejnej zmianie klasy.
- Poprawienie literówki w Zamku to dla programu nowy uczeń: w tabeli widać obie wersje, dopóki nauczyciel nie usunie zbędnej.
- Kto wpisał się sam, a potem trafił na listę w Zamku, nie jest dublowany (te same słowa, dowolna kolejność).
- Kogo nie ma na liście, ten wpisuje imię i nazwisko i dostaje grupę A.
- Tabela rozróżnia „Jeszcze nie wszedł” (nikt nie wybrał tego nazwiska) i „Rozłączony” (był, ale nie ma otwartej strony).
- Zmiana nazwy klasy w Zamku nie zmienia nazwy trwającej lekcji ani jej zapisu.
- Po usunięciu klasy w Zamku lekcja działa dalej z listą, którą już ma.

## Grupy

- Zmiana grupy w tabeli (albo wczytanie CSV z grupami) w lekcji z klasą zapisuje się w pokoju. Następna lekcja z tą klasą
  w tym pokoju zaczyna od tych grup. Obowiązuje ostatni podział; dwa przedmioty z osobnymi podziałami to dwa pokoje.
- Uczeń z listy bez zapamiętanej grupy zaczyna bez grupy.
- Domyślna grupa A ucznia spoza listy nie jest zapamiętywana – dopiero gdy ustawi ją nauczyciel.
- Grupy są zapamiętane pod nazwiskiem, więc po poprawieniu literówki trzeba je ustawić od nowa.

## Zapisy

- `lekcja.json` pamięta, z której klasy jest lista i kogo lekcja już z niej wzięła. Wczytany zapis znów łączy się z klasą,
  więc dopisuje uczniów dodanych w międzyczasie. Zakończona lekcja, której nikt nie wczyta, zostaje bez zmian.
- Zapis przeniesiony na inny komputer (ZIP) nie znajdzie tam klasy i działa z listą, którą ma.
- Nazwa klasy może mieć do 60 dowolnych znaków. W nazwie katalogu zapisu znaki zakazane zamieniają się na „-”, jak w temacie,
  a temat jest skracany, gdy razem z klasą byłby za długi dla systemu plików. Dotychczasowe nazwy zapisów się nie zmieniają.
- Grupy leżą w `<katalog zapisów>/pokoje/<kod>/grupy.json`. Usunięcie klasy w Zamku usuwa z tego pliku jej grupy.

## Poza zakresem

- Wskazanie klasy z Zamka dopiero w trakcie lekcji (zostaje wczytanie listy z CSV).

## Kod

- `DoorLockService.ClassChanged` → `RoomRegistry.OnClassChanged` → `SessionService.SyncClass` / `DetachClass` w każdym pokoju.
- `ClassGroups` – grupy zapamiętane w pokoju.

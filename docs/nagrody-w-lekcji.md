# Nagrody w Lekcji – specyfikacja

Status: **wdrożone** (ustalone w dyskusji 2026-12-26).

> Od zmiany opisanej w `klasy-w-pokoju.md` klasy należą do pokoju i zmienia się je na jego stronie „Klasy”. Gdzie niżej jest
> „klasa z Zamka”, chodzi teraz o klasę tego pokoju.

## Problem

Punkty i licznik pomocy należą do jednej lekcji i znikają z ekranu razem z nią. Nauczyciel nie ma jak docenić ucznia za
coś, czego punkty nie widzą, a uczeń nie ma gdzie zobaczyć, co osiągnął w ciągu roku.

## Decyzje nauczyciela

1. Nagrody przyznaje **nauczyciel, uznaniowo**. Program niczego nie liczy, nie podpowiada i nie przyznaje sam.
2. Nauczyciel sam definiuje nagrody: **tytuł i obrazek**. Katalog należy do **pokoju**.
3. Tę samą nagrodę można dostać wiele razy. Pięć razy to **pięć odznak z datami**, a nie „×5”.
4. Do nagrody można dopisać **opis** – za co. Nie jest obowiązkowy.
5. W chwili przyznania widzi ją **tylko nagrodzony uczeń**. Klasa nie dostaje żadnego ogłoszenia.
6. Uczeń i nauczyciel mogą przejrzeć nagrody **z całego roku**, także poza lekcją. To, że ktoś obejrzy cudze nagrody, jest
   zaakceptowane.
7. Nagrody przyznaje się **w trakcie lekcji i poza nią**.
8. „Pomocnik roku” jest dodatkową nagrodą w katalogu.
9. We wrześniu nauczyciel **zmienia nazwę klasy** w Zamku (7b → 8b), więc historia ucznia idzie dalej.
10. Poza lekcją nagrody otwiera **osobny link dla każdej klasy**, z losowym kluczem. Kod pokoju by nie wystarczył: w czasie
    lekcji pokazuje go każdemu strona `/lekcja`, a kod nigdy się nie zmienia.
11. **Same nagrody**, bez historii zadań i punktów z lekcji. Później doszło zestawienie punktów, ale tylko dla nauczyciela
    (patrz „Punkty w okresie”).
12. **Po poprawieniu literówki** w nazwisku nauczyciel przenosi nagrody jednym przyciskiem (patrz „Literówki i zmiany w klasie”).

## Katalog nagród

- Nagroda to tytuł (do 40 znaków) i obrazek: emoji albo własny plik (JPEG, PNG, WebP, do 3 MB).
- Nowy katalog ma pięć nagród: „Pracuję samodzielnie”, „Pomagam innym”, „Mistrz/yni Technologii”, „Mistrz/yni Programowania”
  i „Pomocnik roku”. Każdą można zmienić albo usunąć.
- Zmiana tytułu lub obrazka zmienia też odznaki już przyznane.
- Usunięcie nagrody z katalogu nie odbiera jej uczniom, tylko nie da się jej więcej przyznać.
- „Pomocnik roku” działa jak każda inna nagroda. Program nie pilnuje, ile osób ją dostanie.

## Przyznawanie

- **W trakcie lekcji:** menu „⋯” ucznia w tabeli → „Przyznaj nagrodę…”.
- **Poza lekcją:** strona „Nagrody” w pokoju → klasa → uczeń.
- Oba miejsca otwierają to samo okno: wybór nagrody i pole opisu (do 200 znaków). Pod polem jest uwaga, że opis zobaczy
  każdy, kto ma link do nagród klasy, więc lepiej nie wpisywać w nim nazwisk innych uczniów.
- Odznaka zapamiętuje dzień przyznania, a gdy w pokoju trwa lekcja tej klasy – także jej temat (obojętnie, w którym miejscu
  nauczyciel ją przyznał).
- Pomyłkę można cofnąć. Cofnięta odznaka znika bez śladu i bez powiadomienia ucznia.
- Nagrody dostają tylko uczniowie z listy klasy w Zamku. W lekcji „Bez listy” i przy uczniu, który wpisał się sam, pozycja w menu
  jest wyłączona, z wyjaśnieniem dlaczego.

## Co widzi uczeń

- **W lekcji:** z boku tablicy misji ramka „Moje nagrody”, pod dotychczasową odznaką z punktami: trzy ostatnie z tego roku i przycisk
  do wszystkich. Punkty działają bez zmian. Ramki nie ma, dopóki w pokoju nie zapisano niczego w nagrodach.
- **W chwili przyznania:** animacja i okienko z obrazkiem, tytułem i opisem, także nad otwartym zadaniem (pisana odpowiedź zostaje).
  Kogo nie było, ten zobaczy je przy następnym wejściu na lekcję w tym pokoju. Każda odznaka świętuje raz, kilka – po kolei.
- **Poza lekcją:** link od nauczyciela otwiera listę klasy ze skrótami „Ania K.” (jak w Samoocenie). Po wybraniu siebie uczeń widzi
  swoje nagrody.
- Najpierw widać bieżący rok szkolny (od 1 września), starsze odznaki są pod „Poprzednie lata”.
- Uczeń bez nagród widzi „Tu pojawią się Twoje nagrody”. Lista klasy nie pokazuje, ile kto ma nagród, ale kto wejdzie
  w cudze nazwisko, ten to zobaczy.

## Co widzi nauczyciel

- Strona „Nagrody” w pokoju działa bez trwającej lekcji. Ma katalog i przegląd klas.
- Przegląd klasy to wszyscy uczniowie z odznakami i ich liczbą w wybranym roku szkolnym, także ci, którzy nie mają żadnej.
- Po kliknięciu ucznia widać jego odznaki z datami, tematami i opisami. Stąd można przyznać nową albo cofnąć pomyłkę.
- Link dla uczniów klasy tworzy nauczyciel przyciskiem; wcześniej nic nie jest dostępne poza lekcją. Potem ma „Kopiuj” i „Zmień link”.
  Po zmianie stary link przestaje działać.

## Punkty w okresie

- Strona „Nagrody” ma drugi widok, „Punkty”: cała klasa z punktami razem, za zadania i za pomoc z lekcji w wybranym okresie.
  Można do niego wejść także z menu klasy na stronie „Klasy”. Kliknięcie ucznia otwiera jego nagrody, skąd można przyznać nową.
- To tylko podgląd dla nauczyciela. Program nadal nie przyznaje nagród za punkty, a uczeń widzi punkty wyłącznie na lekcji.
- Punkty są liczone z zapisów lekcji pokoju i z trwającej lekcji, więc usunięty zapis znika z zestawienia.
- Uczniów rozpoznajemy po nazwisku. Po poprawieniu literówki dawne punkty są osobno, w „Spoza listy klasy” – inaczej niż nagród nie da
  się ich przenieść, bo są częścią zapisu lekcji.
- Lekcje sprzed wspólnej listy klasy nie wiedzą, z której są klasy, więc decyduje ta sama nazwa („7 B” = „7b”).

## Literówki i zmiany w klasie

- Zmiana nazwy klasy w Zamku niczego nie zmienia w nagrodach.
- Poprawione nazwisko jest dla Zamka nowym uczniem. Odznaki nie giną: trafiają do „Bez ucznia na liście”, pod starym nazwiskiem,
  z przyciskiem „Przenieś do…”. Program nie robi tego sam, bo nie odróżni literówki od wymiany jednego ucznia na innego.
- Tak samo przenosi się nagrody ucznia, który zmienił klasę.
- Usunięcie ucznia albo klasy w Zamku nie kasuje odznak. Przestaje je widzieć uczeń, a nauczyciel może je przenieść albo trwale usunąć.
- Ta sama osoba w dwóch klasach Zamka (np. „7b” i „7b – grupa 1”) ma dwie osobne historie.

## Zapisy

- Katalog, odznaki i klucze linków leżą w `<katalog zapisów>/pokoje/<kod>/nagrody.json`, a obrazki obok, w `.nagrody/`.
  Kropka jest konieczna: katalog bez niej `LessonStore` pokazałby jako uszkodzony zapis lekcji, z przyciskiem „Usuń”.
- Nagrody nie należą do zapisu lekcji. Usunięcie, wczytanie ani ZIP lekcji ich nie zmienia.
- Odznaka jest przypisana do id ucznia z Zamka. Obok jest nazwisko z dnia przyznania, żeby dało się ją rozpoznać po literówce.
- Nieudany zapis to błąd widoczny dla nauczyciela – nagroda nie jest wtedy przyznana.
- Uszkodzony `nagrody.json` nie zatrzymuje lekcji, ale wyłącza nagrody w tym pokoju do czasu naprawy. Serwer go nie nadpisuje,
  bo straciłby cały rok. Naprawiony plik wczytuje się przy otwarciu strony „Nagrody”, bez restartu.

## Poza zakresem

- Przyznanie nagrody kilku uczniom naraz.
- Historia zadań i punktów dla ucznia.
- Nagrody wspólne dla kilku pokoi.
- Wydruk albo dyplom.
- Hasła uczniów.

## Kod

- `Session/ClassAwards.cs` w `Room`, obok `ClassGroups`, z zapisem atomowym. Inaczej niż w `ClassGroups` błąd odczytu i zapisu
  nie jest pomijany. Testy: `ClassAwardsTests`.
- `RoomRegistry.OnClassChanged` przy usunięciu klasy zapomina grupy, ale **nie** nagrody.
- Uczeń lekcji nie ma id z Zamka. `SessionService.ClassMemberOf` i `StudentRow.MemberId` znajdują je po nazwisku w klasie lekcji.
- `Endpoints/AwardEndpoints.cs`: nauczyciel – `/api/teacher/rooms/<kod>/awards`, uczeń z linku – `/api/awards/<klucz>` (bez logowania).
  W trwającej lekcji nagrody ucznia idą razem z jego widokiem (`StudentHub.GetView`), tylko do niego.
- Punkty w okresie: `Session/ClassPoints.cs` (`ClassPointsTests`), adres `/api/teacher/rooms/<kod>/classes/<id>/points`,
  panel `lesson-points.js` (`#lekcja/<kod>/nagrody/punkty`).
- Panel: `lesson-awards.js`, adres `#lekcja/<kod>/nagrody`. Uczeń: `student.js` i `nagrody.html` / `nagrody.js`.
  Wspólny wygląd odznak: `awards-view.js` i `nagrody.css`. Animacja: `celebrate.js`.

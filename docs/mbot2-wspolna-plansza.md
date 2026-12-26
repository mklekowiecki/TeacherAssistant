# mBot2 – wspólna plansza (projekt)

Status: ustalenia z rozmowy 2026-12-25; tego samego dnia zaczęło się wdrożenie: działa kilka plansz naraz, edytor
planszy nauczyciela, wejście z listy klasy i pokaz (rozdział „Stan wdrożenia”). Rozszerza symulator opisany w `mbot2-symulator.md`. Pozycje oznaczone **[do potwierdzenia]** to propozycje, a nie decyzje nauczyciela.

## Cel

Uczniowie wchodzą do mBot2 po imieniu i pracują na jednej planszy. Każdy ma swojego robota i widzi ruchy innych.
Robot innego ucznia jest **przeszkodą, której nie da się przewidzieć**, więc program „jedź 50 cm i skręć” nie wystarcza
i trzeba czytać czujniki w trakcie jazdy.

**Zasada nadrzędna:** każdy scenariusz musi dać się odtworzyć na podłodze w klasie, na prawdziwych robotach.
Przeszkody są fizyczne (ściany, pudełka, inne roboty). Kolory na podłodze służą do zdobywania punktów, nie są przeszkodami.

## Ustalenia

### Miejsce w aplikacji
- Wspólna plansza **zastępuje dotychczasowy edytor** jako aplikacja mBot2. Dotychczasowy edytor zostaje jako wersja dla jednej osoby.

### Plansza i roboty
- Wspólna plansza jest większa niż dzisiejsze 200 × 150 cm, z przesuwanym widokiem.
- W ćwiczeniach uczeń widzi domyślnie **swojego robota z bliska**, a widok jedzie za nim.
- Na pierwszą lekcję jest **jedna duża Zagroda dla całej klasy**, a nie kilka małych.
- Roboty wykrywają się czujnikiem odległości i zderzają ze sobą.
- Wspólny czas dla wszystkich, więc bez osobnej szybkości symulacji (×0,5–×5) u każdego ucznia.

### Nauczyciel
- Zakłada jedną albo kilka plansz naraz, np. dla podzielonej klasy. Uczeń jest zawsze na jednej i widzi tylko jej roboty.
- Ustawia scenariusz: przeszkody i układ startowy robotów (np. dookoła planszy).
- Wybiera gotowy układ startowy albo przesuwa roboty ręcznie.
- Dodaje i przesuwa przeszkody także w trakcie jazdy. Zmiana dotyczy **tylko jednej planszy**, a nie wszystkich naraz.
- Resetuje jednego, kilku albo wszystkich uczniów: roboty wracają na pozycje wyjściowe.
- Podgląda na żywo program i ekran robota wybranego ucznia.

### Uczeń
- Wybiera siebie **z listy klasy**. Imię jest podpisem robota na czas lekcji, nie powstaje konto ucznia.
- Program zapisuje się lokalnie, tak jak dziś: w przeglądarce i w pliku `.py`. Serwer go nie przechowuje.
- Ćwiczy od razu na wspólnej planszy. „Uruchom” zawsze zaczyna z jego miejsca startowego.
- **Treść zadania dostaje poza aplikacją.** Na wspólnej planszy nie ma opisu zadania, kroków ani ich sprawdzania. Zasada punktowania w treści
  musi być taka sama jak w liczeniu aplikacji (punkt za kolor inny niż ostatnio zaliczony), inaczej porównanie po pokazie wprowadzi w błąd.

### Dwa tryby

| | Ćwiczenia | Pokaz |
|---|---|---|
| Kto uruchamia | uczeń, swój program | nauczyciel, wszystkie programy naraz |
| Który program | ten z edytora | **zgłoszony przez ucznia jako gotowy** |
| Po zakończeniu programu | robot sam wraca na start | obserwujemy rezultaty |

## Pierwszy scenariusz: Zagroda

Zagroda ma fizyczne ściany, w środku stoją przeszkody i leżą kolorowe pola. Robot jeździ, omija ściany i inne roboty
i zbiera punkty z pól. Czujnik Quad RGB jest pod spodem, ultradźwięki z przodu.

- Punkty liczy **program ucznia** i pokazuje je na ekranie CyberPi, dokładnie tak jak na prawdziwym robocie.
- Aplikacja liczy pola po swojemu. **Porównanie widzi uczeń u siebie i nauczyciel**, a klasa na planszy tylko liczbę, którą podał robot.
- Zderzenie nie przerywa programu: robot staje i buksuje, jak w symulatorze dziś.
- Robot, który stoi, nie zdobywa punktów, więc stanie w miejscu się nie opłaca.

Błędy, które uczeń ma zobaczyć i zrozumieć:
1. `mbot2.straight(50)` blokuje program, więc czujniki nie są w tym czasie czytane i robot wjeżdża w przeszkodę.
2. „Jeśli widzisz zielony, dodaj punkt” w pętli daje kilkadziesiąt punktów za jedno pole. Punkt należy się za wjazd na pole.

| W symulatorze | W klasie |
|---|---|
| ściany i przeszkody | deski, kartony, pudełka |
| kolorowe pola | kartki albo taśma na podłodze |
| nauczyciel dostawia przeszkodę | stawia pudełko |
| reset robota | podnosi go i odstawia na miejsce |

## Propozycje [do potwierdzenia]

- **Koniec programu w ćwiczeniach:** program do Zagrody to pętla bez końca, więc sam się nie skończy. Na start wraca się
  także po „Stop”. Program bez `EM_stop` kończy się dopiero, gdy koła staną (tak jest dziś).
- **Powrót na start** po 2–3 s, a ślad przejazdu zostaje, żeby uczeń zobaczył, gdzie skończył.
- **Pokaz ma czas** ustawiony przez nauczyciela, np. 2 minuty. Potem roboty zostają na miejscach aż do resetu.
- **Pokaz bez wszystkich:** nauczyciel może zacząć, zanim zgłoszą się wszyscy. Robot bez zgłoszonego programu stoi na starcie.
- **W czasie pokazu** uczeń nie uruchamia ani nie zatrzymuje programu.
- **Punkt tylko za kolor inny niż ostatnio zaliczony** (biała podłoga się nie liczy). Jedna zmienna w programie usuwa
  wielokrotne liczenie pola i kręcenie się na jednej kartce.
- **Porównanie tylko po pokazie:** w ćwiczeniach aplikacja nie podpowiada, że program źle liczy.
- **W panelu porównanie jest domyślnie wyłączone**, bo panel bywa na projektorze.
- **Układy startowe:** dookoła planszy przodem do środka, w rzędach, na jednej linii, losowo. Aplikacja rozstawia tylu
  uczniów, ilu weszło; spóźniony dostaje następne wolne miejsce.
- **Ręczne przesunięcie robota** zmienia jego miejsce startowe i zatrzymuje jego program.
- **Reset zatrzymuje program**, kod ucznia zostaje nietknięty.
- **Zajęty start:** program czeka, a uczeń widzi, czyj robot tam stoi. Nauczyciel może go zdjąć.
- **Przeszkody nie da się postawić na robocie.**
- **W pokazie** uczeń widzi domyślnie całą planszę, żeby wszyscy patrzyli na to samo.
- **Wielkość planszy:** orientacyjnie 1 m² na robota, czyli ok. 5 × 5 m
  dla 25 uczniów. Ten sam scenariusz musi działać też w małej wersji, np. 5 robotów na 2 × 3 m.
- **Podpis robota:** na planszy widać samo imię (z pierwszą literą nazwiska, gdy się powtarza), na liście do wyboru
  „Anna N.”, a pełne nazwisko widzi tylko nauczyciel.
- **„Nie ma mnie na liście”:** uczeń wchodzi mimo to, a robot ma sam numer.

## Co jest, a czego brakuje

- **Jest:** symulacja jednego robota w przeglądarce, format planszy (przeszkody, linie, pola, jeden start), edytor
  planszy, a w module Lekcja lista klasy, dołączanie po imieniu i powrót po odświeżeniu strony.
- **Wdrożone:** kilka plansz naraz, wiele robotów i ich zderzenia, wymiana pozycji między komputerami, edytor planszy nauczyciela
  działający w trakcie jazdy, gotowe rozstawienia, scenariusze, podgląd robotów, wejście z listy klasy,
  reset wszystkich albo wybranych uczniów, pokaz z wynikami.
- **Wdrożony widok:** za robotem, cała plansza, przesuwanie i powiększanie, u ucznia i w panelu.
- **Wdrożony scenariusz „Zagroda dla klasy”:** 5 × 5 m, 28 miejsc, domyślny przy zakładaniu planszy.
- **Brakuje:** próby w szkolnej sieci i na prawdziwych robotach.

## Do sprawdzenia przed budową

Na 2–3 prawdziwych robotach:
1. Czy czujniki odległości kilku robotów nie zakłócają się nawzajem.
2. Czy czujnik widzi ścianę ustawioną mocno pod kątem. Symulator liczy odległość z samej geometrii i tego nie uwzględnia.
3. Czy czujnik widzi drugiego robota z przodu, z boku i z tyłu.
4. Czy Quad RGB pewnie rozpoznaje kolory kartek użytych jako pola.
5. Kalibracja z `mbot2-symulator.md` (wymiary, prędkości, zasięgi).

W aplikacji:
1. Czy przy całej klasie w szkolnej sieci ruch jest płynny, a czujniki reagują na cudze roboty na czas.

## Stan wdrożenia

Strona `/mbot` i panel nauczyciela: aplikacja mBot2. Ten sam `mbot.html` pod `/mbot-solo` to wersja dla jednej osoby (własna
plansza, szybkość, zadania, bez serwera). Program w edytorze jest wspólny dla obu, bo leży w tej samej przeglądarce. Gdy nauczyciel
nie dodał jeszcze planszy, `/mbot` czeka na nią i proponuje pracę w wersji dla jednej osoby.

- **Kilka plansz:** nauczyciel dodaje je w panelu (aplikacja mBot2, „Wspólne plansze”), każda ma nazwę, kod i link
  `/mbot?kod=<kod>`. Plansze nie zależą od pokoi Lekcji, bo pokój wymaga trwającej lekcji. Lista leży w `mbot/plansze.json`.
- Uczeń: jedna plansza – wchodzi bez pytania, kilka – wybiera (po odświeżeniu wraca na swoją), żadna – czeka, a strona
  przełącza się sama. Usunięcie planszy zatrzymuje programy, kod zostaje u ucznia.
- **Układ planszy** (`Session/MbotLayout.cs`) to format planszy z `/mbot`, tylko z listą miejsc startowych. Każda plansza ma swój.
  Edytor (`teacher-mbot-editor.js`) używa tego samego rysowania co strona ucznia (`mbot-arena.js`).
- **Zmiana w trakcie jazdy** trafia do uczniów od razu (`sim_arena()`): jadące roboty jadą dalej, a te, które czekają na starcie,
  przenoszą się na nowe miejsce. Przeszkody nie da się postawić na robocie ani na miejscu startowym (`mbot-layout.js`).
  Gdyby robot wjechał w to miejsce w ostatniej chwili, przeszkoda go przepuszcza, dopóki z niej nie wyjedzie.
- **Scenariusze:** nazwany układ. Wbudowane są „Zagroda dla klasy” (500 × 500 cm, 28 miejsc dookoła co 60 cm, 20 pól, 9 przeszkód; cztery takie
  same ćwiartki, więc z każdej strony jedzie się tak samo) i mała „Zagroda” (400 × 300 cm, 12 miejsc). Własne leżą w `mbot/scenariusze.json`.
- **Podpisy robotów** (`drawTags` w `mbot-arena.js`) nie nakładają się: szukają miejsca nad robotem albo pod nim, w ciasnocie się skracają,
  a gdy miejsca nie ma, znikają. Własny podpis ucznia jest zawsze.
  Wczytanie na jedną albo wszystkie plansze zatrzymuje programy i odstawia roboty na start.
- **Rozstawienia:** dookoła, w rzędach, na jednej linii, losowo; omijają przeszkody. Do 40 miejsc, plansza do 10 × 10 m.
- **„Wszyscy na start”** zatrzymuje programy na tej planszy i odstawia roboty.
- **Lista klasy** to klasa z dowolnego pokoju (`klasy-w-pokoju.md`): plansza pamięta tylko, której klasy używa, a lista wyboru jest podzielona na pokoje. Można ją wybrać przy zakładaniu
  planszy albo później (uczniowie wchodzą wtedy od nowa). Bez listy roboty mają same numery. Kilka plansz może mieć tę samą klasę,
  a jeden uczeń jest naraz tylko na jednej. Usunięcie klasy albo jej pokoju nie psuje planszy.
- **Wybór ucznia** pamięta karta przeglądarki do zamknięcia, więc odświeżenie strony i uśpienie laptopa oddają to samo imię i miejsce,
  a następna klasa zaczyna od nowa. Bez hasła: kto kliknie cudze imię, tego nauczyciel zdejmuje z planszy.
- **Lista „Uczniowie”** w panelu pokazuje całą klasę z nieobecnymi. Zaznaczonych można odstawić na start (program staje tylko im)
  albo zdjąć z planszy (imię się zwalnia, kod zostaje u ucznia).
- **Podgląd ucznia** (przycisk z okiem na liście „Uczniowie”, `teacher-mbot-peek.js`): nad planszą widać na żywo program z edytora ucznia
  z zaznaczoną wykonywaną linią, ekran i diody CyberPi, stan programu oraz błędy – ze sprawdzarki i z uruchomienia. Podgląd jest tylko
  do czytania. Kolejne kliknięcie na liście przełącza ucznia, a po jego wyjściu podgląd czeka, aż wróci (także na innym numerze).
  Gdy w pokazie jedzie zgłoszona wersja, a w edytorze jest już inna, widać tę, która jedzie.
  Strona ucznia przysyła dane tylko przy otwartym podglądzie, najwyżej 4 razy na sekundę i po zmianie. Serwer przekazuje je do panelu
  i niczego nie zapisuje; do innych uczniów nie trafiają. Pod edytorem uczeń ma stałą informację, że nauczyciel może podejrzeć jego
  program, ale nie widzi, kiedy to robi. Panel bywa na projektorze, więc po wejściu na planszę podgląd jest zawsze zamknięty.
- **Pokaz:** uczeń klika „Gotowe do pokazu”. Strona sprawdza kod (z błędem nie przyjmie) i zapamiętuje tę wersję w karcie przeglądarki,
  a serwer dostaje tylko informację, że jest gotowa. Kod można dalej poprawiać: pojedzie wersja zgłoszona, aż uczeń zgłosi nową.
  Nauczyciel widzi „Gotowe do pokazu: 22 z 25” i kto jeszcze się nie zgłosił, wybiera czas i zaczyna. Roboty wracają na start,
  po odliczaniu 3 s ruszają naraz. Po czasie albo „Zakończ pokaz” programy stają, a roboty zostają na miejscach; „Wróć do ćwiczeń”
  odstawia je na start. Zgłoszenia zostają na następny pokaz. Początek i koniec wyznacza serwer (`Session/MbotBoard.cs`).
  Kto odświeży stronę w trakcie, rusza jeszcze raz od startu. Pokaz dotyczy jednej planszy i znika, gdy wszyscy z niej wyjdą.
- **Wynik pokazu** aplikacja czyta z ekranu robota: ostatni napis ze słowem „punkty”, „pkt” albo „wynik” i liczbą, a gdy takiego
  nie ma, ostatnia sama liczba (`mbot-show.js`). „Odległość: 23” to nie wynik. Liczba jest przy robocie na planszy do końca pokazu.
- **Liczenie aplikacji** (`countPoints` w `mbot-run.py`): punkt za wjazd na kolor inny niż ostatnio zaliczony, biała podłoga się nie liczy,
  taśma liczy się jak pole. Każda z czterech sond liczy osobno i wynik ucznia jest dobry, jeśli zgadza się z którąkolwiek. Bez pól
  na planszy albo z czujnikiem z przodu porównania nie ma.
- **Porównanie** uczeń widzi nad planszą po pokazie i w ćwiczeniach, aż zacznie się następny pokaz. Nauczyciel ma w liście „Uczniowie”
  wynik robota, a po zaznaczeniu „Porównaj z liczeniem aplikacji” także drugi wynik i „Zgodne wyniki: 14 z 22”. Do innych uczniów
  porównanie nie jest wysyłane. Wyniki są tylko w pamięci i znikają, gdy uczeń zejdzie z planszy.
- **Widok** (`mbot-arena.js`, pasek `viewBar`): „Mój robot” pokazuje ok. 200 × 150 cm wokół robota, czyli tyle, ile ma plansza w wersji dla jednej
  osoby. Przy krawędzi widok zatrzymuje się na ścianie. Przeciągnięcie planszy, −/+ albo Ctrl i kółko myszy pokazują inne miejsce; samo kółko
  przewija stronę. „Uruchom” wraca do robota. Początek pokazu przełącza na całą planszę, powrót do ćwiczeń na robota, a w trakcie wybiera uczeń.
  W panelu po przybliżeniu widok przesuwa się za puste miejsce, a edycja działa tak samo.
- **Widok 3D** (od 2026-12-25): przełącznik „2D | 3D” w tym samym pasku, u ucznia i w panelu; opis w `mbot2-symulator.md`. Zmienia się planszę
  tylko w 2D. „Mój robot” i „Cała plansza” przechodzą między widokami, a miejsce wybrane przeciąganiem nie. Podpisy robotów szukają
  miejsca tak samo jak w 2D. `/mbot-solo` ma teraz ten sam pasek, ale w 2D pokazuje zawsze całą planszę.
- Ruch robota liczy przeglądarka jego ucznia (`mbot-run.py`), z szybkością ×1. Serwer (`Hubs/MbotHubs.cs`) pamięta pozycje
  i rozsyła je wszystkim najwyżej 20 razy na sekundę, w jednej wiadomości. Program ucznia
  opuszcza przeglądarkę tylko w czasie podglądu przez nauczyciela.
- Cudze roboty trafiają do symulatora przez `sim_others()`: widzi je czujnik odległości i można w nie uderzyć.
  Zderzenie zapisuje się temu, kto wjechał; przy czołowym obu. Quad RGB z przodu jeszcze ich nie widzi.
- Pozycje są spóźnione, więc przy czołówce roboty mogą nachodzić na siebie. Wolno wtedy odjechać, nie wolno wjechać głębiej.
- Po zakończeniu programu i po „Stop” robot stoi 2,5 s, a potem wraca na start; ślad zostaje. Gdy ktoś stoi na starcie,
  „Uruchom” odmawia i mówi, który to robot.
- Zegar w osobnym wątku podtrzymuje jazdę, gdy przeglądarka wstrzyma animację (karta w tle, zasłonięte okno).

Wyniki:
- Ściana narysowana w panelu przed jadącym robotem: robot zatrzymał się 15,0 cm przed nią, bez zderzenia.
- Robot dociskający przeszkodę liczył kilkanaście zderzeń na sekundę (także w `/mbot`); teraz to jedno zderzenie.
- Dwie karty na jednym komputerze: robot zatrzymał się 14,5 cm przed tym, który zajechał mu drogę (próg w programie 15 cm).
- Sam symulator z opóźnieniem sieci: do 200 ms odstęp 15 cm, przy 400 ms 13,9 cm (jazda 60 obr/min).
- Czołówka przy 60 obr/min i opóźnieniu 100 ms: nachodzą na siebie do 2,5 cm.
- 24 inne roboty w pobliżu i czujnik czytany bez przerwy: średnio 2 ms na klatkę (bez nich 0,7 ms; klatka ma 16 ms).
- Punkt dodawany przy każdym odczycie: robot podał 2238 pkt za jedno pole, aplikacja policzyła 1. Program, który pamięta
  ostatni kolor, podał tyle samo co aplikacja. Prawdziwy robot czyta czujnik wolniej, więc zawyży mniej.
- „Zagroda dla klasy”, 28 robotów z tym samym poprawnym programem przez minutę (sam symulator): zwykle 2 punkty, najwyżej 5, trzy roboty
  bez punktu, pierwszy punkt po ok. 5 s, jedno zderzenie z robotem na dwa roboty. Mała Zagroda z 12 robotami: zwykle 1 punkt, najwyżej 4.
- Pokaz z 28 robotami przez serwer na jednym komputerze (jedna prawdziwa strona ucznia, reszta to same połączenia): 59 klatek/s, pozycja wraca
  z serwera średnio po 20 ms, najdłużej 61 ms, serwer zajmuje ok. 14% jednego rdzenia. Widać naraz średnio 25 z 28 podpisów.
- Plansza 5 × 5 m z 25 miejscami: ściana narysowana w panelu przy zbliżeniu trafiła w wyliczone miejsce z dokładnością do 1 cm,
  a przesuwanie widoku nie zmieniało układu.
- Pokaz z dwoma robotami na jednym komputerze: ruszyły razem, z dokładnością do odczytu co 0,25 s. Pojechał zgłoszony program,
  choć w edytorze była już urwana linia.
- Dwoje uczniów i nauczyciel na jednym komputerze: reset jednego robota nie zatrzymał drugiego, a po uśpieniu komputera
  uczeń sam wrócił na swoje miejsce.

Niesprawdzone: osobne komputery w szkolnej sieci i cała klasa naraz.

## Odrzucone

- **Czarna linia jako granica zagrody i zatrzymanie programu po wyjeździe:** kolor byłby przeszkodą, a prawdziwego robota
  nic by tak nie zatrzymało.
- **„Uruchom” z miejsca, w którym robot stoi:** uczeń nie mógłby porównać kolejnych prób.
- **Punkty liczone tylko przez aplikację:** w klasie nie miałby kto ich liczyć.
- **Porównanie wyników na oczach klasy:** uczeń następnym razem mógłby nie zgłosić programu.
- **Wpisywanie imienia przez ucznia:** nauczyciel wybrał listę klasy.
- **Pokaz z tego, co jest akurat w edytorze:** niedokończona poprawka psułaby działający program.
- **Programy uczniów zapisane na serwerze:** uczeń zapisuje je u siebie. Podgląd tylko je przekazuje.
- **Zadanie w krokach albo cel wyświetlany na planszy:** nauczyciel podaje zadanie poza aplikacją, więc dodatkowa treść i logika są zbędne.

## Scenariusze na później

Każdy trzeba najpierw sprawdzić z zasadą nadrzędną, bo w Korku i Znakach drogowych kolor steruje jazdą, a nie daje punkty.

- **Korek:** wszyscy jadą po linii z taśmy w pętli i trzymają odstęp. Nauczyciel stawia przeszkodę i widać, jak rośnie korek.
- **Parking:** znajdź wolne miejsce, na którym nikt nie stoi.
- **Znaki drogowe:** Quad RGB z przodu, kolor przeszkody mówi, w którą stronę skręcić (np. czerwona w lewo, niebieska w prawo).

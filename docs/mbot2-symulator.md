# Symulator mBot2 (Python) – specyfikacja

**Od 2026-12-25 to wersja dla jednej osoby, pod adresem `/mbot-solo`.** Pod `/mbot` jest wspólna plansza (`mbot2-wspolna-plansza.md`),
która używa tego samego edytora i symulatora.

Status: etap 1 wdrożony (2026-12-10) – strona `/mbot` (`mbot.html`, `mbot.js`, `mbot.css`), sprawdzarka
`mbot-check.py` (Pyodide), opis funkcji `mbot-api.json`, kafelek „mBot2 – Python” w panelu nauczyciela.
Etap 2 wdrożony (2026-12-10) – uruchamianie programu w czasie wirtualnym (`mbot-run.py`) i panel CyberPi
(ekran, diody, przyciski A/B i joystick, koła, czujniki ustawiane ręcznie).
Etap 3 wdrożony (2026-12-11) – plansza z widokiem z góry i edytorem przeszkód (`mbot-arena.js`), zderzenia,
ultradźwięki liczone z planszy.
Etap 4 wdrożony (2026-12-11) – Quad RGB z planszy: linie z taśmy, kolorowe pola, montaż pod spodem / z przodu.
Etap 5 wdrożony (2026-12-11) – zadania ze sprawdzaniem na kilku wariantach planszy (zakładka „Zadanie”).
Widok 3D wdrożony (2026-12-25) – przełącznik „2D | 3D” nad planszą, także na wspólnej planszy i w panelu nauczyciela.

## Problem

Uczniowie przechodzą z programowania blokowego mBot2 na Pythona. Bez robota nie da się dziś sprawdzić,
czy program w ogóle zadziała. Błędy (literówka w nazwie funkcji, złe wcięcie, robot wjeżdżający w ścianę)
wychodzą dopiero po wgraniu, a robotów jest mniej niż uczniów.

## Cel

Strona w Teacher Help, na której uczeń:

1. pisze program w Pythonie z **podpowiedziami funkcji** mBot2 i CyberPi,
2. klika **„Sprawdź kod”** i dostaje po polsku listę błędów i ostrzeżeń przed wgraniem na robota,
3. **uruchamia program w symulatorze** na planszy z przeszkodami, liniami i kolorami,
4. klika **„Sprawdź zadanie”** i dostaje zaliczenie albo powód niezaliczenia,
5. kopiuje gotowy kod do mBlocka.

## Założenia

- Liczy się poprawność, nie wygląd: podstawą jest prosty widok 2D z góry. Widok 3D pokazuje ten sam stan i niczego sam nie liczy.
- **Tylko podstawowe funkcje** (lista niżej). Wywołanie funkcji spoza listy daje komunikat
  „ta funkcja nie jest obsługiwana w symulatorze”, a nie błąd programu.
- Uczniowie pracują na **komputerach**. Pomijamy iPady.
- Symulacja jest **przybliżona**. Parametry fizyczne pochodzą z kalibracji na prawdziwym robocie.
  Zaliczenie w symulatorze nie gwarantuje identycznego zachowania robota.
- Jedno źródło prawdy o API: plik z opisem funkcji (`mbot2-api.json`). Korzystają z niego podpowiedzi,
  sprawdzanie kodu i symulator.

## Architektura (skrót)

- Nowa strona statyczna w `TeacherHelp/wwwroot` (np. `mbot.html` + `mbot-*.js`), jak inne moduły.
  W MVP nie potrzeba nic po stronie serwera.
- **Pyodide** (pełny Python w przeglądarce) do analizy i uruchamiania kodu, **hostowany lokalnie**
  w `wwwroot/lib`, żeby działał w szkolnej sieci bez internetu. Pierwsze wczytanie to ok. 10 MB.
- Edytor: CodeMirror (podświetlanie, autouzupełnianie z `mbot2-api.json`), też lokalnie.
- Moduły `cyberpi`, `mbot2`, `mbuild`, `event`, `time` są podmienione na symulowane o tych samych nazwach.
  Kod ucznia nie wymaga żadnych zmian.

### Czas i współbieżność

Robot wykonuje `time.sleep()` i blokujące ruchy (`straight`, `turn`, `forward(..., 1)`). Dodatkowo
pisze się pętle aktywnego czekania `while not cyberpi.controller.is_press('a'): pass`.
W przeglądarce nie wolno tego wykonać dosłownie, bo strona by zamarzła.

Rozwiązanie: **czas wirtualny + przepisanie kodu (AST)** przed uruchomieniem.

- każde wywołanie blokujące i każdy obieg pętli oddaje sterowanie planiście,
- planista przesuwa fizykę o krok (np. 10 ms czasu symulacji),
- funkcje ucznia, które w środku czekają, stają się generatorami (robi to transformacja, uczeń tego nie widzi),
- program jest deterministyczny: ten sam kod daje zawsze ten sam przebieg,
- „Sprawdź zadanie” liczy symulację bez rysowania, czyli 30 s jazdy w ułamku sekundy,
- limit czasu symulacji (np. 60 s) i limit kroków chronią przed nieskończoną pętlą.

Handlery `@event.…` w MVP: tylko `event.start` i `event.is_press(...)`, uruchamiane przez tego samego planistę.

## Obsługiwane API (MVP)

Źródła: przykłady MicroPython w [PerfecXX/mBot2](https://github.com/PerfecXX/mBot2)
(`example/micropython/…`) oraz instrukcja „Python instruction manual” Makeblocka (mb10132).
Oficjalne strony API (yuque / education.makeblock.com) nie dały się pobrać automatycznie.
Pozycje oznaczone **[weryfikacja]** trzeba sprawdzić na robocie lub w mBlocku.

### Dwa style importu – oba muszą działać

```python
import cyberpi, mbot2, mbuild          # styl z przykładów: mbot2.forward(...), mbuild.ultrasonic2.get(...)
import cyberpi as cpi                  # styl z instrukcji: cpi.mbot2.forward(...), cpi.ultrasonic2.get(...)
import time / from time import sleep
```

### Jazda – `mbot2` (też `cyberpi.mbot2`)

| Funkcja | Opis | Uwagi |
|---|---|---|
| `forward(speed, run_time=None)` | jazda do przodu; bez czasu = bez końca | speed w RPM, ujemna = do tyłu. Zakres **[weryfikacja]** (prawdopodobnie −200…200) |
| `backward(speed, run_time=None)` | do tyłu | |
| `turn_left(speed, run_time=None)` / `turn_right(...)` | obrót w miejscu | |
| `straight(distance_cm, speed=50)` | przejazd o dystans w cm, ujemny = do tyłu; blokuje | |
| `turn(angle, speed=50)` | obrót o kąt; dodatni = w prawo, ujemny = w lewo; blokuje | |
| `drive_speed(em1, em2)` | prędkość każdego koła (RPM) | kierunek kół **[weryfikacja]** |
| `drive_power(left, right)` | moc kół −100…100 | w instrukcji jazda prosto to `drive_power(50, -50)`: prawe koło ma odwrotny znak |
| `EM_stop(port="all")` | zatrzymanie silników | `"EM1"`, `"EM2"`, `"all"` |

### Ultradźwięki – `mbuild.ultrasonic2` (też `cyberpi.ultrasonic2`)

| Funkcja | Opis |
|---|---|
| `get(index=1)` | odległość w cm. Zakres i wartość „nic nie widzę” **[weryfikacja]** (spodziewane ok. 3–300) |

Czujnik zawsze z przodu robota, wiązka o kącie ok. ±15° **[kalibracja]**.

### Czujnik Quad RGB – `mbuild.quad_rgb_sensor` (też `cyberpi.quad_rgb_sensor`)

Sondy: `"L2"`, `"L1"`, `"R1"`, `"R2"` (instrukcja używa też małych liter `'l2'`, więc przyjmujemy obie formy).

| Funkcja | Opis |
|---|---|
| `is_line(probe, index=1)` | czy sonda jest na linii → `True/False` |
| `get_line_sta("all", index=1)` | stan linii wszystkich sond (liczba bitowa) **[weryfikacja kodowania]** |
| `get_ground_sta("all", index=1)` | stan tła **[weryfikacja]** |
| `get_offset_track(index=1)` | odchylenie od linii −100…100 (−100 = czujnik na lewo od linii) |
| `get_gray(probe, index=1)` | szarość/odbicie 0…100 |
| `get_light(probe)` | natężenie światła |
| `get_red / get_green / get_blue(probe)` | składowe 0…255 |
| `get_color(probe)` | kolor jako kod hex |
| `get_color_sta(probe)` | nazwa koloru, np. `"red"`. Pełna lista nazw **[weryfikacja]**; prawdopodobnie jak przy `set_led`: black, red, yellow, green, cyan, blue, purple, white |
| `is_color(probe, color)` | czy sonda widzi kolor **[weryfikacja nazwy/sygnatury]** |
| `set_led(color="white")` / `off_led()` | doświetlenie czujnika |

### CyberPi

| Funkcja | Opis |
|---|---|
| `console.print(x)` / `console.println(x)` / `console.clear()` | tekst na ekranie (zwykłe `print()` też trafia na ekran) |
| `display.show_label(text, size=16, x, y, index)` | etykieta; size 12/16/24/32, index 0…7 |
| `led.on(r, g, b, id="all")` / `led.off(id="all")` | 5 diod, `id` 1…5 lub `"all"` |
| `audio.play_tone(freq, t)` / `audio.set_vol(v)` | dźwięk; w symulatorze ikonka nutki i opcjonalnie prawdziwy ton |
| `controller.is_press(name)` | `a`, `b`, `up`, `down`, `left`, `right`, `middle`, `any_direction`, `any_button`, `any` |
| `timer.get()` / `timer.reset()` | stoper (s) |
| `get_yaw()` / `get_pitch()` / `get_roll()` / `reset_yaw()` | yaw liczony z ruchu robota, pitch/roll = 0 |
| `get_brightness()` / `get_loudness()` | suwak w panelu symulatora |

### Zdarzenia – `event` **[weryfikacja importu i nazw]**

`@event.start` i `@event.is_press('a')`. Dokładną postać sprawdzić w mBlocku. Wygenerowany Python
z bloków „gdy CyberPi startuje” / „gdy naciśnięto przycisk A” to najlepszy wzorzec.

## Plansza

- Wymiary domyślne 200 × 150 cm, siatka co 10 cm, skala widoczna na ekranie.
- Elementy, wstawiane i przesuwane myszą:
  - **ściana / przeszkoda**: prostokąt lub walec, z **kolorem** (ma znaczenie dla czujnika z przodu),
  - **linia**: łamana z taśmy, grubość domyślnie 2 cm, kolor (czarna domyślnie),
  - **pole na podłodze**: kolorowy prostokąt (meta, strefa zakazana, kolorowe pola do rozpoznawania),
  - **pozycja startowa** robota: punkt i kierunek.
- Plansza zapisuje się jako JSON (eksport/import pliku, później zapis w pokoju nauczyciela).

## Robot w symulatorze

- Napęd różnicowy, wymiary i rozstaw kół z kalibracji. Obrys ok. 13 × 12 cm **[kalibracja]**.
- Prędkość RPM → cm/s według tabeli z kalibracji (nie liniowo z teorii).
- `turn()` i `straight()` z błędem z kalibracji (np. `turn(90)` daje 87°). Domyślnie bez losowości,
  opcjonalny „tryb realistyczny” z małym szumem.
- **Zderzenie**: robot staje, plansza zaznacza miejsce, program dalej działa (jak w realu koła „buksują”),
  a sprawdzanie zadania odnotowuje kolizję.

### Montaż czujnika Quad RGB (ustawienie robota)

| Montaż | Co widzą sondy |
|---|---|
| **Pod spodem** (standard) | podłogę pod przodem robota: linie i kolorowe pola; 4 sondy w rzędzie, rozstaw z kalibracji |
| **Z przodu, patrzy przed siebie** | kolor przeszkody, jeśli ta jest bliżej niż *zasięg* (z kalibracji, spodziewane kilka cm); dalej widzi „brak”/ciemno. `is_line` i `get_offset_track` w tym montażu nie mają sensu, więc symulator pokazuje ostrzeżenie |

Każda sonda patrzy w swoim punkcie, więc przy montażu z przodu L2 może widzieć czerwoną przeszkodę, a R2 jeszcze nic.

## „Sprawdź kod” – analiza bez uruchamiania

Komunikaty po polsku, z numerem linii, kliknięcie przenosi do linii.

**Błędy (czerwone): program nie zadziała**
- składnia: brak dwukropka, wcięcia, niezamknięte nawiasy i cudzysłowy,
- nieznana funkcja/moduł z podpowiedzią najbliższej nazwy („`mbot2.foward` → czy chodziło o `mbot2.forward`?”),
- brakujący import (`mbot2.forward` bez `import mbot2`),
- zła liczba argumentów, zła nazwa argumentu,
- wartość oczywiście spoza zakresu (stała w kodzie, np. `led.on(300, 0, 0)`, sonda `"L3"`, przycisk `'c'`),
- nieznana zmienna (literówka w nazwie zmiennej).

**Ostrzeżenia (żółte): zadziała, ale pewnie nie tak, jak chcesz**
- `forward()`/`drive_power()` bez czasu i bez żadnego `EM_stop`/warunku stopu,
- pętla `while True` bez czekania i bez odczytu czujnika,
- użycie funkcji obsługiwanej przez robota, ale nie przez symulator,
- konstrukcje niedostępne w MicroPythonie (lista do ustalenia, np. niektóre moduły standardowe).

## Podpowiedzi

- **Autouzupełnianie** po kropce: nazwa, argumenty, krótki polski opis, przykład.
- **Ściąga** z boku, pogrupowana „po uczniowsku”: *Jazda*, *Skręty*, *Odległość*, *Linia*, *Kolor*,
  *Ekran*, *Diody*, *Dźwięk*, *Przyciski*, *Czekanie*. Kliknięcie wstawia szablon w miejscu kursora.
- **Most z bloków**: przy każdej funkcji nazwa odpowiadającego bloku z mBlocka
  („blok *jedź do przodu z prędkością … przez … s*”). Uczniowie znają bloki, więc to najkrótsza droga.
  Nazwy bloków spisać z mBlocka **[do zebrania]**.

## Zadania ze sprawdzaniem

Zadanie = plik JSON: plansza + start robota + montaż czujnika + warunki + limit czasu + opis dla ucznia.

Warunki (łączone „i”):
- `reach_zone`: dojechał do pola X (opcjonalnie: i stoi w nim na końcu),
- `stop_before`: zatrzymał się w odległości a–b cm od przeszkody X,
- `no_collision`: zero zderzeń,
- `avoid_zone`: nie wjechał na pole X,
- `follow_line`: nie zjechał z linii dalej niż N cm przez cały przejazd,
- `display_shows` / `led_color`: na końcu ekran pokazuje tekst X / diody świecą kolorem X,
- `time_limit`: zakończył w N s.

Wynik dla ucznia: ✅ albo ❌ z konkretnym powodem i momentem („uderzył w czerwoną przeszkodę po 4,3 s”)
oraz możliwością odtworzenia przejazdu.

Zadania z rozgałęzieniem (np. czerwona przeszkoda → w lewo, niebieska → w prawo) sprawdzane są
na **kilku wariantach planszy**. Zaliczenie wymaga przejścia wszystkich, żeby nie dało się
„zahardkodować” odpowiedzi.

## Kalibracja (jednorazowo, ok. 20–30 min z robotem)

Protokół z gotowymi programami do wgrania, wyniki wpisywane w formularz:

1. `forward(30/60/100/150, 2)`: zmierzony dystans → tabela RPM → cm/s.
2. `straight(50)`, `straight(100)`: faktyczny dystans.
3. `turn(90)`, `turn(-90)`, `turn(180)`: faktyczny kąt (kartka z kątomierzem).
4. `drive_power(50, -50)` vs `drive_speed(60, 60)`: który kierunek to „przód” (wyjaśnia znaki).
5. Ultradźwięki: odczyt dla 5/10/30/100 cm, odczyt „w pustkę”, szerokość wiązki (przesuwanie pudełka w bok).
6. Quad RGB pod spodem: `get_gray`, `get_color_sta` na białym, czarnej taśmie i każdym kolorze z klasy.
7. Quad RGB z przodu: od jakiej odległości `get_color_sta` rozpoznaje kolor przeszkody, dla każdego koloru.
8. Lista wszystkich nazw zwracanych przez `get_color_sta`.
9. Wymiary robota i rozstaw sond (linijka).
10. W mBlocku: Python wygenerowany z bloków zdarzeń (`gdy start`, `gdy przycisk A`).

## Etap 2 – jak działa uruchamianie (stan wdrożenia)

- `mbot-run.py` przepisuje kod ucznia (AST): każde wywołanie idzie przez `_sim_call`, każdy obieg pętli oddaje
  sterowanie. Program główny jest owinięty w funkcję-generator (zmienne z poziomu programu jako `global`).
- Koszt czasu: obieg pętli z poleceniem robota/czujnikiem 1 ms, bez nich 0,05 ms (`loopCostMs`, `pureLoopCostMs`).
  Dzięki temu `while not is_press("a"): pass` ani `while True: x += 1` nie zawieszają strony.
- Zdarzenia: `@event.start` rusza po programie głównym; `@event.is_press(...)` na naciśnięcie. Ponowne
  naciśnięcie, gdy funkcja jeszcze działa, jest pomijane **[weryfikacja]**.
- Argumenty sprawdzane w trakcie działania wg `mbot-api.json`: zła wartość (np. sonda `"L3"` w zmiennej) = błąd,
  liczba spoza zakresu = uwaga i przycięcie (dla funkcji niezweryfikowanych tylko uwaga).
- Funkcje spoza listy: uwaga „symulator jeszcze tego nie obsługuje” i `None` – program działa dalej.
- Błędy w trakcie (np. `"Wynik: " + liczba`) po polsku, z zaznaczeniem linii w edytorze.
- `print()` trafia do „Komunikatów programu”, nie na ekran CyberPi **[weryfikacja: co robi print na robocie]**.
- Parametry ruchu (do kalibracji): koło 6,4 cm, rozstaw 11,5 cm, `drive_power` 100 % ≈ 200 obr/min.
- Przyjęte założenia **[weryfikacja]**: `turn()` i `get_yaw()` – dodatnie w prawo, yaw w zakresie −180…180;
  `get_line_sta("all")` – L2 to najstarszy bit (L2 L1 R1 R2); `drive_speed` – prawe koło z odwrotnym znakiem
  jak w `drive_power`; ultradźwięki bez przeszkody = 300 cm.
- Gdy program się skończy, a silniki dalej pracują (brak `EM_stop`), symulacja trwa do „Stop” – jak na robocie.

## Etap 3 – plansza (stan wdrożenia)

- `mbot-arena.js`: widok z góry, siatka co 10 cm, edycja myszą – prostokąty i walce w 8 kolorach czujnika,
  przesuwanie (też strzałkami), Delete usuwa, pola liczbowe dla zaznaczonego elementu, pozycja i kierunek startu.
  Gotowe plansze, zapis w przeglądarce, pobieranie / wczytywanie `.json`. W trakcie programu edycja jest zablokowana.
- Format planszy: `{"w": 200, "h": 150, "start": {"x", "y", "heading"}, "obstacles": [{"kind": "rect", "x", "y",
  "w", "h", "color"} | {"kind": "circle", "x", "y", "r", "color"}]}` – cm, (x, y) to środek, y w górę, kierunek
  0° = w prawo, 90° = w górę.
- Obrys robota względem osi kół: 9 cm do przodu, 6 cm do tyłu, szerokość 13 cm **[kalibracja]**.
- Zderzenie: robot dojeżdża do miejsca styku i stoi (koła „buksują”, droga i yaw się nie zmieniają),
  komunikat w „Komunikatach programu”, czerwony obrys i znacznik na planszy, licznik zderzeń.
  `straight()` / `turn()` liczą czas, więc przy zderzeniu kończą się po swoim czasie – prawdziwy robot
  (enkodery) może wtedy czekać dłużej **[weryfikacja]**.
- Ultradźwięki: 7 promieni w stożku ±15° od przodu robota, najbliższe trafienie (przeszkody i ściany planszy);
  poniżej 3 cm zwraca 3, nic w zasięgu 300 cm = 300. Wiązka rysowana na planszy przy każdym odczycie.

## Etap 4 – czujnik Quad RGB (stan wdrożenia)

- Plansza ma też `"lines": [{"points": [[x, y], …], "width": 2, "color": "black"}]` (taśma, łamana),
  `"zones": [{"x", "y", "w", "h", "color"}]` (kolorowe pola na podłodze) i `"quadMount": "bottom" | "front"`.
- Edytor: „+ Linia” (dwa kliknięcia: początek i koniec; zawsze jeden prosty odcinek,
  trzecie kliknięcie zaczyna nową, osobną linię; Esc przerywa / wyłącza narzędzie), „+ Pole”, montaż czujnika w ustawieniach robota (klik w robota). Nowe gotowe plansze:
  owal do jazdy po linii, kolorowe pola, kolor przeszkody z czujnikiem z przodu. Przykład w edytorze
  proponuje pasującą planszę.
- **Pod spodem**: sondy 6 cm przed osią kół, w bok +2,4 / +0,8 / −0,8 / −2,4 cm (L2, L1, R1, R2) **[kalibracja]**.
  Kolor = linia (na wierzchu) → pole → białe tło. `is_line` = sonda na czarnym **[weryfikacja: czy kolorowe
  linie też liczą się jako linia]**.
- **Z przodu**: każda sonda patrzy prosto przed siebie z przodu robota; kolor przeszkody, jeśli jest bliżej niż
  6 cm **[kalibracja]**, inaczej „black” **[weryfikacja: co zwraca czujnik bez przeszkody]**. `is_line`,
  `get_line_sta` i `get_offset_track` dają wtedy uwagę, że w tym montażu nie mają sensu.
- Panel: podgląd na żywo, co widzi każda sonda; sondy narysowane na robocie w kolorze, który widzą.
  Ręczne ustawianie kolorów sond zniknęło (zostały jasność i głośność otoczenia).
- Sprawdzone: przykład „Jazda po linii” okrąża owal (4,8 m, oś kół najwyżej 0,5 cm od linii).

## Etap 5 – zadania (stan wdrożenia)

- Zakładka „Zadanie” obok „Robot” i „Ściąga”: 5 wbudowanych zadań (`wwwroot/mbot-tasks.json`) albo zadanie
  wczytane z pliku `.json`. Otwarte zadanie zostaje po odświeżeniu strony; „Zakończ zadanie” przywraca własną planszę.
- „✓ Sprawdź zadanie” (pasek nad edytorem i zakładka) uruchamia program na każdym wariancie planszy w czasie
  wirtualnym, bez rysowania – 30 s jazdy to ok. 1–2 s liczenia. Wynik: ✅/❌ dla wariantu, lista warunków
  z powodem i momentem, „Pokaż przejazd” (ślad, zderzenia, miejsce końca na planszy wariantu).
- „▶ Uruchom” w trakcie zadania jedzie po pokazanym wariancie (podgląd na żywo, przyciski naciska uczeń).
- Format pliku (jedno zadanie albo `{"tasks": [...]}`):

```json
{ "title": "Stop przed ścianą", "description": "…", "hint": "polecenia do podpowiedzi",
  "timeLimit": 30,
  "presses": [{ "t": 0.5, "button": "a", "dur": 0.2 }],
  "goals": [{ "type": "stop_before", "min": 5, "max": 15 }, { "type": "no_collision" }],
  "variants": [{ "name": "Ściana daleko", "arena": { …plansza jak z „Zapisz”… }, "goals": [] }] }
```

- Warunki (`goals`, wszystkie muszą być spełnione; wariant może dodać własne):
  `no_collision`; `stop_before {min, max}` (odległość przodu robota od przeszkody na wprost, robot stoi);
  `reach_zone {color, stay}` (czujnik pod spodem – 6 cm przed osią – wjechał na pole; `stay`: stoi na nim na końcu);
  `avoid_zone {color}`; `follow_line {maxOff, minDistance}` (punkt czujnika nigdy dalej niż `maxOff` cm od osi taśmy);
  `end_near_start {maxDist, minDistance}`; `finish {max}` (program się skończył);
  `display_shows {text}` (tekst na ekranie CyberPi, bez wielkości liter); `led_color {color}` (wszystkie zapalone diody).
- Przebieg kończy się, gdy program się skończył i robot stoi, albo po `timeLimit`. `presses` naciska przyciski
  CyberPi w zadanym czasie. Wszystkie wbudowane zadania naciskają A po 0,5 s, żeby program czekający na A ruszył;
  we własnych zadaniach trzeba to dopisać.
- Zadania z rozgałęzieniem: każdy wariant ma inną planszę (np. kolor przeszkody i położenie pól się zamieniają),
  więc program „zawsze w lewo” zalicza tylko część wariantów.

## Widok 3D (stan wdrożenia, 2026-12-25)

- Przełącznik „2D | 3D” w pasku nad planszą (`mbot-arena.js`). Otwiera się 2D, a wybór pamięta przeglądarka ucznia (`mbot.view`);
  edytor nauczyciela zawsze zaczyna od 2D. **Planszę zmienia się tylko w 2D** – wybranie narzędzia w 3D przełącza na widok z góry.
- `mbot-3d.js` (scena i kamera) i `mbot-robot-3d.js` (model robota) wczytują się dopiero przy pierwszym włączeniu 3D, razem z three.js.
  W tym czasie widać „Wczytuję widok 3D…”. Programy karty graficznej przygotowują się w tle, więc strona się nie zatrzymuje.
  Światło, cienie, odbicia i drewno są wspólne z Szachami 3D (`createView` z `chess-models.js`, `materialTile` z `chess-board.js`).
- 1 jednostka sceny = 1 cm. Robot ma wymiary ze stałych symulatora, a wysokości (przeszkody 8 cm, ściany 6 cm) są tylko do oglądania –
  symulator liczy na płaszczyźnie.
- Na robocie widać to, co na prawdziwym: ekran CyberPi na żywo, diody, kręcące się koła, sondy Quad RGB w kolorze, który widzą (montaż pod
  spodem albo z przodu), i wiązkę ultradźwięków. Zderzenie: czerwone nadwozie i znak ✕, tak jak w 2D.
- Kamera: „Mój robot” jedzie za robotem, „Cała plansza” dobiera odległość tak, żeby plansza mieściła się w kadrze pod każdym kątem.
  Przeciąganie obraca, prawy przycisk (albo Shift, albo dwa palce) przesuwa, −/+ oraz Ctrl i kółko przybliżają, działają też strzałki.
- „Cienie i połysk” wyłącza efekty na słabszych komputerach (`mbot.effects`). Bez WebGL zostaje 2D z komunikatem.
- Połysk przeszkód i taśmy jest celowo słaby, żeby odbicia nie zmieniały koloru, który program ma rozpoznać.
- Zmierzone na zintegrowanej karcie Intel Iris Xe, plansza 5 × 5 m, obraz 935 × 620: jeden robot 7,8 ms na klatkę, 28 robotów 13,3 ms,
  28 robotów bez efektów 8,2 ms (na 60 klatek/s wystarcza 16 ms). Na szkolnych komputerach jeszcze niesprawdzone.

## Wgrywanie na robota: USB i Bluetooth (prototyp, 2026-12-11)

Przycisk „⇪ Wgraj na robota” z wyborem „przez Bluetooth” (domyślnie) / „przez kabel USB” obok „Kopiuj do mBlocka”
(`wwwroot/mbot-upload.js`). USB działa przez Web Serial, Bluetooth przez Web Bluetooth – oba
**tylko w Chrome/Edge** i **tylko na bezpiecznej stronie** (https:// albo localhost). Przy zwykłym http
w szkolnej sieci przycisk tłumaczy, że trzeba użyć „Kopiuj do mBlocka”. Do szkolnego wdrożenia potrzebny jest
certyfikat HTTPS dla serwera albo zasada Chrome/Edge `OverrideSecurityRestrictionsOnInsecureOrigin` z adresem
serwera (ustawiana centralnie przez administratora) **[do decyzji]**.

Protokół **nie jest publikowany przez Makeblock**. Odczytany z kodu edytora Pythona w mBlock 5.6.0
(`resources/app.asar`, `packages/renderer/dist/mcode`), tak samo wgrywa mBlock:

- USB: port szeregowy 115200 bodów **[weryfikacja na robocie]** (mBlock filtruje porty po producencie 0x1A86 – układ
  WCH CH340); dongle Bluetooth Makeblocka system też widzi jako port szeregowy, więc działa tą samą drogą;
- Bluetooth wbudowany w komputer (kod Web Bluetooth z mBlock 5.6, `common.*.js`): urządzenie o nazwie zaczynającej się
  od „Makeblock”, usługa `FFE1`, zapis do charakterystyki `FFE3` (bez odpowiedzi), odbiór przez powiadomienia `FFE2`
  – „przezroczysty UART”, te same bajty co po kablu; zapisujemy po 20 B (bezpieczne przy domyślnym MTU)
  **[weryfikacja na robocie: czy CyberPi reklamuje się jako „Makeblock…”, czy działa bez parowania w Windows]**;
- ramka: `F3, (F3 + dł_lo + dł_hi) & FF, dł_lo, dł_hi, dane…, suma(dane) & FF, F4` (długość little-endian);
- najpierw tryb wgrywania: dane `0D 00 00` (ramka `F3 F6 03 00 0D 00 00 0D F4`; `0D 00 01` = tryb „online”);
- plik `/flash/main.py` (UTF-8): nagłówek `01 00 5E 01 n_lo n_hi | 00, rozmiar (4 B LE), XOR słów 4-bajtowych (4 B), ścieżka`,
  potem kawałki po 80 B: `01 00 5E 02 n_lo n_hi | przesunięcie (4 B LE), bajty`;
- każdą ramkę pliku robot potwierdza ramką zwrotną, bajt 9: `0` = OK, `1` = błąd zapisu, `240` = zła suma;
  mBlock czeka 3 s, nagłówek ponawia raz;
- poza ramkami robot wysyła zwykły tekst (np. wynik `print`) – pokazujemy go w „Komunikatach programu” jako [robot].

Zgodność ramek sprawdzona testem z dosłownie przepisanym kodem mBlocka; przebieg na stronie – na udawanym porcie USB
i udawanym urządzeniu Bluetooth (dzielenie na kawałki po 20 B i składanie odpowiedzi z kawałków).
**Nie sprawdzone na prawdziwym CyberPi**: czy po wgraniu program sam startuje, czy prędkość portu jest właściwa,
czy oprogramowanie robota nie wymaga wcześniej innej wymiany (np. odczytu wersji). Ryzyko: aktualizacja mBlocka
lub oprogramowania CyberPi może zmienić protokół – wtedy zostaje „Kopiuj do mBlocka”.

## Etapy

1. **Edytor + „Sprawdź kod” + ściąga**: już przydatne samo w sobie, bez symulacji.
2. **Panel CyberPi**: ekran, diody, przyciski, timer, uruchamianie programu w czasie wirtualnym.
3. **Plansza i jazda**: ruch, ultradźwięki, przeszkody, zderzenia, edytor planszy.
4. **Quad RGB**: linia, kolory podłogi, montaż z przodu.
5. **Zadania**: format, sprawdzanie, 3–5 przykładowych zadań.
6. (później) Zadania w pokoju nauczyciela i wyniki uczniów w panelu.

## Otwarte kwestie

- Pełna lista funkcji spoza MVP, które uczniowie będą chcieli (decyzja po pierwszych lekcjach).
- Czy zadania mają trafiać do modułu Lekcja (zapisy w pokoju, wyniki u nauczyciela) już w MVP, czy później.
- Pyodide i CodeMirror lokalnie zwiększają paczkę instalacyjną (ok. 10–15 MB), ale bez tego strona nie działa offline.

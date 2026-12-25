---
name: mbot2-python
description: Pisze, poprawia i testuje programy w Pythonie (MicroPython) na robota mBot2 / CyberPi firmy Makeblock, z uruchomieniem w symulatorze przed oddaniem. Używaj zawsze, gdy ktoś chce program, przykład, rozwiązanie zadania, kartę pracy z kodem albo poprawkę błędu dla mBota, mBot2 lub CyberPi (jazda, obroty, czujnik ultradźwiękowy, Quad RGB, jazda po linii, kolory, diody, ekran, przyciski, dźwięk), także przy przejściu z bloków mBlock na Pythona i gdy pada tylko „robot” lub „mBlock” w kontekście lekcji.
---

# Programy w Pythonie na mBot2

Odbiorcą jest zwykle nauczyciel albo uczeń, który dotąd programował blokami. Program ma działać na robocie
i dać się przeczytać na lekcji, więc prostota jest ważniejsza od sprytu.

## Przebieg pracy

1. **Ustal zadanie.** Brakujące szczegóły przyjmij rozsądnie (prędkość 40–50, start przyciskiem A, stop 10 cm przed
   przeszkodą) i nazwij te założenia w odpowiedzi. Dopytaj tylko, gdy odpowiedź zmienia program, zwłaszcza o
   **montaż czujnika Quad RGB**: pod spodem widzi linię i podłogę, z przodu kolor przeszkody z bliska, nigdy oba naraz.
2. **Sprawdź funkcje** w [references/api.md](references/api.md). Używaj tylko tych z listy: API Makeblocka ma podobne
   nazwy w różnych wersjach i łatwo wymyślić funkcję, której na robocie nie ma. Gdy zadanie wymaga czegoś spoza listy
   (np. Wi-Fi, serwa), powiedz, że tej funkcji nie da się tu sprawdzić.
3. **Napisz program** według zasad niżej.
4. **Uruchom w symulatorze** (sekcja „Testowanie”) i popraw to, co wyjdzie. Porównaj wynik z zadaniem: brak błędu
   nie znaczy, że robot zrobił to, co miał.
5. **Oddaj** kod w jednym bloku ```` ```python ````, krótko: co robi, jakie założenia, co sprawdzono w symulatorze,
   a co trzeba sprawdzić na robocie. Jeśli symulacji nie dało się uruchomić, napisz to wprost.

## Zasady pisania

- Importy na górze, tylko potrzebne: `import cyberpi, mbot2, mbuild, time`. Wywołania z pełną nazwą modułu.
- Nazwy zmiennych i komentarze po polsku (`odleglosc`, `kolor`, bez polskich znaków w nazwach), jeden komentarz na
  krok, nie na linię. Wartości do strojenia (`PREDKOSC`, `STOP_CM`) nazwij na początku programu.
- Trzymaj się konstrukcji znanych z bloków: `if`, `while`, `for`, proste funkcje. Klasy, lambdy i wyjątki utrudniają
  lekcję, a nic tu nie dają.
- Zacznij od czekania na przycisk A. Robot rusza po wgraniu, często jeszcze na biurku z podłączonym kablem.

## Na czym programy się wykładają

- **Jazda bez czasu nie staje sama.** `forward(50)` jedzie aż do `mbot2.EM_stop("all")`. Z czasem (`forward(50, 2)`)
  oraz `straight()` i `turn()` program czeka na koniec ruchu, więc czujnik nie jest w tym czasie sprawdzany.
  Do „jedź, aż…” użyj `forward()` bez czasu i pętli.
- **Pętla z czujnikiem musi czytać go w środku.** `d = ultrasonic2.get(1)` przed pętlą daje wartość z jednej chwili.
- **`turn(90)` to w prawo, `turn(-90)` w lewo.**
- **`drive_power` / `drive_speed`: prawe koło ma odwrotny znak**, prosto to `(50, -50)`. Początkującym dawaj
  `forward` / `turn_left` / `turn_right`.
- **Ekran przyjmuje tekst**: `cyberpi.console.println("Odleglosc: " + str(d))`. `print()` idzie do komputera,
  nie na ekran robota.
- **Kolory z `get_color_sta` są po angielsku** (`"red"`, nie `"czerwony"`) i wymagają podania sondy
  `"L2"`, `"L1"`, `"R1"` lub `"R2"` (od lewej do prawej).
- **Trzymany przycisk liczy się wiele razy.** Przy liczeniu naciśnięć poczekaj na puszczenie:
  `while cyberpi.controller.is_press("a"): pass`.

## Wzorce

Stop przed przeszkodą:

```python
import cyberpi, mbot2, mbuild

PREDKOSC = 50
STOP_CM = 10

cyberpi.console.println("Wcisnij A")
while not cyberpi.controller.is_press("a"):
    pass

mbot2.forward(PREDKOSC)
while mbuild.ultrasonic2.get(1) > STOP_CM:
    pass
mbot2.EM_stop("all")
```

Jazda po linii (czujnik pod spodem) – wnętrze `while True:`:

```python
    lewy = mbuild.quad_rgb_sensor.is_line("L1")
    prawy = mbuild.quad_rgb_sensor.is_line("R1")
    if lewy and prawy:
        mbot2.forward(40)
    elif lewy:
        mbot2.turn_left(30)
    elif prawy:
        mbot2.turn_right(30)
    else:
        mbot2.EM_stop("all")
```

## Testowanie

Zapisz program do pliku `.py` i uruchom (sam Python 3.9+, bez bibliotek):

```bash
python scripts/test_program.py program.py --press a@0.5 --wall 80
```

Skrypt najpierw sprawdza kod, potem uruchamia go w czasie wirtualnym i wypisuje tor jazdy, ekran, diody, zderzenia
i uwagi. Dobierz sytuację do zadania:

| Opcja | Co daje |
|---|---|
| `--press a@0.5` | naciśnięcie przycisku w danej sekundzie (można powtórzyć); bez niego program czekający na A nie ruszy |
| `--wall 80` | ściana 80 cm przed robotem |
| `--obstacle red@60` | kolorowa przeszkoda 60 cm przed robotem |
| `--zone green@50` | kolorowe pole na podłodze, środek 50 cm przed czujnikiem pod spodem |
| `--line` | owalna czarna linia, robot stoi na niej |
| `--front` | czujnik Quad RGB zamontowany z przodu |
| `--arena plansza.json` | plansza zapisana na stronie `/mbot-solo` |
| `--task linia` | gotowe zadanie z oceną, samo naciska A po 0,5 s (`--list-tasks` wypisuje nazwy) |
| `--time 30` | ile sekund symulować |

Program z rozgałęzieniem uruchom dla każdej gałęzi (np. `--obstacle red@60`, potem `blue@60`), a program z czujnikiem
dla co najmniej dwóch odległości. Inaczej wartość wpisana na sztywno przejdzie niezauważona.

Symulator jest przybliżeniem: wymiary robota, prędkości i zasięg czujnika koloru nie były kalibrowane na sprzęcie.
Nie obiecuj, że centymetry i stopnie będą się zgadzać. Funkcje oznaczone w api.md „do sprawdzenia” mogą na robocie
zachować się inaczej, więc gdy ich użyjesz, powiedz o tym.

## Wgranie na robota

W mBlock 5: edytor Pythona, urządzenie CyberPi, tryb **Wgraj** (Upload), wklej kod, wgraj. Na stronie `/mbot` aplikacji
Teacher Help służy do tego przycisk „⇪ Wgraj na robota” (Bluetooth lub USB, Chrome/Edge, adres https albo localhost).

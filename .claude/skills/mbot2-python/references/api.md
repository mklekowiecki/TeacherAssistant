# Funkcje mBot2 / CyberPi

Parametry z `=` są opcjonalne. **[do sprawdzenia]** = sygnatura lub działanie niepewne. Pozostałe pochodzą z przykładów i instrukcji Makeblocka, ale nie każda była próbowana na robocie.
`index` to numer modułu mBuild (zwykle 1). Moduły do importu: `cyberpi`, `mbot2`, `mbuild`, `event`, `time`, `math`, `random`.
Drugi zapis spotykany w materiałach: `import cyberpi as cpi`, potem `cpi.mbot2.forward(...)`. Nie mieszaj obu w jednym programie.
Kolory: `"black"`, `"white"`, `"red"`, `"yellow"`, `"green"`, `"cyan"`, `"blue"`, `"purple"`.

## Jazda

- `mbot2.forward(speed, run_time=)` – Jedź do przodu. Z czasem – jedzie tyle sekund i staje. Bez czasu – jedzie, aż go zatrzymasz. (speed: -200…200; run_time: od 0)
- `mbot2.backward(speed, run_time=)` – Jedź do tyłu. Z czasem – tyle sekund, bez czasu – aż go zatrzymasz. (speed: -200…200; run_time: od 0)
- `mbot2.straight(distance, speed=)` – Przejedź podaną liczbę centymetrów (ujemna = do tyłu). Program czeka, aż robot dojedzie. (speed: 0…200)
- `mbot2.turn(angle, speed=)` – Obróć się w miejscu o kąt w stopniach: dodatni w prawo, ujemny w lewo. Program czeka na koniec obrotu. (speed: 0…200)
- `mbot2.turn_left(speed, run_time=)` – Kręć się w lewo w miejscu. Z czasem – tyle sekund, bez czasu – aż go zatrzymasz. (speed: -200…200; run_time: od 0)
- `mbot2.turn_right(speed, run_time=)` – Kręć się w prawo w miejscu. Z czasem – tyle sekund, bez czasu – aż go zatrzymasz. (speed: -200…200; run_time: od 0)
- `mbot2.EM_stop(port=)` – Zatrzymaj silniki kół. (port: "all", "EM1", "EM2")

## Silniki

- `mbot2.drive_power(left, right)` **[do sprawdzenia]** – Ustaw moc kół (−100…100) i jedź, aż zmienisz. Uwaga: prawe koło ma odwrotny znak – jazda prosto to drive_power(50, -50). (left: -100…100; right: -100…100)
- `mbot2.drive_speed(em1, em2)` **[do sprawdzenia]** – Ustaw prędkość każdego koła w obr./min i jedź, aż zmienisz. Kierunek kół – do sprawdzenia na robocie. (em1: -200…200; em2: -200…200)

## Odległość

- `mbuild.ultrasonic2.get(index=)` – Odległość do przeszkody przed robotem w centymetrach. Zwraca: liczba – centymetry.

## Linia

- `mbuild.quad_rgb_sensor.is_line(ch, index=)` – Czy sonda widzi linię? Zwraca True albo False. (ch: "L2", "L1", "R1", "R2") Zwraca: True / False.
- `mbuild.quad_rgb_sensor.get_line_sta(ch=, index=)` **[do sprawdzenia]** – Stan linii wszystkich sond naraz jako jedna liczba (każda sonda to jeden bit). (ch: "all", "L2", "L1", "R1", "R2") Zwraca: liczba.
- `mbuild.quad_rgb_sensor.get_ground_sta(ch=, index=)` **[do sprawdzenia]** – Stan tła (podłoża) wszystkich sond jako jedna liczba. (ch: "all", "L2", "L1", "R1", "R2") Zwraca: liczba.
- `mbuild.quad_rgb_sensor.get_offset_track(index=)` – Jak bardzo robot zjechał z linii: od −100 (czujnik na lewo od linii) do 100 (na prawo). 0 = dokładnie na linii. Zwraca: liczba −100…100.
- `mbuild.quad_rgb_sensor.get_gray(ch, index=)` – Jasność odbitego światła pod sondą: mało na czarnej linii, dużo na białym. (ch: "L2", "L1", "R1", "R2") Zwraca: liczba 0…100.

## Kolor

- `mbuild.quad_rgb_sensor.get_color_sta(ch, index=)` – Nazwa koloru widzianego przez sondę, po angielsku, np. "red". (ch: "L2", "L1", "R1", "R2") Zwraca: tekst: black, white, red, yellow, green, cyan, blue, purple (lista do potwierdzenia).
- `mbuild.quad_rgb_sensor.get_color(ch, index=)` – Kolor widziany przez sondę jako kod szesnastkowy (hex). (ch: "L2", "L1", "R1", "R2") Zwraca: kod koloru.
- `mbuild.quad_rgb_sensor.get_red(ch, index=)` – Ile czerwonego widzi sonda (0…255). (ch: "L2", "L1", "R1", "R2") Zwraca: liczba 0…255.
- `mbuild.quad_rgb_sensor.get_green(ch, index=)` – Ile zielonego widzi sonda (0…255). (ch: "L2", "L1", "R1", "R2") Zwraca: liczba 0…255.
- `mbuild.quad_rgb_sensor.get_blue(ch, index=)` – Ile niebieskiego widzi sonda (0…255). (ch: "L2", "L1", "R1", "R2") Zwraca: liczba 0…255.
- `mbuild.quad_rgb_sensor.get_light(ch, index=)` – Natężenie światła widziane przez sondę. (ch: "L2", "L1", "R1", "R2") Zwraca: liczba.
- `mbuild.quad_rgb_sensor.set_led(color=, index=)` – Włącz doświetlenie czujnika w wybranym kolorze.
- `mbuild.quad_rgb_sensor.off_led(index=)` – Wyłącz doświetlenie czujnika.

## Ekran

- `cyberpi.console.print(message)` – Wypisz tekst na ekranie (bez przejścia do nowej linii).
- `cyberpi.console.println(message)` – Wypisz tekst na ekranie i przejdź do nowej linii.
- `cyberpi.console.clear()` – Wyczyść ekran.
- `cyberpi.display.show_label(message, size=, x=, y=, index=)` – Pokaż napis w wybranym miejscu ekranu. Ekran ma 128 × 128 punktów; index (0–7) to numer etykiety – nowy napis z tym samym numerem zastępuje stary. (size: 12, 16, 24, 32; x: 0…127; y: 0…127; index: 0…7)

## Diody

- `cyberpi.led.on(r, g, b, id=)` – Zapal diody kolorem RGB (każda składowa 0–255). id: numer diody 1–5 albo "all". (r: 0…255; g: 0…255; b: 0…255; id: 1, 2, 3, 4, 5, "all")
- `cyberpi.led.off(id=)` – Zgaś diody. (id: 1, 2, 3, 4, 5, "all")

## Dźwięk

- `cyberpi.audio.play_tone(frequency, t)` – Zagraj dźwięk o podanej częstotliwości (Hz) przez podany czas (s). (frequency: 0…20000; t: od 0)
- `cyberpi.audio.set_vol(vol)` – Ustaw głośność 0–100. (vol: 0…100)

## Przyciski

- `cyberpi.controller.is_press(name)` – Czy przycisk jest teraz wciśnięty? Zwraca True albo False. (name: "a", "b", "up", "down", "left", "right", "middle", "any_direction", "any_button", "any") Zwraca: True / False.

## Czujniki CyberPi

- `cyberpi.get_brightness()` – Jasność otoczenia (czujnik światła na CyberPi). Zwraca: liczba.
- `cyberpi.get_loudness()` **[do sprawdzenia]** – Głośność dźwięków w otoczeniu (mikrofon CyberPi). Zwraca: liczba.
- `cyberpi.get_yaw()` – Kąt obrotu robota wokół osi pionowej (w stopniach) – przydaje się do sprawdzania skrętów. Zwraca: liczba – stopnie.
- `cyberpi.get_pitch()` – Pochylenie przód–tył (w stopniach). Zwraca: liczba – stopnie.
- `cyberpi.get_roll()` – Przechylenie na boki (w stopniach). Zwraca: liczba – stopnie.
- `cyberpi.reset_yaw()` **[do sprawdzenia]** – Wyzeruj kąt obrotu (yaw).

## Czekanie i czas

- `time.sleep(seconds)` – Czekaj podaną liczbę sekund (można ułamki, np. 0.5). (seconds: od 0)
- `cyberpi.timer.get()` – Ile sekund minęło od startu lub od ostatniego wyzerowania stopera. Zwraca: liczba – sekundy.
- `cyberpi.timer.reset()` – Wyzeruj stoper.

## Zdarzenia

- `@event.start` **[do sprawdzenia]** – Dekorator: funkcja pod nim uruchomi się na starcie programu (jak blok „gdy CyberPi startuje”).
- `@event.is_press(name)` **[do sprawdzenia]** – Dekorator: funkcja pod nim uruchomi się po naciśnięciu przycisku (jak blok „gdy naciśnięto przycisk”). (name: "a", "b", "up", "down", "left", "right", "middle")

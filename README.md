# Pomocnik nauczyciela

Miejsce na szkolne aplikacje i odnośniki do przydatnych stron (w kodzie: Teacher Help). Najważniejsza z aplikacji to Lekcja: nauczyciel zakłada sesję z listą zadań
i udostępnia pliki, uczniowie w przeglądarce pobierają materiały i klikają kafelki
zadań, które już zrobili, a nauczyciel na żywo widzi, jaki procent uczniów skończył
każde zadanie.

## Uruchomienie

Wymagany .NET 10 SDK. Aplikacja „Liczymy z gwiazdkami” jest submodułem gita – po sklonowaniu repozytorium
(i po `git pull`, który ją zmienia) trzeba ją pobrać, inaczej `/liczymy` da 404:

```bash
git submodule update --init
```

```bash
cd TeacherHelp/TeacherHelp
dotnet run
```

Serwer nasłuchuje na `http://0.0.0.0:80` (wszystkie interfejsy, port 80) – wszystkie aplikacje są
podstronami tego samego adresu. Strona główna to panel nauczyciela, uczniowie wpisują adres komputera
nauczyciela z podstroną (np. `/lekcja`).

| Kto                         | Adres                                        |
|-----------------------------|----------------------------------------------|
| Nauczyciel (cały panel)     | `http://localhost/`                          |
| Uczniowie – lekcja (zadania) | `http://<IP-komputera-nauczyciela>/lekcja`  |
| Uczniowie – ankieta         | `http://<IP-komputera-nauczyciela>/ankieta`  |
| Uczniowie – symulator       | `http://<IP-komputera-nauczyciela>/obwod`    |
| Uczniowie – mBot2 Python na wspólnej planszy (planszę układa nauczyciel w panelu) | `http://<IP-komputera-nauczyciela>/mbot` (`?kod=KOD`) |
| Uczniowie – mBot2 Python dla jednej osoby (własna plansza, zadania) | `http://<IP-komputera-nauczyciela>/mbot-solo` |
| Uczniowie – Stała Kaprekara | `http://<IP-komputera-nauczyciela>/kaprekar` |
| Uczniowie – Liczymy z gwiazdkami (kl. 2) | `http://<IP-komputera-nauczyciela>/liczymy` |
| Uczniowie – budżet domowy   | `http://<IP-komputera-nauczyciela>/budzet`   |
| Gra „Wyścig do 60” (projektor) | `http://localhost/wyscig`                |
| Gra „Bitwa na Ćwiartkach” (tablica) | `http://localhost/statki`          |
| Gra „Mieszamy barwy” (tablica) | `http://localhost/barwy`                 |
| Pokaz „Cztery środki trójkąta” (tablica) | `http://localhost/srodki`      |
| Gra „Szachy 3D” (tablica)    | `http://localhost/szachy`                    |
| Uczniowie – Szachy 3D przez sieć | `http://<IP-komputera-nauczyciela>/szachy` (`?partia=KOD`, widz `?ogladaj=KOD`) |
| Zamek szyfrowy – tablet przy drzwiach | `http://<IP-komputera-nauczyciela>/zamek` |
| Zamek szyfrowy – monitor nauczyciela (drugi tablet, hasło) | `http://<IP-komputera-nauczyciela>/zamek-nauczyciel` |
| Uczniowie – samoocena       | `http://<IP-komputera-nauczyciela>/samoocena` |
| Uczniowie – nagrody klasy (link z panelu) | `http://<IP-komputera-nauczyciela>/nagrody?klucz=…` |
| Dzwonek (zegar lekcji, tylko nauczyciel) | `http://localhost/dzwonek`     |

Panel nauczyciela sam pokazuje adresy dla uczniów (z adresami kart sieciowych komputera) przy każdej aplikacji.
Panel jest podpisany „Pomocnik nauczyciela”, strona ucznia z zadaniami – „Lekcja” (nagłówki i tytuły kart w `wwwroot/teacher.html` i `wwwroot/lekcja.html`).
Inny port: `"Urls": "http://0.0.0.0:5000"` w `appsettings.json` albo `dotnet run -- --urls http://0.0.0.0:5000`
(np. gdy port 80 zajmuje już IIS lub inny serwer – wtedy aplikacja nie wystartuje z błędem „address already in use”).
Uwaga: `dotnet run` bierze adres z profilu w `launchSettings.json` (`applicationUrl`), jeśli go masz –
żeby uruchomić na porcie 80, użyj `dotnet run --no-launch-profile`.

Adres DNS-owy zamiast IP: `TeacherHelp:PublicUrl` w `appsettings.json` (np. `"lekcja.szkola.pl"`, `"lekcja:5000"` albo pełny
`"https://lekcja.szkola.pl"`; bez schematu przyjmowane jest `http://`) – panel nauczyciela pokazuje go uczniom przy każdej
aplikacji zamiast adresów IP kart sieciowych. Pod IIS: `Install-IIS.ps1 -PublicHost lekcja.szkola.pl`. Nazwa musi być
wskazana w DNS (lub w pliku hosts) na komputer nauczyciela.

Hasło nauczyciela ustawia się w `TeacherHelp/appsettings.json` → `TeacherHelp:TeacherPassword`
(domyślnie `zmien-to-haslo` – **zmień je**). Można je też podać bez edycji pliku:
`dotnet run -- --TeacherHelp:TeacherPassword=moje-haslo`.

### Uruchamianie bez `dotnet run`

Exe można odpalić prosto z wyniku buildu lub publish – strony (`wwwroot`) i `appsettings.json`
są kopiowane obok exe i szukane w jego katalogu, niezależnie od tego, skąd program uruchomiono:

```bash
dotnet build -c Release      # → TeacherHelp/bin/Release/net10.0/TeacherHelp.exe
dotnet publish -c Release -o C:\TeacherHelp   # cały katalog do skopiowania na komputer nauczyciela
```

Hasło zmienia się wtedy w `appsettings.json` leżącym obok exe.

### Kafelki na ekranie wyboru (`kafelki.json`)

Wszystkie kafelki – aplikacje i strony – są w jednym pliku. Listę dostarczaną z programem (`TeacherHelp/kafelki.json`, obok exe)
aktualizacja podmienia, dlatego własne zmiany rób w kopii: skopiuj plik do katalogu zapisów (`TeacherHelp:SavesPath`,
domyślnie `%LOCALAPPDATA%/TeacherHelp/zapisy/kafelki.json`). Kopia zastępuje listę w całości, więc kafelki dodane
w nowszych wersjach trzeba do niej dopisać. Na Linuksie `upgrade-linux.sh` nadpisuje kopię listą z paczki (poprzednia zostaje jako `kafelki.json.<data>.bak`). Po zmianie wystarczy odświeżyć panel.

```json
{
  "nazwa": "Pi-stacja",
  "adres": "https://pistacja.tv/",
  "skrot": "Bezpłatne wideolekcje",
  "opis": "Bezpłatne wideolekcje zgodne z podstawą programową – szkoła podstawowa, liceum i technikum",
  "grupa": "materialy",
  "przedmioty": ["matematyka", "fizyka"],
  "ikona": "film",
  "kolor": "red",
  "uwagi": "działa bez konta"
}
```

- Wymagane: `nazwa`, `adres`, `grupa` (`id` z listy `grupy`; kolejność grup i kafelków jak w pliku).
- `adres`: strona `https://…`, aplikacja w panelu (`#lekcja`) albo podstrona serwera (`dzwonek`).
- `skrot`: krótki opis na kafelku (najlepiej do 45 znaków). Pełny `opis` widać po najechaniu i w menu „⋮” kafelka;
  bez `skrot` na kafelku jest początek opisu.
- `przedmioty`: z nich powstaje lista przedmiotów z liczbą aplikacji. Po wybraniu przedmiotu kafelki bez przedmiotów
  są osobno, pod nagłówkiem „Do każdego przedmiotu”.
- `ikona`: nazwa symbolu z `wwwroot/teacher.html` bez `i-` (np. `film`, `globe`) albo plik z `wwwroot`; domyślnie globus.
  `kolor`: `blue`, `green`, `amber`, `red`, `teal`, `violet`.
- Żeby ukryć aplikację, usuń jej kafelek – jej adres dla uczniów działa dalej.
- Błąd w pliku nie blokuje panelu: widać listę domyślną i komunikat, co poprawić.

### Zapora sieciowa

Na komputerze nauczyciela trzeba zezwolić na połączenia przychodzące na port 80 – inaczej strona
działa pod `localhost`, ale uczniowie jej nie widzą. Najprościej przy pierwszym uruchomieniu kliknąć
„Zezwalaj” w oknie Zapory Windows, albo (PowerShell jako administrator):

```powershell
New-NetFirewallRule -DisplayName "Teacher Help" -Direction Inbound -Protocol TCP -LocalPort 80 -Action Allow -Profile Private,Domain
```

### Pakiet MSIX (Windows)

`deploy/msix/Build-Msix.ps1` buduje pakiet (x64, self-contained) w `dist/msix-<commit>`. Bez certyfikatu jest niepodpisany –
instalacja na Windows 11, w PowerShellu administratora: `Add-AppxPackage -Path <plik.msix> -AllowUnsigned`.
Z `-CertificateThumbprint` pakiet jest podpisany; komputer musi ufać temu certyfikatowi.

- Start z menu Start („Pomocnik nauczyciela”): pierwsze uruchomienie pyta o hasło, potem otwiera panel. Zamknięcie okna kończy serwer.
- Ustawienia (hasło, port w `Urls`, `PublicUrl`) i zapisy leżą w `%USERPROFILE%\TeacherHelp` i zostają po odinstalowaniu.
- Zapora: pakiet zgłasza regułę dla portu 80 w sieciach prywatnych i domenowych; przy innym porcie regułę trzeba dodać samemu.

### Linux (serwer w szkole, Raspberry Pi albo VPS w internecie)

Skrypt `deploy/install-linux.sh` (Ubuntu/Debian; na innych dystrybucjach z `dnf`) instaluje aplikację jako usługę
systemd za nginx. Aplikacja jest publikowana jako *self-contained* – na serwerze nie trzeba instalować .NET.

```bash
sudo deploy/install-linux.sh                              # sieć lokalna, port 80; zapyta o hasło
sudo deploy/install-linux.sh --domain lekcja.szkola.pl    # internet: HTTPS z Let's Encrypt (certbot)
```

- Bez .NET SDK na serwerze: opublikuj na dowolnym komputerze i skopiuj folder razem ze skryptem:
  `dotnet publish TeacherHelp/TeacherHelp.csproj -c Release -r linux-x64 --self-contained -o paczka`
  (Raspberry Pi: `-r linux-arm64`), potem `sudo ./install-linux.sh --publish-path paczka`.
- Inne opcje: `--port 8080`, `--password …`, `--no-nginx` (aplikacja sama słucha na porcie), `--uninstall [--remove-files]`.
- Pliki: aplikacja w `/opt/teacherhelp`, hasło w `/opt/teacherhelp/appsettings.Production.json`,
  usługa `teacherhelp` (`journalctl -u teacherhelp -f`), nginx w `/etc/nginx/sites-available/teacherhelp`.
  Ponowne uruchomienie skryptu aktualizuje aplikację i zachowuje hasło.
- **Aktualizacja bez zmiany ustawień**: `sudo ./upgrade-linux.sh` (obok folderu `paczka`) podmienia pliki
  w `/opt/teacherhelp` (zostaje `appsettings.Production.json`), nadpisuje własny `kafelki.json` (kopia `.bak` obok) i restartuje usługę – nie rusza nginx, usługi systemd ani innych zapisów.
- Aplikacja słucha tylko na `127.0.0.1:5000`; nginx przekazuje WebSockets (SignalR), przyjmuje pliki do 200 MB (ZIP lekcji do 1 GB)
  i podaje nagłówki `X-Forwarded-*` – aplikacja ufa im tylko od proxy na tym samym komputerze.
- Przy `--domain` panel pokazuje uczniom adres `https://<domena>` (ustawienie `TeacherHelp:PublicUrl`)
  zamiast adresów kart sieciowych serwera.
- Logowanie nauczyciela: najwyżej 10 prób na minutę z jednego adresu (potem 429 „Za dużo prób logowania”).
- **Nginx z innymi aplikacjami**: skrypt dodaje tylko własny plik `teacherhelp` i nie zmienia innych stron
  (nginx jest przeładowywany, nie restartowany). Bez `--domain` nie może dzielić portu z innymi stronami, więc
  wtedy przerywa instalację – podaj `--domain` (np. subdomena) albo osobny `--port 8080`. Gdy port 5000 jest zajęty: `--app-port 5080`.
- **W internecie jeden serwer = jeden nauczyciel**: lekcja, ankieta i gra są wspólne dla całej instancji.

Testy: `dotnet test` w katalogu `TeacherHelp/`.

## Specyfikacja (ustalona metodą sokratejską)

**Pokoje** (szczegóły: `docs/pokoje-lekcji.md`)
- Kilku nauczycieli może prowadzić lekcje jednocześnie – każdy w swoim **pokoju**. Hasło nauczyciela zostaje jedno.
- Po wejściu w „Lekcja” nauczyciel widzi kafelki pokoi (nazwa i to, co w nich trwa) i może dodać pokój. Adres dla uczniów,
  zmiana nazwy i usuwanie są w menu „⋮” kafelka. Każdy pokój ma własną lekcję, uczniów, pliki i **własne zapisy**.
- Kod pokoju (6 znaków bez mylących `0/o`, `1/l/i`) jest nadawany przy tworzeniu i nigdy się nie zmienia –
  od niego zależą link dla uczniów i katalog zapisów; nazwę można zmieniać i nie musi być unikalna.
- Wejście do pokoju z trwającą lekcją pyta „Na pewno wejść?” – chyba że ta przeglądarka była ostatnio w tym pokoju.
  Adres panelu: `#lekcja` (lista pokoi), `#lekcja/<kod>` (pokój).
- **Pasek pokoju** (`wwwroot/lesson-band.js`): nazwa pokoju z listą do szybkiej zmiany, czas do dzwonka, kod dla uczniów (po kliknięciu
  adres do skopiowania albo pokazania na rzutniku) i zakładki Lekcja, Klasy, Zamek, Nagrody. Przy zakładce widać, co trwa,
  np. „7b, 18 z 20” przy otwartym wejściu. Nad tablicą trwającej lekcji pasek jest niski, a kod jest na tablicy.
- Usunięcie pokoju to tylko status `deleted` w pliku; pokoju z trwającą lekcją nie da się usunąć. Razem z pokojem znikają z widoku
  jego klasy (otwarte dla nich wejścia Zamka się zamykają), ale wszystko zostaje na dysku. Przywraca administrator:
  `"status": "active"` w `pokoje.json` i restart serwera.
- Lista pokoi leży w `<katalog zapisów>/pokoje.json`, zapisy pokoju w `<katalog zapisów>/pokoje/<kod>/`.
  Uszkodzony `pokoje.json` zatrzymuje start serwera (zamiast nadpisania pustą listą).
- **Zapisy sprzed pokoi** zostają w katalogu zapisów i nie są widoczne w żadnym pokoju. Żeby je odzyskać,
  przenieś katalog zapisu (np. `7b_2026-11-20_Ułamki`) do `<katalog zapisów>/pokoje/<kod>/`.
- Uczeń na `/lekcja` widzi tylko pokoje, w których trwa lekcja: przy jednej wchodzi od razu, przy kilku wybiera
  (nazwa i kod), przy żadnej czeka. Link `/lekcja?pokoj=<kod>` prowadzi prosto do pokoju (bez wyboru; gdy lekcja
  nie trwa – czeka na nią). Wybrany pokój i token ucznia są pamiętane w przeglądarce osobno dla każdego pokoju.
- Pozostałe aplikacje (ankieta, budżet i inne) nie mają pokoi – działają jak dotąd, jedna na serwer.

**Sesja**
- Nauczyciel loguje się hasłem i rozpoczyna lekcję, podając **klasę** (np. `7b`), **temat** i liczbę zadań – powstają zadania 1…N.
- Klasę wybiera się przyciskiem z **listy klas pokoju** (z uczniami) albo wpisuje samą nazwę („Bez listy”) – patrz
  „Klasy w pokoju”. Gdy w Zamku jest otwarte wejście dla klasy z tego pokoju, jest już zaznaczona; inaczej trzeba wybrać.
  Pod klasą jest jej ostatnia lekcja do wczytania. Punkty i widoczność próśb o pomoc są zwinięte w „Punkty i pomoc”.
- W trakcie sesji można dopisywać kolejne zadania (z opcjonalnym tytułem). Kliknięcie kafelka zadania
  albo nagłówka kolumny otwiera **panel zadania**: tytuł i **treść dla ucznia** w edytorze z paskiem
  (pogrubienie, kursywa, podkreślenie, nagłówek, listy, link, obrazek, „Wyczyść”).
- Wklejanie z Worda i ze stron zachowuje pogrubienia, nagłówki, listy, tabele i linki; kroje, rozmiary i kolory
  czcionek, style, skrypty i ramki są usuwane (`wwwroot/rich-text.js` – ta sama lista dozwolonych znaczników
  przy zapisie w edytorze i przy wyświetlaniu u ucznia).
- **Obrazki** w treści: zrzut ekranu Ctrl+V, przeciągnięcie albo przycisk „Obrazek”. Przeglądarka zmniejsza
  szersze niż 1600 px (zrzuty zostają w PNG) i od razu wysyła na serwer (PNG/JPEG/GIF/WebP, do 20 MB);
  w treści jest adres `api/images/{id}`. Obrazki z Worda wklejone razem z tekstem zwykle nie przechodzą
  (Word podaje ścieżki do swoich plików tymczasowych) – wtedy pomaga przycisk „Obrazek”.
  W zapisie lekcji są w `obrazy/`; obrazki usunięte z treści znikają z zapisu przy najbliższym autozapisie.
- **Treść dla grup**: zakładki „Dla wszystkich / Grupa A / B / C” w panelu zadania. Uczeń widzi treść wspólną,
  a pod nią (za kreską) wariant swojej grupy – bez nazwy grupy; uczeń bez grupy widzi tylko treść wspólną.
  Kropka ● na zakładce = jest treść; kafelek statystyk pokazuje „📖 treść (+A, C)”. Puste warianty są pomijane.
- Zadanie = numer + opcjonalny tytuł + opcjonalna treść (HTML) + warianty treści dla grup + przełącznik
  **„Wymaga zatwierdzenia nauczyciela”** (domyślnie włączony dla nowych zadań; jego wyłączenie zatwierdza czekające zgłoszenia).
- **Statusy zadań** u ucznia: *Nowe* → uczeń zgłasza → *Czeka na zatwierdzenie* → nauczyciel: *Zatwierdzone*
  albo *Do poprawy* (z komentarzem). Zadanie bez zatwierdzania po zgłoszeniu od razu jest *Zatwierdzone*.
  Uczeń może cofnąć zgłoszenie, dopóki nauczyciel go nie rozpatrzył (i zadanie zatwierdzone samo).
- **Kolejne zadanie jest zablokowane** (🔒, sam tytuł – serwer nie wysyła treści ani plików), dopóki poprzednie nie jest
  zatwierdzone. Nauczyciel może je odsłonić uczniowi albo zatwierdzić zadanie bez zgłoszenia.
- **Klasa idzie razem** (menu „⋯”, domyślnie wyłączone): nauczyciel wskazuje, na którym zadaniu jest klasa. Kto je skończył,
  ma punkty od razu, ale *czeka na resztę klasy* – następne zadanie otwiera dopiero „Idziemy dalej”. Pozostali kończą
  swoim tempem i do granicy przechodzą bez czekania. Zadań już otwartych granica nie zamyka, a „odsłoń” ją omija.
  Włączenie trybu pokazuje klasie prośby o pomoc: czekający widzą zachętę do pomagania, a pracujący – ilu kolegów może
  im pomóc (bez nazwisk). Granica zapisuje się z lekcją; w szablonie zaczyna od pierwszego widocznego zadania.
- **Lista „Do sprawdzenia”**: jeden wiersz na zgłoszenie, od najstarszego (trzy widoczne, reszta po „+ N kolejnych”).
  Nowe zgłoszenie miga na liście i w tabeli, dopóki nauczyciel raz go nie otworzy (wspólnie dla wszystkich jego urządzeń).
  Kliknięcie wiersza albo komórki tabeli (uczeń × zadanie) otwiera okno z ostatnim
  zgłoszeniem i akcjami: zatwierdź (także bez zgłoszenia), do poprawy, odsłoń zablokowane zadanie.
- **Hamulec na klikanie w kółko**: uczeń, który sam opuścił rękę, może znowu poprosić o pomoc po 15 sekundach; tak samo
  ponowne zgłoszenie zadania po własnym cofnięciu. Opuszczenie ręki przez nauczyciela lub „Idę pomóc” nie włącza odliczania.
- **Dźwięk powiadomień** (🔔/🔕 w nagłówku lekcji, osobno na każdym urządzeniu, domyślnie wyłączony): inny dźwięk dla prośby
  o pomoc i inny dla zgłoszenia, tylko z otwartego pokoju. Gra, gdy dana kolejka była pusta, i przypomina co 2 minuty, dopóki
  ktoś czeka; dotknięcie panelu odkłada przypomnienia. Wejście do pokoju i włączenie dźwięku niczego nie grają.
  „⚠️ Dotknij, aby włączyć dźwięk” – przeglądarka wstrzymała dźwięk (np. po odświeżeniu strony). Przy HTTPS panel z włączonym
  dźwiękiem nie pozwala zgasnąć ekranowi; po zablokowaniu tabletu lub przejściu do innej aplikacji sygnału może nie być.
- **Autozapis**: po każdej zmianie (także gdy uczeń zaznaczy zadanie) lekcja zapisuje się na serwerze w katalogu
  `klasa_RRRR-MM-DD_temat` (data = dzień rozpoczęcia): `lekcja.json` (pełny stan: zadania, uczniowie, grupy, statusy,
  odpowiedzi i komentarze; obrazki z odpowiedzi w `rezultaty/`; starsze zapisy bez statusów – „zrobione” = zatwierdzone)
  i `wyniki.csv` (do Excela) oraz `pliki/` (zawartość udostępnionych plików pod losowym Id; oryginalne nazwy,
  zadania i grupy są w `lekcja.json`). Wczytana lekcja zapisuje się dalej do tego samego katalogu.
  Gdy przy starcie taki zapis już jest, panel pyta: „Nadpisz” / „Wczytaj istniejący” / „Anuluj”.
  Znaki zakazane w nazwach plików zamieniają się na „-”, a przy długiej nazwie klasy temat w nazwie katalogu jest skracany.
  Nagłówek lekcji pokazuje ostatni zapis („✓ Zapisano 12:25:26 jako …”); gdy zapis się nie uda (np. brak praw
  do katalogu), pokazuje czerwony błąd z nazwą katalogu – serwer działa dalej i ponawia zapis przy kolejnej zmianie.
- **Okno startowe** pokazuje obok formularza zapisane lekcje (najpierw ostatnio zmieniane; starsze niż 30 dni są zwinięte)
  z szukaniem (klawisz `/`, bez polskich znaków), wyborem klasy i kolejnością. Przy lekcji jest „Wczytaj”, a w menu „⋮”:
  „Użyj w innej klasie” (szablon: te same zadania i pliki, bez uczniów i wyników, z dzisiejszą datą; pyta o klasę i temat),
  „Pobierz ZIP” i „Usuń zapis” (nie da się usunąć zapisu trwającej lekcji).
- **ZIP**: „Pobierz ZIP” (w trakcie lekcji i w menu zapisu) pakuje katalog zapisu w tym samym układzie
  (`lekcja.json`, `wyniki.csv`, `pliki/`). „Wczytaj z pliku → Lekcja z pliku ZIP” rozpakowuje go jako zapis na serwerze (nazwa z `lekcja.json`,
  przy istniejącej pyta jak przy starcie) i od razu wznawia lekcję. Limit 1 GB; z ZIP-a brane są tylko pliki lekcji.
- Katalog zapisów: `TeacherHelp:SavesPath` w `appsettings.json`, domyślnie `%LOCALAPPDATA%/TeacherHelp/zapisy`
  (na Linuksie `~/.local/share/TeacherHelp/zapisy` użytkownika usługi, a po `install-linux.sh`
  `/var/lib/teacherhelp/zapisy`); zapisy pokoju są w `pokoje/<kod>/`,
  a ścieżka jest widoczna w oknie startowym pokoju.
- „Zakończ lekcję” zapisuje ostatni stan (z plikami) i czyści pamięć serwera.
- Wyniki do Excela to `wyniki.csv` w zapisie lekcji i w ZIP-ie (osobny przycisk „Eksport CSV” został usunięty):
  separator `;`, UTF-8 – otwiera się w polskim Excelu; kolumny `Imię;Nazwisko;<zadania…>`, ostatni wiersz „Procent”.
- **Wznowienie ze starego pliku CSV** (zgodność wstecz): w „Wczytaj z pliku” nauczyciel podaje klasę i temat
  i wczytuje plik z dawnego „Eksport CSV” (albo `wyniki.csv`) – wracają zadania
  (z tytułami), uczniowie i ich postęp. Wszyscy uczniowie są wtedy *niepołączeni*, dopóki nie wrócą (patrz Uczeń).
  Akceptowany jest też plik po zapisaniu w Excelu (separator `;`, `,` lub tabulator, UTF-8 lub Windows-1250)
  oraz starszy format z jedną kolumną „Uczeń”. Pliki dla uczniów nie są w CSV – trzeba je udostępnić ponownie.

**Pliki**
- Nauczyciel udostępnia pliki z panelu („Pliki dla uczniów”), przypisując je do konkretnego zadania
  albo jako materiały ogólne dla całej lekcji. Można wysłać kilka plików naraz (limit 200 MB na wysyłkę)
  i usuwać udostępnione pliki.
- Uczeń widzi materiały ogólne nad kafelkami, a pliki zadania – pod jego kafelkiem.
  Pliki są pobierane zawsze jako załącznik.
- W trakcie lekcji pliki leżą w katalogu roboczym (`%TEMP%/TeacherHelp/files`, czyszczony po zakończeniu lekcji
  i przy starcie serwera); autozapis kopiuje je do `pliki/` zapisu, a wczytanie zapisu – z powrotem.

**Klasy w pokoju** (szczegóły: `docs/klasy-w-pokoju.md`, `docs/lista-klasy-w-lekcji.md`)
- Klasa to nazwa i lista uczniów. Należy do **pokoju** i zmienia się ją tylko tam: `#lekcja/<kod>/klasy` (zakładka „Klasy”
  na pasku pokoju). Menu „⋮” klasy: zacznij z nią lekcję, otwórz wejście w Zamku, nagrody, punkty, lista uczniów, usuń. Listę wkleja się po jednym uczniu w wierszu; przycisk zamienia „Nazwisko Imię” → „Imię Nazwisko”.
- Kto potrzebuje tej samej 7b, tworzy ją u siebie – listy w dwóch pokojach nic o sobie nie wiedzą.
- W pokoju (nowa lekcja, Nagrody, Zamek) widać tylko jego klasy. Poza pokojem (mBot2, monitor Zamka) lista jest podzielona na pokoje.
- **Klasy ze starszej wersji** (jedna lista w `zamek/klasy.json`) przechodzą do pokoju same, gdy jest dokładnie jeden. Przy kilku
  nauczyciel wskazuje pokój w karcie „Klasy bez pokoju” nad listą pokoi; bez żadnego czekają na pierwszy. Grupy, nagrody, linki
  i historia obecności zostają przy klasie. Kopia sprzed zmiany: `zamek/klasy-kopia.json`.
- Zapis: `<katalog zapisów>/pokoje/<kod>/klasy.json`. Uszkodzony plik wyłącza klasy pokoju do czasu naprawy, serwer go nie nadpisuje.
- Cała klasa jest od razu w tabeli i w procentach, a uczniowie wybierają siebie z listy. Kto tego jeszcze nie zrobił, ma w tabeli
  „Jeszcze nie wszedł”, a kto był i zamknął stronę – „Rozłączony”. Wejść przez drzwi Lekcja nie sprawdza.
- Uczeń dopisany do klasy od razu pojawia się w trwającej lekcji (także we wczytanym zapisie). Lekcja nikogo sama nie usuwa:
  po poprawieniu literówki widać obie wersje nazwiska, zbędną usuwa nauczyciel. Usunięty z lekcji nie wraca.
- Grupy A/B/C ustawione w takiej lekcji pamięta **pokój**, osobno dla każdej klasy (`<katalog zapisów>/pokoje/<kod>/grupy.json`) –
  następna lekcja z tą klasą od nich zaczyna. Uczeń bez zapamiętanej grupy zaczyna bez grupy.
- Usunięcie klasy nie rusza trwającej lekcji ani zapisów – zostaje w nich lista, którą już mają.

**Nagrody** (szczegóły: `docs/nagrody-w-lekcji.md`)
- Nauczyciel przyznaje je uznaniowo uczniom klas pokoju: w lekcji z menu „⋯” ucznia, poza lekcją na stronie „Nagrody” w pokoju
  (`#lekcja/<kod>/nagrody`). Można dopisać, za co. Program niczego nie liczy ani nie przyznaje sam.
- Katalog (tytuł i emoji albo własny obrazek) należy do pokoju. Tę samą nagrodę można dostać wiele razy – każda ma swoją datę.
- Nową nagrodę widzi tylko nagrodzony uczeń, a wszystkie swoje – w ramce „Moje nagrody” na tablicy misji.
- Poza lekcją uczniowie oglądają nagrody z linku klasy, który tworzy nauczyciel. **Kto ma link, zobaczy nagrody i opisy każdego
  ucznia tej klasy** (nazwiska skrócone: „Ania K.”). „Zmień link” unieważnia poprzedni.
- Po poprawieniu nazwiska na liście klasy odznaki czekają na stronie „Nagrody” w „Bez ucznia na liście” – trzeba je przenieść ręcznie.
- Zapis: `<katalog zapisów>/pokoje/<kod>/nagrody.json` i obrazki w `.nagrody/` – osobno od lekcji, więc usunięcie lekcji ich nie kasuje.
  Do kopii zapasowej potrzebny jest też `klasy.json` z tego samego katalogu: odznaki są przypisane do uczniów z tej listy.

**Punkty klasy w okresie** (strona „Nagrody” → „Punkty”, `#lekcja/<kod>/nagrody/punkty`, albo menu „⋮” klasy)
- Dla każdego ucznia klasy: punkty razem, za zadania i za pomoc z lekcji od–do wybranego dnia (tydzień, miesiąc, poprzedni miesiąc,
  rok szkolny albo dowolne dni). Kliknięcie nagłówka kolumny układa uczniów od największej liczby punktów. Widzi je tylko nauczyciel.
- Liczone na bieżąco z **zapisów lekcji tego pokoju** i z trwającej lekcji, każda według swojej punktacji. Osobnej historii nie ma:
  usunięcie zapisu lekcji usuwa też jej punkty z zestawienia. Lekcja należy do okresu według dnia rozpoczęcia.
- Zapisy bez listy klasy (starsze albo „Bez listy”) są dopasowane po nazwie klasy, a uczniowie zawsze po nazwisku. Nazwiska
  spoza listy klasy, np. sprzed poprawienia literówki, są pod tabelą osobno.

**Grupy A/B/C i lista klasy z pliku**
- W trakcie sesji nauczyciel może też wczytać listę klasy („Lista klasy i grupy”): CSV z dwiema kolumnami
  `Dane ucznia;Kategoria` (nagłówek opcjonalny, separator `;`, `,` lub tabulator, kategoria A, B, C albo pusta).
  „Dane ucznia” nie są dzielone na imię i nazwisko – uczeń widzi je na liście dokładnie tak jak w pliku.
- Uczniowie już obecni na lekcji są dopasowani po słowach bez względu na kolejność i wielkość liter
  („Kowalski Jan” = „jan kowalski”) i dostają grupę; pozostali są dopisani jako niepołączeni.
  Od wczytania listy uczeń wybiera siebie z listy; kogo na niej nie ma, wpisuje imię i nazwisko i dołącza z grupą **A**
  (nauczyciel może ją zmienić). Wpisanie nazwiska z listy w dowolnej kolejności słów trafia do ucznia z listy.
- Przy wysyłaniu pliku można zaznaczyć grupy (kilka naraz); bez zaznaczenia plik widzą wszyscy.
  Uczeń widzi tylko pliki dla wszystkich i dla swojej grupy, a swojej grupy nie widzi wcale.
- Pobranie pliku wymaga tokenu ucznia i sprawdza grupę – link przesłany koledze z innej grupy nie zadziała
  (zalogowany nauczyciel pobiera wszystko). Grupę ucznia można ustawić i zmienić w tabeli (kolumna „Grupa”),
  także bez wczytanej listy klasy, gdy uczniowie dopisują się sami.
- `wyniki.csv` ma wtedy kolumnę `Kategoria`; wznowienie z takiego pliku CSV przywraca grupy i tryb listy
  (zapis lekcji w `lekcja.json` przywraca je zawsze).

**Uczeń**
- Przed rozpoczęciem sesji widzi ekran „Poczekaj, aż nauczyciel rozpocznie lekcję”; strona sama się przełącza.
- Wchodząc, wpisuje imię i nazwisko (osobne pola, każde do 40 znaków). Imię i nazwisko są unikalne w sesji
  (bez rozróżniania wielkości liter, nadmiarowe spacje są usuwane); zajęte → komunikat, żeby poprosić nauczyciela o odłączenie.
- **Powrót do sesji**: jeśli w sesji są uczniowie niepołączeni (zamknęli przeglądarkę, sesja wznowiona z CSV
  albo odłączeni przez nauczyciela),
  ekran logowania pokazuje ich listę „Wracasz na lekcję? Wybierz siebie” – kliknięcie (z potwierdzeniem) przypisuje
  ucznia do tej przeglądarki razem z postępem. Wpisanie tego samego imienia i nazwiska działa tak samo.
  Pod listą jest zawsze formularz „Pierwszy raz na tej lekcji?” – nowy uczeń dołącza do wznowionej sesji
  normalnie, z pustym postępem.
- Przeglądarka zapamiętuje ucznia (token w `localStorage`), więc odświeżenie strony (F5) nie gubi postępu.
- Serwer śledzi otwarte połączenia ucznia (SignalR). Uczeń bez żadnej otwartej karty jest *niepołączony*
  i pojawia się na liście do wybrania – np. po zamknięciu przeglądarki i wyczyszczeniu jej danych może wrócić,
  klikając swoje nazwisko. Wybranie z listy daje nowy token; stary (w zamkniętej przeglądarce) przestaje działać.
- Zadania to kartki na korkowej tablicy misji, ze statusem (⏳ czeka, ↺ do poprawy, ✓, 🔒 zablokowane). Kliknięcie otwiera okno
  zadania: tytuł, sformatowana treść (obrazki, tabele, linki otwierane w nowej karcie), pliki zadania, komentarz
  nauczyciela i **odpowiedź** – tekst (do 5000 znaków) i do 3 obrazków (zrzut ekranu Ctrl+V, przeciągnięcie
  albo „Dodaj obrazek”; zmniejszane do 1600 px, do 5 MB). Na tablecie i telefonie jest też „📷 Zrób zdjęcie” –
  od razu otwiera tylny aparat, działa również po HTTP. Odpowiedź nie jest obowiązkowa. Przyciski:
  „Zakończ zadanie ✓” / „Wyślij do sprawdzenia” i „Cofnij zgłoszenie”. Liczy się tylko ostatnie zgłoszenie;
  po „do poprawy” pole jest puste, a komentarz nauczyciela zostaje widoczny. Szkic odpowiedzi nie ginie
  po zamknięciu okna ani po przeładowaniu strony (`localStorage`, razem z tokenem ucznia – inna osoba na tym samym
  urządzeniu go nie zobaczy); znika po zgłoszeniu zadania. Obrazki z odpowiedzi widzi tylko ten uczeń i nauczyciel.
- **Tablica misji w 3D** (three.js, światło i cienie wspólne z Szachami 3D): drewniana rama, kartki na pinezkach, włóczka między
  misjami, kłódki na zablokowanych i stempel przybijany przy zmianie statusu. Tablicę można przeciągnąć i obejrzeć z boku; po
  puszczeniu wraca na wprost. Przycisk „🧊 3D” w nagłówku przełącza na płaską wersję (wybór pamięta przeglądarka). Komputer bez
  karty graficznej dostaje od razu płaską, a gdy klatki rysują się wolno, scena sama wyłącza cienie, a potem ruch kamery.
  Zanim scena się narysuje, widać ekran wczytywania „Przygotowuję tablicę…” (tak samo u nauczyciela), a nie płaską tablicę. Płaska
  pokazuje się, gdy 3D nie działa albo nie ruszy w 15 s, i wtedy zostaje do odświeżenia strony.
  Bez animacji („✨ Animacje” wyłączone) tablica jest nieruchoma. Rysowanie tylko przy zmianie. Kod: `wwwroot/board-3d.js` (scena),
  `board-3d-models.js` (bryły i materiały), `board-3d-paint.js` (treść kartek). Układ, treść i klikanie zostają w HTML –
  scena odczytuje je ze strony, więc zmiany w `student.js` i `style.css` działają w obu wersjach.
- **Okno misji w 3D**: po kliknięciu kartka odrywa się od tablicy, odwraca w locie i staje przed uczniem jako strona z zeszytu
  (podwinięte rogi, spinacz, wystające zakładki, wciskane przyciski, żółta karteczka z komentarzem nauczyciela, cień na tablicy);
  po zamknięciu wraca pod swoją pinezkę i dopiero wtedy stempel przybija nowy status. Mysz obok kartki lekko odchyla widok,
  a przeciągnięcie tła go obraca; gdy mysz się zatrzyma albo wróci na kartkę, widok staje na wprost i tekst jest ostry.
  Treść, pole odpowiedzi i przewijanie to dalej zwykły HTML położony na papierze. Bez animacji okno otwiera się od razu,
  a w płaskiej wersji wygląda jak dawniej. Kod: `wwwroot/board-3d-window.js`, style: `#task-view.in-scene` w `style.css`.
- **Tablica lekcji nauczyciela w 3D** (`#lekcja/<kod>`): ta sama scena, a na niej przykręcona wizytówka lekcji, kartki misji z paskiem
  postępu, karteczki „Do sprawdzenia” i „Prośby o pomoc” oraz dziennik w kołonotatniku. Przy zmianie kolejności misji kartka
  odrywa się od tablicy i idzie za kursorem, a pozostałe się rozsuwają. Tabela dziennika, szukanie i listy grup to zwykły HTML
  położony na papierze, więc pisanie i przewijanie działają jak w tabeli; nad dziennikiem kamera staje na wprost, żeby tekst był ostry.
  Menu „⋯”: „Tablica w 3D” (domyślnie tam, gdzie jest karta graficzna) i „Ruch tablicy” (domyślnie włączony, niezależnie od
  ustawień Windows); oba wybory pamięta przeglądarka. Gra „Budżet” zostaje przy płaskiej tablicy.
  Kod: `wwwroot/lesson-board.js` (wczytanie i przełączniki), `board-3d-lesson.js` (spis rzeczy na tablicy).
- Zatwierdzenie zadania (samo albo przez nauczyciela) odpala animację i dymek „Brawo! Zadanie N zrobione/zatwierdzone”.
  Jest 6 animacji (fajerwerki, konfetti, balony, gwiazdy, deszcz emotek, rakieta); każde zadanie losuje
  swoją (najpierw spośród jeszcze nieużytych) i zachowuje ją do końca sesji. Zrobienie ostatniego zadania
  odpala finał. Cofnięcie nie odpala niczego; przy włączonym w systemie „ograniczeniu animacji”
  pokazywany jest tylko dymek. Kod: `wwwroot/celebrate.js`.

**Nauczyciel**
- Dla każdego zadania: procent i liczba uczniów, którzy je zrobili.
- Tabela uczeń × zadanie.
- Procent liczony od wszystkich uczniów zalogowanych w bieżącej sesji
  (uczeń dołączający w trakcie od razu wchodzi do mianownika).
- Uczniowie niepołączeni (bez otwartej przeglądarki) są oznaczeni w tabeli („Rozłączony” albo – z listy klasy – „Jeszcze nie wszedł”)
  i liczą się do procentów.
- Przycisk „Odłącz” przy uczniu – zwalnia go od komputera (np. komputer padł albo ktoś wybrał z listy nie siebie);
  postęp zostaje, a uczeń pojawia się na liście do wybrania.
- Przycisk „Usuń” przy uczniu (np. literówka w nazwisku) – uczeń wraca do ekranu logowania,
  a imię i nazwisko się zwalniają; postęp jest tracony.

**Ankieta „Co kumam” (feedback na koniec lekcji)**
- Osobna aplikacja w panelu nauczyciela (kafelek „Co kumam?”); uczniowie wchodzą na
  `http://<IP-komputera-nauczyciela>/ankieta`. Ankieta jest niezależna od sesji zadań – działa bez niej i obok niej.
- Nauczyciel tworzy ankietę: od 1 do kilku pytań (wpisuje ich treść, np. „pętla for”, „tablice”)
  i przed startem wybiera tryb **anonimowy** albo **imienny**.
- Uczeń ocenia każde pytanie w skali 1–5 i może dopisać jeden opcjonalny komentarz na końcu
  („Co jest dla Ciebie niejasne?”). W trybie imiennym wpisuje imię ręcznie (bez weryfikacji – ryzyko akceptowalne).
- Z jednej przeglądarki głosuje się raz; wysłana odpowiedź jest ostateczna.
- Opcjonalny opis ankiety (do 1000 znaków): uczeń widzi go nad pytaniami, nauczyciel nad wynikami, trafia też do CSV.
- Przed startem ankiety uczeń widzi ekran oczekiwania; strona sama się przełącza.
- Nauczyciel widzi wyniki na żywo, możliwie szczegółowo: dla każdego pytania rozkład odpowiedzi 1–5,
  średnia i liczba odpowiedzi; licznik „odpowiedzi / otwarte strony ankiety”; komentarze;
  w trybie imiennym – lista, kto jak odpowiedział.
- Nauczyciel zamyka ankietę przyciskiem. Uczeń widzi wtedy „Dziękujemy, ankieta zakończona”,
  a nauczyciel może pobrać CSV (wszystkie odpowiedzi + podsumowanie).
- Jedna ankieta naraz. Nowa ankieta zastępuje poprzednią – z ostrzeżeniem, jeśli wyników nie wyeksportowano.
- Wyniki trzymane tylko w pamięci serwera; trwałość = ręczny eksport do pliku, bez historii ankiet.

**Panel nauczyciela**
- Jedna strona (strona główna `/`, plik `teacher.html`; `/nauczyciel` też działa): wspólne logowanie hasłem, potem wybór aplikacji albo strony kafelkami
  (z `kafelki.json`). Gdy coś trwa, kafelek pokazuje na żywo stan aplikacji zamiast opisu (np. „Trwa: Sala 12 · 7b”,
  „Otwarta · odpowiedzi: 8”), bo po zalogowaniu panel jest połączony ze wszystkimi hubami naraz.
- Pasek „Teraz” nad kafelkami: czas do dzwonka (z planu dzwonków) i to, co trwa – kliknięcie prowadzi prosto tam, np. do pokoju
  z lekcją. Gdy nic nie trwa, jest tam „Zacznij lekcję”. W aplikacjach paska nie ma (Lekcja ma własny pasek pokoju).
- Wyszukiwarka (klawisz `/`) działa bez polskich znaków; Enter otwiera pierwszy wynik. Menu „⋮” kafelka: przypięcie na górze
  i adres dla uczniów. Przypięte kafelki i wybrany przedmiot pamięta przeglądarka.
- Motyw i wylogowanie są w menu w nagłówku.
- Aplikacja jest wybierana adresem (`#lekcja`, `#ankieta`, `#obwod`, `#budzet`, `#wyscig`) – działa „Wstecz” i odświeżenie strony.
  Pasek aplikacji ma powrót do kafelków i adres, który trzeba podać uczniom.
- Lekcja i ankieta działają niezależnie, mogą trwać jednocześnie.

**Liczymy z gwiazdkami (matematyka, kl. 2)**
- Aplikacja Przemysława Kuchty ([oryginał](https://github.com/przemyslawkuchta/liczymy-z-gwiazdkami)), dołączona jako submoduł
  `TeacherHelp/wwwroot/liczymy` z [forka](https://github.com/mklekowiecki/liczymy-z-gwiazdkami). Fork różni się od oryginału brakiem
  linków zewnętrznych (wpłaty, formularz zgłoszeń, profile autora). Strona dla uczniów: `/liczymy`.
- Bez sesji i bez serwera; imiona i wyniki zostają w przeglądarce na danym komputerze. Licznik odwiedzin autora działa tylko
  na jego stronie GitHub Pages, więc tutaj jest wyłączony.
- Oryginał nie ma pliku licencji – przed rozpowszechnianiem paczek z tą aplikacją trzeba mieć zgodę autora.
- Aktualizacja do nowszej wersji: w `TeacherHelp/wwwroot/liczymy` na gałęzi `main`
  `git pull https://github.com/przemyslawkuchta/liczymy-z-gwiazdkami.git main` (przy konflikcie: linki mają zostać usunięte),
  `git push`, a potem w tym repozytorium commit zmienionego wskaźnika submodułu.

**Stała Kaprekara (odejmowanie pisemne)**
- Osobna strona dla uczniów `/kaprekar` (plik `kaprekar.html`), bez sesji i bez serwera, bez statystyk dla nauczyciela.
- Uczeń wybiera liczbę czterocyfrową. Liczby z samych jednakowych cyfr (np. 3333), z zerem na początku i krótsze są
  blokowane z wyjaśnieniem dlaczego.
- W każdym kroku uczeń wpisuje w słupku największą liczbę z cyfr, najmniejszą i różnicę (liczy na kartce). Przy błędzie strona
  zaznacza na czerwono linijkę (największa, najmniejsza, różnica), ale nie cyfrę. Różnica jest oceniana względem liczb ucznia:
  gdy źle ułożył cyfry, ale dobrze odjął, zaznaczona jest tylko linijka wyżej. Strona jest kartką z zeszytu w kratkę
  (jak okno misji w Zadaniach), a każda cyfra stoi w swojej kratce, wyrównana do prawej jak w odejmowaniu pisemnym.
  Dzięki temu wynik 999 stoi pod jednościami, a w następnym kroku uczeń sam musi zauważyć zero (9990 − 0999).
- Po otrzymaniu 6174: puchar na żółtej karteczce, liczba kroków i cały łańcuch liczb.

**Symulator obwodu (dane do ćwiczeń w arkuszu kalkulacyjnym)**
- Osobna strona dla uczniów `/obwod` (plik `obwod.html`), niezależna od sesji i bez serwera (działa w całości w przeglądarce).
  Uczeń „mierzy” napięcie i natężenie, a wyniki wpisuje do zwykłego arkusza (Excel/Calc) obok.
- Bateria (1,5–12 V, suwak), wymienny element: 4 oporniki (bez podanych wartości, tylko paski
  kolorów – opór można policzyć z U/I) albo żarówka (opór rośnie z napięciem, więc wykres U(I) nie jest prostą).
- Woltomierz i amperomierz są osobnymi przyrządami z zaciskami `+` i `COM`; uczeń sam łączy zaciski przewodami
  (przeciągnięcie albo klik–klik, kliknięcie przewodu go usuwa). Zamienione przewody dają odczyt ujemny.
- Odczyty lekko „pływają” (szum ok. 0,3% i drganie ostatniej cyfry), jak w prawdziwym mierniku.
- Amperomierz wytrzymuje 1 A: wpięty równolegle (zwarcie) pali się – błysk, dym i okno z wyjaśnieniem,
  że amperomierz łączy się szeregowo; „Wymień amperomierz” daje nowy, odłączony.
- Prąd widać jako kropki płynące po przewodach (szybciej przy większym natężeniu), żarówka świeci jaśniej wraz z mocą.
- Stan (przewody, element, napięcie, spalony amperomierz) zapisuje się w `localStorage`, więc zamknięcie
  przeglądarki go nie gubi. Kod: `wwwroot/obwod.js` (analiza węzłowa obwodu), wygląd w `style.css`.

**Gra „Wyścig do 60” (powtórka na projektor)**
- Osobna strona `/wyscig` (pliki `wyscig.html`, `wyscig.js`, wygląd i animacje w `wyscig.css`, pytania w `wyscig-pytania.js`), bez sesji i bez serwera –
  cała klasa gra przy jednym komputerze, gracze lub drużyny (1–6) po kolei.
- Rzut kostką przesuwa pionek po planszy 1–60. Zwykłe pole: pytanie jednokrotnego wyboru – dobrze = punkt i zostajesz,
  źle = powrót na pole sprzed rzutu. Pola specjalne: `+2`, `−3`, `↻` (dodatkowy rzut), `⚡` wyzwanie (ryzyko:
  dobrze +3 pola, źle −3; albo zwykłe pytanie). Na mecie pytanie finałowe – dobra odpowiedź wygrywa.
- Ustawienia: gracze i nazwy, zakres (7 działów: po 16 pytań ze sprzętu, klawiatury i skrótów, programów i plików,
  internetu, bezpieczeństwa i netykiety, algorytmów i Scratcha oraz 50 pytań z podstaw arkusza LibreOffice Calc),
  limit czasu na odpowiedź i własne pytania nauczyciela.
- Format pytań (pole „Własne pytania” i pliki .txt): blok = treść, potem 2–4 odpowiedzi, poprawna z `*`; bloki oddzielone
  pustą linią. Linia `# Nazwa` zaczyna kategorię – nazwa wbudowanej (np. `# Internet`) dopisuje do niej, inna tworzy
  nową kategorię; pytania bez nagłówka trafiają do „Własne pytania”. Linia zaczynająca się od `\` jest dosłowna (np. odpowiedź `\*` to znak „*”, nie znacznik poprawnej).
- Eksport/import: „Eksportuj własne” i „Eksportuj wszystkie” (z wbudowanymi) zapisują plik .txt w tym formacie,
  „Importuj z pliku…” dopisuje pytania z pliku do własnych, pomijając powtórki – tak przenosi się pytania między komputerami.
- „💾 Zapisz do pliku” (w trakcie gry i w podsumowaniu) zapisuje stan gry do pliku .json razem z własnymi pytaniami
  z jej zakresu; „📂 Wczytaj grę z pliku…” w ustawieniach przywraca pionki, punkty, kolejkę i listę błędów
  (np. dokończenie gry na następnej lekcji albo na innym komputerze).
- Podsumowanie: ranking i lista „Do omówienia” (pytania z błędnymi odpowiedziami i poprawną odpowiedzią) do skopiowania.
- Klawisze: spacja – rzut, A–D – odpowiedź, Enter – dalej, T/N – wyzwanie. Dźwięk i pełny ekran. Gra i własne pytania zapisują się w `localStorage` („Kontynuuj zapisaną grę”).

**Gra „Bitwa na Ćwiartkach” (statki na układzie współrzędnych, matematyka kl. 7)**
- Jeden samodzielny plik `wwwroot/statki.html` (adres `/statki`), bez serwera, bibliotek i internetu – można go też otworzyć wprost z dysku w Chrome/Edge.
  Scena 1920 × 1080 skalowana do ekranu, obsługa wyłącznie dotykiem (tablica interaktywna), styl retro automatu.
- 2 drużyny; plansza to układ współrzędnych od −5 do 5 (statki w punktach kratowych, 1×4, 2×3, 3×2, 4×1, nie stykają się).
  Tura: 5 s dla całej klasy → odpowiedź wskazanego gracza (A–D) → poprawna odpowiedź z wyjaśnieniem → za dobrą odpowiedź strzał przez podanie (x, y).
  Trafienie = kolejny strzał. Wygrywa zatopienie całej floty albo więcej trafień po czasie (15/20/25 min); remis → dogrywka (3 pytania w rezerwie).
- Treści i liczby: tablice `CONTENT` i `CONFIG` na początku skryptu; walidacja treści na ekranie startowym.
  Panel nauczyciela: przytrzymaj ⚙ w lewym górnym rogu przez 2 s. Stan zapisuje się w `localStorage` („Wznów grę”). `selfTest()` w konsoli symuluje pełne gry.

**Gra „Mieszamy barwy” (barwy podstawowe i pochodne, plastyka kl. 4)**
- Jeden samodzielny plik `wwwroot/barwy.html` (adres `/barwy`), bez serwera, bibliotek i internetu. Scena 1920 × 1080 skalowana do ekranu, obsługa dotykiem.
- 2 graczy odpowiada na zmianę, 1 punkt za dobrą odpowiedź; gra trwa, aż nauczyciel naciśnie „Zakończ grę” (wynik, „dobrze X z Y”, można wrócić do gry).
- Losowo pytania „złóż” (czerwony + żółty = ? – wybór spośród 3 barw pochodnych) i „rozłóż” (? + ? = zielony – wybór 2 z 3 barw podstawowych).
  Po każdej odpowiedzi animacja mieszania pokazuje, co naprawdę powstaje z wybranych barw. Wszystkie barwy mają podpisy (także dla uczniów z zaburzeniami widzenia barw).

**Pokaz „Cztery środki trójkąta” (animacja 3D na tablicę, matematyka kl. 7–8)**
- Pliki `wwwroot/srodki.html` i `srodki.js` (adres `/srodki`), three.js z `lib/`, bez internetu i bez sesji.
- Sceny: płyta na szpilce (środek ciężkości), fale i maszt (okrąg opisany), usypany piasek (okrąg wpisany), pion z wierzchołka
  (ortocentrum), finał z prostą Eulera. Po każdym kroku pokaz czeka na dotknięcie ekranu – żółty tekst to pytanie do klasy.
- „Dalej”/spacja/→/PageDown (pilot) – następny krok albo pominięcie animacji, ←/PageUp – wstecz, 0–5 – scena, F – pełny ekran.
  Adres `/srodki#3.1` otwiera scenę 3 od kroku 1 (liczone od zera). Teksty kroków: pola `now` (w trakcie) i `end` (po zatrzymaniu).
- Podstawa programowa: rodzaje trójkątów i pole (wysokość) – kl. IV–VI; symetralna i dwusieczna – kl. VII–VIII.
  Środkowe, punkty szczególne i prosta Eulera wykraczają poza szkołę podstawową – to ciekawostka.

**Gra „Szachy 3D” (figury z modeli STL uczniów)**
- Konfigurator w panelu (kafelek „Szachy 3D”, `#szachy`): zestawy figur z dowolną nazwą. Zestaw to 6 modeli STL (pion, wieża,
  skoczek, goniec, hetman, król) – domyślnie białe i czarne różnią się tylko kolorem, szachownicę rysuje gra. Przy każdej figurze: plik
  (wgrywanie albo przeciągnięcie), autorzy i korekta skali (×10 / ÷10 – gdy model jest w innych jednostkach), do tego podgląd 3D.
- Przełącznik „Osobne figury czarnych” w edytorze zestawu daje czarnym własne 6 modeli, z autorami i korektą skali. Czarna figura
  bez własnego modelu wygląda jak biała, więc zestaw jest grywalny także w trakcie uzupełniania; wyłączenie nie kasuje modeli.
  Czarne mają własną wspólną skalę (mogą być w innych jednostkach), dopasowaną do szerokości białych. Ekran twórców pokazuje obie wersje.
- Modele bierzemy bez zmian (oś Z do góry, jak w drukarkach 3D). Wspólna skala zestawu wynika z mediany szerokości
  podstaw przed korektą (typowa figura zajmuje 2/3 pola), więc proporcje między figurami zostają takie, jak zrobili je
  uczniowie, a korekta skali zmienia tylko swoją figurę. Figura, która po korekcie wystaje poza pole, ma ostrzeżenie. Limit: 20 MB i 300 000 trójkątów na figurę
  (binarny lub tekstowy STL) – większe pliki serwer odrzuca z podpowiedzią, jak uprościć siatkę.
- Zapis na serwerze: `zapisy/szachy/<id>/zestaw.json` + `<typ>.stl` (osobne czarne: `black-<typ>.stl`). API dla gry jest bez logowania tylko do odczytu
  (`/api/chess/sets` – kompletne zestawy, modele); wgrywanie, zmiany i usuwanie – za hasłem nauczyciela.
- Gra `/szachy` (pliki `szachy.html`, `szachy.js`, `szachy.css`, wspólny `chess-models.js`) na jednym ekranie dla dwóch graczy:
  wybór zestawu → ekran „Twórcy zestawu” (figury z autorami) → partia. Dotknij figurę, potem pole (podświetlone dozwolone ruchy);
  dotknięcie figury pokazuje jej autorów. Zasady z `chess.js` (roszada, bicie w przelocie, promocja z wyborem figury, mat, pat,
  remisy), cofanie ruchu, notacja po polsku, widok od strony gracza z obrotem po ruchu (także w widoku swobodnym: przybliżenie i pochylenie zostają), z góry, swobodny albo 2D (plansza z góry, figury
  z modeli uczniów położone profilem do góry – jak na diagramie szachowym).
- Wygląd (Menu → „Wygląd planszy i figur”, okno z próbkami): sześć gotowych stylów – dąb, orzech, klon i heban, marmur zielony,
  marmur czarno-biały, granit. Wzory generowane w przeglądarce (`chess-board.js`, tablica `BOARD_STYLES` – nowy styl to nowy
  wpis) – bez plików graficznych i licencji. Rysunek materiału jest celowo delikatny (`grain`): z daleka ma być widać
  kolor pola, a nie słoje. Nauczyciel może ustawić domyślny wygląd zestawu (edytor zestawu → „Wygląd w grze”, podgląd
  pokazuje figury w wybranym materiale). Uczeń może go na swoim urządzeniu zmienić – wybór zapamiętuje przeglądarka osobno
  dla każdego zestawu – i wrócić do niego przyciskiem „Wygląd nauczyciela”. Wierzch planszy z ramą i opisem pól to jedna
  płyta z jedną teksturą 2016 px (ok. 22 MB pamięci karty graficznej), brzeg – profilowana listwa.
- Figury: domyślnie gładkie (kolor najlepiej pokazuje bryłę), „jak plansza” albo w dowolnym z gotowych stylów, niezależnie
  od planszy. STL nie ma współrzędnych tekstury, więc wzór liczy karta graficzna z położenia punktu w bryle (jak w figurze
  wytoczonej z jednego klocka) – bez szwów i smug na zaokrągleniach. Przy wczytaniu wygładzamy cieniowanie: ściany nachylone
  do siebie o mniej niż 40° wyglądają jak jedna powierzchnia (walec z Tinkercada nie jest kanciasty), krawędzie zostają ostre.
- Światło i cienie (`createView` w `chess-models.js`): lampy studyjne odbijające się w lakierze (generowane, bez plików), miękkie
  cienie, przyciemnienie pod figurami i blat stołu. Menu → „Cienie i połysk” je wyłącza (zapamiętuje przeglądarka) – tryb
  oszczędny dla słabszych tablic.
- Dźwięki (`chess-sound.js`, Web Audio – bez plików): stuknięcie, gdy figura ląduje na polu, i mocniejszy trzask przy biciu,
  także przy ruchu przeciwnika w grze przez sieć. Menu → „Dźwięk” włącza i wyłącza (zapamiętuje przeglądarka).
- Pod tablice interaktywne: rysowanie tylko przy zmianie, gęstość pikseli najwyżej 1,5 (w trybie oszczędnym 1), figury jako `InstancedMesh`;
  cała scena to ok. 16 wywołań rysowania, a mapa cieni (drugie tyle) liczy się od nowa tylko wtedy, gdy ruszają się figury.
  Stan partii na jednym ekranie zapisuje się w `localStorage` osobno dla każdego zestawu. Biblioteki (three.js, chess.js)
  są w `wwwroot/lib/`.
- Zegar szachowy (opcjonalny, wybór przy każdej nowej partii: 5 min + 3 s, 10 + 5, 15 + 10, własne tempo albo bez zegara): elektroniczny,
  na blacie obok planszy, w widoku 3D i 2D (`chess-clock-3d.js`; liczenie czasu – `chess-clock.js`). W 3D cyfry każdego gracza są
  zwrócone do niego (przeciwnik widzi je do góry nogami), w 2D oba czasy czyta się od strony patrzącego. Działa jak na turnieju:
  partię uruchamiają czarne, po ruchu trzeba dotknąć swojego przycisku (do tego momentu płynie własny czas, a przeciwnik nie
  może odpowiedzieć), dodatek za ruch dolicza się przy naciśnięciu. Mat i pat kończą partię od razu. Koniec czasu to
  przegrana, a jeśli przeciwnikowi został sam król – remis. W partii z zegarem nie ma cofania ruchów.
- Przerwa w partii z zegarem: za zgodą obu graczy, tak samo wznowienie. Na jednym ekranie zamknięcie albo odświeżenie strony
  też zatrzymuje zegar; plansza obraca się dopiero po naciśnięciu zegara, a obrót nie zabiera czasu przeciwnikowi.
- Domyślne tempo ustawia nauczyciel w panelu (`#szachy` → „Zegar szachowy”, wspólne dla wszystkich zestawów, plik
  `zapisy/szachy/zegar.json`; na początku 10 min + 5 s). „Zablokuj wybór uczniom” – wszyscy grają tak samo; w partiach przez
  sieć pilnuje tego serwer, na jednym ekranie wybór jest tylko ukryty.
- Partia przez sieć (dwa urządzenia, para uczniów; kilkanaście partii naraz): uczeń wybiera zestaw → „Zagraj przez sieć”,
  wpisuje imię i kolor (białe, czarne, losowo) i dostaje 4-znakowy kod (bez I, L, O, 0, 1). Drugi uczeń: „Dołącz do partii
  z kodem” albo adres `/szachy?partia=KOD`. Plansza stoi od strony gracza, rusza się tylko swoimi figurami; jest prośba
  o cofnięcie (przeciwnik się zgadza, tylko bez zegara), propozycja remisu i poddanie. Widz (np. tablica): `/szachy?ogladaj=KOD`.
- Serwer (`ChessGameService`, hub `/hubs/chess`) pilnuje kolejności: ruch przyjmuje tylko od gracza na ruchu i z aktualnym
  numerem półruchu. Legalność sprawdza `chess.js` w obu przeglądarkach – nielegalny ruch przeciwnika przeglądarka zgłasza,
  a partia dostaje ostrzeżenie w panelu. Mat, pat i remisy z zasad zgłaszają przeglądarki, tekst wyniku układa serwer.
- Czas w partii przez sieć liczy serwer: rozłączenie gracza nie zatrzymuje zegara (partia kończy się po czasie, nawet gdy obaj
  zamknęli stronę), a restart serwera zatrzymuje go do wznowienia. Gdy zegar chodzi, gracz może wysłać jedną prośbę (remis,
  przerwa) na każdy swój ruch – okno z prośbą zasłania przeciwnikowi planszę, więc inaczej dałoby się nią zabierać mu czas.
- Gracz jest rozpoznawany po losowym identyfikatorze przeglądarki (`localStorage`), więc po odświeżeniu albo na następnej
  lekcji wraca na swoje miejsce (na stronie gry są przyciski „Wróć do partii …”). Dwie karty jednej przeglądarki to ten sam gracz.
- Zapis: `zapisy/szachy-partie/<KOD>.json` (partie przetrwają restart serwera). Przy starcie serwer usuwa partie zakończone
  ponad 14 dni temu i nieruszane od 30 dni; limit 300 partii.
- Panel (`#szachy`, sekcja „Partie przez sieć”, na żywo przez `/hubs/chess-teacher`): gracze z oznaczeniem połączenia, stan,
  ostrzeżenia i czasy na zegarach; „Zatrzymaj zegar” w jednej partii albo „Zatrzymaj wszystkie zegary” (dzwonek, awaria sieci) – taką
  przerwę kończy tylko nauczyciel, a umówioną przez graczy tylko oni; „Pokaż na tablicy” (tryb widza), „Odłącz” (zwalnia miejsce, ruchy zostają – ktoś może dołączyć z kodem)
  i „Usuń”. Kafelek pokazuje liczbę partii w toku.

**Zamek szyfrowy (tablet przy drzwiach + pilot nauczyciela)**
- Tablet na ścianie otwiera `/zamek` (pliki `zamek.html`, `zamek.js`, `zamek.css`) – panel jak w domofonie: wyświetlacz,
  dioda, klawisze 0–9, przecinek, ⌫, ✗ i ✓. Uczeń rozwiązuje zadanie, po dobrej odpowiedzi stuka swoje imię („Imię N.”),
  panel pokazuje „Drzwi otwarte”. Zamknięte wejście albo brak połączenia z serwerem – „Zamek nieczynny”.
- Zadania losuje i sprawdza przeglądarka panelu (`zamek-zadania.js`, to zabawa, nie sprawdzian): dodawanie, odejmowanie,
  mnożenie, dzielenie, długość, masa, czas, pojemność, pieniądze, procenty (podstawowe: „50% z 100”, „5% z 20”;
  rozszerzone z ułamkiem w wyniku: „4% z 10”, „8% z 5” – w pamięci: mnożymy i skreślamy dwa zera); zakres liczb (20/100/1000/10 000), ułamki dziesiętne
  i zachowanie po błędzie (to samo zadanie albo nowe) – osobno dla każdej klasy.
- Panel przedstawia się losowym identyfikatorem z `localStorage`; nowy tablet pojawia się w panelu nauczyciela jako „Panel N”
  z kodem (4 znaki widoczne na tablecie) i stanem „aktywny / rozłączony”. Nauczyciel nadaje mu nazwę (np. „Sala 12”).
  Panel w sieci jest zawsze na liście: usunięcie połączonego tabletu tylko go resetuje (wraca jako nowy „Panel N”,
  zamknięty, bez nazwy i komunikatu), a rozłączony znika do czasu, aż tablet znów się połączy.
- Tablet jest **wspólny** dla wszystkich pokoi: pokój wynika z klasy, dla której ktoś otworzył wejście. Kafelek „Zamek szyfrowy”
  (`#zamek`, hub `/hubs/door-teacher`) pokazuje same tablety: nazwę, stan, komunikat, usuwanie i dla kogo są otwarte.
- Pilot jest w pokoju (`#lekcja/<kod>/zamek`): wybór klasy tego pokoju i „Otwórz wejście”, zielony komunikat „✓ Anna N. otworzył(a) drzwi”,
  „Weszło 18 z 20”, listy nieobecnych („Nazwisko Imię”, alfabetycznie wg nazwiska) i – zwinięta – obecnych (kliknięcie imienia poprawia obecność ręcznie), „Zamknij wejście” blokuje tylko drzwi – obecność zostaje w sesji.
  Tablet otwarty dla innego pokoju jest „Zajęty: 7b, pokój …”; można go przejąć po potwierdzeniu, a obecność zostaje w historii tamtego pokoju.
- Zadania na tablet ustawia się w Zamku pokoju, osobno dla każdej klasy, z podglądem przykładowych zadań. Nowa klasa ma dodawanie
  i odejmowanie do 100, więc wejście można otworzyć od razu.
- Komunikat na panelu (przycisk „📢 Komunikat na panelu” na karcie panelu, `PUT /api/teacher/door/panels/<id>/message`):
  tytuł, tekst i obrazek, ustawiane razem w jednym oknie z podglądem ekranu panelu. Przy zamkniętym wejściu komunikat staje się
  głównym napisem („Zamek nieczynny” maleje do małej linijki), przy otwartym jest schowany. Układ (`zamek-komunikat.js/.css`,
  wspólny dla tabletu i podglądu): tytuł na 2/3 wysokości, pod nim tekst czcionką 2,5 razy mniejszą; sam tytuł albo sam tekst –
  duży napis; obrazek po lewej obok napisu (najwyżej pół szerokości), a bez napisu – na cały ekran. Czcionki same dopasowują się
  do ekranu. Obrazek z komputera przeglądarka nauczyciela zmniejsza do 1280 px (PNG zostaje PNG, reszta – JPEG); serwer przyjmuje
  JPEG/PNG/WebP do 3 MB (rozpoznaje je po treści pliku) i zapisuje w `zamek/obrazki/<panel>-<losowe>.<rozszerzenie>`. Tablet
  pobiera obrazek bez logowania z `/api/door/images/<nazwa>`; stary plik znika przy zmianie komunikatu albo usunięciu panelu,
  a pliki bez panelu – przy starcie serwera. Wisi, dopóki nauczyciel go nie skasuje (zapis w `panele.json`; tytuł do 80 znaków
  i 3 wierszy, tekst do 200 znaków i 4 wierszy). Tablet pamięta komunikat w `localStorage` i pokazuje go też bez połączenia;
  gdy obrazek się nie wczyta, zostaje sam napis, a bez napisu – zwykłe „Zamek nieczynny”.
- Monitor nauczyciela na drugim tablecie: `/zamek-nauczyciel` (pliki `zamek-nauczyciel.*`, za hasłem nauczyciela). Domyślnie od razu
  pokazuje dużą listę osób, które jeszcze nie weszły („Nazwisko Imię”, alfabetycznie wg nazwiska; zmienia się na żywo), a nad nią pasek ostatniej próby w kolorze: czerwony
  ACCESS DENIED (z zadaniem i błędną odpowiedzią), zielony ACCESS GRANTED, WELCOME + imię. Przycisk „Pokaż statusy” przełącza
  na duży kafelek statusu z licznikami „weszło / brakuje” i listą ostatnich prób; po każdym otwarciu monitor zaczyna od listy.
  Przy liście: kopiowanie do schowka i „Zamknij wejście” – lista zostaje na ekranie do „OK”. Wejście można też otworzyć z monitora.
  Nad statusem pasek „Zadanie na drzwiach” z odpowiedzią i przyciskiem „Przelosuj” – panel losuje inne zadanie
  (`POST /api/teacher/door/panels/{id}/new-task`); gdy uczeń wybiera już imię, polecenie jest pomijane.
  Zegar (godzina i czas do końca lekcji albo przerwy): po ustawionej liczbie minut bez prób włącza się sam i chowa go dotknięcie
  albo próba przy drzwiach. Włączony przyciskiem „🕒 Zegar” zostaje na stałe – chowa go tylko „Wyłącz zegar”; próby i wejścia
  w tym czasie nadal trafiają na listy pod zegarem.
- Kara za zgadywanie (zniechęca do klikania na chybił trafił, nie karze za niewiedzę): liczą się tylko złe odpowiedzi
  szybsze niż 3 s (od pokazania zadania albo końca komunikatu o błędzie). Pierwsza – ostrzeżenie „Spokojnie – przeczytaj
  zadanie”, kolejne – blokada klawiatury 5, 10, 20, 40 s, najwyżej 60 s (bursztynowe odliczanie). Licznik jest panelu,
  zeruje się po wejściu (imię albo powrót), po 30 s bez prób (licząc od końca kary) i po zamknięciu/otwarciu wejścia.
  Nauczyciel widzi karę na pilocie i na monitorze i może ją pominąć („Pomiń karę”, `POST /api/teacher/door/panels/{id}/unlock`)
  – panel od razu wraca do zadania, licznik od zera. Liczy serwer (`DoorLockService.Attempt`, tylko w pamięci).
- Powrót (np. z toalety): po dobrej odpowiedzi uczeń, który już wszedł, stuka „↩ Wracam do klasy” – bez imienia; monitor
  pokazuje WELCOME „Powrót”, obecność się nie zmienia. Próby i powroty nie są zapisywane (tylko na żywo).
- Sesja to klasa + data + numer lekcji z Dzwonka (osobno dla każdego panelu), ustalane przy otwieraniu wejścia. Przerwa i czas
  przed pierwszą lekcją liczą się do następnej lekcji; w weekend i po ostatniej lekcji jest jedna sesja „poza lekcjami” na klasę
  i dzień. Ponowne otwarcie tej samej klasy na tej samej lekcji przywraca listę, także gdy w międzyczasie otwarta była inna
  klasa. Dopóki wejście jest otwarte, sesja trwa mimo dzwonka; zmiana daty kończy ją i zamyka wejście. Datę i godzinę podaje
  zegar serwera, więc musi mieć ustawioną polską strefę czasową.
- Historia (`#lekcja/<kod>/zamek/historia`, tylko panel nauczyciela): sesje klas tego pokoju od najnowszej, w każdej nieobecni i obecni („Nazwisko Imię”,
  alfabetycznie wg nazwiska), kopiowanie nieobecnych do dziennika, ręczna zmiana obecności i usuwanie sesji. Bez godzin wejścia
  i prób. Sesja pamięta skład klasy z dnia lekcji. Sesje, w których nikt nie wszedł, nie są pokazywane (znikają następnego dnia),
  a historia roku szkolnego kasuje się 31 sierpnia. Sesje są w `zapisy/zamek/sesje/<id>.json` (`Session/DoorSessions.cs`).
- Zapis: `zapisy/zamek/panele.json` i `zapisy/zamek/zadania.json` (`Session/DoorLockService.cs`) – panele, zadania klas i obecność
  przetrwają restart serwera. Listy uczniów są w pokojach. Panel dostaje tylko skrócone imiona („Anna N.”, przy powtórkach „Anna Ko.”).

**Samoocena (powiązana z Zamkiem)**
- Uczniowie na własnych urządzeniach otwierają `/samoocena` (pliki `samoocena.html`, `samoocena.js`): wybierają siebie z listy
  obecnych w sesji Zamka („Anna N.”), ocenę 1–6 z opisem i piszą uzasadnienie (obowiązkowe, do 1000 znaków).
- Raz na sesję: wysłany uczeń znika z listy, a jego przeglądarka (identyfikator w `localStorage`) nic więcej nie wyśle.
  Nauczyciel może cofnąć wpis – imię i przeglądarka znów są wolne.
- Panel (`#samoocena`, `teacher-self.js`): „Rozpocznij samoocenę” / „Zakończ” przy dzisiejszych sesjach, także po zamknięciu drzwi
  i po dzwonku. Naraz trwa jedna; zakończoną można wznowić tego samego dnia, a zmiana daty kończy ją sama.
- Wyniki są domyślnie ukryte (panel bywa na rzutniku) – widać tylko licznik, reszta po „Pokaż wyniki”. Przy sesji jest nazwa pokoju. Poprzednie dni: historia Zamka w pokoju klasy.
- Opisy ocen są jedne dla wszystkich klas, edytowane w panelu (domyślnie nazwy ocen szkolnych).
- Strona ucznia działa bez hasła: skrócone imiona obecnych widzi każdy, kto zna adres, ale tylko gdy samoocena trwa.
- Zapis: wpisy w pliku sesji `zapisy/zamek/sesje/<id>.json` (znikają razem z sesją, historia kasuje się 31 sierpnia), opisy
  i trwająca samoocena w `zapisy/zamek/samoocena.json`. Kod: `Session/DoorSelfAssessment.cs`, `Hubs/SelfAssessmentHubs.cs`,
  `Endpoints/SelfAssessmentEndpoints.cs` (`/api/teacher/self-assessment/*`).

**Gra „Budżet domowy” (scenariusz 6 harcerskiego tutoringu)**
- Osobna aplikacja w panelu (kafelek „Budżet domowy”); uczniowie wchodzą na `/budzet` (plik `budzet.html`).
  Aplikacja tylko losuje i pokazuje – wpływy, stałe wydatki i saldo uczeń liczy sam w arkuszu kalkulacyjnym.
- Nauczyciel rozpoczyna grę; uczeń wpisuje imię i losuje sytuację: dochód (2500/2800/3000/3400/3800 zł), rodzinę
  (1+1, 1+2, 2+1, 2+2, 2+3 – dorośli + dzieci) i majątek (dom na wsi i 2 samochody, mieszkanie w bloku i samochód,
  mieszkanie w bloku, dom pod miastem, dom pod miastem i samochód). Każda z trzech cech jest losowana jak z kartek:
  pierwszych pięciu graczy dostaje różne wartości, powtórki zaczynają się od szóstego.
- Stałe wydatki co miesiąc: rachunki 150 zł i jedzenie 200 zł na osobę, paliwo 200 zł na samochód.
- Nauczyciel odsłania kolejne miesiące 1–3 (wrzesień–listopad) każdemu graczowi osobno (przycisk w wierszu gracza),
  gdy ten skończy poprzedni – szybsi nie czekają na resztę klasy. Tabela pokazuje, który miesiąc ma każdy gracz. Wydarzenia są losowane osobno
  dla każdego gracza przy dołączeniu (`Session/BudgetService.cs`, tablica `Events`): część zawsze, gdy pasują
  (wyprawka, ubezpieczenie samochodów), reszta losowo spośród pasujących do rodziny i majątku (np. malowanie klatki
  tylko w bloku, dąb tylko na wsi, komoda tylko przy dwojgu dorosłych); ciągi dalsze pojawiają się zawsze po swoim
  wydarzeniu (ząb → darmowy dentysta, kurtki → zima).
- Panel nauczyciela pokazuje klucz do sprawdzania: stałe wydatki, ile zostaje miesięcznie, zakres wyniku po 3 miesiącach
  (najdroższe … najtańsze decyzje) i wylosowane wydarzenia gracza z kosztem – także w miesiącach jeszcze ukrytych.
- Wygląd jak w lekcji: miesiące to kartki na korkowej tablicy (wspólny `board.js` rysuje nitkę), a miesiąc otwiera się
  w oknie-kartce z zeszytu – świeżo odsłonięty sam. Panel nauczyciela też jest tablicą: kartki miesięcy i dziennik graczy.
- „Zakończ grę” odsłania wszystkim pozostałe miesiące i pytanie podsumowujące. Gracza można usunąć (losuje wtedy od nowa).
- Stan tylko w pamięci serwera; uczeń jest rozpoznawany po identyfikatorze w `localStorage`, więc F5 nie zmienia losowania.
- **Zapis i wznowienie gry** (jak przy lekcji): „Eksport CSV” zapisuje graczy – imię, odsłonięty miesiąc, dochód, rodzinę,
  majątek i identyfikatory wylosowanych wydarzeń każdego miesiąca (plus stałe wydatki i zakres wyniku do wglądu).
  „Wznów grę z pliku” (na ekranie nowej gry albo „Wznów z pliku…” po zakończeniu) odtwarza ich dokładnie.
  Gracze są wtedy bez przeglądarki: uczeń na ekranie dołączania widzi „Wracasz do gry? Wybierz siebie” i klika swoje imię
  (z potwierdzeniem). Na tej liście jest każdy gracz bez otwartej strony; „Odłącz” w panelu zwalnia gracza od komputera.

**Świadome uproszczenia (POC)**
- Brak powiązania z Veyonem – tożsamością ucznia jest imię i nazwisko, komputer jest nieistotny.
- Wybór siebie z listy niepołączonych nie jest niczym zabezpieczony – uczeń może kliknąć cudze nazwisko
  (nauczyciel widzi to w tabeli i może użyć „Odłącz”).
- HTTP bez TLS: hasło nauczyciela idzie po sieci lokalnej otwartym tekstem (HTTPS tylko przy instalacji
  na Linuksie z `--domain`).
- Pobieranie plików wymaga tokenu ucznia z tej sesji (link zawiera token, więc działa, dopóki uczeń jest połączony
  albo ktoś nie wybierze go z listy); plik grupy A/B/C pobierze tylko uczeń tej grupy.
- Ankieta: „jedna odpowiedź na przeglądarkę” opiera się na identyfikatorze w `localStorage` – wyczyszczenie danych
  przeglądarki albo okno prywatne pozwala odpowiedzieć ponownie. Imię w ankiecie imiennej nie jest weryfikowane.

## Architektura

- ASP.NET Core (minimal API) + SignalR, jedna aplikacja serwuje też strony statyczne z `wwwroot/`.
- `Session/SessionService.cs` – cała logika sesji (thread-safe, bez zależności od ASP.NET, pokryta testami).
- `Session/LessonState.cs` (opis lekcji i format `lekcja.json`), `Session/LessonStore.cs` (katalogi zapisów),
  `Session/LessonAutoSaver.cs` (autozapis po zmianach i przy zakończeniu lekcji).
- `Session/FileStorage.cs` – zawartość udostępnionych plików na dysku (metadane trzyma `SessionService`).
- `Session/RoomRegistry.cs` – pokoje lekcji (`pokoje.json`); każdy `Room` ma własne `SessionService`, `LessonStore`,
  `FileStorage`, `LessonAutoSaver`, `RoomClasses` (klasy pokoju), `ClassGroups` (grupy zapamiętane dla klas) i `ClassAwards`.
  Zmiana klasy trafia przez rejestr do trwającej lekcji. Zamek i mBot2 są wspólne dla serwera, więc pytają rejestr o klasę po id
  (`Session/ClassDirectory.cs`). `Session/UnassignedClasses.cs` przenosi klasy ze starszej wersji do pokoi. `Session/RoomRouteConstraint.cs` – trasa `{room:room}` pasuje tylko do istniejącego pokoju.
- `Hubs/StudentHub.cs` – uczeń: `GetRooms` (pokoje z lekcją), `GetView(pokój, token)`, `Join(pokój, imię, nazwisko)`,
  `Claim(pokój, id)` (powrót do sesji), `Submit(pokój, …)`, `Withdraw(pokój, …)`.
- `Hubs/TeacherHub.cs` – nauczyciel (wymaga logowania): `GetRooms`, `GetDashboard(pokój)` (połączenie obserwuje jeden pokój),
  `GetSaveStatus(pokój)`; zmiany idą przez `/api/teacher/*`.
- `Hubs/SessionNotifier.cs` – po każdej zmianie w pokoju wysyła nauczycielom tego pokoju pełny dashboard,
  a jego uczniom sygnał `changed`, po którym pobierają swój widok; zmiana listy pokoi (także start i koniec lekcji) – `rooms` do wszystkich.
- Ankieta „Co kumam”: `Session/SurveyService.cs` (logika, pokryta testami) i `Hubs/SurveyHubs.cs` –
  `SurveyStudentHub` (`/hubs/survey`: `GetView(browserId)`, `Submit`), `SurveyTeacherHub` (`/hubs/survey-teacher`)
  i `SurveyNotifier` (otwarcie/zamknięcie strony ucznia odświeża tylko widok nauczyciela).
  Strona ucznia: `wwwroot/survey.html`.
- Gra „Budżet domowy”: `Session/BudgetService.cs` (losowanie i wydarzenia, pokryta testami) i `Hubs/BudgetHubs.cs`
  (`/hubs/budget`: `GetView(browserId)`, `Join`, `Claim` (powrót do gry); `/hubs/budget-teacher`). Strony: `budzet.html`, `teacher-budget.js`.
- Jeden port; `/` (panel nauczyciela) i krótkie adresy `/lekcja`, `/ankieta`, `/obwod`, `/budzet`, `/wyscig`, `/nauczyciel` są przepisywane na pliki z `wwwroot` (`Program.cs`),
  a `/ankieta/` przekierowuje na `/ankieta` (strony używają ścieżek względnych).
- Panel nauczyciela: `wwwroot/teacher.html` + moduły ES: `teacher.js` (logowanie, przełączanie), `teacher-tiles.js` (kafelki),
  `teacher-now.js` (pasek „Teraz”), style ekranu wyboru w `teacher-home.css`,
  `teacher-lesson.js`, `teacher-survey.js` (po jednym na aplikację), `teacher-common.js` (API, huby, status połączenia),
  `teacher-editor.js` (edytor treści zadania). `rich-text.js` (zwykły skrypt, `window.RichText`) oczyszcza treść zadań
  w panelu i na stronie ucznia.
  `GET /api/teacher/addresses` podaje adresy komputera w sieci, które panel pokazuje jako adres dla uczniów.
- Frontend: czysty HTML/JS bez frameworka; klient SignalR jest dołączony lokalnie
  (`wwwroot/lib/signalr.min.js`), więc aplikacja działa w sieci szkolnej bez dostępu do internetu.

### API nauczyciela (cookie po zalogowaniu)

| Metoda | Ścieżka | Opis |
|--------|---------|------|
| POST   | `/api/teacher/login` `{password}` | logowanie |
| POST   | `/api/teacher/logout` | wylogowanie |
| GET    | `/api/teacher/rooms` | lista pokoi |
| POST   | `/api/teacher/rooms` `{name}` | nowy pokój (serwer losuje kod) |
| PUT    | `/api/teacher/rooms/{kod}` `{name}` | zmiana nazwy pokoju |
| DELETE | `/api/teacher/rooms/{kod}` | usunięcie pokoju (status w `pokoje.json`; 409, gdy trwa lekcja) |
| GET / POST | `/api/teacher/rooms/{kod}/classes` `{name, students}` | klasy pokoju / nowa klasa |
| GET / PUT / DELETE | `/api/teacher/rooms/{kod}/classes/{id}` | klasa pokoju |
| GET    | `/api/teacher/rooms/{kod}/classes/{id}/points?from=&to=` | punkty uczniów klasy z lekcji w okresie (dni `RRRR-MM-DD` włącznie, każdy można pominąć) |
| PUT    | `/api/teacher/rooms/{kod}/door/classes/{id}/settings` | zadania na tablet dla klasy |
| GET    | `/api/teacher/rooms/{kod}/door/sessions[/{id}]` | historia obecności pokoju |
| GET    | `/api/teacher/classes` | klasy wszystkich pokoi, podzielone na pokoje |
| GET    | `/api/teacher/classes/unassigned` | klasy ze starszej wersji, które czekają na pokój |
| POST   | `/api/teacher/classes/unassigned/{id}` `{room}` | wskazanie pokoju dla takiej klasy |
| POST   | `/api/teacher/door/panels/{id}/open` `{classId, takeOver}` | otwarcie wejścia (409, gdy tablet zajmuje inny pokój, a nie ma `takeOver`) |
| POST   | `/api/teacher/rooms/{kod}/session/start` `{taskCount, className, classId, topic, overwrite}` | nowa lekcja; `classId` – klasa tego pokoju zamiast `className` (409 `{exists}`, gdy zapis już jest) |
| POST   | `/api/teacher/rooms/{kod}/session/import` (multipart: `file`, `className`, `topic`, `overwrite`) | wznowienie lekcji z CSV |
| POST   | `/api/teacher/rooms/{kod}/session/end` | koniec lekcji (po końcowym zapisie) |
| GET    | `/api/teacher/rooms/{kod}/saves` | zapisane lekcje `{path, saves}` |
| POST   | `/api/teacher/rooms/{kod}/saves/{nazwa}/load` | wczytanie zapisu |
| POST   | `/api/teacher/rooms/{kod}/saves/{nazwa}/template` `{className, classId, topic, overwrite}` | nowa lekcja z zadań zapisu |
| DELETE | `/api/teacher/rooms/{kod}/saves/{nazwa}` | usunięcie zapisu |
| GET    | `/api/teacher/rooms/{kod}/saves/{nazwa}/zip` | zapis jako ZIP (trwająca lekcja – po zapisaniu) |
| POST   | `/api/teacher/rooms/{kod}/saves/import?overwrite=` (treść: plik ZIP) | wczytanie lekcji z ZIP-a (409 `{exists}`) |
| POST   | `/api/teacher/rooms/{kod}/tasks` `{title?}` | dodaj zadanie |
| PUT    | `/api/teacher/rooms/{kod}/class-task` `{number}` | „Klasa idzie razem”: numer zadania klasy (null wyłącza) |
| PUT    | `/api/teacher/rooms/{kod}/tasks/{n}` `{title?, description?, groupDescriptions?: {A?, B?, C?}, requiresApproval?}` | tytuł, treść wspólna, warianty dla grup (HTML), zatwierdzanie |
| POST   | `/api/teacher/rooms/{kod}/students/{id}/tasks/{n}/approve` | zatwierdź zadanie (także bez zgłoszenia) |
| POST   | `/api/teacher/rooms/{kod}/students/{id}/tasks/{n}/reject` `{comment}` | do poprawy z komentarzem |
| POST   | `/api/teacher/rooms/{kod}/students/{id}/tasks/{n}/unlock` | odsłoń uczniowi zablokowane zadanie |
| POST   | `/api/teacher/rooms/{kod}/images` (treść: obrazek, `Content-Type` image/png…) | obrazek do treści → `{id, url}` |
| POST   | `/api/teacher/rooms/{kod}/students/{id}/disconnect` | odłącz ucznia (postęp zostaje) |
| DELETE | `/api/teacher/rooms/{kod}/students/{id}` | usuń ucznia |
| PUT    | `/api/teacher/rooms/{kod}/students/{id}/category` `{category}` | grupa ucznia (A/B/C, `null` = bez grupy) |
| POST   | `/api/teacher/rooms/{kod}/roster` (multipart: `file`) | lista klasy z grupami (CSV `Dane ucznia;Kategoria`) |
| GET    | `/api/teacher/tiles` | kafelki ekranu wyboru `{list, error}` |
| GET    | `/api/teacher/addresses` | adresy tego komputera w sieci (dla uczniów); `TeacherHelp:PublicUrl`, jeśli ustawiony |
| POST   | `/api/teacher/rooms/{kod}/files` (multipart: `files`, `task?`, `categories*`) | udostępnij pliki (bez `task` = materiały ogólne, bez `categories` = wszyscy) |
| DELETE | `/api/teacher/rooms/{kod}/files/{id}` | usuń plik |
| POST   | `/api/teacher/survey/start` `{questions[], named, description?}` | nowa ankieta (zastępuje poprzednią) |
| POST   | `/api/teacher/survey/close` | zamknij ankietę |
| GET    | `/api/teacher/survey/export.csv` | eksport ankiety |
| POST   | `/api/teacher/budget/start` | nowa gra „Budżet domowy” (zastępuje poprzednią) |
| POST   | `/api/teacher/budget/finish` | zakończ grę |
| POST   | `/api/teacher/budget/players/{id}/next` | odsłoń graczowi kolejny miesiąc |
| POST   | `/api/teacher/budget/players/{id}/disconnect` | odłącz gracza od przeglądarki (wraca na listę do wybrania) |
| GET    | `/api/teacher/budget/export.csv` | zapis gry |
| POST   | `/api/teacher/budget/import` (multipart: `file`) | wznowienie gry z CSV |
| DELETE | `/api/teacher/budget/players/{id}` | usuń gracza |

Endpointy lekcji są pod `/api/teacher/rooms/{kod}/…` (nieznany albo usunięty pokój – 404).
Uczeń zgłasza zadanie przez hub (`Submit(pokój, token, n, text, imageIds)`, `Withdraw(pokój, token, n)`); obrazki do odpowiedzi
wysyła wcześniej `POST /api/student/result-images?token=…` (treść: obrazek, do 5 MB) i ogląda przez
`GET /api/result-images/{id}?token=…` (tylko własne; nauczyciel – każde, bez tokenu).
Uczniowie pobierają pliki przez `GET /api/files/{id}?token=…` (tylko w trakcie sesji, tylko pliki swojej grupy i odblokowanych zadań);
zalogowany nauczyciel pobiera każdy plik bez tokenu. Obrazki z treści zadań: `GET /api/images/{id}` (w trakcie lekcji,
dla każdego, kto zna losowy adres; z `X-Content-Type-Options: nosniff`). Pliki statyczne mają `Cache-Control: no-cache`,
więc po aktualizacji serwera przeglądarki od razu biorą nowe strony.
Adresy plików i obrazków są bez pokoju (Id jest losowe, więc obrazki w treści zadań z zapisów działają w każdym pokoju) –
serwer szuka Id we wszystkich pokojach; token ucznia działa tylko w jego pokoju.

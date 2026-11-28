# Lekcja – statusy zadań, rezultaty i zatwierdzanie

Specyfikacja spisana z dyskusji (2026-11-25). Zastępuje dzisiejszą flagę „zrobione” (`Student.Done`).

## 1. Statusy (per uczeń × zadanie)

| Status | Kto ustawia | Znaczenie |
|---|---|---|
| **Nowe** | stan początkowy | uczeń pracuje nad zadaniem |
| **Zakończone** | uczeń | zgłoszenie czeka na nauczyciela (tylko gdy zadanie wymaga zatwierdzenia) |
| **Do poprawy** | nauczyciel, z komentarzem | uczeń pracuje ponownie |
| **Zatwierdzone** | nauczyciel – albo automatycznie przy zakończeniu, gdy zadanie nie wymaga zatwierdzenia | zadanie zamknięte |

Przejścia:

- Nowe / Do poprawy → **Zakończone** (uczeń zgłasza; rezultat opcjonalny).
  Gdy zadanie *nie* wymaga zatwierdzenia → od razu **Zatwierdzone**.
- Zakończone → poprzedni stan (Nowe / Do poprawy): **uczeń cofa zgłoszenie**, dopóki nauczyciel go nie rozpatrzył.
- Zakończone → **Zatwierdzone** (nauczyciel).
- Zakończone → **Do poprawy** (nauczyciel, komentarz wymagany).
- Dowolny → **Zatwierdzone** (nauczyciel, „zatwierdź bez zgłoszenia”).

## 2. Ustawienie przy zadaniu

- `RequiresApproval` (bool) w edytorze zadania: „Wymaga zatwierdzenia nauczyciela”.
- Domyślnie: **wyłączone** (zachowanie najbliższe dzisiejszemu).

## 3. Odsłanianie kolejnych zadań

- Zadanie N+1 jest widoczne, gdy zadanie N jest **Zatwierdzone** albo nauczyciel **odsłonił** je danemu uczniowi.
- Zadanie 1 widoczne zawsze.
- „Odsłoń następne” (nauczyciel, per uczeń): nie zmienia statusu bieżącego zadania – uczeń może do niego wrócić.
- Zablokowane zadanie: uczeń widzi numer i tytuł z kłódką, **bez treści, wariantu grupy i plików**.
  Treść nie jest wysyłana z serwera (ukrycie w przeglądarce nie wystarczy).

## 4. Rezultat zgłoszenia

- Tekst i/lub obrazki – nic nie jest obowiązkowe.
- Obrazki: Ctrl+V (zrzut ekranu) oraz wybór pliku. Limit liczby i rozmiaru – do ustalenia (propozycja: 3 obrazki × 5 MB, png/jpeg/webp/gif).
- Przechowywane jest **tylko ostatnie zgłoszenie**.
- Po „Do poprawy” pole rezultatu jest **puste**, a **komentarz nauczyciela zostaje widoczny** – także przy nowym zgłoszeniu (do zatwierdzenia lub kolejnego komentarza).
- Obrazki rezultatu widzi wyłącznie nauczyciel i ten uczeń.

## 5. Widok nauczyciela

- **Kolejka „Czeka na zatwierdzenie”**: zgłoszenia w kolejności czasu (najstarsze na górze); uczeń, zadanie, tekst, miniatury.
  Akcje: Zatwierdź / Do poprawy (+ komentarz).
- W tabeli postępu komórka ucznia × zadanie pokazuje status (ikona/kolor); z niej: podgląd ostatniego zgłoszenia, „zatwierdź bez zgłoszenia”, „odsłoń następne”.
- Karta statystyk zadania: liczba zatwierdzonych (i oczekujących).

## 6. Zapis lekcji i ZIP

- `lekcja.json`: przy uczniu lista statusów zadań z rezultatem (tekst, id obrazków, komentarz, czas zgłoszenia) i odsłonięciami.
- Obrazki rezultatów w katalogu zapisu (np. `rezultaty/{Id}`), dołączane do ZIP i przywracane przy imporcie.
- Szablon („ta sama lekcja dla innej klasy”) – uczniowie i rezultaty znikają, `RequiresApproval` zostaje.
- **Zgodność wstecz**: stare zapisy z listą `Done` → te zadania jako **Zatwierdzone**.
- Eksport CSV wyników (jeśli nadal używany do importu) – zatwierdzone = „x”.

## 7. Decyzje przy wdrożeniu

- Limity: 3 obrazki na zgłoszenie, do 5 MB każdy (przeglądarka zmniejsza do 1600 px), tekst do 5000 znaków,
  komentarz do 1000; uczeń może wysłać w lekcji najwyżej 50 obrazków.
- Tytuł zablokowanego zadania jest widoczny (z kłódką).
- Zadanie zatwierdzone przez nauczyciela nigdy nie jest zablokowane (nawet gdy poprzednie nie jest zatwierdzone).
- Cofnięcie zgłoszenia przywraca poprzednią odpowiedź do edycji; po „do poprawy” pole jest puste.
- Powiadomienie o nowym zgłoszeniu: kolejka z licznikiem i dźwięk (opis w README, „Dźwięk powiadomień”).

## 8. Plan wdrożenia (zrobione)

1. **Model** – `TaskStatus` + `StudentTaskProgress` w `SessionService` (zamiast `SortedSet<int> Done`); `RequiresApproval` w zadaniu; `LessonState` z migracją `Done` → Zatwierdzone (`Format` 2).
2. **Logika** – przejścia statusów (zgłoś, cofnij, zatwierdź, do poprawy, zatwierdź bez zgłoszenia, odsłoń), wyliczanie widoczności; `GetStudentView` nie wysyła treści zablokowanych zadań.
3. **Upload obrazków ucznia** – endpoint z tokenem ucznia, limity, serwowanie tylko nauczycielowi i właścicielowi.
4. **Hub / API** – `StudentHub`: `Submit`, `Withdraw` (zamiast `Toggle`); API nauczyciela: approve / reject / force-approve / unlock.
5. **UI ucznia** (`student.js`) – kłódki, pole rezultatu z wklejaniem, status i komentarz.
6. **UI nauczyciela** (`teacher-lesson.js`) – przełącznik w edytorze, kolejka, statusy w tabeli, menu komórki.
7. **Zapis / ZIP / import** – rezultaty i obrazki w `LessonStore` i `LessonAutoSaver`.
8. **Testy** – przejścia statusów, widoczność, migracja starych zapisów, round-trip ZIP z rezultatami.

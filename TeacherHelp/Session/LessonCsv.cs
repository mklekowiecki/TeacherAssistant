using System.Text;
using System.Text.RegularExpressions;
using static TeacherHelp.Session.LessonInput;

namespace TeacherHelp.Session;

/// <summary>Uczniowie i zadania z pliku CSV – na potrzeby <see cref="LessonCsv.Parse"/> (bez połączeń i tokenów).</summary>
/// Scoring: punktacja z nagłówków kolumn punktów (null = plik bez punktów, np. starszy eksport).
internal sealed record ImportedLesson(List<TaskItem> Tasks, List<LessonStudent> Students, bool RosterOnly, Scoring? Scoring = null);

/// <summary>
/// Wyniki lekcji jako CSV dla polskiego Excela (separator „;”, UTF-8 z BOM dodawanym przy zapisie) i wznowienie lekcji
/// z takiego pliku. Ten sam plik jest w zapisie lekcji jako <c>wyniki.csv</c>.
/// </summary>
internal static partial class LessonCsv
{
    // Kolumny punktów po kolumnach zadań. Punktacja siedzi w nagłówkach („(×2)”), żeby wróciła przy wznowieniu z CSV.
    private const string HelpHeader = "Pomoc";
    private const string TotalHeader = "Punkty razem";
    private static string TaskPointsHeader(int perTask) => $"Punkty za zadania (×{perTask})";
    private static string HelpPointsHeader(int perHelp) => $"Punkty za pomoc (×{perHelp})";
    private const int PointColumns = 4;

    public static string Export(Dashboard dashboard)
    {
        // Kolumna „Kategoria” tylko przy podziale na grupy – stare eksporty i lekcje bez grup wyglądają jak dawniej.
        var withCategory = dashboard.RosterOnly || dashboard.Students.Any(s => s.Category is not null);
        var sb = new StringBuilder();
        sb.Append("Imię;Nazwisko");
        if (withCategory) sb.Append(";Kategoria");
        foreach (var t in dashboard.Tasks)
            sb.Append(';').Append(CsvCodec.Field(t.Title is null ? $"Zadanie {t.Number}" : $"{t.Number}. {t.Title}"));
        var scoring = dashboard.Scoring ?? Scoring.Default;
        sb.Append(';').Append(HelpHeader).Append(';').Append(TaskPointsHeader(scoring.PerTask))
            .Append(';').Append(HelpPointsHeader(scoring.PerHelp)).Append(';').Append(TotalHeader);
        sb.AppendLine();

        foreach (var s in dashboard.Students)
        {
            sb.Append(CsvCodec.Field(s.FirstName)).Append(';').Append(CsvCodec.Field(s.LastName));
            if (withCategory) sb.Append(';').Append(s.Category);
            foreach (var t in dashboard.Tasks) sb.Append(';').Append(s.Done.Contains(t.Number) ? "x" : "");
            var points = s.Points ?? Points.Of(s.Done.Count, 0, scoring);
            sb.Append(';').Append(points.HelpCount).Append(';').Append(points.TaskPoints)
                .Append(';').Append(points.HelpPoints).Append(';').Append(points.Total);
            sb.AppendLine();
        }

        sb.Append("Procent;");
        if (withCategory) sb.Append(';');
        foreach (var st in dashboard.Stats) sb.Append(';').Append(st.Percent).Append('%');
        sb.AppendLine();
        return sb.ToString();
    }

    /// <summary>
    /// Zadania z tytułami i uczniowie z zatwierdzonymi zadaniami z pliku z <see cref="Export"/> (także starszych eksportów
    /// z jedną kolumną „Uczeń”). <see cref="FormatException"/> z opisem dla nauczyciela, gdy plik jest błędny.
    /// </summary>
    public static ImportedLesson Parse(string csv)
    {
        csv = csv.TrimStart('﻿');
        // Polski Excel zapisuje „;”, ale po zapisaniu w innych ustawieniach regionalnych może być „,” lub tabulator.
        var separator = new[] { ';', ',', '\t' }.FirstOrDefault(c => csv.StartsWith("Imię" + c) || csv.StartsWith("Uczeń" + c));
        if (separator == default)
            throw new FormatException("To nie jest plik wyeksportowany z Pomocnika nauczyciela (pierwsza kolumna powinna nazywać się „Imię”).");

        var records = CsvCodec.Parse(csv, separator).Where(r => r.Any(f => f.Trim().Length > 0)).ToList();
        var header = records[0];
        while (header.Count > 0 && header[^1].Trim().Length == 0) header.RemoveAt(header.Count - 1); // Excel dopisuje puste kolumny
        // Starsze eksporty miały jedną kolumnę „Uczeń” zamiast „Imię” i „Nazwisko”.
        var nameColumns = header[0] == "Imię" && header.ElementAtOrDefault(1) == "Nazwisko" ? 2 : header[0] == "Uczeń" ? 1 : 0;
        if (nameColumns == 0)
            throw new FormatException("Brak kolumn „Imię” i „Nazwisko” w pierwszym wierszu.");

        // Eksport lekcji z podziałem na grupy ma po nazwisku kolumnę „Kategoria” – wtedy wraca też tryb listy klasy.
        var withCategory = header.ElementAtOrDefault(nameColumns)?.Trim() == "Kategoria";
        var firstTask = nameColumns + (withCategory ? 1 : 0);
        var scoring = ParseScoring(header, firstTask);
        var taskCount = header.Count - firstTask - (scoring is null ? 0 : PointColumns);
        if (taskCount < 1) throw new FormatException("W pliku nie ma żadnych zadań.");
        if (taskCount > SessionService.MaxTasks) throw new FormatException($"Za dużo zadań (maksymalnie {SessionService.MaxTasks}).");
        var tasks = header.Skip(firstTask).Take(taskCount).Select((h, i) => new TaskItem(i + 1, ParseTaskTitle(h, i + 1))).ToList();

        var students = new List<LessonStudent>();
        foreach (var record in records.Skip(1))
        {
            string? first, last;
            if (nameColumns == 2) (first, last) = (record[0].Trim(), record.ElementAtOrDefault(1)?.Trim() ?? "");
            else
            {
                var full = record[0].Trim();
                var space = full.LastIndexOf(' ');
                (first, last) = space < 0 ? (full, "") : (full[..space].Trim(), full[(space + 1)..]);
            }
            if (first == "Procent" && last.Length == 0) continue; // wiersz podsumowania
            first = NormalizeName(CsvCodec.Unescape(first), DoorLockService.MaxNameLength); // z listy klasy: całe imię i nazwisko
            last = NormalizeName(CsvCodec.Unescape(last)) ?? "";
            if (first is null)
                throw new FormatException($"Wiersz bez imienia lub z za długim imieniem (maksymalnie {DoorLockService.MaxNameLength} znaków).");

            var student = new LessonStudent(FileId.New(), null, first, last) { Joined = true }; // plik nie mówi, kto był
            if (students.Any(s => string.Equals(s.Name, student.Name, StringComparison.OrdinalIgnoreCase)))
                throw new FormatException($"Uczeń „{student.Name}” występuje w pliku więcej niż raz.");
            if (withCategory)
            {
                var rawCategory = record.ElementAtOrDefault(nameColumns)?.Trim() ?? "";
                student.Category = NormalizeCategory(rawCategory);
                if (student.Category is null && rawCategory.Length > 0)
                    throw new FormatException(
                        $"„{student.Name}”: nieznana kategoria „{rawCategory}” (dozwolone: {string.Join(", ", SessionService.Categories)}).");
            }
            for (var i = 0; i < taskCount; i++)
                if (record.ElementAtOrDefault(firstTask + i)?.Trim() is { Length: > 0 })
                    student.Get(i + 1).Status = WorkStatus.Approved;
            // Punkty i tak przeliczą się z zadań – z pliku bierzemy tylko liczbę pomocy.
            if (scoring is not null && int.TryParse(record.ElementAtOrDefault(firstTask + taskCount)?.Trim(), out var helps))
                student.HelpCount = Math.Clamp(helps, 0, SessionService.MaxHelpCount);
            students.Add(student);
        }
        return new ImportedLesson(tasks, students, withCategory, scoring);
    }

    /// <summary>Punktacja z czterech ostatnich kolumn nagłówka; null, gdy plik ich nie ma (starszy eksport).</summary>
    private static Scoring? ParseScoring(List<string> header, int firstTask)
    {
        if (header.Count - firstTask < PointColumns) return null;
        var tail = header.Skip(header.Count - PointColumns).Select(h => CsvCodec.Unescape(h.Trim())).ToList();
        if (tail[0] != HelpHeader || tail[3] != TotalHeader) return null;
        var perTask = PointsIn(tail[1], "Punkty za zadania");
        var perHelp = PointsIn(tail[2], "Punkty za pomoc");
        if (perTask is null || perHelp is null)
            throw new FormatException($"Nieczytelna punktacja w nagłówku – oczekiwano np. „{TaskPointsHeader(1)}” i „{HelpPointsHeader(1)}”.");
        return new Scoring(perTask.Value, perHelp.Value);
    }

    private static int? PointsIn(string header, string prefix) =>
        PointsHeader().Match(header) is { Success: true } m && header.StartsWith(prefix)
        && int.TryParse(m.Groups[1].Value, out var p) && Scoring.IsValid(p) ? p : null;

    [GeneratedRegex(@"\(×(\d+)\)$")]
    private static partial Regex PointsHeader();

    /// <summary>Nagłówek kolumny zadania: „Zadanie 3” = bez tytułu, „3. Ułamki” = tytuł „Ułamki”.</summary>
    private static string? ParseTaskTitle(string header, int number)
    {
        var h = CsvCodec.Unescape(header.Trim());
        if (h == $"Zadanie {number}") return null;
        var prefix = $"{number}. ";
        return NormalizeTitle(h.StartsWith(prefix) ? h[prefix.Length..] : h);
    }
}

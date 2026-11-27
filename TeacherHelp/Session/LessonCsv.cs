using System.Text;
using static TeacherHelp.Session.LessonInput;

namespace TeacherHelp.Session;

/// <summary>Uczniowie i zadania z pliku CSV – na potrzeby <see cref="LessonCsv.Parse"/> (bez połączeń i tokenów).</summary>
internal sealed record ImportedLesson(List<TaskItem> Tasks, List<LessonStudent> Students, bool RosterOnly);

/// <summary>
/// Wyniki lekcji jako CSV dla polskiego Excela (separator „;”, UTF-8 z BOM dodawanym przy zapisie) i wznowienie lekcji
/// z takiego pliku. Ten sam plik jest w zapisie lekcji jako <c>wyniki.csv</c>.
/// </summary>
internal static class LessonCsv
{
    public static string Export(Dashboard dashboard)
    {
        // Kolumna „Kategoria” tylko przy podziale na grupy – stare eksporty i lekcje bez grup wyglądają jak dawniej.
        var withCategory = dashboard.RosterOnly || dashboard.Students.Any(s => s.Category is not null);
        var sb = new StringBuilder();
        sb.Append("Imię;Nazwisko");
        if (withCategory) sb.Append(";Kategoria");
        foreach (var t in dashboard.Tasks)
            sb.Append(';').Append(CsvCodec.Field(t.Title is null ? $"Zadanie {t.Number}" : $"{t.Number}. {t.Title}"));
        sb.AppendLine();

        foreach (var s in dashboard.Students)
        {
            sb.Append(CsvCodec.Field(s.FirstName)).Append(';').Append(CsvCodec.Field(s.LastName));
            if (withCategory) sb.Append(';').Append(s.Category);
            foreach (var t in dashboard.Tasks) sb.Append(';').Append(s.Done.Contains(t.Number) ? "x" : "");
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
            throw new FormatException("To nie jest plik wyeksportowany z Teacher Help (pierwsza kolumna powinna nazywać się „Imię”).");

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
        var taskCount = header.Count - firstTask;
        if (taskCount < 1) throw new FormatException("W pliku nie ma żadnych zadań.");
        if (taskCount > SessionService.MaxTasks) throw new FormatException($"Za dużo zadań (maksymalnie {SessionService.MaxTasks}).");
        var tasks = header.Skip(firstTask).Select((h, i) => new TaskItem(i + 1, ParseTaskTitle(h, i + 1))).ToList();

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
            first = NormalizeName(CsvCodec.Unescape(first));
            last = NormalizeName(CsvCodec.Unescape(last)) ?? "";
            if (first is null)
                throw new FormatException($"Wiersz bez imienia lub z za długim imieniem (maksymalnie {SessionService.MaxNameLength} znaków).");

            var student = new LessonStudent(FileId.New(), null, first, last);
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
            students.Add(student);
        }
        return new ImportedLesson(tasks, students, withCategory);
    }

    /// <summary>Nagłówek kolumny zadania: „Zadanie 3” = bez tytułu, „3. Ułamki” = tytuł „Ułamki”.</summary>
    private static string? ParseTaskTitle(string header, int number)
    {
        var h = CsvCodec.Unescape(header.Trim());
        if (h == $"Zadanie {number}") return null;
        var prefix = $"{number}. ";
        return NormalizeTitle(h.StartsWith(prefix) ? h[prefix.Length..] : h);
    }
}

using static TeacherHelp.Session.LessonInput;

namespace TeacherHelp.Session;

/// <summary>Lista klasy z pliku CSV: „Dane ucznia;Kategoria” (nagłówek opcjonalny, separator „;”, tabulator albo „,”).</summary>
internal static class RosterCsv
{
    /// <summary>Uczniowie z grupami (null = bez grupy). <see cref="FormatException"/> z opisem dla nauczyciela, gdy plik jest błędny.</summary>
    public static List<(string Name, string? Category)> Parse(string csv)
    {
        csv = csv.TrimStart('﻿');
        var firstLine = csv.Split('\n', 2)[0];
        var separator = firstLine.Contains(';') ? ';' : firstLine.Contains('\t') ? '\t' : ',';
        var records = CsvCodec.Parse(csv, separator).Where(r => r.Any(f => f.Trim().Length > 0)).ToList();
        // Nagłówek („Dane ucznia;Kategoria”) jest opcjonalny: rozpoznajemy go po tym, że w drugiej kolumnie nie ma grupy.
        if (records.Count > 0 && (records[0][0].Trim().Equals("Dane ucznia", StringComparison.OrdinalIgnoreCase)
            || NormalizeCategory(records[0].ElementAtOrDefault(1)) is null && records[0].ElementAtOrDefault(1)?.Trim() is { Length: > 1 }))
            records.RemoveAt(0);
        if (records.Count == 0) throw new FormatException("Lista uczniów jest pusta.");

        var result = new List<(string Name, string? Category)>();
        foreach (var record in records)
        {
            var raw = CsvCodec.Unescape(record[0].Trim());
            var name = NormalizeName(raw)
                ?? throw new FormatException(raw.Length == 0
                    ? "Wiersz bez danych ucznia (pierwsza kolumna jest pusta)."
                    : $"„{raw[..Math.Min(raw.Length, 50)]}” – za długie dane ucznia (maksymalnie {SessionService.MaxNameLength} znaków).");
            var rawCategory = record.ElementAtOrDefault(1)?.Trim() ?? "";
            var category = NormalizeCategory(rawCategory);
            if (category is null && rawCategory.Length > 0)
                throw new FormatException($"„{name}”: nieznana kategoria „{rawCategory}” (dozwolone: {string.Join(", ", SessionService.Categories)}).");
            if (result.Any(r => SameName(r.Name, name)))
                throw new FormatException($"Uczeń „{name}” występuje na liście więcej niż raz.");
            result.Add((name, category));
        }
        return result;
    }
}

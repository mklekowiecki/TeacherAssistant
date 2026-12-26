namespace TeacherHelp.Session;

/// <summary>
/// Normalizacja danych wpisanych przez nauczyciela i uczniów (formularze, pliki CSV, zapisy lekcji).
/// Limity są w <see cref="SessionService"/>. Null = wartość pusta albo niepoprawna, zależnie od metody.
/// </summary>
internal static class LessonInput
{
    /// <summary>Imię, nazwisko albo „Dane ucznia”: pojedyncze spacje między słowami; null, gdy puste albo za długie.</summary>
    public static string? NormalizeName(string? name, int maxLength = SessionService.MaxNameLength)
    {
        var n = string.Join(' ', (name ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
        return n.Length == 0 || n.Length > maxLength ? null : n;
    }

    /// <summary>Te same słowa bez względu na kolejność i wielkość liter („Kowalski Jan” = „jan kowalski”).</summary>
    public static bool SameName(string a, string b) => NameKey(a) == NameKey(b);

    /// <summary>Wspólna postać nazwiska dla <see cref="SameName"/>: małe litery, słowa w kolejności alfabetycznej.</summary>
    public static string NameKey(string name) =>
        string.Join(' ', name.ToLowerInvariant().Split(' ', StringSplitOptions.RemoveEmptyEntries).Order(StringComparer.Ordinal));

    /// <summary>Grupa A/B/C (wielkość liter dowolna); null, gdy pusta albo nieznana.</summary>
    public static string? NormalizeCategory(string? category)
    {
        var c = category?.Trim().ToUpperInvariant();
        return c is not null && SessionService.Categories.Contains(c) ? c : null;
    }

    /// <summary>Tytuł zadania: pusty = brak tytułu, za długi jest obcinany.</summary>
    public static string? NormalizeTitle(string? title)
    {
        var t = title?.Trim();
        if (string.IsNullOrEmpty(t)) return null;
        return t.Length > SessionService.MaxTitleLength ? t[..SessionService.MaxTitleLength] : t;
    }

    /// <summary>
    /// Pusty opis (także sam pusty akapit z edytora) = brak opisu. HTML oczyszczają klienci przy wyświetlaniu.
    /// <see cref="FormatException"/>, gdy treść jest za długa.
    /// </summary>
    public static string? NormalizeDescription(string? html)
    {
        var d = html?.Trim();
        if (string.IsNullOrEmpty(d) || d is "<br>" or "<p></p>" or "<p><br></p>") return null;
        if (d.Length > SessionService.MaxDescriptionLength)
            throw new FormatException($"Treść zadania jest za długa (maksymalnie {SessionService.MaxDescriptionLength / 1000} tys. znaków).");
        return d;
    }

    /// <summary>
    /// Warianty treści dla grup: klucze A/B/C (wielkość liter dowolna), puste warianty pomijane; null, gdy żadnego.
    /// <see cref="FormatException"/>, gdy grupa jest nieznana albo treść za długa.
    /// </summary>
    public static IReadOnlyDictionary<string, string>? NormalizeGroupDescriptions(IReadOnlyDictionary<string, string?>? groups)
    {
        if (groups is null) return null;
        var result = new SortedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var (key, html) in groups)
        {
            var group = NormalizeCategory(key) ?? throw new FormatException($"Nieznana grupa „{key}” w treści zadania.");
            if (NormalizeDescription(html) is { } d) result[group] = d;
        }
        return result.Count == 0 ? null : result;
    }

    /// <summary>Nazwa udostępnianego pliku: bez ścieżki i znaków sterujących, przycięta do limitu („plik”, gdy pusta).</summary>
    public static string NormalizeFileName(string? name)
    {
        // Przeglądarki (stary Edge/IE) potrafią wysłać pełną ścieżkę - zostawiamy samą nazwę.
        var n = (name ?? "").Replace('\\', '/');
        n = n[(n.LastIndexOf('/') + 1)..].Trim();
        n = new string(n.Where(c => !char.IsControl(c)).ToArray());
        if (n.Length == 0) n = "plik";
        return n.Length > SessionService.MaxFileNameLength ? n[..SessionService.MaxFileNameLength] : n;
    }
}

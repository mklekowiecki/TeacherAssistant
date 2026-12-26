using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace TeacherHelp.Session;

/// <summary>Grupa kafelków (nagłówek na ekranie wyboru); kolejność jak w pliku.</summary>
public sealed record TileGroup(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("nazwa")] string Name);

/// <summary>
/// Kafelek: aplikacja w panelu (adres „#lekcja”), własna strona serwera („dzwonek”) albo strona zewnętrzna („https://…”).
/// Short – krótki opis na kafelku, Description – pełny w dymku i w menu (bez Short kafelek pokazuje początek pełnego).
/// </summary>
public sealed record Tile(
    [property: JsonPropertyName("nazwa")] string Name,
    [property: JsonPropertyName("adres")] string Address,
    [property: JsonPropertyName("grupa")] string Group,
    [property: JsonPropertyName("opis")] string? Description = null,
    [property: JsonPropertyName("przedmioty")] IReadOnlyList<string>? Subjects = null,
    [property: JsonPropertyName("ikona")] string? Icon = null,
    [property: JsonPropertyName("kolor")] string? Color = null,
    [property: JsonPropertyName("uwagi")] string? Note = null,
    [property: JsonPropertyName("skrot")] string? Short = null);

/// <summary>Zawartość pliku kafelki.json.</summary>
public sealed record TileList(
    [property: JsonPropertyName("grupy")] IReadOnlyList<TileGroup> Groups,
    [property: JsonPropertyName("kafelki")] IReadOnlyList<Tile> Tiles);

/// <summary>Lista dla panelu; <paramref name="Error"/> – dlaczego pominięto własny plik (null, gdy wszystko gra).</summary>
public sealed record TileCatalogResult(TileList List, string? Error);

/// <summary>
/// Kafelki ekranu wyboru z kafelki.json. Własny plik (w katalogu zapisów, więc przetrwa aktualizację) zastępuje w całości
/// listę dostarczoną z programem. Czytany przy każdym wejściu do panelu – po zmianie wystarczy odświeżyć stronę.
/// </summary>
public sealed partial class TileCatalog(string defaultFile, string customFile)
{
    public const string FileName = "kafelki.json";
    public static readonly IReadOnlyList<string> Colors = ["blue", "green", "amber", "red", "teal", "violet"];

    // Plik pisze człowiek: komentarze i przecinek po ostatnim elemencie nie są błędem.
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
    };

    public string CustomFile => customFile;

    /// <summary>Błąd we własnym pliku nie blokuje panelu: wraca lista domyślna z komunikatem.</summary>
    public TileCatalogResult Load()
    {
        string? error = null;
        if (File.Exists(customFile))
        {
            try { return new(Parse(File.ReadAllText(customFile)), null); }
            catch (Exception e) when (e is ArgumentException or IOException or UnauthorizedAccessException)
            {
                error = $"Plik {customFile} pominięty, widać listę domyślną. {e.Message}";
            }
        }
        return new(Parse(File.ReadAllText(defaultFile)), error);
    }

    /// <exception cref="ArgumentException">Nieprawidłowy plik (komunikat dla osoby, która go edytuje).</exception>
    public static TileList Parse(string json)
    {
        TileList? list;
        try { list = JsonSerializer.Deserialize<TileList>(json, Json); }
        catch (JsonException e)
        {
            throw new ArgumentException($"Błąd zapisu JSON w wierszu {e.LineNumber + 1}{(e.Path is { Length: > 0 } p ? $" ({p})" : "")}.", e);
        }

        var groups = list?.Groups ?? [];
        var tiles = list?.Tiles ?? [];
        if (groups.Count == 0) throw new ArgumentException("Brak listy „grupy”.");
        if (tiles.Count == 0) throw new ArgumentException("Brak listy „kafelki”.");

        var ids = new HashSet<string>();
        foreach (var g in groups)
        {
            if (string.IsNullOrWhiteSpace(g?.Id) || string.IsNullOrWhiteSpace(g.Name))
                throw new ArgumentException("Każda grupa musi mieć „id” i „nazwa”.");
            if (!ids.Add(g.Id)) throw new ArgumentException($"Grupa „{g.Id}” jest podana dwa razy.");
        }
        for (var i = 0; i < tiles.Count; i++)
        {
            var t = tiles[i];
            if (string.IsNullOrWhiteSpace(t?.Name)) throw new ArgumentException($"Kafelek {i + 1}: brak pola „nazwa”.");
            if (!IsAddress(t.Address))
                throw new ArgumentException($"Kafelek „{t.Name}”: „adres” musi być stroną https://…, aplikacją (#lekcja) albo podstroną serwera (dzwonek).");
            if (t.Group is null || !ids.Contains(t.Group))
                throw new ArgumentException($"Kafelek „{t.Name}”: nie ma grupy „{t.Group}”.");
            if (t.Color is not null && !Colors.Contains(t.Color))
                throw new ArgumentException($"Kafelek „{t.Name}”: „kolor” to jeden z: {string.Join(", ", Colors)}.");
            if (t.Subjects?.Any(string.IsNullOrWhiteSpace) == true)
                throw new ArgumentException($"Kafelek „{t.Name}”: pusty przedmiot.");
        }
        return new(groups, tiles);
    }

    // Tylko http(s) i adresy własne – „javascript:” czy „file:” nie trafią do odnośnika.
    private static bool IsAddress(string? address) =>
        address is not null && (LocalAddress().IsMatch(address)
            || (Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.Scheme is ("http" or "https") && uri.Host.Length > 0));

    [GeneratedRegex(@"^#?[a-z0-9][a-z0-9-]*\z")]
    private static partial Regex LocalAddress();
}

using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace TeacherHelp.Session;

/// <summary>
/// Jedna figura zestawu. File == null – model jeszcze niewgrany (autorów można wpisać wcześniej).
/// Uploaded – chwila wgrania modelu: wersja w adresie pliku, więc zmiana autorów czy skali nie każe pobierać modeli od nowa.
/// </summary>
public sealed record ChessPiece(string? File, string? OriginalName, IReadOnlyList<string> Authors, int Triangles, double Scale,
    DateTime? Uploaded = null)
{
    public static ChessPiece Empty { get; } = new(null, null, [], 0, 1);
}

/// <summary>
/// Domyślny wygląd zestawu w grze (nauczyciel): styl planszy i figur – klucze stylów z chess-board.js
/// (<see cref="ChessSetStore.BoardStyles"/>), dla figur także "plain" (gładkie) i "board" (jak plansza).
/// Uczeń może na swoim urządzeniu wybrać inny – wtedy wygrywa jego wybór.
/// </summary>
public sealed record ChessLook(string Board, string Pieces);

/// <summary>Zestaw figur do „Szachów 3D”. Pieces ma zawsze wszystkie typy z <see cref="ChessSetStore.PieceTypes"/>.</summary>
public sealed record ChessSet(string Id, string Name, DateTime Created, DateTime Modified, IReadOnlyDictionary<string, ChessPiece> Pieces,
    ChessLook? Look = null)
{
    /// <summary>Grać można tylko zestawem, który ma wszystkie 6 modeli.</summary>
    public bool Complete => Pieces.Values.All(p => p.File is not null);
}

/// <summary>Zmiana opisu figury z konfiguratora (null – bez zmian).</summary>
public sealed record ChessPieceUpdate(IReadOnlyList<string?>? Authors, double? Scale);

/// <summary>
/// Zestawy figur na serwerze: <c>szachy/&lt;id&gt;/zestaw.json</c> (nazwa, autorzy, korekta skali) i oryginalne pliki
/// <c>&lt;typ&gt;.stl</c>. Nie ma bazy danych – jak przy zapisach lekcji, katalog to cały stan.
/// </summary>
public sealed class ChessSetStore
{
    public const string SetFile = "zestaw.json";
    public const long MaxStlBytes = 20L * 1024 * 1024;
    public const int MaxTriangles = 300_000;
    public const int MaxNameLength = 80;
    public const int MaxAuthors = 10;
    public const int MaxAuthorLength = 60;
    public const double MinScale = 0.001;
    public const double MaxScale = 1000;

    /// <summary>Typy figur w kolejności jak w konfiguratorze; nazwy jak w chess.js (p, r, n, b, q, k).</summary>
    public static readonly IReadOnlyList<string> PieceTypes = ["pawn", "rook", "knight", "bishop", "queen", "king"];

    /// <summary>Style tekstur – muszą się zgadzać z BOARD_STYLES w wwwroot/chess-board.js.</summary>
    public static readonly IReadOnlyList<string> BoardStyles = ["wood", "walnut", "ebony", "marble", "marbleBw", "granite"];

    public static bool IsBoardStyle(string? style) => style is not null && BoardStyles.Contains(style);
    public static bool IsPieceStyle(string? style) => style is "plain" or "board" || IsBoardStyle(style);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private readonly Lock _lock = new();
    private readonly TimeProvider _clock;

    public string Root { get; }

    public ChessSetStore(string root, TimeProvider? clock = null)
    {
        Root = Path.GetFullPath(root);
        _clock = clock ?? TimeProvider.System;
        Directory.CreateDirectory(Root);
    }

    public static bool IsPieceType(string type) => PieceTypes.Contains(type);

    /// <summary>Wszystkie zestawy, najnowsze zmiany na górze. Katalogi bez poprawnego zestaw.json są pomijane.</summary>
    public IReadOnlyList<ChessSet> List()
    {
        lock (_lock)
            return Directory.EnumerateDirectories(Root)
                .Select(dir => Load(Path.GetFileName(dir)))
                .OfType<ChessSet>()
                .OrderByDescending(s => s.Modified)
                .ToList();
    }

    public ChessSet? Get(string id)
    {
        lock (_lock) return Load(id);
    }

    /// <summary>Nowy, pusty zestaw. Null – nieprawidłowa nazwa.</summary>
    public ChessSet? Create(string? name)
    {
        if (CleanName(name) is not { } clean) return null;
        var now = _clock.GetUtcNow().UtcDateTime;
        var set = new ChessSet(Guid.NewGuid().ToString("N"), clean, now, now,
            PieceTypes.ToDictionary(t => t, _ => ChessPiece.Empty));
        lock (_lock)
        {
            Directory.CreateDirectory(DirFor(set.Id)!);
            Write(set);
        }
        return set;
    }

    /// <summary>
    /// Zmienia nazwę, opisy figur i domyślny wygląd. Null – nie ma zestawu. Wyjątek <see cref="ArgumentException"/> –
    /// złe dane (pusta nazwa, nieznany typ figury, skala poza zakresem, za dużo autorów, nieznany styl).
    /// look: null – bez zmian; <paramref name="clearLook"/> – usuwa domyślny wygląd (gra bierze wtedy wybór ucznia).
    /// </summary>
    public ChessSet? Update(string id, string? name, IReadOnlyDictionary<string, ChessPieceUpdate>? pieces,
        ChessLook? look = null, bool clearLook = false)
    {
        string? newName = null;
        if (name is not null)
            newName = CleanName(name) ?? throw new ArgumentException($"Nazwa zestawu: od 1 do {MaxNameLength} znaków.");
        if (look is not null && (!IsBoardStyle(look.Board) || !IsPieceStyle(look.Pieces)))
            throw new ArgumentException("Nieznany styl planszy albo figur.");
        lock (_lock)
        {
            if (Load(id) is not { } set) return null;
            var updated = set.Pieces.ToDictionary();
            foreach (var (type, change) in pieces ?? new Dictionary<string, ChessPieceUpdate>())
            {
                if (!IsPieceType(type)) throw new ArgumentException($"Nieznany typ figury: {type}.");
                var piece = updated[type];
                if (change.Scale is { } scale)
                {
                    if (!double.IsFinite(scale) || scale < MinScale || scale > MaxScale)
                        throw new ArgumentException($"Skala figury musi być od {MinScale} do {MaxScale}.");
                    piece = piece with { Scale = scale };
                }
                if (change.Authors is { } authors) piece = piece with { Authors = CleanAuthors(authors) };
                updated[type] = piece;
            }
            var result = set with
            {
                Name = newName ?? set.Name, Pieces = updated, Look = clearLook ? null : look ?? set.Look,
                Modified = _clock.GetUtcNow().UtcDateTime,
            };
            Write(result);
            return result;
        }
    }

    /// <summary>
    /// Zapisuje (albo podmienia) model figury. Treść musi być już sprawdzona przez <see cref="StlInfo.Inspect"/>.
    /// Korekta skali wraca do 1 – nowy model to zwykle nowe jednostki. Null – nie ma zestawu albo typu figury.
    /// </summary>
    public ChessSet? SavePiece(string id, string type, ReadOnlySpan<byte> stl, StlInfo info, string? originalName)
    {
        if (!IsPieceType(type)) return null;
        lock (_lock)
        {
            if (Load(id) is not { } set) return null;
            var file = type + ".stl";
            WriteAtomic(Path.Combine(DirFor(id)!, file), stl);
            var now = _clock.GetUtcNow().UtcDateTime;
            var pieces = set.Pieces.ToDictionary();
            pieces[type] = pieces[type] with
            {
                File = file,
                OriginalName = CleanFileName(originalName),
                Triangles = info.Triangles,
                Scale = 1,
                Uploaded = now,
            };
            var result = set with { Pieces = pieces, Modified = now };
            Write(result);
            return result;
        }
    }

    /// <summary>Ścieżka pliku STL figury albo null, gdy nie ma zestawu lub modelu.</summary>
    public string? PiecePath(string id, string type)
    {
        if (!IsPieceType(type)) return null;
        lock (_lock)
        {
            if (Load(id) is not { } set || set.Pieces[type].File is not { } file) return null;
            var path = Path.Combine(DirFor(id)!, file);
            return File.Exists(path) ? path : null;
        }
    }

    public bool Delete(string id)
    {
        lock (_lock)
        {
            if (DirFor(id) is not { } dir || !Directory.Exists(dir)) return false;
            Directory.Delete(dir, recursive: true);
            return true;
        }
    }

    // Id generujemy sami (Guid "N") – sprawdzamy format, żeby nikt nie wyszedł poza katalog zestawów.
    private string? DirFor(string id) => Guid.TryParseExact(id, "N", out _) ? Path.Combine(Root, id) : null;

    private ChessSet? Load(string id)
    {
        if (DirFor(id) is not { } dir) return null;
        var path = Path.Combine(dir, SetFile);
        if (!File.Exists(path)) return null;
        try
        {
            var stored = JsonSerializer.Deserialize<StoredSet>(File.ReadAllText(path), Json);
            if (stored is null || CleanName(stored.Name) is not { } name) return null;
            // Brakujący lub uszkodzony wpis figury traktujemy jak niewgrany model – zestaw da się naprawić w konfiguratorze.
            var pieces = PieceTypes.ToDictionary(t => t, t =>
                stored.Pieces?.GetValueOrDefault(t) is { } p
                    ? new ChessPiece(p.File == t + ".stl" ? p.File : null, p.OriginalName, CleanAuthors(p.Authors ?? []),
                        Math.Max(0, p.Triangles), double.IsFinite(p.Scale) && p.Scale is >= MinScale and <= MaxScale ? p.Scale : 1,
                        p.File == t + ".stl" ? p.Uploaded : null)
                    : ChessPiece.Empty);
            // Styl, którego już nie ma (np. usunięty z gry), traktujemy jak brak domyślnego wyglądu.
            var look = stored.Look is { } l && IsBoardStyle(l.Board) && IsPieceStyle(l.Pieces) ? l : null;
            return new ChessSet(id, name, stored.Created, stored.Modified, pieces, look);
        }
        catch (Exception e) when (e is JsonException or IOException or ArgumentException)
        {
            return null;
        }
    }

    private void Write(ChessSet set)
    {
        var stored = new StoredSet(set.Name, set.Created, set.Modified, set.Pieces.ToDictionary(p => p.Key,
            p => new StoredPiece(p.Value.File, p.Value.OriginalName, [.. p.Value.Authors], p.Value.Triangles, p.Value.Scale,
                p.Value.Uploaded)), set.Look);
        WriteAtomic(Path.Combine(DirFor(set.Id)!, SetFile), new UTF8Encoding(false).GetBytes(JsonSerializer.Serialize(stored, Json)));
    }

    // Najpierw plik tymczasowy – przerwa w prądzie nie zostawi połowy pliku.
    private static void WriteAtomic(string path, ReadOnlySpan<byte> content)
    {
        var temp = path + ".tmp";
        using (var output = File.Create(temp)) output.Write(content);
        File.Move(temp, path, overwrite: true);
    }

    private static string? CleanName(string? name) =>
        name?.Trim() is { Length: > 0 and <= MaxNameLength } clean ? clean : null;

    private static List<string> CleanAuthors(IEnumerable<string?> authors)
    {
        var clean = authors.Select(a => a?.Trim() ?? "").Where(a => a.Length > 0).ToList();
        if (clean.Count > MaxAuthors) throw new ArgumentException($"Najwyżej {MaxAuthors} autorów jednej figury.");
        if (clean.Any(a => a.Length > MaxAuthorLength)) throw new ArgumentException($"Autor: najwyżej {MaxAuthorLength} znaków.");
        return clean;
    }

    private static string? CleanFileName(string? name)
    {
        var clean = Path.GetFileName(name?.Trim() ?? "");
        return clean.Length == 0 ? null : clean.Length > 120 ? clean[..120] : clean;
    }

    private sealed record StoredPiece(string? File, string? OriginalName, List<string?>? Authors, int Triangles, double Scale = 1,
        DateTime? Uploaded = null);
    private sealed record StoredSet(string? Name, DateTime Created, DateTime Modified, Dictionary<string, StoredPiece>? Pieces,
        ChessLook? Look = null);
}

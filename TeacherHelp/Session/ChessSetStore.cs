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

/// <summary>
/// Zestaw figur do „Szachów 3D”. Pieces ma zawsze wszystkie typy z <see cref="ChessSetStore.PieceTypes"/>.
/// SeparateBlack – czarne mają własne modele (BlackPieces, też wszystkie typy); czarna figura bez własnego modelu
/// wygląda jak biała. Wyłączenie SeparateBlack nie kasuje wgranych czarnych – można je włączyć z powrotem.
/// </summary>
public sealed record ChessSet(string Id, string Name, DateTime Created, DateTime Modified, IReadOnlyDictionary<string, ChessPiece> Pieces,
    ChessLook? Look = null, bool SeparateBlack = false, IReadOnlyDictionary<string, ChessPiece>? BlackPieces = null)
{
    /// <summary>Grać można tylko zestawem, który ma wszystkie 6 modeli podstawowych (brakujące czarne biorą model białych).</summary>
    public bool Complete => Pieces.Values.All(p => p.File is not null);
}

/// <summary>Zmiana opisu figury z konfiguratora (null – bez zmian).</summary>
public sealed record ChessPieceUpdate(IReadOnlyList<string?>? Authors, double? Scale);

/// <summary>
/// Zestawy figur na serwerze: <c>szachy/&lt;id&gt;/zestaw.json</c> (nazwa, autorzy, korekta skali) i oryginalne pliki
/// <c>&lt;typ&gt;.stl</c>, a osobne figury czarnych <c>black-&lt;typ&gt;.stl</c>. Nie ma bazy danych – jak przy zapisach lekcji, katalog to cały stan.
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
            PieceTypes.ToDictionary(t => t, _ => ChessPiece.Empty),
            BlackPieces: PieceTypes.ToDictionary(t => t, _ => ChessPiece.Empty));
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
    /// separateBlack: null – bez zmian; <paramref name="blackPieces"/> – opisy osobnych figur czarnych.
    /// </summary>
    public ChessSet? Update(string id, string? name, IReadOnlyDictionary<string, ChessPieceUpdate>? pieces,
        ChessLook? look = null, bool clearLook = false,
        bool? separateBlack = null, IReadOnlyDictionary<string, ChessPieceUpdate>? blackPieces = null)
    {
        string? newName = null;
        if (name is not null)
            newName = CleanName(name) ?? throw new ArgumentException($"Nazwa zestawu: od 1 do {MaxNameLength} znaków.");
        if (look is not null && (!IsBoardStyle(look.Board) || !IsPieceStyle(look.Pieces)))
            throw new ArgumentException("Nieznany styl planszy albo figur.");
        lock (_lock)
        {
            if (Load(id) is not { } set) return null;
            var result = set with
            {
                Name = newName ?? set.Name, Look = clearLook ? null : look ?? set.Look,
                Pieces = Apply(set.Pieces, pieces), BlackPieces = Apply(set.BlackPieces!, blackPieces),
                SeparateBlack = separateBlack ?? set.SeparateBlack,
                Modified = _clock.GetUtcNow().UtcDateTime,
            };
            Write(result);
            return result;
        }
    }

    private static Dictionary<string, ChessPiece> Apply(IReadOnlyDictionary<string, ChessPiece> pieces,
        IReadOnlyDictionary<string, ChessPieceUpdate>? changes)
    {
        var updated = pieces.ToDictionary();
        foreach (var (type, change) in changes ?? new Dictionary<string, ChessPieceUpdate>())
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
        return updated;
    }

    private static string FileName(string type, bool black) => (black ? "black-" : "") + type + ".stl";

    /// <summary>
    /// Zapisuje (albo podmienia) model figury. Treść musi być już sprawdzona przez <see cref="StlInfo.Inspect"/>.
    /// Korekta skali wraca do 1 – nowy model to zwykle nowe jednostki. Null – nie ma zestawu albo typu figury.
    /// </summary>
    public ChessSet? SavePiece(string id, string type, ReadOnlySpan<byte> stl, StlInfo info, string? originalName,
        bool black = false)
    {
        if (!IsPieceType(type)) return null;
        lock (_lock)
        {
            if (Load(id) is not { } set) return null;
            var file = FileName(type, black);
            WriteAtomic(Path.Combine(DirFor(id)!, file), stl);
            var now = _clock.GetUtcNow().UtcDateTime;
            var pieces = (black ? set.BlackPieces! : set.Pieces).ToDictionary();
            pieces[type] = pieces[type] with
            {
                File = file,
                OriginalName = CleanFileName(originalName),
                Triangles = info.Triangles,
                Scale = 1,
                Uploaded = now,
            };
            var result = black ? set with { BlackPieces = pieces, Modified = now } : set with { Pieces = pieces, Modified = now };
            Write(result);
            return result;
        }
    }

    /// <summary>Ścieżka pliku STL figury albo null, gdy nie ma zestawu lub modelu.</summary>
    public string? PiecePath(string id, string type, bool black = false)
    {
        if (!IsPieceType(type)) return null;
        lock (_lock)
        {
            if (Load(id) is not { } set || (black ? set.BlackPieces! : set.Pieces)[type].File is not { } file)
                return null;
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
            // Styl, którego już nie ma (np. usunięty z gry), traktujemy jak brak domyślnego wyglądu.
            var look = stored.Look is { } l && IsBoardStyle(l.Board) && IsPieceStyle(l.Pieces) ? l : null;
            return new ChessSet(id, name, stored.Created, stored.Modified, LoadPieces(stored.Pieces, black: false), look,
                stored.SeparateBlack, LoadPieces(stored.BlackPieces, black: true));
        }
        catch (Exception e) when (e is JsonException or IOException or ArgumentException)
        {
            return null;
        }
    }

    // Brakujący lub uszkodzony wpis figury traktujemy jak niewgrany model – zestaw da się naprawić w konfiguratorze.
    // Zestawy sprzed osobnych figur czarnych nie mają ich wcale – wtedy wszystkie wpisy są puste.
    private static Dictionary<string, ChessPiece> LoadPieces(Dictionary<string, StoredPiece>? stored, bool black) =>
        PieceTypes.ToDictionary(t => t, t =>
        {
            if (stored?.GetValueOrDefault(t) is not { } p) return ChessPiece.Empty;
            var hasFile = p.File == FileName(t, black);
            return new ChessPiece(hasFile ? p.File : null, p.OriginalName, CleanAuthors(p.Authors ?? []),
                Math.Max(0, p.Triangles), double.IsFinite(p.Scale) && p.Scale is >= MinScale and <= MaxScale ? p.Scale : 1,
                hasFile ? p.Uploaded : null);
        });

    private static Dictionary<string, StoredPiece> StorePieces(IReadOnlyDictionary<string, ChessPiece> pieces) =>
        pieces.ToDictionary(p => p.Key, p => new StoredPiece(p.Value.File, p.Value.OriginalName, [.. p.Value.Authors],
            p.Value.Triangles, p.Value.Scale, p.Value.Uploaded));

    private void Write(ChessSet set)
    {
        var stored = new StoredSet(set.Name, set.Created, set.Modified, StorePieces(set.Pieces), set.Look,
            set.SeparateBlack, StorePieces(set.BlackPieces!));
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
        ChessLook? Look = null, bool SeparateBlack = false, Dictionary<string, StoredPiece>? BlackPieces = null);
}

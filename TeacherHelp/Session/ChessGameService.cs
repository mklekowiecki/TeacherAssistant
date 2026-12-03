using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace TeacherHelp.Session;

/// <summary>Ruch zapisany jak w chess.js: pola "e2" → "e4", promocja q/r/b/n.</summary>
public sealed record ChessMove(string From, string To, string? Promotion);

/// <summary>Otwarta prośba gracza: "undo" (cofnięcie) albo "draw" (remis); By – "w" albo "b".</summary>
public sealed record ChessOffer(string Kind, string By);

public sealed record ChessSeatView(string? Name, bool Online);

/// <summary>
/// Stan partii wysyłany obu graczom i widzom (bez identyfikatorów przeglądarek). Status: waiting – czeka na
/// drugiego gracza (albo na powrót odłączonego), playing, finished. Score: "1-0", "0-1", "1/2-1/2".
/// </summary>
public sealed record ChessGameView(
    string Code, string SetId, string SetName, string Status, ChessSeatView White, ChessSeatView Black,
    IReadOnlyList<ChessMove> Moves, ChessOffer? Offer, string? Result, string? Score, string? Flag, int Spectators,
    DateTime Created, DateTime Modified);

/// <summary>Odpowiedź na akcję gracza. Color – kolor tej przeglądarki ("w"/"b"), null dla widza.</summary>
public sealed record ChessActionResult(bool Ok, string? Error, string? Color, ChessGameView? Game)
{
    public static ChessActionResult Fail(string error) => new(false, error, null, null);
}

/// <summary>
/// Partie „Szachów 3D” na dwóch urządzeniach. Serwer pilnuje kolejności (ruch tylko od gracza, który jest na
/// ruchu, i tylko z właściwym numerem półruchu), a legalność ruchów sprawdzają przeglądarki (chess.js).
/// Każda partia to plik <c>&lt;KOD&gt;.json</c> – przetrwa restart serwera i czeka do następnej lekcji.
/// </summary>
public sealed class ChessGameService
{
    public const int CodeLength = 4;
    public const string CodeAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // bez I, L, O, 0, 1
    public const int MaxNameLength = 30;
    public const int MaxGames = 300;
    public const int MaxMoves = 1000;
    public static readonly TimeSpan KeepFinished = TimeSpan.FromDays(14);
    public static readonly TimeSpan KeepAbandoned = TimeSpan.FromDays(30);

    public static readonly IReadOnlyDictionary<string, string> EndKinds = new Dictionary<string, string>
    {
        ["checkmate"] = "Mat",
        ["stalemate"] = "Pat – remis",
        ["insufficient"] = "Remis – za mało figur do mata",
        ["threefold"] = "Remis – trzykrotne powtórzenie pozycji",
        ["fifty"] = "Remis – zasada 50 ruchów",
    };

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private static readonly Regex SquarePattern = new("^[a-h][1-8]$", RegexOptions.CultureInvariant);

    private readonly Lock _lock = new();
    private readonly ChessSetStore _sets;
    private readonly TimeProvider _clock;
    private readonly Random _random;
    private readonly Dictionary<string, Game> _games = new(StringComparer.Ordinal);
    // połączenie SignalR → (kod partii, przeglądarka; null – widz)
    private readonly Dictionary<string, (string Code, string? BrowserId)> _connections = new();

    public string Root { get; }

    /// <summary>Zmiana partii o podanym kodzie (także usunięcie) – do rozesłania graczom, widzom i nauczycielom.</summary>
    public event Action<string>? GameChanged;

    /// <summary>Nauczyciel odłączył gracza: połączenia tej przeglądarki (żeby strona gracza wiedziała, że to koniec).</summary>
    public event Action<string, IReadOnlyList<string>>? Kicked;

    public ChessGameService(string root, ChessSetStore sets, TimeProvider? clock = null, Random? random = null)
    {
        Root = Path.GetFullPath(root);
        _sets = sets;
        _clock = clock ?? TimeProvider.System;
        _random = random ?? Random.Shared;
        Directory.CreateDirectory(Root);
        LoadAll();
    }

    private DateTime Now => _clock.GetUtcNow().UtcDateTime;

    // ===== Gracze =====

    /// <summary>Nowa partia: twórca siada białymi, czarnymi albo losowo ("w", "b", inne – los).</summary>
    public ChessActionResult Create(string connectionId, string? browserId, string? setId, string? name, string? color)
    {
        if (!ValidBrowser(browserId)) return ChessActionResult.Fail("Brak identyfikatora przeglądarki.");
        if (CleanName(name) is not { } player) return ChessActionResult.Fail($"Wpisz imię (1–{MaxNameLength} znaków).");
        if (setId is null || _sets.Get(setId) is not { } set) return ChessActionResult.Fail("Nie ma takiego zestawu figur.");
        if (!set.Complete) return ChessActionResult.Fail("Zestaw nie ma jeszcze wszystkich figur.");

        string code;
        string side;
        lock (_lock)
        {
            if (_games.Count >= MaxGames) return ChessActionResult.Fail("Za dużo partii na serwerze – nauczyciel musi usunąć stare.");
            do code = string.Concat(Enumerable.Range(0, CodeLength).Select(_ => CodeAlphabet[_random.Next(CodeAlphabet.Length)]));
            while (_games.ContainsKey(code));
            side = color is "w" or "b" ? color : _random.Next(2) == 0 ? "w" : "b";
            var game = new Game { Code = code, SetId = set.Id, SetName = set.Name, Created = Now, Modified = Now };
            game.SeatOf(side).BrowserId = browserId;
            game.SeatOf(side).Name = player;
            _games[code] = game;
            Save(game);
            _connections[connectionId] = (code, browserId);
        }
        GameChanged?.Invoke(code);
        return Result(code, side);
    }

    /// <summary>
    /// Dołączenie z kodem. Przeglądarka, która już siedzi przy partii, wraca na swoje miejsce (odświeżenie,
    /// następna lekcja) – imię jest wtedy niepotrzebne. Inaczej zajmuje wolne miejsce.
    /// </summary>
    public ChessActionResult Join(string connectionId, string? browserId, string? code, string? name)
    {
        if (!ValidBrowser(browserId)) return ChessActionResult.Fail("Brak identyfikatora przeglądarki.");
        code = NormalizeCode(code);
        string side;
        lock (_lock)
        {
            if (code is null || !_games.TryGetValue(code, out var game)) return ChessActionResult.Fail("Nie ma partii o takim kodzie.");
            var seated = game.ColorOf(browserId);
            if (seated is not null) side = seated;
            else
            {
                if (game.Result is not null) return ChessActionResult.Fail("Ta partia już się skończyła – możesz ją tylko oglądać.");
                var free = game.White.BrowserId is null ? "w" : game.Black.BrowserId is null ? "b" : null;
                if (free is null) return ChessActionResult.Fail("W tej partii grają już dwie osoby – możesz ją oglądać.");
                if (CleanName(name) is not { } player) return ChessActionResult.Fail($"Wpisz imię (1–{MaxNameLength} znaków).");
                side = free;
                game.SeatOf(side).BrowserId = browserId;
                game.SeatOf(side).Name = player;
                Touch(game);
            }
            _connections[connectionId] = (code, browserId);
        }
        GameChanged?.Invoke(code);
        return Result(code, side);
    }

    /// <summary>Widz (tablica, nauczyciel): tylko ogląda, nie zajmuje miejsca.</summary>
    public ChessActionResult Watch(string connectionId, string? code)
    {
        code = NormalizeCode(code);
        lock (_lock)
        {
            if (code is null || !_games.ContainsKey(code)) return ChessActionResult.Fail("Nie ma partii o takim kodzie.");
            _connections[connectionId] = (code, null);
        }
        GameChanged?.Invoke(code);
        return Result(code, null);
    }

    /// <summary>Kod partii, do której należy połączenie (do grup SignalR).</summary>
    public string? CodeOf(string connectionId)
    {
        lock (_lock) return _connections.TryGetValue(connectionId, out var c) ? c.Code : null;
    }

    public void Disconnect(string connectionId)
    {
        string code;
        lock (_lock)
        {
            if (!_connections.Remove(connectionId, out var c)) return;
            code = c.Code;
        }
        GameChanged?.Invoke(code);
    }

    /// <summary>Ruch: tylko gracz na ruchu, tylko gdy ply == liczba wykonanych półruchów (nikt nie wyprzedzi drugiego).</summary>
    public ChessActionResult Move(string? browserId, string? code, int ply, string? from, string? to, string? promotion)
    {
        if (from is null || to is null || !SquarePattern.IsMatch(from) || !SquarePattern.IsMatch(to) || from == to)
            return ChessActionResult.Fail("Nieprawidłowy ruch.");
        if (promotion is not (null or "q" or "r" or "b" or "n")) return ChessActionResult.Fail("Nieprawidłowa promocja.");
        return Act(browserId, code, (game, side) =>
        {
            if (game.Status != "playing") return "Partia nie trwa.";
            if (ply != game.Moves.Count) return "Partia zmieniła się w międzyczasie – odśwież.";
            if (side != game.Turn) return "Teraz ruch przeciwnika.";
            if (game.Moves.Count >= MaxMoves) return "Za długa partia.";
            game.Moves.Add(new ChessMove(from, to, promotion));
            game.Offer = null;
            return null;
        });
    }

    /// <summary>Prośba o cofnięcie ("undo") albo propozycja remisu ("draw"). Przeciwnik odpowiada przez <see cref="Answer"/>.</summary>
    public ChessActionResult Offer(string? browserId, string? code, string? kind) => Act(browserId, code, (game, side) =>
    {
        if (game.Status != "playing") return "Partia nie trwa.";
        if (kind is not ("undo" or "draw")) return "Nieznana prośba.";
        if (game.Offer is not null) return "Poprzednia prośba czeka na odpowiedź.";
        if (kind == "undo" && game.Moves.Count < (side == "w" ? 1 : 2)) return "Nie masz jeszcze czego cofać.";
        game.Offer = new ChessOffer(kind, side);
        return null;
    });

    /// <summary>Odpowiedź przeciwnika na prośbę. Cofnięcie zabiera ostatni ruch proszącego (i odpowiedź na niego, jeśli była).</summary>
    public ChessActionResult Answer(string? browserId, string? code, bool accept) => Act(browserId, code, (game, side) =>
    {
        if (game.Offer is not { } offer) return "Nie ma prośby do odpowiedzi.";
        if (offer.By == side) return "Na własną prośbę odpowiada przeciwnik.";
        game.Offer = null;
        if (!accept) return null;
        if (offer.Kind == "draw") Finish(game, "Remis za zgodą", "1/2-1/2");
        else
        {
            var lastBy = game.Moves.Count % 2 == 1 ? "w" : "b";
            var remove = lastBy == offer.By ? 1 : 2;
            game.Moves.RemoveRange(game.Moves.Count - remove, remove);
        }
        return null;
    });

    public ChessActionResult CancelOffer(string? browserId, string? code) => Act(browserId, code, (game, side) =>
    {
        if (game.Offer?.By != side) return "Nie ma twojej prośby.";
        game.Offer = null;
        return null;
    });

    public ChessActionResult Resign(string? browserId, string? code) => Act(browserId, code, (game, side) =>
    {
        if (game.Result is not null) return "Partia już się skończyła.";
        var winner = side == "w" ? "b" : "w";
        Finish(game, $"Poddanie – wygrywają {ColorName(winner)}", winner == "w" ? "1-0" : "0-1");
        return null;
    });

    /// <summary>
    /// Przeglądarka gracza zgłasza koniec wynikający z zasad (mat, pat, remisy). Przy macie wygrywa ten,
    /// kto wykonał ostatni ruch – serwer składa tekst sam, nie ufa tekstowi z przeglądarki.
    /// </summary>
    public ChessActionResult ReportEnd(string? browserId, string? code, int ply, string? kind) => Act(browserId, code, (game, _) =>
    {
        if (game.Result is not null) return null; // drugi gracz zgłosił to samo – nic nie robimy
        if (kind is null || !EndKinds.TryGetValue(kind, out var text)) return "Nieznany koniec partii.";
        if (ply != game.Moves.Count || ply == 0) return "Partia zmieniła się w międzyczasie – odśwież.";
        if (kind == "checkmate")
        {
            var winner = ply % 2 == 1 ? "w" : "b";
            Finish(game, $"Mat – wygrywają {ColorName(winner)}", winner == "w" ? "1-0" : "0-1");
        }
        else Finish(game, text, "1/2-1/2");
        return null;
    });

    /// <summary>Przeglądarka uznała ruch przeciwnika za nielegalny (np. zmieniony skrypt) – znak dla nauczyciela.</summary>
    public ChessActionResult Flag(string? browserId, string? code, int ply, string? reason) => Act(browserId, code, (game, side) =>
    {
        var text = (reason ?? "").Trim();
        if (text.Length > 120) text = text[..120];
        game.Flag = $"{ColorName(side)} zgłaszają półruch {ply}: {(text.Length > 0 ? text : "nielegalny ruch")}";
        return null;
    });

    // ===== Nauczyciel =====

    public IReadOnlyList<ChessGameView> List()
    {
        lock (_lock)
            return _games.Values.OrderByDescending(g => g.Modified).Select(View).ToList();
    }

    public ChessGameView? Get(string? code)
    {
        code = NormalizeCode(code);
        lock (_lock) return code is not null && _games.TryGetValue(code, out var g) ? View(g) : null;
    }

    /// <summary>Zwalnia miejsce gracza ("w"/"b"); ruchy zostają, ktoś inny (albo ten sam uczeń) może dosiąść się z kodem.</summary>
    public bool Kick(string? code, string? color)
    {
        code = NormalizeCode(code);
        if (color is not ("w" or "b")) return false;
        List<string> connections;
        lock (_lock)
        {
            if (code is null || !_games.TryGetValue(code, out var game)) return false;
            var seat = game.SeatOf(color);
            if (seat.BrowserId is not { } browser) return false;
            connections = _connections.Where(c => c.Value.Code == code && c.Value.BrowserId == browser).Select(c => c.Key).ToList();
            foreach (var c in connections) _connections[c] = (code, null); // zostaje jako widz, póki nie zamknie strony
            seat.BrowserId = null;
            seat.Name = null;
            game.Offer = null;
            Touch(game);
        }
        if (connections.Count > 0) Kicked?.Invoke(code, connections);
        GameChanged?.Invoke(code);
        return true;
    }

    public bool Delete(string? code)
    {
        code = NormalizeCode(code);
        lock (_lock)
        {
            if (code is null || !_games.Remove(code)) return false;
            File.Delete(PathOf(code));
        }
        GameChanged?.Invoke(code);
        return true;
    }

    // ===== Wnętrze =====

    private ChessActionResult Act(string? browserId, string? code, Func<Game, string, string?> action)
    {
        code = NormalizeCode(code);
        string side;
        lock (_lock)
        {
            if (code is null || !_games.TryGetValue(code, out var game)) return ChessActionResult.Fail("Nie ma partii o takim kodzie.");
            if (!ValidBrowser(browserId) || game.ColorOf(browserId) is not { } s) return ChessActionResult.Fail("Nie grasz w tej partii.");
            side = s;
            var before = JsonSerializer.Serialize(game, Json);
            if (action(game, side) is { } error) return new ChessActionResult(false, error, side, View(game));
            if (JsonSerializer.Serialize(game, Json) == before) return new ChessActionResult(true, null, side, View(game));
            Touch(game);
        }
        GameChanged?.Invoke(code);
        return Result(code, side);
    }

    private ChessActionResult Result(string code, string? side)
    {
        lock (_lock)
            return _games.TryGetValue(code, out var g)
                ? new ChessActionResult(true, null, side, View(g))
                : ChessActionResult.Fail("Partia została usunięta.");
    }

    private ChessGameView View(Game g)
    {
        bool Online(Seat s) => s.BrowserId is { } b && _connections.Values.Any(c => c.Code == g.Code && c.BrowserId == b);
        var spectators = _connections.Values.Count(c => c.Code == g.Code && c.BrowserId is null);
        return new ChessGameView(g.Code, g.SetId, g.SetName, g.Status,
            new ChessSeatView(g.White.Name, Online(g.White)), new ChessSeatView(g.Black.Name, Online(g.Black)),
            g.Moves.ToList(), g.Offer, g.Result, g.Score, g.Flag, spectators, g.Created, g.Modified);
    }

    private static void Finish(Game game, string result, string score)
    {
        game.Result = result;
        game.Score = score;
        game.Offer = null;
    }

    private void Touch(Game game)
    {
        game.Modified = Now;
        Save(game);
    }

    private static string ColorName(string side) => side == "w" ? "białe" : "czarne";

    private static bool ValidBrowser(string? browserId) => browserId is { Length: > 0 and <= 100 } && !string.IsNullOrWhiteSpace(browserId);

    public static string? CleanName(string? name)
    {
        var clean = string.Join(' ', (name ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return clean.Length is > 0 and <= MaxNameLength ? clean : null;
    }

    public static string? NormalizeCode(string? code)
    {
        var c = (code ?? "").Trim().ToUpperInvariant();
        return c.Length == CodeLength && c.All(CodeAlphabet.Contains) ? c : null;
    }

    private string PathOf(string code) => Path.Combine(Root, code + ".json");

    private void Save(Game game)
    {
        var path = PathOf(game.Code);
        var tmp = path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(game, Json));
        File.Move(tmp, path, overwrite: true);
    }

    /// <summary>Wczytanie przy starcie; zakończone ponad 14 dni temu i porzucone ponad 30 dni temu są usuwane.</summary>
    private void LoadAll()
    {
        var now = Now;
        foreach (var path in Directory.EnumerateFiles(Root, "*.json"))
        {
            Game? game;
            try { game = JsonSerializer.Deserialize<Game>(File.ReadAllText(path), Json); }
            catch (Exception) { continue; } // uszkodzony plik zostaje na dysku do obejrzenia
            if (game is null || NormalizeCode(game.Code) != game.Code || Path.GetFileNameWithoutExtension(path) != game.Code) continue;
            var age = now - game.Modified;
            if ((game.Result is not null && age > KeepFinished) || age > KeepAbandoned)
            {
                File.Delete(path);
                continue;
            }
            _games[game.Code] = game;
        }
    }

    private sealed class Seat
    {
        public string? BrowserId { get; set; }
        public string? Name { get; set; }
    }

    private sealed class Game
    {
        public string Code { get; set; } = "";
        public string SetId { get; set; } = "";
        public string SetName { get; set; } = "";
        public DateTime Created { get; set; }
        public DateTime Modified { get; set; }
        public Seat White { get; set; } = new();
        public Seat Black { get; set; } = new();
        public List<ChessMove> Moves { get; set; } = [];
        public ChessOffer? Offer { get; set; }
        public string? Result { get; set; }
        public string? Score { get; set; }
        public string? Flag { get; set; }

        public Seat SeatOf(string side) => side == "w" ? White : Black;
        public string? ColorOf(string? browserId) =>
            browserId is null ? null : White.BrowserId == browserId ? "w" : Black.BrowserId == browserId ? "b" : null;
        [JsonIgnore] public string Turn => Moves.Count % 2 == 0 ? "w" : "b";
        [JsonIgnore] public string Status => Result is not null ? "finished"
            : White.BrowserId is not null && Black.BrowserId is not null ? "playing" : "waiting";
    }
}

using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace TeacherHelp.Session;

public enum RoomStatus { Active, Deleted }

/// <summary>Wpis w pliku pokoje.json. Usunięty pokój zostaje w pliku ze statusem Deleted (przywraca go administrator).</summary>
public sealed record RoomEntry(string Code, string Name, RoomStatus Status, DateTime Created);

/// <summary>Pokój na liście w panelu nauczyciela. Lesson – opis trwającej lekcji (null, gdy lekcja nie trwa albo nie ma opisu).</summary>
public sealed record RoomSummary(string Code, string Name, bool LessonActive, LessonInfo? Lesson, DateTime Created);

/// <summary>Pokój z trwającą lekcją na ekranie wyboru ucznia. Lesson – klasa i temat (null, gdy lekcja nie ma opisu).</summary>
public sealed record RoomChoice(string Code, string Name, LessonInfo? Lesson = null);

public enum RoomDeleteResult { Ok, NotFound, LessonActive }

/// <summary>
/// Wirtualny pokój: osobna lekcja z własnymi zapisami (<c>&lt;zapisy&gt;/pokoje/&lt;kod&gt;/</c>), plikami i autozapisem.
/// Kod nadawany przy tworzeniu nigdy się nie zmienia (link dla uczniów, katalog zapisów); nazwę można zmieniać.
/// </summary>
public sealed class Room
{
    internal Room(string code, string name, DateTime created, SessionService session, LessonStore store, FileStorage files, LessonAutoSaver saver,
        RoomClasses classes, ClassGroups groups, ClassAwards awards)
    {
        Code = code;
        Name = name;
        Created = created;
        Session = session;
        Store = store;
        Files = files;
        Saver = saver;
        Classes = classes;
        Groups = groups;
        Awards = awards;
    }

    public string Code { get; }
    public string Name { get; internal set; }
    public DateTime Created { get; }
    public SessionService Session { get; }
    public LessonStore Store { get; }
    public FileStorage Files { get; }
    public LessonAutoSaver Saver { get; }
    /// <summary>Klasy pokoju z listami uczniów. Inne pokoje mają własne.</summary>
    public RoomClasses Classes { get; }
    /// <summary>Grupy A/B/C zapamiętane dla klas pokoju – następna lekcja z tą klasą od nich zaczyna.</summary>
    public ClassGroups Groups { get; }
    /// <summary>Katalog nagród pokoju i odznaki uczniów – niezależne od lekcji i jej zapisów.</summary>
    public ClassAwards Awards { get; }

    /// <summary>Czy przy ostatniej zmianie lekcja trwała – zmiana oznacza, że trzeba odświeżyć listy pokoi.</summary>
    internal bool WasActive { get; set; }

    public RoomSummary Summary() => new(Code, Name, Session.IsActive, Session.CurrentLesson, Created);

    /// <summary>Parametr endpointu z trasy <c>{room:room}</c> (ograniczenie trasy gwarantuje, że pokój istnieje).</summary>
    public static ValueTask<Room?> BindAsync(HttpContext context) =>
        ValueTask.FromResult(context.RequestServices.GetRequiredService<RoomRegistry>().Get(context.Request.RouteValues["room"] as string));
}

/// <summary>
/// Lista pokoi lekcji zapisywana w <c>pokoje.json</c> w katalogu zapisów (katalog programu bywa tylko do odczytu).
/// Plik jest wczytywany przy starcie; ręczna edycja (np. przywrócenie usuniętego pokoju) wymaga restartu serwera.
/// </summary>
public sealed partial class RoomRegistry : IHostedService, IClassDirectory
{
    public const string ConfigFile = "pokoje.json";
    public const string RoomsDir = "pokoje";
    public const int MaxNameLength = 60;
    public const int CodeLength = 6;
    /// <summary>Bez znaków mylących przy przepisywaniu z tablicy (0/o, 1/l/i).</summary>
    public const string CodeAlphabet = "23456789abcdefghjkmnpqrstuvwxyz";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        // Polskie litery wprost – plik poprawia ręcznie administrator.
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    private readonly Lock _lock = new();
    private readonly List<RoomEntry> _entries = [];
    private readonly Dictionary<string, Room> _rooms = new(StringComparer.OrdinalIgnoreCase);
    private readonly string _savesRoot;
    private readonly string _filesRoot;
    private readonly ILoggerFactory _loggers;
    private readonly ILogger _logger;
    private readonly TimeProvider _clock;

    /// <summary>Zmiana w lekcji pokoju (dashboard nauczyciela, sygnał dla uczniów).</summary>
    public event Action<Room>? Changed;
    /// <summary>Autozapis lekcji pokoju.</summary>
    public event Action<Room, SaveStatus>? Saved;
    /// <summary>Zmieniły się nagrody w pokoju albo klasy, do których należą uczniowie.</summary>
    public event Action<Room>? AwardsChanged;
    /// <summary>Zmieniły się klasy pokoju – strona „Klasy” i wybór klasy w oknie startowym.</summary>
    public event Action<Room>? ClassesChanged;
    /// <inheritdoc />
    public event Action<string, ClassChange>? ClassChanged;
    /// <summary>Zmieniła się lista pokoi albo w którymś pokoju zaczęła się / skończyła lekcja.</summary>
    public event Action? RoomsChanged;

    public string SavesRoot => _savesRoot;
    public string ConfigPath => Path.Combine(_savesRoot, ConfigFile);

    /// <param name="savesRoot">Katalog zapisów (TeacherHelp:SavesPath) – tu leży pokoje.json i podkatalog pokoje/.</param>
    /// <param name="filesRoot">Katalog roboczy plików lekcji (tymczasowy) – każdy pokój ma w nim swój podkatalog.</param>
    /// <param name="clock">Zegar (data utworzenia pokoju, czas zapisów i próśb o pomoc); domyślnie systemowy.</param>
    public RoomRegistry(string savesRoot, string filesRoot, ILoggerFactory? loggers = null, TimeProvider? clock = null)
    {
        _clock = clock ?? TimeProvider.System;
        _savesRoot = Path.GetFullPath(savesRoot);
        _filesRoot = Path.GetFullPath(filesRoot);
        _loggers = loggers ?? Microsoft.Extensions.Logging.Abstractions.NullLoggerFactory.Instance;
        _logger = _loggers.CreateLogger<RoomRegistry>();
        Directory.CreateDirectory(_savesRoot);
        try { if (Directory.Exists(_filesRoot)) Directory.Delete(_filesRoot, recursive: true); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { /* plik w użyciu - zostanie */ }
        Load();
    }

    private void Load()
    {
        if (!File.Exists(ConfigPath)) return;
        RoomsFile? file;
        try { file = JsonSerializer.Deserialize<RoomsFile>(File.ReadAllText(ConfigPath), Json); }
        catch (JsonException e)
        {
            // Nie startujemy z pustą listą – następny zapis nadpisałby plik poprawiany ręcznie przez administratora.
            throw new InvalidOperationException($"Plik pokoi {ConfigPath} jest uszkodzony: {e.Message}", e);
        }
        foreach (var entry in file?.Rooms ?? [])
        {
            if (entry?.Code is not { } code || !ValidCode().IsMatch(code))
            {
                _logger.LogWarning("Pomijam pokój z nieprawidłowym kodem {Code} w {Path}", entry?.Code, ConfigPath);
                continue;
            }
            var normalized = entry with { Code = code.ToLowerInvariant(), Name = NormalizeName(entry.Name) ?? code.ToLowerInvariant() };
            if (_entries.Any(e => e.Code == normalized.Code))
            {
                _logger.LogWarning("Pomijam powtórzony kod pokoju {Code} w {Path}", code, ConfigPath);
                continue;
            }
            _entries.Add(normalized);
            if (normalized.Status == RoomStatus.Active) Open(normalized);
        }
    }

    private Room Open(RoomEntry entry)
    {
        var store = new LessonStore(Path.Combine(_savesRoot, RoomsDir, entry.Code));
        var classes = new RoomClasses(store.Root, _clock, _loggers.CreateLogger<RoomClasses>());
        var groups = new ClassGroups(Path.Combine(store.Root, ClassGroups.FileName), _loggers.CreateLogger<ClassGroups>());
        var awards = new ClassAwards(store.Root, _clock, _loggers.CreateLogger<ClassAwards>());
        var session = new SessionService(groups) { Now = () => _clock.GetUtcNow().UtcDateTime };
        var files = new FileStorage(Path.Combine(_filesRoot, entry.Code));
        var saver = new LessonAutoSaver(session, store, _loggers.CreateLogger<LessonAutoSaver>(), files, _clock);
        var room = new Room(entry.Code, entry.Name, entry.Created, session, store, files, saver, classes, groups, awards);
        saver.StartAsync(CancellationToken.None);
        session.Changed += () => OnChanged(room);
        classes.Changed += (id, cls) => OnClassChanged(room, id, cls);
        awards.Changed += () => AwardsChanged?.Invoke(room);
        saver.Saved += status => Saved?.Invoke(room, status);
        _rooms[entry.Code] = room;
        return room;
    }

    private void OnChanged(Room room)
    {
        var active = room.Session.IsActive;
        var flipped = room.WasActive != active;
        room.WasActive = active;
        Changed?.Invoke(room);
        if (flipped) RoomsChanged?.Invoke();
    }

    /// <summary>Pokój o tym kodzie (bez rozróżniania wielkości liter); null dla nieznanego i usuniętego.</summary>
    public Room? Get(string? code)
    {
        if (string.IsNullOrWhiteSpace(code)) return null;
        lock (_lock) return _rooms.GetValueOrDefault(code.Trim());
    }

    /// <summary>Wszystkie nieusunięte pokoje, od najstarszego.</summary>
    public IReadOnlyList<Room> All()
    {
        lock (_lock) return _rooms.Values.OrderBy(r => r.Created).ThenBy(r => r.Code, StringComparer.Ordinal).ToList();
    }

    public IReadOnlyList<RoomSummary> Summaries() => All().Select(r => r.Summary()).ToList();

    /// <summary>Pokoje, w których trwa lekcja – tylko spośród nich wybiera uczeń.</summary>
    public IReadOnlyList<RoomChoice> WithLesson() =>
        All().Where(r => r.Session.IsActive).Select(r => new RoomChoice(r.Code, r.Name, r.Session.CurrentLesson)).ToList();

    /// <exception cref="FormatException">Pusta albo za długa nazwa.</exception>
    public Room Create(string? name)
    {
        var normalized = NormalizeName(name) ?? throw new FormatException($"Nazwa pokoju musi mieć od 1 do {MaxNameLength} znaków.");
        Room room;
        lock (_lock)
        {
            string code;
            do code = RandomNumberGenerator.GetString(CodeAlphabet, CodeLength);
            while (_entries.Any(e => e.Code == code));
            var entry = new RoomEntry(code, normalized, RoomStatus.Active, _clock.GetLocalNow().DateTime);
            _entries.Add(entry);
            try { Persist(); }
            catch
            {
                _entries.Remove(entry);
                throw;
            }
            room = Open(entry);
        }
        RoomsChanged?.Invoke();
        return room;
    }

    /// <exception cref="FormatException">Pusta albo za długa nazwa.</exception>
    public bool Rename(string? code, string? name)
    {
        var normalized = NormalizeName(name) ?? throw new FormatException($"Nazwa pokoju musi mieć od 1 do {MaxNameLength} znaków.");
        lock (_lock)
        {
            if (Get(code) is not { } room) return false;
            var index = _entries.FindIndex(e => e.Code == room.Code);
            var previous = _entries[index];
            _entries[index] = previous with { Name = normalized };
            try { Persist(); }
            catch
            {
                _entries[index] = previous;
                throw;
            }
            room.Name = normalized;
        }
        RoomsChanged?.Invoke();
        return true;
    }

    /// <summary>Usunięcie = status Deleted w pliku; zapisy zostają na dysku. Pokoju z trwającą lekcją nie da się usunąć.</summary>
    public RoomDeleteResult Delete(string? code)
    {
        Room? room;
        lock (_lock)
        {
            room = Get(code);
            if (room is null) return RoomDeleteResult.NotFound;
            if (room.Session.IsActive) return RoomDeleteResult.LessonActive;
            var index = _entries.FindIndex(e => e.Code == room.Code);
            var previous = _entries[index];
            _entries[index] = previous with { Status = RoomStatus.Deleted };
            try { Persist(); }
            catch
            {
                _entries[index] = previous;
                throw;
            }
            _rooms.Remove(room.Code);
            room.Saver.StopAsync(CancellationToken.None);
            room.Saver.Dispose();
            room.Files.Clear();
        }
        // Klasy znikają razem z pokojem: Zamek zamyka otwarte dla nich wejścia. Pliki zostają, więc wrócą po przywróceniu pokoju.
        foreach (var cls in room.Classes.AllOrEmpty()) ClassChanged?.Invoke(cls.Id, ClassChange.Hidden);
        RoomsChanged?.Invoke();
        return RoomDeleteResult.Ok;
    }

    /// <summary>
    /// Klasa zmieniona (albo usunięta – <paramref name="cls"/> == null) w pokoju: nowi uczniowie trafiają od razu do trwającej
    /// w nim lekcji z tą klasą. Inne pokoje mają własne klasy, więc nic się w nich nie zmienia.
    /// </summary>
    private void OnClassChanged(Room room, string classId, SchoolClass? cls)
    {
        if (cls is not null) room.Session.SyncClass(cls);
        else
        {
            room.Session.DetachClass(classId); // najpierw lekcja, żeby nie zapamiętała już grup usuniętej klasy
            room.Groups.Forget(classId);
        }
        ClassesChanged?.Invoke(room);
        AwardsChanged?.Invoke(room); // nagrody zostają – strona nauczyciela pokaże je pod nową listą uczniów
        ClassChanged?.Invoke(classId, cls is null ? ClassChange.Deleted : ClassChange.Saved);
    }

    // ---------- Klasy wszystkich pokoi ----------

    public RoomClass? FindClass(string? classId)
    {
        if (string.IsNullOrEmpty(classId)) return null;
        foreach (var room in All())
            if (room.Classes.Get(classId) is { } cls) return new RoomClass(room.Code, room.Name, cls);
        return null;
    }

    public IReadOnlyList<RoomClass> AllClasses() =>
        All().SelectMany(r => r.Classes.AllOrEmpty().Select(c => new RoomClass(r.Code, r.Name, c))).ToList();

    public string? RoomName(string? code) => Get(code)?.Name;

    /// <summary>Zamknięte połączenie ucznia – nie wiemy, w którym był pokoju, więc zgłaszamy je wszystkim.</summary>
    public void Disconnect(string connectionId)
    {
        foreach (var room in All()) room.Session.Disconnect(connectionId);
    }

    // Zapis atomowy (plik tymczasowy + podmiana) – przerwa w prądzie nie zostawi połowy listy pokoi.
    private void Persist()
    {
        var temp = ConfigPath + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(new RoomsFile(_entries.ToList()), Json), new UTF8Encoding(false));
        File.Move(temp, ConfigPath, overwrite: true);
    }

    private static string? NormalizeName(string? name)
    {
        var trimmed = name?.Trim();
        return string.IsNullOrEmpty(trimmed) || trimmed.Length > MaxNameLength ? null : trimmed;
    }

    public Task StartAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    /// <summary>Zamknięcie serwera: każdy pokój zapisuje to, co czekało na zapis.</summary>
    public async Task StopAsync(CancellationToken cancellationToken)
    {
        foreach (var room in All()) await room.Saver.StopAsync(cancellationToken);
    }

    // Kod z pliku trafia do ścieżki katalogu – tylko małe litery i cyfry.
    [GeneratedRegex("^[a-zA-Z0-9]{1,32}$")]
    private static partial Regex ValidCode();

    private sealed record RoomsFile(List<RoomEntry>? Rooms);
}

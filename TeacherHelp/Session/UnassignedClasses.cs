using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace TeacherHelp.Session;

/// <summary>
/// Klasa bez pokoju do wskazania w panelu. Students == null – klasę usunięto wcześniej i została po niej tylko historia obecności.
/// Suggested: kod pokoju, w którym klasa ma już nagrody albo grupy (null, gdy w żadnym).
/// </summary>
public sealed record UnassignedClass(string Id, string Name, int? Students, int Sessions, string? Suggested);

public enum AssignResult { Ok, NoSuchClass, NoSuchRoom }

/// <summary>
/// Przeniesienie klas sprzed podziału na pokoje. Dawniej lista była jedna na serwer (<c>zamek/klasy.json</c>, razem z zadaniami
/// na tablet). Gdy jest dokładnie jeden pokój, klasy przechodzą do niego same; przy kilku nauczyciel wskazuje pokój dla każdej,
/// a gdy nie ma żadnego, czekają na pierwszy. Id klas i uczniów się nie zmieniają, więc grupy, nagrody, linki i historia działają dalej.
/// Klasa najpierw trafia do pokoju, a potem znika ze starego pliku – przerwane przenoszenie dokończy się bez dublowania. Thread-safe.
/// </summary>
public sealed class UnassignedClasses
{
    public const string FileName = "klasy.json";
    /// <summary>Kopia sprzed zmiany – na wypadek powrotu do starszej wersji programu.</summary>
    public const string BackupName = "klasy-kopia.json";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, // polskie litery wprost
    };

    /// <summary>Klasa w starym pliku: z ustawieniami zadań na tablet.</summary>
    private sealed record OldClass(string Id, string Name, IReadOnlyList<ClassStudent> Students, DoorSettings? Settings, DateTime Modified);

    private readonly Lock _lock = new();
    private readonly RoomRegistry _rooms;
    private readonly ILogger? _logger;
    private readonly string _file;
    private List<OldClass> _waiting = [];
    private DoorLockService? _doors;

    /// <summary>
    /// Wywoływane, zanim powstanie <see cref="DoorLockService"/>: wejścia otwarte dla przeniesionych klas zostają otwarte,
    /// a ich zadania są już w pliku, z którego czyta Zamek.
    /// </summary>
    /// <param name="doorRoot">Katalog Zamka (<c>zamek/</c> w katalogu zapisów).</param>
    public UnassignedClasses(RoomRegistry rooms, string doorRoot, ILogger? logger = null)
    {
        _rooms = rooms;
        _logger = logger;
        _file = Path.Combine(doorRoot, FileName);
        if (!File.Exists(_file)) return;
        try { _waiting = JsonSerializer.Deserialize<List<OldClass?>>(File.ReadAllText(_file), Json)?.OfType<OldClass>().Where(IsValid).ToList() ?? []; }
        catch (JsonException e)
        {
            // Pliku nie ruszamy – po naprawie i restarcie klasy przejdą do pokoi.
            _logger?.LogWarning(e, "Nie udało się odczytać klas z {File} – popraw plik i uruchom serwer ponownie, żeby przenieść je do pokoi", _file);
            return;
        }
        var backup = Path.Combine(doorRoot, BackupName);
        if (!File.Exists(backup)) File.Copy(_file, backup);
        KeepSettings(Path.Combine(doorRoot, DoorLockService.SettingsFileName));
        // Przerwane przenoszenie: klasa jest już w pokoju, tylko nie zniknęła ze starego pliku.
        if (_waiting.Where(InRoom).ToList() is { Count: > 0 } moved) Forget(moved);
        MoveToTheOnlyRoom();
    }

    private static bool IsValid(OldClass c) => c is { Id.Length: > 0, Name.Length: > 0, Students: not null } && c.Students.All(s => s is { Id.Length: > 0, Name.Length: > 0 });

    /// <summary>
    /// Włącza przenoszenie historii obecności: klas usuniętych, zanim klasy trafiły do pokoi (historia pozostałych idzie za klasą),
    /// i reaguje na zmiany pokoi – klasy czekające bez żadnego pokoju przechodzą do pierwszego utworzonego.
    /// </summary>
    public void Attach(DoorLockService doors)
    {
        _doors = doors;
        _rooms.RoomsChanged += MoveToTheOnlyRoom;
        MoveToTheOnlyRoom();
    }

    /// <summary>Klasy, a potem sama historia usuniętych klas; obie części alfabetycznie. Pusto, gdy wszystko ma już pokój.</summary>
    public IReadOnlyList<UnassignedClass> List()
    {
        var history = _doors?.HistoryWithoutRoom() ?? [];
        var rooms = _rooms.All();
        string? Suggested(string id) => rooms.FirstOrDefault(r => r.Awards.Knows(id))?.Code ?? rooms.FirstOrDefault(r => r.Groups.Knows(id))?.Code;
        var polish = StringComparer.Create(new("pl-PL"), true);
        lock (_lock)
            return
            [
                .. _waiting.OrderBy(c => c.Name, polish).Select(c => new UnassignedClass(c.Id, c.Name, c.Students.Count,
                    history.FirstOrDefault(h => h.ClassId == c.Id).Sessions, Suggested(c.Id))),
                .. history.Where(h => _waiting.All(c => c.Id != h.ClassId)).OrderBy(h => h.Name, polish)
                    .Select(h => new UnassignedClass(h.ClassId, h.Name, null, h.Sessions, Suggested(h.ClassId))),
            ];
    }

    /// <summary>Przenosi klasę (albo samą historię usuniętej) do pokoju.</summary>
    /// <exception cref="InvalidOperationException">Uszkodzony plik klas w tym pokoju.</exception>
    public AssignResult Assign(string classId, string? roomCode)
    {
        if (_rooms.Get(roomCode) is not { } room) return AssignResult.NoSuchRoom;
        lock (_lock)
        {
            if (_waiting.Any(c => c.Id == classId)) Move(_waiting.Where(c => c.Id == classId).ToList(), room);
            else if (_doors?.HistoryWithoutRoom().Any(h => h.ClassId == classId) == true) _doors.AssignHistory(classId, room.Code);
            else return AssignResult.NoSuchClass;
        }
        return AssignResult.Ok;
    }

    private void MoveToTheOnlyRoom()
    {
        if (_rooms.All() is not [{ } room]) return;
        lock (_lock)
        {
            try { if (_waiting.Count > 0) Move(_waiting, room); }
            catch (Exception e) when (e is InvalidOperationException or IOException or UnauthorizedAccessException)
            {
                _logger?.LogWarning(e, "Nie udało się przenieść klas do pokoju {Room} – zostają na liście „Klasy bez pokoju”", room.Name);
                return;
            }
            foreach (var (classId, _, _) in _doors?.HistoryWithoutRoom() ?? []) _doors!.AssignHistory(classId, room.Code);
        }
    }

    private bool InRoom(OldClass c) => _rooms.FindClass(c.Id) is not null;

    // Najpierw pokój, potem stary plik. Klasa, która ma już pokój, nie trafi do drugiego.
    private void Move(IReadOnlyList<OldClass> classes, Room room)
    {
        room.Classes.Adopt(classes.Where(c => !InRoom(c)).Select(c => new SchoolClass(c.Id, c.Name, c.Students, c.Modified)).ToList());
        Forget(classes);
        _logger?.LogInformation("Klasy przeniesione do pokoju {Room}: {Classes}", room.Name, classes.Count);
    }

    private void Forget(IReadOnlyList<OldClass> classes)
    {
        var left = _waiting.Except(classes).ToList();
        if (left.Count > 0)
        {
            var temp = _file + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(left, Json), new UTF8Encoding(false));
            File.Move(temp, _file, overwrite: true);
        }
        else File.Delete(_file);
        _waiting = left;
    }

    /// <summary>Zadania na tablet należą odtąd do Zamka, a nie do listy uczniów.</summary>
    private void KeepSettings(string settingsFile)
    {
        var settings = DoorLockService.ReadSettings(settingsFile);
        var added = _waiting.Where(c => c.Settings?.Topics is not null && settings.TryAdd(c.Id, c.Settings)).Count();
        if (added > 0) DoorLockService.WriteSettings(settingsFile, settings);
    }
}

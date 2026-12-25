using System.Security.Cryptography;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace TeacherHelp.Session;

/// <summary>
/// Plansza na liście nauczyciela i w wyborze ucznia. Places – ile robotów się na niej zmieści; ClassName – klasa, z której
/// listy uczniowie wybierają siebie (null = bez listy, roboty mają same numery).
/// </summary>
public sealed record MbotBoardSummary(string Code, string Name, int Robots, int Places, DateTime Created, string? ClassName = null);

/// <summary>PickName – najpierw trzeba wybrać siebie z listy klasy; Taken – ten uczeń już jest na którejś planszy.</summary>
public enum MbotJoinStatus { Ok, Full, NoBoard, PickName, Taken }

/// <summary>Uczeń do wyboru na stronie /mbot; Label jak na panelu przy drzwiach („Anna N.”).</summary>
public sealed record MbotStudentChoice(string Id, string Label, bool Taken);

/// <summary>Wiersz listy nauczyciela. Robot – numer na tej planszy (null = nie ma go tu); OtherBoard – nazwa innej planszy,
/// na której jest; Guest – robot spoza listy klasy; Ready – program zgłoszony do pokazu; Result – wynik z ostatniego pokazu.</summary>
public sealed record MbotPerson(string Name, int? Robot, string? OtherBoard = null, bool Guest = false, bool Ready = false,
    MbotResult? Result = null);

/// <summary>Wynik wejścia na planszę; Place jest tylko przy Ok.</summary>
public sealed record MbotEntry(MbotJoinStatus Status, string? Code = null, string? Name = null, MbotJoinResult? Place = null);

/// <summary>Plansza otwarta w edytorze nauczyciela.</summary>
public sealed record MbotBoardView(string Code, int Rev, MbotLayout Layout, IReadOnlyList<MbotRobot> Robots, string? ClassId = null,
    MbotShow? Show = null);

/// <summary>Wynik zmiany układu: brak planszy (Found = false), komunikat (Problem) albo numer nowej wersji.</summary>
public sealed record MbotLayoutResult(bool Found, string? Problem = null, int Rev = 0);

/// <summary>
/// Wspólne plansze mBot2 (docs/mbot2-wspolna-plansza.md): nauczyciel zakłada je w panelu, uczeń jest zawsze na jednej.
/// Lista z układami leży w <c>mbot/plansze.json</c> w katalogu zapisów; roboty i imiona przy nich są tylko w pamięci.
/// Listy uczniów są wspólne z „Zamkiem szyfrowym” (klasy w <see cref="DoorLockService"/>) – plansza pamięta tylko id klasy.
/// </summary>
public sealed class MbotBoards
{
    public const string FileName = "plansze.json";
    public const int MaxNameLength = 60;
    public const int CodeLength = 4;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private sealed record Entry(string Code, string Name, DateTime Created, MbotLayout? Layout = null, string? ClassId = null);

    private sealed class Open(Entry entry, TimeProvider clock)
    {
        public string Code { get; } = entry.Code;
        public string Name { get; set; } = entry.Name;
        public DateTime Created { get; } = entry.Created;
        public string? ClassId { get; set; } = entry.ClassId;
        public MbotBoard Board { get; } = new(entry.Layout?.Problem() is null ? entry.Layout : null, clock);
        public Entry ToEntry() => new(Code, Name, Created, Board.Layout, ClassId);
    }

    private readonly Lock _lock = new();
    private readonly List<Open> _boards = [];
    private readonly Dictionary<string, Open> _byConnection = [];
    private readonly Dictionary<string, string> _peeks = [];       // połączenie nauczyciela → połączenie oglądanego ucznia
    private HashSet<string> _peeked = [];                          // uczniowie, których strony wiedzą, że mają przysyłać podgląd
    private readonly string _file;
    private readonly TimeProvider _clock;
    private readonly Func<string, DoorClass?> _getClass;
    private bool _listChanged;

    public MbotBoards(string root, TimeProvider? clock = null, Func<string, DoorClass?>? getClass = null)
    {
        _getClass = getClass ?? (_ => null);
        _file = Path.Combine(root, FileName);
        _clock = clock ?? TimeProvider.System;
        foreach (var entry in Read()) _boards.Add(new Open(entry, _clock));
    }

    /// <summary>Plansze od najstarszej.</summary>
    public IReadOnlyList<MbotBoardSummary> List()
    {
        lock (_lock) return [.. _boards.Select(Summary)];
    }

    /// <summary>Nowa plansza; bez układu – Zagroda, bez klasy – roboty z samymi numerami.</summary>
    /// <exception cref="FormatException">Pusta albo za długa nazwa, nie ma takiej klasy.</exception>
    public MbotBoardSummary Create(string? name, MbotLayout? layout = null, string? classId = null)
    {
        var normalized = Normalize(name);
        CheckClass(classId);
        lock (_lock)
        {
            string code;
            do code = RandomNumberGenerator.GetString(RoomRegistry.CodeAlphabet, CodeLength);
            while (Find(code) is not null);
            var open = new Open(new Entry(code, normalized, _clock.GetLocalNow().DateTime, layout, classId), _clock);
            Save(_boards.Append(open).Select(b => b.ToEntry()));
            _boards.Add(open);
            _listChanged = true;
            return Summary(open);
        }
    }

    /// <exception cref="FormatException">Pusta albo za długa nazwa.</exception>
    public bool Rename(string? code, string? name)
    {
        var normalized = Normalize(name);
        lock (_lock)
        {
            if (Find(code) is not { } open) return false;
            Save(_boards.Select(b => b == open ? b.ToEntry() with { Name = normalized } : b.ToEntry()));
            open.Name = normalized;
            _listChanged = true;
            return true;
        }
    }

    /// <summary>Plansza do edytora nauczyciela; null = nie ma takiej.</summary>
    public MbotBoardView? View(string? code)
    {
        lock (_lock)
            return Find(code) is { Board: var board } open
                ? new MbotBoardView(open.Code, board.Rev, board.Layout, board.Robots(), ClassOf(open)?.Id, board.Show) : null;
    }

    /// <summary>
    /// Zmienia klasę, z której listy uczniowie wybierają siebie (null = bez listy). Kto już jest na planszy, musi wejść od nowa –
    /// zwraca połączenia tych uczniów; null = nie ma takiej planszy.
    /// </summary>
    /// <exception cref="FormatException">Nie ma takiej klasy.</exception>
    public IReadOnlyList<string>? SetClass(string? code, string? classId)
    {
        CheckClass(classId);
        lock (_lock)
        {
            if (Find(code) is not { } open) return null;
            if (open.ClassId == classId) return [];
            Save(_boards.Select(b => b == open ? b.ToEntry() with { ClassId = classId } : b.ToEntry()));
            open.ClassId = classId;
            _listChanged = true;
            return Remove(open, _ => true);
        }
    }

    /// <summary>Uczniowie do wyboru na tej planszy, po imieniu; null = plansza bez listy klasy.</summary>
    public IReadOnlyList<MbotStudentChoice>? Students(string? code)
    {
        lock (_lock)
        {
            if (Find(code) is not { } open || ClassOf(open) is not { } cls) return null;
            var labels = DoorLockService.Labels(cls.Students);
            var taken = _boards.SelectMany(b => b.Board.Visitors()).Select(v => v.Who.StudentId).ToHashSet();
            return [.. cls.Students.Select(s => new MbotStudentChoice(s.Id, labels[s.Id], taken.Contains(s.Id)))
                .OrderBy(s => s.Label, StringComparer.Create(new("pl-PL"), true))];
        }
    }

    /// <summary>Lista dla nauczyciela: cała klasa (też nieobecni) i roboty bez imienia; null = nie ma takiej planszy.</summary>
    public IReadOnlyList<MbotPerson>? People(string? code)
    {
        lock (_lock)
        {
            if (Find(code) is not { } open) return null;
            var here = open.Board.Visitors();
            var ready = open.Board.ReadyIds();
            var results = open.Board.Results();
            var elsewhere = _boards.Where(b => b != open).SelectMany(b => b.Board.Visitors().Select(v => (v.Who.StudentId, b.Name)))
                .Where(v => v.StudentId is not null).ToLookup(v => v.StudentId, v => v.Name);
            var students = (ClassOf(open)?.Students ?? []).Select(s =>
            {
                var robot = here.Where(v => v.Who.StudentId == s.Id).Select(v => (int?)v.Id).FirstOrDefault();
                return new MbotPerson(s.Name, robot, elsewhere[s.Id].FirstOrDefault(), Ready: robot is { } id && ready.Contains(id),
                    Result: results.GetValueOrDefault(robot ?? 0));
            }).ToList();
            var known = students.Select(p => p.Robot).ToHashSet();
            return [.. students, .. here.Where(v => !known.Contains(v.Id)).Select(v => new MbotPerson(v.Who.Name ?? $"Robot nr {v.Id}", v.Id, Guest: true,
                Ready: ready.Contains(v.Id), Result: results.GetValueOrDefault(v.Id)))];
        }
    }

    /// <summary>Wybrane roboty wracają na start. Połączenia ich uczniów (trzeba zatrzymać programy); null = nie ma takiej planszy.</summary>
    public IReadOnlyList<string>? ResetRobots(string? code, IReadOnlyCollection<int> ids)
    {
        lock (_lock) return Find(code)?.Board.Reset(ids);
    }

    /// <summary>Zdejmuje wybrane roboty z planszy (np. ktoś wybrał cudze imię). Połączenia ich uczniów; null = nie ma takiej planszy.</summary>
    public IReadOnlyList<string>? RemoveRobots(string? code, IReadOnlyCollection<int> ids)
    {
        lock (_lock) return Find(code) is { } open ? Remove(open, ids.Contains) : null;
    }

    /// <summary>Uczeń zgłasza program do pokazu albo wycofuje zgłoszenie.</summary>
    public void SetReady(string connection, bool ready)
    {
        lock (_lock) _listChanged |= _byConnection.GetValueOrDefault(connection)?.Board.SetReady(connection, ready) ?? false;
    }

    /// <summary>Wynik robota tego ucznia; patrz <see cref="MbotBoard.SetResult"/>.</summary>
    public void SetResult(string connection, int show, MbotResult result)
    {
        lock (_lock) _byConnection.GetValueOrDefault(connection)?.Board.SetResult(connection, show, result);
    }

    /// <summary>Plansze, na których od ostatniego pytania zmienił się jakiś wynik – tylko dla nauczyciela.</summary>
    public IReadOnlyList<(string Code, IReadOnlyDictionary<int, MbotResult> Results)> TakeResults()
    {
        lock (_lock)
            return [.. _boards.Select(b => (b.Code, Results: b.Board.TakeResults())).Where(r => r.Results is not null).Select(r => (r.Code, r.Results!))];
    }

    /// <summary>
    /// Nauczyciel ogląda program i ekran tego robota (naraz jednego w każdym oknie panelu). Podgląd dotyczy ucznia, a nie numeru:
    /// gdy uczeń wyjdzie i wróci albo numer dostanie ktoś inny, panel prosi od nowa. false = nie ma tu takiego robota.
    /// </summary>
    public bool Peek(string teacher, string? code, int robot)
    {
        lock (_lock)
        {
            var student = Find(code)?.Board.Visitors().Where(v => v.Id == robot).Select(v => v.Connection).FirstOrDefault();
            if (student is null)
            {
                _peeks.Remove(teacher);
                return false;
            }
            if (_peeks.GetValueOrDefault(teacher) == student) return true;
            _peeks[teacher] = student;
            _peeked.Remove(student);        // przyśle całość od nowa, choćby już oglądało go inne okno
            return true;
        }
    }

    public void Unpeek(string teacher)
    {
        lock (_lock) _peeks.Remove(teacher);
    }

    /// <summary>Uczniowie, których strony mają od teraz przysyłać podgląd (On) albo przestać.</summary>
    public IReadOnlyList<(string Connection, bool On)> TakePeekChanges()
    {
        lock (_lock)
        {
            if (_peeks.Count == 0 && _peeked.Count == 0) return [];
            var wanted = _peeks.Values.ToHashSet();
            List<(string, bool)> changes = [.. wanted.Except(_peeked).Select(c => (c, true)), .. _peeked.Except(wanted).Select(c => (c, false))];
            _peeked = wanted;
            return changes;
        }
    }

    /// <summary>Kto ogląda tego ucznia i gdzie jest jego robot; null = nikt albo ucznia nie ma na żadnej planszy.</summary>
    public (string Code, int Robot, IReadOnlyList<string> Teachers)? PeekedBy(string connection)
    {
        lock (_lock)
        {
            var teachers = _peeks.Where(p => p.Value == connection).Select(p => p.Key).ToList();
            if (teachers.Count == 0 || _byConnection.GetValueOrDefault(connection) is not { } open) return null;
            return (open.Code, open.Board.Visitors().First(v => v.Connection == connection).Id, teachers);
        }
    }

    /// <summary>Uruchamia naraz zgłoszone programy na tej planszy; patrz <see cref="MbotBoard.StartShow"/>.</summary>
    public MbotLayoutResult StartShow(string? code, int seconds)
    {
        lock (_lock) return Find(code) is { } open ? new MbotLayoutResult(true, open.Board.StartShow(seconds)) : new MbotLayoutResult(false);
    }

    /// <summary>Kończy pokaz przed czasem; false = nie ma takiej planszy.</summary>
    public bool StopShow(string? code)
    {
        lock (_lock)
        {
            if (Find(code) is not { } open) return false;
            open.Board.StopShow();
            return true;
        }
    }

    /// <summary>Plansze, na których pokaz się zaczął albo skończył od ostatniego pytania (null = wracamy do ćwiczeń).</summary>
    public IReadOnlyList<(string Code, MbotShow? Show)> TakeShowChanges()
    {
        lock (_lock)
        {
            var changes = new List<(string, MbotShow?)>();
            foreach (var b in _boards)
                if (b.Board.TakeShowChange(out var show)) changes.Add((b.Code, show));
            return changes;
        }
    }

    private List<string> Remove(Open open, Func<int, bool> which)
    {
        var connections = open.Board.Visitors().Where(v => which(v.Id)).Select(v => v.Connection).ToList();
        foreach (var connection in connections)
        {
            open.Board.Leave(connection);
            _byConnection.Remove(connection);
        }
        _listChanged |= connections.Count > 0;
        return connections;
    }

    /// <summary>
    /// Zmienia układ tylko tej planszy, także w trakcie jazdy. Bez układu i z reset = true – same roboty wracają na start.
    /// </summary>
    public MbotLayoutResult SetLayout(string? code, MbotLayout? layout, bool reset = false)
    {
        lock (_lock)
        {
            if (Find(code) is not { } open) return new MbotLayoutResult(false);
            if (layout is not null)
            {
                if (open.Board.Problem(layout) is { } problem) return new MbotLayoutResult(true, problem);
                Save(_boards.Select(b => b == open ? b.ToEntry() with { Layout = layout } : b.ToEntry()));
            }
            var rev = open.Board.SetLayout(layout ?? open.Board.Layout, reset);
            _listChanged = true;
            return new MbotLayoutResult(true, Rev: rev);
        }
    }

    /// <summary>Usuwa planszę razem z robotami; uczniowie dowiadują się z nowej listy plansz.</summary>
    public bool Delete(string? code)
    {
        lock (_lock)
        {
            if (Find(code) is not { } open) return false;
            Save(_boards.Where(b => b != open).Select(b => b.ToEntry()));
            _boards.Remove(open);
            foreach (var (connection, board) in _byConnection.ToList())
                if (board == open) _byConnection.Remove(connection);
            _listChanged = true;
            return true;
        }
    }

    /// <summary>
    /// Uczeń wchodzi na planszę; jeśli był na innej, jego robot z niej znika (przy braku miejsca zostaje na starej).
    /// studentId – uczeń z listy klasy; na planszy z klasą null znaczy „jeszcze nie wybrano”, a pusty tekst „nie ma mnie na liście”.
    /// window – patrz <see cref="MbotVisitor"/>.
    /// </summary>
    public MbotEntry Join(string connection, string? code, int? preferred = null, string? studentId = null, string? window = null) =>
        Join(connection, code, preferred, studentId, window, out _);

    /// <summary>replaced – stare połączenie tego samego okna, którego robota właśnie przejęliśmy.</summary>
    public MbotEntry Join(string connection, string? code, int? preferred, string? studentId, string? window, out string? replaced)
    {
        replaced = null;
        lock (_lock)
        {
            if (Find(code) is not { } open) return new MbotEntry(MbotJoinStatus.NoBoard);
            var who = new MbotVisitor(Window: window);
            if (ClassOf(open) is { } cls && studentId != "")
            {
                if (cls.Students.FirstOrDefault(s => s.Id == studentId) is not { } student)
                    return new MbotEntry(MbotJoinStatus.PickName, open.Code, open.Name);
                if (_boards.SelectMany(b => b.Board.Visitors()).Any(v => v.Who.StudentId == student.Id && !IsUs(v.Connection, v.Who)))
                    return new MbotEntry(MbotJoinStatus.Taken, open.Code, open.Name);
                who = who with { StudentId = student.Id, Name = BoardName(cls, student) };
            }

            foreach (var b in _boards)
                foreach (var (id, stale, visitor) in b.Board.Visitors())
                {
                    if (stale == connection || !IsUs(stale, visitor)) continue;
                    if (b == open) preferred = id;
                    b.Board.Leave(stale);
                    _byConnection.Remove(stale);
                    replaced = stale;
                }

            if (open.Board.Join(connection, preferred, who) is not { } place)
                return new MbotEntry(MbotJoinStatus.Full, open.Code, open.Name);
            if (_byConnection.GetValueOrDefault(connection) is { } old && old != open) old.Board.Leave(connection);
            _byConnection[connection] = open;
            _listChanged = true;
            return new MbotEntry(MbotJoinStatus.Ok, open.Code, open.Name, place);
        }

        bool IsUs(string other, MbotVisitor visitor) => other == connection || (!string.IsNullOrEmpty(window) && visitor.Window == window);
    }

    public void Move(string connection, double x, double y, double heading)
    {
        lock (_lock) _byConnection.GetValueOrDefault(connection)?.Board.Move(connection, x, y, heading);
    }

    public void Leave(string connection)
    {
        lock (_lock)
        {
            if (!_byConnection.Remove(connection, out var open)) return;
            open.Board.Leave(connection);
            _listChanged = true;
        }
    }

    /// <summary>Kod planszy, na której jest to połączenie.</summary>
    public string? CodeOf(string connection)
    {
        lock (_lock) return _byConnection.GetValueOrDefault(connection)?.Code;
    }

    /// <summary>Plansze, na których od ostatniego pytania coś się ruszyło, z pozycjami wszystkich ich robotów.</summary>
    public IReadOnlyList<(string Code, IReadOnlyList<MbotRobot> Robots)> TakeMoves()
    {
        lock (_lock)
        {
            var moves = new List<(string, IReadOnlyList<MbotRobot>)>();
            foreach (var b in _boards)
                if (b.Board.TakeChanges() is { } robots) moves.Add((b.Code, robots));
            return moves;
        }
    }

    /// <summary>Plansze, których układ nauczyciel zmienił od ostatniego pytania.</summary>
    public IReadOnlyList<(string Code, MbotLayoutChange Change)> TakeLayoutChanges()
    {
        lock (_lock)
        {
            var changes = new List<(string, MbotLayoutChange)>();
            foreach (var b in _boards)
                if (b.Board.TakeLayoutChange() is { } change) changes.Add((b.Code, change));
            return changes;
        }
    }

    /// <summary>Lista plansz, jeśli zmieniła się ona sama albo liczba robotów; inaczej null.</summary>
    public IReadOnlyList<MbotBoardSummary>? TakeListChange()
    {
        lock (_lock)
        {
            if (!_listChanged) return null;
            _listChanged = false;
            return List();
        }
    }

    private MbotBoardSummary Summary(Open b) =>
        new(b.Code, b.Name, b.Board.Count, b.Board.Layout.Starts.Count, b.Created, ClassOf(b)?.Name);

    // Klasa usunięta w „Zamku szyfrowym” – plansza działa dalej, bez listy.
    private DoorClass? ClassOf(Open b) => b.ClassId is { } id ? _getClass(id) : null;

    private void CheckClass(string? classId)
    {
        if (classId is not null && _getClass(classId) is null) throw new FormatException("Nie ma już takiej klasy.");
    }

    /// <summary>Podpis robota: samo imię, a gdy w klasie się powtarza – z początkiem nazwiska („Anna N.”).</summary>
    private static string BoardName(DoorClass cls, DoorStudent student)
    {
        static string First(DoorStudent s) => s.Name.Split(' ', 2)[0];
        return cls.Students.Count(s => string.Equals(First(s), First(student), StringComparison.CurrentCultureIgnoreCase)) == 1
            ? First(student) : DoorLockService.Labels(cls.Students)[student.Id];
    }

    private Open? Find(string? code) =>
        _boards.Find(b => string.Equals(b.Code, code?.Trim(), StringComparison.OrdinalIgnoreCase));

    private static string Normalize(string? name) =>
        name?.Trim() is { Length: > 0 and <= MaxNameLength } trimmed
            ? trimmed
            : throw new FormatException($"Nazwa planszy musi mieć od 1 do {MaxNameLength} znaków.");

    // Zapis atomowy (plik tymczasowy + podmiana), zanim zmieni się lista w pamięci.
    private void Save(IEnumerable<Entry> entries)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_file)!);
        var temp = _file + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(entries.ToList(), Json));
        File.Move(temp, _file, overwrite: true);
    }

    private List<Entry> Read()
    {
        if (!File.Exists(_file)) return [];
        try
        {
            var entries = JsonSerializer.Deserialize<List<Entry?>>(File.ReadAllText(_file), Json) ?? [];
            return [.. entries.OfType<Entry>().Where(e => e is { Code.Length: > 0, Name.Length: > 0 })
                .Select(e => e with { Code = e.Code.ToLowerInvariant() }).DistinctBy(e => e.Code)];
        }
        catch (JsonException)
        {
            // Uszkodzony plik odkładamy na bok – pierwsza nowa plansza nie może go nadpisać.
            File.Move(_file, _file + ".uszkodzony", overwrite: true);
            return [];
        }
    }
}

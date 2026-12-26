using System.Globalization;

namespace TeacherHelp.Session;

/// <summary>
/// Sesja zamka: klasa na jednej lekcji jednego dnia przy jednym panelu. Lesson – numer lekcji z Dzwonka ustalony przy otwarciu
/// wejścia (null – poza planem). Students – skład klasy z dnia lekcji (późniejsze zmiany klasy go nie ruszają),
/// Present – id obecnych w kolejności wejścia, Opened – ostatnie otwarcie wejścia. Ręcznie zaznaczony niczym się nie różni od tego, który wszedł kluczem.
/// Assessments – samooceny uczniów (null – nikt jeszcze nie wysłał). Room – pokój, do którego należy klasa: w nim jest historia.
/// Null tylko w sesjach sprzed podziału klas na pokoje, dopóki klasa nie dostanie swojego (<see cref="UnassignedClasses"/>).
/// </summary>
public sealed record DoorSession(string Id, string PanelId, string PanelName, string ClassId, string ClassName, DateOnly Date, int? Lesson,
    DateTime Opened, IReadOnlyList<ClassStudent> Students, IReadOnlyList<string> Present, IReadOnlyList<SelfAssessment>? Assessments = null,
    string? Room = null);

/// <summary>Sesja na liście historii. Open – wejście jest teraz otwarte dla tej sesji.</summary>
public sealed record DoorSessionSummary(string Id, DateOnly Date, int? Lesson, string ClassName, string PanelName, bool Open, int Present, int Absent);

public sealed record DoorSessionStudent(string Id, string SurnameFirst);

/// <summary>Jedna sesja z historii; obie listy „Nazwisko Imię”, alfabetycznie wg nazwiska. Self – samooceny (null – nie było).</summary>
public sealed record DoorSessionView(string Id, DateOnly Date, int? Lesson, string ClassName, string PanelName, bool Open,
    IReadOnlyList<DoorSessionStudent> Present, IReadOnlyList<DoorSessionStudent> Absent, SelfSessionView? Self = null);

public enum DoorSessionDelete { Ok, NotFound, Open }

/// <summary>
/// Sesje i historia zamka. Zamknięcie wejścia blokuje tylko drzwi: ponowne otwarcie tej samej klasy na tej samej lekcji
/// wraca do jej sesji. Każda sesja to osobny plik <c>zamek/sesje/&lt;id&gt;.json</c>, żeby wejście ucznia nie przepisywało całej historii.
/// </summary>
public sealed partial class DoorLockService
{
    private static readonly StringComparer Polish = StringComparer.Create(new("pl-PL"), true);

    /// <summary>
    /// Numer lekcji o danej godzinie: przerwa (i czas przed pierwszą lekcją) należy do następnej lekcji.
    /// Null – weekend albo po ostatniej lekcji. Te same zasady co stateAt w wwwroot/bell-core.js.
    /// </summary>
    public static int? LessonAt(DateTime local, BellSchedule schedule)
    {
        if (local.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) return null;
        var time = TimeOnly.FromDateTime(local);
        for (var i = 0; i < schedule.Lessons.Count; i++)
            if (time < TimeOnly.ParseExact(schedule.Lessons[i].End, "HH:mm", CultureInfo.InvariantCulture)) return i + 1;
        return null;
    }

    /// <summary>
    /// Porządki przy zmianie daty (co chwilę woła je <see cref="Hubs.DoorNotifier"/>): zamyka wejścia otwarte od wczoraj, kończy wczorajszą samoocenę,
    /// usuwa dawne sesje, w których nikt nie wszedł, i historię poprzedniego roku szkolnego (od 31 sierpnia).
    /// </summary>
    public void Maintain()
    {
        List<string> closed;
        bool selfEnded;
        lock (_lock)
        {
            var today = Today;
            closed = _panels.Where(p => SessionOf(p) is { } s && s.Date != today).Select(p => p.Id).ToList();
            if (closed.Count > 0)
            {
                _panels = _panels.Select(p => closed.Contains(p.Id) ? Closed(p) : p).ToList();
                foreach (var id in closed)
                {
                    _tasks.Remove(id);
                    _strikes.Remove(id);
                }
                Write(_panelsFile, _panels);
            }
            var yearEnd = new DateOnly(today.Year, 8, 31);
            if (today < yearEnd) yearEnd = yearEnd.AddYears(-1);
            foreach (var s in _sessions.Values.Where(s => s.Date < yearEnd || (s.Date < today && IsEmpty(s))).ToList())
                RemoveSession(s.Id);
            selfEnded = _self.ActiveSessionId is not null && ActiveSelf?.Date != today;
            if (selfEnded) SaveSelf(_self with { ActiveSessionId = null });
        }
        foreach (var id in closed) PanelChanged?.Invoke(id);
        if (selfEnded) SelfAssessmentChanged?.Invoke();
    }

    /// <summary>Historia pokoju od najnowszej sesji; bez sesji, w których nikt nie wszedł (np. pomyłkowo otwarta klasa).</summary>
    public IReadOnlyList<DoorSessionSummary> Sessions(string room)
    {
        lock (_lock)
            return _sessions.Values.Where(s => s.Room == room && !IsEmpty(s))
                .OrderByDescending(s => s.Date).ThenByDescending(s => s.Opened)
                .Select(s => new DoorSessionSummary(s.Id, s.Date, s.Lesson, s.ClassName, s.PanelName, IsOpen(s.Id),
                    s.Present.Count, s.Students.Count - s.Present.Count))
                .ToList();
    }

    /// <summary>Kod pokoju, w którego historii jest sesja; null, gdy nie ma sesji albo pokoju jeszcze nie wskazano.</summary>
    public string? RoomOfSession(string id)
    {
        lock (_lock) return _sessions.GetValueOrDefault(id)?.Room;
    }

    /// <summary>Historia bez pokoju: sesje klas usuniętych, zanim klasy trafiły do pokoi. Id klasy, jej ostatnia nazwa i liczba sesji.</summary>
    public IReadOnlyList<(string ClassId, string Name, int Sessions)> HistoryWithoutRoom()
    {
        lock (_lock)
            return _sessions.Values.Where(s => s.Room is null && !IsEmpty(s)).GroupBy(s => s.ClassId)
                .Select(g => (g.Key, g.MaxBy(s => s.Opened)!.ClassName, g.Count())).ToList();
    }

    /// <summary>Przypisuje do pokoju historię klasy, która jeszcze go nie miała.</summary>
    public void AssignHistory(string classId, string room)
    {
        lock (_lock)
            foreach (var s in _sessions.Values.Where(s => s.ClassId == classId && s.Room is null).ToList())
                SaveSession(s with { Room = room });
    }

    public DoorSessionView? Session(string id)
    {
        lock (_lock)
        {
            if (!_sessions.TryGetValue(id, out var s)) return null;
            var sorted = BySurname(s.Students).ToLookup(x => s.Present.Contains(x.Id), x => new DoorSessionStudent(x.Id, StudentNames.SurnameFirst(x.Name)));
            return new DoorSessionView(s.Id, s.Date, s.Lesson, s.ClassName, s.PanelName, IsOpen(id), sorted[true].ToList(), sorted[false].ToList(),
                AssessmentsOf(s).Count > 0 || _self.ActiveSessionId == id ? SelfView(s) : null);
        }
    }

    /// <summary>
    /// Ręczna zmiana obecności w sesji – trwającej albo z historii. False – nie ma sesji lub ucznia albo ma już taki stan.
    /// </summary>
    public bool SetPresent(string sessionId, string studentId, bool present)
    {
        List<string> panels;
        lock (_lock)
        {
            if (!_sessions.TryGetValue(sessionId, out var s)) return false;
            if (s.Students.All(x => x.Id != studentId) || s.Present.Contains(studentId) == present) return false;
            SaveSession(s with { Present = present ? [.. s.Present, studentId] : s.Present.Where(id => id != studentId).ToList() });
            panels = _panels.Where(p => p.SessionId == sessionId).Select(p => p.Id).ToList();
        }
        foreach (var panel in panels) PanelChanged?.Invoke(panel);
        if (panels.Count == 0) DashboardChanged?.Invoke();
        return true;
    }

    /// <summary>Usuwa sesję z historii. Trwającej nie można – najpierw trzeba zamknąć wejście.</summary>
    public DoorSessionDelete DeleteSession(string id)
    {
        lock (_lock)
        {
            if (!_sessions.ContainsKey(id)) return DoorSessionDelete.NotFound;
            if (IsOpen(id)) return DoorSessionDelete.Open;
            RemoveSession(id);
        }
        DashboardChanged?.Invoke();
        return DoorSessionDelete.Ok;
    }

    // ---------- Pomocnicze (wywołujemy pod blokadą) ----------

    private DateOnly Today => DateOnly.FromDateTime(_clock.GetLocalNow().DateTime);

    private bool IsOpen(string sessionId) => _panels.Any(p => p.SessionId == sessionId);

    private DoorSession? SessionOf(DoorPanel panel) => panel.SessionId is { } id ? _sessions.GetValueOrDefault(id) : null;

    private IReadOnlyList<string> PresentOf(DoorPanel panel) => SessionOf(panel)?.Present ?? [];

    /// <summary>Sesja klasy przy tym panelu na bieżącej lekcji: istniejąca (z aktualnym składem klasy) albo nowa.</summary>
    private DoorSession ResumeOrCreate(DoorPanel panel, RoomClass open)
    {
        var cls = open.Class;
        var today = Today;
        var lesson = LessonAt(_clock.GetLocalNow().DateTime, _schedule());
        var old = _sessions.Values.FirstOrDefault(s => s.PanelId == panel.Id && s.ClassId == cls.Id && s.Date == today && s.Lesson == lesson);
        var session = WithRoster(old is not null ? old with { Opened = Now } : new DoorSession(NewId(), panel.Id, panel.Name, cls.Id, cls.Name, today, lesson, Now, [], [], Room: open.Room), cls);
        SaveSession(session);
        return session;
    }

    /// <summary>Skład klasy w trwającej sesji idzie za zmianami klasy; usunięci z listy znikają też z obecności.</summary>
    private static DoorSession WithRoster(DoorSession s, SchoolClass cls)
    {
        var ids = cls.Students.Select(x => x.Id).ToHashSet();
        return s with { ClassName = cls.Name, Students = cls.Students, Present = s.Present.Where(ids.Contains).ToList() };
    }

    private void SaveSession(DoorSession s)
    {
        Write(SessionFile(s.Id), s);
        _sessions[s.Id] = s;
    }

    private void RemoveSession(string id)
    {
        _sessions.Remove(id);
        TryDelete(SessionFile(id));
        if (_self.ActiveSessionId == id) SaveSelf(_self with { ActiveSessionId = null });
    }

    private string SessionFile(string id) => Path.Combine(_sessionsDir, id + ".json");

    private static Dictionary<string, DoorSession> ReadSessions(string dir)
    {
        var result = new Dictionary<string, DoorSession>();
        foreach (var file in Directory.EnumerateFiles(dir, "*.json"))
            if (Read<DoorSession>(file) is { Id: not null, Students: not null, Present: not null } s && Path.GetFileNameWithoutExtension(file) == s.Id)
                result[s.Id] = s;
        return result;
    }

    private static IEnumerable<ClassStudent> BySurname(IEnumerable<ClassStudent> students) =>
        students.OrderBy(s => StudentNames.Split(s.Name).Last, Polish).ThenBy(s => StudentNames.Split(s.Name).First, Polish);
}

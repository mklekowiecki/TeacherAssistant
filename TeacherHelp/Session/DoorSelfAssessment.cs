namespace TeacherHelp.Session;

/// <summary>
/// Samoocena ucznia zapisana w sesji zamka. Name – „Nazwisko Imię” z chwili wysłania, żeby wpis nie zniknął po zmianie
/// listy klasy. BrowserId – z tej przeglądarki w tej sesji nic więcej nie można wysłać (nauczyciel go nie widzi).
/// </summary>
public sealed record SelfAssessment(string StudentId, string Name, int Grade, string Reason, string BrowserId, DateTime Sent);

/// <summary>Ustawienia samooceny: opisy ocen 1–6 (Descriptions[i] – ocena i+1, może być pusty) i sesja, w której teraz trwa.</summary>
public sealed record SelfAssessmentState(IReadOnlyList<string> Descriptions, string? ActiveSessionId);

/// <summary>
/// Strona ucznia. State: "waiting" (nie trwa), "open" (można wybrać siebie i wysłać), "sent" (ta przeglądarka już wysłała).
/// Students – obecni, którzy jeszcze nie wysłali, tylko jako „Imię N.”.
/// </summary>
public sealed record SelfStudentView(string State, string? SessionId, string? ClassName, IReadOnlyList<DoorPanelStudent> Students,
    IReadOnlyList<string> Descriptions);

public sealed record SelfAssessmentRow(string StudentId, string Name, int Grade, string Reason);

/// <summary>Wyniki jednej sesji dla nauczyciela. Missing – obecni, którzy jeszcze nie wysłali. Obie listy wg nazwiska. Room, RoomName – pokój klasy (null – nie wskazano albo usunięty).</summary>
public sealed record SelfSessionView(string Id, string ClassName, int? Lesson, string PanelName, bool Active,
    IReadOnlyList<SelfAssessmentRow> Sent, IReadOnlyList<string> Missing, string? Room = null, string? RoomName = null);

/// <summary>Sessions – dzisiejsze sesje zamka od najnowszej.</summary>
public sealed record SelfDashboard(IReadOnlyList<SelfSessionView> Sessions, IReadOnlyList<string> Descriptions);

public enum SelfSubmitStatus { Ok, NotOpen, BrowserAlreadySent, StudentAlreadySent, UnknownStudent, Invalid }

/// <summary>
/// Samoocena: obecni z sesji zamka oceniają się w skali 1–6 i piszą dlaczego, raz na sesję. Nauczyciel zaczyna i kończy ją
/// przyciskiem, niezależnie od drzwi i dzwonka; naraz trwa najwyżej jedna. Wpisy są w pliku sesji (znikają razem z nią),
/// a opisy ocen i trwająca sesja w <c>zamek/samoocena.json</c>.
/// </summary>
public sealed partial class DoorLockService
{
    public const int GradeCount = 6;
    public const int MaxDescriptionLength = 200;
    public const int MaxReasonLength = 1000;

    public static readonly IReadOnlyList<string> DefaultDescriptions =
        ["niedostateczny", "dopuszczający", "dostateczny", "dobry", "bardzo dobry", "celujący"];

    private readonly string _selfFile;
    private SelfAssessmentState _self;

    /// <summary>Zmiana samooceny: początek, koniec, nowy albo cofnięty wpis, opisy ocen.</summary>
    public event Action? SelfAssessmentChanged;

    /// <summary>
    /// Rozpoczyna (albo wznawia) samoocenę w dzisiejszej sesji. False – nie ma takiej sesji. Wyjątek
    /// <see cref="ArgumentException"/> – sesja nie jest z dziś, nikt nie jest obecny albo trwa samoocena innej sesji.
    /// </summary>
    public bool StartSelfAssessment(string sessionId)
    {
        Maintain();
        lock (_lock)
        {
            if (!_sessions.TryGetValue(sessionId, out var s)) return false;
            if (_self.ActiveSessionId == sessionId) return true;
            if (ActiveSelf is { } other)
                throw new ArgumentException($"Trwa samoocena klasy {other.ClassName}{(_directory.RoomName(other.Room) is { } room ? $" (pokój {room})" : "")} – najpierw ją zakończ.");
            if (s.Date != Today) throw new ArgumentException("Samoocenę można rozpocząć tylko w dzisiejszej sesji.");
            if (s.Present.Count == 0) throw new ArgumentException("Nikt nie jest zaznaczony jako obecny.");
            SaveSelf(_self with { ActiveSessionId = sessionId });
        }
        SelfAssessmentChanged?.Invoke();
        return true;
    }

    /// <summary>Kończy samoocenę tej sesji (wpisy zostają). False – w tej sesji nie trwa.</summary>
    public bool EndSelfAssessment(string sessionId)
    {
        lock (_lock)
        {
            if (_self.ActiveSessionId != sessionId) return false;
            SaveSelf(_self with { ActiveSessionId = null });
        }
        SelfAssessmentChanged?.Invoke();
        return true;
    }

    public SelfStudentView SelfStudentView(string? browserId)
    {
        lock (_lock)
        {
            if (ActiveSelf is not { } s) return new SelfStudentView("waiting", null, null, [], []);
            if (AssessmentsOf(s).Any(a => a.BrowserId == browserId)) return new SelfStudentView("sent", s.Id, s.ClassName, [], []);
            var labels = StudentNames.Labels(s.Students);
            var waiting = s.Students.Where(x => s.Present.Contains(x.Id) && !HasAssessment(s, x.Id))
                .Select(x => new DoorPanelStudent(x.Id, labels[x.Id])).OrderBy(x => x.Label, Polish).ToList();
            return new SelfStudentView("open", s.Id, s.ClassName, waiting, _self.Descriptions);
        }
    }

    /// <summary>
    /// Uczeń wysyła samoocenę: raz na sesję i raz z jednej przeglądarki. sessionId chroni przed wysłaniem do sesji,
    /// którą nauczyciel w międzyczasie zmienił.
    /// </summary>
    public SelfSubmitStatus SubmitSelfAssessment(string? browserId, string? sessionId, string? studentId, int grade, string? reason)
    {
        var text = (reason ?? "").ReplaceLineEndings("\n").Trim();
        lock (_lock)
        {
            if (ActiveSelf is not { } s || s.Id != sessionId) return SelfSubmitStatus.NotOpen;
            if (!IsBrowserId(browserId) || grade is < 1 or > GradeCount || text.Length is 0 or > MaxReasonLength) return SelfSubmitStatus.Invalid;
            if (AssessmentsOf(s).Any(a => a.BrowserId == browserId)) return SelfSubmitStatus.BrowserAlreadySent;
            if (s.Students.FirstOrDefault(x => x.Id == studentId) is not { } student || !s.Present.Contains(student.Id))
                return SelfSubmitStatus.UnknownStudent;
            if (HasAssessment(s, student.Id)) return SelfSubmitStatus.StudentAlreadySent;
            var entry = new SelfAssessment(student.Id, StudentNames.SurnameFirst(student.Name), grade, text, browserId!, Now);
            SaveSession(s with { Assessments = [.. AssessmentsOf(s), entry] });
        }
        SelfAssessmentChanged?.Invoke();
        return SelfSubmitStatus.Ok;
    }

    /// <summary>Nauczyciel cofa wpis (np. ktoś wybrał nie swoje imię) – imię i przeglądarka znów mogą wysłać.</summary>
    public bool UndoSelfAssessment(string sessionId, string studentId)
    {
        lock (_lock)
        {
            if (!_sessions.TryGetValue(sessionId, out var s) || !HasAssessment(s, studentId)) return false;
            SaveSession(s with { Assessments = AssessmentsOf(s).Where(a => a.StudentId != studentId).ToList() });
        }
        SelfAssessmentChanged?.Invoke();
        return true;
    }

    /// <summary>Opisy ocen 1–6 widoczne dla ucznia (pusty – sama cyfra). Wyjątek <see cref="ArgumentException"/> – złe dane.</summary>
    public void SetSelfDescriptions(IReadOnlyList<string?>? descriptions)
    {
        if (descriptions is not { Count: GradeCount }) throw new ArgumentException($"Podaj opisy ocen od 1 do {GradeCount}.");
        var clean = descriptions.Select(d => string.Join(' ', (d ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))).ToList();
        if (clean.Any(d => d.Length > MaxDescriptionLength)) throw new ArgumentException($"Opis oceny: najwyżej {MaxDescriptionLength} znaków.");
        lock (_lock) SaveSelf(_self with { Descriptions = clean });
        SelfAssessmentChanged?.Invoke();
    }

    public SelfDashboard SelfDashboard()
    {
        lock (_lock)
            return new SelfDashboard(_sessions.Values.Where(s => s.Date == Today && !IsEmpty(s)).OrderByDescending(s => s.Opened)
                .Select(SelfView).ToList(), _self.Descriptions);
    }

    // ---------- Pomocnicze (wywołujemy pod blokadą) ----------

    private DoorSession? ActiveSelf => _self.ActiveSessionId is { } id ? _sessions.GetValueOrDefault(id) : null;

    private static IReadOnlyList<SelfAssessment> AssessmentsOf(DoorSession s) => s.Assessments ?? [];

    private static bool HasAssessment(DoorSession s, string studentId) => AssessmentsOf(s).Any(a => a.StudentId == studentId);

    /// <summary>Nikt nie wszedł i nikt nic nie wysłał – taka sesja nie trafia do historii.</summary>
    private static bool IsEmpty(DoorSession s) => s.Present.Count == 0 && AssessmentsOf(s).Count == 0;

    private SelfSessionView SelfView(DoorSession s) => new(s.Id, s.ClassName, s.Lesson, s.PanelName, _self.ActiveSessionId == s.Id,
        AssessmentsOf(s).OrderBy(a => a.Name, Polish).Select(a => new SelfAssessmentRow(a.StudentId, a.Name, a.Grade, a.Reason)).ToList(),
        BySurname(s.Students).Where(x => s.Present.Contains(x.Id) && !HasAssessment(s, x.Id)).Select(x => StudentNames.SurnameFirst(x.Name)).ToList(),
        _directory.RoomName(s.Room) is null ? null : s.Room, _directory.RoomName(s.Room));

    private void SaveSelf(SelfAssessmentState state)
    {
        Write(_selfFile, state);
        _self = state;
    }

    private static SelfAssessmentState ReadSelf(string file) =>
        Read<SelfAssessmentState>(file) is { Descriptions.Count: GradeCount } s ? s : new(DefaultDescriptions, null);
}

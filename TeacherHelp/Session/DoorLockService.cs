using System.Text.Encodings.Web;
using System.Text.Json;

namespace TeacherHelp.Session;

/// <summary>
/// Ustawienia generatora zadań klasy. Topics – klucze z <see cref="DoorLockService.TopicKeys"/>;
/// MaxNumber – zakres liczb w działaniach; Decimals – ułamki dziesiętne w zadaniach i wynikach;
/// NewTaskAfterError – po błędnej odpowiedzi nowe zadanie (false – uczeń próbuje do skutku).
/// </summary>
public sealed record DoorSettings(IReadOnlyList<string> Topics, int MaxNumber, bool Decimals, bool NewTaskAfterError)
{
    public static DoorSettings Default { get; } = new(["add", "sub"], 100, false, false);
}

public sealed record DoorStudent(string Id, string Name);

/// <summary>Klasa: lista uczniów (pełne imię i nazwisko – panel pokazuje tylko „Imię N.”) i ustawienia zadań.</summary>
public sealed record DoorClass(string Id, string Name, IReadOnlyList<DoorStudent> Students, DoorSettings Settings, DateTime Modified);

/// <summary>
/// Panel przy drzwiach (tablet na ścianie). Przedstawia się losowym identyfikatorem z localStorage.
/// OpenClassId == null – wejście zamknięte („zamek nieczynny”). Present – kto już wszedł (id uczniów).
/// Message – komunikat nauczyciela na ekranie zamkniętego panelu („Dzisiaj mamy Dzień Matki!”); trwa, dopóki
/// nauczyciel go nie skasuje (zamknięcie i otwarcie wejścia go nie czyszczą).
/// </summary>
public sealed record DoorPanel(string Id, string Name, string? OpenClassId, IReadOnlyList<string> Present, DateTime? Opened,
    string? Message = null);

/// <summary>Uczeń na panelu: tylko krótka etykieta „Imię N.”.</summary>
public sealed record DoorPanelStudent(string Id, string Label);

/// <summary>
/// Stan dla panelu: czy otwarte, ustawienia zadań i lista uczniów, którzy jeszcze nie weszli.
/// Removed – nauczyciel usunął ten panel: tablet nie wraca sam na listę, tylko pokazuje „Panel usunięty”.
/// Message – komunikat na ekranie zamkniętego panelu (przy otwartym wejściu panel go chowa).
/// </summary>
public sealed record DoorPanelView(string Id, string Name, string Code, bool Open, DoorSettings? Settings, IReadOnlyList<DoorPanelStudent> Waiting,
    bool Removed = false, string? Message = null);

public sealed record DoorAttendee(string Id, string Name, string Label);

/// <summary>Panel na pulpicie nauczyciela: obecni (w kolejności wejścia), nieobecni i zadanie na ekranie panelu.</summary>
public sealed record DoorPanelDashboard(string Id, string Name, string Code, bool Online, string? ClassId, string? ClassName,
    DateTime? Opened, IReadOnlyList<DoorAttendee> Present, IReadOnlyList<DoorAttendee> Absent, DoorTask? Task = null,
    string? Message = null);

/// <summary>Zadanie, które panel pokazuje teraz („4 cm 2 mm = ? mm”), z odpowiedzią dla nauczyciela.</summary>
public sealed record DoorTask(string Text, string Answer);

public sealed record DoorDashboard(IReadOnlyList<DoorPanelDashboard> Panels, IReadOnlyList<DoorClassSummary> Classes);

public sealed record DoorClassSummary(string Id, string Name, int Students);

public enum DoorEnterStatus { Ok, Closed, UnknownStudent, AlreadyIn }

/// <summary>
/// „Zamek szyfrowy”: panel przy drzwiach losuje zadanie, uczeń po dobrej odpowiedzi wybiera swoje imię,
/// a nauczyciel widzi na pilocie, kto wszedł i kogo brakuje. Klasy i panele w <c>zamek/klasy.json</c> i <c>zamek/panele.json</c>
/// (bez bazy danych, jak zestawy szachów); obecność też trafia do panele.json, więc przetrwa restart serwera.
/// Zadania losuje i sprawdza przeglądarka panelu – to zabawa przy wejściu, nie sprawdzian.
/// </summary>
public sealed class DoorLockService
{
    public const int MaxNameLength = 60;
    public const int MaxStudents = 60;
    public const int MaxClasses = 100;
    public const int MaxPanels = 20;
    /// <summary>Ile ostatnio usuniętych paneli pamiętamy (żeby tablet po ponownym połączeniu nie wracał na listę).</summary>
    public const int MaxRemembered = 200;
    public const int MinNumber = 10;
    public const int MaxMaxNumber = 10_000;

    /// <summary>Typy zadań – muszą się zgadzać z TOPICS w wwwroot/zamek-zadania.js.</summary>
    public static readonly IReadOnlyList<string> TopicKeys = ["add", "sub", "mul", "div", "length", "mass", "time", "capacity", "money", "percent", "percentExt"];

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private readonly Lock _lock = new();
    private readonly TimeProvider _clock;
    private readonly string _classesFile;
    private readonly string _panelsFile;
    private readonly string _removedFile;
    private List<DoorClass> _classes;
    private List<DoorPanel> _panels;
    /// <summary>Id usuniętych paneli (najstarsze pierwsze) – w usuniete.json, żeby przetrwały restart serwera.</summary>
    private List<string> _removed;
    /// <summary>Połączenia SignalR paneli: connectionId → id panelu.</summary>
    private readonly Dictionary<string, string> _connections = [];
    /// <summary>Bieżące zadanie na ekranie panelu (tylko w pamięci – po restarcie panel wyśle je od nowa).</summary>
    private readonly Dictionary<string, DoorTask> _tasks = [];

    /// <summary>Zmiana stanu panelu (id panelu) – panel i pulpit nauczyciela dostają nowy widok.</summary>
    public event Action<string>? PanelChanged;
    /// <summary>Zmiana listy klas lub paneli – tylko pulpit nauczyciela.</summary>
    public event Action? DashboardChanged;
    /// <summary>Uczeń wszedł: id panelu, etykieta „Imię N.”.</summary>
    public event Action<string, string>? Entered;
    /// <summary>Panel usunięty – jego połączenia dostają „zamek nieczynny”.</summary>
    public event Action<string>? PanelRemoved;
    /// <summary>Próba kodu na panelu: id panelu, czy dobra, zadanie z odpowiedzią ucznia (do monitora nauczyciela).</summary>
    public event Action<string, bool, string>? Attempted;
    /// <summary>Anonimowy powrót (np. z toalety): kod dobry, uczeń już był na liście – bez imienia.</summary>
    public event Action<string>? Returned;
    /// <summary>Panel pokazał nowe zadanie (id panelu, zadanie) – monitor nauczyciela je wyświetla.</summary>
    public event Action<string, DoorTask>? TaskShown;
    /// <summary>Nauczyciel chce innego zadania na panelu (id panelu) – panel losuje nowe.</summary>
    public event Action<string>? NewTaskRequested;

    public const int MaxAttemptLength = 80;
    public const int MaxMessageLength = 200;
    public const int MaxMessageLines = 4;

    public string Root { get; }

    public DoorLockService(string root, TimeProvider? clock = null)
    {
        Root = Path.GetFullPath(root);
        _clock = clock ?? TimeProvider.System;
        Directory.CreateDirectory(Root);
        _classesFile = Path.Combine(Root, "klasy.json");
        _panelsFile = Path.Combine(Root, "panele.json");
        _removedFile = Path.Combine(Root, "usuniete.json");
        _classes = Read<List<DoorClass>>(_classesFile) ?? [];
        _panels = Read<List<DoorPanel>>(_panelsFile) ?? [];
        _removed = Read<List<string>>(_removedFile) ?? [];
        // Klasa mogła zniknąć z pliku – panel z nią otwarty wraca do „nieczynny”.
        _panels = _panels.Select(p => p.OpenClassId is { } c && _classes.All(k => k.Id != c) ? Closed(p) : p).ToList();
    }

    // ---------- Klasy ----------

    public IReadOnlyList<DoorClass> Classes()
    {
        lock (_lock) return _classes.OrderBy(c => c.Name, StringComparer.Create(new("pl-PL"), true)).ToList();
    }

    public DoorClass? GetClass(string id)
    {
        lock (_lock) return _classes.FirstOrDefault(c => c.Id == id);
    }

    /// <summary>
    /// Nowa klasa (id == null) albo zmiana istniejącej. Uczniowie po imieniu i nazwisku: kto zostaje na liście,
    /// zachowuje id (obecność trwającej lekcji się nie gubi). Wyjątek <see cref="ArgumentException"/> – złe dane.
    /// Null – nie ma klasy o tym id.
    /// </summary>
    public DoorClass? SaveClass(string? id, string? name, IReadOnlyList<string?>? students, DoorSettings? settings)
    {
        var cleanName = Clean(name) ?? throw new ArgumentException($"Nazwa klasy: od 1 do {MaxNameLength} znaków.");
        var names = (students ?? []).Select(Clean).OfType<string>().Distinct(StringComparer.CurrentCultureIgnoreCase).ToList();
        if (names.Count > MaxStudents) throw new ArgumentException($"Klasa może mieć najwyżej {MaxStudents} uczniów.");
        var cleanSettings = Validate(settings ?? DoorSettings.Default);
        DoorClass saved;
        lock (_lock)
        {
            var old = id is null ? null : _classes.FirstOrDefault(c => c.Id == id);
            if (id is not null && old is null) return null;
            if (old is null && _classes.Count >= MaxClasses) throw new ArgumentException($"Najwyżej {MaxClasses} klas.");
            var oldIds = (old?.Students ?? []).ToDictionary(s => s.Name, s => s.Id, StringComparer.CurrentCultureIgnoreCase);
            var list = names.Select(n => new DoorStudent(oldIds.GetValueOrDefault(n) ?? NewId(), n)).ToList();
            saved = new DoorClass(old?.Id ?? NewId(), cleanName, list, cleanSettings, Now);
            _classes = old is null ? [.. _classes, saved] : _classes.Select(c => c.Id == saved.Id ? saved : c).ToList();
            // Usunięci z listy znikają też z obecności.
            var ids = list.Select(s => s.Id).ToHashSet();
            _panels = _panels.Select(p => p.OpenClassId == saved.Id ? p with { Present = p.Present.Where(ids.Contains).ToList() } : p).ToList();
            Write(_classesFile, _classes);
            Write(_panelsFile, _panels);
        }
        DashboardChanged?.Invoke();
        foreach (var panel in PanelsWithClass(saved.Id)) PanelChanged?.Invoke(panel);
        return saved;
    }

    public bool DeleteClass(string id)
    {
        List<string> affected;
        lock (_lock)
        {
            if (_classes.RemoveAll(c => c.Id == id) == 0) return false;
            affected = _panels.Where(p => p.OpenClassId == id).Select(p => p.Id).ToList();
            _panels = _panels.Select(p => p.OpenClassId == id ? Closed(p) : p).ToList();
            Write(_classesFile, _classes);
            Write(_panelsFile, _panels);
        }
        DashboardChanged?.Invoke();
        foreach (var panel in affected) PanelChanged?.Invoke(panel);
        return true;
    }

    // ---------- Panele ----------

    /// <summary>
    /// Panel łączy się z serwerem: znany – wraca do swojego stanu, nowy – zostaje zapisany jako „Panel N”
    /// (nauczyciel nadaje mu nazwę na pilocie). Usunięty przez nauczyciela – widok z Removed (bez zapisu;
    /// tablet może podłączyć się od nowa pod nowym identyfikatorem). Null – zły identyfikator albo za dużo paneli.
    /// </summary>
    public DoorPanelView? Connect(string connectionId, string? browserId)
    {
        if (!IsBrowserId(browserId)) return null;
        lock (_lock)
        {
            if (_removed.Contains(browserId!))
                return new DoorPanelView(browserId!, "", CodeOf(browserId!), false, null, [], Removed: true);
            if (_panels.All(p => p.Id != browserId))
            {
                if (_panels.Count >= MaxPanels) return null;
                var number = 1;
                while (_panels.Any(p => p.Name == $"Panel {number}")) number++;
                _panels.Add(new DoorPanel(browserId!, $"Panel {number}", null, [], null));
                Write(_panelsFile, _panels);
            }
            _connections[connectionId] = browserId!;
        }
        DashboardChanged?.Invoke();
        return PanelView(browserId!);
    }

    public void Disconnect(string connectionId)
    {
        bool removed;
        lock (_lock) removed = _connections.Remove(connectionId);
        if (removed) DashboardChanged?.Invoke();
    }

    public string? PanelOf(string connectionId)
    {
        lock (_lock) return _connections.GetValueOrDefault(connectionId);
    }

    public IReadOnlyList<string> ConnectionsOf(string panelId)
    {
        lock (_lock) return _connections.Where(c => c.Value == panelId).Select(c => c.Key).ToList();
    }

    public DoorPanelView? PanelView(string panelId)
    {
        lock (_lock)
        {
            var panel = _panels.FirstOrDefault(p => p.Id == panelId);
            if (panel is null) return null;
            var cls = ClassOf(panel);
            if (cls is null) return new DoorPanelView(panel.Id, panel.Name, CodeOf(panel.Id), false, null, [], Message: panel.Message);
            var labels = Labels(cls.Students);
            var waiting = cls.Students.Where(s => !panel.Present.Contains(s.Id))
                .Select(s => new DoorPanelStudent(s.Id, labels[s.Id]))
                .OrderBy(s => s.Label, StringComparer.Create(new("pl-PL"), true))
                .ToList();
            return new DoorPanelView(panel.Id, panel.Name, CodeOf(panel.Id), true, cls.Settings, waiting, Message: panel.Message);
        }
    }

    public bool RenamePanel(string panelId, string? name)
    {
        var clean = Clean(name) ?? throw new ArgumentException($"Nazwa panelu: od 1 do {MaxNameLength} znaków.");
        return Update(panelId, p => p with { Name = clean });
    }

    /// <summary>
    /// Komunikat na ekranie zamkniętego panelu. Pusty tekst (albo null) kasuje komunikat. Wyjątek
    /// <see cref="ArgumentException"/> – za długi albo za dużo wierszy. False – nie ma takiego panelu.
    /// </summary>
    public bool SetMessage(string panelId, string? text)
    {
        var clean = CleanMessage(text);
        return Update(panelId, p => p with { Message = clean });
    }

    /// <summary>Spacje w wierszach skracamy, puste wiersze pomijamy; tekst bez treści to brak komunikatu.</summary>
    public static string? CleanMessage(string? text)
    {
        var lines = (text ?? "").Split('\n')
            .Select(l => string.Join(' ', l.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)))
            .Where(l => l.Length > 0).ToList();
        if (lines.Count == 0) return null;
        if (lines.Count > MaxMessageLines) throw new ArgumentException($"Komunikat: najwyżej {MaxMessageLines} wiersze.");
        var clean = string.Join('\n', lines);
        if (clean.Length > MaxMessageLength) throw new ArgumentException($"Komunikat: najwyżej {MaxMessageLength} znaków.");
        return clean;
    }

    public bool DeletePanel(string panelId)
    {
        lock (_lock)
        {
            if (_panels.RemoveAll(p => p.Id == panelId) == 0) return false;
            _tasks.Remove(panelId);
            // Połączenia tabletu przestają liczyć się jako ten panel, a jego ponowne połączenie nie przywróci go na listę.
            foreach (var c in _connections.Where(c => c.Value == panelId).Select(c => c.Key).ToList()) _connections.Remove(c);
            _removed.Remove(panelId);
            _removed.Add(panelId);
            if (_removed.Count > MaxRemembered) _removed.RemoveRange(0, _removed.Count - MaxRemembered);
            Write(_panelsFile, _panels);
            Write(_removedFile, _removed);
        }
        PanelRemoved?.Invoke(panelId);
        DashboardChanged?.Invoke();
        return true;
    }

    /// <summary>Otwiera wejście dla klasy: obecność liczy się od zera. False – nie ma panelu albo klasy.</summary>
    public bool Open(string panelId, string classId)
    {
        lock (_lock)
        {
            if (_classes.All(c => c.Id != classId)) return false;
            _tasks.Remove(panelId);
        }
        return Update(panelId, p => p with { OpenClassId = classId, Present = [], Opened = Now });
    }

    public bool Close(string panelId)
    {
        lock (_lock) _tasks.Remove(panelId);
        return Update(panelId, Closed);
    }

    /// <summary>Uczeń rozwiązał zadanie i wybrał swoje imię na panelu.</summary>
    public DoorEnterStatus Enter(string panelId, string? studentId)
    {
        string label;
        lock (_lock)
        {
            var panel = _panels.FirstOrDefault(p => p.Id == panelId);
            if (panel is null || ClassOf(panel) is not { } cls) return DoorEnterStatus.Closed;
            var student = cls.Students.FirstOrDefault(s => s.Id == studentId);
            if (student is null) return DoorEnterStatus.UnknownStudent;
            if (panel.Present.Contains(student.Id)) return DoorEnterStatus.AlreadyIn;
            _panels = _panels.Select(p => p.Id == panelId ? p with { Present = [.. p.Present, student.Id] } : p).ToList();
            Write(_panelsFile, _panels);
            label = Labels(cls.Students)[student.Id];
        }
        Entered?.Invoke(panelId, label);
        PanelChanged?.Invoke(panelId);
        return DoorEnterStatus.Ok;
    }

    /// <summary>
    /// Panel zgłasza próbę kodu (zadania sprawdza przeglądarka panelu) – monitor nauczyciela pokazuje
    /// ACCESS GRANTED / ACCESS DENIED. Nic nie jest zapisywane. False – wejście zamknięte.
    /// </summary>
    public bool Attempt(string panelId, bool ok, string? text)
    {
        var clean = Short(text);
        lock (_lock)
            if (_panels.FirstOrDefault(p => p.Id == panelId) is not { } panel || ClassOf(panel) is null) return false;
        Attempted?.Invoke(panelId, ok, clean);
        return true;
    }

    /// <summary>
    /// Panel pokazał nowe zadanie – monitor nauczyciela widzi je razem z odpowiedzią. False – wejście zamknięte.
    /// </summary>
    public bool ShowTask(string panelId, string? text, string? answer)
    {
        var task = new DoorTask(Short(text), Short(answer));
        lock (_lock)
        {
            if (_panels.FirstOrDefault(p => p.Id == panelId) is not { } panel || ClassOf(panel) is null) return false;
            _tasks[panelId] = task;
        }
        TaskShown?.Invoke(panelId, task);
        return true;
    }

    /// <summary>
    /// Nauczyciel przelosowuje zadanie z monitora (np. za trudne). Panel dostaje polecenie i pokazuje nowe zadanie,
    /// a potem zgłasza je przez <see cref="ShowTask"/>. False – nie ma takiego panelu albo wejście jest zamknięte.
    /// </summary>
    public bool NewTask(string panelId)
    {
        lock (_lock)
            if (_panels.FirstOrDefault(p => p.Id == panelId) is not { } panel || ClassOf(panel) is null) return false;
        NewTaskRequested?.Invoke(panelId);
        return true;
    }

    private static string Short(string? value)
    {
        var text = string.Join(' ', (value ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return text.Length > MaxAttemptLength ? text[..MaxAttemptLength] : text;
    }

    /// <summary>
    /// Uczeń wraca (np. z toalety): rozwiązał zadanie i stuknął „Wracam do klasy” zamiast imienia.
    /// Obecność się nie zmienia, monitor nauczyciela pokazuje anonimowe „Powrót”. False – wejście zamknięte.
    /// </summary>
    public bool Return(string panelId)
    {
        lock (_lock)
            if (_panels.FirstOrDefault(p => p.Id == panelId) is not { } panel || ClassOf(panel) is null) return false;
        Returned?.Invoke(panelId);
        return true;
    }

    /// <summary>Nauczyciel cofa wejście ucznia (np. kliknął nie swoje imię) – wraca na listę panelu.</summary>
    public bool Unmark(string panelId, string studentId)
    {
        lock (_lock)
            if (_panels.FirstOrDefault(p => p.Id == panelId) is not { } panel || !panel.Present.Contains(studentId)) return false;
        return Update(panelId, p => p with { Present = p.Present.Where(id => id != studentId).ToList() });
    }

    /// <summary>Nauczyciel zaznacza obecność ręcznie (np. uczeń wszedł z nauczycielem).</summary>
    public bool Mark(string panelId, string studentId)
    {
        lock (_lock)
        {
            if (_panels.FirstOrDefault(p => p.Id == panelId) is not { } panel || ClassOf(panel) is not { } cls) return false;
            if (cls.Students.All(s => s.Id != studentId) || panel.Present.Contains(studentId)) return false;
        }
        return Update(panelId, p => p with { Present = [.. p.Present, studentId] });
    }

    public DoorDashboard Dashboard()
    {
        lock (_lock)
        {
            var online = _connections.Values.ToHashSet();
            var panels = _panels.Select(p =>
            {
                var cls = ClassOf(p);
                if (cls is null)
                    return new DoorPanelDashboard(p.Id, p.Name, CodeOf(p.Id), online.Contains(p.Id), null, null, null, [], [],
                        Message: p.Message);
                var labels = Labels(cls.Students);
                var byId = cls.Students.ToDictionary(s => s.Id);
                var present = p.Present.Where(byId.ContainsKey)
                    .Select(id => new DoorAttendee(id, byId[id].Name, labels[id])).ToList();
                var absent = cls.Students.Where(s => !p.Present.Contains(s.Id))
                    .Select(s => new DoorAttendee(s.Id, s.Name, labels[s.Id]))
                    .OrderBy(s => s.Name, StringComparer.Create(new("pl-PL"), true)).ToList();
                return new DoorPanelDashboard(p.Id, p.Name, CodeOf(p.Id), online.Contains(p.Id), cls.Id, cls.Name, p.Opened, present, absent,
                    _tasks.GetValueOrDefault(p.Id), p.Message);
            }).ToList();
            var classes = _classes.OrderBy(c => c.Name, StringComparer.Create(new("pl-PL"), true))
                .Select(c => new DoorClassSummary(c.Id, c.Name, c.Students.Count)).ToList();
            return new DoorDashboard(panels, classes);
        }
    }

    // ---------- Pomocnicze ----------

    /// <summary>
    /// Krótkie etykiety „Imię N.” (pierwsze słowo to imię, ostatnie – nazwisko, drugie imię pomijamy) – przy dwóch
    /// takich samych dłuższy kawałek nazwiska („Ania Ko.”, „Ania Kr.”), a gdy nazwiska są identyczne – pełne nazwisko i numer.
    /// </summary>
    public static IReadOnlyDictionary<string, string> Labels(IReadOnlyList<DoorStudent> students)
    {
        var parts = students.ToDictionary(s => s.Id, s =>
        {
            var words = s.Name.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            return (First: words[0], Last: words.Length > 1 ? words[^1] : "");
        });
        string Label(string id, int letters)
        {
            var (first, last) = parts[id];
            if (last.Length == 0) return first;
            return letters >= last.Length ? $"{first} {last}" : $"{first} {last[..letters]}.";
        }
        var result = new Dictionary<string, string>();
        var lengths = students.ToDictionary(s => s.Id, _ => 1);
        // Wydłużamy skrót, dopóki etykiety się powtarzają (najwyżej do pełnego nazwiska).
        for (var round = 0; round < 40; round++)
        {
            var clashes = students.GroupBy(s => Label(s.Id, lengths[s.Id]), StringComparer.CurrentCultureIgnoreCase)
                .Where(g => g.Count() > 1).SelectMany(g => g).Where(s => lengths[s.Id] < parts[s.Id].Last.Length).ToList();
            if (clashes.Count == 0) break;
            foreach (var s in clashes) lengths[s.Id]++;
        }
        var counts = new Dictionary<string, int>(StringComparer.CurrentCultureIgnoreCase);
        foreach (var s in students)
        {
            var label = Label(s.Id, lengths[s.Id]);
            var n = counts[label] = counts.GetValueOrDefault(label) + 1;
            result[s.Id] = n == 1 ? label : $"{label} ({n})";
        }
        return result;
    }

    /// <summary>Krótki kod panelu do rozpoznania tabletu na pilocie (pierwsze 4 znaki identyfikatora).</summary>
    public static string CodeOf(string panelId) => panelId[..4].ToUpperInvariant();

    private static DoorSettings Validate(DoorSettings s)
    {
        var topics = (s.Topics ?? []).Where(TopicKeys.Contains).Distinct().ToList();
        if (topics.Count == 0) throw new ArgumentException("Wybierz co najmniej jeden rodzaj zadań.");
        if (s.MaxNumber is < MinNumber or > MaxMaxNumber)
            throw new ArgumentException($"Zakres liczb: od {MinNumber} do {MaxMaxNumber}.");
        return new DoorSettings(TopicKeys.Where(topics.Contains).ToList(), s.MaxNumber, s.Decimals, s.NewTaskAfterError);
    }

    private bool Update(string panelId, Func<DoorPanel, DoorPanel> change)
    {
        lock (_lock)
        {
            if (_panels.All(p => p.Id != panelId)) return false;
            _panels = _panels.Select(p => p.Id == panelId ? change(p) : p).ToList();
            Write(_panelsFile, _panels);
        }
        PanelChanged?.Invoke(panelId);
        DashboardChanged?.Invoke();
        return true;
    }

    private List<string> PanelsWithClass(string classId)
    {
        lock (_lock) return _panels.Where(p => p.OpenClassId == classId).Select(p => p.Id).ToList();
    }

    private DoorClass? ClassOf(DoorPanel panel) =>
        panel.OpenClassId is { } id ? _classes.FirstOrDefault(c => c.Id == id) : null;

    private static DoorPanel Closed(DoorPanel p) => p with { OpenClassId = null, Present = [], Opened = null };

    private DateTime Now => _clock.GetUtcNow().UtcDateTime;

    private static string NewId() => Guid.NewGuid().ToString("N");

    /// <summary>Identyfikator przeglądarki: 32 znaki szesnastkowe (jak w innych grach).</summary>
    public static bool IsBrowserId(string? id) => id is { Length: 32 } && id.All(Uri.IsHexDigit);

    private static string? Clean(string? value)
    {
        var text = string.Join(' ', (value ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return text.Length is > 0 and <= MaxNameLength ? text : null;
    }

    private static T? Read<T>(string file)
    {
        try
        {
            return File.Exists(file) ? JsonSerializer.Deserialize<T>(File.ReadAllText(file), Json) : default;
        }
        catch (JsonException)
        {
            return default;
        }
    }

    /// <summary>Zapis przez plik tymczasowy – przerwany zapis nie zostawia uszkodzonego JSON-a.</summary>
    private static void Write<T>(string file, T value)
    {
        var temp = file + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(value, Json));
        File.Move(temp, file, true);
    }
}

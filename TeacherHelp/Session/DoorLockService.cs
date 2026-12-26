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
/// OpenClassId == null – wejście zamknięte („zamek nieczynny”). SessionId – trwająca sesja (w niej jest obecność).
/// Komunikat nauczyciela na ekranie zamkniętego panelu: Title (duży), Message (tekst – mały pod tytułem, duży bez tytułu)
/// i Image (nazwa pliku obrazka w zamek/obrazki – obok napisu po lewej albo sam na cały ekran). Ustawiany i kasowany
/// w całości; trwa, dopóki nauczyciel go nie skasuje (zamknięcie i otwarcie wejścia go nie czyszczą).
/// </summary>
public sealed record DoorPanel(string Id, string Name, string? OpenClassId, string? SessionId, DateTime? Opened,
    string? Message = null, string? Title = null, string? Image = null);

/// <summary>Obrazek komunikatu od nauczyciela (już zmniejszony w przeglądarce): treść pliku.</summary>
public sealed record DoorImageUpload(byte[] Data);

/// <summary>Uczeń na panelu: tylko krótka etykieta „Imię N.”.</summary>
public sealed record DoorPanelStudent(string Id, string Label);

/// <summary>
/// Stan dla panelu: czy otwarte, ustawienia zadań i lista uczniów, którzy jeszcze nie weszli.
/// Title, Message, Image – komunikat na ekranie zamkniętego panelu (przy otwartym wejściu panel go chowa);
/// Image to nazwa pliku do adresu /api/door/images/{Image}.
/// LockSeconds – ile sekund jeszcze trwa kara za zbyt szybkie zgadywanie (po odświeżeniu tablet wraca do blokady).
/// </summary>
public sealed record DoorPanelView(string Id, string Name, string Code, bool Open, DoorSettings? Settings, IReadOnlyList<DoorPanelStudent> Waiting,
    string? Message = null, int LockSeconds = 0, string? Title = null, string? Image = null);

/// <summary>Uczeń na listach nauczyciela: Name – „Imię Nazwisko”, SurnameFirst – „Nazwisko Imię” (lista nieobecnych jak w dzienniku).</summary>
public sealed record DoorAttendee(string Id, string Name, string Label, string SurnameFirst);

/// <summary>
/// Panel na pulpicie nauczyciela: obecni (w kolejności wejścia), nieobecni i zadanie na ekranie panelu.
/// LockSeconds – trwająca kara za zbyt szybkie zgadywanie (nauczyciel może ją pominąć).
/// Lesson – numer lekcji sesji (null – poza planem). LastClassId – przy zamkniętym wejściu klasa z ostatniej dzisiejszej
/// sesji, podpowiadana do ponownego otwarcia.
/// </summary>
public sealed record DoorPanelDashboard(string Id, string Name, string Code, bool Online, string? ClassId, string? ClassName,
    DateTime? Opened, IReadOnlyList<DoorAttendee> Present, IReadOnlyList<DoorAttendee> Absent, DoorTask? Task = null,
    string? Message = null, int LockSeconds = 0, string? Title = null, string? Image = null, int? Lesson = null, string? LastClassId = null);

/// <summary>
/// Odpowiedź serwera na próbę kodu: Fast – zła odpowiedź szybciej niż w <see cref="DoorLockService.FastAttemptMs"/>,
/// Strikes – szybkie błędy z rzędu, LockSeconds – kara (0 – bez kary; przy pierwszym szybkim błędzie tylko ostrzeżenie).
/// </summary>
public sealed record DoorAttemptResult(bool Fast, int Strikes, int LockSeconds);

/// <summary>Zadanie, które panel pokazuje teraz („4 cm 2 mm = ? mm”), z odpowiedzią dla nauczyciela.</summary>
public sealed record DoorTask(string Text, string Answer);

public sealed record DoorDashboard(IReadOnlyList<DoorPanelDashboard> Panels, IReadOnlyList<DoorClassSummary> Classes);

public sealed record DoorClassSummary(string Id, string Name, int Students);

public enum DoorEnterStatus { Ok, Closed, UnknownStudent, AlreadyIn }

/// <summary>
/// „Zamek szyfrowy”: panel przy drzwiach losuje zadanie, uczeń po dobrej odpowiedzi wybiera swoje imię,
/// a nauczyciel widzi na pilocie, kto wszedł i kogo brakuje. Klasy i panele w <c>zamek/klasy.json</c> i <c>zamek/panele.json</c>
/// (bez bazy danych, jak zestawy szachów); obecność trafia do sesji (DoorSessions.cs), więc przetrwa restart serwera.
/// Zadania losuje i sprawdza przeglądarka panelu – to zabawa przy wejściu, nie sprawdzian.
/// </summary>
public sealed partial class DoorLockService
{
    public const int MaxNameLength = 60;
    public const int MaxStudents = 60;
    public const int MaxClasses = 100;
    public const int MaxPanels = 20;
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
    private readonly string _imagesDir;
    private readonly string _sessionsDir;
    private readonly Func<BellSchedule> _schedule;
    private readonly Dictionary<string, DoorSession> _sessions;
    private List<DoorClass> _classes;
    private List<DoorPanel> _panels;
    /// <summary>Połączenia SignalR paneli: connectionId → id panelu.</summary>
    private readonly Dictionary<string, string> _connections = [];
    /// <summary>Bieżące zadanie na ekranie panelu (tylko w pamięci – po restarcie panel wyśle je od nowa).</summary>
    private readonly Dictionary<string, DoorTask> _tasks = [];
    /// <summary>Szybkie błędy i kara na panelu (tylko w pamięci). Licznik jest panelu, bo panel nie wie, kto przy nim stoi.</summary>
    private readonly Dictionary<string, Strikes> _strikes = [];

    private sealed class Strikes
    {
        public int Count;
        public DateTime Last;
        public DateTime LockedUntil;
    }

    // ---------- Kara za zgadywanie ----------
    // Blokada ma zniechęcać do klikania na chybił trafił, a nie karać za niewiedzę: liczą się tylko złe odpowiedzi
    // szybsze niż FastAttemptMs. Pierwsza – ostrzeżenie, kolejne – kara 5, 10, 20, 40 s, najwyżej MaxLockSeconds.
    // Licznik zeruje się po wejściu (imię albo powrót), po StrikeReset bez prób (licząc od końca kary –
    // przy drzwiach stoi już ktoś inny) i gdy nauczyciel pominie karę.

    /// <summary>Zła odpowiedź szybsza niż tyle milisekund (od chwili, gdy można było odpowiadać) to zgadywanie.</summary>
    public const int FastAttemptMs = 3_000;
    public const int FirstLockSeconds = 5;
    public const int MaxLockSeconds = 60;
    public static readonly TimeSpan StrikeReset = TimeSpan.FromSeconds(30);

    /// <summary>Kara za kolejny szybki błąd: 1 – 0 (ostrzeżenie), 2 – 5 s, 3 – 10 s, 4 – 20 s, 5 – 40 s, dalej 60 s.</summary>
    public static int LockSecondsFor(int strikes) =>
        strikes < 2 ? 0 : (int)Math.Min(MaxLockSeconds, FirstLockSeconds * Math.Pow(2, strikes - 2));

    /// <summary>Zmiana stanu panelu (id panelu) – panel i pulpit nauczyciela dostają nowy widok.</summary>
    public event Action<string>? PanelChanged;
    /// <summary>Zmiana listy klas lub paneli – tylko pulpit nauczyciela.</summary>
    public event Action? DashboardChanged;
    /// <summary>Klasa zapisana albo usunięta (wtedy null) – jej lista jest też w trwających lekcjach. Parametry: id klasy, klasa.</summary>
    public event Action<string, DoorClass?>? ClassChanged;
    /// <summary>Uczeń wszedł: id panelu, etykieta „Imię N.”.</summary>
    public event Action<string, string>? Entered;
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
    public const int MaxTitleLength = 80;
    public const int MaxTitleLines = 3;
    /// <summary>Przeglądarka nauczyciela zmniejsza zdjęcie przed wysłaniem – to tylko zabezpieczenie.</summary>
    public const int MaxImageBytes = 3 * 1024 * 1024;

    public string Root { get; }

    public DoorLockService(string root, TimeProvider? clock = null, Func<BellSchedule>? schedule = null)
    {
        Root = Path.GetFullPath(root);
        _clock = clock ?? TimeProvider.System;
        _schedule = schedule ?? BellScheduleStore.DefaultSchedule;
        Directory.CreateDirectory(Root);
        _classesFile = Path.Combine(Root, "klasy.json");
        _panelsFile = Path.Combine(Root, "panele.json");
        _imagesDir = Path.Combine(Root, "obrazki");
        Directory.CreateDirectory(_imagesDir);
        _sessionsDir = Path.Combine(Root, "sesje");
        Directory.CreateDirectory(_sessionsDir);
        _sessions = ReadSessions(_sessionsDir);
        _selfFile = Path.Combine(Root, "samoocena.json");
        _self = ReadSelf(_selfFile);
        _classes = Read<List<DoorClass>>(_classesFile) ?? [];
        _panels = Read<List<DoorPanel>>(_panelsFile) ?? [];
        // Dawniej usunięte panele nie wracały na listę – teraz każdy połączony tablet wraca, więc stary plik jest zbędny.
        try { File.Delete(Path.Combine(Root, "usuniete.json")); } catch (IOException) { }
        // Klasa albo sesja mogła zniknąć z dysku – panel z nią otwarty wraca do „nieczynny”.
        _panels = _panels.Select(p => p.OpenClassId is not null && (ClassOf(p) is null || SessionOf(p) is null) ? Closed(p) : p).ToList();
        // Obrazek mógł zniknąć z dysku – komunikat zostaje bez niego; pliki bez panelu (np. po awarii zapisu) sprzątamy.
        _panels = _panels.Select(p => p.Image is { } i && !File.Exists(ImageFile(i)) ? p with { Image = null } : p).ToList();
        var used = _panels.Select(p => p.Image).OfType<string>().ToHashSet();
        foreach (var file in Directory.EnumerateFiles(_imagesDir))
            if (!used.Contains(Path.GetFileName(file))) TryDelete(file);
        Maintain();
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
        Maintain();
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
            Write(_classesFile, _classes);
            foreach (var session in _panels.Where(p => p.OpenClassId == saved.Id).Select(SessionOf).OfType<DoorSession>().ToList())
                SaveSession(WithRoster(session, saved));
        }
        DashboardChanged?.Invoke();
        foreach (var panel in PanelsWithClass(saved.Id)) PanelChanged?.Invoke(panel);
        ClassChanged?.Invoke(saved.Id, saved);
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
        ClassChanged?.Invoke(id, null);
        return true;
    }

    // ---------- Panele ----------

    /// <summary>
    /// Panel łączy się z serwerem: znany – wraca do swojego stanu, nowy – zostaje zapisany jako „Panel N”
    /// (nauczyciel nadaje mu nazwę na pilocie). Panel usunięty przez nauczyciela też wraca jako nowy „Panel N” –
    /// tablet w sieci jest zawsze na liście. Null – zły identyfikator albo za dużo paneli.
    /// </summary>
    public DoorPanelView? Connect(string connectionId, string? browserId)
    {
        if (!IsBrowserId(browserId)) return null;
        lock (_lock)
        {
            if (_panels.All(p => p.Id != browserId))
            {
                if (_panels.Count >= MaxPanels) return null;
                _panels.Add(NewPanel(browserId!));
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
            if (cls is null) return new DoorPanelView(panel.Id, panel.Name, CodeOf(panel.Id), false, null, [], Message: panel.Message,
                Title: panel.Title, Image: panel.Image);
            var labels = Labels(cls.Students);
            var entered = PresentOf(panel);
            var waiting = cls.Students.Where(s => !entered.Contains(s.Id))
                .Select(s => new DoorPanelStudent(s.Id, labels[s.Id]))
                .OrderBy(s => s.Label, StringComparer.Create(new("pl-PL"), true))
                .ToList();
            return new DoorPanelView(panel.Id, panel.Name, CodeOf(panel.Id), true, cls.Settings, waiting, Message: panel.Message,
                LockSeconds: LockLeft(panel.Id), Title: panel.Title, Image: panel.Image);
        }
    }

    public bool RenamePanel(string panelId, string? name)
    {
        var clean = Clean(name) ?? throw new ArgumentException($"Nazwa panelu: od 1 do {MaxNameLength} znaków.");
        return Update(panelId, p => p with { Name = clean });
    }

    /// <summary>Sam tekst komunikatu (bez tytułu i obrazka) – skrót do <see cref="SetMessage(string, string?, string?, DoorImageUpload?, bool)"/>.</summary>
    public bool SetMessage(string panelId, string? text) => SetMessage(panelId, null, text, null, false);

    /// <summary>
    /// Komunikat na ekranie zamkniętego panelu – ustawiany w całości: tytuł, tekst i obrazek (nowy plik albo
    /// keepImage – zostaje dotychczasowy; inaczej obrazka nie ma). Wszystko puste kasuje komunikat. Wyjątek
    /// <see cref="ArgumentException"/> – za długi tekst, za dużo wierszy albo nieobsługiwany obrazek. False – nie ma takiego panelu.
    /// </summary>
    public bool SetMessage(string panelId, string? title, string? text, DoorImageUpload? image, bool keepImage)
    {
        var cleanTitle = CleanLines(title, "Tytuł", MaxTitleLines, MaxTitleLength);
        var cleanText = CleanMessage(text);
        string? newFile = null;
        if (image is not null)
        {
            var ext = ImageExtension(image.Data) ?? throw new ArgumentException("Obrazek: obsługiwane są pliki JPEG, PNG i WebP.");
            if (image.Data.Length > MaxImageBytes) throw new ArgumentException($"Obrazek jest za duży (limit {MaxImageBytes / 1024 / 1024} MB).");
            if (!IsBrowserId(panelId)) return false;
            // Nowa losowa nazwa przy każdej zmianie – tablet nie pokaże starego obrazka z pamięci przeglądarki.
            newFile = $"{panelId}-{NewId()}.{ext}";
            File.WriteAllBytes(ImageFile(newFile), image.Data);
        }
        string? oldFile = null;
        var ok = Update(panelId, p =>
        {
            var next = newFile ?? (keepImage ? p.Image : null);
            oldFile = p.Image != next ? p.Image : null;
            return p with { Title = cleanTitle, Message = cleanText, Image = next };
        });
        if (!ok && newFile is not null) TryDelete(ImageFile(newFile));
        if (oldFile is not null) TryDelete(ImageFile(oldFile));
        return ok;
    }

    /// <summary>Spacje w wierszach skracamy, puste wiersze pomijamy; tekst bez treści to brak komunikatu.</summary>
    public static string? CleanMessage(string? text) => CleanLines(text, "Komunikat", MaxMessageLines, MaxMessageLength);

    private static string? CleanLines(string? text, string what, int maxLines, int maxLength)
    {
        var lines = (text ?? "").Split('\n')
            .Select(l => string.Join(' ', l.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)))
            .Where(l => l.Length > 0).ToList();
        if (lines.Count == 0) return null;
        if (lines.Count > maxLines) throw new ArgumentException($"{what}: najwyżej {maxLines} wiersze.");
        var clean = string.Join('\n', lines);
        if (clean.Length > maxLength) throw new ArgumentException($"{what}: najwyżej {maxLength} znaków.");
        return clean;
    }

    /// <summary>Rozszerzenie po pierwszych bajtach pliku (nie ufamy nazwie ani typowi z formularza); null – nie JPEG/PNG/WebP.</summary>
    public static string? ImageExtension(ReadOnlySpan<byte> data)
    {
        if (data.StartsWith((byte[])[0xFF, 0xD8, 0xFF])) return "jpg";
        if (data.StartsWith((byte[])[0x89, (byte)'P', (byte)'N', (byte)'G', 0x0D, 0x0A, 0x1A, 0x0A])) return "png";
        if (data.Length >= 12 && data[..4].SequenceEqual("RIFF"u8) && data[8..12].SequenceEqual("WEBP"u8)) return "webp";
        return null;
    }

    /// <summary>
    /// Obrazek komunikatu do wysłania tabletowi: ścieżka i typ, tylko gdy to bieżący obrazek któregoś panelu
    /// (nazwa jest losowa, a stare pliki znikają razem z komunikatem).
    /// </summary>
    public (string Path, string ContentType)? Image(string? name)
    {
        lock (_lock)
        {
            if (name is null || _panels.All(p => p.Image != name)) return null;
        }
        var type = Path.GetExtension(name) switch { ".jpg" => "image/jpeg", ".png" => "image/png", ".webp" => "image/webp", _ => null };
        var path = ImageFile(name);
        return type is not null && File.Exists(path) ? (path, type) : null;
    }

    private string ImageFile(string name) => Path.Combine(_imagesDir, Path.GetFileName(name));

    private static void TryDelete(string file)
    {
        try { File.Delete(file); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    /// <summary>
    /// Usuwa panel z listy. Rozłączony znika (wróci, gdy tablet znów się połączy); połączony od razu wraca
    /// jako nowy „Panel N” – zamknięty, bez nazwy, obecności i komunikatu – bo panel w sieci jest zawsze na liście.
    /// </summary>
    public bool DeletePanel(string panelId)
    {
        bool online;
        string? image;
        lock (_lock)
        {
            image = _panels.FirstOrDefault(p => p.Id == panelId)?.Image;
            if (_panels.RemoveAll(p => p.Id == panelId) == 0) return false;
            _tasks.Remove(panelId);
            _strikes.Remove(panelId);
            online = _connections.ContainsValue(panelId);
            if (online) _panels.Add(NewPanel(panelId));
            Write(_panelsFile, _panels);
        }
        if (image is not null) TryDelete(ImageFile(image));
        if (online) PanelChanged?.Invoke(panelId);
        else DashboardChanged?.Invoke();
        return true;
    }

    /// <summary>Nowy panel: zamknięty, z pierwszą wolną nazwą „Panel N”. Wywołujemy pod blokadą.</summary>
    private DoorPanel NewPanel(string id)
    {
        var number = 1;
        while (_panels.Any(p => p.Name == $"Panel {number}")) number++;
        return new DoorPanel(id, $"Panel {number}", null, null, null);
    }

    /// <summary>
    /// Otwiera wejście dla klasy: wraca do jej sesji z tej lekcji albo zaczyna nową. Wejście już otwarte dla tej klasy
    /// zostaje przy swojej sesji (także po dzwonku na kolejną lekcję). False – nie ma panelu albo klasy.
    /// </summary>
    public bool Open(string panelId, string classId)
    {
        Maintain();
        string sessionId;
        lock (_lock)
        {
            if (_classes.FirstOrDefault(c => c.Id == classId) is not { } cls) return false;
            if (_panels.FirstOrDefault(p => p.Id == panelId) is not { } panel) return false;
            if (panel.OpenClassId == classId) return true;
            _tasks.Remove(panelId);
            _strikes.Remove(panelId);
            sessionId = ResumeOrCreate(panel, cls).Id;
        }
        return Update(panelId, p => p with { OpenClassId = classId, SessionId = sessionId, Opened = Now });
    }

    /// <summary>Zamyka tylko drzwi – sesja z obecnością zostaje i wróci po ponownym otwarciu na tej samej lekcji.</summary>
    public bool Close(string panelId)
    {
        lock (_lock)
        {
            _tasks.Remove(panelId);
            _strikes.Remove(panelId);
        }
        return Update(panelId, Closed);
    }

    /// <summary>Uczeń rozwiązał zadanie i wybrał swoje imię na panelu.</summary>
    public DoorEnterStatus Enter(string panelId, string? studentId)
    {
        Maintain();
        string label;
        lock (_lock)
        {
            var panel = _panels.FirstOrDefault(p => p.Id == panelId);
            if (panel is null || ClassOf(panel) is not { } cls || SessionOf(panel) is not { } session) return DoorEnterStatus.Closed;
            var student = cls.Students.FirstOrDefault(s => s.Id == studentId);
            if (student is null) return DoorEnterStatus.UnknownStudent;
            _strikes.Remove(panelId); // uczeń wchodzi – następny zaczyna od zera
            if (session.Present.Contains(student.Id)) return DoorEnterStatus.AlreadyIn;
            SaveSession(session with { Present = [.. session.Present, student.Id] });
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
    public bool Attempt(string panelId, bool ok, string? text) => Attempt(panelId, ok, text, int.MaxValue) is not null;

    /// <summary>
    /// Próba kodu z czasem namysłu (ms od chwili, gdy można było odpowiadać). Szybkie złe odpowiedzi podnoszą
    /// licznik i karę (<see cref="LockSecondsFor"/>). Próba w trakcie kary jest pomijana (panel nie powinien jej wysłać).
    /// Null – wejście zamknięte.
    /// </summary>
    public DoorAttemptResult? Attempt(string panelId, bool ok, string? text, int thinkMs)
    {
        var clean = Short(text);
        DoorAttemptResult result;
        bool locked;
        lock (_lock)
        {
            if (_panels.FirstOrDefault(p => p.Id == panelId) is not { } panel || ClassOf(panel) is null) return null;
            var now = Now;
            if (!_strikes.TryGetValue(panelId, out var s)) _strikes[panelId] = s = new Strikes();
            if (s.LockedUntil > now) return new DoorAttemptResult(false, s.Count, SecondsLeft(s.LockedUntil, now));
            // 30 s spokoju (licząc od ostatniej próby albo końca kary) – przy drzwiach jest już nowa osoba.
            if (now - (s.Last > s.LockedUntil ? s.Last : s.LockedUntil) >= StrikeReset) s.Count = 0;
            s.Last = now;
            var fast = !ok && thinkMs < FastAttemptMs;
            var seconds = 0;
            if (fast)
            {
                s.Count++;
                seconds = LockSecondsFor(s.Count);
                if (seconds > 0) s.LockedUntil = now.AddSeconds(seconds);
            }
            locked = seconds > 0;
            result = new DoorAttemptResult(fast, s.Count, seconds);
        }
        Attempted?.Invoke(panelId, ok, clean);
        if (locked) DashboardChanged?.Invoke();
        return result;
    }

    /// <summary>
    /// Nauczyciel pomija karę (z pilota albo monitora): blokada znika, a licznik szybkich błędów wraca do zera.
    /// False – nie ma takiego panelu.
    /// </summary>
    public bool Unlock(string panelId)
    {
        lock (_lock)
        {
            if (_panels.All(p => p.Id != panelId)) return false;
            _strikes.Remove(panelId);
        }
        PanelChanged?.Invoke(panelId);
        return true;
    }

    private static int SecondsLeft(DateTime until, DateTime now) =>
        until > now ? (int)Math.Ceiling((until - now).TotalSeconds) : 0;

    /// <summary>Pozostała kara panelu w sekundach. Wywołujemy pod blokadą.</summary>
    private int LockLeft(string panelId) =>
        _strikes.TryGetValue(panelId, out var s) ? SecondsLeft(s.LockedUntil, Now) : 0;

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
        {
            if (_panels.FirstOrDefault(p => p.Id == panelId) is not { } panel || ClassOf(panel) is null) return false;
            _strikes.Remove(panelId);
        }
        Returned?.Invoke(panelId);
        return true;
    }

    /// <summary>Nauczyciel cofa wejście ucznia (np. kliknął nie swoje imię) – wraca na listę panelu.</summary>
    public bool Unmark(string panelId, string studentId) => OpenSession(panelId) is { } id && SetPresent(id, studentId, false);

    /// <summary>Nauczyciel zaznacza obecność ręcznie (np. uczeń wszedł z nauczycielem).</summary>
    public bool Mark(string panelId, string studentId) => OpenSession(panelId) is { } id && SetPresent(id, studentId, true);

    private string? OpenSession(string panelId)
    {
        lock (_lock) return _panels.FirstOrDefault(p => p.Id == panelId)?.SessionId;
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
                        Message: p.Message, Title: p.Title, Image: p.Image,
                        LastClassId: _sessions.Values.Where(s => s.PanelId == p.Id && s.Date == Today).MaxBy(s => s.Opened)?.ClassId);
                var labels = Labels(cls.Students);
                var byId = cls.Students.ToDictionary(s => s.Id);
                var entered = PresentOf(p);
                var present = entered.Where(byId.ContainsKey)
                    .Select(id => new DoorAttendee(id, byId[id].Name, labels[id], SurnameFirst(byId[id].Name))).ToList();
                var absent = BySurname(cls.Students.Where(s => !entered.Contains(s.Id)))
                    .Select(s => new DoorAttendee(s.Id, s.Name, labels[s.Id], SurnameFirst(s.Name))).ToList();
                return new DoorPanelDashboard(p.Id, p.Name, CodeOf(p.Id), online.Contains(p.Id), cls.Id, cls.Name, p.Opened, present, absent,
                    _tasks.GetValueOrDefault(p.Id), p.Message, LockLeft(p.Id), p.Title, p.Image, SessionOf(p)?.Lesson);
            }).ToList();
            var classes = _classes.OrderBy(c => c.Name, StringComparer.Create(new("pl-PL"), true))
                .Select(c => new DoorClassSummary(c.Id, c.Name, c.Students.Count)).ToList();
            return new DoorDashboard(panels, classes);
        }
    }

    // ---------- Pomocnicze ----------

    /// <summary>„Jan Maria Kowalski” → (Kowalski, „Jan Maria”): nazwisko to ostatnie słowo; samo jedno słowo liczy się jako nazwisko.</summary>
    private static (string Last, string First) SplitName(string name)
    {
        var words = name.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return (words[^1], string.Join(' ', words[..^1]));
    }

    private static string SurnameFirst(string name)
    {
        var (last, first) = SplitName(name);
        return first.Length == 0 ? last : $"{last} {first}";
    }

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

    private static DoorPanel Closed(DoorPanel p) => p with { OpenClassId = null, SessionId = null, Opened = null };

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

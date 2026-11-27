using System.Text;
using System.Text.Json.Serialization;

namespace TeacherHelp.Session;

/// <summary>
/// Status zadania u ucznia. New → (uczeń zgłasza) Submitted → (nauczyciel) Approved albo NeedsWork (z komentarzem).
/// Zadanie bez wymaganego zatwierdzenia po zgłoszeniu od razu jest Approved. Kolejne zadanie odsłania się po Approved.
/// </summary>
[JsonConverter(typeof(JsonStringEnumConverter<WorkStatus>))]
public enum WorkStatus { New, Submitted, NeedsWork, Approved }

/// <summary>
/// Description: treść zadania dla wszystkich jako HTML (z edytora nauczyciela). GroupDescriptions: warianty treści
/// dla grup A/B/C (uczeń widzi treść wspólną i wariant swojej grupy). Klienci przepuszczają HTML przez RichText.sanitize.
/// </summary>
/// RequiresApproval: zgłoszenie ucznia czeka na zatwierdzenie nauczyciela (inaczej od razu jest zatwierdzone).
/// Hidden: zadanie ukryte przed całą klasą – uczeń nie dostaje o nim nic, a w łańcuchu blokad jest pomijane.
public sealed record TaskItem(int Number, string? Title, string? Description = null, IReadOnlyDictionary<string, string>? GroupDescriptions = null,
    bool RequiresApproval = false, bool Hidden = false)
{
    /// <summary>Wszystkie fragmenty treści (wspólna i warianty) – np. do szukania obrazków.</summary>
    public IEnumerable<string?> AllDescriptions() => GroupDescriptions is null ? [Description] : [Description, .. GroupDescriptions.Values];
}

/// <summary>
/// Plik udostępniony przez nauczyciela. TaskNumber == null oznacza materiał ogólny dla całej lekcji.
/// Categories: grupy (A/B/C), które widzą plik; pusta lista = wszyscy uczniowie.
/// Uczeń dostaje pliki zawsze z pustą listą – nie może po niej poznać swojej grupy.
/// </summary>
public sealed record SharedFile(string Id, string Name, long Size, int? TaskNumber, IReadOnlyList<string> Categories)
{
    public SharedFile(string id, string name, long size, int? taskNumber) : this(id, name, size, taskNumber, []) { }
}

/// <summary>
/// GroupDescription: wariant treści dla grupy ucznia (bez nazwy grupy – uczeń nie powinien jej poznać).
/// Locked: poprzednie zadanie nie jest jeszcze zatwierdzone – bez treści i plików (serwer ich nie wysyła).
/// ResultText/ResultImages: ostatnie zgłoszenie (puste po „do poprawy” – uczeń zaczyna od nowa).
/// Comment: komentarz nauczyciela przy „do poprawy” (zostaje widoczny do zatwierdzenia).
/// </summary>
public sealed record StudentTaskView(int Number, string? Title, bool Done, IReadOnlyList<SharedFile> Files, string? Description = null,
    string? GroupDescription = null, WorkStatus Status = WorkStatus.New, bool Locked = false, bool RequiresApproval = false,
    string? Comment = null, string? ResultText = null, IReadOnlyList<string>? ResultImages = null, bool CanWithdraw = false);

/// <summary>Postęp ucznia w zadaniu dla nauczyciela: ostatnie zgłoszenie (tekst, Id obrazków), komentarz, odsłonięcie.</summary>
public sealed record StudentTaskRow(int Number, WorkStatus Status, bool Locked, string? Text, IReadOnlyList<string> Images,
    string? Comment, DateTime? SubmittedAt, bool Unlocked);

/// <summary>Uczeń bez otwartej przeglądarki (zamknął ją, wznowienie sesji z CSV), do wybrania na ekranie logowania.</summary>
public sealed record StudentChoice(string Id, string Name);

/// <summary>
/// Co widzi uczeń. State: "waiting" (brak sesji), "login" (sesja trwa, uczeń niezalogowany), "active".
/// Disconnected – tylko w stanie "login": uczniowie sesji, za których nikt jeszcze nie wrócił.
/// RosterOnly – nauczyciel wczytał listę klasy: uczeń tylko wybiera siebie z listy, nie wpisuje imienia.
/// </summary>
public sealed record StudentView(
    string State,
    string? Name,
    IReadOnlyList<StudentTaskView> Tasks,
    IReadOnlyList<SharedFile> Files,
    IReadOnlyList<StudentChoice> Disconnected,
    bool RosterOnly = false,
    HandView? MyHand = null,
    bool HelpVisible = false,
    IReadOnlyList<HandView>? Hands = null);

/// <summary>
/// Prośba o pomoc (podniesiona ręka). TaskNumber: pierwsze niezatwierdzone zadanie (null = wszystkie zatwierdzone).
/// WaitingSeconds: ile uczeń już czeka – klient odlicza dalej od chwili odebrania (bez porównywania zegarów).
/// </summary>
public sealed record HandView(string StudentId, string Name, int? TaskNumber, int WaitingSeconds);

/// <summary>Wynik „Idę pomóc”: Error = komunikat dla pomocnika; przy sukcesie połączenia proszącego i imię pomocnika.</summary>
public sealed record HelpResult(string? Error, IReadOnlyList<string> AskerConnections, string? HelperName = null);

/// <summary>
/// Connected == false: uczeń jest w sesji, ale nie ma otwartej przeglądarki (zamknął ją albo jest z importu CSV).
/// Category: grupa A/B/C albo null (uczeń widzi tylko pliki dla wszystkich).
/// </summary>
/// Done: zadania zatwierdzone. Progress: status każdego zadania (w kolejności zadań).
public sealed record StudentRow(string Id, string FirstName, string LastName, string Name, bool Connected, IReadOnlyList<int> Done, string? Category = null,
    IReadOnlyList<StudentTaskRow>? Progress = null);

/// <summary>DoneCount: zatwierdzone; PendingCount: zgłoszone, czekają na nauczyciela.</summary>
public sealed record TaskStat(int Number, int DoneCount, int Percent, int PendingCount = 0);

public sealed record Dashboard(
    long Version,
    bool Active,
    IReadOnlyList<TaskItem> Tasks,
    IReadOnlyList<StudentRow> Students,
    IReadOnlyList<TaskStat> Stats,
    IReadOnlyList<SharedFile> Files,
    bool RosterOnly = false,
    LessonInfo? Lesson = null,
    IReadOnlyList<HandView>? Hands = null,
    bool HelpVisible = true,
    bool Started = false);

/// <summary>RosterOnly: wczytano listę klasy, więc nie można dopisać się ręcznie – tylko wybrać siebie z listy.</summary>
public enum JoinStatus { Ok, NoSession, InvalidName, NameTaken, NotAvailable, RosterOnly }

/// <summary>Wynik wczytania listy klasy: ilu uczniów dopisano, a ilu już było w sesji (dostali tylko kategorię).</summary>
public sealed record RosterResult(int Added, int Matched);

public sealed record JoinResult(JoinStatus Status, string? Token = null);

/// <summary>
/// Stan jednej lekcji w pamięci (trwały zapis robi <see cref="LessonAutoSaver"/>). Wszystkie operacje są thread-safe;
/// po każdej zmianie wywoływane jest zdarzenie <see cref="Changed"/> (poza blokadą).
/// </summary>
public sealed class SessionService
{
    public const int MaxNameLength = 40;
    public const int MaxTitleLength = 100;
    public const int MaxTasks = 200;
    public const int MaxFileNameLength = 120;

    private sealed class Student(string id, string? token, string firstName, string lastName)
    {
        public string Id { get; } = id;
        /// <summary>Null = nikt jeszcze nie wrócił za tego ucznia (np. po imporcie CSV) albo nauczyciel go odłączył.</summary>
        public string? Token { get; set; } = token;
        /// <summary>Otwarte połączenia (karty przeglądarki) ucznia. Puste = uczeń rozłączony, można go wybrać z listy.</summary>
        public HashSet<string> Connections { get; } = [];
        public bool Online => Connections.Count > 0;
        /// <summary>Uczniowie z listy klasy mają całe „Dane ucznia” w FirstName i puste LastName (nie dzielimy napisu).</summary>
        public string FirstName { get; set; } = firstName;
        public string LastName { get; set; } = lastName;
        public string Name => $"{FirstName} {LastName}".Trim();
        public Dictionary<int, Progress> Tasks { get; } = [];
        public string? Category { get; set; }
        /// <summary>Prośba o pomoc (null = ręka opuszczona). Tylko w pamięci – nie trafia do zapisu lekcji.</summary>
        public DateTime? HandRaisedAt { get; set; }

        public Progress Get(int number) => Tasks.TryGetValue(number, out var p) ? p : Tasks[number] = new Progress();
        public WorkStatus StatusOf(int number) => Tasks.TryGetValue(number, out var p) ? p.Status : WorkStatus.New;
        public bool Approved(int number) => StatusOf(number) == WorkStatus.Approved;
        public IReadOnlyList<int> Done => Tasks.Where(t => t.Value.Status == WorkStatus.Approved).Select(t => t.Key).Order().ToList();
    }

    /// <summary>Stan zadania u ucznia. Text/Images – tylko ostatnie zgłoszenie.</summary>
    private sealed class Progress
    {
        public WorkStatus Status { get; set; }
        /// <summary>Status sprzed zgłoszenia – do niego wraca uczeń, gdy cofnie zgłoszenie.</summary>
        public WorkStatus Reopened { get; set; }
        public string? Text { get; set; }
        public List<string> Images { get; set; } = [];
        public string? Comment { get; set; }
        public DateTime? SubmittedAt { get; set; }
        /// <summary>Nauczyciel odsłonił zadanie, choć poprzednie nie jest zatwierdzone.</summary>
        public bool Unlocked { get; set; }
        /// <summary>Zatwierdzone samo (zadanie bez zatwierdzania) – uczeń może je cofnąć.</summary>
        public bool AutoApproved { get; set; }
        /// <summary>Zgłoszenie odrzucone („do poprawy”) – uczeń go już nie widzi, nauczyciel tak.</summary>
        public bool Rejected { get; set; }
    }

    public const int MaxResultLength = 5000;
    public const int MaxCommentLength = 1000;
    public const int MaxResultImages = 3;
    /// <summary>Limit obrazków wysłanych przez jednego ucznia w lekcji (też tych niezgłoszonych) – ochrona dysku.</summary>
    public const int MaxUploadedResultImages = 50;

    /// <summary>Grupy, do których nauczyciel może przypisać uczniów i pliki.</summary>
    public static readonly IReadOnlyList<string> Categories = ["A", "B", "C"];

    private readonly Lock _lock = new();
    private readonly List<TaskItem> _tasks = [];
    // Kolejność wstawiania = kolejność dołączania uczniów (Dictionary jej nie gwarantuje przy usuwaniu).
    private readonly List<Student> _students = [];
    private readonly List<SharedFile> _files = [];
    /// <summary>Obrazki wklejone do opisów zadań: Id → typ (image/png…). Zawartość leży w <see cref="FileStorage"/>.</summary>
    private readonly Dictionary<string, string> _images = [];
    /// <summary>Obrazki z rezultatów uczniów: Id → (Id ucznia, typ). Widzi je tylko ten uczeń i nauczyciel.</summary>
    private readonly Dictionary<string, (string StudentId, string Type)> _resultImages = [];
    private bool _active;
    /// <summary>Wczytano listę klasy: uczniowie tylko wybierają siebie z listy (inaczej ktoś mógłby obejść podział na grupy).</summary>
    private bool _rosterOnly;
    /// <summary>Klasa, temat i data – null w lekcji bez opisu (wtedy nie ma autozapisu).</summary>
    private LessonInfo? _lesson;
    private long _version;
    /// <summary>Klasa widzi prośby o pomoc (i może kliknąć „Idę pomóc”); inaczej widzi je tylko nauczyciel.</summary>
    private bool _helpVisible = true;
    /// <summary>
    /// Zmiany rąk liczone osobno: dashboard dostaje <c>_version + _helpVersion</c> (suma też rośnie), a zapis lekcji
    /// tylko <c>_version</c> – rączki nie są zapisywane, więc nie powinny wywoływać autozapisu.
    /// </summary>
    private long _helpVersion;

    /// <summary>Zegar do liczenia czasu oczekiwania (w testach można go podmienić).</summary>
    public Func<DateTime> Now { get; set; } = () => DateTime.UtcNow;

    public event Action? Changed;

    public bool IsActive
    {
        get { lock (_lock) return _active; }
    }

    /// <summary>Nazwa zapisu trwającej lekcji (null, gdy nie ma sesji albo lekcja nie ma opisu).</summary>
    public string? CurrentSaveName
    {
        get { lock (_lock) return _active ? _lesson?.SaveName : null; }
    }

    /// <summary>Opis trwającej lekcji (null, gdy nie ma sesji albo lekcja nie ma opisu) – na liście pokoi.</summary>
    public LessonInfo? CurrentLesson
    {
        get { lock (_lock) return _active ? _lesson : null; }
    }

    public bool Start(int taskCount, LessonInfo? lesson = null, bool requireApproval = false, bool helpVisible = true)
    {
        if (taskCount < 1 || taskCount > MaxTasks) throw new ArgumentOutOfRangeException(nameof(taskCount));
        lock (_lock)
        {
            if (_active) return false;
            _active = true;
            _rosterOnly = false;
            _helpVisible = helpVisible;
            _lesson = lesson;
            _tasks.Clear();
            _students.Clear();
            _files.Clear();
            _images.Clear();
            _resultImages.Clear();
            for (var i = 1; i <= taskCount; i++) _tasks.Add(new TaskItem(i, null, RequiresApproval: requireApproval));
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <param name="beforeClear">Dostaje ostatni stan lekcji (pod blokadą, więc żadna zmiana ucznia nie przepadnie) – do końcowego zapisu.</param>
    public bool End(Action<LessonSnapshot>? beforeClear = null)
    {
        lock (_lock)
        {
            if (!_active) return false;
            if (beforeClear is not null && Snapshot() is { } last) beforeClear(last);
            _active = false;
            _rosterOnly = false;
            _helpVisible = true;
            _lesson = null;
            _tasks.Clear();
            _students.Clear();
            _files.Clear();
            _images.Clear();
            _resultImages.Clear();
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    public TaskItem? AddTask(string? title, bool requiresApproval = false)
    {
        TaskItem task;
        lock (_lock)
        {
            if (!_active || _tasks.Count >= MaxTasks) return null;
            task = new TaskItem(_tasks.Count + 1, NormalizeTitle(title), RequiresApproval: requiresApproval);
            _tasks.Add(task);
            _version++;
        }
        Changed?.Invoke();
        return task;
    }

    /// <summary>
    /// Lekcja się zaczęła: ktoś z uczniów coś zgłosił, dostał ocenę albo nauczyciel odsłonił mu zadanie.
    /// Do tej chwili nauczyciel może zmieniać kolejność zadań (<see cref="MoveTask"/>).
    /// </summary>
    private bool Started() => _students.Any(s => s.Tasks.Values.Any(p =>
        p.Status != WorkStatus.New || p.Unlocked || p.Rejected || p.SubmittedAt is not null || p.Text is not null || p.Images.Count > 0));

    /// <summary>
    /// Przenosi zadanie <paramref name="from"/> na miejsce <paramref name="to"/> (numery od 1) i numeruje zadania od nowa.
    /// Pliki zadań idą razem z nimi. Tylko przed rozpoczęciem lekcji – false, gdy uczniowie już pracują albo zły numer.
    /// </summary>
    public bool MoveTask(int from, int to)
    {
        lock (_lock)
        {
            if (!_active || Started() || from < 1 || from > _tasks.Count || to < 1 || to > _tasks.Count) return false;
            if (from == to) return true;
            var order = _tasks.ToList();
            var moved = order[from - 1];
            order.RemoveAt(from - 1);
            order.Insert(to - 1, moved);
            // stary numer → nowy numer
            var map = order.Select((t, i) => (t.Number, New: i + 1)).ToDictionary(x => x.Number, x => x.New);
            _tasks.Clear();
            _tasks.AddRange(order.Select(t => t with { Number = map[t.Number] }));
            for (var i = 0; i < _files.Count; i++)
                if (_files[i].TaskNumber is { } n && map.TryGetValue(n, out var renumbered)) _files[i] = _files[i] with { TaskNumber = renumbered };
            foreach (var student in _students)
            {
                var progress = student.Tasks.ToList();
                student.Tasks.Clear();
                foreach (var (n, p) in progress)
                    if (map.TryGetValue(n, out var renumbered)) student.Tasks[renumbered] = p;
            }
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <summary>
    /// Ukrywa zadanie przed całą klasą albo je odkrywa – w dowolnym momencie lekcji. Praca uczniów przy zadaniu zostaje
    /// (nauczyciel ją widzi, liczy się w statystykach), a po odkryciu uczeń widzi ją znowu.
    /// </summary>
    public bool SetTaskHidden(int number, bool hidden)
    {
        lock (_lock)
        {
            if (!_active || number < 1 || number > _tasks.Count) return false;
            if (_tasks[number - 1].Hidden == hidden) return true;
            _tasks[number - 1] = _tasks[number - 1] with { Hidden = hidden };
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    private bool IsHidden(int number) => number >= 1 && number <= _tasks.Count && _tasks[number - 1].Hidden;

    public bool RenameTask(int number, string? title)
    {
        lock (_lock)
        {
            if (!_active || number < 1 || number > _tasks.Count) return false;
            _tasks[number - 1] = _tasks[number - 1] with { Title = NormalizeTitle(title) };
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <summary>
    /// Tytuł i treść zadania z panelu edycji: treść wspólna i warianty dla grup (klucz A/B/C → HTML; pusty wariant = brak).
    /// <see cref="FormatException"/>, gdy treść jest za długa albo grupa nieznana.
    /// </summary>
    /// <param name="requiresApproval">Null = bez zmiany. Wyłączenie zatwierdza zgłoszenia, które czekały na nauczyciela.</param>
    /// <param name="hidden">Null = bez zmiany (zob. <see cref="SetTaskHidden"/>).</param>
    public bool UpdateTask(int number, string? title, string? description, IReadOnlyDictionary<string, string?>? groupDescriptions = null,
        bool? requiresApproval = null, bool? hidden = null)
    {
        var html = NormalizeDescription(description);
        var groups = NormalizeGroupDescriptions(groupDescriptions);
        lock (_lock)
        {
            if (!_active || number < 1 || number > _tasks.Count) return false;
            var task = _tasks[number - 1];
            var approval = requiresApproval ?? task.RequiresApproval;
            _tasks[number - 1] = task with
            {
                Title = NormalizeTitle(title), Description = html, GroupDescriptions = groups, RequiresApproval = approval,
                Hidden = hidden ?? task.Hidden,
            };
            if (!approval)
                foreach (var student in _students)
                    if (student.Tasks.TryGetValue(number, out var p) && p.Status == WorkStatus.Submitted)
                        (p.Status, p.AutoApproved) = (WorkStatus.Approved, true);
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <summary>Typy obrazków, które przyjmujemy (bez SVG – mógłby zawierać skrypt).</summary>
    public static readonly IReadOnlyList<string> ImageTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"];

    /// <summary>Rejestruje obrazek do opisów (zawartość zapisana już pod <paramref name="id"/>). False, gdy brak sesji lub zły typ.</summary>
    public bool AddImage(string id, string contentType)
    {
        if (!IsFileId(id) || !ImageTypes.Contains(contentType)) return false;
        lock (_lock)
        {
            if (!_active) return false;
            _images[id] = contentType;
        }
        return true; // obrazek bez odwołania w opisie nic nie zmienia – zapis nastąpi przy zapisaniu opisu
    }

    /// <summary>Typ obrazka trwającej lekcji (null, gdy nie ma takiego). Id są losowe, więc obrazek widzi każdy, kto zna adres.</summary>
    public string? GetImageType(string id)
    {
        lock (_lock) return _active && _images.TryGetValue(id, out var type) ? type : null;
    }

    /// <summary>Id obrazków, do których odwołują się opisy zadań (<c>api/images/{id}</c>).</summary>
    private static HashSet<string> ReferencedImages(IEnumerable<string?> descriptions) =>
        descriptions.Where(d => d is not null)
            .SelectMany(d => ImageReference.Matches(d!).Select(m => m.Groups[1].Value))
            .ToHashSet();

    private static readonly System.Text.RegularExpressions.Regex ImageReference =
        new(@"api/images/([0-9a-f]{32})", System.Text.RegularExpressions.RegexOptions.Compiled);

    /// <summary>Rejestruje plik (zapisany już przez wywołującego pod <paramref name="id"/>). Null, gdy brak sesji lub zadania.</summary>
    /// <param name="categories">Grupy, które zobaczą plik (A/B/C); puste lub null = wszyscy. Nieznana grupa = null.</param>
    public SharedFile? AddFile(string id, string? name, long size, int? taskNumber, IEnumerable<string?>? categories = null)
    {
        var groups = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var c in categories ?? [])
        {
            if (string.IsNullOrWhiteSpace(c)) continue;
            if (NormalizeCategory(c) is not { } g) return null;
            groups.Add(g);
        }
        // Wszystkie trzy grupy to to samo co „dla wszystkich” – a taki plik zobaczy też uczeń bez grupy.
        if (groups.Count == Categories.Count) groups.Clear();

        SharedFile file;
        lock (_lock)
        {
            if (!_active || taskNumber is < 1 || taskNumber > _tasks.Count) return null;
            file = new SharedFile(id, NormalizeFileName(name), size, taskNumber, groups.ToList());
            _files.Add(file);
            _version++;
        }
        Changed?.Invoke();
        return file;
    }

    public bool RemoveFile(string id)
    {
        lock (_lock)
        {
            if (_files.RemoveAll(f => f.Id == id) == 0) return false;
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <summary>Plik dla nauczyciela (bez sprawdzania grup).</summary>
    public SharedFile? GetFile(string id)
    {
        lock (_lock) return _active ? _files.FirstOrDefault(f => f.Id == id) : null;
    }

    /// <summary>Plik dla ucznia o danym tokenie – tylko jeśli uczeń jest w sesji i plik jest dla jego grupy.</summary>
    public SharedFile? GetFileForStudent(string id, string? token)
    {
        lock (_lock)
        {
            if (!_active || FindByToken(token) is not { } student) return null;
            return _files.FirstOrDefault(f => f.Id == id && Visible(f, student)
                && (f.TaskNumber is not { } n || !IsHidden(n) && !IsLocked(student, n)));
        }
    }

    private static bool Visible(SharedFile file, Student student) =>
        file.Categories.Count == 0 || student.Category is { } c && file.Categories.Contains(c);

    /// <summary>Nauczyciel zmienia grupę ucznia (null = bez grupy). False, gdy nie ma ucznia albo grupa jest nieznana.</summary>
    public bool SetCategory(string id, string? category)
    {
        var normalized = NormalizeCategory(category);
        if (normalized is null && !string.IsNullOrWhiteSpace(category)) return false;
        lock (_lock)
        {
            if (!_active || _students.FirstOrDefault(s => s.Id == id) is not { } student) return false;
            student.Category = normalized;
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <summary>
    /// Wczytuje listę klasy (CSV: dane ucznia; kategoria). Uczniowie już obecni w sesji dostają kategorię
    /// (dopasowanie po słowach bez względu na kolejność i wielkość liter, więc „Kowalski Jan” = „Jan Kowalski”),
    /// pozostali są dopisani jako rozłączeni – wybiorą siebie z listy. Od tej chwili nie można dopisać się ręcznie.
    /// Null, gdy brak sesji; <see cref="FormatException"/> z opisem dla nauczyciela, gdy plik jest błędny.
    /// </summary>
    public RosterResult? LoadRoster(string csv)
    {
        var roster = ParseRoster(csv);
        int added = 0, matched = 0;
        lock (_lock)
        {
            if (!_active) return null;
            var taken = new HashSet<Student>();
            foreach (var (name, category) in roster)
            {
                var existing = _students.FirstOrDefault(s => !taken.Contains(s) && SameName(s.Name, name));
                if (existing is null)
                {
                    _students.Add(existing = new Student(NewId(), null, name, ""));
                    added++;
                }
                else
                {
                    (existing.FirstName, existing.LastName) = (name, "");
                    matched++;
                }
                existing.Category = category;
                taken.Add(existing);
            }
            _rosterOnly = true;
            _version++;
        }
        Changed?.Invoke();
        return new RosterResult(added, matched);
    }

    private static List<(string Name, string? Category)> ParseRoster(string csv)
    {
        csv = csv.TrimStart('﻿');
        var firstLine = csv.Split('\n', 2)[0];
        var separator = firstLine.Contains(';') ? ';' : firstLine.Contains('\t') ? '\t' : ',';
        var records = ParseCsv(csv, separator).Where(r => r.Any(f => f.Trim().Length > 0)).ToList();
        // Nagłówek („Dane ucznia;Kategoria”) jest opcjonalny: rozpoznajemy go po tym, że w drugiej kolumnie nie ma grupy.
        if (records.Count > 0 && (records[0][0].Trim().Equals("Dane ucznia", StringComparison.OrdinalIgnoreCase)
            || NormalizeCategory(records[0].ElementAtOrDefault(1)) is null && records[0].ElementAtOrDefault(1)?.Trim() is { Length: > 1 }))
            records.RemoveAt(0);
        if (records.Count == 0) throw new FormatException("Lista uczniów jest pusta.");

        var result = new List<(string Name, string? Category)>();
        foreach (var record in records)
        {
            var raw = Unescape(record[0].Trim());
            var name = NormalizeName(raw)
                ?? throw new FormatException(raw.Length == 0
                    ? "Wiersz bez danych ucznia (pierwsza kolumna jest pusta)."
                    : $"„{raw[..Math.Min(raw.Length, 50)]}” – za długie dane ucznia (maksymalnie {MaxNameLength} znaków).");
            var rawCategory = record.ElementAtOrDefault(1)?.Trim() ?? "";
            var category = NormalizeCategory(rawCategory);
            if (category is null && rawCategory.Length > 0)
                throw new FormatException($"„{name}”: nieznana kategoria „{rawCategory}” (dozwolone: {string.Join(", ", Categories)}).");
            if (result.Any(r => SameName(r.Name, name)))
                throw new FormatException($"Uczeń „{name}” występuje na liście więcej niż raz.");
            result.Add((name, category));
        }
        return result;
    }

    /// <summary>Te same słowa bez względu na kolejność i wielkość liter („Kowalski Jan” = „jan kowalski”).</summary>
    private static bool SameName(string a, string b)
    {
        static string Key(string n) => string.Join(' ', n.ToLowerInvariant().Split(' ', StringSplitOptions.RemoveEmptyEntries).Order(StringComparer.Ordinal));
        return Key(a) == Key(b);
    }

    private static string? NormalizeCategory(string? category)
    {
        var c = category?.Trim().ToUpperInvariant();
        return c is not null && Categories.Contains(c) ? c : null;
    }

    /// <summary>
    /// Dołącza ucznia po imieniu i nazwisku (unikalne w sesji, bez rozróżniania wielkości liter).
    /// Jeśli taki uczeń jest w sesji, ale rozłączony (zamknął przeglądarkę, import CSV), uczeń wraca do niego razem z postępem.
    /// </summary>
    public JoinResult Join(string? firstName, string? lastName, string connectionId)
    {
        var first = NormalizeName(firstName);
        var last = NormalizeName(lastName);
        if (first is null || last is null) return new JoinResult(JoinStatus.InvalidName);

        string token;
        lock (_lock)
        {
            if (!_active) return new JoinResult(JoinStatus.NoSession);
            if (_rosterOnly) return new JoinResult(JoinStatus.RosterOnly);
            var name = $"{first} {last}";
            var existing = _students.FirstOrDefault(s => string.Equals(s.Name, name, StringComparison.OrdinalIgnoreCase));
            if (existing is { Online: true }) return new JoinResult(JoinStatus.NameTaken);
            if (existing is null) _students.Add(existing = new Student(NewId(), null, first, last));
            token = TakeOver(existing, connectionId);
            _version++;
        }
        Changed?.Invoke();
        return new JoinResult(JoinStatus.Ok, token);
    }

    /// <summary>
    /// Uczeń wybiera siebie z listy rozłączonych. Dostaje nowy token – stary (np. w zamkniętej przeglądarce) przestaje działać.
    /// NotAvailable, gdy uczeń jest połączony albo nie ma go w sesji.
    /// </summary>
    public JoinResult Claim(string? studentId, string connectionId)
    {
        string token;
        lock (_lock)
        {
            if (!_active) return new JoinResult(JoinStatus.NoSession);
            var student = _students.FirstOrDefault(s => s.Id == studentId);
            if (student is not { Online: false }) return new JoinResult(JoinStatus.NotAvailable);
            token = TakeOver(student, connectionId);
            _version++;
        }
        Changed?.Invoke();
        return new JoinResult(JoinStatus.Ok, token);
    }

    /// <summary>
    /// Nauczyciel odłącza ucznia od przeglądarki (np. komputer się zepsuł albo ktoś wybrał złą osobę z listy).
    /// Postęp zostaje, a uczeń pojawia się na liście do wybrania.
    /// </summary>
    public bool DisconnectStudent(string id)
    {
        lock (_lock)
        {
            var student = _students.FirstOrDefault(s => s.Id == id);
            if (student is null || student.Token is null && !student.Online) return false;
            student.Token = null;
            student.Connections.Clear();
            student.HandRaisedAt = null; // za ucznia może wrócić ktoś inny
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <summary>
    /// Wiąże połączenie przeglądarki z uczniem o danym tokenie (wołane przy każdym pobraniu widoku,
    /// więc także po odświeżeniu strony i po wznowieniu połączenia).
    /// </summary>
    public void Connect(string connectionId, string? token)
    {
        lock (_lock)
        {
            var student = FindByToken(token);
            if (student is null || !student.Connections.Add(connectionId) || student.Connections.Count > 1) return;
            _version++; // uczeń właśnie wrócił
        }
        Changed?.Invoke();
    }

    /// <summary>Połączenie zamknięte (zamknięta karta, odświeżenie, utrata sieci). Bez połączeń uczeń trafia na listę do wybrania.</summary>
    public void Disconnect(string connectionId)
    {
        lock (_lock)
        {
            var student = _students.FirstOrDefault(s => s.Connections.Remove(connectionId));
            if (student is null || student.Online) return;
            _version++;
        }
        Changed?.Invoke();
    }

    private string TakeOver(Student student, string connectionId)
    {
        foreach (var other in _students) other.Connections.Remove(connectionId);
        student.Token = NewId();
        student.Connections.Clear();
        student.Connections.Add(connectionId);
        return student.Token;
    }

    /// <summary>
    /// Zadanie zablokowane: poprzednie widoczne zadanie nie jest zatwierdzone, a nauczyciel tego nie odsłonił ani nie zatwierdził.
    /// Ukryte zadania wypadają z łańcucha; pierwsze widoczne zawsze widać.
    /// </summary>
    private bool IsLocked(Student student, int number)
    {
        if (student.Tasks.TryGetValue(number, out var p) && (p.Unlocked || p.Status == WorkStatus.Approved)) return false;
        var previous = number - 1;
        while (previous >= 1 && IsHidden(previous)) previous--;
        return previous >= 1 && !student.Approved(previous);
    }

    /// <summary>
    /// Uczeń zgłasza zadanie jako zakończone, z opcjonalnym tekstem i obrazkami (wysłanymi wcześniej przez <see cref="AddResultImage"/>).
    /// Zadanie bez zatwierdzania od razu jest zatwierdzone. Null = OK, inaczej komunikat dla ucznia.
    /// </summary>
    public string? Submit(string? token, int number, string? text, IEnumerable<string?>? images)
    {
        var t = text?.Trim();
        if (string.IsNullOrEmpty(t)) t = null;
        if (t?.Length > MaxResultLength) return $"Odpowiedź jest za długa (maksymalnie {MaxResultLength} znaków).";
        var ids = (images ?? []).Where(i => !string.IsNullOrEmpty(i)).Select(i => i!).Distinct().ToList();
        if (ids.Count > MaxResultImages) return $"Możesz dołączyć najwyżej {MaxResultImages} obrazki.";
        lock (_lock)
        {
            var student = FindByToken(token);
            if (!_active || student is null || number < 1 || number > _tasks.Count || IsHidden(number)) return "Nie ma takiego zadania.";
            if (IsLocked(student, number)) return "To zadanie jest jeszcze zablokowane.";
            if (ids.Any(id => !_resultImages.TryGetValue(id, out var owner) || owner.StudentId != student.Id))
                return "Nie udało się dołączyć obrazka – wklej go jeszcze raz.";
            var p = student.Get(number);
            if (p.Status is WorkStatus.Submitted or WorkStatus.Approved) return "To zadanie jest już zgłoszone.";
            var auto = !_tasks[number - 1].RequiresApproval;
            p.Reopened = p.Status;
            p.Status = auto ? WorkStatus.Approved : WorkStatus.Submitted;
            p.AutoApproved = auto;
            p.Rejected = false;
            p.Text = t;
            p.Images = ids;
            p.SubmittedAt = DateTime.UtcNow;
            _version++;
        }
        Changed?.Invoke();
        return null;
    }

    /// <summary>Uczeń cofa zgłoszenie, którego nauczyciel jeszcze nie rozpatrzył (albo zatwierdzone samo). Treść zostaje do poprawienia.</summary>
    public bool Withdraw(string? token, int number)
    {
        lock (_lock)
        {
            var student = FindByToken(token);
            if (!_active || student is null || IsHidden(number) || !student.Tasks.TryGetValue(number, out var p) || !CanWithdraw(p)) return false;
            p.Status = p.Reopened;
            p.AutoApproved = false;
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    private static bool CanWithdraw(Progress p) => p.Status == WorkStatus.Submitted || p.Status == WorkStatus.Approved && p.AutoApproved;

    /// <summary>Nauczyciel zatwierdza zadanie – także bez zgłoszenia (uczeń utknął). Odsłania następne zadanie.</summary>
    public bool Approve(string studentId, int number) => Teacher(studentId, number, p =>
    {
        if (p.Status == WorkStatus.Approved && !p.AutoApproved) return false;
        p.Status = WorkStatus.Approved;
        p.AutoApproved = false;
        p.Comment = null;
        return true;
    });

    /// <summary>Nauczyciel odsyła zgłoszenie do poprawy z komentarzem. <see cref="FormatException"/>, gdy komentarz jest pusty lub za długi.</summary>
    public bool Reject(string studentId, int number, string? comment)
    {
        var c = comment?.Trim();
        if (string.IsNullOrEmpty(c)) throw new FormatException("Napisz uczniowi, co ma poprawić.");
        if (c.Length > MaxCommentLength) throw new FormatException($"Komentarz może mieć maksymalnie {MaxCommentLength} znaków.");
        return Teacher(studentId, number, p =>
        {
            if (p.Status is not (WorkStatus.Submitted or WorkStatus.Approved)) return false;
            p.Status = WorkStatus.NeedsWork;
            p.AutoApproved = false;
            p.Rejected = true;
            p.Comment = c;
            return true;
        });
    }

    /// <summary>Nauczyciel odsłania uczniowi zadanie, choć poprzednie nie jest zatwierdzone (status poprzedniego się nie zmienia).</summary>
    public bool Unlock(string studentId, int number) => Teacher(studentId, number, p =>
    {
        if (p.Unlocked) return false;
        p.Unlocked = true;
        return true;
    });

    private bool Teacher(string studentId, int number, Func<Progress, bool> change)
    {
        lock (_lock)
        {
            if (!_active || number < 1 || number > _tasks.Count || _students.FirstOrDefault(s => s.Id == studentId) is not { } student) return false;
            if (!change(student.Get(number))) return false;
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <summary>
    /// Rejestruje obrazek rezultatu ucznia (zawartość zapisana już pod <paramref name="id"/>).
    /// False, gdy uczeń jest nieznany, typ niedozwolony albo uczeń wysłał już za dużo obrazków.
    /// </summary>
    public bool AddResultImage(string? token, string id, string contentType)
    {
        if (!IsFileId(id) || !ImageTypes.Contains(contentType)) return false;
        lock (_lock)
        {
            if (!_active || FindByToken(token) is not { } student) return false;
            if (_resultImages.Values.Count(v => v.StudentId == student.Id) >= MaxUploadedResultImages) return false;
            _resultImages[id] = (student.Id, contentType);
        }
        return true; // bez zgłoszenia obrazek nic nie zmienia
    }

    /// <summary>Czy uczeń o tym tokenie może jeszcze wysłać obrazek (żeby nie zapisywać na dysk pliku, który i tak odrzucimy).</summary>
    public bool CanAddResultImage(string? token)
    {
        lock (_lock)
            return _active && FindByToken(token) is { } student
                && _resultImages.Values.Count(v => v.StudentId == student.Id) < MaxUploadedResultImages;
    }

    /// <summary>Typ obrazka rezultatu dla nauczyciela (<paramref name="teacher"/>) albo dla ucznia, który go wysłał; inaczej null.</summary>
    public string? GetResultImageType(string id, string? token, bool teacher)
    {
        lock (_lock)
        {
            if (!_active || !_resultImages.TryGetValue(id, out var image)) return null;
            return teacher || FindByToken(token)?.Id == image.StudentId ? image.Type : null;
        }
    }

    public const string HelpHidden = "Nauczyciel wyłączył prośby o pomoc widoczne dla klasy.";

    /// <summary>Uczeń podnosi rękę. False, gdy nie ma ucznia albo ręka już jest podniesiona.</summary>
    public bool RaiseHand(string? token) => Hand(() => FindByToken(token), raise: true);

    /// <summary>Uczeń opuszcza swoją rękę.</summary>
    public bool LowerHand(string? token) => Hand(() => FindByToken(token), raise: false);

    /// <summary>Nauczyciel opuszcza rękę ucznia (podszedł albo prośba jest nieaktualna).</summary>
    public bool LowerHandByTeacher(string studentId) => Hand(() => _students.FirstOrDefault(s => s.Id == studentId), raise: false);

    private bool Hand(Func<Student?> find, bool raise)
    {
        lock (_lock)
        {
            if (!_active || find() is not { } student || student.HandRaisedAt.HasValue == raise) return false;
            student.HandRaisedAt = raise ? Now() : null;
            _helpVersion++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <summary>
    /// „Idę pomóc”: uczeń o tokenie <paramref name="token"/> idzie do ucznia <paramref name="studentId"/>.
    /// Prośba znika od razu, więc drugi pomocnik dostanie komunikat. Pomagać może tylko uczeń bez własnej podniesionej ręki
    /// i tylko wtedy, gdy klasa widzi prośby.
    /// </summary>
    public HelpResult HelpWith(string? token, string? studentId)
    {
        HelpResult result;
        lock (_lock)
        {
            var helper = FindByToken(token);
            if (!_active || helper is null) return new HelpResult("Ta lekcja już się skończyła.", []);
            if (!_helpVisible) return new HelpResult(HelpHidden, []);
            var asker = _students.FirstOrDefault(s => s.Id == studentId);
            if (asker == helper) return new HelpResult("Nie możesz pomóc samemu sobie.", []);
            if (helper.HandRaisedAt.HasValue) return new HelpResult("Najpierw opuść swoją rękę – dopiero wtedy możesz pomagać innym.", []);
            if (asker is not { HandRaisedAt: not null })
                return new HelpResult("Ta prośba jest już nieaktualna – ktoś inny idzie z pomocą albo została wycofana.", []);
            asker.HandRaisedAt = null;
            _helpVersion++;
            result = new HelpResult(null, asker.Connections.ToList(), helper.Name);
        }
        Changed?.Invoke();
        return result;
    }

    /// <summary>Nauczyciel włącza lub wyłącza widoczność próśb o pomoc dla klasy (działa od razu).</summary>
    public bool SetHelpVisible(bool visible)
    {
        lock (_lock)
        {
            if (!_active) return false;
            if (_helpVisible == visible) return true;
            _helpVisible = visible;
            _helpVersion++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <summary>Pierwsze widoczne niezatwierdzone zadanie ucznia (null = wszystkie zatwierdzone) – przy nim zwykle utknął.</summary>
    private int? CurrentTask(Student student) =>
        _tasks.FirstOrDefault(t => !t.Hidden && !student.Approved(t.Number))?.Number;

    private HandView ToHand(Student s, DateTime now) =>
        new(s.Id, s.Name, CurrentTask(s), (int)Math.Max(0, (now - s.HandRaisedAt!.Value).TotalSeconds));

    /// <summary>Podniesione ręce, od najdłużej czekającego.</summary>
    private List<HandView> Hands(DateTime now) =>
        _students.Where(s => s.HandRaisedAt.HasValue).OrderBy(s => s.HandRaisedAt).Select(s => ToHand(s, now)).ToList();

    public bool RemoveStudent(string id)
    {
        lock (_lock)
        {
            if (_students.RemoveAll(s => s.Id == id) == 0) return false;
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    public StudentView GetStudentView(string? token)
    {
        lock (_lock)
        {
            if (!_active) return new StudentView("waiting", null, [], [], []);
            var student = FindByToken(token);
            if (student is null)
            {
                var disconnected = _students.Where(s => !s.Online)
                    .Select(s => new StudentChoice(s.Id, s.Name))
                    .OrderBy(c => c.Name, StringComparer.CurrentCultureIgnoreCase)
                    .ToList();
                return new StudentView("login", null, [], [], disconnected, _rosterOnly);
            }
            // Grup plików nie wysyłamy – uczeń nie powinien po nich poznać swojej grupy.
            var files = _files.Where(f => Visible(f, student)).Select(f => f with { Categories = [] }).ToList();
            // Ukrytych zadań uczeń nie dostaje wcale – numery pozostałych zostają jak u nauczyciela.
            var tasks = _tasks.Where(t => !t.Hidden).Select(t =>
            {
                var p = student.Tasks.GetValueOrDefault(t.Number);
                var status = p?.Status ?? WorkStatus.New;
                var comment = status == WorkStatus.Approved ? null : p?.Comment;
                if (IsLocked(student, t.Number))
                    return new StudentTaskView(t.Number, t.Title, false, [], Status: status, Locked: true, RequiresApproval: t.RequiresApproval, Comment: comment);
                // Odrzucone zgłoszenie uczeń zaczyna od nowa – nie wysyłamy mu poprzedniej odpowiedzi.
                var showResult = p is { Rejected: false };
                return new StudentTaskView(
                    t.Number, t.Title, status == WorkStatus.Approved,
                    files.Where(f => f.TaskNumber == t.Number).ToList(), t.Description,
                    student.Category is { } c && t.GroupDescriptions?.GetValueOrDefault(c) is { } variant ? variant : null,
                    status, false, t.RequiresApproval, comment,
                    showResult ? p!.Text : null, showResult ? p!.Images.ToList() : [], p is not null && CanWithdraw(p));
            }).ToList();
            var now = Now();
            var myHand = student.HandRaisedAt.HasValue ? ToHand(student, now) : null;
            // Przy wyłączonej widoczności nie wysyłamy cudzych próśb wcale (nie tylko ich nie pokazujemy).
            var hands = _helpVisible ? Hands(now).Where(h => h.StudentId != student.Id).ToList() : [];
            return new StudentView("active", student.Name, tasks, files.Where(f => f.TaskNumber is null).ToList(), [], _rosterOnly,
                myHand, _helpVisible, hands);
        }
    }

    public Dashboard GetDashboard()
    {
        lock (_lock)
        {
            var students = _students.Select(s => new StudentRow(s.Id, s.FirstName, s.LastName, s.Name, s.Online, s.Done, s.Category,
                _tasks.Select(t => s.Tasks.GetValueOrDefault(t.Number) is { } p
                    ? new StudentTaskRow(t.Number, p.Status, IsLocked(s, t.Number), p.Text, p.Images.ToList(), p.Comment, p.SubmittedAt, p.Unlocked)
                    : new StudentTaskRow(t.Number, WorkStatus.New, IsLocked(s, t.Number), null, [], null, null, false)).ToList())).ToList();
            var stats = _tasks.Select(t =>
            {
                var done = _students.Count(s => s.Approved(t.Number));
                var percent = _students.Count == 0 ? 0 : (int)Math.Round(100.0 * done / _students.Count);
                return new TaskStat(t.Number, done, percent, _students.Count(s => s.StatusOf(t.Number) == WorkStatus.Submitted));
            }).ToList();
            return new Dashboard(_version + _helpVersion, _active, _tasks.ToList(), students, stats, _files.ToList(), _rosterOnly,
                _active ? _lesson : null, Hands(Now()), _helpVisible, Started());
        }
    }

    /// <summary>
    /// CSV dla polskiego Excela: separator „;”, UTF-8 z BOM (dodawanym przy zapisie).
    /// Ten sam plik można potem wczytać przez <see cref="Import"/>, żeby wrócić do sesji.
    /// </summary>
    public string ExportCsv()
    {
        var dashboard = GetDashboard();
        // Kolumna „Kategoria” tylko przy podziale na grupy – stare eksporty i lekcje bez grup wyglądają jak dawniej.
        var withCategory = dashboard.RosterOnly || dashboard.Students.Any(s => s.Category is not null);
        var sb = new StringBuilder();
        sb.Append("Imię;Nazwisko");
        if (withCategory) sb.Append(";Kategoria");
        foreach (var t in dashboard.Tasks)
            sb.Append(';').Append(CsvField(t.Title is null ? $"Zadanie {t.Number}" : $"{t.Number}. {t.Title}"));
        sb.AppendLine();

        foreach (var s in dashboard.Students)
        {
            sb.Append(CsvField(s.FirstName)).Append(';').Append(CsvField(s.LastName));
            if (withCategory) sb.Append(';').Append(s.Category);
            foreach (var t in dashboard.Tasks) sb.Append(';').Append(s.Done.Contains(t.Number) ? "x" : "");
            sb.AppendLine();
        }

        sb.Append("Procent;");
        if (withCategory) sb.Append(';');
        foreach (var st in dashboard.Stats) sb.Append(';').Append(st.Percent).Append('%');
        sb.AppendLine();
        return sb.ToString();
    }

    /// <summary>
    /// Wznawia sesję z pliku wyeksportowanego przez <see cref="ExportCsv"/> (zadania z tytułami, uczniowie i ich postęp).
    /// Wszyscy uczniowie są rozłączeni – każdy wybiera siebie z listy albo wpisuje to samo imię i nazwisko.
    /// Zwraca false, gdy sesja już trwa; <see cref="FormatException"/> z opisem dla nauczyciela, gdy plik jest błędny.
    /// Pliki dla uczniów nie są w CSV, więc trzeba je udostępnić ponownie.
    /// </summary>
    public bool Import(string csv, LessonInfo? lesson = null)
    {
        var (tasks, students, rosterOnly) = ParseImport(csv);
        lock (_lock)
        {
            if (_active) return false;
            _active = true;
            _rosterOnly = rosterOnly;
            _helpVisible = true;
            _lesson = lesson;
            _tasks.Clear();
            _tasks.AddRange(tasks);
            _students.Clear();
            _students.AddRange(students);
            _files.Clear();
            _images.Clear();
            _resultImages.Clear();
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <summary>Stan trwającej lekcji do zapisu; null, gdy nie ma sesji albo lekcja nie ma opisu (klasy i tematu).</summary>
    public LessonSnapshot? Snapshot()
    {
        lock (_lock)
        {
            if (!_active || _lesson is not { } lesson) return null;
            var state = new LessonState(
                LessonState.CurrentFormat, lesson.ClassName, lesson.Topic, lesson.Date, _rosterOnly,
                _tasks.Select(t => new LessonStateTask(t.Number, t.Title, t.Description, t.GroupDescriptions, t.RequiresApproval, t.Hidden)).ToList(),
                _students.Select(s => new LessonStateStudent(s.FirstName, s.LastName, s.Category, s.Done,
                    s.Tasks.Where(t => t.Key <= _tasks.Count).OrderBy(t => t.Key).Select(t => new LessonStateProgress(
                        t.Key, t.Value.Status, t.Value.Reopened, t.Value.Text, t.Value.Images.ToList(), t.Value.Comment,
                        t.Value.SubmittedAt, t.Value.Unlocked, t.Value.AutoApproved, t.Value.Rejected)).ToList())).ToList(),
                _files.Select(f => new LessonStateFile(f.Id, f.Name, f.Size, f.TaskNumber, f.Categories)).ToList(),
                // Tylko obrazki użyte w opisach – usunięte z opisu znikają z zapisu.
                ReferencedImages(_tasks.SelectMany(t => t.AllDescriptions())) is var used
                    ? _images.Where(i => used.Contains(i.Key)).Select(i => new LessonStateImage(i.Key, i.Value)).ToList()
                    : [],
                // Tylko obrazki z ostatnich zgłoszeń.
                _students.SelectMany(s => s.Tasks.Values.SelectMany(p => p.Images)).ToHashSet() is var submitted
                    ? _resultImages.Where(i => submitted.Contains(i.Key)).Select(i => new LessonStateImage(i.Key, i.Value.Type)).ToList()
                    : []);
            return new LessonSnapshot(_version, state, ExportCsv()); // Lock jest rekurencyjny
        }
    }

    /// <summary>
    /// Odtwarza lekcję z zapisu (<c>lekcja.json</c>). Uczniowie są rozłączeni – wybiorą siebie z listy.
    /// False, gdy sesja już trwa; <see cref="FormatException"/> z opisem, gdy zapis jest błędny.
    /// Zawartość plików musi już leżeć w <see cref="FileStorage"/> pod ich Id – kopiuje ją wywołujący.
    /// </summary>
    public bool Restore(LessonState state)
    {
        var lesson = LessonInfo.Create(state.ClassName, state.Topic, state.Date);
        if (state.Tasks.Count < 1) throw new FormatException("W zapisie nie ma żadnych zadań.");
        if (state.Tasks.Count > MaxTasks) throw new FormatException($"Za dużo zadań (maksymalnie {MaxTasks}).");
        // Numery nadajemy po kolei – liczy się kolejność zadań w pliku.
        var tasks = state.Tasks.Select((t, i) => new TaskItem(i + 1, NormalizeTitle(t?.Title), NormalizeDescription(t?.Description),
            NormalizeGroupDescriptions(t?.GroupDescriptions?.ToDictionary(g => g.Key, g => (string?)g.Value)), t?.RequiresApproval ?? false,
            t?.Hidden ?? false)).ToList();
        var resultTypes = new Dictionary<string, string>();
        foreach (var image in state.ResultImages ?? [])
            if (image is not null && IsFileId(image.Id) && ImageTypes.Contains(image.ContentType)) resultTypes[image.Id] = image.ContentType;
        var resultImages = new Dictionary<string, (string StudentId, string Type)>();
        var images = new Dictionary<string, string>();
        foreach (var image in state.Images ?? [])
            if (image is not null && IsFileId(image.Id) && ImageTypes.Contains(image.ContentType)) images[image.Id] = image.ContentType;

        var students = new List<Student>();
        foreach (var s in state.Students)
        {
            var first = NormalizeName(s?.FirstName)
                ?? throw new FormatException($"Uczeń bez imienia lub z za długim imieniem (maksymalnie {MaxNameLength} znaków).");
            var student = new Student(NewId(), null, first, NormalizeName(s!.LastName) ?? "");
            if (students.Any(o => string.Equals(o.Name, student.Name, StringComparison.OrdinalIgnoreCase)))
                throw new FormatException($"Uczeń „{student.Name}” występuje w zapisie więcej niż raz.");
            student.Category = NormalizeCategory(s.Category);
            if (student.Category is null && !string.IsNullOrWhiteSpace(s.Category))
                throw new FormatException($"„{student.Name}”: nieznana kategoria „{s.Category}”.");
            if (s.Progress is { } progress)
                foreach (var p in progress)
                {
                    if (p is null || p.Number < 1 || p.Number > tasks.Count || student.Tasks.ContainsKey(p.Number)) continue;
                    var text = p.Text?.Trim() is { Length: > 0 } t ? t[..Math.Min(t.Length, MaxResultLength)] : null;
                    var comment = p.Comment?.Trim() is { Length: > 0 } c ? c[..Math.Min(c.Length, MaxCommentLength)] : null;
                    var submitted = (p.Images ?? []).Where(id => id is not null && resultTypes.ContainsKey(id)).Distinct().Take(MaxResultImages).ToList();
                    foreach (var id in submitted) resultImages[id] = (student.Id, resultTypes[id]);
                    student.Tasks[p.Number] = new Progress
                    {
                        Status = p.Status,
                        Reopened = p.Reopened is WorkStatus.New or WorkStatus.NeedsWork ? p.Reopened : WorkStatus.New,
                        Text = text, Images = submitted, Comment = comment, SubmittedAt = p.SubmittedAt,
                        Unlocked = p.Unlocked, AutoApproved = p.AutoApproved, Rejected = p.Rejected,
                    };
                }
            else // zapis sprzed statusów: „zrobione” = zatwierdzone
                foreach (var n in s.Done ?? [])
                    if (n >= 1 && n <= tasks.Count) student.Get(n).Status = WorkStatus.Approved;
            students.Add(student);
        }

        var files = new List<SharedFile>();
        foreach (var f in state.Files ?? [])
        {
            if (f is null || !IsFileId(f.Id) || files.Any(o => o.Id == f.Id))
                throw new FormatException("Nieprawidłowy identyfikator pliku w zapisie.");
            if (f.TaskNumber is < 1 || f.TaskNumber > tasks.Count)
                throw new FormatException($"Plik „{f.Name}” jest przypisany do nieistniejącego zadania.");
            var groups = new SortedSet<string>(StringComparer.Ordinal);
            foreach (var c in f.Categories ?? [])
                groups.Add(NormalizeCategory(c) ?? throw new FormatException($"Plik „{f.Name}”: nieznana grupa „{c}”."));
            files.Add(new SharedFile(f.Id, NormalizeFileName(f.Name), f.Size, f.TaskNumber, groups.ToList()));
        }

        lock (_lock)
        {
            if (_active) return false;
            _active = true;
            _rosterOnly = state.RosterOnly;
            _helpVisible = true;
            _lesson = lesson;
            _tasks.Clear();
            _tasks.AddRange(tasks);
            _students.Clear();
            _students.AddRange(students);
            _files.Clear();
            _files.AddRange(files);
            _images.Clear();
            _resultImages.Clear();
            foreach (var (id, type) in images) _images[id] = type;
            foreach (var (id, owner) in resultImages) _resultImages[id] = owner;
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    private static (List<TaskItem> Tasks, List<Student> Students, bool RosterOnly) ParseImport(string csv)
    {
        csv = csv.TrimStart('\uFEFF');
        // Polski Excel zapisuje „;”, ale po zapisaniu w innych ustawieniach regionalnych może być „,” lub tabulator.
        var separator = new[] { ';', ',', '\t' }.FirstOrDefault(c => csv.StartsWith("Imię" + c) || csv.StartsWith("Uczeń" + c));
        if (separator == default)
            throw new FormatException("To nie jest plik wyeksportowany z Teacher Help (pierwsza kolumna powinna nazywać się „Imię”).");

        var records = ParseCsv(csv, separator).Where(r => r.Any(f => f.Trim().Length > 0)).ToList();
        var header = records[0];
        while (header.Count > 0 && header[^1].Trim().Length == 0) header.RemoveAt(header.Count - 1); // Excel dopisuje puste kolumny
        // Starsze eksporty miały jedną kolumnę „Uczeń” zamiast „Imię” i „Nazwisko”.
        var nameColumns = header[0] == "Imię" && header.ElementAtOrDefault(1) == "Nazwisko" ? 2 : header[0] == "Uczeń" ? 1 : 0;
        if (nameColumns == 0)
            throw new FormatException("Brak kolumn „Imię” i „Nazwisko” w pierwszym wierszu.");

        // Eksport lekcji z podziałem na grupy ma po nazwisku kolumnę „Kategoria” – wtedy wraca też tryb listy klasy.
        var withCategory = header.ElementAtOrDefault(nameColumns)?.Trim() == "Kategoria";
        var firstTask = nameColumns + (withCategory ? 1 : 0);
        var taskCount = header.Count - firstTask;
        if (taskCount < 1) throw new FormatException("W pliku nie ma żadnych zadań.");
        if (taskCount > MaxTasks) throw new FormatException($"Za dużo zadań (maksymalnie {MaxTasks}).");
        var tasks = header.Skip(firstTask).Select((h, i) => new TaskItem(i + 1, ParseTaskTitle(h, i + 1))).ToList();

        var students = new List<Student>();
        foreach (var record in records.Skip(1))
        {
            string? first, last;
            if (nameColumns == 2) (first, last) = (record[0].Trim(), record.ElementAtOrDefault(1)?.Trim() ?? "");
            else
            {
                var full = record[0].Trim();
                var space = full.LastIndexOf(' ');
                (first, last) = space < 0 ? (full, "") : (full[..space].Trim(), full[(space + 1)..]);
            }
            if (first == "Procent" && last.Length == 0) continue; // wiersz podsumowania
            first = NormalizeName(Unescape(first));
            last = NormalizeName(Unescape(last)) ?? "";
            if (first is null) throw new FormatException($"Wiersz bez imienia lub z za długim imieniem (maksymalnie {MaxNameLength} znaków).");

            var student = new Student(NewId(), null, first, last);
            if (students.Any(s => string.Equals(s.Name, student.Name, StringComparison.OrdinalIgnoreCase)))
                throw new FormatException($"Uczeń „{student.Name}” występuje w pliku więcej niż raz.");
            if (withCategory)
            {
                var rawCategory = record.ElementAtOrDefault(nameColumns)?.Trim() ?? "";
                student.Category = NormalizeCategory(rawCategory);
                if (student.Category is null && rawCategory.Length > 0)
                    throw new FormatException($"„{student.Name}”: nieznana kategoria „{rawCategory}” (dozwolone: {string.Join(", ", Categories)}).");
            }
            for (var i = 0; i < taskCount; i++)
                if (record.ElementAtOrDefault(firstTask + i)?.Trim() is { Length: > 0 })
                    student.Get(i + 1).Status = WorkStatus.Approved;
            students.Add(student);
        }
        return (tasks, students, withCategory);
    }

    private static string? ParseTaskTitle(string header, int number)
    {
        var h = Unescape(header.Trim());
        if (h == $"Zadanie {number}") return null;
        var prefix = $"{number}. ";
        return NormalizeTitle(h.StartsWith(prefix) ? h[prefix.Length..] : h);
    }

    /// <summary>Cofa ochronę przed formułami dodaną w <see cref="CsvField"/>.</summary>
    internal static string Unescape(string value) =>
        value.Length > 1 && value[0] == '\'' && "=+-@\t\r".Contains(value[1]) ? value[1..] : value;

    /// <summary>Parser CSV: pola w cudzysłowach mogą zawierać separator, nową linię i podwojony cudzysłów.</summary>
    internal static List<List<string>> ParseCsv(string text, char separator)
    {
        var records = new List<List<string>>();
        var record = new List<string>();
        var field = new StringBuilder();
        var quoted = false;
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            if (quoted)
            {
                if (c != '"') field.Append(c);
                else if (i + 1 < text.Length && text[i + 1] == '"') { field.Append('"'); i++; }
                else quoted = false;
            }
            else if (c == '"' && field.Length == 0) quoted = true;
            else if (c == separator) { record.Add(field.ToString()); field.Clear(); }
            else if (c is '\r' or '\n')
            {
                if (c == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++;
                record.Add(field.ToString()); field.Clear();
                records.Add(record); record = [];
            }
            else field.Append(c);
        }
        if (field.Length > 0 || record.Count > 0) { record.Add(field.ToString()); records.Add(record); }
        return records;
    }

    private static string NewId() => Guid.NewGuid().ToString("N");

    /// <summary>Id pliku to Guid w formacie "N" – tylko taki może być nazwą pliku na dysku (nie wyjdzie poza katalog).</summary>
    public static bool IsFileId(string? id) => Guid.TryParseExact(id, "N", out _);

    private static string? NormalizeName(string? name)
    {
        var n = string.Join(' ', (name ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
        return n.Length is 0 or > MaxNameLength ? null : n;
    }

    private Student? FindByToken(string? token) =>
        string.IsNullOrEmpty(token) ? null : _students.FirstOrDefault(s => s.Token == token);

    private static string? NormalizeTitle(string? title)
    {
        var t = title?.Trim();
        if (string.IsNullOrEmpty(t)) return null;
        return t.Length > MaxTitleLength ? t[..MaxTitleLength] : t;
    }

    public const int MaxDescriptionLength = 200_000;

    /// <summary>Pusty opis (także sam pusty akapit z edytora) = brak opisu. HTML oczyszczają klienci przy wyświetlaniu.</summary>
    private static string? NormalizeDescription(string? html)
    {
        var d = html?.Trim();
        if (string.IsNullOrEmpty(d) || d is "<br>" or "<p></p>" or "<p><br></p>") return null;
        if (d.Length > MaxDescriptionLength)
            throw new FormatException($"Treść zadania jest za długa (maksymalnie {MaxDescriptionLength / 1000} tys. znaków).");
        return d;
    }

    /// <summary>Warianty treści dla grup: klucze A/B/C (wielkość liter dowolna), puste warianty pomijane; null, gdy żadnego.</summary>
    private static IReadOnlyDictionary<string, string>? NormalizeGroupDescriptions(IReadOnlyDictionary<string, string?>? groups)
    {
        if (groups is null) return null;
        var result = new SortedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var (key, html) in groups)
        {
            var group = NormalizeCategory(key) ?? throw new FormatException($"Nieznana grupa „{key}” w treści zadania.");
            if (NormalizeDescription(html) is { } d) result[group] = d;
        }
        return result.Count == 0 ? null : result;
    }

    private static string NormalizeFileName(string? name)
    {
        // Przeglądarki (stary Edge/IE) potrafią wysłać pełną ścieżkę - zostawiamy samą nazwę.
        var n = (name ?? "").Replace('\\', '/');
        n = n[(n.LastIndexOf('/') + 1)..].Trim();
        n = new string(n.Where(c => !char.IsControl(c)).ToArray());
        if (n.Length == 0) n = "plik";
        return n.Length > MaxFileNameLength ? n[..MaxFileNameLength] : n;
    }

    internal static string CsvField(string value)
    {
        // Ochrona przed wstrzykiwaniem formuł do Excela (imię i nazwisko wpisuje uczeń).
        if (value.Length > 0 && "=+-@\t\r".Contains(value[0])) value = "'" + value;
        return value.IndexOfAny([';', '"', '\n', '\r']) >= 0 ? $"\"{value.Replace("\"", "\"\"")}\"" : value;
    }
}

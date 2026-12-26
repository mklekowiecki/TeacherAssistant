using static TeacherHelp.Session.LessonInput;

namespace TeacherHelp.Session;

/// <summary>
/// Stan jednej lekcji w pamięci (trwały zapis robi <see cref="LessonAutoSaver"/>). Wszystkie operacje są thread-safe;
/// po każdej zmianie wywoływane jest zdarzenie <see cref="Changed"/> (poza blokadą).
/// </summary>
/// <param name="groups">Grupy A/B/C zapamiętane w pokoju dla klas z Zamka (null = bez zapamiętywania).</param>
public sealed class SessionService(ClassGroups? groups = null)
{
    public const int MaxNameLength = 40;
    public const int MaxTitleLength = 100;
    public const int MaxTasks = 200;
    public const int MaxFileNameLength = 120;
    public const int MaxDescriptionLength = 200_000;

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
    private readonly List<LessonStudent> _students = [];
    private readonly List<SharedFile> _files = [];
    /// <summary>Obrazki wklejone do opisów zadań: Id → typ (image/png…). Zawartość leży w <see cref="FileStorage"/>.</summary>
    private readonly Dictionary<string, string> _images = [];
    /// <summary>Obrazki z rezultatów uczniów: Id → (Id ucznia, typ). Widzi je tylko ten uczeń i nauczyciel.</summary>
    private readonly Dictionary<string, (string StudentId, string Type)> _resultImages = [];
    private bool _active;
    /// <summary>Wczytano listę klasy: uczniowie tylko wybierają siebie z listy (inaczej ktoś mógłby obejść podział na grupy).</summary>
    private bool _rosterOnly;
    /// <summary>Klasa z Zamka, z której jest lista uczniów (null = lekcja bez niej). Uczniowie dopisani do klasy trafiają do lekcji.</summary>
    private string? _classId;
    /// <summary>Id uczniów klasy, których lekcja już wzięła – kogo nauczyciel usunął z lekcji, ten nie wraca przy zmianie klasy.</summary>
    private readonly HashSet<string> _classTaken = [];
    /// <summary>Uczniowie klasy z Zamka: nazwisko (<see cref="NameKey"/>) → id. Po nim nagrody trafiają do właściwego ucznia.</summary>
    private readonly Dictionary<string, string> _classMembers = [];
    /// <summary>Klasa, temat i data – null w lekcji bez opisu (wtedy nie ma autozapisu).</summary>
    private LessonInfo? _lesson;
    private long _version;
    /// <summary>Klasa widzi prośby o pomoc (i może kliknąć „Idę pomóc”); inaczej widzi je tylko nauczyciel.</summary>
    private bool _helpVisible = true;
    /// <summary>Punkty za zadanie i za pomoc – ustawiane przy starcie i w trakcie lekcji (punkty przeliczają się wstecz).</summary>
    private Scoring _scoring = Scoring.Default;
    /// <summary>
    /// Tryb „Klasa idzie razem”: numer zadania, na którym jest klasa (granica) – dalsze otwiera dopiero nauczyciel.
    /// Null = tryb wyłączony, każdy idzie swoim tempem.
    /// </summary>
    private int? _classTask;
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

    /// <param name="cls">Klasa z Zamka: cała jej lista jest od razu w lekcji (null = uczniowie dopisują się sami).</param>
    public bool Start(int taskCount, LessonInfo? lesson = null, bool requireApproval = false, bool helpVisible = true, Scoring? scoring = null,
        DoorClass? cls = null)
    {
        if (taskCount < 1 || taskCount > MaxTasks) throw new ArgumentOutOfRangeException(nameof(taskCount));
        if (scoring is not null && (!Scoring.IsValid(scoring.PerTask) || !Scoring.IsValid(scoring.PerHelp)))
            throw new ArgumentOutOfRangeException(nameof(scoring));
        return Mutate(() =>
        {
            if (_active) return false;
            ResetState(active: true, lesson, helpVisible: helpVisible, scoring: scoring);
            for (var i = 1; i <= taskCount; i++) _tasks.Add(new TaskItem(i, null, RequiresApproval: requireApproval));
            if (cls is not null) AddFromClass(cls);
            return true;
        });
    }

    /// <param name="beforeClear">Dostaje ostatni stan lekcji (pod blokadą, więc żadna zmiana ucznia nie przepadnie) – do końcowego zapisu.</param>
    public bool End(Action<LessonSnapshot>? beforeClear = null) => Mutate(() =>
    {
        if (!_active) return false;
        if (beforeClear is not null && Snapshot() is { } last) beforeClear(last);
        ResetState(active: false, lesson: null);
        return true;
    });

    /// <summary>
    /// Czyści cały stan lekcji – wspólne dla <see cref="Start"/>, <see cref="End"/>, <see cref="Import"/> i <see cref="Restore"/>.
    /// Nowe pole stanu lekcji wystarczy dopisać tutaj. Wołać pod blokadą.
    /// </summary>
    private void ResetState(bool active, LessonInfo? lesson, bool rosterOnly = false, bool helpVisible = true, Scoring? scoring = null)
    {
        _active = active;
        _rosterOnly = rosterOnly;
        _classId = null;
        _classTaken.Clear();
        _classMembers.Clear();
        _helpVisible = helpVisible;
        _scoring = scoring ?? Scoring.Default;
        _classTask = null;
        _lesson = lesson;
        _tasks.Clear();
        _students.Clear();
        _files.Clear();
        _images.Clear();
        _resultImages.Clear();
    }

    /// <summary>
    /// Zmiana stanu pod blokadą. <paramref name="change"/> zwraca false, gdy nic się nie zmieniło (wtedy wersja zostaje);
    /// po zmianie rośnie wersja (autozapis), a <see cref="Changed"/> idzie już poza blokadą.
    /// </summary>
    private bool Mutate(Func<bool> change)
    {
        lock (_lock)
        {
            if (!change()) return false;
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
                    if (map.TryGetValue(n, out var renumbered))
                    {
                        p.Kept = false; // granica to miejsce w kolejności – po zmianie kolejności nic jeszcze nie jest zaczęte
                        student.Tasks[renumbered] = p;
                    }
                if (student.HandTask is { } h) student.HandTask = map.TryGetValue(h, out var nh) ? nh : null;
            }
            _version++;
            _helpVersion++;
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

    public bool RenameTask(int number, string? title) => Mutate(() =>
    {
        if (!_active || number < 1 || number > _tasks.Count) return false;
        _tasks[number - 1] = _tasks[number - 1] with { Title = NormalizeTitle(title) };
        return true;
    });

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
        if (!FileId.IsValid(id) || !ImageTypes.Contains(contentType)) return false;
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

    public bool RemoveFile(string id) => Mutate(() => _files.RemoveAll(f => f.Id == id) > 0);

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

    private static bool Visible(SharedFile file, LessonStudent student) =>
        file.Categories.Count == 0 || student.Category is { } c && file.Categories.Contains(c);

    /// <summary>Nauczyciel zmienia grupę ucznia (null = bez grupy). False, gdy nie ma ucznia albo grupa jest nieznana.</summary>
    public bool SetCategory(string id, string? category)
    {
        var normalized = NormalizeCategory(category);
        if (normalized is null && !string.IsNullOrWhiteSpace(category)) return false;
        return Mutate(() =>
        {
            if (!_active || _students.FirstOrDefault(s => s.Id == id) is not { } student) return false;
            student.Category = normalized;
            if (_classId is not null) groups?.Set(_classId, [(student.Name, normalized)]);
            return true;
        });
    }

    /// <summary>
    /// Klasa zmieniła się w Zamku: jeśli trwająca lekcja ma jej listę, dopisuje nowych uczniów. Nikogo nie usuwa
    /// (razem z uczniem zniknęłyby jego odpowiedzi) – to robi nauczyciel. False, gdy nic się nie zmieniło.
    /// </summary>
    public bool SyncClass(DoorClass cls) => Mutate(() => _active && _classId == cls.Id && AddFromClass(cls));

    /// <summary>Uczeń o tym tokenie na liście klasy w Zamku (id); null, gdy lekcja jest bez klasy albo nie ma go na jej liście.</summary>
    public string? ClassMemberOf(string? token)
    {
        lock (_lock) return _active && FindByToken(token) is { } student ? MemberId(student) : null;
    }

    private string? MemberId(LessonStudent student) => _classMembers.GetValueOrDefault(NameKey(student.Name));

    /// <summary>Temat trwającej lekcji tej klasy; null, gdy lekcja nie trwa albo jest z inną klasą.</summary>
    public string? TopicFor(string classId)
    {
        lock (_lock) return _active && _classId == classId ? _lesson?.Topic : null;
    }

    /// <summary>Klasa usunięta w Zamku: lekcja działa dalej z listą, którą już ma.</summary>
    public bool DetachClass(string classId) => Mutate(() =>
    {
        if (!_active || _classId != classId) return false;
        _classId = null;
        _classTaken.Clear();
        _classMembers.Clear();
        return true;
    });

    /// <summary>
    /// Wiąże lekcję z klasą i dopisuje uczniów, których lekcja jeszcze z niej nie wzięła – jako „jeszcze nie weszli”, z grupą
    /// zapamiętaną w pokoju. Kto wcześniej wpisał się sam, nie jest dublowany. Wołać pod blokadą.
    /// </summary>
    private bool AddFromClass(DoorClass cls)
    {
        _classId = cls.Id;
        var before = _classMembers.ToDictionary();
        _classMembers.Clear();
        foreach (var member in cls.Students) _classMembers.TryAdd(NameKey(member.Name), member.Id);
        var changed = before.Count != _classMembers.Count || before.Except(_classMembers).Any();
        foreach (var member in cls.Students)
        {
            if (!_classTaken.Add(member.Id)) continue;
            changed = true;
            if (_students.Any(s => SameName(s.Name, member.Name))) continue;
            _students.Add(new LessonStudent(FileId.New(), null, member.Name, "") { Category = groups?.Get(cls.Id, member.Name) });
        }
        if (cls.Students.Count > 0 && !_rosterOnly) changed = _rosterOnly = true;
        return changed;
    }

    /// <summary>
    /// Wczytuje listę klasy (CSV: dane ucznia; kategoria). Uczniowie już obecni w sesji dostają kategorię
    /// (dopasowanie po słowach bez względu na kolejność i wielkość liter, więc „Kowalski Jan” = „Jan Kowalski”),
    /// pozostali są dopisani jako rozłączeni – wybiorą siebie z listy. Kogo nie ma na liście, nadal może dopisać się sam (dostaje grupę A).
    /// Null, gdy brak sesji; <see cref="FormatException"/> z opisem dla nauczyciela, gdy plik jest błędny.
    /// </summary>
    public RosterResult? LoadRoster(string csv)
    {
        var roster = RosterCsv.Parse(csv);
        int added = 0, matched = 0;
        lock (_lock)
        {
            if (!_active) return null;
            var taken = new HashSet<LessonStudent>();
            foreach (var (name, category) in roster)
            {
                var existing = _students.FirstOrDefault(s => !taken.Contains(s) && SameName(s.Name, name));
                if (existing is null)
                {
                    _students.Add(existing = new LessonStudent(FileId.New(), null, name, ""));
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
            if (_classId is not null) groups?.Set(_classId, roster);
            _rosterOnly = true;
            _version++;
        }
        Changed?.Invoke();
        return new RosterResult(added, matched);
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
            var name = $"{first} {last}";
            // Kolejność słów bez znaczenia: z listy klasy przychodzi „Kowalski Jan”, uczeń wpisze „Jan” „Kowalski”.
            var existing = _students.FirstOrDefault(s => SameName(s.Name, name));
            if (existing is { Online: true }) return new JoinResult(JoinStatus.NameTaken);
            if (existing is null)
            {
                _students.Add(existing = new LessonStudent(FileId.New(), null, first, last));
                // Spoza wczytanej listy klasy – domyślnie grupa A (nauczyciel może ją zmienić).
                if (_rosterOnly) existing.Category = Categories[0];
            }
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
    public bool DisconnectStudent(string id) => Mutate(() =>
    {
        var student = _students.FirstOrDefault(s => s.Id == id);
        if (student is null || student.Token is null && !student.Online) return false;
        student.Token = null;
        student.Connections.Clear();
        student.HandRaisedAt = null; // za ucznia może wrócić ktoś inny
        student.HandLoweredAt = null;
        student.HandTask = null;
        return true;
    });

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

    private string TakeOver(LessonStudent student, string connectionId)
    {
        foreach (var other in _students) other.Connections.Remove(connectionId);
        student.Token = FileId.New();
        student.Joined = true;
        student.Connections.Clear();
        student.Connections.Add(connectionId);
        return student.Token;
    }

    /// <summary>
    /// Zadanie zablokowane: poprzednie widoczne zadanie nie jest zatwierdzone, a nauczyciel tego nie odsłonił ani nie zatwierdził.
    /// Także gdy zadanie jest za granicą klasy (<see cref="SetClassTask"/>). Ukryte zadania wypadają z łańcucha; pierwsze widoczne zawsze widać.
    /// </summary>
    private bool IsLocked(LessonStudent student, int number)
    {
        if (student.Tasks.TryGetValue(number, out var p) && (p.Unlocked || p.Status == WorkStatus.Approved)) return false;
        var previous = number - 1;
        while (previous >= 1 && IsHidden(previous)) previous--;
        return previous >= 1 && (!student.Approved(previous) || IsHeld(student, number));
    }

    /// <summary>Zadanie jest za granicą klasy, a uczeń nie miał go jeszcze otwartego. Sama granica – bez zwykłej kolejności.</summary>
    private bool IsHeld(LessonStudent student, int number) =>
        _classTask is { } limit && number > limit && !(student.Tasks.TryGetValue(number, out var p) && p.Kept);

    /// <summary>Następne widoczne zadanie po <paramref name="number"/> wstrzymuje uczniowi granica klasy.</summary>
    private bool NextHeld(LessonStudent student, int number) =>
        _tasks.FirstOrDefault(t => t.Number > number && !t.Hidden) is { } next && IsHeld(student, next.Number) && IsLocked(student, next.Number);

    /// <summary>Uczeń czeka na resztę klasy: wszystkie otwarte zadania ma zatwierdzone, a następne wstrzymuje tylko granica.</summary>
    private bool WaitsForClass(LessonStudent student)
    {
        if (_classTask is null) return false;
        var open = _tasks.Where(t => !t.Hidden && !IsLocked(student, t.Number)).ToList();
        return open.Count > 0 && open.All(t => student.Approved(t.Number)) && open.Any(t => NextHeld(student, t.Number));
    }

    /// <summary>Granica jako widoczne zadanie: gdy nauczyciel je ukrył – poprzednie widoczne, a gdy takiego nie ma, pierwsze widoczne.</summary>
    private int? VisibleClassTask() => _classTask is { } limit
        ? (_tasks.LastOrDefault(t => !t.Hidden && t.Number <= limit) ?? _tasks.FirstOrDefault(t => !t.Hidden))?.Number ?? limit
        : null;

    /// <summary>
    /// Tryb „Klasa idzie razem”: klasa jest na zadaniu <paramref name="number"/>, dalsze się nie otwierają; null wyłącza tryb.
    /// Zadania już otwarte zostają otwarte. Włączenie trybu pokazuje klasie prośby o pomoc. False, gdy nie ma sesji
    /// albo widocznego zadania o tym numerze.
    /// </summary>
    public bool SetClassTask(int? number)
    {
        lock (_lock)
        {
            if (!_active || number is { } n && (n < 1 || n > _tasks.Count || IsHidden(n))) return false;
            if (_classTask == number) return true;
            if (number is { } limit)
                foreach (var student in _students)
                    foreach (var open in _tasks.Where(t => t.Number > limit && !t.Hidden && !IsLocked(student, t.Number)).ToList())
                        student.Get(open.Number).Kept = true;
            if (_classTask is null && !_helpVisible)
            {
                _helpVisible = true;
                _helpVersion++;
            }
            _classTask = number;
            _version++;
        }
        Changed?.Invoke();
        return true;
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
            if (CooldownLeft(p.WithdrawnAt) is > 0 and var wait) return $"Zgłoszenie zostało cofnięte – wyślij ponownie za {wait} s.";
            var auto = !_tasks[number - 1].RequiresApproval;
            p.Seen = false;
            p.WithdrawnAt = null;
            p.Reopened = p.Status;
            p.Status = auto ? WorkStatus.Approved : WorkStatus.Submitted;
            p.AutoApproved = auto;
            p.Rejected = false;
            p.Text = t;
            p.Images = ids;
            p.SubmittedAt = Now();
            _version++;
        }
        Changed?.Invoke();
        return null;
    }

    /// <summary>Uczeń cofa zgłoszenie, którego nauczyciel jeszcze nie rozpatrzył (albo zatwierdzone samo). Treść zostaje do poprawienia.</summary>
    public bool Withdraw(string? token, int number) => Mutate(() =>
    {
        var student = FindByToken(token);
        if (!_active || student is null || IsHidden(number) || !student.Tasks.TryGetValue(number, out var p) || !p.CanWithdraw) return false;
        p.Status = p.Reopened;
        p.AutoApproved = false;
        p.WithdrawnAt = Now();
        return true;
    });

    /// <summary>
    /// Nauczyciel otworzył zgłoszenie – przestaje migać na wszystkich jego urządzeniach. Nie zmienia lekcji, więc nie wywołuje
    /// zapisu. False, gdy zadanie nie czeka na sprawdzenie.
    /// </summary>
    public bool MarkSeen(string studentId, int number)
    {
        lock (_lock)
        {
            if (!_active || _students.FirstOrDefault(s => s.Id == studentId) is not { } student
                || !student.Tasks.TryGetValue(number, out var p) || p.Status != WorkStatus.Submitted) return false;
            if (p.Seen) return true;
            p.Seen = true;
            _helpVersion++;
        }
        Changed?.Invoke();
        return true;
    }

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

    private bool Teacher(string studentId, int number, Func<TaskProgress, bool> change) => Mutate(() =>
        _active && number >= 1 && number <= _tasks.Count && _students.FirstOrDefault(s => s.Id == studentId) is { } student
        && change(student.Get(number)));

    /// <summary>
    /// Rejestruje obrazek rezultatu ucznia (zawartość zapisana już pod <paramref name="id"/>).
    /// False, gdy uczeń jest nieznany, typ niedozwolony albo uczeń wysłał już za dużo obrazków.
    /// </summary>
    public bool AddResultImage(string? token, string id, string contentType)
    {
        if (!FileId.IsValid(id) || !ImageTypes.Contains(contentType)) return false;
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

    /// <summary>Ile sekund po własnym wycofaniu (opuszczenie ręki, cofnięcie zgłoszenia) uczeń nie może ponowić – hamulec na klikanie w kółko.</summary>
    public const int CooldownSeconds = 15;

    private int CooldownLeft(DateTime? since) =>
        since is { } t ? Math.Clamp((int)Math.Ceiling(CooldownSeconds - (Now() - t).TotalSeconds), 0, CooldownSeconds) : 0;

    /// <summary>Uczeń podnosi rękę. False, gdy nie ma ucznia, ręka już jest podniesiona albo uczeń dopiero co sam ją opuścił.</summary>
    public bool RaiseHand(string? token) => Hand(() => FindByToken(token), raise: true);

    /// <summary>
    /// Uczeń prosi o pomoc przy konkretnym zadaniu (przycisk na kafelku albo w oknie zadania). Przy już podniesionej ręce
    /// tylko przenosi prośbę na to zadanie (czas czekania zostaje). False, gdy nie ma ucznia, zadania albo nic się nie zmienia.
    /// </summary>
    public bool RaiseHandFor(string? token, int number)
    {
        lock (_lock)
        {
            if (!_active || FindByToken(token) is not { } student) return false;
            if (!_tasks.Any(t => t.Number == number && !t.Hidden)) return false;
            if (student.HandRaisedAt.HasValue && student.HandTask == number) return false;
            if (!student.HandRaisedAt.HasValue && CooldownLeft(student.HandLoweredAt) > 0) return false;
            student.HandRaisedAt ??= Now();
            student.HandTask = number;
            _helpVersion++;
        }
        Changed?.Invoke();
        return true;
    }

    /// <summary>Uczeń opuszcza swoją rękę.</summary>
    public bool LowerHand(string? token) => Hand(() => FindByToken(token), raise: false, byStudent: true);

    /// <summary>Nauczyciel opuszcza rękę ucznia (podszedł albo prośba jest nieaktualna).</summary>
    public bool LowerHandByTeacher(string studentId) => Hand(() => _students.FirstOrDefault(s => s.Id == studentId), raise: false);

    private bool Hand(Func<LessonStudent?> find, bool raise, bool byStudent = false)
    {
        lock (_lock)
        {
            if (!_active || find() is not { } student || student.HandRaisedAt.HasValue == raise) return false;
            if (raise && CooldownLeft(student.HandLoweredAt) > 0) return false;
            student.HandRaisedAt = raise ? Now() : null;
            student.HandLoweredAt = byStudent ? Now() : null;
            student.HandTask = null;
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
            asker.HandTask = null;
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

    /// <summary>
    /// Nauczyciel zmienia punktację w trakcie lekcji – punkty wszystkich uczniów przeliczają się od razu.
    /// False, gdy nie ma sesji albo wartości są spoza 0…<see cref="Scoring.Max"/>.
    /// </summary>
    public bool SetScoring(int perTask, int perHelp)
    {
        if (!Scoring.IsValid(perTask) || !Scoring.IsValid(perHelp)) return false;
        lock (_lock)
        {
            if (!_active) return false;
            if (_scoring == new Scoring(perTask, perHelp)) return true;
            _scoring = new Scoring(perTask, perHelp);
            _version++;
        }
        Changed?.Invoke();
        return true;
    }

    public const int MaxHelpCount = 999;

    /// <summary>
    /// Nauczyciel dolicza uczniowi pomoc (<paramref name="delta"/> = 1) albo ją cofa (−1). Licznik nie schodzi poniżej zera.
    /// False, gdy nie ma ucznia albo nic się nie zmienia.
    /// </summary>
    public bool AddHelp(string studentId, int delta)
    {
        if (delta is not (1 or -1)) return false;
        return Mutate(() =>
        {
            if (!_active || _students.FirstOrDefault(s => s.Id == studentId) is not { } student) return false;
            var count = student.HelpCount + delta;
            if (count < 0 || count > MaxHelpCount) return false;
            student.HelpCount = count;
            return true;
        });
    }

    /// <summary>Pierwsze widoczne niezatwierdzone zadanie ucznia (null = wszystkie zatwierdzone) – przy nim zwykle utknął.</summary>
    private int? CurrentTask(LessonStudent student) =>
        _tasks.FirstOrDefault(t => !t.Hidden && !student.Approved(t.Number))?.Number;

    /// <summary>Zadanie wskazane przez ucznia (jeśli nadal widoczne), inaczej bieżące.</summary>
    private int? HandTaskOf(LessonStudent s) =>
        s.HandTask is { } n && _tasks.Any(t => t.Number == n && !t.Hidden) ? n : CurrentTask(s);

    private HandView ToHand(LessonStudent s, DateTime now) =>
        new(s.Id, s.Name, HandTaskOf(s), (int)Math.Max(0, (now - s.HandRaisedAt!.Value).TotalSeconds));

    /// <summary>Podniesione ręce, od najdłużej czekającego.</summary>
    private List<HandView> Hands(DateTime now) =>
        _students.Where(s => s.HandRaisedAt.HasValue).OrderBy(s => s.HandRaisedAt).Select(s => ToHand(s, now)).ToList();

    public bool RemoveStudent(string id) => Mutate(() => _students.RemoveAll(s => s.Id == id) > 0);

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
                    showResult ? p!.Text : null, showResult ? p!.Images.ToList() : [], p is not null && p.CanWithdraw,
                    NextHeld(student, t.Number), CooldownLeft(p?.WithdrawnAt));
            }).ToList();
            var now = Now();
            var myHand = student.HandRaisedAt.HasValue ? ToHand(student, now) : null;
            // Przy wyłączonej widoczności nie wysyłamy cudzych próśb wcale (nie tylko ich nie pokazujemy).
            var hands = _helpVisible ? Hands(now).Where(h => h.StudentId != student.Id).ToList() : [];
            return new StudentView("active", student.Name, tasks, files.Where(f => f.TaskNumber is null).ToList(), [], _rosterOnly,
                myHand, _helpVisible, hands, student.PointsFor(_scoring), _scoring, WaitsForClass(student), HelpersFor(student), CooldownLeft(student.HandLoweredAt));
        }
    }

    /// <summary>
    /// Ilu połączonych uczniów czeka na resztę klasy i może pomóc uczniowi, który nie skończył zadania klasy.
    /// Sama liczba – nikt nie dowiaduje się, kto skończył, a kto nie.
    /// </summary>
    private int HelpersFor(LessonStudent student) =>
        _helpVisible && VisibleClassTask() is { } task && !student.Approved(task)
            ? _students.Count(s => s != student && s.Online && !s.HandRaisedAt.HasValue && WaitsForClass(s)) : 0;

    public Dashboard GetDashboard()
    {
        lock (_lock)
        {
            var now = Now();
            var students = _students.Select(s => new StudentRow(s.Id, s.FirstName, s.LastName, s.Name, s.Online, s.Done, s.Category,
                _tasks.Select(t => s.Tasks.GetValueOrDefault(t.Number) is { } p
                    ? new StudentTaskRow(t.Number, p.Status, IsLocked(s, t.Number), p.Text, p.Images.ToList(), p.Comment, p.SubmittedAt, p.Unlocked, HeldOnly(s, t.Number),
                        p.Seen, p.SubmittedAt is { } at ? (int)Math.Clamp((now - at).TotalSeconds, 0, int.MaxValue) : 0)
                    : new StudentTaskRow(t.Number, WorkStatus.New, IsLocked(s, t.Number), null, [], null, null, false, HeldOnly(s, t.Number))).ToList(),
                s.PointsFor(_scoring), s.Joined, MemberId(s))).ToList();
            var stats = _tasks.Select(t =>
            {
                var done = _students.Count(s => s.Approved(t.Number));
                var percent = _students.Count == 0 ? 0 : (int)Math.Round(100.0 * done / _students.Count);
                return new TaskStat(t.Number, done, percent, _students.Count(s => s.StatusOf(t.Number) == WorkStatus.Submitted));
            }).ToList();
            return new Dashboard(_version + _helpVersion, _active, _tasks.ToList(), students, stats, _files.ToList(), _rosterOnly,
                _active ? _lesson : null, Hands(now), _helpVisible, Started(), _scoring, VisibleClassTask(), _classId);
        }

        // Zablokowane tylko przez granicę klasy – poprzednie widoczne zadanie jest zatwierdzone.
        bool HeldOnly(LessonStudent s, int number) =>
            IsHeld(s, number) && IsLocked(s, number)
            && _tasks.LastOrDefault(t => !t.Hidden && t.Number < number) is { } previous && s.Approved(previous.Number);
    }

    /// <summary>
    /// CSV dla polskiego Excela: separator „;”, UTF-8 z BOM (dodawanym przy zapisie).
    /// Ten sam plik można potem wczytać przez <see cref="Import"/>, żeby wrócić do sesji.
    /// </summary>
    public string ExportCsv() => LessonCsv.Export(GetDashboard());

    /// <summary>
    /// Wznawia sesję z pliku wyeksportowanego przez <see cref="ExportCsv"/> (zadania z tytułami, uczniowie i ich postęp).
    /// Wszyscy uczniowie są rozłączeni – każdy wybiera siebie z listy albo wpisuje to samo imię i nazwisko.
    /// Zwraca false, gdy sesja już trwa; <see cref="FormatException"/> z opisem dla nauczyciela, gdy plik jest błędny.
    /// Pliki dla uczniów nie są w CSV, więc trzeba je udostępnić ponownie.
    /// </summary>
    public bool Import(string csv, LessonInfo? lesson = null)
    {
        var (tasks, students, rosterOnly, scoring) = LessonCsv.Parse(csv);
        return Mutate(() =>
        {
            if (_active) return false;
            ResetState(active: true, lesson, rosterOnly, scoring: scoring);
            _tasks.AddRange(tasks);
            _students.AddRange(students);
            return true;
        });
    }

    /// <summary>Stan trwającej lekcji do zapisu; null, gdy nie ma sesji albo lekcja nie ma opisu (klasy i tematu).</summary>
    public LessonSnapshot? Snapshot()
    {
        lock (_lock)
        {
            if (!_active || _lesson is not { } lesson) return null;
            var state = LessonStateMapper.ToState(lesson, _rosterOnly, _tasks, _students, _files, _images, _resultImages, _scoring, _classTask,
                _classId, _classTaken);
            return new LessonSnapshot(_version, state, ExportCsv()); // Lock jest rekurencyjny
        }
    }

    /// <summary>
    /// Odtwarza lekcję z zapisu (<c>lekcja.json</c>). Uczniowie są rozłączeni – wybiorą siebie z listy.
    /// False, gdy sesja już trwa; <see cref="FormatException"/> z opisem, gdy zapis jest błędny.
    /// Zawartość plików musi już leżeć w <see cref="FileStorage"/> pod ich Id – kopiuje ją wywołujący.
    /// </summary>
    /// <param name="cls">
    /// Klasa z Zamka: ta z zapisu (dopisuje uczniów dodanych do niej w międzyczasie) albo wybrana dla szablonu.
    /// Null, gdy lekcja jest bez niej albo tej klasy już nie ma – zostaje lista z zapisu.
    /// </param>
    public bool Restore(LessonState state, DoorClass? cls = null)
    {
        var restored = LessonStateMapper.FromState(state);
        return Mutate(() =>
        {
            if (_active) return false;
            ResetState(active: true, restored.Lesson, restored.RosterOnly, scoring: restored.Scoring);
            _classTask = restored.ClassTask;
            _tasks.AddRange(restored.Tasks);
            _students.AddRange(restored.Students);
            _files.AddRange(restored.Files);
            foreach (var (id, type) in restored.Images) _images[id] = type;
            foreach (var (id, owner) in restored.ResultImages) _resultImages[id] = owner;
            if (cls is not null)
            {
                if (state.ClassId == cls.Id) _classTaken.UnionWith(state.ClassStudentIds ?? []);
                AddFromClass(cls);
            }
            return true;
        });
    }

    private LessonStudent? FindByToken(string? token) =>
        string.IsNullOrEmpty(token) ? null : _students.FirstOrDefault(s => s.Token == token);
}

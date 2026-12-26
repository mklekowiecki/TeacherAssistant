using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace TeacherHelp.Session;

/// <summary>
/// Opis lekcji podawany przy starcie: klasa (np. „7b” albo nazwa z Zamka „7b – grupa 1”), temat i dzień rozpoczęcia.
/// Z nich powstaje nazwa zapisu <c>klasa_RRRR-MM-DD_temat</c> – autozapis zawsze trafia do niej.
/// </summary>
public sealed record LessonInfo(string ClassName, string Topic, DateOnly Date)
{
    /// <summary>Tyle samo co nazwa klasy w Zamku – lekcja przejmuje ją bez zmian.</summary>
    public const int MaxClassLength = DoorLockService.MaxNameLength;
    public const int MaxTopicLength = 100;
    /// <summary>Klasa i temat razem w nazwie katalogu: Linux przyjmuje 255 bajtów, a polska litera to dwa.</summary>
    private const int MaxSaveNameText = 110;

    /// <summary>Nazwa katalogu zapisu na serwerze (i pliku ZIP). Przy długiej nazwie klasy temat jest skracany.</summary>
    public string SaveName
    {
        get
        {
            // Kropka na początku oznacza katalogi robocze (LessonStore), więc zapis nie może się od niej zaczynać.
            var className = SafeName(ClassName.TrimStart('.', ' '), MaxClassLength, "klasa");
            return $"{className}_{Date:yyyy-MM-dd}_{SafeName(Topic, MaxSaveNameText - className.Length, "lekcja")}";
        }
    }

    /// <summary>Sprawdza i porządkuje dane z formularza; <see cref="FormatException"/> z opisem dla nauczyciela.</summary>
    public static LessonInfo Create(string? className, string? topic, DateOnly date)
    {
        var c = Clean(className);
        if (c.Length == 0) throw new FormatException("Podaj klasę (np. 7b).");
        if (c.Length > MaxClassLength) throw new FormatException($"Nazwa klasy może mieć maksymalnie {MaxClassLength} znaków.");

        var t = Clean(topic);
        if (t.Length == 0) throw new FormatException("Podaj temat lekcji.");
        if (t.Length > MaxTopicLength) throw new FormatException($"Temat może mieć maksymalnie {MaxTopicLength} znaków.");
        return new LessonInfo(c, t, date);
    }

    /// <summary>Bez znaków sterujących, pojedyncze spacje między słowami.</summary>
    private static string Clean(string? text) => string.Join(' ', new string((text ?? "").Where(ch => !char.IsControl(ch)).ToArray())
        .Split(' ', StringSplitOptions.RemoveEmptyEntries));

    /// <summary>Tekst bez znaków zakazanych w nazwach plików (Windows i Linux); polskie litery i spacje zostają.</summary>
    private static string SafeName(string text, int maxLength, string fallback)
    {
        if (text.Length > maxLength) text = text[..(char.IsHighSurrogate(text[maxLength - 1]) ? maxLength - 1 : maxLength)];
        var sb = new StringBuilder(text.Length);
        foreach (var ch in text) sb.Append("<>:\"/\\|?*".Contains(ch) || char.IsControl(ch) ? '-' : ch);
        // Windows nie lubi kropek i spacji na końcu nazwy.
        var safe = sb.ToString().Trim().TrimEnd('.', ' ');
        return safe.Length == 0 ? fallback : safe;
    }
}

/// <summary>
/// Pełny stan lekcji zapisywany jako <c>lekcja.json</c> – z niego lekcję można odtworzyć.
/// Files: udostępnione pliki; ich zawartość leży obok, w <c>pliki/{Id}</c> (null w zapisach sprzed etapu z plikami).
/// Images: obrazki z opisów zadań, w <c>obrazy/{Id}</c>; opis odwołuje się do nich przez <c>api/images/{Id}</c>.
/// ResultImages: obrazki z rezultatów uczniów, w <c>rezultaty/{Id}</c> (Format 2).
/// ClassTask: granica trybu „Klasa idzie razem” (null = wyłączony).
/// PointsPerTask/PointsPerHelp: punktacja lekcji (null w starszych zapisach = domyślna, po 1 punkcie).
/// ClassId: klasa z Zamka, z której jest lista uczniów (null = bez niej); ClassStudentIds: kogo lekcja już z niej wzięła.
/// </summary>
public sealed record LessonState(
    int Format,
    string ClassName,
    string Topic,
    DateOnly Date,
    bool RosterOnly,
    IReadOnlyList<LessonStateTask> Tasks,
    IReadOnlyList<LessonStateStudent> Students,
    IReadOnlyList<LessonStateFile>? Files = null,
    IReadOnlyList<LessonStateImage>? Images = null,
    IReadOnlyList<LessonStateImage>? ResultImages = null,
    int? PointsPerTask = null,
    int? PointsPerHelp = null,
    int? ClassTask = null,
    string? ClassId = null,
    IReadOnlyList<string>? ClassStudentIds = null)
{
    /// <summary>2: statusy zadań i rezultaty uczniów (Progress). Zapisy w formacie 1 mają tylko listę Done.</summary>
    public const int CurrentFormat = 2;

    [JsonIgnore]
    public LessonInfo Info => new(ClassName, Topic, Date);

    /// <summary>Ta sama lekcja dla innej klasy: zadania zostają, uczniowie i postęp znikają.</summary>
    public LessonState AsTemplate(LessonInfo lesson) => this with
    {
        ClassName = lesson.ClassName,
        Topic = lesson.Topic,
        Date = lesson.Date,
        RosterOnly = false,
        ClassId = null,
        ClassStudentIds = null,
        Students = [],
        ResultImages = [],
        ClassTask = ClassTask is null ? null : 1, // nowa klasa zaczyna od początku (ukryte zadania pomija SessionService)
    };

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        // Polskie litery czytelne w pliku (lekcja.json nie trafia do HTML-a, więc bez ucieczek).
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    public string ToJson() => JsonSerializer.Serialize(this, Json);

    /// <summary><see cref="FormatException"/>, gdy plik nie jest zapisem lekcji.</summary>
    public static LessonState FromJson(string json)
    {
        LessonState? state;
        try { state = JsonSerializer.Deserialize<LessonState>(json, Json); }
        catch (JsonException) { throw new FormatException("Plik lekcja.json jest uszkodzony."); }
        if (state is null || state.Tasks is null || state.Students is null)
            throw new FormatException("Plik lekcja.json jest niepełny.");
        if (state.Format > CurrentFormat)
            throw new FormatException("Zapis pochodzi z nowszej wersji programu – zaktualizuj Pomocnika nauczyciela.");
        return state;
    }
}

/// <summary>Description: treść zadania w HTML (null = bez opisu). GroupDescriptions: warianty dla grup A/B/C. Hidden: ukryte przed klasą.</summary>
public sealed record LessonStateTask(int Number, string? Title, string? Description = null, IReadOnlyDictionary<string, string>? GroupDescriptions = null,
    bool RequiresApproval = false, bool Hidden = false);

/// <summary>Obrazek z opisu zadania: Id = nazwa w katalogu <c>obrazy/</c>, ContentType = image/png, image/jpeg…</summary>
public sealed record LessonStateImage(string Id, string ContentType);

/// <summary>Udostępniony plik: Id = nazwa w katalogu <c>pliki/</c>, Name = oryginalna nazwa widoczna dla ucznia.</summary>
public sealed record LessonStateFile(string Id, string Name, long Size, int? TaskNumber, IReadOnlyList<string>? Categories);

/// <summary>
/// Done: zatwierdzone zadania (jedyny postęp w zapisach formatu 1). Progress: pełny stan zadań (format 2).
/// HelpCount: ile razy uczeń pomógł innym (liczy nauczyciel).
/// Joined: ktoś już wybrał tego ucznia na tej lekcji (starsze zapisy tego nie mają – przyjmujemy, że tak).
/// </summary>
public sealed record LessonStateStudent(string FirstName, string LastName, string? Category, IReadOnlyList<int> Done,
    IReadOnlyList<LessonStateProgress>? Progress = null, int HelpCount = 0, bool Joined = true);

/// <summary>Stan zadania ucznia: ostatnie zgłoszenie (tekst, Id obrazków z <c>rezultaty/</c>), komentarz nauczyciela i flagi.</summary>
public sealed record LessonStateProgress(
    int Number,
    WorkStatus Status,
    WorkStatus Reopened = WorkStatus.New,
    string? Text = null,
    IReadOnlyList<string>? Images = null,
    string? Comment = null,
    DateTime? SubmittedAt = null,
    bool Unlocked = false,
    bool AutoApproved = false,
    bool Rejected = false,
    bool Kept = false);

/// <summary>Stan do zapisu razem z wersją sesji (żeby nie zapisywać dwa razy tego samego) i wynikami w CSV.</summary>
public sealed record LessonSnapshot(long Version, LessonState State, string Csv);

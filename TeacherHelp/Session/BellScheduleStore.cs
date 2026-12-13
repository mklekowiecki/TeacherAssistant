using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace TeacherHelp.Session;

/// <summary>Jedna lekcja w schemacie dzwonków: godziny „HH:mm”.</summary>
public sealed record BellLesson(string Start, string End);

/// <summary>Wspólny schemat godzin lekcji (Dzwonek i monitor Zamka).</summary>
public sealed record BellSchedule(IReadOnlyList<BellLesson> Lessons);

/// <summary>
/// Ustawienia monitora Zamka: po ilu minutach bez prób włącza się zegar (wygaszacz) i sygnał przed końcem lekcji
/// (osobny od Dzwonka – minuty, dźwięk, głośność).
/// </summary>
public sealed record DoorMonitorSettings(int IdleMinutes, int WarnMinutes, string Sound, double Volume)
{
    public static DoorMonitorSettings Default { get; } = new(1, 5, "gong", 0.7);
}

/// <summary>
/// Schemat godzin lekcji wspólny dla Dzwonka i Zamka (dzwonek/schemat.json) i ustawienia monitora Zamka
/// (zamek/monitor.json). Bez logowania przy zapisie schematu – to nie są dane wrażliwe.
/// </summary>
public sealed class BellScheduleStore
{
    public const int MaxLessons = 20;
    public const int MaxIdleMinutes = 30;
    public const int MaxWarnMinutes = 30;
    /// <summary>Dźwięki z bell-core.js.</summary>
    public static readonly IReadOnlyList<string> Sounds = ["gong", "dingdong", "dzwonek", "piknieca", "kuranty"];

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private readonly Lock _lock = new();
    private readonly string _scheduleFile;
    private readonly string _monitorFile;
    private BellSchedule _schedule;
    private DoorMonitorSettings _monitor;

    public BellScheduleStore(string savesRoot)
    {
        _scheduleFile = Path.Combine(savesRoot, "dzwonek", "schemat.json");
        _monitorFile = Path.Combine(savesRoot, "zamek", "monitor.json");
        _schedule = TryValidate(Read<BellSchedule>(_scheduleFile)) ?? DefaultSchedule();
        _monitor = TryValidate(Read<DoorMonitorSettings>(_monitorFile)) ?? DoorMonitorSettings.Default;
    }

    /// <summary>Domyślnie: start 8:00, lekcje po 45 min, przerwy 10,10,10,15,10,10,10,10 → 9 lekcji.</summary>
    public static BellSchedule DefaultSchedule()
    {
        int[] breaks = [10, 10, 10, 15, 10, 10, 10, 10];
        var lessons = new List<BellLesson>();
        var t = 8 * 60;
        for (var i = 0; i <= breaks.Length; i++)
        {
            lessons.Add(new BellLesson(Hm(t), Hm(t + 45)));
            t += 45 + (i < breaks.Length ? breaks[i] : 0);
        }
        return new BellSchedule(lessons);
    }

    public BellSchedule Schedule()
    {
        lock (_lock) return _schedule;
    }

    /// <exception cref="ArgumentException">Nieprawidłowy schemat (komunikat dla nauczyciela).</exception>
    public BellSchedule SaveSchedule(BellSchedule? schedule)
    {
        var valid = Validate(schedule);
        lock (_lock)
        {
            Write(_scheduleFile, valid);
            _schedule = valid;
        }
        return valid;
    }

    public DoorMonitorSettings Monitor()
    {
        lock (_lock) return _monitor;
    }

    /// <exception cref="ArgumentException">Nieprawidłowe ustawienia (komunikat dla nauczyciela).</exception>
    public DoorMonitorSettings SaveMonitor(DoorMonitorSettings? settings)
    {
        var valid = Validate(settings);
        lock (_lock)
        {
            Write(_monitorFile, valid);
            _monitor = valid;
        }
        return valid;
    }

    public static BellSchedule Validate(BellSchedule? s)
    {
        var lessons = s?.Lessons ?? [];
        if (lessons.Count == 0) throw new ArgumentException("Schemat musi mieć co najmniej jedną lekcję.");
        if (lessons.Count > MaxLessons) throw new ArgumentException($"Najwyżej {MaxLessons} lekcji.");
        var prevEnd = -1;
        var result = new List<BellLesson>();
        for (var i = 0; i < lessons.Count; i++)
        {
            var (a, b) = (ParseHm(lessons[i]?.Start), ParseHm(lessons[i]?.End));
            if (a is null || b is null) throw new ArgumentException($"Lekcja {i + 1}: podaj obie godziny.");
            if (b <= a) throw new ArgumentException($"Lekcja {i + 1}: koniec musi być po początku.");
            if (a < prevEnd) throw new ArgumentException($"Lekcja {i + 1} zaczyna się przed końcem poprzedniej.");
            prevEnd = b.Value;
            result.Add(new BellLesson(Hm(a.Value), Hm(b.Value)));
        }
        return new BellSchedule(result);
    }

    public static DoorMonitorSettings Validate(DoorMonitorSettings? s)
    {
        if (s is null) throw new ArgumentException("Brak ustawień.");
        if (s.IdleMinutes is < 1 or > MaxIdleMinutes) throw new ArgumentException($"Zegar po: od 1 do {MaxIdleMinutes} minut.");
        if (s.WarnMinutes is < 1 or > MaxWarnMinutes) throw new ArgumentException($"Sygnał: od 1 do {MaxWarnMinutes} minut przed końcem lekcji.");
        if (!Sounds.Contains(s.Sound)) throw new ArgumentException("Nieznany dźwięk.");
        if (double.IsNaN(s.Volume) || s.Volume is < 0 or > 1) throw new ArgumentException("Głośność: od 0 do 1.");
        return s;
    }

    private static BellSchedule? TryValidate(BellSchedule? s)
    {
        try { return s is null ? null : Validate(s); } catch (ArgumentException) { return null; }
    }

    private static DoorMonitorSettings? TryValidate(DoorMonitorSettings? s)
    {
        try { return s is null ? null : Validate(s); } catch (ArgumentException) { return null; }
    }

    private static int? ParseHm(string? s) =>
        TimeOnly.TryParseExact(s?.Trim(), ["H:mm", "HH:mm"], CultureInfo.InvariantCulture, DateTimeStyles.None, out var t)
            ? t.Hour * 60 + t.Minute
            : null;

    private static string Hm(int minutes) => $"{minutes / 60:00}:{minutes % 60:00}";

    private static T? Read<T>(string file)
    {
        try { return File.Exists(file) ? JsonSerializer.Deserialize<T>(File.ReadAllText(file), Json) : default; }
        catch (JsonException) { return default; }
    }

    /// <summary>Zapis przez plik tymczasowy – przerwany zapis nie zostawia uszkodzonego JSON-a.</summary>
    private static void Write<T>(string file, T value)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        var temp = file + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(value, Json));
        File.Move(temp, file, true);
    }
}

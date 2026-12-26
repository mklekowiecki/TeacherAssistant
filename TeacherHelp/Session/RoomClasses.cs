using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace TeacherHelp.Session;

/// <summary>Uczeń na liście klasy: pełne imię i nazwisko („Imię Nazwisko”).</summary>
public sealed record ClassStudent(string Id, string Name);

/// <summary>Klasa w pokoju: nazwa i lista uczniów. Korzystają z niej Lekcja, Nagrody, Zamek szyfrowy, Samoocena i mBot2.</summary>
public sealed record SchoolClass(string Id, string Name, IReadOnlyList<ClassStudent> Students, DateTime Modified);

/// <summary>
/// Klasy pokoju (<c>pokoje/&lt;kod&gt;/klasy.json</c>). Każdy pokój ma własne listy: ta sama 7b w dwóch pokojach to dwie niezależne klasy.
/// Id klasy i ucznia jest niepowtarzalne na całym serwerze, więc wystarcza, żeby wskazać klasę spoza pokoju (tablet Zamka, plansza mBot2).
/// Uszkodzonego pliku nie nadpisujemy: klasy pokoju są wyłączone do czasu naprawy. Thread-safe.
/// Wyjątki metod nauczyciela: <see cref="ArgumentException"/> – złe dane, <see cref="InvalidOperationException"/> – uszkodzony plik,
/// <see cref="IOException"/> i <see cref="UnauthorizedAccessException"/> – zmiana się nie zapisała (i nie obowiązuje).
/// </summary>
public sealed class RoomClasses
{
    public const string FileName = "klasy.json";
    public const int MaxNameLength = 60;
    public const int MaxStudents = 60;
    public const int MaxClasses = 100;

    private static readonly StringComparer Polish = StringComparer.Create(new("pl-PL"), true);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, // polskie litery wprost
    };

    private readonly Lock _lock = new();
    private readonly string _file;
    private readonly TimeProvider _clock;
    private readonly ILogger? _logger;
    private IReadOnlyList<SchoolClass> _classes = [];
    private bool _broken;

    /// <summary>Klasa zapisana albo usunięta (wtedy null). Parametry: id klasy, klasa.</summary>
    public event Action<string, SchoolClass?>? Changed;

    public RoomClasses(string roomDir, TimeProvider? clock = null, ILogger? logger = null)
    {
        _file = Path.Combine(roomDir, FileName);
        _clock = clock ?? TimeProvider.System;
        _logger = logger;
        Load();
    }

    /// <summary>Klasy alfabetycznie. Uszkodzony plik próbujemy tu odczytać ponownie.</summary>
    /// <exception cref="InvalidOperationException">Pliku nadal nie da się odczytać.</exception>
    public IReadOnlyList<SchoolClass> All()
    {
        lock (_lock)
        {
            EnsureReadable();
            return Sorted();
        }
    }

    /// <summary>Jak <see cref="All"/>, ale pokój z uszkodzonym plikiem po prostu nie ma klas (listy z wielu pokoi).</summary>
    public IReadOnlyList<SchoolClass> AllOrEmpty()
    {
        lock (_lock) return Sorted();
    }

    public SchoolClass? Get(string? id)
    {
        lock (_lock) return _classes.FirstOrDefault(c => c.Id == id);
    }

    /// <summary>
    /// Nowa klasa (id == null) albo zmiana istniejącej. Kto zostaje na liście, zachowuje id (po imieniu i nazwisku), więc nie gubi
    /// obecności ani nagród. Null – nie ma klasy o tym id.
    /// </summary>
    public SchoolClass? Save(string? id, string? name, IReadOnlyList<string?>? students)
    {
        var cleanName = StudentNames.Clean(name) ?? throw new ArgumentException($"Nazwa klasy: od 1 do {MaxNameLength} znaków.");
        var names = (students ?? []).Select(StudentNames.Clean).OfType<string>().Distinct(StringComparer.CurrentCultureIgnoreCase).ToList();
        if (names.Count > MaxStudents) throw new ArgumentException($"Klasa może mieć najwyżej {MaxStudents} uczniów.");
        SchoolClass saved;
        lock (_lock)
        {
            EnsureReadable();
            var old = id is null ? null : _classes.FirstOrDefault(c => c.Id == id);
            if (id is not null && old is null) return null;
            if (old is null && _classes.Count >= MaxClasses) throw new ArgumentException($"Najwyżej {MaxClasses} klas w pokoju.");
            var oldIds = (old?.Students ?? []).ToDictionary(s => s.Name, s => s.Id, StringComparer.CurrentCultureIgnoreCase);
            saved = new SchoolClass(old?.Id ?? NewId(), cleanName,
                names.Select(n => new ClassStudent(oldIds.GetValueOrDefault(n) ?? NewId(), n)).ToList(), _clock.GetUtcNow().UtcDateTime);
            Write(old is null ? [.. _classes, saved] : _classes.Select(c => c.Id == saved.Id ? saved : c).ToList());
        }
        Changed?.Invoke(saved.Id, saved);
        return saved;
    }

    public bool Delete(string id)
    {
        lock (_lock)
        {
            EnsureReadable();
            if (_classes.All(c => c.Id != id)) return false;
            Write(_classes.Where(c => c.Id != id).ToList());
        }
        Changed?.Invoke(id, null);
        return true;
    }

    /// <summary>
    /// Przyjmuje klasy sprzed podziału na pokoje, z ich dotychczasowymi id (<see cref="UnassignedClasses"/>). Te, które już tu są, pomija.
    /// </summary>
    internal void Adopt(IReadOnlyList<SchoolClass> classes)
    {
        List<SchoolClass> added;
        lock (_lock)
        {
            EnsureReadable();
            added = classes.Where(c => _classes.All(x => x.Id != c.Id)).ToList();
            if (added.Count > 0) Write([.. _classes, .. added]);
        }
        foreach (var cls in added) Changed?.Invoke(cls.Id, cls);
    }

    private static string NewId() => Guid.NewGuid().ToString("N");

    private List<SchoolClass> Sorted() => _classes.OrderBy(c => c.Name, Polish).ToList();

    private void EnsureReadable()
    {
        if (_broken) Load(); // administrator mógł już poprawić plik
        if (_broken)
            throw new InvalidOperationException($"Nie da się odczytać pliku z klasami ({_file}). Popraw go albo przywróć z kopii – klasy wrócą bez restartu serwera.");
    }

    private void Load()
    {
        try
        {
            _classes = File.Exists(_file) ? Parse(File.ReadAllText(_file)) : [];
            _broken = false;
        }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException)
        {
            _broken = true;
            _logger?.LogWarning(e, "Nie udało się odczytać klas z {File} – klasy w tym pokoju są wyłączone", _file);
        }
    }

    /// <exception cref="JsonException">To nie jest lista klas.</exception>
    private static List<SchoolClass> Parse(string json)
    {
        var classes = JsonSerializer.Deserialize<List<SchoolClass?>>(json, Json) ?? [];
        if (classes.Any(c => c is not { Id.Length: > 0, Name.Length: > 0, Students: not null } || c.Students.Any(s => s is not { Id.Length: > 0, Name.Length: > 0 })))
            throw new JsonException("Klasa bez id, nazwy albo listy uczniów.");
        return classes.OfType<SchoolClass>().ToList();
    }

    // Najpierw plik, potem pamięć: gdy zapis się nie uda, zmiana nie obowiązuje, a nauczyciel widzi błąd.
    private void Write(IReadOnlyList<SchoolClass> classes)
    {
        var temp = _file + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(classes, Json), new UTF8Encoding(false));
        File.Move(temp, _file, overwrite: true);
        _classes = classes;
    }
}

/// <summary>Nazwiska z list klas: czyszczenie wpisanych i skróty „Imię N.”, które widzą uczniowie.</summary>
public static class StudentNames
{
    /// <summary>Pojedyncze spacje między słowami; null, gdy puste albo dłuższe niż <see cref="RoomClasses.MaxNameLength"/>.</summary>
    public static string? Clean(string? value)
    {
        var text = string.Join(' ', (value ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return text.Length is > 0 and <= RoomClasses.MaxNameLength ? text : null;
    }

    /// <summary>„Jan Maria Kowalski” → (Kowalski, „Jan Maria”): nazwisko to ostatnie słowo; samo jedno słowo liczy się jako nazwisko.</summary>
    public static (string Last, string First) Split(string name)
    {
        var words = name.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return (words[^1], string.Join(' ', words[..^1]));
    }

    /// <summary>„Kowalski Jan Maria” – jak w dzienniku.</summary>
    public static string SurnameFirst(string name)
    {
        var (last, first) = Split(name);
        return first.Length == 0 ? last : $"{last} {first}";
    }

    /// <summary>
    /// Krótkie etykiety „Imię N.” (pierwsze słowo to imię, ostatnie – nazwisko, drugie imię pomijamy) – przy dwóch
    /// takich samych dłuższy kawałek nazwiska („Ania Ko.”, „Ania Kr.”), a gdy nazwiska są identyczne – pełne nazwisko i numer.
    /// </summary>
    public static IReadOnlyDictionary<string, string> Labels(IReadOnlyList<ClassStudent> students)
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
}

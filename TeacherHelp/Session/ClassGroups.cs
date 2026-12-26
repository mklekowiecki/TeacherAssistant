using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace TeacherHelp.Session;

/// <summary>
/// Grupy A/B/C zapamiętane w pokoju, osobno dla każdej jego klasy (<c>pokoje/&lt;kod&gt;/grupy.json</c>): następna lekcja
/// z tą klasą zaczyna od ostatnio ustawionych. Pokój ma zwykle jeden nauczyciel, więc nikt inny nie zmieni mu podziału.
/// Kluczem jest nazwisko (<see cref="LessonInput.NameKey"/>), bo uczeń lekcji nie ma id z listy klasy. Thread-safe.
/// </summary>
public sealed class ClassGroups
{
    public const string FileName = "grupy.json";

    private static readonly JsonSerializerOptions Json = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, // polskie litery wprost
    };

    private readonly Lock _lock = new();
    private readonly string _file;
    private readonly ILogger? _logger;
    /// <summary>Id klasy → nazwisko → grupa.</summary>
    private readonly Dictionary<string, Dictionary<string, string>> _groups;

    public ClassGroups(string file, ILogger? logger = null)
    {
        _file = file;
        _logger = logger;
        _groups = Read();
    }

    /// <summary>Zapamiętana grupa ucznia; null, gdy nie było żadnej.</summary>
    public string? Get(string classId, string name)
    {
        lock (_lock) return LessonInput.NormalizeCategory(_groups.GetValueOrDefault(classId)?.GetValueOrDefault(LessonInput.NameKey(name)));
    }

    /// <summary>Zapamiętuje grupy uczniów klasy (null = bez grupy). Pozostałych uczniów nie rusza.</summary>
    public void Set(string classId, IEnumerable<(string Name, string? Category)> students)
    {
        lock (_lock)
        {
            if (!_groups.TryGetValue(classId, out var groups)) _groups[classId] = groups = [];
            foreach (var (name, category) in students)
                if (category is null) groups.Remove(LessonInput.NameKey(name));
                else groups[LessonInput.NameKey(name)] = category;
            if (groups.Count == 0) _groups.Remove(classId);
            Write();
        }
    }

    /// <summary>Czy pokój pamięta grupy tej klasy.</summary>
    public bool Knows(string classId)
    {
        lock (_lock) return _groups.ContainsKey(classId);
    }

    /// <summary>Klasa usunięta – jej grupy nie są już potrzebne.</summary>
    public void Forget(string classId)
    {
        lock (_lock)
            if (_groups.Remove(classId)) Write();
    }

    private Dictionary<string, Dictionary<string, string>> Read()
    {
        try
        {
            if (File.Exists(_file)
                && JsonSerializer.Deserialize<Dictionary<string, Dictionary<string, string>?>>(File.ReadAllText(_file), Json) is { } saved)
                return saved.Where(c => c.Value is not null).ToDictionary(c => c.Key, c => c.Value!);
        }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException)
        {
            _logger?.LogWarning(e, "Nie udało się odczytać grup z {File} – uczniowie zaczną bez zapamiętanych grup", _file);
        }
        return [];
    }

    // Nieudany zapis nie psuje lekcji: grupa działa w niej dalej, tylko następna lekcja jej nie zobaczy.
    private void Write()
    {
        try
        {
            var temp = _file + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(_groups, Json), new UTF8Encoding(false));
            File.Move(temp, _file, overwrite: true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            _logger?.LogWarning(e, "Nie udało się zapisać grup w {File}", _file);
        }
    }
}

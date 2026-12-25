using System.Text.Encodings.Web;
using System.Text.Json;

namespace TeacherHelp.Session;

/// <summary>Scenariusz: nazwany układ planszy do wczytania na dowolną planszę. BuiltIn – z programu, nie da się go zmienić.</summary>
public sealed record MbotScenario(string Name, MbotLayout Layout, bool BuiltIn = false);

/// <summary>Scenariusze nauczyciela (<c>mbot/scenariusze.json</c>) i wbudowane Zagrody. Nazwa jest kluczem.</summary>
public sealed class MbotScenarios(string root)
{
    public const string FileName = "scenariusze.json";

    // Pierwszy jest domyślny przy zakładaniu planszy w panelu.
    private static readonly IReadOnlyList<MbotScenario> BuiltIn =
        [new("Zagroda dla klasy", MbotLayout.ZagrodaForClass, true), new("Zagroda", MbotLayout.Zagroda, true)];

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private readonly Lock _lock = new();
    private readonly string _file = Path.Combine(root, FileName);

    public IReadOnlyList<MbotScenario> List()
    {
        lock (_lock) return [.. BuiltIn, .. Read().OrderBy(s => s.Name, StringComparer.CurrentCultureIgnoreCase)];
    }

    /// <summary>Zapisuje nowy albo zastępuje istniejący scenariusz o tej nazwie.</summary>
    /// <exception cref="FormatException">Zła nazwa albo niepoprawny układ (komunikat dla nauczyciela).</exception>
    public void Save(string? name, MbotLayout? layout)
    {
        if (name?.Trim() is not { Length: > 0 and <= MbotBoards.MaxNameLength } trimmed)
            throw new FormatException($"Nazwa scenariusza musi mieć od 1 do {MbotBoards.MaxNameLength} znaków.");
        if (BuiltIn.Any(s => Same(s.Name, trimmed))) throw new FormatException($"„{trimmed}” to scenariusz z programu – podaj inną nazwę.");
        if (layout is null) throw new FormatException("Niepełny układ planszy.");
        if (layout.Problem() is { } problem) throw new FormatException(problem);
        lock (_lock) Write([.. Read().Where(s => !Same(s.Name, trimmed)), new MbotScenario(trimmed, layout)]);
    }

    public bool Delete(string? name)
    {
        lock (_lock)
        {
            var all = Read();
            if (all.RemoveAll(s => Same(s.Name, name)) == 0) return false;
            Write(all);
            return true;
        }
    }

    private static bool Same(string a, string? b) => string.Equals(a, b?.Trim(), StringComparison.CurrentCultureIgnoreCase);

    private void Write(List<MbotScenario> scenarios)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_file)!);
        var temp = _file + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(scenarios, Json));
        File.Move(temp, _file, overwrite: true);
    }

    private List<MbotScenario> Read()
    {
        if (!File.Exists(_file)) return [];
        try
        {
            return [.. (JsonSerializer.Deserialize<List<MbotScenario?>>(File.ReadAllText(_file), Json) ?? [])
                .OfType<MbotScenario>().Where(s => s is { Name.Length: > 0, Layout: not null } && s.Layout.Problem() is null)
                .Select(s => s with { BuiltIn = false })];
        }
        catch (JsonException)
        {
            // Uszkodzony plik odkładamy na bok – następny zapis nie może go nadpisać.
            File.Move(_file, _file + ".uszkodzony", overwrite: true);
            return [];
        }
    }
}

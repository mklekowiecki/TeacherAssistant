using System.Text;

namespace TeacherHelp.Session;

/// <summary>Zapisana lekcja na liście w oknie startowym. Broken – katalog bez poprawnego lekcja.json (można go tylko usunąć).</summary>
public sealed record SavedLesson(
    string Name,
    string? ClassName,
    string? Topic,
    DateOnly? Date,
    int Tasks,
    int Students,
    DateTime Modified,
    bool Broken = false);

/// <summary>
/// Zapisy lekcji na serwerze: każdy w osobnym katalogu <c>klasa_RRRR-MM-DD_temat/</c>
/// z plikami <c>lekcja.json</c> (pełny stan) i <c>wyniki.csv</c> (do Excela).
/// Ten sam układ będzie miał eksport ZIP.
/// </summary>
public sealed class LessonStore
{
    public const string StateFile = "lekcja.json";
    public const string ResultsFile = "wyniki.csv";

    public string Root { get; }

    public LessonStore(string root)
    {
        Root = Path.GetFullPath(root);
        Directory.CreateDirectory(Root);
    }

    public bool Exists(string name) => DirFor(name) is { } dir && Directory.Exists(dir);

    /// <summary>Zapisuje stan pod nazwą z <see cref="LessonInfo.SaveName"/> (nadpisuje). Najpierw do pliku tymczasowego – przerwa w prądzie nie zostawi połowy pliku.</summary>
    public void Save(LessonSnapshot snapshot)
    {
        var dir = DirFor(snapshot.State.Info.SaveName) ?? throw new ArgumentException("Nieprawidłowa nazwa zapisu.");
        Directory.CreateDirectory(dir);
        WriteAtomic(Path.Combine(dir, StateFile), new UTF8Encoding(false).GetBytes(snapshot.State.ToJson()));
        WriteAtomic(Path.Combine(dir, ResultsFile), Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(snapshot.Csv)).ToArray());
    }

    /// <summary><see cref="FileNotFoundException"/>, gdy nie ma takiego zapisu; <see cref="FormatException"/>, gdy jest uszkodzony.</summary>
    public LessonState Load(string name)
    {
        var path = DirFor(name) is { } dir ? Path.Combine(dir, StateFile) : null;
        if (path is null || !File.Exists(path)) throw new FileNotFoundException("Nie ma takiego zapisu.");
        return LessonState.FromJson(File.ReadAllText(path, Encoding.UTF8));
    }

    /// <summary>Najpierw ostatnio zmieniane.</summary>
    public IReadOnlyList<SavedLesson> List()
    {
        var result = new List<SavedLesson>();
        foreach (var dir in Directory.EnumerateDirectories(Root))
        {
            var name = Path.GetFileName(dir);
            var path = Path.Combine(dir, StateFile);
            try
            {
                var state = LessonState.FromJson(File.ReadAllText(path, Encoding.UTF8));
                result.Add(new SavedLesson(name, state.ClassName, state.Topic, state.Date, state.Tasks.Count, state.Students.Count,
                    File.GetLastWriteTime(path)));
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or FormatException)
            {
                result.Add(new SavedLesson(name, null, null, null, 0, 0, Directory.GetLastWriteTime(dir), Broken: true));
            }
        }
        return result.OrderByDescending(s => s.Modified).ToList();
    }

    public bool Delete(string name)
    {
        if (DirFor(name) is not { } dir || !Directory.Exists(dir)) return false;
        Directory.Delete(dir, recursive: true);
        return true;
    }

    // Nazwa przychodzi z adresu URL – pilnujemy, żeby nie wyszła poza katalog zapisów.
    private string? DirFor(string? name)
    {
        if (string.IsNullOrWhiteSpace(name) || name is "." or ".." || name.IndexOfAny(['/', '\\', ':', '\0']) >= 0
            || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
            return null;
        var dir = Path.GetFullPath(Path.Combine(Root, name));
        return Path.GetDirectoryName(dir) == Root ? dir : null;
    }

    private static void WriteAtomic(string path, byte[] content)
    {
        var temp = path + ".tmp";
        File.WriteAllBytes(temp, content);
        File.Move(temp, path, overwrite: true);
    }
}

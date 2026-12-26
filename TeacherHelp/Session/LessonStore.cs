using System.IO.Compression;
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
    bool Broken = false,
    int Files = 0);

/// <summary>
/// Zapisy lekcji na serwerze: każdy w osobnym katalogu <c>klasa_RRRR-MM-DD_temat/</c> z plikami
/// <c>lekcja.json</c> (pełny stan), <c>wyniki.csv</c> (do Excela) i podkatalogami <c>pliki/</c>
/// (zawartość udostępnionych plików pod ich Id; oryginalne nazwy są w lekcja.json), <c>obrazy/</c> (obrazki z treści zadań)
/// i <c>rezultaty/</c> (obrazki z odpowiedzi uczniów).
/// Eksport ZIP ma dokładnie ten sam układ.
/// </summary>
public sealed class LessonStore
{
    public const string StateFile = "lekcja.json";
    public const string ResultsFile = "wyniki.csv";
    public const string FilesDir = "pliki";
    public const string ImagesDir = "obrazy";
    public const string ResultImagesDir = "rezultaty";
    /// <summary>Limit rozpakowanej zawartości ZIP-a (ochrona przed „bombą ZIP”).</summary>
    public const long MaxUnpackedBytes = 4L * 1024 * 1024 * 1024;

    public string Root { get; }

    public LessonStore(string root)
    {
        Root = Path.GetFullPath(root);
        Directory.CreateDirectory(Root);
    }

    public bool Exists(string name) => DirFor(name) is { } dir && Directory.Exists(dir);

    /// <summary>
    /// Zapisuje stan pod nazwą z <see cref="LessonInfo.SaveName"/> (nadpisuje). Najpierw dokopiowuje nowe pliki
    /// (<paramref name="openFile"/> otwiera zawartość po Id) i usuwa już nieudostępniane, potem zapisuje lekcja.json.
    /// Każdy plik najpierw do pliku tymczasowego – przerwa w prądzie nie zostawi połowy.
    /// </summary>
    public void Save(LessonSnapshot snapshot, Func<string, Stream?>? openFile = null)
    {
        var dir = DirFor(snapshot.State.Info.SaveName) ?? throw new ArgumentException("Nieprawidłowa nazwa zapisu.");
        Directory.CreateDirectory(dir);
        SyncFiles(Path.Combine(dir, FilesDir), (snapshot.State.Files ?? []).Select(f => f.Id), openFile);
        SyncFiles(Path.Combine(dir, ImagesDir), (snapshot.State.Images ?? []).Select(i => i.Id), openFile);
        SyncFiles(Path.Combine(dir, ResultImagesDir), (snapshot.State.ResultImages ?? []).Select(i => i.Id), openFile);
        WriteAtomic(Path.Combine(dir, StateFile), new UTF8Encoding(false).GetBytes(snapshot.State.ToJson()));
        WriteAtomic(Path.Combine(dir, ResultsFile), Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(snapshot.Csv)).ToArray());
    }

    private static void SyncFiles(string filesDir, IEnumerable<string> ids, Func<string, Stream?>? openFile)
    {
        var wanted = ids.Where(FileId.IsValid).ToHashSet();
        if (wanted.Count > 0) Directory.CreateDirectory(filesDir);
        foreach (var id in wanted)
        {
            var target = Path.Combine(filesDir, id);
            if (File.Exists(target)) continue; // zawartość pliku o danym Id się nie zmienia
            using var source = openFile?.Invoke(id);
            if (source is null) continue; // plik właśnie usunięty – zniknie też z listy przy następnym zapisie
            var temp = target + ".tmp";
            using (var output = File.Create(temp)) source.CopyTo(output);
            File.Move(temp, target, overwrite: true);
        }
        if (!Directory.Exists(filesDir)) return;
        foreach (var path in Directory.EnumerateFiles(filesDir))
            if (!wanted.Contains(Path.GetFileName(path)))
                try { File.Delete(path); } catch (IOException) { /* plik w użyciu (np. pakowany do ZIP-a) – usuniemy później */ }
    }

    /// <summary><see cref="FileNotFoundException"/>, gdy nie ma takiego zapisu; <see cref="FormatException"/>, gdy jest uszkodzony.</summary>
    public LessonState Load(string name)
    {
        var path = DirFor(name) is { } dir ? Path.Combine(dir, StateFile) : null;
        if (path is null || !File.Exists(path)) throw new FileNotFoundException("Nie ma takiego zapisu.");
        return LessonState.FromJson(File.ReadAllText(path, Encoding.UTF8));
    }

    /// <summary>
    /// Kopiuje zawartość plików zapisu <paramref name="name"/> do <paramref name="storage"/> (na czas lekcji).
    /// Zwraca stan bez plików, których brakuje na dysku (np. ktoś je ręcznie usunął).
    /// </summary>
    public async Task<LessonState> CopyFilesAsync(string name, LessonState state, FileStorage storage, CancellationToken ct)
    {
        var dir = DirFor(name) ?? throw new FileNotFoundException("Nie ma takiego zapisu.");
        var files = new List<LessonStateFile>();
        foreach (var f in state.Files ?? [])
            if (f is not null && await CopyAsync(Path.Combine(dir, FilesDir), f.Id) is { } size) files.Add(f with { Size = size });
        var images = new List<LessonStateImage>();
        foreach (var i in state.Images ?? [])
            if (i is not null && await CopyAsync(Path.Combine(dir, ImagesDir), i.Id) is not null) images.Add(i);
        var results = new List<LessonStateImage>();
        foreach (var i in state.ResultImages ?? [])
            if (i is not null && await CopyAsync(Path.Combine(dir, ResultImagesDir), i.Id) is not null) results.Add(i);
        return state with { Files = files, Images = images, ResultImages = results };

        async Task<long?> CopyAsync(string from, string id)
        {
            var path = FileId.IsValid(id) ? Path.Combine(from, id) : null;
            if (path is null || !File.Exists(path)) return null;
            await using var source = File.OpenRead(path);
            return await storage.SaveAsync(id, source, ct);
        }
    }

    /// <summary>Najpierw ostatnio zmieniane. Katalogi z kropką na początku to robocze katalogi importu.</summary>
    public IReadOnlyList<SavedLesson> List()
    {
        return States().Select(save =>
        {
            var dir = Path.Combine(Root, save.Name);
            return save.State is { } state
                ? new SavedLesson(save.Name, state.ClassName, state.Topic, state.Date, state.Tasks.Count, state.Students.Count,
                    File.GetLastWriteTime(Path.Combine(dir, StateFile)), Files: state.Files?.Count ?? 0)
                : new SavedLesson(save.Name, null, null, null, 0, 0, Directory.GetLastWriteTime(dir), Broken: true);
        }).OrderByDescending(s => s.Modified).ToList();
    }

    /// <summary>
    /// Stany wszystkich zapisów; null = zapis uszkodzony. Zapisu <paramref name="except"/> nie otwiera (trwająca lekcja, którą
    /// autozapis właśnie podmienia).
    /// </summary>
    public IEnumerable<(string Name, LessonState? State)> States(string? except = null)
    {
        foreach (var dir in Directory.EnumerateDirectories(Root))
        {
            var name = Path.GetFileName(dir);
            if (name.StartsWith('.') || string.Equals(name, except, StringComparison.OrdinalIgnoreCase)) continue;
            LessonState? state = null;
            try { state = LessonState.FromJson(File.ReadAllText(Path.Combine(dir, StateFile), Encoding.UTF8)); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or FormatException) { /* uszkodzony */ }
            yield return (name, state);
        }
    }

    public bool Delete(string name)
    {
        if (DirFor(name) is not { } dir || !Directory.Exists(dir)) return false;
        Directory.Delete(dir, recursive: true);
        return true;
    }

    /// <summary>Pakuje zapis do ZIP-a (ten sam układ co katalog). <see cref="FileNotFoundException"/>, gdy nie ma zapisu.</summary>
    public void WriteZip(string name, Stream output)
    {
        if (DirFor(name) is not { } dir || !File.Exists(Path.Combine(dir, StateFile))) throw new FileNotFoundException("Nie ma takiego zapisu.");
        using var zip = new ZipArchive(output, ZipArchiveMode.Create, leaveOpen: true);
        zip.CreateEntryFromFile(Path.Combine(dir, StateFile), StateFile, CompressionLevel.Optimal);
        if (File.Exists(Path.Combine(dir, ResultsFile)))
            zip.CreateEntryFromFile(Path.Combine(dir, ResultsFile), ResultsFile, CompressionLevel.Optimal);
        foreach (var sub in new[] { FilesDir, ImagesDir, ResultImagesDir })
        {
            var filesDir = Path.Combine(dir, sub);
            if (!Directory.Exists(filesDir)) continue;
            foreach (var path in Directory.EnumerateFiles(filesDir))
                if (FileId.IsValid(Path.GetFileName(path)))
                    zip.CreateEntryFromFile(path, $"{sub}/{Path.GetFileName(path)}", CompressionLevel.Fastest);
        }
    }

    /// <summary>
    /// Czyta lekcja.json z ZIP-a. Akceptuje też ZIP z katalogiem zapisu w środku (ktoś spakował cały folder).
    /// <see cref="FormatException"/>, gdy to nie jest eksport lekcji.
    /// </summary>
    public static (LessonState State, string Prefix) ReadZip(ZipArchive zip)
    {
        var entry = zip.Entries
            .Where(e => EntryPath(e).EndsWith(StateFile, StringComparison.OrdinalIgnoreCase)
                && EntryPath(e)[..^StateFile.Length] is var p && (p.Length == 0 || p.EndsWith('/') && p.Count(c => c == '/') == 1))
            .OrderBy(e => EntryPath(e).Length)
            .FirstOrDefault()
            ?? throw new FormatException($"W pliku ZIP nie ma {StateFile} – to nie jest eksport lekcji.");
        if (entry.Length > 50L * 1024 * 1024) throw new FormatException($"{StateFile} jest za duży.");
        using var reader = new StreamReader(entry.Open(), Encoding.UTF8);
        var state = LessonState.FromJson(reader.ReadToEnd());
        LessonInfo.Create(state.ClassName, state.Topic, state.Date); // poprawna klasa i temat – od nich zależy nazwa
        return (state, EntryPath(entry)[..^StateFile.Length]);
    }

    /// <summary>
    /// Rozpakowuje ZIP jako zapis <c>state.Info.SaveName</c>, zastępując istniejący. Bierze tylko lekcja.json,
    /// wyniki.csv i pliki wymienione w lekcja.json (nic nie wyjdzie poza katalog zapisu). Zwraca nazwę zapisu.
    /// </summary>
    public string InstallZip(ZipArchive zip, LessonState state, string prefix)
    {
        var name = state.Info.SaveName;
        var target = DirFor(name) ?? throw new FormatException("Nieprawidłowa nazwa zapisu.");
        var ids = (state.Files ?? []).Select(f => f?.Id).Where(FileId.IsValid).ToHashSet();
        var imageIds = (state.Images ?? []).Select(i => i?.Id).Where(FileId.IsValid).ToHashSet();
        var resultIds = (state.ResultImages ?? []).Select(i => i?.Id).Where(FileId.IsValid).ToHashSet();

        var entries = new List<(ZipArchiveEntry Entry, string Path)>();
        long total = 0;
        foreach (var e in zip.Entries)
        {
            var path = EntryPath(e);
            if (!path.StartsWith(prefix, StringComparison.Ordinal)) continue;
            var rel = path[prefix.Length..];
            var accepted = rel.Equals(StateFile, StringComparison.OrdinalIgnoreCase) ? StateFile
                : rel.Equals(ResultsFile, StringComparison.OrdinalIgnoreCase) ? ResultsFile
                : rel.StartsWith(FilesDir + "/", StringComparison.OrdinalIgnoreCase) && ids.Contains(rel[(FilesDir.Length + 1)..])
                    ? $"{FilesDir}/{rel[(FilesDir.Length + 1)..]}"
                : rel.StartsWith(ImagesDir + "/", StringComparison.OrdinalIgnoreCase) && imageIds.Contains(rel[(ImagesDir.Length + 1)..])
                    ? $"{ImagesDir}/{rel[(ImagesDir.Length + 1)..]}"
                : rel.StartsWith(ResultImagesDir + "/", StringComparison.OrdinalIgnoreCase) && resultIds.Contains(rel[(ResultImagesDir.Length + 1)..])
                    ? $"{ResultImagesDir}/{rel[(ResultImagesDir.Length + 1)..]}" : null;
            if (accepted is null) continue;
            total += e.Length;
            if (total > MaxUnpackedBytes) throw new FormatException("Zawartość ZIP-a jest za duża.");
            entries.Add((e, accepted));
        }

        var temp = Path.Combine(Root, $".import-{Guid.NewGuid():N}");
        try
        {
            Directory.CreateDirectory(Path.Combine(temp, FilesDir));
            Directory.CreateDirectory(Path.Combine(temp, ImagesDir));
            Directory.CreateDirectory(Path.Combine(temp, ResultImagesDir));
            foreach (var (entry, path) in entries)
                entry.ExtractToFile(Path.Combine(temp, path.Replace('/', Path.DirectorySeparatorChar)), overwrite: true);
            if (Directory.Exists(target)) Directory.Delete(target, recursive: true);
            Directory.Move(temp, target);
        }
        finally
        {
            if (Directory.Exists(temp)) Directory.Delete(temp, recursive: true);
        }
        return name;
    }

    private static string EntryPath(ZipArchiveEntry e) => e.FullName.Replace('\\', '/');

    // Nazwa przychodzi z adresu URL – pilnujemy, żeby nie wyszła poza katalog zapisów.
    private string? DirFor(string? name)
    {
        if (string.IsNullOrWhiteSpace(name) || name.StartsWith('.') || name.IndexOfAny(['/', '\\', ':', '\0']) >= 0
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

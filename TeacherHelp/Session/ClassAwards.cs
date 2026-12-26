using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace TeacherHelp.Session;

/// <summary>
/// Nagroda w katalogu pokoju. Obrazek to <paramref name="Emoji"/> albo plik <paramref name="Image"/> z katalogu nagród.
/// Removed: usunięta z katalogu – nie da się jej przyznać, ale przyznane odznaki zostają.
/// </summary>
public sealed record AwardKind(string Id, string Title, string? Emoji, string? Image = null, bool Removed = false);

/// <summary>
/// Przyznana odznaka. StudentId – id ucznia z listy klasy; nazwisko i klasa z dnia przyznania, żeby dało się ją rozpoznać, gdy ucznia
/// nie ma już na liście. Topic – temat lekcji, jeśli trwała. Seen – uczeń widział już animację.
/// </summary>
public sealed record Award(string Id, string KindId, string ClassId, string ClassName, string StudentId, string StudentName,
    DateTime Given, string? Topic = null, string? Note = null, bool Seen = false);

/// <summary>Odznaka do pokazania, z tytułem i obrazkiem z katalogu. Year – rok, w którym zaczął się rok szkolny.</summary>
public sealed record AwardView(string Id, string Title, string? Emoji, string? Image, DateOnly Date, int Year, string? Topic, string? Note, bool Seen);

/// <summary>Odznaki jednego ucznia od najnowszej; CurrentYear – bieżący rok szkolny.</summary>
public sealed record StudentAwards(int CurrentYear, IReadOnlyList<AwardView> Awards);

public sealed record AwardStudent(string Id, string Name, IReadOnlyList<AwardView> Awards);

/// <summary>LinkKey: klucz linku dla uczniów (null = nauczyciel jeszcze go nie utworzył).</summary>
public sealed record AwardClass(string Id, string Name, string? LinkKey, IReadOnlyList<AwardStudent> Students);

/// <summary>Odznaki ucznia, którego nie ma na żadnej liście w pokoju (poprawione nazwisko, inna klasa, usunięta klasa).</summary>
public sealed record AwardOrphan(string Id, string Name, string ClassName, IReadOnlyList<AwardView> Awards);

/// <summary>Strona „Nagrody” nauczyciela.</summary>
public sealed record AwardsOverview(int CurrentYear, IReadOnlyList<AwardKind> Kinds, IReadOnlyList<AwardClass> Classes, IReadOnlyList<AwardOrphan> Orphans);

/// <summary>
/// Nagrody w pokoju: katalog, przyznane odznaki i klucze linków (<c>pokoje/&lt;kod&gt;/nagrody.json</c>, obrazki w <c>.nagrody/</c>).
/// Nagrody przyznaje tylko nauczyciel. Nie należą do lekcji, więc usunięcie jej zapisu ich nie rusza. Thread-safe.
/// Wyjątki metod nauczyciela: <see cref="ArgumentException"/> – złe dane, <see cref="InvalidOperationException"/> – uszkodzony plik,
/// <see cref="IOException"/> i <see cref="UnauthorizedAccessException"/> – zmiana się nie zapisała (i nie obowiązuje).
/// </summary>
public sealed class ClassAwards
{
    public const string FileName = "nagrody.json";
    /// <summary>Z kropką, bo katalog bez niej <see cref="LessonStore"/> pokazałby jako uszkodzony zapis lekcji.</summary>
    public const string ImagesDir = ".nagrody";
    public const int MaxTitleLength = 40;
    public const int MaxNoteLength = 200;
    public const int MaxKinds = 50;
    public const int MaxImageBytes = DoorLockService.MaxImageBytes;
    private const int LinkKeyLength = 20;

    private static readonly (string Title, string Emoji)[] DefaultKinds =
    [
        ("Pracuję samodzielnie", "🎯"), ("Pomagam innym", "🤝"), ("Mistrz/yni Technologii", "🛠️"), ("Mistrz/yni Programowania", "💻"),
        ("Pomocnik roku", "🏆"),
    ];

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, // polskie litery wprost
    };

    /// <summary>Zawartość pliku. Links: id klasy → klucz linku.</summary>
    private sealed record AwardsFile(IReadOnlyList<AwardKind> Kinds, IReadOnlyList<Award> Awards, IReadOnlyDictionary<string, string> Links);

    private readonly Lock _lock = new();
    private readonly string _file;
    private readonly string _imagesDir;
    private readonly TimeProvider _clock;
    private readonly ILogger? _logger;
    private AwardsFile _data = Empty();
    /// <summary>Pliku nie da się odczytać: nie nadpisujemy go, bo przepadłby cały rok.</summary>
    private bool _broken;

    /// <summary>Zmiana widoczna dla nauczyciela albo ucznia (poza samym obejrzeniem animacji).</summary>
    public event Action? Changed;

    public ClassAwards(string roomDir, TimeProvider? clock = null, ILogger? logger = null)
    {
        _file = Path.Combine(roomDir, FileName);
        _imagesDir = Path.Combine(roomDir, ImagesDir);
        _clock = clock ?? TimeProvider.System;
        _logger = logger;
        Load();
    }

    /// <summary>Rok, w którym zaczął się rok szkolny (od 1 września): 2026 dla 2026/2027.</summary>
    public static int SchoolYear(DateTime day) => day.Month >= 9 ? day.Year : day.Year - 1;

    // ---------- Odczyt ----------

    /// <summary>Katalog, klasy pokoju z odznakami uczniów i odznaki uczniów spoza list. Uszkodzony plik próbujemy tu odczytać ponownie.</summary>
    public AwardsOverview Overview(IReadOnlyList<SchoolClass> classes)
    {
        lock (_lock)
        {
            EnsureReadable();
            var byStudent = _data.Awards.ToLookup(a => a.StudentId);
            var listed = classes.SelectMany(c => c.Students).Select(s => s.Id).ToHashSet();
            return new AwardsOverview(CurrentYear, _data.Kinds.Where(k => !k.Removed).ToList(),
                classes.Select(c => new AwardClass(c.Id, c.Name, _data.Links.GetValueOrDefault(c.Id),
                    c.Students.Select(s => new AwardStudent(s.Id, s.Name, Views(byStudent[s.Id]))).ToList())).ToList(),
                byStudent.Where(g => !listed.Contains(g.Key)).Select(g => (Last: g.MaxBy(a => a.Given)!, All: Views(g)))
                    .OrderBy(o => o.Last.ClassName, StringComparer.CurrentCultureIgnoreCase)
                    .ThenBy(o => o.Last.StudentName, StringComparer.CurrentCultureIgnoreCase)
                    .Select(o => new AwardOrphan(o.Last.StudentId, o.Last.StudentName, o.Last.ClassName, o.All)).ToList());
        }
    }

    /// <summary>Odznaki ucznia. Null, dopóki nauczyciel nie używa nagród w tym pokoju (albo plik jest uszkodzony) – uczeń nie widzi wtedy nic.</summary>
    public StudentAwards? For(string studentId)
    {
        lock (_lock)
            return _broken || !File.Exists(_file) ? null : new StudentAwards(CurrentYear, Views(_data.Awards.Where(a => a.StudentId == studentId)));
    }

    /// <summary>Id klasy, do której prowadzi link dla uczniów; null, gdy klucz jest nieznany albo już zmieniony.</summary>
    public string? ClassOfLink(string? key)
    {
        if (string.IsNullOrEmpty(key)) return null;
        lock (_lock) return _data.Links.Where(l => l.Value == key).Select(l => l.Key).FirstOrDefault();
    }

    /// <summary>Czy uczniowie tej klasy mają w pokoju odznaki albo link do nich.</summary>
    public bool Knows(string classId)
    {
        lock (_lock) return _data.Links.ContainsKey(classId) || _data.Awards.Any(a => a.ClassId == classId);
    }

    /// <summary>Obrazek nagrody z katalogu (także usuniętej – odznaki zostają): ścieżka i typ.</summary>
    public (string Path, string ContentType)? Image(string? name)
    {
        lock (_lock)
        {
            if (name is null || _data.Kinds.All(k => k.Image != name)) return null;
        }
        var type = Path.GetExtension(name) switch { ".jpg" => "image/jpeg", ".png" => "image/png", ".webp" => "image/webp", _ => null };
        var path = ImagePath(name);
        return type is not null && File.Exists(path) ? (path, type) : null;
    }

    // ---------- Katalog ----------

    /// <summary>
    /// Nowa nagroda (id == null) albo zmiana istniejącej, także na przyznanych odznakach. Obrazek: nowy plik, dotychczasowy
    /// (<paramref name="keepImage"/>) albo emoji. Null – nie ma takiej nagrody.
    /// </summary>
    public AwardKind? SaveKind(string? id, string? title, string? emoji, byte[]? image = null, bool keepImage = false)
    {
        var cleanTitle = Clean(title, "Tytuł", MaxTitleLength) ?? throw new ArgumentException("Podaj tytuł nagrody.");
        var extension = image is null ? null
            : DoorLockService.ImageExtension(image) ?? throw new ArgumentException("Obrazek: obsługiwane są pliki JPEG, PNG i WebP.");
        if (image?.Length > MaxImageBytes) throw new ArgumentException($"Obrazek jest za duży (limit {MaxImageBytes / 1024 / 1024} MB).");
        AwardKind saved;
        lock (_lock)
        {
            EnsureReadable();
            var old = id is null ? null : _data.Kinds.FirstOrDefault(k => k.Id == id && !k.Removed);
            if (id is not null && old is null) return null;
            if (old is null && _data.Kinds.Count(k => !k.Removed) >= MaxKinds) throw new ArgumentException($"Katalog mieści najwyżej {MaxKinds} nagród.");
            // Nowa losowa nazwa przy każdej zmianie – przeglądarka nie pokaże starego obrazka z pamięci.
            var file = image is not null ? $"{FileId.New()}.{extension}" : keepImage ? old?.Image : null;
            saved = new AwardKind(old?.Id ?? FileId.New(), cleanTitle, file is null ? CleanEmoji(emoji) : null, file);
            try
            {
                if (image is not null)
                {
                    Directory.CreateDirectory(_imagesDir);
                    File.WriteAllBytes(ImagePath(file!), image);
                }
                Save(_data with { Kinds = old is null ? [.. _data.Kinds, saved] : _data.Kinds.Select(k => k.Id == saved.Id ? saved : k).ToList() });
            }
            catch
            {
                if (image is not null) DeleteImage(file);
                throw;
            }
            if (old?.Image != file) DeleteImage(old?.Image);
        }
        Changed?.Invoke();
        return saved;
    }

    /// <summary>Usuwa nagrodę z katalogu. Przyznane odznaki zostają uczniom, razem z tytułem i obrazkiem.</summary>
    public bool RemoveKind(string id)
    {
        lock (_lock)
        {
            EnsureReadable();
            if (_data.Kinds.FirstOrDefault(k => k.Id == id && !k.Removed) is not { } kind) return false;
            var used = _data.Awards.Any(a => a.KindId == id);
            Save(_data with { Kinds = used ? _data.Kinds.Select(k => k.Id == id ? k with { Removed = true } : k).ToList()
                : _data.Kinds.Where(k => k.Id != id).ToList() });
            if (!used) DeleteImage(kind.Image);
        }
        Changed?.Invoke();
        return true;
    }

    // ---------- Odznaki ----------

    /// <summary>Przyznaje nagrodę uczniowi z klasy. Tę samą można dać wiele razy. False – nie ma już takiej nagrody albo ucznia.</summary>
    public bool Give(string? kindId, SchoolClass cls, string studentId, string? note = null, string? topic = null)
    {
        var cleanNote = Clean(note, "Opis", MaxNoteLength);
        if (cls.Students.FirstOrDefault(s => s.Id == studentId) is not { } student) return false;
        return Change(d => d.Kinds.Any(k => k.Id == kindId && !k.Removed)
            ? d with { Awards = [.. d.Awards, new Award(FileId.New(), kindId!, cls.Id, cls.Name, student.Id, student.Name,
                _clock.GetLocalNow().DateTime, topic, cleanNote)] }
            : null);
    }

    /// <summary>Cofa przyznaną odznakę (pomyłka).</summary>
    public bool TakeBack(string awardId) =>
        Change(d => d.Awards.Any(a => a.Id == awardId) ? WithoutAwards(d, a => a.Id == awardId) : null);

    /// <summary>Przenosi wszystkie odznaki na ucznia z klasy (po poprawieniu literówki albo zmianie klasy).</summary>
    public bool Move(string fromStudentId, SchoolClass cls, string toStudentId)
    {
        if (cls.Students.FirstOrDefault(s => s.Id == toStudentId) is not { } student) return false;
        return Change(d => d.Awards.Any(a => a.StudentId == fromStudentId)
            ? d with { Awards = d.Awards.Select(a => a.StudentId != fromStudentId ? a
                : a with { ClassId = cls.Id, ClassName = cls.Name, StudentId = student.Id, StudentName = student.Name }).ToList() }
            : null);
    }

    /// <summary>Trwale usuwa wszystkie odznaki ucznia.</summary>
    public bool RemoveStudent(string studentId) =>
        Change(d => d.Awards.Any(a => a.StudentId == studentId) ? WithoutAwards(d, a => a.StudentId == studentId) : null);

    /// <summary>
    /// Uczeń obejrzał animację – więcej się nie pokaże. Nieudany zapis nie jest błędem dla ucznia: najwyżej zobaczy ją jeszcze raz.
    /// </summary>
    public void MarkSeen(string studentId, IReadOnlyCollection<string> awardIds)
    {
        lock (_lock)
        {
            bool Fresh(Award a) => !a.Seen && a.StudentId == studentId && awardIds.Contains(a.Id);
            if (_broken || !_data.Awards.Any(Fresh)) return;
            try { Save(_data with { Awards = _data.Awards.Select(a => Fresh(a) ? a with { Seen = true } : a).ToList() }); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                _logger?.LogWarning(e, "Nie udało się zapisać obejrzanych nagród w {File}", _file);
            }
        }
    }

    // ---------- Link dla uczniów ----------

    /// <summary>Tworzy link dla klasy albo zmienia istniejący – stary od razu przestaje działać. Zwraca nowy klucz.</summary>
    public string NewLink(string classId)
    {
        var key = RandomNumberGenerator.GetString(RoomRegistry.CodeAlphabet, LinkKeyLength);
        Change(d => d with { Links = new Dictionary<string, string>(d.Links) { [classId] = key } });
        return key;
    }

    // ---------- Wnętrze ----------

    private int CurrentYear => SchoolYear(_clock.GetLocalNow().DateTime);

    private List<AwardView> Views(IEnumerable<Award> awards)
    {
        var kinds = _data.Kinds.ToDictionary(k => k.Id);
        return awards.OrderByDescending(a => a.Given).Select(a =>
        {
            // Nagroda usunięta z katalogu zostaje w pliku; brak wpisu to tylko ręcznie zmieniony plik.
            var kind = kinds.GetValueOrDefault(a.KindId) ?? new AwardKind(a.KindId, "Nagroda", "🏅");
            return new AwardView(a.Id, kind.Title, kind.Emoji, kind.Image, DateOnly.FromDateTime(a.Given), SchoolYear(a.Given), a.Topic, a.Note, a.Seen);
        }).ToList();
    }

    // Po cofnięciu ostatniej odznaki nagroda usunięta z katalogu nie jest już nikomu potrzebna.
    private static AwardsFile WithoutAwards(AwardsFile d, Func<Award, bool> remove)
    {
        var awards = d.Awards.Where(a => !remove(a)).ToList();
        return d with { Awards = awards, Kinds = d.Kinds.Where(k => !k.Removed || awards.Any(a => a.KindId == k.Id)).ToList() };
    }

    /// <summary>Zmiana odznak albo linków; <paramref name="change"/> zwraca null, gdy nie ma czego zmienić.</summary>
    private bool Change(Func<AwardsFile, AwardsFile?> change)
    {
        lock (_lock)
        {
            EnsureReadable();
            if (change(_data) is not { } next) return false;
            var unused = _data.Kinds.Select(k => k.Image).Except(next.Kinds.Select(k => k.Image)).ToList();
            Save(next);
            unused.ForEach(DeleteImage);
        }
        Changed?.Invoke();
        return true;
    }

    private static string? Clean(string? text, string what, int maxLength)
    {
        var clean = string.Join(' ', (text ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (clean.Length > maxLength) throw new ArgumentException($"{what}: najwyżej {maxLength} znaków.");
        return clean.Length == 0 ? null : clean;
    }

    private static string CleanEmoji(string? emoji)
    {
        var clean = emoji?.Trim() ?? "";
        if (clean.Length == 0) throw new ArgumentException("Wybierz emoji albo obrazek.");
        // Jedno emoji to czasem kilka znaków (np. z kolorem skóry), ale zawsze jeden widoczny element.
        return new StringInfo(clean).LengthInTextElements == 1 && clean.Length <= 32 ? clean : throw new ArgumentException("Wpisz jedno emoji.");
    }

    private string ImagePath(string name) => Path.Combine(_imagesDir, Path.GetFileName(name));

    private void DeleteImage(string? name)
    {
        if (name is null) return;
        try { File.Delete(ImagePath(name)); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { /* zostanie zbędny plik */ }
    }

    private static AwardsFile Empty() =>
        new(DefaultKinds.Select(k => new AwardKind(FileId.New(), k.Title, k.Emoji)).ToList(), [], new Dictionary<string, string>());

    private void EnsureReadable()
    {
        if (_broken) Load(); // administrator mógł już poprawić plik
        if (_broken)
            throw new InvalidOperationException($"Nie da się odczytać pliku z nagrodami ({_file}). Popraw go albo przywróć z kopii – nagrody wrócą bez restartu serwera.");
    }

    private void Load()
    {
        try
        {
            if (File.Exists(_file))
            {
                var data = JsonSerializer.Deserialize<AwardsFile>(File.ReadAllText(_file), Json);
                if (data is not { Kinds: not null, Awards: not null, Links: not null } || data.Kinds.Contains(null!) || data.Awards.Contains(null!))
                    throw new JsonException("Brakuje listy nagród, odznak albo linków.");
                _data = data;
            }
            _broken = false;
        }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException)
        {
            _broken = true;
            _logger?.LogWarning(e, "Nie udało się odczytać nagród z {File} – nagrody w tym pokoju są wyłączone", _file);
        }
    }

    // Najpierw plik, potem pamięć: gdy zapis się nie uda, zmiana nie obowiązuje, a nauczyciel widzi błąd.
    private void Save(AwardsFile next)
    {
        var temp = _file + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(next, Json), new UTF8Encoding(false));
        File.Move(temp, _file, overwrite: true);
        _data = next;
    }
}

using System.Text.RegularExpressions;
using static TeacherHelp.Session.LessonInput;

namespace TeacherHelp.Session;

/// <summary>Stan lekcji odczytany i sprawdzony z zapisu – gotowy do wstawienia do <see cref="SessionService"/>.</summary>
internal sealed record RestoredLesson(
    LessonInfo Lesson,
    bool RosterOnly,
    List<TaskItem> Tasks,
    List<LessonStudent> Students,
    List<SharedFile> Files,
    Dictionary<string, string> Images,
    Dictionary<string, (string StudentId, string Type)> ResultImages,
    Scoring Scoring,
    int? ClassTask = null);

/// <summary>
/// Przekłada stan lekcji z pamięci na zapis (<c>lekcja.json</c>) i z powrotem. Przy odczycie sprawdza i normalizuje
/// wszystko, co przychodzi z pliku – zapis mógł poprawiać ktoś ręcznie albo pochodzić ze starszej wersji programu.
/// </summary>
internal static partial class LessonStateMapper
{
    /// <summary>Zapis lekcji. Wołać pod blokadą sesji – czyta uczniów i postęp wprost z pamięci.</summary>
    public static LessonState ToState(LessonInfo lesson, bool rosterOnly, IReadOnlyList<TaskItem> tasks, IReadOnlyList<LessonStudent> students,
        IReadOnlyList<SharedFile> files, IReadOnlyDictionary<string, string> images,
        IReadOnlyDictionary<string, (string StudentId, string Type)> resultImages, Scoring scoring, int? classTask = null,
        string? classId = null, IEnumerable<string>? classStudentIds = null)
    {
        // Tylko obrazki użyte w opisach – usunięte z opisu znikają z zapisu.
        var used = ReferencedImages(tasks.SelectMany(t => t.AllDescriptions()));
        // Tylko obrazki z ostatnich zgłoszeń.
        var submitted = students.SelectMany(s => s.Tasks.Values.SelectMany(p => p.Images)).ToHashSet();
        return new LessonState(
            LessonState.CurrentFormat, lesson.ClassName, lesson.Topic, lesson.Date, rosterOnly,
            tasks.Select(t => new LessonStateTask(t.Number, t.Title, t.Description, t.GroupDescriptions, t.RequiresApproval, t.Hidden)).ToList(),
            students.Select(s => new LessonStateStudent(s.FirstName, s.LastName, s.Category, s.Done,
                s.Tasks.Where(t => t.Key <= tasks.Count).OrderBy(t => t.Key).Select(t => new LessonStateProgress(
                    t.Key, t.Value.Status, t.Value.Reopened, t.Value.Text, t.Value.Images.ToList(), t.Value.Comment,
                    t.Value.SubmittedAt, t.Value.Unlocked, t.Value.AutoApproved, t.Value.Rejected, t.Value.Kept)).ToList(), s.HelpCount, s.Joined)).ToList(),
            files.Select(f => new LessonStateFile(f.Id, f.Name, f.Size, f.TaskNumber, f.Categories)).ToList(),
            images.Where(i => used.Contains(i.Key)).Select(i => new LessonStateImage(i.Key, i.Value)).ToList(),
            resultImages.Where(i => submitted.Contains(i.Key)).Select(i => new LessonStateImage(i.Key, i.Value.Type)).ToList(),
            scoring.PerTask, scoring.PerHelp, classTask, classId, classId is null ? null : classStudentIds?.ToList());
    }

    /// <summary>
    /// Lekcja z zapisu. Uczniowie są rozłączeni (bez tokenów), zadania numerowane po kolei, obrazki tylko dozwolonych typów.
    /// <see cref="FormatException"/> z opisem, gdy zapis jest błędny.
    /// </summary>
    public static RestoredLesson FromState(LessonState state)
    {
        var lesson = LessonInfo.Create(state.ClassName, state.Topic, state.Date);
        if (state.Tasks.Count < 1) throw new FormatException("W zapisie nie ma żadnych zadań.");
        if (state.Tasks.Count > SessionService.MaxTasks) throw new FormatException($"Za dużo zadań (maksymalnie {SessionService.MaxTasks}).");
        // Numery nadajemy po kolei – liczy się kolejność zadań w pliku.
        var tasks = state.Tasks.Select((t, i) => new TaskItem(i + 1, NormalizeTitle(t?.Title), NormalizeDescription(t?.Description),
            NormalizeGroupDescriptions(t?.GroupDescriptions?.ToDictionary(g => g.Key, g => (string?)g.Value)), t?.RequiresApproval ?? false,
            t?.Hidden ?? false)).ToList();
        var resultTypes = ImageTypes(state.ResultImages);
        var resultImages = new Dictionary<string, (string StudentId, string Type)>();
        var images = ImageTypes(state.Images);

        var students = new List<LessonStudent>();
        foreach (var s in state.Students)
        {
            var student = ReadStudent(s, tasks.Count, resultTypes, resultImages);
            if (students.Any(o => string.Equals(o.Name, student.Name, StringComparison.OrdinalIgnoreCase)))
                throw new FormatException($"Uczeń „{student.Name}” występuje w zapisie więcej niż raz.");
            students.Add(student);
        }

        var files = new List<SharedFile>();
        foreach (var f in state.Files ?? [])
        {
            if (f is null || !FileId.IsValid(f.Id) || files.Any(o => o.Id == f.Id))
                throw new FormatException("Nieprawidłowy identyfikator pliku w zapisie.");
            if (f.TaskNumber is < 1 || f.TaskNumber > tasks.Count)
                throw new FormatException($"Plik „{f.Name}” jest przypisany do nieistniejącego zadania.");
            var groups = new SortedSet<string>(StringComparer.Ordinal);
            foreach (var c in f.Categories ?? [])
                groups.Add(NormalizeCategory(c) ?? throw new FormatException($"Plik „{f.Name}”: nieznana grupa „{c}”."));
            files.Add(new SharedFile(f.Id, NormalizeFileName(f.Name), f.Size, f.TaskNumber, groups.ToList()));
        }

        return new RestoredLesson(lesson, state.RosterOnly, tasks, students, files, images, resultImages,
            new Scoring(Points(state.PointsPerTask, "zadanie"), Points(state.PointsPerHelp, "pomoc")),
            state.ClassTask is { } classTask ? Math.Clamp(classTask, 1, tasks.Count) : null);
    }

    /// <summary>Punkty z zapisu: brak = domyślnie 1; spoza 0…<see cref="Scoring.Max"/> = błąd zapisu.</summary>
    private static int Points(int? points, string what)
    {
        if (points is not { } p) return 1;
        return Scoring.IsValid(p) ? p : throw new FormatException($"Punkty za {what} muszą być od 0 do {Scoring.Max}.");
    }

    /// <summary>
    /// Uczeń z zapisu z postępem w zadaniach 1..<paramref name="taskCount"/>. Obrazki zgłoszeń (znane z <paramref name="resultTypes"/>)
    /// trafiają do <paramref name="resultImages"/> jako jego.
    /// </summary>
    private static LessonStudent ReadStudent(LessonStateStudent? s, int taskCount, Dictionary<string, string> resultTypes,
        Dictionary<string, (string StudentId, string Type)> resultImages)
    {
        // Uczeń z listy klasy ma całe imię i nazwisko w FirstName, więc limit jest jak w Zamku.
        var first = NormalizeName(s?.FirstName, DoorLockService.MaxNameLength)
            ?? throw new FormatException($"Uczeń bez imienia lub z za długim imieniem (maksymalnie {DoorLockService.MaxNameLength} znaków).");
        var student = new LessonStudent(FileId.New(), null, first, NormalizeName(s!.LastName) ?? "");
        student.Category = NormalizeCategory(s.Category);
        student.HelpCount = Math.Clamp(s.HelpCount, 0, SessionService.MaxHelpCount);
        student.Joined = s.Joined;
        if (student.Category is null && !string.IsNullOrWhiteSpace(s.Category))
            throw new FormatException($"„{student.Name}”: nieznana kategoria „{s.Category}”.");
        if (s.Progress is { } progress)
            foreach (var p in progress)
            {
                if (p is null || p.Number < 1 || p.Number > taskCount || student.Tasks.ContainsKey(p.Number)) continue;
                var text = p.Text?.Trim() is { Length: > 0 } t ? t[..Math.Min(t.Length, SessionService.MaxResultLength)] : null;
                var comment = p.Comment?.Trim() is { Length: > 0 } c ? c[..Math.Min(c.Length, SessionService.MaxCommentLength)] : null;
                var submitted = (p.Images ?? []).Where(id => id is not null && resultTypes.ContainsKey(id)).Distinct()
                    .Take(SessionService.MaxResultImages).ToList();
                foreach (var id in submitted) resultImages[id] = (student.Id, resultTypes[id]);
                student.Tasks[p.Number] = new TaskProgress
                {
                    Status = p.Status,
                    Reopened = p.Reopened is WorkStatus.New or WorkStatus.NeedsWork ? p.Reopened : WorkStatus.New,
                    Text = text, Images = submitted, Comment = comment, SubmittedAt = p.SubmittedAt,
                    Unlocked = p.Unlocked, AutoApproved = p.AutoApproved, Rejected = p.Rejected, Kept = p.Kept,
                };
            }
        else // zapis sprzed statusów: „zrobione” = zatwierdzone
            foreach (var n in s.Done ?? [])
                if (n >= 1 && n <= taskCount) student.Get(n).Status = WorkStatus.Approved;
        return student;
    }

    /// <summary>Obrazki z poprawnym Id i dozwolonym typem: Id → typ.</summary>
    private static Dictionary<string, string> ImageTypes(IEnumerable<LessonStateImage?>? images)
    {
        var result = new Dictionary<string, string>();
        foreach (var image in images ?? [])
            if (image is not null && FileId.IsValid(image.Id) && SessionService.ImageTypes.Contains(image.ContentType))
                result[image.Id] = image.ContentType;
        return result;
    }

    /// <summary>Id obrazków, do których odwołują się opisy zadań (<c>api/images/{id}</c>).</summary>
    private static HashSet<string> ReferencedImages(IEnumerable<string?> descriptions) =>
        descriptions.Where(d => d is not null)
            .SelectMany(d => ImageReference().Matches(d!).Select(m => m.Groups[1].Value))
            .ToHashSet();

    [GeneratedRegex("api/images/([0-9a-f]{32})")]
    private static partial Regex ImageReference();
}

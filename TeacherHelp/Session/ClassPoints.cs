namespace TeacherHelp.Session;

/// <summary>Punkty ucznia zebrane z lekcji w okresie. Id – uczeń na liście klasy (null = nie ma go na niej).</summary>
public sealed record StudentPoints(string? Id, string Name, Points Points);

/// <summary>
/// Zestawienie punktów klasy. Lessons: ile lekcji policzono. Unreadable: zapisy pokoju, których nie da się odczytać – nie wiadomo,
/// czyje są, więc ich punktów tu brakuje. Students: cała klasa w kolejności listy, także bez punktów. Others: nazwiska z lekcji,
/// których nie ma na liście klasy (sprzed poprawienia literówki albo wpisane przez ucznia) – tylko ci z punktami lub pomocami.
/// </summary>
public sealed record ClassPointsReport(int Lessons, int Unreadable, IReadOnlyList<StudentPoints> Students, IReadOnlyList<StudentPoints> Others);

/// <summary>
/// Punkty uczniów klasy w okresie, liczone z zapisów lekcji pokoju i z trwającej lekcji. Nic osobno nie zapisuje: usunięty zapis
/// znika też stąd. Każda lekcja liczy się według własnej punktacji, a do okresu należy według dnia rozpoczęcia.
/// </summary>
public static class ClassPoints
{
    /// <param name="from">Pierwszy dzień okresu (null = od początku).</param>
    /// <param name="to">Ostatni dzień okresu, włącznie (null = bez końca).</param>
    public static ClassPointsReport For(Room room, SchoolClass cls, DateOnly? from = null, DateOnly? to = null)
    {
        // Trwająca lekcja z pamięci. Jej pliku nie otwieramy: autozapis mógłby akurat nie móc go podmienić.
        var running = room.Session.Snapshot()?.State;
        var roomClassIds = room.Classes.AllOrEmpty().Select(c => c.Id).ToHashSet();
        var members = new Dictionary<string, ClassStudent>();
        foreach (var s in cls.Students) members.TryAdd(LessonInput.NameKey(s.Name), s);

        int lessons = 0, unreadable = 0;
        var listed = new Dictionary<string, Points>();
        var others = new Dictionary<string, StudentPoints>();
        var saved = room.Store.States(except: running?.Info.SaveName).Select(s => s.State);
        foreach (var state in running is null ? saved : saved.Append(running))
        {
            if (state is null) { unreadable++; continue; }
            if (state.Date < from || state.Date > to || !IsLessonOf(state, cls, roomClassIds)) continue;
            RestoredLesson lesson;
            try { lesson = LessonStateMapper.FromState(state); }
            catch (FormatException) { unreadable++; continue; }
            lessons++;
            foreach (var student in lesson.Students)
            {
                var points = student.PointsFor(lesson.Scoring);
                var key = LessonInput.NameKey(student.Name);
                if (members.TryGetValue(key, out var member))
                    listed[member.Id] = listed.TryGetValue(member.Id, out var sum) ? sum + points : points;
                else if (points.TaskCount > 0 || points.HelpCount > 0)
                    others[key] = others.TryGetValue(key, out var other) ? other with { Points = other.Points + points }
                        : new StudentPoints(null, student.Name, points);
            }
        }
        return new ClassPointsReport(lessons, unreadable,
            cls.Students.Select(s => new StudentPoints(s.Id, s.Name, listed.GetValueOrDefault(s.Id) ?? Points.Zero)).ToList(),
            others.Values.OrderBy(o => o.Name, StringComparer.Create(new("pl-PL"), ignoreCase: true)).ToList());
    }

    /// <summary>
    /// Lekcja tej klasy. Zapis bez klasy z pokoju (starszy, „Bez listy”, z innego pokoju albo po usuniętej klasie) poznajemy po nazwie.
    /// </summary>
    private static bool IsLessonOf(LessonState lesson, SchoolClass cls, HashSet<string> roomClassIds) =>
        lesson.ClassId is { } id && roomClassIds.Contains(id) ? id == cls.Id : ClassKey(lesson.ClassName) == ClassKey(cls.Name);

    /// <summary>„7 B” i „7b” to ta sama klasa.</summary>
    private static string ClassKey(string? name) => string.Concat((name ?? "").Where(c => !char.IsWhiteSpace(c))).ToLowerInvariant();
}

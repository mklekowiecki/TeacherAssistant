using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Zestawienie punktów klasy (za zadania i za pomoc) z lekcji w wybranym okresie.</summary>
public class ClassPointsTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly RoomRegistry _rooms;
    private readonly Room _room;

    public ClassPointsTests()
    {
        _rooms = new RoomRegistry(Path.Combine(_root, "zapisy"), Path.Combine(_root, "pliki"));
        _room = _rooms.Create("Sala 12");
    }

    public void Dispose()
    {
        _rooms.StopAsync(CancellationToken.None).GetAwaiter().GetResult();
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private static DateOnly Day(int month, int day) => new(2026, month, day);
    private SchoolClass Class(string name, params string[] students) => _room.Classes.Save(null, name, students)!;

    /// <summary>Zaczyna lekcję z trzema zadaniami; <paramref name="cls"/> == null – bez listy klasy.</summary>
    private void Start(DateOnly date, SchoolClass? cls, string className = "7b", Scoring? scoring = null, string topic = "Pętle") =>
        Assert.True(_room.Session.Start(3, LessonInfo.Create(cls?.Name ?? className, topic, date), scoring: scoring, cls: cls));

    /// <summary>Zatwierdza uczniowi <paramref name="tasks"/> pierwszych zadań i dolicza pomoce. Kogo nie ma w lekcji, ten się wpisuje.</summary>
    private void Earn(string name, int tasks, int helps = 0)
    {
        string? Find() => _room.Session.GetDashboard().Students.FirstOrDefault(s => s.Name == name)?.Id;
        if (Find() is null) _room.Session.Join(name.Split(' ')[0], name.Split(' ')[1], $"c-{name}");
        for (var n = 1; n <= tasks; n++) Assert.True(_room.Session.Approve(Find()!, n));
        for (var i = 0; i < helps; i++) Assert.True(_room.Session.AddHelp(Find()!, 1));
    }

    private void Lesson(DateOnly date, SchoolClass? cls, params (string Name, int Tasks, int Helps)[] earned)
    {
        Start(date, cls);
        foreach (var (name, tasks, helps) in earned) Earn(name, tasks, helps);
        Assert.True(_room.Saver.EndSession());
    }

    private static (string, int, int, int) Row(StudentPoints s) => (s.Name, s.Points.Total, s.Points.TaskPoints, s.Points.HelpPoints);

    [Fact]
    public void Sums_task_and_help_points_from_lessons_in_the_period_including_both_ends()
    {
        var cls = Class("7b", "Anna Nowak", "Jan Kowalski", "Ola Zając");
        Lesson(Day(11, 30), cls, ("Anna Nowak", 3, 3));
        Lesson(Day(12, 1), cls, ("Anna Nowak", 2, 1), ("Jan Kowalski", 1, 0));
        Lesson(Day(12, 31), cls, ("Anna Nowak", 1, 2));

        var december = ClassPoints.For(_room, cls, Day(12, 1), Day(12, 31));
        Assert.Equal(2, december.Lessons);
        Assert.Equal([("Anna Nowak", 6, 3, 3), ("Jan Kowalski", 1, 1, 0), ("Ola Zając", 0, 0, 0)], december.Students.Select(Row));
        Assert.Equal(cls.Students.Select(s => s.Id), december.Students.Select(s => s.Id));
        Assert.Empty(december.Others);

        Assert.Equal(12, ClassPoints.For(_room, cls).Students[0].Points.Total);
        Assert.Equal(6, ClassPoints.For(_room, cls, to: Day(11, 30)).Students[0].Points.Total);
        Assert.Equal(0, ClassPoints.For(_room, cls, Day(12, 2), Day(12, 30)).Lessons);
    }

    [Fact]
    public void Each_lesson_counts_with_its_own_scoring()
    {
        var cls = Class("7b", "Anna Nowak");
        Start(Day(12, 1), cls, scoring: new Scoring(5, 2));
        Earn("Anna Nowak", 2, 1);
        _room.Saver.EndSession();
        Start(Day(12, 2), cls, scoring: new Scoring(1, 0)); // pomoc bez punktów, ale nadal policzona
        Earn("Anna Nowak", 1, 1);
        _room.Saver.EndSession();

        Assert.Equal(new Points(3, 2, 11, 2), ClassPoints.For(_room, cls).Students.Single().Points);
    }

    [Fact]
    public void Running_lesson_counts_once_with_its_latest_state()
    {
        var cls = Class("7b", "Anna Nowak");
        Start(Day(12, 1), cls);
        Earn("Anna Nowak", 1);
        _room.Saver.SaveNow();
        Earn("Anna Nowak", 0, 1); // jeszcze niezapisane

        var report = ClassPoints.For(_room, cls);
        Assert.Equal((1, 2), (report.Lessons, report.Students.Single().Points.Total));
        _room.Saver.EndSession();
        Assert.Equal(2, ClassPoints.For(_room, cls).Students.Single().Points.Total);
    }

    [Fact]
    public void Running_lesson_is_not_read_from_disk_so_autosave_can_replace_the_file()
    {
        var cls = Class("7b", "Anna Nowak");
        Start(Day(12, 1), cls);
        _room.Saver.SaveNow();
        File.WriteAllText(Path.Combine(_room.Store.Root, _room.Session.CurrentSaveName!, LessonStore.StateFile), "{");

        var report = ClassPoints.For(_room, cls);
        Assert.Equal((1, 0), (report.Lessons, report.Unreadable));
    }

    [Fact]
    public void Other_classes_do_not_mix_even_after_a_rename()
    {
        var cls = Class("7b", "Anna Nowak");
        var other = Class("7a", "Anna Nowak");
        Lesson(Day(12, 1), cls, ("Anna Nowak", 1, 0));
        Lesson(Day(12, 2), other, ("Anna Nowak", 3, 0));

        // Klasy zamieniają się nazwami, a lekcje zostają przy swoich.
        cls = _room.Classes.Save(cls.Id, "8b", ["Anna Nowak"])!;
        other = _room.Classes.Save(other.Id, "7b", ["Anna Nowak"])!;
        Assert.Equal(1, ClassPoints.For(_room, cls).Students.Single().Points.Total);
        Assert.Equal(3, ClassPoints.For(_room, other).Students.Single().Points.Total);
    }

    [Fact]
    public void Lessons_without_the_class_list_are_recognized_by_class_name()
    {
        // Tak wyglądają lekcje sprzed wspólnej listy klasy.
        Lesson(Day(12, 1), null, ("Kowalski Jan", 2, 1), ("Ania N", 1, 0));
        var cls = Class("7 B", "Jan Kowalski", "Anna Nowak");

        var report = ClassPoints.For(_room, cls);
        Assert.Equal([("Jan Kowalski", 3, 2, 1), ("Anna Nowak", 0, 0, 0)], report.Students.Select(Row));
        Assert.Equal([("Ania N", 1, 1, 0)], report.Others.Select(Row));
        Assert.Null(report.Others.Single().Id);
        Assert.Equal(0, ClassPoints.For(_room, Class("7c", "Jan Kowalski")).Lessons);
    }

    [Fact]
    public void Points_under_a_misspelled_name_are_listed_separately()
    {
        var cls = Class("7b", "Piotr Kowlaski", "Anna Nowak");
        Lesson(Day(12, 1), cls, ("Piotr Kowlaski", 2, 0));
        Lesson(Day(12, 2), cls, ("Piotr Kowlaski", 0, 1));
        cls = _room.Classes.Save(cls.Id, "7b", ["Piotr Kowalski", "Anna Nowak"])!;

        var report = ClassPoints.For(_room, cls);
        Assert.All(report.Students, s => Assert.Equal(0, s.Points.Total));
        Assert.Equal([("Piotr Kowlaski", 3, 2, 1)], report.Others.Select(Row)); // Anna jest na liście, więc nie tutaj
    }

    [Fact]
    public void Deleted_save_disappears_and_broken_one_is_reported()
    {
        var cls = Class("7b", "Anna Nowak");
        Lesson(Day(12, 1), cls, ("Anna Nowak", 1, 0));
        Lesson(Day(12, 2), cls, ("Anna Nowak", 2, 0));
        Lesson(Day(12, 3), cls, ("Anna Nowak", 3, 0));
        var saves = _room.Store.List().ToDictionary(s => s.Date!.Value, s => s.Name);
        Assert.True(_room.Store.Delete(saves[Day(12, 1)]));
        File.WriteAllText(Path.Combine(_room.Store.Root, saves[Day(12, 2)], LessonStore.StateFile), "{");

        var report = ClassPoints.For(_room, cls);
        Assert.Equal((1, 1, 3), (report.Lessons, report.Unreadable, report.Students.Single().Points.Total));
    }
}

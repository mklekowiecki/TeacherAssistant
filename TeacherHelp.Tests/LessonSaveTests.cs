using Microsoft.Extensions.Logging.Abstractions;
using TeacherHelp.Session;

namespace TeacherHelp.Tests;

public class LessonSaveTests : IDisposable
{
    private static readonly DateOnly Day = new(2026, 11, 25);
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private static LessonInfo Lesson(string topic = "Ułamki zwykłe") => LessonInfo.Create("7b", topic, Day);

    [Fact]
    public void Save_name_is_class_date_topic_without_forbidden_characters()
    {
        Assert.Equal("7b_2026-11-25_Ułamki zwykłe", Lesson().SaveName);
        Assert.Equal("7b_2026-11-25_Co to- plik-folder", LessonInfo.Create(" 7b ", "  Co to?  plik/folder... ", Day).SaveName);
        Assert.Equal("7b_2026-11-25_lekcja", LessonInfo.Create("7b", "...", Day).SaveName);
    }

    [Theory]
    [InlineData("", "Temat")]
    [InlineData("7 b", "Temat")]
    [InlineData("7b/..", "Temat")]
    [InlineData("7b", "   ")]
    public void Lesson_requires_class_and_topic(string className, string topic) =>
        Assert.Throws<FormatException>(() => LessonInfo.Create(className, topic, Day));

    [Fact]
    public void Snapshot_and_restore_bring_back_tasks_students_groups_and_progress()
    {
        var s = new SessionService();
        Assert.Null(s.Snapshot()); // brak sesji
        s.Start(3, Lesson());
        s.RenameTask(2, "Tabela");
        var token = s.Join("Ala", "Nowak", "c1").Token;
        s.Toggle(token, 2);
        s.LoadRoster("Kowalski Jan;B\nAla Nowak;A");

        var json = s.Snapshot()!.State.ToJson();
        Assert.Contains("Ułamki", json); // polskie litery czytelne
        var restored = new SessionService();
        Assert.True(restored.Restore(LessonState.FromJson(json)));

        var d = restored.GetDashboard();
        Assert.Equal(Lesson(), d.Lesson);
        Assert.True(d.RosterOnly);
        Assert.Equal([null, "Tabela", null], d.Tasks.Select(t => t.Title));
        var ala = d.Students.Single(x => x.Name == "Ala Nowak");
        Assert.Equal([2], ala.Done);
        Assert.Equal("A", ala.Category);
        Assert.False(ala.Connected);
        Assert.Equal("B", d.Students.Single(x => x.Name == "Kowalski Jan").Category);
        Assert.False(restored.Restore(LessonState.FromJson(json))); // sesja już trwa
    }

    [Fact]
    public void Template_keeps_tasks_but_drops_students_and_takes_new_class()
    {
        var s = new SessionService();
        s.Start(2, Lesson());
        s.RenameTask(1, "Wstęp");
        s.LoadRoster("Ala Nowak;A");
        var template = s.Snapshot()!.State.AsTemplate(LessonInfo.Create("7c", "Ułamki zwykłe", Day.AddDays(1)));

        var other = new SessionService();
        other.Restore(template);
        var d = other.GetDashboard();
        Assert.Equal("7c_2026-11-26_Ułamki zwykłe", d.Lesson!.SaveName);
        Assert.Empty(d.Students);
        Assert.False(d.RosterOnly);
        Assert.Equal(["Wstęp", null], d.Tasks.Select(t => t.Title));
    }

    [Fact]
    public void Restore_rejects_broken_state()
    {
        var empty = new LessonState(1, "7b", "Temat", Day, false, [], []);
        Assert.Throws<FormatException>(() => new SessionService().Restore(empty));
        Assert.Throws<FormatException>(() => LessonState.FromJson("{nie json"));
        Assert.Throws<FormatException>(() => LessonState.FromJson("""{"format":99,"tasks":[],"students":[]}"""));
    }

    [Fact]
    public void Store_saves_lists_loads_and_deletes()
    {
        var store = new LessonStore(_root);
        var s = new SessionService();
        s.Start(2, Lesson());
        store.Save(s.Snapshot()!);

        var name = Lesson().SaveName;
        Assert.True(store.Exists(name));
        Assert.True(File.Exists(Path.Combine(_root, name, LessonStore.ResultsFile)));
        var saved = Assert.Single(store.List());
        Assert.Equal((name, "7b", 2, 0), (saved.Name, saved.ClassName, saved.Tasks, saved.Students));
        Assert.Equal(2, store.Load(name).Tasks.Count);

        Directory.CreateDirectory(Path.Combine(_root, "śmieci"));
        Assert.Contains(store.List(), x => x is { Name: "śmieci", Broken: true });

        Assert.True(store.Delete(name));
        Assert.False(store.Exists(name));
        Assert.Throws<FileNotFoundException>(() => store.Load(name));
    }

    [Theory]
    [InlineData("..")]
    [InlineData("../x")]
    [InlineData("..\\x")]
    [InlineData("C:\\Windows")]
    [InlineData("")]
    public void Store_does_not_leave_its_folder(string name)
    {
        var store = new LessonStore(_root);
        Assert.False(store.Exists(name));
        Assert.False(store.Delete(name));
        Assert.Throws<FileNotFoundException>(() => store.Load(name));
    }

    [Fact]
    public async Task Autosave_writes_after_changes_and_on_end()
    {
        var store = new LessonStore(_root);
        var s = new SessionService();
        using var saver = new LessonAutoSaver(s, store, NullLogger<LessonAutoSaver>.Instance);
        await saver.StartAsync(default);

        s.Start(2, Lesson());
        var token = s.Join("Ala", "Nowak", "c1").Token;
        s.Toggle(token, 1);
        var name = Lesson().SaveName;
        await WaitFor(() => store.Exists(name) && store.Load(name).Students.Count == 1);
        Assert.Equal([1], store.Load(name).Students[0].Done);

        // Zmiana tuż przed końcem lekcji nie przepada, choć autozapis czeka jeszcze na swój termin.
        s.Toggle(token, 2);
        Assert.True(saver.EndSession());
        Assert.Equal([1, 2], store.Load(name).Students[0].Done);
        Assert.False(s.IsActive);
        await saver.StopAsync(default);
    }

    [Fact]
    public async Task Lesson_without_description_is_not_saved()
    {
        var store = new LessonStore(_root);
        var s = new SessionService();
        using var saver = new LessonAutoSaver(s, store, NullLogger<LessonAutoSaver>.Instance);
        await saver.StartAsync(default);
        s.Start(2);
        saver.SaveNow();
        Assert.Empty(store.List());
    }

    private static async Task WaitFor(Func<bool> condition)
    {
        for (var i = 0; i < 100 && !condition(); i++) await Task.Delay(50);
        Assert.True(condition());
    }
}

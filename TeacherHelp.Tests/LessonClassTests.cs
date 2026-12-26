using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Lekcja z klasą z Zamka: lista uczniów, zmiany klasy w trakcie i grupy zapamiętane w pokoju.</summary>
public class LessonClassTests : IDisposable
{
    private static readonly LessonInfo Lesson = LessonInfo.Create("7b", "Ułamki", new DateOnly(2026, 12, 26));
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly DoorLockService _doors;
    private readonly RoomRegistry _rooms;
    private readonly Room _room;

    public LessonClassTests()
    {
        _doors = new DoorLockService(Path.Combine(_root, "zapisy", "zamek"));
        _rooms = new RoomRegistry(Path.Combine(_root, "zapisy"), Path.Combine(_root, "pliki"));
        _doors.ClassChanged += _rooms.OnClassChanged; // jak w Program.cs
        _room = _rooms.Create("Sala 12");
    }

    public void Dispose()
    {
        _rooms.StopAsync(CancellationToken.None).GetAwaiter().GetResult();
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private DoorClass Class(params string[] students) => _doors.SaveClass(null, "7b", students, null)!;
    private DoorClass Change(DoorClass cls, params string[] students) => _doors.SaveClass(cls.Id, cls.Name, students, null)!;
    private void Start(DoorClass? cls, Room? room = null) => Assert.True((room ?? _room).Session.Start(2, Lesson, cls: cls));
    private StudentRow Row(string name, Room? room = null) => (room ?? _room).Session.GetDashboard().Students.Single(s => s.Name == name);
    private string[] Names() => _room.Session.GetDashboard().Students.Select(s => s.Name).ToArray();

    [Fact]
    public void Whole_class_is_in_the_lesson_from_the_start_and_counts_to_percent()
    {
        var cls = Class("Anna Nowak", "Jan Kowalski");
        Start(cls);

        var d = _room.Session.GetDashboard();
        Assert.Equal(["Anna Nowak", "Jan Kowalski"], d.Students.Select(s => s.Name));
        Assert.All(d.Students, s => Assert.False(s.Connected || s.Joined));
        Assert.Equal(cls.Id, d.ClassId);
        Assert.True(d.RosterOnly);

        // Uczeń wybiera siebie z listy – to jest jego obecność.
        var choices = _room.Session.GetStudentView(null).Disconnected;
        Assert.Equal(2, choices.Count);
        Assert.Equal(JoinStatus.Ok, _room.Session.Claim(choices.Single(c => c.Name == "Anna Nowak").Id, "c1").Status);
        _room.Session.Approve(Row("Anna Nowak").Id, 1);
        Assert.Equal(50, _room.Session.GetDashboard().Stats[0].Percent);

        // Był i się rozłączył – to nie to samo, co „jeszcze nie wszedł”.
        _room.Session.Disconnect("c1");
        Assert.True(Row("Anna Nowak") is { Connected: false, Joined: true });
        Assert.False(Row("Jan Kowalski").Joined);
    }

    [Fact]
    public void Lesson_without_class_ignores_changes_in_door_lock()
    {
        var cls = Class("Anna Nowak");
        Start(null);
        Change(cls, "Anna Nowak", "Kuba Lis");

        var d = _room.Session.GetDashboard();
        Assert.Empty(d.Students);
        Assert.Null(d.ClassId);
        Assert.False(d.RosterOnly);
    }

    [Fact]
    public void Student_added_to_class_appears_at_once_and_nobody_disappears()
    {
        var cls = Class("Anna Nowak", "Piotr Kowlaski");
        Start(cls);
        Change(cls, "Anna Nowak", "Piotr Kowalski", "Kuba Lis"); // poprawiona literówka i nowy uczeń

        Assert.Equal(["Anna Nowak", "Piotr Kowlaski", "Piotr Kowalski", "Kuba Lis"], Names());
    }

    [Fact]
    public void Removed_student_does_not_come_back_with_the_next_change()
    {
        var cls = Class("Anna Nowak", "Jan Kowalski");
        Start(cls);
        _room.Session.RemoveStudent(Row("Jan Kowalski").Id);
        cls = Change(cls, "Anna Nowak", "Jan Kowalski", "Kuba Lis");
        Assert.Equal(["Anna Nowak", "Kuba Lis"], Names());

        // Także po zapisaniu i wczytaniu lekcji.
        var state = LessonState.FromJson(_room.Session.Snapshot()!.State.ToJson());
        _room.Session.End();
        cls = Change(cls, "Anna Nowak", "Jan Kowalski", "Kuba Lis", "Ola Wilk");
        Assert.True(_room.Session.Restore(state, _doors.GetClass(state.ClassId!)));
        Assert.Equal(["Anna Nowak", "Kuba Lis", "Ola Wilk"], Names());
    }

    [Fact]
    public void Student_who_typed_the_name_is_not_doubled()
    {
        var cls = Class("Anna Nowak");
        Start(cls);
        Assert.Equal(JoinStatus.Ok, _room.Session.Join("Kuba", "Lis", "c1").Status);
        Assert.Equal("A", Row("Kuba Lis").Category); // spoza listy
        Change(cls, "Anna Nowak", "Lis Kuba");

        Assert.Equal(["Anna Nowak", "Kuba Lis"], Names());
        Assert.True(Row("Kuba Lis").Connected);
    }

    [Fact]
    public void Deleted_class_leaves_the_lesson_with_its_list()
    {
        var cls = Class("Anna Nowak");
        Start(cls);
        _room.Session.SetCategory(Row("Anna Nowak").Id, "B");
        Assert.True(_doors.DeleteClass(cls.Id));

        var d = _room.Session.GetDashboard();
        Assert.Equal("B", Assert.Single(d.Students).Category);
        Assert.Null(d.ClassId);
        Assert.Null(_room.Groups.Get(cls.Id, "Anna Nowak"));
        _room.Session.SetCategory(d.Students[0].Id, "C"); // usuniętej klasy już nie zapamiętujemy
        Assert.Null(_room.Groups.Get(cls.Id, "Anna Nowak"));
    }

    [Fact]
    public void Groups_are_remembered_in_the_room_for_the_class()
    {
        var cls = Class("Anna Nowak", "Jan Kowalski");
        Start(cls);
        Assert.Null(Row("Anna Nowak").Category);
        _room.Session.SetCategory(Row("Anna Nowak").Id, "C");
        _room.Session.SetCategory(Row("Jan Kowalski").Id, "B");
        _room.Session.SetCategory(Row("Jan Kowalski").Id, null);
        _room.Session.End();

        Start(cls);
        Assert.Equal("C", Row("Anna Nowak").Category);
        Assert.Null(Row("Jan Kowalski").Category);

        // Inny pokój ma swój podział, a inna klasa w tym samym pokoju – swój.
        var other = _rooms.Create("Sala 5");
        Start(cls, other);
        Assert.Null(Row("Anna Nowak", other).Category);
        other.Session.SetCategory(Row("Anna Nowak", other).Id, "A");
        _room.Session.End();
        Start(_doors.SaveClass(null, "7c", ["Anna Nowak"], null));
        Assert.Null(Row("Anna Nowak").Category);

        // Grupy są w pliku, więc przetrwają restart serwera.
        var file = Path.Combine(_room.Store.Root, ClassGroups.FileName);
        Assert.Equal("C", new ClassGroups(file).Get(cls.Id, "nowak anna"));
        Assert.Empty(_room.Store.List()); // plik grup nie jest zapisem lekcji
    }

    [Fact]
    public void Groups_from_csv_are_remembered_too()
    {
        var cls = Class("Anna Nowak", "Jan Kowalski");
        Start(cls);
        Assert.Equal(new RosterResult(0, 2), _room.Session.LoadRoster("Nowak Anna;B\nKowalski Jan;A"));
        _room.Session.End();

        Start(cls);
        Assert.Equal(("B", "A"), (Row("Anna Nowak").Category, Row("Jan Kowalski").Category));
    }

    [Fact]
    public void Broken_groups_file_does_not_stop_the_room()
    {
        var file = Path.Combine(_root, ClassGroups.FileName);
        File.WriteAllText(file, "{nie json");
        var groups = new ClassGroups(file);
        Assert.Null(groups.Get("x", "Anna Nowak"));
        File.WriteAllText(file, """{"x":{"anna nowak":"Z","jan lis":"b"},"y":null}""");
        groups = new ClassGroups(file);
        Assert.Null(groups.Get("x", "Anna Nowak"));
        Assert.Equal("B", groups.Get("x", "Jan Lis"));
    }

    [Fact]
    public void Save_keeps_class_and_who_has_joined()
    {
        var longName = "Anna Maria " + new string('x', DoorLockService.MaxNameLength - 11); // dłuższe niż imię wpisywane przez ucznia
        var cls = Class(longName, "Jan Kowalski");
        Start(cls);
        _room.Session.Claim(Row("Jan Kowalski").Id, "c1");
        var state = LessonState.FromJson(_room.Session.Snapshot()!.State.ToJson());
        var csv = _room.Session.ExportCsv();
        _room.Session.End();

        // Klasy już nie ma (np. ZIP na innym komputerze) – zostaje lista z zapisu.
        Assert.True(_room.Session.Restore(state));
        Assert.Equal([longName, "Jan Kowalski"], Names());
        Assert.Equal((false, true), (Row(longName).Joined, Row("Jan Kowalski").Joined));
        Assert.Null(_room.Session.GetDashboard().ClassId);
        _room.Session.End();

        // Zapisy sprzed tej zmiany nie mówią, kto był – nie twierdzimy, że nie wszedł.
        var old = LessonState.FromJson(System.Text.RegularExpressions.Regex.Replace(state.ToJson(), "\"(joined|classId)\"", "\"stare\""));
        Assert.True(_room.Session.Restore(old));
        Assert.True(Row(longName).Joined);
        _room.Session.End();

        Assert.True(_room.Session.Import(csv));
        Assert.Equal([longName, "Jan Kowalski"], Names());
    }

    [Fact]
    public void Template_takes_the_new_class()
    {
        Start(Class("Anna Nowak"));
        var source = _room.Session.Snapshot()!.State;
        _room.Session.End();
        var next = _doors.SaveClass(null, "7c", ["Ola Wilk"], null)!;

        var template = source.AsTemplate(LessonInfo.Create("7c", "Ułamki", Lesson.Date));
        Assert.Null(template.ClassId);
        Assert.True(_room.Session.Restore(template, next));
        Assert.Equal(["Ola Wilk"], Names());
        Assert.Equal(next.Id, _room.Session.GetDashboard().ClassId);
    }

    [Fact]
    public void Empty_class_works_like_a_lesson_without_list_until_someone_is_added()
    {
        var cls = Class();
        Start(cls);
        Assert.False(_room.Session.GetDashboard().RosterOnly);
        Change(cls, "Anna Nowak");
        Assert.True(_room.Session.GetDashboard().RosterOnly);
        Assert.Equal(["Anna Nowak"], Names());
    }
}

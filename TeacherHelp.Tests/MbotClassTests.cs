using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Wejście na wspólną planszę mBot2 z listy klasy, reset i zdejmowanie wybranych robotów.</summary>
public class MbotClassTests : IDisposable
{
    private static readonly string[] Names = ["Anna Nowak", "Zofia Lis", "Anna Kowalska"];

    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly TestRooms _rooms;
    private readonly SchoolClass _class;
    private readonly MbotBoards _boards;
    private readonly string _code;

    public MbotClassTests()
    {
        _rooms = new TestRooms(_root);
        _class = _rooms.Class("7b", Names);
        _boards = Boards();
        _code = _boards.Create("Grupa A", classId: _class.Id).Code;
    }

    private MbotBoards Boards() => new(Path.Combine(_root, "mbot"), getClass: id => _rooms.Registry.FindClass(id)?.Class);
    private string Id(string name) => _class.Students.Single(s => s.Name == name).Id;

    public void Dispose()
    {
        _rooms.Dispose();
        Directory.Delete(_root, true);
    }

    [Fact]
    public void Student_has_to_pick_themselves_from_the_list()
    {
        Assert.Equal(MbotJoinStatus.PickName, _boards.Join("a", _code).Status);
        Assert.Equal(MbotJoinStatus.PickName, _boards.Join("a", _code, studentId: "obcy").Status);
        Assert.Equal(["Anna K.", "Anna N.", "Zofia L."], _boards.Students(_code)!.Select(s => s.Label));

        Assert.Equal(MbotJoinStatus.Ok, _boards.Join("a", _code, studentId: Id("Zofia Lis")).Status);

        Assert.Equal([false, false, true], _boards.Students(_code)!.Select(s => s.Taken));
    }

    [Fact]
    public void Robot_shows_the_first_name_and_a_letter_only_when_it_repeats()
    {
        _boards.Join("a", _code, studentId: Id("Zofia Lis"));
        var place = _boards.Join("b", _code, studentId: Id("Anna Nowak")).Place!;

        Assert.Equal(["Zofia", "Anna N."], place.Robots.Select(r => r.Name));
        _boards.Move("a", 100, 100, 0);
        Assert.Equal("Zofia", _boards.View(_code)!.Robots[0].Name);
    }

    [Fact]
    public void One_student_cannot_be_on_two_boards_at_once()
    {
        var other = _boards.Create("Grupa B", classId: _class.Id).Code;
        _boards.Join("a", _code, studentId: Id("Zofia Lis"));

        Assert.Equal(MbotJoinStatus.Taken, _boards.Join("b", _code, studentId: Id("Zofia Lis")).Status);
        Assert.Equal(MbotJoinStatus.Taken, _boards.Join("b", other, studentId: Id("Zofia Lis")).Status);
        Assert.True(_boards.Students(other)!.Single(s => s.Label == "Zofia L.").Taken);

        Assert.Equal(MbotJoinStatus.Ok, _boards.Join("a", other, studentId: Id("Zofia Lis")).Status);
        Assert.Equal([0, 1], _boards.List().Select(b => b.Robots));
    }

    [Fact]
    public void Refreshed_window_takes_over_its_robot_from_the_hanging_connection()
    {
        _boards.Join("inny", _code, studentId: "");
        _boards.Join("stare", _code, null, Id("Zofia Lis"), "okno1");

        var entry = _boards.Join("nowe", _code, null, Id("Zofia Lis"), "okno1", out var replaced);

        Assert.Equal((MbotJoinStatus.Ok, 2, "stare"), (entry.Status, entry.Place!.Id, replaced));
        Assert.Null(_boards.CodeOf("stare"));
        Assert.Equal(2, _boards.List()[0].Robots);
        // Bez znaku okna nikt nikogo nie wypiera.
        _boards.Join("x", _code, null, "", "");
        _boards.Join("y", _code, null, "", "", out replaced);
        Assert.Null(replaced);
        Assert.Equal(4, _boards.List()[0].Robots);
    }

    [Fact]
    public void Teacher_sees_the_whole_class_and_robots_from_outside_the_list()
    {
        var other = _boards.Create("Grupa B", classId: _class.Id).Code;
        _boards.Join("gosc", _code, studentId: "");
        _boards.Join("a", _code, studentId: Id("Zofia Lis"));
        _boards.Join("b", other, studentId: Id("Anna Nowak"));

        Assert.Equal([new MbotPerson("Anna Nowak", null, "Grupa B"), new("Zofia Lis", 2), new("Anna Kowalska", null), new("Robot nr 1", 1, Guest: true)],
            _boards.People(_code)!);
        Assert.Null(_boards.People("brak"));
    }

    [Fact]
    public void Reset_touches_only_the_chosen_robots()
    {
        foreach (var c in new[] { "a", "b", "c" })
        {
            _boards.Join(c, _code, studentId: "");
            _boards.Move(c, 200, 100, 10);
        }

        Assert.Equal(["a", "c"], _boards.ResetRobots(_code, [1, 3, 9])!);

        var starts = _boards.View(_code)!.Layout.Starts;
        Assert.Equal([starts[0].X, 200, starts[2].X], _boards.View(_code)!.Robots.Select(r => r.X));
        Assert.Null(_boards.ResetRobots("brak", [1]));
    }

    [Fact]
    public void Removed_student_frees_the_name_and_the_place()
    {
        _boards.Join("a", _code, studentId: Id("Zofia Lis"));
        _boards.Join("b", _code, studentId: "");

        Assert.Equal(["a"], _boards.RemoveRobots(_code, [1])!);

        Assert.Null(_boards.CodeOf("a"));
        var entry = _boards.Join("c", _code, studentId: Id("Zofia Lis"));
        Assert.Equal((MbotJoinStatus.Ok, 1), (entry.Status, entry.Place!.Id));
    }

    [Fact]
    public void Changing_the_class_sends_everyone_back_to_choosing()
    {
        _boards.Join("a", _code, studentId: Id("Zofia Lis"));

        Assert.Empty(_boards.SetClass(_code, _class.Id)!);
        Assert.Equal(["a"], _boards.SetClass(_code, null)!);
        Assert.Throws<FormatException>(() => _boards.SetClass(_code, "obca"));
        Assert.Throws<FormatException>(() => _boards.Create("Zła", classId: "obca"));

        Assert.Null(_boards.Students(_code));
        Assert.Equal(MbotJoinStatus.Ok, _boards.Join("a", _code).Status);
    }

    [Fact]
    public void Board_remembers_the_class_and_works_without_it_when_it_is_deleted()
    {
        var restarted = Boards();
        Assert.Equal("7b", restarted.List()[0].ClassName);
        Assert.Equal(_class.Id, restarted.View(_code)!.ClassId);

        _rooms.Room.Classes.Delete(_class.Id);

        Assert.Null(restarted.List()[0].ClassName);
        Assert.Equal(MbotJoinStatus.Ok, restarted.Join("a", _code).Status);
    }
}

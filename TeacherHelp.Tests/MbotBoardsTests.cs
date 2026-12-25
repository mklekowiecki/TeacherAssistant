using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Kilka wspólnych plansz mBot2 naraz: zakładanie, wchodzenie uczniów i zapis listy.</summary>
public class MbotBoardsTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly MbotBoards _boards;

    public MbotBoardsTests() => _boards = new MbotBoards(_root);

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    [Fact]
    public void Robots_on_different_boards_do_not_see_each_other()
    {
        var a = _boards.Create("Grupa A").Code;
        var b = _boards.Create("Grupa B").Code;

        Assert.Equal(1, _boards.Join("ala", a).Place!.Id);
        Assert.Equal(1, _boards.Join("olek", b).Place!.Id);
        _boards.TakeMoves();
        _boards.Move("ala", 70, 80, 45);

        var (code, robots) = Assert.Single(_boards.TakeMoves());
        Assert.Equal(a, code);
        Assert.Equal(new MbotRobot(1, 70, 80, 45), Assert.Single(robots));
    }

    [Fact]
    public void Changing_board_removes_the_robot_from_the_old_one()
    {
        var a = _boards.Create("A").Code;
        var b = _boards.Create("B").Code;
        _boards.Join("ala", a);

        Assert.Equal(MbotJoinStatus.Ok, _boards.Join("ala", b).Status);

        Assert.Equal([0, 1], _boards.List().Select(s => s.Robots));
        Assert.Equal(b, _boards.CodeOf("ala"));
    }

    [Fact]
    public void Full_board_leaves_the_student_where_they_were()
    {
        var a = _boards.Create("A").Code;
        var b = _boards.Create("B").Code;
        var places = _boards.List()[1].Places;
        for (var i = 0; i < places; i++) Assert.Equal(MbotJoinStatus.Ok, _boards.Join($"c{i}", b).Status);
        _boards.Join("ala", a);

        Assert.Equal(MbotJoinStatus.Full, _boards.Join("ala", b).Status);

        Assert.Equal(a, _boards.CodeOf("ala"));
        Assert.Equal([1, places], _boards.List().Select(s => s.Robots));
    }

    [Fact]
    public void Unknown_code_is_refused_and_case_does_not_matter()
    {
        var a = _boards.Create("A").Code;

        Assert.Equal(MbotJoinStatus.NoBoard, _boards.Join("ala", "brak").Status);
        Assert.Equal(MbotJoinStatus.NoBoard, _boards.Join("ala", null).Status);
        Assert.Equal(a, _boards.Join("ala", $" {a.ToUpperInvariant()} ").Code);
    }

    [Fact]
    public void Deleted_board_takes_its_robots_with_it()
    {
        var a = _boards.Create("A").Code;
        _boards.Join("ala", a);
        _boards.TakeListChange();

        Assert.True(_boards.Delete(a));

        Assert.Empty(_boards.TakeListChange()!);
        Assert.Null(_boards.CodeOf("ala"));
        _boards.Move("ala", 50, 50, 0);
        Assert.Empty(_boards.TakeMoves());
        Assert.False(_boards.Delete(a));
    }

    [Fact]
    public void Renaming_keeps_the_robots()
    {
        var a = _boards.Create("A").Code;
        _boards.Join("ala", a);

        Assert.True(_boards.Rename(a, "  Kółko robotyki "));
        _boards.TakeMoves();
        _boards.Move("ala", 70, 80, 45);

        Assert.Equal(("Kółko robotyki", 1), (_boards.List()[0].Name, _boards.List()[0].Robots));
        Assert.Single(_boards.TakeMoves());
        Assert.False(_boards.Rename("brak", "x"));
    }

    [Fact]
    public void Layout_changes_only_one_board_and_survives_a_restart()
    {
        var a = _boards.Create("A").Code;
        var b = _boards.Create("B").Code;
        var layout = MbotLayout.Zagroda with { W = 500, Starts = [new(30, 40, 90), new(60, 40, 90)], Obstacles = [new("circle", 250, 150, "white", R: 12)] };

        Assert.Equal(new MbotLayoutResult(true, Rev: 1), _boards.SetLayout(a, layout));

        Assert.Equal((a, new MbotLayoutChange(1, layout, false)), Assert.Single(_boards.TakeLayoutChanges()));
        Assert.Equal([2, MbotLayout.Zagroda.Starts.Count], _boards.List().Select(s => s.Places));
        var restarted = new MbotBoards(_root);
        Assert.Equal(500, restarted.View(a)!.Layout.W);
        Assert.Equal(layout.Obstacles, restarted.View(a)!.Layout.Obstacles);
        Assert.Equal(layout.Starts, restarted.View(a)!.Layout.Starts);
        Assert.Equal(400, restarted.View(b)!.Layout.W);
    }

    [Fact]
    public void Rejected_layout_changes_nothing()
    {
        var a = _boards.Create("A").Code;

        Assert.NotNull(_boards.SetLayout(a, MbotLayout.Zagroda with { W = 5000 }).Problem);
        Assert.False(_boards.SetLayout("brak", MbotLayout.Zagroda).Found);

        Assert.Empty(_boards.TakeLayoutChanges());
        Assert.Equal(400, _boards.View(a)!.Layout.W);
    }

    [Fact]
    public void Reset_without_a_layout_keeps_the_board()
    {
        var a = _boards.Create("A").Code;
        _boards.Join("ala", a);
        _boards.Move("ala", 200, 100, 10);

        Assert.True(_boards.SetLayout(a, null, reset: true).Found);

        Assert.True(Assert.Single(_boards.TakeLayoutChanges()).Change.Reset);
        Assert.Equal(MbotLayout.Zagroda.Starts[0].X, _boards.View(a)!.Robots[0].X);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("   ")]
    [InlineData("1234567890123456789012345678901234567890123456789012345678901")]
    public void Bad_names_are_refused(string? name)
    {
        Assert.Throws<FormatException>(() => _boards.Create(name));
        Assert.Empty(_boards.List());
    }

    [Fact]
    public void List_changes_are_reported_once()
    {
        Assert.Null(_boards.TakeListChange());
        var a = _boards.Create("A").Code;
        Assert.Single(_boards.TakeListChange()!);
        Assert.Null(_boards.TakeListChange());

        _boards.Join("ala", a);
        Assert.Equal(1, _boards.TakeListChange()![0].Robots);
        _boards.Leave("ala");
        Assert.Equal(0, _boards.TakeListChange()![0].Robots);
        _boards.Leave("ala");
        Assert.Null(_boards.TakeListChange());
    }

    [Fact]
    public void Boards_survive_a_restart_without_robots()
    {
        var a = _boards.Create("Grupa A");
        _boards.Create("Grupa B");
        _boards.Rename(a.Code, "Grupa Ż");
        _boards.Join("ala", a.Code);

        var restarted = new MbotBoards(_root).List();

        Assert.Equal(["Grupa Ż", "Grupa B"], restarted.Select(b => b.Name));
        Assert.Equal((a.Code, 0), (restarted[0].Code, restarted[0].Robots));
    }

    [Fact]
    public void Board_saved_without_a_layout_gets_the_default_one()
    {
        Directory.CreateDirectory(_root);
        File.WriteAllText(Path.Combine(_root, MbotBoards.FileName), """[{"code":"ab12","name":"Stara","created":"2026-12-25T10:00:00"}]""");

        Assert.Same(MbotLayout.Zagroda, new MbotBoards(_root).View("ab12")!.Layout);
    }

    [Fact]
    public void Damaged_file_is_kept_aside()
    {
        Directory.CreateDirectory(_root);
        var file = Path.Combine(_root, MbotBoards.FileName);
        File.WriteAllText(file, "[{ to nie jest json");

        var boards = new MbotBoards(_root);
        boards.Create("Nowa");

        Assert.Single(boards.List());
        Assert.Equal("[{ to nie jest json", File.ReadAllText(file + ".uszkodzony"));
    }
}

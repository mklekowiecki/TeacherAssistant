using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Podgląd programu i ekranu jednego ucznia w panelu nauczyciela: kto ma przysyłać i do kogo to trafia.</summary>
public class MbotPeekTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly MbotBoards _boards;
    private readonly string _code;

    public MbotPeekTests()
    {
        _boards = new MbotBoards(_root);
        _code = _boards.Create("Grupa A").Code;
        _boards.Join("ada", _code);       // robot nr 1
        _boards.Join("bartek", _code);    // robot nr 2
    }

    public void Dispose() => Directory.Delete(_root, true);

    [Fact]
    public void Only_the_watched_student_is_asked_and_only_the_watching_teacher_gets_it()
    {
        Assert.Empty(_boards.TakePeekChanges());
        Assert.Null(_boards.PeekedBy("ada"));

        Assert.True(_boards.Peek("panel", _code, 1));

        Assert.Equal([("ada", true)], _boards.TakePeekChanges());
        Assert.Empty(_boards.TakePeekChanges());
        var watched = _boards.PeekedBy("ada")!.Value;
        Assert.Equal((_code, 1), (watched.Code, watched.Robot));
        Assert.Equal(["panel"], watched.Teachers);
        Assert.Null(_boards.PeekedBy("bartek"));
    }

    [Fact]
    public void Switching_and_closing_stops_the_previous_student()
    {
        _boards.Peek("panel", _code, 1);
        _boards.TakePeekChanges();

        _boards.Peek("panel", _code, 2);
        Assert.Equal([("bartek", true), ("ada", false)], _boards.TakePeekChanges());
        Assert.Null(_boards.PeekedBy("ada"));

        _boards.Unpeek("panel");
        Assert.Equal([("bartek", false)], _boards.TakePeekChanges());
        Assert.Null(_boards.PeekedBy("bartek"));
    }

    [Fact]
    public void Second_window_gets_the_whole_view_too_and_closing_it_does_not_stop_the_first()
    {
        _boards.Peek("panel", _code, 1);
        _boards.TakePeekChanges();

        _boards.Peek("projektor", _code, 1);
        Assert.Equal([("ada", true)], _boards.TakePeekChanges());
        Assert.Equal(["panel", "projektor"], _boards.PeekedBy("ada")!.Value.Teachers.Order());

        _boards.Unpeek("projektor");
        Assert.Empty(_boards.TakePeekChanges());
        Assert.Equal(["panel"], _boards.PeekedBy("ada")!.Value.Teachers);
    }

    [Fact]
    public void Asking_again_about_the_same_student_changes_nothing()
    {
        _boards.Peek("panel", _code, 1);
        _boards.TakePeekChanges();

        Assert.True(_boards.Peek("panel", _code, 1));
        Assert.Empty(_boards.TakePeekChanges());
    }

    [Fact]
    public void Someone_else_on_the_same_number_is_not_shown_until_the_panel_asks()
    {
        _boards.Peek("panel", _code, 1);
        _boards.TakePeekChanges();

        _boards.Leave("ada");
        Assert.Null(_boards.PeekedBy("ada"));
        Assert.Equal(1, _boards.Join("celina", _code).Place!.Id);
        Assert.Null(_boards.PeekedBy("celina"));

        _boards.Peek("panel", _code, 1);
        Assert.Contains(("celina", true), _boards.TakePeekChanges());
        Assert.NotNull(_boards.PeekedBy("celina"));
    }

    [Fact]
    public void Missing_robot_or_board_ends_the_peek()
    {
        _boards.Peek("panel", _code, 1);

        Assert.False(_boards.Peek("panel", _code, 7));
        Assert.Null(_boards.PeekedBy("ada"));
        Assert.False(_boards.Peek("panel", "zzzz", 1));

        _boards.Peek("panel", _code, 1);
        _boards.Delete(_code);
        Assert.Null(_boards.PeekedBy("ada"));
    }
}

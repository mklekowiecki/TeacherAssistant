using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Pokaz na wspólnej planszy mBot2: zgłaszanie programów, wspólny start, koniec czasu i powrót do ćwiczeń.</summary>
public class MbotShowTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly LocalClock _clock = new("2026-12-07 10:00:00");
    private readonly MbotBoards _boards;
    private readonly string _code;

    public MbotShowTests()
    {
        _boards = new MbotBoards(_root, _clock);
        _code = _boards.Create("Grupa A").Code;
        _boards.Join("a", _code);
        _boards.Join("b", _code);
    }

    public void Dispose() => Directory.Delete(_root, true);

    private MbotShow? Show => _boards.View(_code)!.Show;

    [Fact]
    public void Teacher_sees_who_submitted_a_program()
    {
        _boards.TakeListChange();
        _boards.SetReady("b", true);

        Assert.NotNull(_boards.TakeListChange());
        Assert.Equal([false, true], _boards.People(_code)!.Select(p => p.Ready));
        _boards.SetReady("b", true);
        Assert.Null(_boards.TakeListChange());

        _boards.SetReady("b", false);
        Assert.DoesNotContain(_boards.People(_code)!, p => p.Ready);
        _boards.SetReady("obcy", true);
    }

    [Fact]
    public void Show_puts_all_robots_on_start_and_counts_down()
    {
        _boards.SetReady("a", true);
        _boards.Move("a", 200, 100, 10);
        _boards.Move("b", 210, 200, 10);

        Assert.Null(_boards.StartShow(_code, 60).Problem);

        var view = _boards.View(_code)!;
        Assert.Equal(view.Layout.Starts.Take(2).Select(s => s.X), view.Robots.Select(r => r.X));
        Assert.Equal([(_code, new MbotShow(MbotShowPhase.Running, 3000, 63000, 1))], _boards.TakeShowChanges());
        Assert.Empty(_boards.TakeShowChanges());

        _clock.Now = "2026-12-07 10:00:13";
        Assert.Equal(new MbotShow(MbotShowPhase.Running, 0, 50000, 1), Show);
        Assert.Equal(new MbotShow(MbotShowPhase.Running, 0, 50000, 1), _boards.Join("spozniony", _code).Place!.Show);
    }

    [Fact]
    public void Show_ends_by_itself_and_robots_stay_until_reset()
    {
        _boards.SetReady("a", true);
        _boards.StartShow(_code, 60);
        _boards.TakeShowChanges();
        _boards.Move("a", 200, 100, 10);
        _clock.Now = "2026-12-07 10:01:03";

        Assert.Equal([(_code, new MbotShow(MbotShowPhase.Finished, Number: 1))], _boards.TakeShowChanges());
        Assert.Equal(200, _boards.View(_code)!.Robots[0].X);

        _boards.SetLayout(_code, null, reset: true);
        Assert.Equal([(_code, (MbotShow?)null)], _boards.TakeShowChanges());
        Assert.NotEqual(200, _boards.View(_code)!.Robots[0].X);
        Assert.True(_boards.People(_code)![0].Ready);     // zgłoszenie zostaje na następny pokaz
    }

    [Fact]
    public void Teacher_stops_the_show_early_or_calls_off_the_countdown()
    {
        _boards.SetReady("a", true);
        _boards.StartShow(_code, 60);
        Assert.True(_boards.StopShow(_code));
        Assert.Null(Show);

        _boards.StartShow(_code, 60);
        _clock.Now = "2026-12-07 10:00:20";
        _boards.StopShow(_code);
        Assert.Equal(MbotShowPhase.Finished, Show!.Phase);
        Assert.Null(_boards.StartShow(_code, 60).Problem);     // powtórka od razu po pokazie
        Assert.False(_boards.StopShow("brak"));
    }

    [Fact]
    public void Show_needs_a_submitted_program_and_a_sensible_time()
    {
        Assert.NotNull(_boards.StartShow(_code, 60).Problem);
        _boards.SetReady("a", true);
        Assert.NotNull(_boards.StartShow(_code, 5).Problem);
        Assert.NotNull(_boards.StartShow(_code, 4000).Problem);
        Assert.Null(_boards.StartShow(_code, 60).Problem);
        Assert.Equal("Pokaz już trwa.", _boards.StartShow(_code, 60).Problem);
        Assert.False(_boards.StartShow("brak", 60).Found);
    }

    [Fact]
    public void Changing_the_layout_does_not_stop_the_show_and_other_boards_do_not_see_it()
    {
        var other = _boards.Create("Grupa B").Code;
        _boards.SetReady("a", true);
        _boards.StartShow(_code, 60);
        _boards.TakeShowChanges();

        _boards.SetLayout(_code, MbotLayout.Zagroda with { Zones = [] });

        Assert.Empty(_boards.TakeShowChanges());
        Assert.NotNull(Show);
        Assert.Null(_boards.View(other)!.Show);
    }

    [Fact]
    public void Everyone_sees_the_robots_own_score_but_only_the_teacher_sees_the_comparison()
    {
        StartedShow();
        _boards.TakeMoves();
        _boards.SetResult("a", 1, new MbotResult(47, 1));

        Assert.Equal([47, null], _boards.TakeMoves().Single().Robots.Select(r => r.Points));
        Assert.Equal(new MbotResult(47, 1), _boards.TakeResults().Single().Results[1]);
        Assert.Equal([new MbotResult(47, 1), null], _boards.People(_code)!.Select(p => p.Result));

        _boards.SetResult("a", 1, new MbotResult(47, 1));
        Assert.Empty(_boards.TakeMoves());
        Assert.Empty(_boards.TakeResults());
    }

    [Fact]
    public void Scores_leave_the_board_after_the_show_but_stay_with_the_teacher_until_the_next_one()
    {
        StartedShow();
        _boards.SetResult("a", 1, new MbotResult(47, 1));
        _boards.StopShow(_code);
        Assert.Equal(47, _boards.View(_code)!.Robots[0].Points);

        _boards.SetLayout(_code, null, reset: true);
        Assert.Null(_boards.View(_code)!.Robots[0].Points);
        Assert.Equal(new MbotResult(47, 1), _boards.People(_code)![0].Result);

        _boards.TakeResults();
        _boards.StartShow(_code, 60);
        Assert.Empty(_boards.TakeResults().Single().Results);
        _boards.SetResult("a", 1, new MbotResult(47, 1));      // spóźniony wynik z poprzedniego pokazu
        Assert.Null(_boards.People(_code)![0].Result);
        _boards.SetResult("a", 2, new MbotResult(3, 3));
        Assert.Equal(new MbotResult(3, 3), _boards.People(_code)![0].Result);
    }

    [Fact]
    public void Absurd_scores_and_strangers_are_ignored()
    {
        StartedShow();
        _boards.SetResult("a", 1, new MbotResult(int.MaxValue, -5));
        _boards.SetResult("obcy", 1, new MbotResult(5, 5));

        Assert.Equal([new MbotResult(null, null), null], _boards.People(_code)!.Select(p => p.Result));
    }

    private void StartedShow()
    {
        _boards.SetReady("a", true);
        _boards.StartShow(_code, 60);
        _clock.Now = "2026-12-07 10:00:20";
    }

    [Fact]
    public void Next_class_does_not_find_an_old_show()
    {
        _boards.SetReady("a", true);
        _boards.StartShow(_code, 60);
        _clock.Now = "2026-12-07 10:05:00";
        _boards.TakeShowChanges();

        _boards.Leave("a");
        Assert.Equal(MbotShowPhase.Finished, Show!.Phase);
        _boards.Leave("b");

        Assert.Null(Show);
        Assert.Null(_boards.Join("c", _code).Place!.Show);
    }
}

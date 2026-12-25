using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Wspólna plansza mBot2: miejsca startowe i rozsyłanie pozycji robotów.</summary>
public class MbotBoardTests
{
    private readonly MbotBoard _board = new();

    [Fact]
    public void Each_student_gets_own_start_on_the_same_board()
    {
        var a = _board.Join("a")!;
        var b = _board.Join("b")!;

        Assert.Equal((1, 2), (a.Id, b.Id));
        Assert.Same(a.Layout, b.Layout);
        Assert.Equal([1, 2], b.Robots.Select(r => r.Id));
        Assert.Equal(a.Layout.Starts.Take(2), b.Robots.Select(r => new MbotPlace(r.X, r.Y, r.Heading)));
    }

    [Fact]
    public void Joining_again_keeps_the_same_robot()
    {
        _board.Join("a");
        _board.Move("a", 70, 80, 45);

        var again = _board.Join("a")!;

        Assert.Equal(new MbotRobot(1, 70, 80, 45), Assert.Single(again.Robots));
    }

    [Fact]
    public void Full_board_refuses_and_a_leaving_student_frees_the_place()
    {
        var count = 0;
        while (_board.Join($"c{count}") is not null) count++;
        Assert.Equal(_board.Layout.Starts.Count, count);

        _board.Leave("c1");

        Assert.Equal(2, _board.Join("nowy")!.Id);
    }

    [Fact]
    public void After_a_lost_connection_the_old_place_is_given_back_if_free()
    {
        _board.Join("a");
        _board.Join("b");
        _board.Join("c");
        _board.Leave("a");
        _board.Leave("c");

        Assert.Equal(3, _board.Join("c2", preferred: 3)!.Id);
        Assert.Equal(1, _board.Join("d", preferred: 2)!.Id);
    }

    [Fact]
    public void Changes_are_reported_once()
    {
        _board.Join("a");
        Assert.Single(_board.TakeChanges()!);
        Assert.Null(_board.TakeChanges());

        _board.Move("a", 50, 60, 90);
        Assert.Equal(new MbotRobot(1, 50, 60, 90), Assert.Single(_board.TakeChanges()!));

        _board.Move("a", 50, 60, 90);
        Assert.Null(_board.TakeChanges());

        _board.Leave("a");
        Assert.Empty(_board.TakeChanges()!);
    }

    [Theory]
    [InlineData(-1, 50, 0)]
    [InlineData(50, 5000, 0)]
    [InlineData(double.NaN, 50, 0)]
    [InlineData(50, 50, double.PositiveInfinity)]
    public void Positions_outside_the_board_are_ignored(double x, double y, double heading)
    {
        _board.Join("a");
        _board.TakeChanges();

        _board.Move("a", x, y, heading);

        Assert.Null(_board.TakeChanges());
    }

    [Fact]
    public void Layout_change_moves_only_robots_waiting_on_their_start()
    {
        _board.Join("a");
        _board.Join("b");
        _board.Move("b", 200, 150, 45);
        var starts = _board.Layout.Starts.Select(s => s with { X = s.X + 1 }).ToList();

        _board.SetLayout(_board.Layout with { Starts = starts });

        Assert.Equal([new MbotRobot(1, starts[0].X, starts[0].Y, starts[0].Heading), new MbotRobot(2, 200, 150, 45)], _board.Robots());
    }

    [Fact]
    public void Reset_brings_every_robot_back_and_is_reported_once()
    {
        _board.Join("a");
        _board.Move("a", 200, 150, 45);

        var rev = _board.SetLayout(_board.Layout, reset: true);
        _board.SetLayout(_board.Layout);

        var start = _board.Layout.Starts[0];
        Assert.Equal(new MbotRobot(1, start.X, start.Y, start.Heading), Assert.Single(_board.Robots()));
        // Dwie zmiany między wysyłkami idą razem – reset nie może się przy tym zgubić.
        Assert.Equal(new MbotLayoutChange(rev + 1, _board.Layout, true), _board.TakeLayoutChange());
        Assert.Null(_board.TakeLayoutChange());
    }

    [Fact]
    public void Layout_must_have_a_place_for_every_robot()
    {
        _board.Join("a");
        _board.Join("b");
        _board.Join("c");
        _board.Leave("a");
        var starts = _board.Layout.Starts;

        Assert.NotNull(_board.Problem(_board.Layout with { Starts = [.. starts.Take(2)] }));
        Assert.Null(_board.Problem(_board.Layout with { Starts = [.. starts.Take(3)] }));
    }

    [Fact]
    public void Unknown_connection_changes_nothing()
    {
        _board.Move("obcy", 50, 50, 0);
        _board.Leave("obcy");

        Assert.Null(_board.TakeChanges());
    }
}

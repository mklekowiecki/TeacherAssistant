using TeacherHelp.Session;

namespace TeacherHelp.Tests;

public class ChessGameServiceTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly ChessSetStore _sets;
    private readonly string _setId;
    private readonly Clock _clock = new();

    public ChessGameServiceTests()
    {
        _sets = new ChessSetStore(Path.Combine(_root, "szachy"));
        _setId = _sets.Create("7b")!.Id;
        foreach (var type in ChessSetStore.PieceTypes)
            _sets.SavePiece(_setId, type, StlInfoTests.BinaryStl(2), new StlInfo(true, 2), type + ".stl");
    }

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 3, 8, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private ChessGameService NewService() => new(Path.Combine(_root, "partie"), _sets, _clock, new Random(1));

    /// <summary>Partia w toku: Ala białymi (przeglądarka A, połączenie c1), Olek czarnymi (B, c2).</summary>
    private (ChessGameService Service, string Code) Started()
    {
        var service = NewService();
        var code = service.Create("c1", "A", _setId, "Ala", "w").Game!.Code;
        Assert.True(service.Join("c2", "B", code, "Olek").Ok);
        return (service, code);
    }

    [Fact]
    public void Create_seats_creator_with_chosen_color_and_waits_for_opponent()
    {
        var service = NewService();
        var result = service.Create("c1", "A", _setId, "  Ala  ", "b");

        Assert.True(result.Ok);
        Assert.Equal("b", result.Color);
        var game = result.Game!;
        Assert.Matches("^[A-HJKMNP-Z2-9]{4}$", game.Code);
        Assert.Equal("waiting", game.Status);
        Assert.Equal("Ala", game.Black.Name);
        Assert.True(game.Black.Online);
        Assert.Null(game.White.Name);
        Assert.Equal("7b", game.SetName);
    }

    [Fact]
    public void Create_rejects_incomplete_set_and_empty_name()
    {
        var service = NewService();
        var incomplete = _sets.Create("pusty")!;
        Assert.False(service.Create("c1", "A", incomplete.Id, "Ala", "w").Ok);
        Assert.False(service.Create("c1", "A", "nie-ma", "Ala", "w").Ok);
        Assert.False(service.Create("c1", "A", _setId, "   ", "w").Ok);
        Assert.False(service.Create("c1", "A", _setId, new string('x', 31), "w").Ok);
        Assert.Empty(service.List());
    }

    [Fact]
    public void Second_player_takes_free_seat_third_is_turned_away()
    {
        var (service, code) = Started();
        var game = service.Get(code)!;
        Assert.Equal("playing", game.Status);
        Assert.Equal("Olek", game.Black.Name);

        var third = service.Join("c3", "C", code.ToLowerInvariant(), "Ewa");
        Assert.False(third.Ok);
        Assert.Contains("oglądać", third.Error);
    }

    [Fact]
    public void Returning_browser_gets_its_seat_back_without_name()
    {
        var (service, code) = Started();
        service.Disconnect("c2");
        Assert.False(service.Get(code)!.Black.Online);

        var back = service.Join("c9", "B", code, null);
        Assert.True(back.Ok);
        Assert.Equal("b", back.Color);
        Assert.True(back.Game!.Black.Online);
        Assert.Equal("Olek", back.Game.Black.Name);
    }

    [Fact]
    public void Moves_are_accepted_only_in_turn_and_with_current_ply()
    {
        var (service, code) = Started();

        Assert.False(service.Move("B", code, 0, "e7", "e5", null).Ok);          // nie jego ruch
        Assert.False(service.Move("C", code, 0, "e2", "e4", null).Ok);          // nie gra
        Assert.False(service.Move("A", code, 1, "e2", "e4", null).Ok);          // zły numer półruchu
        Assert.False(service.Move("A", code, 0, "e2", "x9", null).Ok);          // zły zapis pola
        Assert.False(service.Move("A", code, 0, "e7", "e8", "k").Ok);           // zła promocja
        Assert.True(service.Move("A", code, 0, "e2", "e4", null).Ok);
        Assert.False(service.Move("A", code, 1, "d2", "d4", null).Ok);          // drugi raz z rzędu
        Assert.True(service.Move("B", code, 1, "e7", "e5", null).Ok);

        Assert.Equal([new ChessMove("e2", "e4", null), new ChessMove("e7", "e5", null)], service.Get(code)!.Moves);
    }

    [Fact]
    public void Moves_wait_for_opponent()
    {
        var service = NewService();
        var code = service.Create("c1", "A", _setId, "Ala", "w").Game!.Code;
        Assert.False(service.Move("A", code, 0, "e2", "e4", null).Ok);
    }

    [Fact]
    public void Undo_request_removes_own_last_move_and_reply()
    {
        var (service, code) = Started();
        service.Move("A", code, 0, "e2", "e4", null);
        service.Move("B", code, 1, "e7", "e5", null);

        Assert.False(service.Answer("B", code, true).Ok);                      // nie ma prośby
        Assert.True(service.Offer("A", code, "undo").Ok);
        Assert.False(service.Offer("B", code, "draw").Ok);                     // poprzednia czeka
        Assert.False(service.Answer("A", code, true).Ok);                      // sam sobie nie odpowie
        Assert.Equal(new ChessOffer("undo", "w"), service.Get(code)!.Offer);
        Assert.True(service.Answer("B", code, true).Ok);

        var game = service.Get(code)!;
        Assert.Empty(game.Moves);
        Assert.Null(game.Offer);
    }

    [Fact]
    public void Undo_right_after_own_move_removes_one_move()
    {
        var (service, code) = Started();
        service.Move("A", code, 0, "e2", "e4", null);
        service.Offer("A", code, "undo");
        service.Answer("B", code, true);
        Assert.Empty(service.Get(code)!.Moves);
    }

    [Fact]
    public void Black_cannot_ask_for_undo_before_own_move_and_refusal_keeps_moves()
    {
        var (service, code) = Started();
        service.Move("A", code, 0, "e2", "e4", null);
        Assert.False(service.Offer("B", code, "undo").Ok);

        service.Move("B", code, 1, "e7", "e5", null);
        service.Offer("B", code, "undo");
        service.Answer("A", code, false);
        Assert.Equal(2, service.Get(code)!.Moves.Count);
        Assert.Null(service.Get(code)!.Offer);
    }

    [Fact]
    public void Move_cancels_pending_offer()
    {
        var (service, code) = Started();
        service.Offer("B", code, "draw");
        service.Move("A", code, 0, "e2", "e4", null);
        Assert.Null(service.Get(code)!.Offer);
    }

    [Fact]
    public void Accepted_draw_and_resignation_finish_the_game()
    {
        var (service, code) = Started();
        service.Offer("A", code, "draw");
        service.Answer("B", code, true);
        var game = service.Get(code)!;
        Assert.Equal("finished", game.Status);
        Assert.Equal("Remis za zgodą", game.Result);
        Assert.Equal("1/2-1/2", game.Score);
        Assert.False(service.Move("A", code, 0, "e2", "e4", null).Ok);

        var (service2, code2) = Started();
        service2.Resign("A", code2);
        Assert.Equal("Poddanie – wygrywają czarne", service2.Get(code2)!.Result);
        Assert.Equal("0-1", service2.Get(code2)!.Score);
    }

    [Fact]
    public void Checkmate_report_names_the_side_that_moved_last()
    {
        var (service, code) = Started();
        // Mat ogłupiałego.
        service.Move("A", code, 0, "f2", "f3", null);
        service.Move("B", code, 1, "e7", "e5", null);
        service.Move("A", code, 2, "g2", "g4", null);
        service.Move("B", code, 3, "d8", "h4", null);

        Assert.False(service.ReportEnd("A", code, 3, "checkmate").Ok);         // stary numer półruchu
        Assert.False(service.ReportEnd("A", code, 4, "cokolwiek").Ok);
        Assert.True(service.ReportEnd("A", code, 4, "checkmate").Ok);
        Assert.True(service.ReportEnd("B", code, 4, "checkmate").Ok);          // drugie zgłoszenie nic nie psuje

        var game = service.Get(code)!;
        Assert.Equal("Mat – wygrywają czarne", game.Result);
        Assert.Equal("0-1", game.Score);
    }

    [Fact]
    public void Flag_marks_game_for_teacher()
    {
        var (service, code) = Started();
        service.Move("A", code, 0, "e2", "e5", null);
        service.Flag("B", code, 1, "e2-e5");
        Assert.Equal("czarne zgłaszają półruch 1: e2-e5", service.Get(code)!.Flag);
    }

    [Fact]
    public void Kick_frees_seat_keeps_moves_and_lets_someone_else_join()
    {
        var (service, code) = Started();
        service.Move("A", code, 0, "e2", "e4", null);
        IReadOnlyList<string>? kicked = null;
        service.Kicked += (_, connections) => kicked = connections;

        Assert.True(service.Kick(code, "b"));
        Assert.Equal(["c2"], kicked);
        var game = service.Get(code)!;
        Assert.Equal("waiting", game.Status);
        Assert.Null(game.Black.Name);
        Assert.Single(game.Moves);
        Assert.Equal(1, game.Spectators);                                      // odłączony zostaje widzem
        Assert.False(service.Move("B", code, 1, "e7", "e5", null).Ok);

        Assert.True(service.Join("c5", "D", code, "Zosia").Ok);
        Assert.True(service.Move("D", code, 1, "e7", "e5", null).Ok);
        Assert.False(service.Kick(code, "x"));
    }

    [Fact]
    public void Watchers_are_counted_and_do_not_take_seats()
    {
        var (service, code) = Started();
        var watch = service.Watch("t1", code);
        Assert.True(watch.Ok);
        Assert.Null(watch.Color);
        Assert.Equal(1, watch.Game!.Spectators);
        Assert.False(service.Watch("t2", "ZZZZ").Ok);
        service.Disconnect("t1");
        Assert.Equal(0, service.Get(code)!.Spectators);
    }

    [Fact]
    public void Games_survive_restart_and_delete_removes_file()
    {
        var (service, code) = Started();
        service.Move("A", code, 0, "e2", "e4", null);

        var restarted = NewService();
        var game = restarted.Get(code)!;
        Assert.Equal("playing", game.Status);
        Assert.False(game.White.Online);
        Assert.Single(game.Moves);
        Assert.Equal("b", restarted.Join("c1", "B", code, null).Color);

        Assert.True(restarted.Delete(code));
        Assert.Null(NewService().Get(code));
    }

    [Fact]
    public void Old_finished_and_abandoned_games_are_cleaned_up_on_start()
    {
        var service = NewService();
        var finished = service.Create("c1", "A", _setId, "Ala", "w").Game!.Code;
        service.Resign("A", finished);
        var abandoned = service.Create("c2", "B", _setId, "Olek", "w").Game!.Code;

        _clock.Now = _clock.Now.AddDays(15);
        var fresh = service.Create("c3", "C", _setId, "Ewa", "w").Game!.Code;
        var later = NewService();
        Assert.Null(later.Get(finished));
        Assert.NotNull(later.Get(abandoned));

        _clock.Now = _clock.Now.AddDays(16);
        later = NewService();
        Assert.Null(later.Get(abandoned));
        Assert.NotNull(later.Get(fresh));
    }

    [Fact]
    public void Codes_are_normalized()
    {
        Assert.Equal("AB2C", ChessGameService.NormalizeCode(" ab2c "));
        Assert.Null(ChessGameService.NormalizeCode("AB1C"));   // 1 jest wykluczone
        Assert.Null(ChessGameService.NormalizeCode("ABC"));
    }
}

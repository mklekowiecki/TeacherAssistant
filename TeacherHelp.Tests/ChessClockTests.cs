using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Zegar szachowy w partiach przez sieć i ustawienia tempa od nauczyciela.</summary>
public class ChessClockTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly ChessSetStore _sets;
    private readonly string _setId;
    private readonly Clock _clock = new();

    public ChessClockTests()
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
        public void Pass(double seconds) => Now = Now.AddSeconds(seconds);
    }

    private ChessGameService NewService() => new(Path.Combine(_root, "partie"), _sets, _clock, new Random(1));

    /// <summary>Partia 5 min + 3 s: Ala białymi (A), Olek czarnymi (B); start: czarne nacisnęły zegar.</summary>
    private (ChessGameService Service, string Code) Started(bool pressed = true, int minutes = 5, int increment = 3)
    {
        var service = NewService();
        var code = service.Create("c1", "A", _setId, "Ala", "w", new ChessTempo(minutes, increment)).Game!.Code;
        Assert.True(service.Join("c2", "B", code, "Olek").Ok);
        if (pressed) Assert.True(service.Press("B", code, 0).Ok);
        return (service, code);
    }

    /// <summary>Ruchy na zmianę, każdy z naciśnięciem zegara. Zapis: "e2e4 e7e5".</summary>
    private static void Play(ChessGameService service, string code, string moves)
    {
        foreach (var m in moves.Split(' '))
        {
            var ply = service.Get(code)!.Moves.Count;
            var browser = ply % 2 == 0 ? "A" : "B";
            var played = service.Move(browser, code, ply, m[..2], m[2..4], m.Length > 4 ? m[4..] : null);
            Assert.True(played.Ok, played.Error);
            var pressed = service.Press(browser, code, ply + 1);
            Assert.True(pressed.Ok, pressed.Error);
        }
    }

    [Fact]
    public void Game_without_tempo_has_no_clock()
    {
        var service = NewService();
        var code = service.Create("c1", "A", _setId, "Ala", "w").Game!.Code;
        service.Join("c2", "B", code, "Olek");

        Assert.Null(service.Get(code)!.Clock);
        Assert.True(service.Move("A", code, 0, "e2", "e4", null).Ok);
        Assert.True(service.Move("B", code, 1, "e7", "e5", null).Ok);
        Assert.False(service.Press("A", code, 2).Ok);
        Assert.False(service.Offer("A", code, "pause").Ok);
        Assert.True(service.Offer("A", code, "undo").Ok);
    }

    [Theory]
    [InlineData(0, 0)]
    [InlineData(181, 0)]
    [InlineData(5, -1)]
    [InlineData(5, 61)]
    public void Create_rejects_tempo_out_of_range(int minutes, int increment) =>
        Assert.False(NewService().Create("c1", "A", _setId, "Ala", "w", new ChessTempo(minutes, increment)).Ok);

    [Fact]
    public void Black_starts_the_game_by_pressing_the_clock()
    {
        var (service, code) = Started(pressed: false);
        _clock.Pass(60);

        Assert.False(service.Move("A", code, 0, "e2", "e4", null).Ok);
        Assert.False(service.Press("A", code, 0).Ok);
        var clock = service.Get(code)!.Clock!;
        Assert.Null(clock.Running);
        Assert.Equal((300_000, 300_000), (clock.WhiteMs, clock.BlackMs));

        clock = service.Press("B", code, 0).Game!.Clock!;
        Assert.Equal("w", clock.Running);
        Assert.True(clock.Ticking);
        Assert.Equal(300_000, clock.BlackMs); // bez dodatku za uruchomienie
    }

    [Fact]
    public void Time_runs_until_the_clock_is_pressed_and_press_adds_increment()
    {
        var (service, code) = Started();
        _clock.Pass(10);
        Assert.False(service.Press("A", code, 0).Ok); // najpierw ruch
        Assert.True(service.Move("A", code, 0, "e2", "e4", null).Ok);
        _clock.Pass(5); // zapomniał nacisnąć – dalej płynie czas białych

        Assert.False(service.Move("B", code, 1, "e7", "e5", null).Ok);
        Assert.False(service.Press("B", code, 1).Ok);
        var clock = service.Press("A", code, 1).Game!.Clock!;
        Assert.Equal(300_000 - 15_000 + 3_000, clock.WhiteMs);
        Assert.Equal(300_000, clock.BlackMs);
        Assert.Equal("b", clock.Running);

        _clock.Pass(7);
        clock = service.Get(code)!.Clock!;
        Assert.Equal(293_000, clock.BlackMs);
        Assert.Equal(288_000, clock.WhiteMs);
        Assert.True(service.Move("B", code, 1, "e7", "e5", null).Ok);
    }

    [Fact]
    public void Undo_is_not_available_with_clock()
    {
        var (service, code) = Started();
        Play(service, code, "e2e4 e7e5");
        Assert.False(service.Offer("A", code, "undo").Ok);
    }

    [Fact]
    public void Running_out_of_time_loses_even_when_players_are_gone()
    {
        var (service, code) = Started();
        Play(service, code, "e2e4");
        service.Disconnect("c1");
        service.Disconnect("c2");
        var changes = 0;
        service.GameChanged += _ => changes++;

        _clock.Pass(299);
        service.ExpireClocks();
        Assert.Equal("playing", service.Get(code)!.Status);
        _clock.Pass(1);
        service.ExpireClocks();
        service.ExpireClocks();

        var game = service.Get(code)!;
        Assert.Equal("Koniec czasu – wygrywają białe", game.Result);
        Assert.Equal("1-0", game.Score);
        Assert.Equal(0, game.Clock!.BlackMs);
        Assert.False(game.Clock.Ticking);
        Assert.Equal(1, changes);
    }

    [Fact]
    public void Late_move_ends_the_game_instead_of_being_played()
    {
        var (service, code) = Started();
        _clock.Pass(301);
        var late = service.Move("A", code, 0, "e2", "e4", null);

        Assert.False(late.Ok);
        Assert.Equal("Koniec czasu – wygrywają czarne", late.Game!.Result);
        Assert.Empty(late.Game.Moves);
    }

    [Fact]
    public void Running_out_of_time_against_lone_king_is_a_draw()
    {
        // Białe biją wszystko poza królem (serwer nie sprawdza legalności, liczy tylko bierki). Czarne oddają bierki
        // ruchami króla tam i z powrotem; po drodze bicie w przelocie i roszada białych.
        var (service, code) = Started(minutes: 60);
        Play(service, code, "e2e4 e8e7 e4e5 d7d5 e5d6 e7e8"); // d6 w przelocie: pion d5 znika
        Play(service, code, "g1f3 e8e7 f1e2 e7e8 e1g1 e8e7"); // roszada: wieża h1 → f1
        string[] targets = ["a7", "b7", "c7", "e7", "f7", "g7", "h7", "a8", "b8", "c8", "d8", "f8", "g8"];
        var from = "d1";
        var king = "e6";
        Play(service, code, $"d6c5 e7{king}");
        foreach (var to in targets)
        {
            var next = king == "e6" ? "d6" : "e6";
            Play(service, code, $"{from}{to} {king}{next}");
            (from, king) = (to, next);
        }

        // Została wieża h8 – jeszcze ma czym dać mata.
        Assert.True(service.Move("A", code, service.Get(code)!.Moves.Count, from, "h8", null).Ok);
        _clock.Pass(3 * 3600);
        service.ExpireClocks();
        var game = service.Get(code)!;
        Assert.Equal("1/2-1/2", game.Score);
        Assert.Equal("Koniec czasu – remis, czarne mają samego króla", game.Result);
    }

    [Fact]
    public void Material_follows_captures_and_promotion()
    {
        ChessMove[] start = [];
        Assert.False(ChessMaterial.OnlyKing(start, "w"));
        Assert.False(ChessMaterial.OnlyKing(start, "b"));

        // Wszystkie białe bierki poza królem i pionem e giną; pion dochodzi do e8 i zmienia się w hetmana.
        var moves = new List<ChessMove>();
        foreach (var sq in new[] { "a1", "b1", "c1", "d1", "f1", "g1", "h1", "a2", "b2", "c2", "d2", "f2", "g2", "h2" })
        {
            var from = moves.Count == 0 ? "d8" : moves[^1].To;
            moves.Add(new ChessMove(from, sq, null));
        }
        Assert.False(ChessMaterial.OnlyKing(moves, "w"));
        moves.Add(new ChessMove("e2", "d8", "q"));
        Assert.False(ChessMaterial.OnlyKing(moves, "w"));
        moves.Add(new ChessMove("e8", "d8", null));
        Assert.True(ChessMaterial.OnlyKing(moves, "w"));
    }

    [Fact]
    public void Material_moves_the_rook_when_castling()
    {
        // Roszada białych stawia wieżę na f1 – po zbiciu f1 i reszty (bez h1) zostaje sam król.
        var moves = new List<ChessMove> { new("e1", "g1", null) };
        var from = "d8";
        foreach (var sq in new[] { "a1", "b1", "c1", "d1", "a2", "b2", "c2", "d2", "e2", "f2", "g2", "h2" })
        {
            moves.Add(new ChessMove(from, sq, null));
            from = sq;
        }
        Assert.False(ChessMaterial.OnlyKing(moves, "w"));
        moves.Add(new ChessMove(from, "f1", null));
        Assert.True(ChessMaterial.OnlyKing(moves, "w"));
    }

    [Fact]
    public void Checkmate_sent_with_the_move_ends_the_game_without_pressing()
    {
        var (service, code) = Started();
        Play(service, code, "f2f3 e7e5 g2g4");
        _clock.Pass(299.9);
        var mate = service.Move("B", code, 3, "d8", "h4", null, "checkmate");

        Assert.Equal("Mat – wygrywają czarne", mate.Game!.Result);
        Assert.Equal("0-1", mate.Game.Score);
        _clock.Pass(10);
        service.ExpireClocks();
        Assert.Equal("Mat – wygrywają czarne", service.Get(code)!.Result);
        Assert.False(service.Move("A", code, 4, "e2", "e4", null, "nonsense").Ok);
    }

    [Fact]
    public void Pause_and_resume_need_both_players()
    {
        var (service, code) = Started();
        Assert.True(service.Offer("B", code, "pause").Ok);
        _clock.Pass(4); // zanim przeciwnik się zgodzi, czas płynie
        Assert.False(service.Answer("B", code, true).Ok);
        var clock = service.Answer("A", code, true).Game!.Clock!;
        Assert.Equal("players", clock.Paused);
        Assert.False(clock.Ticking);

        _clock.Pass(3600);
        Assert.False(service.Move("A", code, 0, "e2", "e4", null).Ok);
        Assert.Equal(296_000, service.Get(code)!.Clock!.WhiteMs);

        Assert.True(service.Offer("A", code, "resume").Ok);
        Assert.False(service.Get(code)!.Clock!.Ticking);
        Assert.True(service.Answer("B", code, true).Game!.Clock!.Ticking);
        Assert.True(service.Move("A", code, 0, "e2", "e4", null).Ok);
    }

    [Fact]
    public void Refused_pause_keeps_the_clock_running_and_allows_one_request_per_move()
    {
        var (service, code) = Started();
        Assert.True(service.Offer("B", code, "draw").Ok);
        Assert.True(service.Answer("A", code, false).Ok);
        Assert.True(service.Get(code)!.Clock!.Ticking);

        // Kolejne okienka zabierałyby przeciwnikowi czas – następne dopiero po własnym ruchu.
        Assert.False(service.Offer("B", code, "pause").Ok);
        Play(service, code, "e2e4 e7e5");
        Assert.True(service.Offer("B", code, "pause").Ok);
    }

    [Fact]
    public void Teacher_pause_can_only_be_lifted_by_teacher()
    {
        var (service, code) = Started();
        var other = service.Create("c3", "C", _setId, "Ela", "w").Game!.Code; // bez zegara
        _clock.Pass(20);
        Assert.Equal(1, service.SetTeacherPauseAll(true));
        Assert.Equal(0, service.SetTeacherPauseAll(true));
        Assert.False(service.SetTeacherPause(other, true));

        _clock.Pass(600);
        var clock = service.Get(code)!.Clock!;
        Assert.Equal("teacher", clock.Paused);
        Assert.Equal(280_000, clock.WhiteMs);
        Assert.False(service.Offer("A", code, "resume").Ok);
        Assert.False(service.Move("A", code, 0, "e2", "e4", null).Ok);

        Assert.True(service.SetTeacherPause(code, false));
        Assert.True(service.Get(code)!.Clock!.Ticking);
        _clock.Pass(5);
        Assert.Equal(275_000, service.Get(code)!.Clock!.WhiteMs);
    }

    [Fact]
    public void Teacher_resume_does_not_break_a_pause_agreed_by_players()
    {
        var (service, code) = Started();
        service.Offer("A", code, "pause");
        service.Answer("B", code, true);
        service.SetTeacherPauseAll(true);
        service.SetTeacherPauseAll(false);

        Assert.Equal("players", service.Get(code)!.Clock!.Paused);
    }

    [Fact]
    public void Restart_stops_the_clock_and_does_not_charge_for_downtime()
    {
        var (service, code) = Started();
        _clock.Pass(10);
        Play(service, code, "e2e4"); // 290 s + 3 s dodatku
        _clock.Pass(3600);

        var restarted = NewService();
        var clock = restarted.Get(code)!.Clock!;
        Assert.Equal("restart", clock.Paused);
        Assert.False(clock.Ticking);
        Assert.Equal((293_000, 300_000), (clock.WhiteMs, clock.BlackMs));

        Assert.Equal(1, restarted.SetTeacherPauseAll(false));
        Assert.True(restarted.Get(code)!.Clock!.Ticking);
    }

    [Fact]
    public void Kicked_player_stops_the_clock_until_both_agree_to_resume()
    {
        var (service, code) = Started();
        _clock.Pass(30);
        Assert.True(service.Kick(code, "w"));
        _clock.Pass(600);
        Assert.Equal(270_000, service.Get(code)!.Clock!.WhiteMs);

        Assert.True(service.Join("c5", "D", code, "Iga").Ok);
        Assert.Equal("players", service.Get(code)!.Clock!.Paused);
        Assert.True(service.Offer("D", code, "resume").Ok);
        Assert.True(service.Answer("B", code, true).Game!.Clock!.Ticking);
    }

    [Fact]
    public void Version_grows_with_every_change()
    {
        var (service, code) = Started();
        var before = service.Get(code)!.Version;
        service.Move("A", code, 0, "e2", "e4", null);
        Assert.Equal(before + 1, service.Get(code)!.Version);
        service.Press("A", code, 1);
        Assert.Equal(before + 2, service.Get(code)!.Version);
    }

    [Fact]
    public void Settings_default_to_ten_minutes_with_increment_and_survive_restart()
    {
        var store = new ChessClockStore(_root);
        Assert.Equal(new ChessClockSettings(true, 10, 5, false), store.Get());

        store.Save(new ChessClockSettings(true, 15, 10, true));
        Assert.Equal(new ChessClockSettings(true, 15, 10, true), new ChessClockStore(_root).Get());
        Assert.Throws<ArgumentException>(() => store.Save(new ChessClockSettings(true, 0, 5, false)));
        Assert.Throws<ArgumentException>(() => store.Save(null));

        File.WriteAllText(Path.Combine(_root, ChessClockStore.FileName), "{ popsuty");
        Assert.Equal(ChessClockSettings.Default, new ChessClockStore(_root).Get());
    }

    [Fact]
    public void Lock_replaces_students_choice()
    {
        var store = new ChessClockStore(_root);
        var own = new ChessTempo(1, 0);
        Assert.Equal(own, store.Resolve(own));
        Assert.Null(store.Resolve(null));

        store.Save(new ChessClockSettings(true, 15, 10, true));
        Assert.Equal(new ChessTempo(15, 10), store.Resolve(own));
        Assert.Equal(new ChessTempo(15, 10), store.Resolve(null));

        store.Save(new ChessClockSettings(false, 15, 10, true));
        Assert.Null(store.Resolve(own));
    }
}

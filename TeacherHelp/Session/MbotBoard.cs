namespace TeacherHelp.Session;

/// <summary>
/// Robot na wspólnej planszy. Id = numer miejsca startowego, od 1; Name – podpis widoczny dla wszystkich (null = sam numer);
/// Points – wynik, który w pokazie pokazał na swoim ekranie robot (null = ćwiczenia albo nic nie pokazał).
/// </summary>
public sealed record MbotRobot(int Id, double X, double Y, double Heading, string? Name = null, int? Points = null);

/// <summary>
/// Wynik robota w pokazie: Robot – liczba z jego ekranu (null = nie pokazał), Real – ile pól zaliczył według symulatora
/// (null = na planszy nie ma czego liczyć). Porównanie widzi uczeń u siebie i nauczyciel, a cała klasa tylko liczbę robota.
/// </summary>
public sealed record MbotResult(int? Robot, int? Real)
{
    public const int Max = 999_999;

    public MbotResult Checked() => new(Robot is >= -Max and <= Max ? Robot : null, Real is >= 0 and <= Max ? Real : null);
}

/// <summary>
/// Kto wchodzi na planszę. StudentId i Name – uczeń z listy klasy (null = bez imienia). Window – losowy znak okna przeglądarki:
/// po odświeżeniu strony albo zerwaniu sieci to samo okno odzyskuje swoje miejsce, choć stare połączenie jeszcze wisi.
/// </summary>
public sealed record MbotVisitor(string? StudentId = null, string? Name = null, string? Window = null);

public sealed record MbotJoinResult(int Id, MbotLayout Layout, IReadOnlyList<MbotRobot> Robots, MbotShow? Show = null);

public enum MbotShowPhase { Running, Finished }

/// <summary>
/// Pokaz: nauczyciel uruchamia naraz wszystkie programy zgłoszone jako gotowe. StartsIn i EndsIn – za ile milisekund ruszą i staną
/// (od chwili wysłania, bo zegary komputerów się różnią). Finished – programy stoją, roboty czekają na „Wszyscy na start”.
/// Number – który to pokaz na tej planszy: po nim widać, z którego jest wynik.
/// </summary>
public sealed record MbotShow(MbotShowPhase Phase, int StartsIn = 0, int EndsIn = 0, int Number = 0);

/// <summary>Układ planszy po zmianie. Rev rośnie z każdą zmianą; Reset – roboty wracają na start, a programy się zatrzymują.</summary>
public sealed record MbotLayoutChange(int Rev, MbotLayout Layout, bool Reset);

/// <summary>
/// Jedna wspólna plansza mBot2 (listę plansz trzyma <see cref="MbotBoards"/>). Każda przeglądarka sama liczy ruch swojego
/// robota, a serwer tylko pamięta, gdzie kto stoi, i rozsyła pozycje. Robot istnieje, dopóki uczeń jest połączony.
/// </summary>
public sealed class MbotBoard(MbotLayout? layout = null, TimeProvider? clock = null)
{
    /// <summary>Odliczanie przed pokazem: roboty zdążą stanąć na starcie, a uczniowie podnieść wzrok.</summary>
    public const int CountdownSeconds = 3;

    private readonly Lock _lock = new();
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    // Ready – uczeń zgłosił program do pokazu; sam program zostaje w jego przeglądarce. Result – z ostatniego pokazu.
    private sealed record Robot(string Connection, MbotPlace Place, MbotVisitor Who, bool Ready = false, MbotResult? Result = null);

    private readonly SortedDictionary<int, Robot> _robots = [];
    private MbotLayout _layout = layout ?? MbotLayout.Zagroda;
    private bool _changed;
    private bool _layoutChanged;
    private bool _reset;
    private int _rev;
    private MbotShowPhase? _phase;
    private DateTimeOffset _showStart, _showEnd;
    private bool _showChanged;
    private int _showNumber;
    private bool _resultsChanged;

    public MbotLayout Layout
    {
        get { lock (_lock) return _layout; }
    }

    public int Rev
    {
        get { lock (_lock) return _rev; }
    }

    public int Count
    {
        get { lock (_lock) return _robots.Count; }
    }

    /// <summary>Komunikat dla nauczyciela, gdy tego układu nie da się teraz ustawić; null = można.</summary>
    public string? Problem(MbotLayout layout)
    {
        if (layout.Problem() is { } problem) return problem;
        lock (_lock)
            return _robots.Count > 0 && _robots.Keys.Last() is var last && last > layout.Starts.Count
                ? $"W tym układzie jest za mało miejsc startowych ({layout.Starts.Count}) – na planszy jest już robot nr {last}."
                : null;
    }

    /// <summary>
    /// Nowy układ, także w trakcie jazdy (sprawdzony przez <see cref="Problem"/>). Robot, który stoi na swoim starcie,
    /// przenosi się na nowe miejsce, a jadący jedzie dalej; reset = true – wszystkie wracają na start, a pokaz się kończy.
    /// </summary>
    public int SetLayout(MbotLayout layout, bool reset = false)
    {
        lock (_lock)
        {
            foreach (var (id, robot) in _robots.ToList())
                if (reset || robot.Place == _layout.Starts[id - 1]) _robots[id] = robot with { Place = layout.Starts[id - 1] };
            _layout = layout;
            if (reset) SetPhase(null);
            _reset |= reset;
            _layoutChanged = _changed = true;
            return ++_rev;
        }
    }

    /// <summary>Uczeń wchodzi na planszę. Null = brak wolnych miejsc. Po zerwanym połączeniu może poprosić o swoje dawne miejsce.</summary>
    public MbotJoinResult? Join(string connection, int? preferred = null, MbotVisitor? who = null)
    {
        lock (_lock)
        {
            if (IdOf(connection) is not { } id)
            {
                var free = Enumerable.Range(1, _layout.Starts.Count).Where(i => !_robots.ContainsKey(i)).ToList();
                if (free.Count == 0) return null;
                id = preferred is { } p && free.Contains(p) ? p : free[0];
                _robots[id] = new Robot(connection, _layout.Starts[id - 1], who ?? new MbotVisitor());
                _changed = true;
            }
            return new MbotJoinResult(id, _layout, Snapshot(), CurrentShow());
        }
    }

    /// <summary>Nowa pozycja robota tego ucznia. Pozycje spoza planszy pomijamy.</summary>
    public void Move(string connection, double x, double y, double heading)
    {
        lock (_lock)
        {
            if (!(x >= 0 && x <= _layout.W && y >= 0 && y <= _layout.H && double.IsFinite(heading))) return;
            if (IdOf(connection) is not { } id) return;
            var place = new MbotPlace(x, y, heading);
            if (_robots[id].Place == place) return;
            _robots[id] = _robots[id] with { Place = place };
            _changed = true;
        }
    }

    public void Leave(string connection)
    {
        lock (_lock)
        {
            if (IdOf(connection) is not { } id) return;
            _robots.Remove(id);
            _changed = true;
            if (_robots.Count == 0) SetPhase(null);      // następna klasa nie trafi na stary pokaz
        }
    }

    /// <summary>Uczeń zgłasza program do pokazu albo wycofuje zgłoszenie; true – coś się zmieniło.</summary>
    public bool SetReady(string connection, bool ready)
    {
        lock (_lock)
        {
            if (IdOf(connection) is not { } id || _robots[id].Ready == ready) return false;
            _robots[id] = _robots[id] with { Ready = ready };
            return true;
        }
    }

    /// <summary>Numery robotów, których programy są zgłoszone do pokazu.</summary>
    public IReadOnlySet<int> ReadyIds()
    {
        lock (_lock) return _robots.Where(r => r.Value.Ready).Select(r => r.Key).ToHashSet();
    }

    /// <summary>Wynik robota w pokazie nr show; spóźnione wyniki z poprzednich pokazów pomijamy.</summary>
    public void SetResult(string connection, int show, MbotResult result)
    {
        lock (_lock)
        {
            if (show != _showNumber || IdOf(connection) is not { } id || _robots[id].Result == result.Checked()) return;
            _robots[id] = _robots[id] with { Result = result.Checked() };
            _resultsChanged = true;
            _changed |= _phase is not null;
        }
    }

    /// <summary>Wyniki ostatniego pokazu według numeru robota.</summary>
    public IReadOnlyDictionary<int, MbotResult> Results()
    {
        lock (_lock) return ResultsById();
    }

    /// <summary>Wyniki, jeśli od ostatniego pytania któryś się zmienił; inaczej null.</summary>
    public IReadOnlyDictionary<int, MbotResult>? TakeResults()
    {
        lock (_lock)
        {
            if (!_resultsChanged) return null;
            _resultsChanged = false;
            return ResultsById();
        }
    }

    private Dictionary<int, MbotResult> ResultsById() =>
        _robots.Where(r => r.Value.Result is not null).ToDictionary(r => r.Key, r => r.Value.Result!);

    public MbotShow? Show
    {
        get { lock (_lock) return CurrentShow(); }
    }

    /// <summary>
    /// Zaczyna pokaz: wszystkie roboty na start, a po odliczaniu ruszają programy zgłoszone jako gotowe (reszta robotów stoi).
    /// Zwraca komunikat dla nauczyciela, gdy się nie da; null = pokaz się zaczął.
    /// </summary>
    public string? StartShow(int seconds)
    {
        if (seconds is < 10 or > 1800) return "Czas pokazu: od 10 sekund do 30 minut.";
        lock (_lock)
        {
            if (_phase == MbotShowPhase.Running) return "Pokaz już trwa.";
            if (!_robots.Values.Any(r => r.Ready)) return "Nikt nie zgłosił jeszcze gotowego programu.";
            foreach (var (id, robot) in _robots.ToList()) _robots[id] = robot with { Place = _layout.Starts[id - 1], Result = null };
            _changed = _resultsChanged = true;
            _showNumber++;
            _showStart = _clock.GetUtcNow().AddSeconds(CountdownSeconds);
            _showEnd = _showStart.AddSeconds(seconds);
            SetPhase(MbotShowPhase.Running);
            return null;
        }
    }

    /// <summary>Kończy pokaz przed czasem: programy stają, roboty zostają tam, gdzie są. W trakcie odliczania – odwołuje go.</summary>
    public void StopShow()
    {
        lock (_lock)
            if (_phase == MbotShowPhase.Running) SetPhase(_clock.GetUtcNow() < _showStart ? null : MbotShowPhase.Finished);
    }

    /// <summary>Pokaz, jeśli od ostatniego pytania się zaczął albo skończył (także z upływem czasu); show = null – wracamy do ćwiczeń.</summary>
    public bool TakeShowChange(out MbotShow? show)
    {
        lock (_lock)
        {
            if (_phase == MbotShowPhase.Running && _clock.GetUtcNow() >= _showEnd) SetPhase(MbotShowPhase.Finished);
            show = CurrentShow();
            var changed = _showChanged;
            _showChanged = false;
            return changed;
        }
    }

    private void SetPhase(MbotShowPhase? phase)
    {
        _showChanged |= phase != _phase;
        _changed |= phase != _phase;             // wyniki przy robotach widać tylko w pokazie
        _phase = phase;
    }

    private MbotShow? CurrentShow()
    {
        if (_phase != MbotShowPhase.Running) return _phase is { } phase ? new MbotShow(phase, Number: _showNumber) : null;
        var now = _clock.GetUtcNow();
        return new MbotShow(MbotShowPhase.Running, Left(_showStart), Left(_showEnd), _showNumber);
        int Left(DateTimeOffset at) => Math.Max(0, (int)(at - now).TotalMilliseconds);
    }

    /// <summary>Odstawia wybrane roboty na start i zwraca połączenia ich uczniów (trzeba zatrzymać programy).</summary>
    public IReadOnlyList<string> Reset(IReadOnlyCollection<int> ids)
    {
        lock (_lock)
        {
            var chosen = _robots.Where(r => ids.Contains(r.Key)).ToList();
            foreach (var (id, robot) in chosen) _robots[id] = robot with { Place = _layout.Starts[id - 1] };
            _changed |= chosen.Count > 0;
            return [.. chosen.Select(r => r.Value.Connection)];
        }
    }

    /// <summary>Kto jest na planszy: numer robota, połączenie i uczeń.</summary>
    public IReadOnlyList<(int Id, string Connection, MbotVisitor Who)> Visitors()
    {
        lock (_lock) return [.. _robots.Select(r => (r.Key, r.Value.Connection, r.Value.Who))];
    }

    public IReadOnlyList<MbotRobot> Robots()
    {
        lock (_lock) return Snapshot();
    }

    /// <summary>Wszystkie roboty, jeśli od ostatniego pytania coś się zmieniło; inaczej null.</summary>
    public IReadOnlyList<MbotRobot>? TakeChanges()
    {
        lock (_lock)
        {
            if (!_changed) return null;
            _changed = false;
            return Snapshot();
        }
    }

    /// <summary>Układ, jeśli nauczyciel zmienił go od ostatniego pytania; inaczej null.</summary>
    public MbotLayoutChange? TakeLayoutChange()
    {
        lock (_lock)
        {
            if (!_layoutChanged) return null;
            var change = new MbotLayoutChange(_rev, _layout, _reset);
            _layoutChanged = _reset = false;
            return change;
        }
    }

    private int? IdOf(string connection)
    {
        foreach (var (id, robot) in _robots)
            if (robot.Connection == connection) return id;
        return null;
    }

    private List<MbotRobot> Snapshot() =>
        [.. _robots.Select(r => new MbotRobot(r.Key, r.Value.Place.X, r.Value.Place.Y, r.Value.Place.Heading, r.Value.Who.Name,
            _phase is null ? null : r.Value.Result?.Robot))];
}

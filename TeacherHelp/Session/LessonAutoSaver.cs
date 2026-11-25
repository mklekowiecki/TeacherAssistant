namespace TeacherHelp.Session;

/// <summary>
/// Autozapis lekcji na serwer po każdej zmianie (także gdy uczeń zaznaczy zadanie).
/// Zmiany z jednej chwili (np. kilku uczniów naraz) zbieramy w jeden zapis po <see cref="Delay"/>.
/// Zapis zawsze trafia do katalogu o nazwie lekcji – ostatni stan nadpisuje poprzedni.
/// </summary>
public sealed class LessonAutoSaver : IHostedService, IDisposable
{
    public static readonly TimeSpan Delay = TimeSpan.FromMilliseconds(300);

    private readonly SessionService _session;
    private readonly LessonStore _store;
    private readonly ILogger<LessonAutoSaver> _logger;
    private readonly Timer _timer;
    // Jeden zapis naraz i zawsze w kolejności zmian (starszy stan nie nadpisze nowszego).
    private readonly Lock _saveLock = new();
    private (string Name, long Version)? _saved;
    private int _pending; // 1 = zapis już zaplanowany

    public LessonAutoSaver(SessionService session, LessonStore store, ILogger<LessonAutoSaver> logger)
    {
        _session = session;
        _store = store;
        _logger = logger;
        _timer = new Timer(_ => SaveNow());
    }

    public Task StartAsync(CancellationToken cancellationToken)
    {
        _session.Changed += OnChanged;
        return Task.CompletedTask;
    }

    /// <summary>Zamknięcie serwera: zapisujemy to, co czekało na zapis.</summary>
    public Task StopAsync(CancellationToken cancellationToken)
    {
        _session.Changed -= OnChanged;
        SaveNow();
        return Task.CompletedTask;
    }

    // Termin liczymy od pierwszej zmiany – ciągłe kliknięcia uczniów nie odsuwają zapisu w nieskończoność.
    private void OnChanged()
    {
        if (Interlocked.Exchange(ref _pending, 1) == 0) _timer.Change(Delay, Timeout.InfiniteTimeSpan);
    }

    public void SaveNow()
    {
        lock (_saveLock)
        {
            Interlocked.Exchange(ref _pending, 0);
            if (_session.Snapshot() is { } snapshot) Write(snapshot);
        }
    }

    /// <summary>Kończy sesję po zapisaniu jej ostatniego stanu.</summary>
    public bool EndSession()
    {
        lock (_saveLock)
        {
            return _session.End(Write);
        }
    }

    private void Write(LessonSnapshot snapshot)
    {
        var key = (snapshot.State.Info.SaveName, snapshot.Version);
        if (_saved == key) return;
        try
        {
            _store.Save(snapshot);
            _saved = key;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            _logger.LogWarning(e, "Nie udało się zapisać lekcji {Name} w {Root}", key.SaveName, _store.Root);
        }
    }

    public void Dispose() => _timer.Dispose();
}

namespace TeacherHelp.Session;

/// <summary>Wynik ostatniego autozapisu: nazwa zapisu, czas i błąd (null = zapisano).</summary>
public sealed record SaveStatus(string Name, DateTime At, string? Error = null);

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

    /// <summary>Ostatni autozapis (do pokazania w panelu nauczyciela).</summary>
    public SaveStatus? LastStatus { get; private set; }

    /// <summary>Po każdej próbie zapisu (udanej albo nie) – panel nauczyciela pokazuje „Zapisano o …” albo błąd.</summary>
    public event Action<SaveStatus>? Saved;

    private readonly FileStorage? _files;
    private readonly TimeProvider _clock;

    /// <param name="files">Zawartość udostępnionych plików – dokopiowywana do zapisu (null = zapis bez plików).</param>
    /// <param name="clock">Zegar do czasu „Zapisano o …”; domyślnie systemowy.</param>
    public LessonAutoSaver(SessionService session, LessonStore store, ILogger<LessonAutoSaver> logger, FileStorage? files = null,
        TimeProvider? clock = null)
    {
        _session = session;
        _store = store;
        _logger = logger;
        _files = files;
        _clock = clock ?? TimeProvider.System;
        _timer = new Timer(_ => OnTimer());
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

    /// <summary>
    /// Wykonuje <paramref name="action"/> (np. pakowanie do ZIP-a), gdy żaden zapis nie trwa – najpierw zapisuje
    /// bieżący stan, więc ZIP trwającej lekcji ma ostatnie zmiany, a autozapis nie podmienia plików w trakcie.
    /// </summary>
    public T WhileSaved<T>(Func<T> action)
    {
        lock (_saveLock)
        {
            Interlocked.Exchange(ref _pending, 0);
            if (_session.Snapshot() is { } snapshot) Write(snapshot);
            return action();
        }
    }

    // Wątek timera: wyjątek tutaj zamknąłby cały serwer, więc Write łapie wszystko.
    private void OnTimer() => SaveNow();

    private void Write(LessonSnapshot snapshot)
    {
        var key = (snapshot.State.Info.SaveName, snapshot.Version);
        if (_saved == key) return;
        SaveStatus status;
        try
        {
            _store.Save(snapshot, _files is null ? null : _files.OpenRead);
            _saved = key;
            status = new SaveStatus(key.SaveName, _clock.GetLocalNow().DateTime);
        }
        catch (Exception e)
        {
            _logger.LogWarning(e, "Nie udało się zapisać lekcji {Name} w {Root}", key.SaveName, _store.Root);
            status = new SaveStatus(key.SaveName, _clock.GetLocalNow().DateTime, $"{e.Message} (katalog: {_store.Root})");
        }
        LastStatus = status;
        try { Saved?.Invoke(status); }
        catch (Exception e) { _logger.LogWarning(e, "Nie udało się powiadomić o zapisie"); }
    }

    public void Dispose() => _timer.Dispose();
}

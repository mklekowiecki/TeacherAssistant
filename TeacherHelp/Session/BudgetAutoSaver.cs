using System.Text;
using System.Text.RegularExpressions;

namespace TeacherHelp.Session;

/// <summary>Autozapis gry w katalogu zapisów: nazwa pliku, czas ostatniego zapisu i liczba graczy.</summary>
public sealed record BudgetSave(string Name, DateTime SavedAt, int Players);

/// <summary>
/// Autozapis „Budżetu domowego”, gdyby nauczyciel zapomniał o „Eksport CSV”: po każdej zmianie gry jej stan
/// (ten sam CSV co eksport) trafia do pliku tej gry w <see cref="Root"/>. Każda gra ma własny plik, więc „Nowa gra”
/// ani restart serwera nie gubią poprzedniej; pusta gra (bez graczy) nie nadpisuje niczego. Trzymamy
/// <see cref="Keep"/> najnowszych plików.
/// </summary>
public sealed partial class BudgetAutoSaver : IHostedService, IDisposable
{
    public const int Keep = 10;
    public static readonly TimeSpan Delay = TimeSpan.FromMilliseconds(300);

    private readonly BudgetService _budget;
    private readonly TimeProvider _clock;
    private readonly ILogger<BudgetAutoSaver> _logger;
    private readonly Timer _timer;
    private readonly Lock _saveLock = new();
    private string? _gameId;
    private string? _fileName;
    private string? _savedCsv;
    private int _pending;

    public BudgetAutoSaver(BudgetService budget, string root, TimeProvider clock, ILogger<BudgetAutoSaver> logger)
    {
        _budget = budget;
        Root = root;
        _clock = clock;
        _logger = logger;
        _timer = new Timer(_ => SaveNow());
    }

    public string Root { get; }

    public Task StartAsync(CancellationToken cancellationToken)
    {
        _budget.Changed += OnChanged;
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        _budget.Changed -= OnChanged;
        SaveNow();
        return Task.CompletedTask;
    }

    private void OnChanged()
    {
        if (Interlocked.Exchange(ref _pending, 1) == 0) _timer.Change(Delay, Timeout.InfiniteTimeSpan);
    }

    /// <summary>Zapisuje bieżący stan od razu (wątek timera – wyjątki tylko do logu).</summary>
    public void SaveNow()
    {
        lock (_saveLock)
        {
            Interlocked.Exchange(ref _pending, 0);
            try
            {
                var (gameId, players, csv) = _budget.Snapshot();
                if (gameId is null || players == 0) return;
                if (gameId != _gameId)
                {
                    _gameId = gameId;
                    _fileName = $"budzet-{_clock.GetLocalNow():yyyy-MM-dd-HHmmss}.csv";
                    _savedCsv = null;
                }
                if (csv == _savedCsv) return;
                Directory.CreateDirectory(Root);
                var path = Path.Combine(Root, _fileName!);
                var temp = path + ".tmp";
                File.WriteAllText(temp, csv, new UTF8Encoding(true));
                File.Move(temp, path, overwrite: true);
                _savedCsv = csv;
                Prune();
            }
            catch (Exception e)
            {
                _logger.LogWarning(e, "Nie udało się zapisać gry „Budżet domowy” w {Root}", Root);
            }
        }
    }

    /// <summary>Autozapisy od najnowszego.</summary>
    public IReadOnlyList<BudgetSave> List()
    {
        if (!Directory.Exists(Root)) return [];
        return Files()
            .Select(f => new BudgetSave(f.Name, f.LastWriteTime, CountPlayers(f.FullName)))
            .ToList();
    }

    /// <summary>Treść autozapisu albo null, gdy nazwa jest nieprawidłowa lub pliku nie ma.</summary>
    public string? Read(string name)
    {
        if (!SaveName().IsMatch(name)) return null;
        var path = Path.Combine(Root, name);
        return File.Exists(path) ? File.ReadAllText(path, Encoding.UTF8) : null;
    }

    private IEnumerable<FileInfo> Files() =>
        new DirectoryInfo(Root).EnumerateFiles("budzet-*.csv")
            .Where(f => SaveName().IsMatch(f.Name))
            .OrderByDescending(f => f.Name, StringComparer.Ordinal);

    private void Prune()
    {
        foreach (var old in Files().Skip(Keep))
        {
            try { old.Delete(); }
            catch (IOException) { }
        }
    }

    private static int CountPlayers(string path)
    {
        try { return Math.Max(0, File.ReadLines(path).Count(l => l.Trim().Length > 0) - 1); }
        catch (IOException) { return 0; }
    }

    [GeneratedRegex(@"^budzet-\d{4}-\d{2}-\d{2}-\d{6}\.csv$", RegexOptions.CultureInvariant)]
    private static partial Regex SaveName();

    public void Dispose() => _timer.Dispose();
}

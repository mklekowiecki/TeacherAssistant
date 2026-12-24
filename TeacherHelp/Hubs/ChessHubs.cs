using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using TeacherHelp.Session;

namespace TeacherHelp.Hubs;

/// <summary>
/// Hub gry „Szachy 3D” przez sieć (gracze i widzowie). Przeglądarka przedstawia się losowym identyfikatorem
/// z localStorage, więc po odświeżeniu (albo na następnej lekcji) wraca na swoje miejsce. Każda partia to grupa
/// SignalR o nazwie kodu; po każdej zmianie grupa dostaje "game" z pełnym stanem partii.
/// </summary>
public sealed class ChessHub(ChessGameService games, ChessClockStore clocks) : Hub
{
    /// <summary>Tempo null – partia bez zegara; gdy nauczyciel zablokował wybór, liczy się jego ustawienie.</summary>
    public async Task<ChessActionResult> Create(string? browserId, string? setId, string? name, string? color, ChessTempo? tempo) =>
        await Enter(() => games.Create(Context.ConnectionId, browserId, setId, name, color, clocks.Resolve(tempo)));

    public async Task<ChessActionResult> Join(string? browserId, string? code, string? name) =>
        await Enter(() => games.Join(Context.ConnectionId, browserId, code, name));

    public async Task<ChessActionResult> Watch(string? code) => await Enter(() => games.Watch(Context.ConnectionId, code));

    public ChessActionResult Move(string? browserId, string? code, int ply, string? from, string? to, string? promotion, string? end) =>
        games.Move(browserId, code, ply, from, to, promotion, end);

    public ChessActionResult Press(string? browserId, string? code, int ply) => games.Press(browserId, code, ply);

    public ChessActionResult Offer(string? browserId, string? code, string? kind) => games.Offer(browserId, code, kind);

    public ChessActionResult Answer(string? browserId, string? code, bool accept) => games.Answer(browserId, code, accept);

    public ChessActionResult CancelOffer(string? browserId, string? code) => games.CancelOffer(browserId, code);

    public ChessActionResult Resign(string? browserId, string? code) => games.Resign(browserId, code);

    public ChessActionResult ReportEnd(string? browserId, string? code, int ply, string? kind) => games.ReportEnd(browserId, code, ply, kind);

    public ChessActionResult Flag(string? browserId, string? code, int ply, string? reason) => games.Flag(browserId, code, ply, reason);

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        games.Disconnect(Context.ConnectionId);
        return base.OnDisconnectedAsync(exception);
    }

    /// <summary>Wejście do partii: połączenie przechodzi do grupy nowej partii (i wychodzi z poprzedniej).</summary>
    private async Task<ChessActionResult> Enter(Func<ChessActionResult> action)
    {
        var before = games.CodeOf(Context.ConnectionId);
        var result = action();
        var after = games.CodeOf(Context.ConnectionId);
        if (before is not null && before != after) await Groups.RemoveFromGroupAsync(Context.ConnectionId, before);
        if (result.Ok && after is not null) await Groups.AddToGroupAsync(Context.ConnectionId, after);
        return result;
    }
}

/// <summary>Hub nauczyciela: lista partii na żywo. Zmiany (odłącz, usuń) idą przez /api/teacher/chess/games/*.</summary>
[Authorize]
public sealed class ChessTeacherHub(ChessGameService games) : Hub
{
    public IReadOnlyList<ChessGameView> GetDashboard() => games.List();
}

/// <summary>Pilnuje końca czasu w partiach z zegarem – także wtedy, gdy obaj gracze zamknęli stronę.</summary>
public sealed class ChessClockWatcher(ChessGameService games, ILogger<ChessClockWatcher> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(200));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try { games.ExpireClocks(); }
                catch (Exception ex) { logger.LogWarning(ex, "Nie udało się zakończyć partii szachów po czasie"); }
            }
        }
        catch (OperationCanceledException) { /* koniec pracy serwera */ }
    }
}

/// <summary>Rozsyła zmiany partii: "game" do grupy partii (albo "deleted"), "dashboard" z listą do nauczycieli, "kicked" do odłączonych.</summary>
public sealed class ChessGameNotifier(
    ChessGameService games,
    IHubContext<ChessHub> players,
    IHubContext<ChessTeacherHub> teachers,
    ILogger<ChessGameNotifier> logger) : IHostedService
{
    public Task StartAsync(CancellationToken cancellationToken)
    {
        games.GameChanged += OnChanged;
        games.Kicked += OnKicked;
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        games.GameChanged -= OnChanged;
        games.Kicked -= OnKicked;
        return Task.CompletedTask;
    }

    private void OnChanged(string code) => _ = Send(async () =>
    {
        var game = games.Get(code);
        if (game is null) await players.Clients.Group(code).SendAsync("deleted", code);
        else await players.Clients.Group(code).SendAsync("game", game);
        await teachers.Clients.All.SendAsync("dashboard", games.List());
    });

    private void OnKicked(string code, IReadOnlyList<string> connections) =>
        _ = Send(() => players.Clients.Clients(connections).SendAsync("kicked", code));

    private async Task Send(Func<Task> send)
    {
        try { await send(); }
        catch (Exception ex) { logger.LogWarning(ex, "Nie udało się rozesłać zmiany partii szachów"); }
    }
}

using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using TeacherHelp.Session;

namespace TeacherHelp.Hubs;

/// <summary>
/// Hub wspólnych plansz mBot2 (strona /mbot): uczeń wybiera planszę i podaje, gdzie jest jego robot.
/// Każda plansza to grupa SignalR o nazwie kodu. Wiadomości: "robots" – pozycje na planszy, "layout" – nauczyciel zmienił układ
/// albo zresetował wszystkie roboty, "reset" – zresetował tego robota, "removed" – robot zdjęty z planszy, "show" – pokaz się zaczął
/// albo skończył, "boards" – lista plansz, "peek" – nauczyciel zaczął (true) albo skończył oglądać tego ucznia.
/// </summary>
public sealed class MbotHub(MbotBoards boards, IHubContext<MbotTeacherHub> teachers) : Hub
{
    public IReadOnlyList<MbotBoardSummary> GetBoards() => boards.List();

    /// <summary>Lista klasy do wybrania siebie; null = plansza bez listy.</summary>
    public IReadOnlyList<MbotStudentChoice>? GetStudents(string? code) => boards.Students(code);

    public async Task<MbotEntry> Join(string? code, int? preferred, string? studentId, string? window)
    {
        var before = boards.CodeOf(Context.ConnectionId);
        var group = code?.Trim().ToLowerInvariant() ?? "";
        // Najpierw grupa, potem wejście – inaczej ruch tuż po odczytaniu pozycji by nam umknął.
        if (before != group) await Groups.AddToGroupAsync(Context.ConnectionId, group);
        var entry = boards.Join(Context.ConnectionId, code, preferred, studentId, window, out var replaced);
        if (replaced is not null) await Clients.Client(replaced).SendAsync("removed", "Ta plansza jest otwarta w innym oknie");
        var leave = entry.Status == MbotJoinStatus.Ok ? before : group;
        if (leave is not null && leave != boards.CodeOf(Context.ConnectionId))
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, leave);
        return entry;
    }

    public async Task Leave()
    {
        if (boards.CodeOf(Context.ConnectionId) is not { } code) return;
        boards.Leave(Context.ConnectionId);
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, code);
    }

    public void Move(double x, double y, double heading) => boards.Move(Context.ConnectionId, x, y, heading);

    /// <summary>Program zgłoszony do pokazu – sam kod zostaje w przeglądarce ucznia.</summary>
    public void SetReady(bool ready) => boards.SetReady(Context.ConnectionId, ready);

    /// <summary>Wynik w pokazie nr show: liczba z ekranu robota (widzą wszyscy) i ile pól naliczył symulator (widzi nauczyciel).</summary>
    public void SetResult(int show, int? robot, int? real) => boards.SetResult(Context.ConnectionId, show, new MbotResult(robot, real));

    /// <summary>
    /// Program i ekran robota dla nauczyciela, który właśnie ogląda tego ucznia. Serwer tylko przekazuje, niczego nie zapamiętuje;
    /// postać podglądu znają strony (peekView w mbot.js, teacher-mbot-peek.js).
    /// </summary>
    public Task SendPeek(JsonElement view) => boards.PeekedBy(Context.ConnectionId) is var (code, robot, watching)
        ? teachers.Clients.Clients(watching).SendAsync("peek", code, robot, view)
        : Task.CompletedTask;

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        boards.Leave(Context.ConnectionId);
        return base.OnDisconnectedAsync(exception);
    }
}

/// <summary>
/// Hub nauczyciela: lista plansz na żywo, podgląd jednej planszy w edytorze ("robots", "layout", "show" i "results" z kodem planszy)
/// i jednego ucznia ("peek": kod planszy, numer robota, program z ekranem).
/// Zmiany idą przez /api/teacher/mbot.
/// </summary>
[Authorize]
public sealed class MbotTeacherHub(MbotBoards boards) : Hub
{
    public IReadOnlyList<MbotBoardSummary> GetDashboard() => boards.List();

    public IReadOnlyList<MbotPerson>? GetPeople(string code) => boards.People(code);

    /// <summary>Podgląd planszy; null = nie ma takiej.</summary>
    public async Task<MbotBoardView?> Watch(string code)
    {
        // Najpierw grupa, potem odczyt – inaczej zmiana w tej chwili by nam umknęła.
        await Groups.AddToGroupAsync(Context.ConnectionId, code);
        return boards.View(code);
    }

    public Task Unwatch(string code) => Groups.RemoveFromGroupAsync(Context.ConnectionId, code);

    /// <summary>Podgląd programu i ekranu tego robota zamiast poprzedniego; false = nie ma go na planszy.</summary>
    public bool Peek(string code, int robot) => boards.Peek(Context.ConnectionId, code, robot);

    public void Unpeek() => boards.Unpeek(Context.ConnectionId);

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        boards.Unpeek(Context.ConnectionId);
        return base.OnDisconnectedAsync(exception);
    }
}

/// <summary>
/// Rozsyła pozycje robotów najwyżej 20 razy na sekundę, całą planszę w jednej wiadomości – przy całej klasie
/// to 20 wiadomości na sekundę na ucznia, a nie 20 razy liczba robotów.
/// </summary>
public sealed class MbotBroadcaster(MbotBoards boards, IHubContext<MbotHub> students, IHubContext<MbotTeacherHub> teachers,
    ILogger<MbotBroadcaster> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(50));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    foreach (var (code, change) in boards.TakeLayoutChanges())
                    {
                        await students.Clients.Group(code).SendAsync("layout", code, change, stoppingToken);
                        await teachers.Clients.Group(code).SendAsync("layout", code, change, stoppingToken);
                    }
                    foreach (var (code, show) in boards.TakeShowChanges())
                    {
                        await students.Clients.Group(code).SendAsync("show", code, show, stoppingToken);
                        await teachers.Clients.Group(code).SendAsync("show", code, show, stoppingToken);
                    }
                    foreach (var (code, robots) in boards.TakeMoves())
                    {
                        await students.Clients.Group(code).SendAsync("robots", robots, stoppingToken);
                        await teachers.Clients.Group(code).SendAsync("robots", code, robots, stoppingToken);
                    }
                    foreach (var (code, results) in boards.TakeResults())
                        await teachers.Clients.Group(code).SendAsync("results", code, results, stoppingToken);
                    foreach (var (student, on) in boards.TakePeekChanges())
                        await students.Clients.Client(student).SendAsync("peek", on, stoppingToken);
                    if (boards.TakeListChange() is not { } list) continue;
                    await students.Clients.All.SendAsync("boards", list, stoppingToken);
                    await teachers.Clients.All.SendAsync("dashboard", list, stoppingToken);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logger.LogWarning(ex, "Nie udało się rozesłać zmian na planszach mBot2");
                }
            }
        }
        catch (OperationCanceledException) { /* koniec pracy serwera */ }
    }
}

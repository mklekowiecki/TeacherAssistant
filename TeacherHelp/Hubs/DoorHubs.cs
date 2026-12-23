using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using TeacherHelp.Session;

namespace TeacherHelp.Hubs;

/// <summary>
/// Hub panelu „Zamek szyfrowy” (tablet przy drzwiach, bez logowania). Panel przedstawia się identyfikatorem
/// z localStorage; każdy panel to grupa SignalR „door:&lt;id&gt;”, która po zmianie dostaje "panel" z pełnym stanem.
/// </summary>
public sealed class DoorPanelHub(DoorLockService doors) : Hub
{
    public async Task<DoorPanelView?> Connect(string? browserId)
    {
        var view = doors.Connect(Context.ConnectionId, browserId);
        if (view is not null) await Groups.AddToGroupAsync(Context.ConnectionId, DoorNotifier.Group(view.Id));
        return view;
    }

    /// <summary>Uczeń rozwiązał zadanie i stuknął swoje imię.</summary>
    public DoorEnterStatus Enter(string? studentId) =>
        doors.PanelOf(Context.ConnectionId) is { } panel ? doors.Enter(panel, studentId) : DoorEnterStatus.Closed;

    /// <summary>
    /// Próba kodu (dobra albo zła) – do monitora nauczyciela; text: „405 min = 1 h”, thinkMs – czas namysłu.
    /// Odpowiedź mówi panelowi, czy pokazać ostrzeżenie albo karę za zbyt szybkie zgadywanie (null – wejście zamknięte).
    /// </summary>
    public DoorAttemptResult? Attempt(bool ok, string? text, int thinkMs) =>
        doors.PanelOf(Context.ConnectionId) is { } panel ? doors.Attempt(panel, ok, text, thinkMs) : null;

    /// <summary>Nowe zadanie na ekranie panelu (tekst „4 cm 2 mm = ? mm” i odpowiedź) – dla monitora nauczyciela.</summary>
    public bool ShowTask(string? text, string? answer) =>
        doors.PanelOf(Context.ConnectionId) is { } panel && doors.ShowTask(panel, text, answer);

    /// <summary>Anonimowy powrót (uczeń już wszedł wcześniej, np. wraca z toalety).</summary>
    public bool Return() => doors.PanelOf(Context.ConnectionId) is { } panel && doors.Return(panel);

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        doors.Disconnect(Context.ConnectionId);
        return base.OnDisconnectedAsync(exception);
    }
}

/// <summary>Hub pilota nauczyciela: panele i klasy na żywo, "entered" – zielony komunikat. Zmiany idą przez /api/teacher/door/*.</summary>
[Authorize]
public sealed class DoorTeacherHub(DoorLockService doors) : Hub
{
    public DoorDashboard GetDashboard() => doors.Dashboard();
}

/// <summary>Rozsyła zmiany: "panel" i "newTask" do tabletu,"dashboard", "entered", "attempt", "returned" i "task" do nauczycieli.</summary>
public sealed class DoorNotifier(
    DoorLockService doors,
    IHubContext<DoorPanelHub> panels,
    IHubContext<DoorTeacherHub> teachers,
    ILogger<DoorNotifier> logger) : IHostedService
{
    /// <summary>Co tyle sprawdzamy zmianę daty (zamknięcie wejścia zapomnianego na noc, porządki w historii).</summary>
    private static readonly TimeSpan MaintainEvery = TimeSpan.FromSeconds(30);
    private Timer? _timer;

    public static string Group(string panelId) => "door:" + panelId;

    public Task StartAsync(CancellationToken cancellationToken)
    {
        doors.PanelChanged += OnPanel;
        doors.DashboardChanged += OnDashboard;
        doors.Entered += OnEntered;
        doors.Attempted += OnAttempt;
        doors.Returned += OnReturned;
        doors.TaskShown += OnTask;
        doors.NewTaskRequested += OnNewTask;
        _timer = new Timer(_ => Maintain(), null, MaintainEvery, MaintainEvery);
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        _timer?.Dispose();
        doors.PanelChanged -= OnPanel;
        doors.DashboardChanged -= OnDashboard;
        doors.Entered -= OnEntered;
        doors.Attempted -= OnAttempt;
        doors.Returned -= OnReturned;
        doors.TaskShown -= OnTask;
        doors.NewTaskRequested -= OnNewTask;
        return Task.CompletedTask;
    }

    private void Maintain()
    {
        try { doors.Maintain(); }
        catch (Exception ex) { logger.LogWarning(ex, "Nie udały się porządki w sesjach zamka szyfrowego"); }
    }

    private void OnPanel(string panelId) => _ = Send(async () =>
    {
        if (doors.PanelView(panelId) is { } view) await panels.Clients.Group(Group(panelId)).SendAsync("panel", view);
        await teachers.Clients.All.SendAsync("dashboard", doors.Dashboard());
    });

    private void OnDashboard() => _ = Send(() => teachers.Clients.All.SendAsync("dashboard", doors.Dashboard()));

    private void OnEntered(string panelId, string label) =>
        _ = Send(() => teachers.Clients.All.SendAsync("entered", panelId, label));

    private void OnAttempt(string panelId, bool ok, string text) =>
        _ = Send(() => teachers.Clients.All.SendAsync("attempt", panelId, ok, text));

    private void OnReturned(string panelId) => _ = Send(() => teachers.Clients.All.SendAsync("returned", panelId));

    private void OnTask(string panelId, DoorTask task) => _ = Send(() => teachers.Clients.All.SendAsync("task", panelId, task));

    // Nauczyciel przelosował zadanie z monitora – panel losuje nowe (i zgłasza je przez ShowTask).
    private void OnNewTask(string panelId) => _ = Send(() => panels.Clients.Group(Group(panelId)).SendAsync("newTask"));

    private async Task Send(Func<Task> send)
    {
        try { await send(); }
        catch (Exception ex) { logger.LogWarning(ex, "Nie udało się rozesłać zmiany zamka szyfrowego"); }
    }
}

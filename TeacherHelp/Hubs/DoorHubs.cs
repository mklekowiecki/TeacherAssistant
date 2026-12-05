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

/// <summary>Rozsyła zmiany: "panel" do tabletu, "dashboard" i "entered" do nauczycieli.</summary>
public sealed class DoorNotifier(
    DoorLockService doors,
    IHubContext<DoorPanelHub> panels,
    IHubContext<DoorTeacherHub> teachers,
    ILogger<DoorNotifier> logger) : IHostedService
{
    public static string Group(string panelId) => "door:" + panelId;

    public Task StartAsync(CancellationToken cancellationToken)
    {
        doors.PanelChanged += OnPanel;
        doors.DashboardChanged += OnDashboard;
        doors.Entered += OnEntered;
        doors.PanelRemoved += OnRemoved;
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        doors.PanelChanged -= OnPanel;
        doors.DashboardChanged -= OnDashboard;
        doors.Entered -= OnEntered;
        doors.PanelRemoved -= OnRemoved;
        return Task.CompletedTask;
    }

    private void OnPanel(string panelId) => _ = Send(async () =>
    {
        if (doors.PanelView(panelId) is { } view) await panels.Clients.Group(Group(panelId)).SendAsync("panel", view);
        await teachers.Clients.All.SendAsync("dashboard", doors.Dashboard());
    });

    private void OnDashboard() => _ = Send(() => teachers.Clients.All.SendAsync("dashboard", doors.Dashboard()));

    private void OnEntered(string panelId, string label) =>
        _ = Send(() => teachers.Clients.All.SendAsync("entered", panelId, label));

    // Usunięty panel: tablet łączy się od nowa i zapisuje jako nowy („Panel N”).
    private void OnRemoved(string panelId) => _ = Send(() => panels.Clients.Group(Group(panelId)).SendAsync("removed"));

    private async Task Send(Func<Task> send)
    {
        try { await send(); }
        catch (Exception ex) { logger.LogWarning(ex, "Nie udało się rozesłać zmiany zamka szyfrowego"); }
    }
}

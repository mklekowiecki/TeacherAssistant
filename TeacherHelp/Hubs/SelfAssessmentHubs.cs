using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using TeacherHelp.Session;

namespace TeacherHelp.Hubs;

/// <summary>
/// Strona ucznia „Samoocena” (bez logowania). Przeglądarka przedstawia się identyfikatorem z localStorage;
/// po sygnale "changed" pobiera swój widok od nowa.
/// </summary>
public sealed class SelfAssessmentHub(DoorLockService doors) : Hub
{
    public SelfStudentView GetView(string? browserId) => doors.SelfStudentView(browserId);

    public SelfSubmitStatus Submit(string? browserId, string? sessionId, string? studentId, int grade, string? reason) =>
        doors.SubmitSelfAssessment(browserId, sessionId, studentId, grade, reason);
}

/// <summary>Panel nauczyciela: tylko odczyt, zmiany idą przez /api/teacher/self-assessment/*.</summary>
[Authorize]
public sealed class SelfAssessmentTeacherHub(DoorLockService doors) : Hub
{
    public SelfDashboard GetDashboard() => doors.SelfDashboard();
}

/// <summary>Rozsyła zmiany samooceny; zmiany w zamku też, bo lista uczniów to obecni z sesji.</summary>
public sealed class SelfAssessmentNotifier(
    DoorLockService doors,
    IHubContext<SelfAssessmentHub> students,
    IHubContext<SelfAssessmentTeacherHub> teachers,
    ILogger<SelfAssessmentNotifier> logger) : IHostedService
{
    /// <summary>Wysyłamy po kolei – przy kilku wpisach naraz starszy widok nie może dotrzeć jako ostatni.</summary>
    private readonly SemaphoreSlim _sending = new(1, 1);

    public Task StartAsync(CancellationToken cancellationToken)
    {
        doors.SelfAssessmentChanged += OnChanged;
        doors.DashboardChanged += OnChanged;
        doors.PanelChanged += OnPanel;
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        doors.SelfAssessmentChanged -= OnChanged;
        doors.DashboardChanged -= OnChanged;
        doors.PanelChanged -= OnPanel;
        return Task.CompletedTask;
    }

    private void OnPanel(string panelId) => OnChanged();

    private void OnChanged() => _ = SendAsync();

    private async Task SendAsync()
    {
        await _sending.WaitAsync();
        try
        {
            await teachers.Clients.All.SendAsync("dashboard", doors.SelfDashboard());
            await students.Clients.All.SendAsync("changed");
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Nie udało się rozesłać zmiany samooceny");
        }
        finally
        {
            _sending.Release();
        }
    }
}

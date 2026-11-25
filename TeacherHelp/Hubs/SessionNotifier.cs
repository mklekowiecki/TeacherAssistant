using Microsoft.AspNetCore.SignalR;
using TeacherHelp.Session;

namespace TeacherHelp.Hubs;

/// <summary>Rozsyła zmiany stanu sesji do nauczycieli (pełny dashboard) i uczniów (sygnał "changed").</summary>
public sealed class SessionNotifier(
    SessionService session,
    IHubContext<TeacherHub> teachers,
    IHubContext<StudentHub> students,
    LessonAutoSaver saver,
    ILogger<SessionNotifier> logger) : IHostedService
{
    public Task StartAsync(CancellationToken cancellationToken)
    {
        session.Changed += OnChanged;
        saver.Saved += OnSaved;
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        session.Changed -= OnChanged;
        saver.Saved -= OnSaved;
        return Task.CompletedTask;
    }

    private void OnChanged() => _ = NotifyAsync();

    // Tylko nauczyciele: „Zapisano o …” albo błąd zapisu (uczniowie nie muszą odświeżać widoku).
    private void OnSaved(SaveStatus status) => _ = SendSafeAsync(() => teachers.Clients.All.SendAsync("saveStatus", status));

    private async Task SendSafeAsync(Func<Task> send)
    {
        try { await send(); }
        catch (Exception ex) { logger.LogWarning(ex, "Nie udało się wysłać stanu zapisu"); }
    }

    private async Task NotifyAsync()
    {
        try
        {
            // Wiadomości mogą dojść w innej kolejności; klient nauczyciela odrzuca starsze po Version.
            await teachers.Clients.All.SendAsync("dashboard", session.GetDashboard());
            await students.Clients.All.SendAsync("changed");
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Nie udało się rozesłać zmiany sesji");
        }
    }
}

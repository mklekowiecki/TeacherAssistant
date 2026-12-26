using Microsoft.AspNetCore.SignalR;
using TeacherHelp.Session;

namespace TeacherHelp.Hubs;

/// <summary>
/// Rozsyła zmiany lekcji w pokojach: nauczycielom obserwującym pokój pełny dashboard, uczniom pokoju sygnał "changed".
/// Zmiana listy pokoi (nowy, usunięty, inna nazwa, początek / koniec lekcji) – "rooms" do wszystkich.
/// </summary>
public sealed class SessionNotifier(
    RoomRegistry rooms,
    IHubContext<TeacherHub> teachers,
    IHubContext<StudentHub> students,
    ILogger<SessionNotifier> logger) : IHostedService
{
    public Task StartAsync(CancellationToken cancellationToken)
    {
        rooms.Changed += OnChanged;
        rooms.Saved += OnSaved;
        rooms.RoomsChanged += OnRoomsChanged;
        rooms.AwardsChanged += OnAwardsChanged;
        rooms.ClassesChanged += OnClassesChanged;
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        rooms.Changed -= OnChanged;
        rooms.Saved -= OnSaved;
        rooms.RoomsChanged -= OnRoomsChanged;
        rooms.AwardsChanged -= OnAwardsChanged;
        rooms.ClassesChanged -= OnClassesChanged;
        return Task.CompletedTask;
    }

    private void OnChanged(Room room) => _ = SendSafeAsync(async () =>
    {
        // Wiadomości mogą dojść w innej kolejności; klient nauczyciela odrzuca starsze po Version.
        await teachers.Clients.Group(TeacherHub.Group(room.Code)).SendAsync("dashboard", room.Session.GetDashboard(), room.Code);
        await students.Clients.Group(StudentHub.Group(room.Code)).SendAsync("changed");
    });

    // Tylko nauczyciele: „Zapisano o …” albo błąd zapisu (uczniowie nie muszą odświeżać widoku).
    private void OnSaved(Room room, SaveStatus status) =>
        _ = SendSafeAsync(() => teachers.Clients.Group(TeacherHub.Group(room.Code)).SendAsync("saveStatus", status, room.Code));

    // Sygnał bez treści: nauczyciel pobiera stronę „Nagrody” od nowa, a uczeń swój widok (są w nim tylko jego nagrody).
    private void OnAwardsChanged(Room room) => _ = SendSafeAsync(async () =>
    {
        await teachers.Clients.Group(TeacherHub.Group(room.Code)).SendAsync("awards", room.Code);
        await students.Clients.Group(StudentHub.Group(room.Code)).SendAsync("changed");
    });

    // Tylko nauczyciele w pokoju: strona „Klasy” i wybór klasy w oknie startowym pobierają listę od nowa.
    private void OnClassesChanged(Room room) =>
        _ = SendSafeAsync(() => teachers.Clients.Group(TeacherHub.Group(room.Code)).SendAsync("classes", room.Code));

    private void OnRoomsChanged() => _ = SendSafeAsync(async () =>
    {
        await teachers.Clients.All.SendAsync("rooms", rooms.Summaries());
        await students.Clients.All.SendAsync("rooms");
    });

    private async Task SendSafeAsync(Func<Task> send)
    {
        try { await send(); }
        catch (Exception ex) { logger.LogWarning(ex, "Nie udało się rozesłać zmiany lekcji"); }
    }
}

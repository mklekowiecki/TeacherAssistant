using TeacherHelp.Session;

namespace TeacherHelp.Endpoints;

/// <summary>
/// Wspólny schemat godzin lekcji (Dzwonek, monitor Zamka) – odczyt i zapis bez logowania,
/// oraz ustawienia monitora Zamka (za hasłem nauczyciela, jak cały monitor).
/// </summary>
internal static class BellEndpoints
{
    public static IEndpointRouteBuilder MapBellEndpoints(this IEndpointRouteBuilder app)
    {
        var bell = app.MapGroup("/api/bell");
        bell.MapGet("/schedule", (BellScheduleStore store) => Results.Ok(store.Schedule()));
        bell.MapPut("/schedule", (BellSchedule body, BellScheduleStore store) =>
        {
            try { return Results.Ok(store.SaveSchedule(body)); }
            catch (ArgumentException e) { return Results.BadRequest(e.Message); }
        });
        return app;
    }

    public static IEndpointRouteBuilder MapDoorMonitorEndpoints(this IEndpointRouteBuilder secured)
    {
        var monitor = secured.MapGroup("/door/monitor");
        monitor.MapGet("", (BellScheduleStore store) => Results.Ok(store.Monitor()));
        monitor.MapPut("", (DoorMonitorSettings body, BellScheduleStore store) =>
        {
            try { return Results.Ok(store.SaveMonitor(body)); }
            catch (ArgumentException e) { return Results.BadRequest(e.Message); }
        });
        return secured;
    }
}

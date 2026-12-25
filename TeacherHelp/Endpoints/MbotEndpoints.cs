using Microsoft.AspNetCore.SignalR;
using TeacherHelp.Hubs;
using TeacherHelp.Session;

namespace TeacherHelp.Endpoints;

/// <summary>Wspólne plansze mBot2: lista (też na żywo przez /hubs/mbot-teacher), układ każdej planszy i scenariusze do wczytania.</summary>
internal static class MbotEndpoints
{
    public static IEndpointRouteBuilder MapMbotEndpoints(this IEndpointRouteBuilder secured)
    {
        var api = secured.MapGroup("/mbot/boards");

        api.MapGet("", (MbotBoards boards) => Results.Ok(boards.List()));

        // Bez nazwy scenariusza – Zagroda.
        api.MapPost("", (MbotBoardRequest req, MbotBoards boards, MbotScenarios scenarios) =>
        {
            var scenario = scenarios.List().FirstOrDefault(s => s.Name == req.Scenario);
            if (scenario is null && !string.IsNullOrEmpty(req.Scenario)) return Results.BadRequest("Nie ma już takiego scenariusza.");
            try { return Results.Ok(boards.Create(req.Name, scenario?.Layout, req.ClassId)); }
            catch (FormatException e) { return Results.BadRequest(e.Message); }
        });

        api.MapPut("/{code}", (string code, MbotBoardRequest req, MbotBoards boards) =>
        {
            try { return boards.Rename(code, req.Name) ? Results.NoContent() : Results.NotFound("Nie ma takiej planszy."); }
            catch (FormatException e) { return Results.BadRequest(e.Message); }
        });

        api.MapDelete("/{code}", (string code, MbotBoards boards) =>
            boards.Delete(code) ? Results.NoContent() : Results.NotFound("Nie ma takiej planszy."));

        // Zmiana układu tylko tej planszy, także w trakcie jazdy; reset – roboty wracają na start (sam reset: bez układu).
        api.MapPut("/{code}/layout", (string code, MbotLayoutRequest req, MbotBoards boards) =>
        {
            var result = boards.SetLayout(code, req.Layout, req.Reset);
            return !result.Found ? Results.NotFound("Nie ma takiej planszy.")
                : result.Problem is { } problem ? Results.BadRequest(problem)
                : Results.Ok(new { rev = result.Rev });
        });

        // Klasa, z której listy uczniowie wybierają siebie; po zmianie wchodzą od nowa.
        api.MapPut("/{code}/class", async (string code, MbotClassRequest req, MbotBoards boards, IHubContext<MbotHub> students) =>
        {
            try { return await Removed(students, code, boards.SetClass(code, req.ClassId), "Nauczyciel zmienił listę klasy – wejdź jeszcze raz"); }
            catch (FormatException e) { return Results.BadRequest(e.Message); }
        });

        // Wybrani uczniowie: robot na start (program się zatrzymuje) albo zdjęcie z planszy.
        api.MapPost("/{code}/robots/reset", async (string code, MbotRobotsRequest req, MbotBoards boards, IHubContext<MbotHub> students) =>
        {
            if (boards.ResetRobots(code, req.Ids ?? []) is not { } connections) return Results.NotFound("Nie ma takiej planszy.");
            await students.Clients.Clients(connections).SendAsync("reset");
            return Results.Ok(new { count = connections.Count });
        });

        api.MapPost("/{code}/robots/remove", (string code, MbotRobotsRequest req, MbotBoards boards, IHubContext<MbotHub> students) =>
            Removed(students, code, boards.RemoveRobots(code, req.Ids ?? []), "Nauczyciel zdjął Twojego robota z planszy"));

        // Pokaz: wszystkie zgłoszone programy naraz, przez podany czas. Potem roboty stoją, aż nauczyciel odstawi je na start.
        api.MapPost("/{code}/show", (string code, MbotShowRequest req, MbotBoards boards) => boards.StartShow(code, req.Seconds) switch
        {
            { Found: false } => Results.NotFound("Nie ma takiej planszy."),
            { Problem: { } problem } => Results.BadRequest(problem),
            _ => Results.NoContent(),
        });

        api.MapPost("/{code}/show/stop", (string code, MbotBoards boards) =>
            boards.StopShow(code) ? Results.NoContent() : Results.NotFound("Nie ma takiej planszy."));

        var scenarioApi = secured.MapGroup("/mbot/scenarios");

        scenarioApi.MapGet("", (MbotScenarios scenarios) => Results.Ok(scenarios.List()));

        scenarioApi.MapPut("", (MbotScenarioRequest req, MbotScenarios scenarios) =>
        {
            try { scenarios.Save(req.Name, req.Layout); }
            catch (FormatException e) { return Results.BadRequest(e.Message); }
            return Results.Ok(scenarios.List());
        });

        // Nazwa w ?name=, bo może mieć ukośnik, a ten w ścieżce adresu nie jest odkodowywany.
        scenarioApi.MapDelete("", (string name, MbotScenarios scenarios) =>
            scenarios.Delete(name) ? Results.Ok(scenarios.List()) : Results.NotFound("Nie ma takiego scenariusza."));

        return secured;
    }

    private static async Task<IResult> Removed(IHubContext<MbotHub> students, string code, IReadOnlyList<string>? connections, string why)
    {
        if (connections is null) return Results.NotFound("Nie ma takiej planszy.");
        foreach (var connection in connections) await students.Groups.RemoveFromGroupAsync(connection, code.ToLowerInvariant());
        await students.Clients.Clients(connections).SendAsync("removed", why);
        return Results.Ok(new { count = connections.Count });
    }
}

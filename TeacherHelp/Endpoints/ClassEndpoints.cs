using TeacherHelp.Session;

namespace TeacherHelp.Endpoints;

/// <summary>Klasa do wyboru poza pokojem: Students – liczba uczniów.</summary>
internal sealed record ClassChoice(string Id, string Name, int Students);

/// <summary>Klasy jednego pokoju na liście wszystkich.</summary>
internal sealed record RoomClassChoices(string Code, string Name, IReadOnlyList<ClassChoice> Classes);

/// <summary>
/// Klasy (listy uczniów). Zmienia się je tylko w pokoju; poza nim jest lista do wyboru i klasy sprzed podziału na pokoje.
/// </summary>
internal static class ClassEndpoints
{
    /// <summary>W grupie pokoju (<c>/rooms/{room}/classes</c>).</summary>
    public static IEndpointRouteBuilder MapRoomClassEndpoints(this IEndpointRouteBuilder roomApi)
    {
        var classes = roomApi.MapGroup("/classes");
        classes.MapGet("", (Room room) => Try(() => Results.Ok(room.Classes.All())));
        classes.MapGet("/{id}", (string id, Room room) => room.Classes.Get(id) is { } c ? Results.Ok(c) : Results.NotFound(Messages.NoSuchClass));
        classes.MapPost("", (ClassRequest body, Room room) => Try(() => Results.Ok(room.Classes.Save(null, body.Name, body.Students))));
        classes.MapPut("/{id}", (string id, ClassRequest body, Room room) =>
            Try(() => room.Classes.Save(id, body.Name, body.Students) is { } c ? Results.Ok(c) : Results.NotFound(Messages.NoSuchClass)));
        classes.MapDelete("/{id}", (string id, Room room) =>
            Try(() => room.Classes.Delete(id) ? Results.NoContent() : Results.NotFound(Messages.NoSuchClass)));
        // Punkty uczniów z lekcji od dnia from do dnia to (włącznie, RRRR-MM-DD); bez daty okres jest z tej strony otwarty.
        classes.MapGet("/{id}/points", (string id, DateOnly? from, DateOnly? to, Room room) =>
            from is { } first && first > to ? Results.BadRequest("Początek okresu jest późniejszy niż koniec.")
            : room.Classes.Get(id) is { } c ? Results.Ok(ClassPoints.For(room, c, from, to)) : Results.NotFound(Messages.NoSuchClass));
        return roomApi;
    }

    /// <summary>Poza pokojem (<c>/classes</c>).</summary>
    public static IEndpointRouteBuilder MapClassEndpoints(this IEndpointRouteBuilder secured)
    {
        var classes = secured.MapGroup("/classes");
        classes.MapGet("", (IClassDirectory directory) => Results.Ok(directory.AllClasses().GroupBy(c => (c.Room, c.RoomName))
            .Select(g => new RoomClassChoices(g.Key.Room, g.Key.RoomName,
                g.Select(c => new ClassChoice(c.Class.Id, c.Class.Name, c.Class.Students.Count)).ToList()))));

        classes.MapGet("/unassigned", (UnassignedClasses unassigned) => Results.Ok(unassigned.List()));
        classes.MapPost("/unassigned/{id}", (string id, AssignClassRequest body, UnassignedClasses unassigned) =>
            Try(() => unassigned.Assign(id, body.Room) switch
            {
                AssignResult.Ok => Results.NoContent(),
                AssignResult.NoSuchRoom => Results.NotFound("Nie ma takiego pokoju."),
                _ => Results.NotFound("Ta klasa ma już swój pokój."),
            }));
        return secured;
    }

    private static IResult Try(Func<IResult> action)
    {
        try { return action(); }
        catch (ArgumentException e) { return Results.BadRequest(e.Message); }
        catch (InvalidOperationException e) { return Results.Conflict(e.Message); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return Results.Json($"Nie udało się zapisać klas na serwerze – nic się nie zmieniło. ({e.Message})", statusCode: StatusCodes.Status500InternalServerError);
        }
    }
}

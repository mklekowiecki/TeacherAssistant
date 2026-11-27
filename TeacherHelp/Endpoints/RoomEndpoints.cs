using TeacherHelp.Session;

namespace TeacherHelp.Endpoints;

/// <summary>Pokoje lekcji: lista (też przez hub nauczyciela), dodanie, zmiana nazwy, usunięcie (tylko status w pokoje.json).</summary>
internal static class RoomEndpoints
{
    /// <summary>Mapuje <c>/rooms</c> i zwraca tę grupę – lekcje pokoi są w niej zagnieżdżone.</summary>
    public static RouteGroupBuilder MapRoomEndpoints(this IEndpointRouteBuilder secured)
    {
        var roomsApi = secured.MapGroup("/rooms");

        roomsApi.MapGet("", (RoomRegistry rooms) => Results.Ok(rooms.Summaries()));

        roomsApi.MapPost("", (RoomRequest req, RoomRegistry rooms) =>
        {
            try { return Results.Ok(rooms.Create(req.Name).Summary()); }
            catch (FormatException e) { return Results.BadRequest(e.Message); }
        });

        roomsApi.MapPut("/{code}", (string code, RoomRequest req, RoomRegistry rooms) =>
        {
            try { return rooms.Rename(code, req.Name) ? Results.NoContent() : Results.NotFound("Nie ma takiego pokoju."); }
            catch (FormatException e) { return Results.BadRequest(e.Message); }
        });

        roomsApi.MapDelete("/{code}", (string code, RoomRegistry rooms) => rooms.Delete(code) switch
        {
            RoomDeleteResult.Ok => Results.NoContent(),
            RoomDeleteResult.LessonActive => Results.Conflict("W tym pokoju trwa lekcja – najpierw ją zakończ."),
            _ => Results.NotFound("Nie ma takiego pokoju."),
        });

        return roomsApi;
    }
}

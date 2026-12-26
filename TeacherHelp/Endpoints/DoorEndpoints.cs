using TeacherHelp.Session;

namespace TeacherHelp.Endpoints;

public sealed record DoorPanelRequest(string? Name);
/// <summary>TakeOver: nauczyciel potwierdził przejęcie tabletu otwartego dla klasy z innego pokoju.</summary>
public sealed record DoorOpenRequest(string? ClassId, bool TakeOver = false);
public sealed record DoorMessageRequest(string? Text);

/// <summary>
/// „Zamek szyfrowy” – pilot nauczyciela (za hasłem). Panele przy drzwiach (nazwa, otwarcie wejścia dla klasy, zamknięcie, ręczna
/// poprawka obecności) są wspólne; zadania na tablet i historia obecności należą do pokoju.
/// </summary>
internal static class DoorEndpoints
{
    public static IEndpointRouteBuilder MapDoorEndpoints(this IEndpointRouteBuilder secured)
    {
        var door = secured.MapGroup("/door");

        var panels = door.MapGroup("/panels");
        panels.MapPut("/{id}", (string id, DoorPanelRequest body, DoorLockService doors) =>
        {
            try { return doors.RenamePanel(id, body.Name) ? Results.NoContent() : Results.NotFound(); }
            catch (ArgumentException e) { return Results.BadRequest(e.Message); }
        });
        // Komunikat na ekranie zamkniętego panelu, ustawiany w całości. JSON { text } – sam tekst (pusty kasuje komunikat);
        // formularz: title, text, keepImage=1 (zostaje dotychczasowy obrazek) i plik image. Formularz czytamy ręcznie
        // (bez bindowania IFormFile), żeby nie wymagać tokenów antiforgery.
        panels.MapPut("/{id}/message", async (string id, HttpRequest request, DoorLockService doors, CancellationToken ct) =>
        {
            try
            {
                if (!request.HasFormContentType)
                {
                    var body = await request.ReadFromJsonAsync<DoorMessageRequest>(ct);
                    return doors.SetMessage(id, body?.Text) ? Results.NoContent() : Results.NotFound();
                }
                var form = await request.ReadFormAsync(ct);
                DoorImageUpload? image = null;
                if (form.Files.GetFile("image") is { } file)
                {
                    if (file.Length > DoorLockService.MaxImageBytes)
                        return Results.BadRequest($"Obrazek jest za duży (limit {DoorLockService.MaxImageBytes / 1024 / 1024} MB).");
                    using var buffer = new MemoryStream();
                    await file.CopyToAsync(buffer, ct);
                    image = new DoorImageUpload(buffer.ToArray());
                }
                var ok = doors.SetMessage(id, form["title"], form["text"], image, form["keepImage"] == "1");
                return ok ? Results.NoContent() : Results.NotFound();
            }
            catch (ArgumentException e) { return Results.BadRequest(e.Message); }
        });
        panels.MapDelete("/{id}", (string id, DoorLockService doors) =>
            doors.DeletePanel(id) ? Results.NoContent() : Results.NotFound());
        // Pokój wynika z klasy. 409 – tablet jest zajęty przez inny pokój (panel pyta wtedy o przejęcie).
        panels.MapPost("/{id}/open", (string id, DoorOpenRequest body, DoorLockService doors) => doors.Open(id, body.ClassId ?? "", body.TakeOver) switch
        {
            DoorOpenStatus.Ok => Results.NoContent(),
            DoorOpenStatus.Busy => Results.Conflict("Ten tablet jest teraz otwarty dla klasy z innego pokoju."),
            _ => Results.NotFound("Nie ma już tego tabletu albo klasy."),
        });
        panels.MapPost("/{id}/close", (string id, DoorLockService doors) =>
            doors.Close(id) ? Results.NoContent() : Results.NotFound());
        panels.MapPost("/{id}/new-task", (string id, DoorLockService doors) =>
            doors.NewTask(id) ? Results.NoContent() : Results.NotFound());
        // Pominięcie kary za zbyt szybkie zgadywanie – panel od razu wraca do zadania, licznik od zera.
        panels.MapPost("/{id}/unlock", (string id, DoorLockService doors) =>
            doors.Unlock(id) ? Results.NoContent() : Results.NotFound());
        panels.MapPost("/{id}/present/{studentId}", (string id, string studentId, DoorLockService doors) =>
            doors.Mark(id, studentId) ? Results.NoContent() : Results.NotFound());
        panels.MapDelete("/{id}/present/{studentId}", (string id, string studentId, DoorLockService doors) =>
            doors.Unmark(id, studentId) ? Results.NoContent() : Results.NotFound());

        return secured;
    }

    /// <summary>W grupie pokoju (<c>/rooms/{room}/door</c>): zadania na tablet jego klas i historia obecności.</summary>
    public static IEndpointRouteBuilder MapRoomDoorEndpoints(this IEndpointRouteBuilder roomApi)
    {
        var door = roomApi.MapGroup("/door");

        door.MapPut("/classes/{id}/settings", (string id, DoorSettings body, Room room, DoorLockService doors) =>
        {
            try { return room.Classes.Get(id) is not null && doors.SetSettings(id, body) is { } s ? Results.Ok(s) : Results.NotFound("Nie ma już takiej klasy w tym pokoju."); }
            catch (ArgumentException e) { return Results.BadRequest(e.Message); }
        });

        // Historia: sesje (klasa + data + lekcja) z listą obecnych i nieobecnych, do uzupełnienia dziennika.
        var sessions = door.MapGroup("/sessions");
        sessions.MapGet("", (Room room, DoorLockService doors) => Results.Ok(doors.Sessions(room.Code)));
        // Sesja z innego pokoju jest tu nieznana.
        var session = sessions.MapGroup("/{id}").AddEndpointFilter(async (context, next) =>
        {
            var services = context.HttpContext.RequestServices;
            var values = context.HttpContext.Request.RouteValues;
            var room = services.GetRequiredService<RoomRegistry>().Get(values["room"] as string);
            return room is not null && services.GetRequiredService<DoorLockService>().RoomOfSession(values["id"] as string ?? "") == room.Code
                ? await next(context) : Results.NotFound("Nie ma takiej sesji w tym pokoju.");
        });
        session.MapGet("", (string id, DoorLockService doors) =>
            doors.Session(id) is { } s ? Results.Ok(s) : Results.NotFound());
        session.MapDelete("", (string id, DoorLockService doors) => doors.DeleteSession(id) switch
        {
            DoorSessionDelete.Ok => Results.NoContent(),
            DoorSessionDelete.Open => Results.BadRequest("Ta sesja trwa – najpierw zamknij wejście."),
            _ => Results.NotFound(),
        });
        session.MapPost("/present/{studentId}", (string id, string studentId, DoorLockService doors) =>
            doors.SetPresent(id, studentId, true) ? Results.NoContent() : Results.NotFound());
        session.MapDelete("/present/{studentId}", (string id, string studentId, DoorLockService doors) =>
            doors.SetPresent(id, studentId, false) ? Results.NoContent() : Results.NotFound());

        return roomApi;
    }

    /// <summary>
    /// Obrazek komunikatu dla tabletu przy drzwiach (bez logowania – nazwa jest losowa i ważna, dopóki wisi komunikat).
    /// Plik pod daną nazwą się nie zmienia, więc tablet może go trzymać w pamięci podręcznej.
    /// </summary>
    public static IEndpointRouteBuilder MapDoorPublicEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/door/images/{name}", (string name, HttpContext ctx, DoorLockService doors) =>
        {
            if (doors.Image(name) is not { } image) return Results.NotFound();
            ctx.Response.Headers.XContentTypeOptions = "nosniff";
            ctx.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
            return Results.File(image.Path, image.ContentType);
        });
        return app;
    }
}

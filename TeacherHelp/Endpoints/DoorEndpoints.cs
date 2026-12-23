using TeacherHelp.Session;

namespace TeacherHelp.Endpoints;

public sealed record DoorClassRequest(string? Name, List<string?>? Students, DoorSettings? Settings);
public sealed record DoorPanelRequest(string? Name);
public sealed record DoorOpenRequest(string? ClassId);
public sealed record DoorMessageRequest(string? Text);

/// <summary>
/// „Zamek szyfrowy” – pilot nauczyciela (za hasłem): klasy z listami uczniów i ustawieniami zadań,
/// panele przy drzwiach (nazwa, otwarcie wejścia dla klasy, zamknięcie) i ręczna poprawka obecności.
/// </summary>
internal static class DoorEndpoints
{
    public static IEndpointRouteBuilder MapDoorEndpoints(this IEndpointRouteBuilder secured)
    {
        var door = secured.MapGroup("/door");

        var classes = door.MapGroup("/classes");
        classes.MapGet("", (DoorLockService doors) => Results.Ok(doors.Classes()));
        classes.MapGet("/{id}", (string id, DoorLockService doors) =>
            doors.GetClass(id) is { } c ? Results.Ok(c) : Results.NotFound());
        classes.MapPost("", (DoorClassRequest body, DoorLockService doors) =>
            Save(() => doors.SaveClass(null, body.Name, body.Students, body.Settings)));
        classes.MapPut("/{id}", (string id, DoorClassRequest body, DoorLockService doors) =>
            Save(() => doors.SaveClass(id, body.Name, body.Students, body.Settings)));
        classes.MapDelete("/{id}", (string id, DoorLockService doors) =>
            doors.DeleteClass(id) ? Results.NoContent() : Results.NotFound());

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
        panels.MapPost("/{id}/open", (string id, DoorOpenRequest body, DoorLockService doors) =>
            body.ClassId is { } classId && doors.Open(id, classId) ? Results.NoContent() : Results.NotFound());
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

        // Historia: sesje (klasa + data + lekcja) z listą obecnych i nieobecnych, do uzupełnienia dziennika.
        var sessions = door.MapGroup("/sessions");
        sessions.MapGet("", (DoorLockService doors) => Results.Ok(doors.Sessions()));
        sessions.MapGet("/{id}", (string id, DoorLockService doors) =>
            doors.Session(id) is { } s ? Results.Ok(s) : Results.NotFound());
        sessions.MapDelete("/{id}", (string id, DoorLockService doors) => doors.DeleteSession(id) switch
        {
            DoorSessionDelete.Ok => Results.NoContent(),
            DoorSessionDelete.Open => Results.BadRequest("Ta sesja trwa – najpierw zamknij wejście."),
            _ => Results.NotFound(),
        });
        sessions.MapPost("/{id}/present/{studentId}", (string id, string studentId, DoorLockService doors) =>
            doors.SetPresent(id, studentId, true) ? Results.NoContent() : Results.NotFound());
        sessions.MapDelete("/{id}/present/{studentId}", (string id, string studentId, DoorLockService doors) =>
            doors.SetPresent(id, studentId, false) ? Results.NoContent() : Results.NotFound());

        return secured;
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

    private static IResult Save(Func<DoorClass?> save)
    {
        try { return save() is { } c ? Results.Ok(c) : Results.NotFound(); }
        catch (ArgumentException e) { return Results.BadRequest(e.Message); }
    }
}

using TeacherHelp.Session;

namespace TeacherHelp.Endpoints;

/// <summary>Strona ucznia z linku: klasa i uczniowie jako „Imię N.” – bez informacji, kto ma nagrody.</summary>
internal sealed record PublicAwardClass(string ClassName, IReadOnlyList<DoorPanelStudent> Students);

/// <summary>
/// Nagrody: katalog pokoju, przyznawanie uczniom klas pokoju i link dla uczniów. Działa także bez trwającej lekcji.
/// Po każdej zmianie nauczyciele w tym pokoju dostają przez hub sygnał "awards".
/// </summary>
internal static class AwardEndpoints
{
    private const string NoSuchStudent = "Nie ma już takiej nagrody albo ucznia na liście klasy.";
    private const string NoSuchClass = "Nie ma już takiej klasy w tym pokoju.";

    /// <summary>Dla nauczyciela, w grupie pokoju (<c>/rooms/{room}/awards</c>).</summary>
    public static IEndpointRouteBuilder MapAwardEndpoints(this IEndpointRouteBuilder roomApi)
    {
        var awards = roomApi.MapGroup("/awards");

        awards.MapGet("", (Room room) => Try(() => Results.Ok(room.Awards.Overview(room.Classes.All()))));

        // Katalog. Formularz: title, emoji albo plik image, keepImage=1 (zostaje dotychczasowy obrazek).
        // Czytamy go ręcznie (bez bindowania IFormFile), żeby nie wymagać tokenów antiforgery.
        awards.MapPost("/kinds", (HttpRequest request, Room room, CancellationToken ct) => SaveKind(null, request, room, ct));
        awards.MapPut("/kinds/{id}", (string id, HttpRequest request, Room room, CancellationToken ct) => SaveKind(id, request, room, ct));
        awards.MapDelete("/kinds/{id}", (string id, Room room) =>
            Try(() => room.Awards.RemoveKind(id) ? Results.NoContent() : Results.NotFound("Tej nagrody nie ma już w katalogu.")));

        // Przyznanie; temat zapisujemy, gdy w pokoju trwa lekcja tej klasy.
        awards.MapPost("/classes/{classId}/students/{studentId}", (string classId, string studentId, AwardGiveRequest body, Room room) =>
            Try(() => room.Classes.Get(classId) is { } cls && room.Awards.Give(body.KindId, cls, studentId, body.Note, room.Session.TopicFor(classId))
                ? Results.NoContent() : Results.NotFound(NoSuchStudent)));
        awards.MapDelete("/given/{id}", (string id, Room room) =>
            Try(() => room.Awards.TakeBack(id) ? Results.NoContent() : Results.NotFound("Tej odznaki już nie ma.")));

        // Odznaki ucznia, którego nie ma na żadnej liście: przeniesienie na innego albo trwałe usunięcie.
        awards.MapPost("/orphans/{studentId}/move", (string studentId, AwardMoveRequest body, Room room) => Try(() =>
            IsListed(studentId, room) ? Results.Conflict("Ten uczeń jest na liście klasy – jego nagrody zostają przy nim.")
            : room.Classes.Get(body.ClassId ?? "") is { } cls && room.Awards.Move(studentId, cls, body.StudentId ?? "")
                ? Results.NoContent() : Results.NotFound("Nie ma już tych odznak albo ucznia, na którego chcesz je przenieść.")));
        awards.MapDelete("/orphans/{studentId}", (string studentId, Room room) => Try(() =>
            IsListed(studentId, room) ? Results.Conflict("Ten uczeń jest na liście klasy – cofnij jego odznaki pojedynczo.")
            : room.Awards.RemoveStudent(studentId) ? Results.NoContent() : Results.NotFound("Tych odznak już nie ma.")));

        // Link dla uczniów: pierwszy albo nowy (stary przestaje działać).
        awards.MapPost("/classes/{classId}/link", (string classId, Room room) =>
            Try(() => room.Classes.Get(classId) is null ? Results.NotFound(NoSuchClass) : Results.Ok(new { key = room.Awards.NewLink(classId) })));

        return roomApi;
    }

    /// <summary>
    /// Dla uczniów, bez logowania: klucz z linku otwiera listę jednej klasy. Obrazek nagrody ma losową nazwę, a pod daną nazwą
    /// nigdy się nie zmienia, więc przeglądarka może go trzymać w pamięci podręcznej.
    /// </summary>
    public static IEndpointRouteBuilder MapAwardPublicEndpoints(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/awards");

        api.MapGet("/images/{name}", (string name, HttpContext ctx, RoomRegistry rooms) =>
        {
            if (rooms.All().Select(r => r.Awards.Image(name)).FirstOrDefault(i => i is not null) is not { } image) return Results.NotFound();
            ctx.Response.Headers.XContentTypeOptions = "nosniff";
            ctx.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
            return Results.File(image.Path, image.ContentType);
        });

        api.MapGet("/{key}", (string key, RoomRegistry rooms) =>
        {
            if (Open(key, rooms) is not { } link) return Results.NotFound();
            var labels = StudentNames.Labels(link.Class.Students);
            return Results.Ok(new PublicAwardClass(link.Class.Name, link.Class.Students.Select(s => new DoorPanelStudent(s.Id, labels[s.Id]))
                .OrderBy(s => s.Label, StringComparer.Create(new("pl-PL"), ignoreCase: true)).ToList()));
        });

        api.MapGet("/{key}/students/{id}", (string key, string id, RoomRegistry rooms) =>
            Open(key, rooms) is { } link && link.Class.Students.Any(s => s.Id == id) && link.Awards.For(id) is { } awards
                ? Results.Ok(awards) : Results.NotFound());

        return app;
    }

    private static (ClassAwards Awards, SchoolClass Class)? Open(string key, RoomRegistry rooms)
    {
        foreach (var room in rooms.All())
            if (room.Awards.ClassOfLink(key) is { } classId)
                return room.Classes.Get(classId) is { } cls ? (room.Awards, cls) : null;
        return null;
    }

    private static bool IsListed(string studentId, Room room) => room.Classes.All().Any(c => c.Students.Any(s => s.Id == studentId));

    private static async Task<IResult> SaveKind(string? id, HttpRequest request, Room room, CancellationToken ct)
    {
        if (!request.HasFormContentType) return Results.BadRequest("Oczekiwano formularza.");
        var form = await request.ReadFormAsync(ct);
        byte[]? image = null;
        if (form.Files.GetFile("image") is { } file)
        {
            if (file.Length > ClassAwards.MaxImageBytes)
                return Results.BadRequest($"Obrazek jest za duży (limit {ClassAwards.MaxImageBytes / 1024 / 1024} MB).");
            using var buffer = new MemoryStream();
            await file.CopyToAsync(buffer, ct);
            image = buffer.ToArray();
        }
        return Try(() => room.Awards.SaveKind(id, form["title"], form["emoji"], image, form["keepImage"] == "1") is { } kind
            ? Results.Ok(kind) : Results.NotFound("Tej nagrody nie ma już w katalogu."));
    }

    private static IResult Try(Func<IResult> action)
    {
        try { return action(); }
        catch (ArgumentException e) { return Results.BadRequest(e.Message); }
        catch (InvalidOperationException e) { return Results.Conflict(e.Message); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return Results.Json($"Nie udało się zapisać nagród na serwerze – nic się nie zmieniło. ({e.Message})", statusCode: StatusCodes.Status500InternalServerError);
        }
    }
}

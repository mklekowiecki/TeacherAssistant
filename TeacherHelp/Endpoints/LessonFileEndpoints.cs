using TeacherHelp.Session;
using static TeacherHelp.Endpoints.EndpointHelpers;
using static TeacherHelp.Endpoints.Messages;
using static TeacherHelp.Endpoints.UploadLimits;

namespace TeacherHelp.Endpoints;

/// <summary>
/// Pliki i obrazki lekcji pod adresami bez pokoju (<c>/api/files</c>, <c>/api/images</c>, <c>/api/result-images</c>)
/// oraz wysyłanie obrazków z odpowiedzi uczniów. Dostęp: nauczyciel albo token ucznia.
/// </summary>
internal static class LessonFileEndpoints
{
    public static IEndpointRouteBuilder MapLessonFileEndpoints(this IEndpointRouteBuilder app)
    {
        // Pliki i obrazki lekcji mają losowe Id, więc adresy są bez pokoju (zostają ważne w treści zadań z zapisów) –
        // serwer szuka Id we wszystkich pokojach. Token ucznia działa tylko w jego pokoju, więc uczeń nie pobierze
        // pliku z cudzej lekcji.

        // Pobieranie plików: dostępne, dopóki trwa sesja. Zawsze jako załącznik (nie otwieramy HTML w przeglądarce).
        // Uczeń podaje swój token – dostaje tylko pliki swojej grupy (link przesłany koledze z innej grupy nie zadziała).
        // Nauczyciel (zalogowany) pobiera każdy plik.
        app.MapGet("/api/files/{id}", (string id, string? token, HttpContext ctx, RoomRegistry rooms) =>
        {
            var teacher = ctx.User.Identity?.IsAuthenticated == true;
            foreach (var room in rooms.All())
            {
                var file = teacher ? room.Session.GetFile(id) : room.Session.GetFileForStudent(id, token);
                if (file is not null)
                    return room.Files.OpenRead(file.Id) is { } stream ? Results.File(stream, "application/octet-stream", file.Name) : Results.NotFound();
            }
            return Results.NotFound();
        });

        // Obrazki z treści zadań: dla każdego, kto zna adres (Id jest losowe), dopóki trwa lekcja.
        // Typ z listy obrazków rastrowych i nosniff – przeglądarka nie potraktuje pliku jako HTML-a ani skryptu.
        app.MapGet("/api/images/{id}", (string id, HttpContext ctx, RoomRegistry rooms) =>
        {
            foreach (var room in rooms.All())
                if (room.Session.GetImageType(id) is { } type) return ImageFile(ctx, room, id, type);
            return Results.NotFound();
        });

        // Obrazek do odpowiedzi ucznia (zrzut ekranu wklejony Ctrl+V albo plik). Treść żądania = sam obrazek, uczeń podaje token
        // (z niego wiadomo, w którym pokoju jest uczeń).
        app.MapPost("/api/student/result-images", async (string? token, HttpRequest request, RoomRegistry rooms, CancellationToken ct) =>
        {
            var type = MediaType(request);
            if (!SessionService.ImageTypes.Contains(type)) return Results.BadRequest(UnsupportedImage);
            if (request.ContentLength > MaxResultImageBytes) return Results.BadRequest("Obrazek jest za duży (limit 5 MB).");
            if (rooms.All().FirstOrDefault(r => r.Session.CanAddResultImage(token)) is not { } room)
                return Results.Conflict("Nie można teraz dodać obrazka (brak lekcji albo za dużo obrazków).");
            var id = Guid.NewGuid().ToString("N");
            await using (var body = await ReadBodyAsync(request, MaxResultImageBytes, ct))
            {
                if (body is null) return Results.BadRequest("Obrazek jest za duży (limit 5 MB).");
                await room.Files.SaveAsync(id, body, ct);
            }
            if (!room.Session.AddResultImage(token, id, type))
            {
                room.Files.Delete(id);
                return Results.Conflict("Nie można teraz dodać obrazka (brak lekcji albo za dużo obrazków).");
            }
            return Results.Ok(new { id });
        });

        // Obrazki z odpowiedzi: tylko dla nauczyciela i ucznia, który je wysłał.
        app.MapGet("/api/result-images/{id}", (string id, string? token, HttpContext ctx, RoomRegistry rooms) =>
        {
            var teacher = ctx.User.Identity?.IsAuthenticated == true;
            foreach (var room in rooms.All())
                if (room.Session.GetResultImageType(id, token, teacher) is { } type) return ImageFile(ctx, room, id, type);
            return Results.NotFound();
        });

        return app;
    }
}

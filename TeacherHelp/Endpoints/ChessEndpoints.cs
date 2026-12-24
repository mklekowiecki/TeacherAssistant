using TeacherHelp.Session;
using static TeacherHelp.Endpoints.EndpointHelpers;

namespace TeacherHelp.Endpoints;

/// <summary>
/// Gra „Szachy 3D”: zestawy figur z modeli STL uczniów. Konfigurator (wgrywanie, autorzy, korekta skali, usuwanie)
/// jest za hasłem nauczyciela; lista kompletnych zestawów i modele są publiczne – gra na tablicy działa bez logowania.
/// </summary>
internal static class ChessEndpoints
{
    public static IEndpointRouteBuilder MapChessTeacherEndpoints(this IEndpointRouteBuilder secured)
    {
        var sets = secured.MapGroup("/chess/sets");

        // Konfigurator widzi też niekompletne zestawy.
        sets.MapGet("", (ChessSetStore store) => Results.Ok(store.List()));

        sets.MapPost("", (ChessSetRequest body, ChessSetStore store) =>
            store.Create(body.Name) is { } set
                ? Results.Ok(set)
                : Results.BadRequest($"Nazwa zestawu: od 1 do {ChessSetStore.MaxNameLength} znaków."));

        sets.MapPut("/{id}", (string id, ChessSetRequest body, ChessSetStore store) =>
        {
            try
            {
                static Dictionary<string, ChessPieceUpdate>? Updates(Dictionary<string, ChessPieceRequest>? pieces) =>
                    pieces?.ToDictionary(p => p.Key, p => new ChessPieceUpdate(p.Value.Authors, p.Value.Scale));
                var look = body.Look is { } l ? new ChessLook(l.Board ?? "", l.Pieces ?? "") : null;
                return store.Update(id, body.Name, Updates(body.Pieces), look, body.ClearLook,
                    body.SeparateBlack, Updates(body.BlackPieces)) is { } set ? Results.Ok(set) : Results.NotFound();
            }
            catch (ArgumentException e)
            {
                return Results.BadRequest(e.Message);
            }
        });

        // Model figury jako surowa treść żądania (jak obrazki z odpowiedzi uczniów), oryginalna nazwa w ?name=;
        // ?black=true – osobna figura czarnych.
        sets.MapPut("/{id}/pieces/{type}", async (string id, string type, string? name, bool? black, HttpRequest request,
            ChessSetStore store, CancellationToken ct) =>
        {
            if (!ChessSetStore.IsPieceType(type)) return Results.NotFound();
            if (store.Get(id) is null) return Results.NotFound();
            if (request.ContentLength > ChessSetStore.MaxStlBytes) return Results.BadRequest(TooLarge);
            await using var body = await ReadBodyAsync(request, ChessSetStore.MaxStlBytes, ct);
            if (body is null) return Results.BadRequest(TooLarge);
            var data = body.ToArray();
            if (StlInfo.Inspect(data) is not { } info)
                return Results.BadRequest("To nie jest poprawny plik STL (ani binarny, ani tekstowy).");
            if (info.Triangles > ChessSetStore.MaxTriangles)
                return Results.BadRequest($"Model ma {info.Triangles:N0} trójkątów – limit to {ChessSetStore.MaxTriangles:N0}. " +
                    "Uprość siatkę w programie do modelowania (np. Decimate w Blenderze) i wgraj ponownie.");
            return store.SavePiece(id, type, data, info, name, black ?? false) is { } set ? Results.Ok(set) : Results.NotFound();
        });

        sets.MapDelete("/{id}", (string id, ChessSetStore store) =>
            store.Delete(id) ? Results.NoContent() : Results.NotFound());

        // Partie przez sieć: lista (też na żywo przez /hubs/chess-teacher), odłączenie gracza, usunięcie partii.
        var games = secured.MapGroup("/chess/games");
        games.MapGet("", (ChessGameService service) => Results.Ok(service.List()));
        games.MapPost("/{code}/kick/{color}", (string code, string color, ChessGameService service) =>
            service.Kick(code, color) ? Results.NoContent() : Results.NotFound());
        games.MapDelete("/{code}", (string code, ChessGameService service) =>
            service.Delete(code) ? Results.NoContent() : Results.NotFound());
        // Zegary: zatrzymanie i wznowienie jednej partii albo wszystkich naraz (dzwonek, awaria sieci).
        games.MapPost("/{code}/pause", (string code, ChessGameService service) => Pause(service.SetTeacherPause(code, true)));
        games.MapPost("/{code}/resume", (string code, ChessGameService service) => Pause(service.SetTeacherPause(code, false)));
        games.MapPost("/pause", (ChessGameService service) => Results.Ok(new { changed = service.SetTeacherPauseAll(true) }));
        games.MapPost("/resume", (ChessGameService service) => Results.Ok(new { changed = service.SetTeacherPauseAll(false) }));

        static IResult Pause(bool found) => found ? Results.NoContent() : Results.NotFound();

        // Domyślne tempo nowych partii i blokada wyboru.
        secured.MapPut("/chess/clock", (ChessClockSettings body, ChessClockStore store) =>
        {
            try { return Results.Ok(store.Save(body)); }
            catch (ArgumentException e) { return Results.BadRequest(e.Message); }
        });

        return secured;
    }

    public static IEndpointRouteBuilder MapChessPublicEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/chess/clock", (ChessClockStore store) => Results.Ok(store.Get()));

        // Zanim uczeń dołączy z kodem, widzi zestaw i tempo (bez imion – te dostaje dopiero przy partii).
        app.MapGet("/api/chess/games/{code}", (string code, ChessGameService service) =>
            service.Get(code) is { } game
                ? Results.Ok(new { game.Code, game.SetName, game.Status,
                    Tempo = game.Clock is { } c ? new ChessTempo(c.Minutes, c.Increment) : null })
                : Results.NotFound());

        var sets = app.MapGroup("/api/chess/sets");

        // Gra pokazuje tylko zestawy, którymi da się zagrać.
        sets.MapGet("", (ChessSetStore store) => Results.Ok(store.List().Where(s => s.Complete)));

        sets.MapGet("/{id}", (string id, ChessSetStore store) =>
            store.Get(id) is { } set ? Results.Ok(set) : Results.NotFound());

        // Podmieniony model ma ten sam adres – no-cache + Last-Modified: przeglądarka pyta, czy plik się zmienił.
        sets.MapGet("/{id}/{type}.stl", (string id, string type, HttpContext ctx, ChessSetStore store) =>
            Model(id, type, false, ctx, store));
        sets.MapGet("/{id}/black/{type}.stl", (string id, string type, HttpContext ctx, ChessSetStore store) =>
            Model(id, type, true, ctx, store));

        static IResult Model(string id, string type, bool black, HttpContext ctx, ChessSetStore store)
        {
            if (store.PiecePath(id, type, black) is not { } path) return Results.NotFound();
            ctx.Response.Headers.XContentTypeOptions = "nosniff";
            ctx.Response.Headers.CacheControl = "no-cache";
            return Results.File(path, "model/stl", lastModified: File.GetLastWriteTimeUtc(path));
        }

        return app;
    }

    private static readonly string TooLarge = $"Plik jest za duży (limit {ChessSetStore.MaxStlBytes / 1024 / 1024} MB).";
}

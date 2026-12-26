using System.Text;

namespace TeacherHelp.Endpoints;

/// <summary>Limity rozmiaru żądań. Limit ZIP-a mają też web.config i konfiguracja nginx z deploy/.</summary>
internal static class UploadLimits
{
    /// <summary>Pliki dla uczniów (formularz).</summary>
    public const long MaxUploadBytes = 200L * 1024 * 1024;
    /// <summary>Pliki CSV: wyniki lekcji, lista klasy, zapis gry.</summary>
    public const long MaxImportBytes = 5L * 1024 * 1024;
    /// <summary>Obrazek w treści zadania.</summary>
    public const long MaxImageBytes = 20L * 1024 * 1024;
    /// <summary>Obrazek z odpowiedzi ucznia (przeglądarka zmniejsza go do 1600 px).</summary>
    public const long MaxResultImageBytes = 5L * 1024 * 1024;
    /// <summary>Eksport lekcji z materiałami.</summary>
    public const long MaxZipBytes = 1024L * 1024 * 1024;
}

/// <summary>Komunikaty powtarzane w wielu endpointach.</summary>
internal static class Messages
{
    public const string SessionRunning = "Sesja już trwa – najpierw ją zakończ.";
    public const string NoSession = "Brak aktywnej sesji.";
    public const string BadScoring = "Punkty za zadanie i za pomoc muszą być od 0 do 10.";
    public const string UnsupportedImage = "Obsługiwane obrazki: PNG, JPEG, GIF, WebP.";
    public const string NoSuchSave = "Nie ma takiego zapisu.";
    public const string NoSuchClass = "Nie ma już takiej klasy w Zamku szyfrowym – wybierz inną.";
}

/// <summary>Jeden plik CSV z formularza: cały formularz (inne pola) i odczytana treść.</summary>
internal sealed record CsvUpload(IFormCollection Form, string Csv);

/// <summary>Wspólny kod endpointów: odczyt treści żądań, pliki CSV i obrazki w odpowiedziach.</summary>
internal static class EndpointHelpers
{
    /// <summary>Typ treści bez parametrów („image/png; charset=…” → „image/png”).</summary>
    public static string MediaType(HttpRequest request) => request.ContentType?.Split(';')[0].Trim().ToLowerInvariant() ?? "";

    /// <summary>
    /// Treść żądania w pamięci, czytana najwyżej do limitu + 1 bajt – żądanie bez Content-Length (chunked) nie zapełni pamięci.
    /// Null = treść przekracza limit.
    /// </summary>
    public static async Task<MemoryStream?> ReadBodyAsync(HttpRequest request, long maxBytes, CancellationToken ct)
    {
        var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await request.Body.ReadAsync(chunk, ct)) > 0)
        {
            buffer.Write(chunk, 0, read);
            if (buffer.Length > maxBytes)
            {
                await buffer.DisposeAsync();
                return null;
            }
        }
        buffer.Position = 0;
        return buffer;
    }

    /// <summary>
    /// Jeden plik CSV z formularza (czytany ręcznie, bez bindowania IFormFile – nie wymaga tokenów antiforgery).
    /// Przy błędzie Upload == null, a Error to gotowa odpowiedź 400.
    /// </summary>
    public static async Task<(CsvUpload? Upload, IResult? Error)> ReadCsvUploadAsync(HttpRequest request, string tooLarge, CancellationToken ct)
    {
        if (!request.HasFormContentType) return (null, Results.BadRequest("Oczekiwano formularza z plikiem."));
        var form = await request.ReadFormAsync(ct);
        if (form.Files.Count != 1) return (null, Results.BadRequest("Wybierz jeden plik CSV."));
        if (form.Files[0].Length > UploadLimits.MaxImportBytes) return (null, Results.BadRequest(tooLarge));
        using var buffer = new MemoryStream();
        await form.Files[0].CopyToAsync(buffer, ct);
        return (new CsvUpload(form, DecodeCsv(buffer.ToArray())), null);
    }

    /// <summary>Nasz eksport to UTF-8, ale plik zapisany ponownie w polskim Excelu bywa w Windows-1250.</summary>
    public static string DecodeCsv(byte[] bytes)
    {
        try
        {
            return new UTF8Encoding(false, throwOnInvalidBytes: true).GetString(bytes);
        }
        catch (DecoderFallbackException)
        {
            return CodePagesEncodingProvider.Instance.GetEncoding(1250)!.GetString(bytes);
        }
    }

    /// <summary>CSV dla polskiego Excela: UTF-8 z BOM, inaczej Excel pokaże krzaki zamiast polskich liter.</summary>
    public static IResult CsvFile(string csv, string fileName) =>
        Results.File(Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(csv)).ToArray(), "text/csv; charset=utf-8", fileName);

    /// <summary>Nazwa pliku eksportu z datą i godziną, np. <c>co-kumam-2026-11-27-0930.csv</c>.</summary>
    public static string ExportName(string prefix, TimeProvider clock) => $"{prefix}-{clock.GetLocalNow():yyyy-MM-dd-HHmm}.csv";

    /// <summary>
    /// Obrazek lekcji z dysku pokoju. Typ z listy obrazków rastrowych i nosniff – przeglądarka nie potraktuje pliku
    /// jako HTML-a ani skryptu.
    /// </summary>
    public static IResult ImageFile(HttpContext ctx, Session.Room room, string id, string type)
    {
        if (room.Files.OpenRead(id) is not { } stream) return Results.NotFound();
        ctx.Response.Headers.XContentTypeOptions = "nosniff";
        ctx.Response.Headers.CacheControl = "private, max-age=86400";
        return Results.File(stream, type);
    }
}

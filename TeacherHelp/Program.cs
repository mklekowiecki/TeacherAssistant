using System.IO.Compression;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.HttpOverrides;
using TeacherHelp.Hubs;
using TeacherHelp.Session;

// Content root = katalog exe: wwwroot i appsettings.json są znajdowane niezależnie od katalogu,
// z którego uruchomiono program (dwuklik, skrót, Harmonogram zadań).
var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    ContentRootPath = AppContext.BaseDirectory,
});

// Wszystkie aplikacje na jednym porcie, domyślnie 80 na wszystkich interfejsach – strona główna to panel
// nauczyciela, uczniowie wpisują adres komputera z podstroną (/lekcja, /ankieta, /obwod, /budzet, /wyscig, /statki). Inny port: "Urls" w appsettings.json albo --urls; pod IIS – powiązanie witryny.
if (string.IsNullOrWhiteSpace(builder.Configuration[WebHostDefaults.ServerUrlsKey]))
    builder.WebHost.UseUrls("http://0.0.0.0:80");

const long maxUploadBytes = 200L * 1024 * 1024;
const long maxImportBytes = 5L * 1024 * 1024;
const long maxImageBytes = 20L * 1024 * 1024;
const long maxZipBytes = 1024L * 1024 * 1024; // eksport lekcji z materiałami (web.config i nginx mają ten sam limit)

builder.Services.AddSingleton<SessionService>();
// Zapisy lekcji: domyślnie w danych aplikacji użytkownika, na którym działa serwer (katalog programu bywa tylko do odczytu – IIS, /opt).
var savesPath = builder.Configuration["TeacherHelp:SavesPath"] is { Length: > 0 } configured
    ? configured
    : Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) is { Length: > 0 } appData
        ? Path.Combine(appData, "TeacherHelp", "zapisy")
        : Path.Combine(AppContext.BaseDirectory, "zapisy");
builder.Services.AddSingleton(new LessonStore(savesPath));
builder.Services.AddSingleton<LessonAutoSaver>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<LessonAutoSaver>());
builder.Services.AddSingleton(new FileStorage(Path.Combine(Path.GetTempPath(), "TeacherHelp", "files")));
builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = maxUploadBytes);
builder.Services.AddHostedService<SessionNotifier>();
builder.Services.AddSingleton<SurveyService>();
builder.Services.AddHostedService<SurveyNotifier>();
builder.Services.AddSingleton(new BudgetService());
builder.Services.AddHostedService<BudgetNotifier>();
builder.Services.AddSignalR()
    .AddJsonProtocol(o => o.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter()));
builder.Services
    .AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(options =>
    {
        options.Cookie.Name = "TeacherHelp.Teacher";
        options.Cookie.SameSite = SameSiteMode.Strict;
        options.ExpireTimeSpan = TimeSpan.FromHours(12);
        // API zwraca 401/403 zamiast przekierowania na stronę logowania.
        options.Events.OnRedirectToLogin = ctx => { ctx.Response.StatusCode = 401; return Task.CompletedTask; };
        options.Events.OnRedirectToAccessDenied = ctx => { ctx.Response.StatusCode = 403; return Task.CompletedTask; };
    });
builder.Services.AddAuthorization();

// Za reverse proxy (nginx na Linuksie): adres ucznia i https bierzemy z nagłówków X-Forwarded-*.
// Domyślnie ufamy tylko proxy na tym samym komputerze (127.0.0.1/::1), więc bez proxy nic się nie zmienia.
builder.Services.Configure<ForwardedHeadersOptions>(o =>
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto);

// Hasło nauczyciela jest jedno – ograniczamy liczbę prób logowania z jednego adresu (ważne, gdy serwer jest w internecie).
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("login", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
});

var app = builder.Build();
app.Logger.LogInformation("Zapisy lekcji: {Path}", app.Services.GetRequiredService<LessonStore>().Root);

// Publiczny adres (np. https://lekcja.szkola.pl), gdy serwer stoi w internecie – panel pokazuje go uczniom
// zamiast adresów kart sieciowych serwera.
var publicUrl = app.Configuration["TeacherHelp:PublicUrl"]?.Trim().TrimEnd('/') ?? "";

var teacherPassword = app.Configuration["TeacherHelp:TeacherPassword"] ?? "";
if (teacherPassword.Length == 0)
    app.Logger.LogWarning("Brak hasła nauczyciela (TeacherHelp:TeacherPassword) - logowanie do panelu będzie niemożliwe.");

// Wszystko na jednym porcie; krótkie adresy do przepisania z tablicy prowadzą do stron w wwwroot.
// Strona główna „/” to panel nauczyciela („/nauczyciel” zostaje dla starych zakładek).
// „/ankieta/” przekierowujemy na „/ankieta” – strony używają ścieżek względnych (style.css, hubs/...).
var pages = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
{
    ["/"] = "/teacher.html",
    ["/lekcja"] = "/lekcja.html",
    ["/ankieta"] = "/survey.html",
    ["/obwod"] = "/obwod.html",
    ["/budzet"] = "/budzet.html",
    ["/wyscig"] = "/wyscig.html",
    ["/statki"] = "/statki.html",
    ["/dzwonek"] = "/dzwonek.html",
    ["/nauczyciel"] = "/teacher.html",
};
app.UseForwardedHeaders();
app.Use((ctx, next) =>
{
    var path = ctx.Request.Path.Value ?? "";
    if (path.Length > 1 && path.EndsWith('/') && pages.ContainsKey(path.TrimEnd('/')))
    {
        ctx.Response.Redirect(path.TrimEnd('/') + ctx.Request.QueryString);
        return Task.CompletedTask;
    }
    if (pages.TryGetValue(path, out var page)) ctx.Request.Path = page;
    return next();
});
// no-cache: przeglądarka zawsze pyta, czy plik się zmienił (zwykle 304) – po aktualizacji serwera
// uczniowie i nauczyciel od razu dostają nowe strony i skrypty, a nie stare z pamięci podręcznej.
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = ctx => ctx.Context.Response.Headers.CacheControl = "no-cache",
});
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

app.MapHub<StudentHub>("/hubs/student");
app.MapHub<TeacherHub>("/hubs/teacher");
app.MapHub<SurveyStudentHub>("/hubs/survey");
app.MapHub<SurveyTeacherHub>("/hubs/survey-teacher");
app.MapHub<BudgetStudentHub>("/hubs/budget");
app.MapHub<BudgetTeacherHub>("/hubs/budget-teacher");

var teacher = app.MapGroup("/api/teacher");

teacher.MapPost("/login", async (LoginRequest req, HttpContext ctx) =>
{
    if (teacherPassword.Length == 0 || !PasswordMatches(req.Password ?? "", teacherPassword))
        return Results.Unauthorized();
    var identity = new ClaimsIdentity([new Claim(ClaimTypes.Role, "Teacher")], CookieAuthenticationDefaults.AuthenticationScheme);
    await ctx.SignInAsync(new ClaimsPrincipal(identity));
    return Results.NoContent();
}).RequireRateLimiting("login");

teacher.MapPost("/logout", async (HttpContext ctx) =>
{
    await ctx.SignOutAsync();
    return Results.NoContent();
});

var secured = teacher.MapGroup("").RequireAuthorization();

secured.MapGet("/me", () => Results.NoContent());

// Adresy, pod którymi uczniowie widzą ten komputer – panel pokazuje je przy każdej aplikacji
// (nauczyciel zwykle wchodzi przez localhost, więc sam adres z paska przeglądarki nic nie mówi).
secured.MapGet("/addresses", (HttpRequest request) =>
{
    if (publicUrl.Length > 0) return Results.Ok(new[] { publicUrl });
    var port = request.Host.Port is { } p && p != 80 ? $":{p}" : "";
    return Results.Ok(LanAddresses().Select(ip => $"http://{ip}{port}"));
});

// Nowa lekcja. Gdy zapis o tej nazwie (klasa_data_temat) już jest, a nauczyciel nie zgodził się nadpisać,
// odpowiadamy 409 z { exists: nazwa } – panel pyta wtedy „Nadpisać czy wczytać istniejący?”.
secured.MapPost("/session/start", async (StartRequest req, SessionService session, LessonStore store) =>
{
    if (req.TaskCount < 1 || req.TaskCount > SessionService.MaxTasks)
        return Results.BadRequest($"Liczba zadań musi być od 1 do {SessionService.MaxTasks}.");
    return await WithNewLesson(req.ClassName, req.Topic, req.Overwrite, session, store,
        lesson => Task.FromResult(session.Start(req.TaskCount, lesson)));
});

// Wznowienie sesji ze starego pliku z „Eksport CSV” (teraz też z klasą i tematem – od nich zależy autozapis).
// Formularz czytamy ręcznie, jak przy plikach (bez antiforgery).
secured.MapPost("/session/import", async (HttpRequest request, SessionService session, LessonStore store, CancellationToken ct) =>
{
    if (!request.HasFormContentType) return Results.BadRequest("Oczekiwano formularza z plikiem.");
    var form = await request.ReadFormAsync(ct);
    if (form.Files.Count != 1) return Results.BadRequest("Wybierz jeden plik CSV.");
    if (form.Files[0].Length > maxImportBytes) return Results.BadRequest("Plik jest za duży jak na wyniki lekcji.");
    using var buffer = new MemoryStream();
    await form.Files[0].CopyToAsync(buffer, ct);
    var csv = DecodeCsv(buffer.ToArray());
    return await WithNewLesson(form["className"], form["topic"], form["overwrite"] == "true", session, store,
        lesson => Task.FromResult(session.Import(csv, lesson)));
});

secured.MapPost("/session/end", (LessonAutoSaver saver, FileStorage storage) =>
{
    if (!saver.EndSession()) return Results.Conflict("Brak aktywnej sesji.");
    storage.Clear();
    return Results.NoContent();
});

// Zapisane lekcje (okno startowe): lista, wczytanie, wczytanie jako szablon dla innej klasy, usunięcie.
secured.MapGet("/saves", (LessonStore store) => Results.Ok(new { path = store.Root, saves = store.List() }));

secured.MapPost("/saves/{name}/load", async (string name, SessionService session, LessonStore store, FileStorage storage, CancellationToken ct) =>
{
    try
    {
        if (session.IsActive) return Results.Conflict("Sesja już trwa – najpierw ją zakończ.");
        return await RestoreWithFiles(name, store.Load(name), session, store, storage, ct)
            ? Results.NoContent() : Results.Conflict("Sesja już trwa – najpierw ją zakończ.");
    }
    catch (FileNotFoundException) { return Results.NotFound("Nie ma takiego zapisu."); }
    catch (FormatException e) { return Results.BadRequest(e.Message); }
});

// Szablon: zadania i pliki z zapisu, bez uczniów – dla innej klasy, z dzisiejszą datą.
secured.MapPost("/saves/{name}/template", async (string name, TemplateRequest req, SessionService session, LessonStore store, FileStorage storage, CancellationToken ct) =>
{
    LessonState source;
    try { source = store.Load(name); }
    catch (FileNotFoundException) { return Results.NotFound("Nie ma takiego zapisu."); }
    catch (FormatException e) { return Results.BadRequest(e.Message); }
    return await WithNewLesson(req.ClassName, req.Topic, req.Overwrite, session, store,
        lesson => RestoreWithFiles(name, source.AsTemplate(lesson), session, store, storage, ct));
});

// Eksport zapisu do ZIP-a (lekcja.json, wyniki.csv, pliki/). Trwającą lekcję najpierw zapisujemy.
// Pakujemy do pliku tymczasowego – ZipArchive pisze synchronicznie, a Kestrel nie pozwala na to w odpowiedzi.
secured.MapGet("/saves/{name}/zip", (string name, LessonStore store, LessonAutoSaver saver) =>
{
    var temp = new FileStream(Path.Combine(Path.GetTempPath(), $"TeacherHelp-{Guid.NewGuid():N}.zip"), FileMode.CreateNew,
        FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.DeleteOnClose);
    try
    {
        saver.WhileSaved(() => { store.WriteZip(name, temp); return true; });
        temp.Position = 0;
        return Results.File(temp, "application/zip", $"{name}.zip");
    }
    catch (FileNotFoundException)
    {
        temp.Dispose();
        return Results.NotFound("Nie ma takiego zapisu.");
    }
});

// Wczytanie lekcji z ZIP-a: rozpakowanie jako zapis na serwerze i od razu wznowienie lekcji.
// Plik idzie w treści żądania (bez formularza – limit formularzy to 200 MB, a ZIP z materiałami bywa większy).
secured.MapPost("/saves/import", async (HttpRequest request, bool? overwrite, SessionService session, LessonStore store, FileStorage storage, CancellationToken ct) =>
{
    if (request.HttpContext.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
        limit.MaxRequestBodySize = maxZipBytes;
    var path = Path.Combine(Path.GetTempPath(), $"TeacherHelp-{Guid.NewGuid():N}.zip");
    try
    {
        await using (var file = File.Create(path)) await request.Body.CopyToAsync(file, ct);
        using var zip = ZipFile.OpenRead(path);
        var (state, prefix) = LessonStore.ReadZip(zip);
        var name = state.Info.SaveName;
        if (session.IsActive) return Results.Conflict("Sesja już trwa – najpierw ją zakończ.");
        if (overwrite != true && store.Exists(name)) return Results.Conflict(new { exists = name });
        store.InstallZip(zip, state, prefix);
        return await RestoreWithFiles(name, store.Load(name), session, store, storage, ct)
            ? Results.NoContent() : Results.Conflict("Sesja już trwa – najpierw ją zakończ.");
    }
    catch (InvalidDataException) { return Results.BadRequest("To nie jest poprawny plik ZIP."); }
    catch (FormatException e) { return Results.BadRequest(e.Message); }
    catch (BadHttpRequestException) { return Results.BadRequest("Plik jest za duży (limit 1 GB)."); }
    finally { File.Delete(path); }
});

secured.MapDelete("/saves/{name}", (string name, SessionService session, LessonStore store) =>
{
    if (string.Equals(session.CurrentSaveName, name, StringComparison.OrdinalIgnoreCase))
        return Results.Conflict("To jest zapis trwającej lekcji – najpierw ją zakończ.");
    return store.Delete(name) ? Results.NoContent() : Results.NotFound("Nie ma takiego zapisu.");
});

secured.MapPost("/tasks", (TaskRequest req, SessionService session) =>
    session.AddTask(req.Title) is { } task ? Results.Ok(task) : Results.Conflict("Brak aktywnej sesji lub limit zadań."));

// Panel zadania: tytuł i treść (HTML z edytora; oczyszczana przy wyświetlaniu u nauczyciela i ucznia).
secured.MapPut("/tasks/{number:int}", (int number, TaskRequest req, SessionService session) =>
{
    try { return session.UpdateTask(number, req.Title, req.Description) ? Results.NoContent() : Results.NotFound(); }
    catch (FormatException e) { return Results.BadRequest(e.Message); }
});

// Obrazek wklejony do treści zadania (przeglądarka już go zmniejszyła). Treść żądania = sam obrazek.
secured.MapPost("/images", async (HttpRequest request, SessionService session, FileStorage storage, CancellationToken ct) =>
{
    var type = request.ContentType?.Split(';')[0].Trim().ToLowerInvariant() ?? "";
    if (!SessionService.ImageTypes.Contains(type)) return Results.BadRequest("Obsługiwane obrazki: PNG, JPEG, GIF, WebP.");
    if (request.ContentLength > maxImageBytes) return Results.BadRequest("Obrazek jest za duży (limit 20 MB).");
    if (!session.IsActive) return Results.Conflict("Brak aktywnej sesji.");
    var id = Guid.NewGuid().ToString("N");
    await using (var limited = new MemoryStream())
    {
        await request.Body.CopyToAsync(limited, ct);
        if (limited.Length > maxImageBytes) return Results.BadRequest("Obrazek jest za duży (limit 20 MB).");
        limited.Position = 0;
        await storage.SaveAsync(id, limited, ct);
    }
    if (!session.AddImage(id, type))
    {
        storage.Delete(id);
        return Results.Conflict("Brak aktywnej sesji.");
    }
    return Results.Ok(new { id, url = $"api/images/{id}" });
});

secured.MapDelete("/students/{id}", (string id, SessionService session) =>
    session.RemoveStudent(id) ? Results.NoContent() : Results.NotFound());

secured.MapPost("/students/{id}/disconnect", (string id, SessionService session) =>
    session.DisconnectStudent(id) ? Results.NoContent() : Results.NotFound());

secured.MapPut("/students/{id}/category", (string id, CategoryRequest req, SessionService session) =>
    session.SetCategory(id, req.Category) ? Results.NoContent() : Results.NotFound());

// Lista klasy (CSV: dane ucznia; kategoria A/B/C). Formularz czytamy ręcznie, jak przy imporcie sesji.
secured.MapPost("/roster", async (HttpRequest request, SessionService session, CancellationToken ct) =>
{
    if (!request.HasFormContentType) return Results.BadRequest("Oczekiwano formularza z plikiem.");
    var form = await request.ReadFormAsync(ct);
    if (form.Files.Count != 1) return Results.BadRequest("Wybierz jeden plik CSV.");
    if (form.Files[0].Length > maxImportBytes) return Results.BadRequest("Plik jest za duży jak na listę klasy.");
    using var buffer = new MemoryStream();
    await form.Files[0].CopyToAsync(buffer, ct);
    try
    {
        return session.LoadRoster(DecodeCsv(buffer.ToArray())) is { } result ? Results.Ok(result) : Results.Conflict("Brak aktywnej sesji.");
    }
    catch (FormatException e)
    {
        return Results.BadRequest(e.Message);
    }
});

// Formularz czytamy ręcznie (bez bindowania IFormFile), żeby nie wymagać tokenów antiforgery.
secured.MapPost("/files", async (HttpRequest request, SessionService session, FileStorage storage, CancellationToken ct) =>
{
    if (!request.HasFormContentType) return Results.BadRequest("Oczekiwano formularza z plikami.");
    if (request.HttpContext.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
        limit.MaxRequestBodySize = maxUploadBytes; // domyślnie Kestrel przyjmuje ~30 MB
    var form = await request.ReadFormAsync(ct);
    int? taskNumber = int.TryParse(form["task"], out var n) ? n : null;
    var categories = form["categories"].ToArray();
    if (form.Files.Count == 0) return Results.BadRequest("Nie wybrano pliku.");

    var added = new List<SharedFile>();
    foreach (var upload in form.Files)
    {
        var id = Guid.NewGuid().ToString("N");
        await using (var content = upload.OpenReadStream())
            await storage.SaveAsync(id, content, ct);
        if (session.AddFile(id, upload.FileName, upload.Length, taskNumber, categories) is { } file) added.Add(file);
        else
        {
            storage.Delete(id);
            return Results.Conflict("Brak aktywnej sesji, nie ma takiego zadania albo nieznana grupa.");
        }
    }
    return Results.Ok(added);
});

secured.MapDelete("/files/{id}", (string id, SessionService session, FileStorage storage) =>
{
    if (!session.RemoveFile(id)) return Results.NotFound();
    storage.Delete(id);
    return Results.NoContent();
});

secured.MapGet("/export.csv", (SessionService session) =>
{
    var bytes = Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(session.ExportCsv())).ToArray();
    return Results.File(bytes, "text/csv; charset=utf-8", $"teacher-help-{DateTime.Now:yyyy-MM-dd-HHmm}.csv");
});

secured.MapPost("/survey/start", (SurveyStartRequest req, SurveyService survey) =>
    survey.Start(req.Questions, req.Named)
        ? Results.NoContent()
        : Results.BadRequest($"Wpisz od 1 do {SurveyService.MaxQuestions} pytań."));

secured.MapPost("/survey/close", (SurveyService survey) =>
    survey.Close() ? Results.NoContent() : Results.Conflict("Brak otwartej ankiety."));

secured.MapGet("/survey/export.csv", (SurveyService survey) =>
{
    if (survey.ExportCsv() is not { } csv) return Results.NotFound();
    var bytes = Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(csv)).ToArray();
    return Results.File(bytes, "text/csv; charset=utf-8", $"co-kumam-{DateTime.Now:yyyy-MM-dd-HHmm}.csv");
});

secured.MapPost("/budget/start", (BudgetService budget) =>
{
    budget.Start();
    return Results.NoContent();
});

secured.MapPost("/budget/finish", (BudgetService budget) =>
    budget.Finish() ? Results.NoContent() : Results.Conflict("Gra nie trwa."));

secured.MapPost("/budget/players/{id}/next", (string id, BudgetService budget) =>
    budget.NextMonth(id) ? Results.NoContent() : Results.Conflict("Gra nie trwa albo gracz ma już ostatni miesiąc."));

secured.MapPost("/budget/players/{id}/disconnect", (string id, BudgetService budget) =>
    budget.DisconnectPlayer(id) ? Results.NoContent() : Results.NotFound());

secured.MapGet("/budget/export.csv", (BudgetService budget) =>
{
    var bytes = Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(budget.ExportCsv())).ToArray();
    return Results.File(bytes, "text/csv; charset=utf-8", $"budzet-domowy-{DateTime.Now:yyyy-MM-dd-HHmm}.csv");
});

// Wznowienie gry z pliku z eksportu – jak przy lekcji (formularz czytamy ręcznie, bez antiforgery).
secured.MapPost("/budget/import", async (HttpRequest request, BudgetService budget, CancellationToken ct) =>
{
    if (!request.HasFormContentType) return Results.BadRequest("Oczekiwano formularza z plikiem.");
    var form = await request.ReadFormAsync(ct);
    if (form.Files.Count != 1) return Results.BadRequest("Wybierz jeden plik CSV.");
    if (form.Files[0].Length > maxImportBytes) return Results.BadRequest("Plik jest za duży jak na zapis gry.");
    using var buffer = new MemoryStream();
    await form.Files[0].CopyToAsync(buffer, ct);
    try
    {
        return budget.Import(DecodeCsv(buffer.ToArray())) ? Results.NoContent() : Results.Conflict("Gra trwa – najpierw ją zakończ.");
    }
    catch (FormatException e)
    {
        return Results.BadRequest(e.Message);
    }
});

secured.MapDelete("/budget/players/{id}", (string id, BudgetService budget) =>
    budget.RemovePlayer(id) ? Results.NoContent() : Results.NotFound());

// Pobieranie plików: dostępne, dopóki trwa sesja. Zawsze jako załącznik (nie otwieramy HTML w przeglądarce).
// Uczeń podaje swój token – dostaje tylko pliki swojej grupy (link przesłany koledze z innej grupy nie zadziała).
// Nauczyciel (zalogowany) pobiera każdy plik.
app.MapGet("/api/files/{id}", (string id, string? token, HttpContext ctx, SessionService session, FileStorage storage) =>
{
    var file = ctx.User.Identity?.IsAuthenticated == true ? session.GetFile(id) : session.GetFileForStudent(id, token);
    return file is not null && storage.OpenRead(file.Id) is { } stream
        ? Results.File(stream, "application/octet-stream", file.Name)
        : Results.NotFound();
});

// Obrazki z treści zadań: dla każdego, kto zna adres (Id jest losowe), dopóki trwa lekcja.
// Typ z listy obrazków rastrowych i nosniff – przeglądarka nie potraktuje pliku jako HTML-a ani skryptu.
app.MapGet("/api/images/{id}", (string id, HttpContext ctx, SessionService session, FileStorage storage) =>
{
    if (session.GetImageType(id) is not { } type || storage.OpenRead(id) is not { } stream) return Results.NotFound();
    ctx.Response.Headers.XContentTypeOptions = "nosniff";
    ctx.Response.Headers.CacheControl = "private, max-age=86400";
    return Results.File(stream, type);
});

app.Run();

// Wspólne dla nowej lekcji, importu CSV i szablonu: opis lekcji z dzisiejszą datą i pytanie o nadpisanie istniejącego zapisu.
static async Task<IResult> WithNewLesson(string? className, string? topic, bool overwrite, SessionService session, LessonStore store,
    Func<LessonInfo, Task<bool>> start)
{
    try
    {
        var lesson = LessonInfo.Create(className, topic, DateOnly.FromDateTime(DateTime.Now));
        if (session.IsActive) return Results.Conflict("Sesja już trwa – najpierw ją zakończ.");
        if (!overwrite && store.Exists(lesson.SaveName)) return Results.Conflict(new { exists = lesson.SaveName });
        return await start(lesson) ? Results.NoContent() : Results.Conflict("Sesja już trwa – najpierw ją zakończ.");
    }
    catch (FormatException e)
    {
        return Results.BadRequest(e.Message);
    }
}

// Kopiuje pliki zapisu do katalogu roboczego lekcji i odtwarza lekcję. Przy niepowodzeniu sprząta skopiowane pliki.
static async Task<bool> RestoreWithFiles(string saveName, LessonState state, SessionService session, LessonStore store, FileStorage storage, CancellationToken ct)
{
    var withFiles = await store.CopyFilesAsync(saveName, state, storage, ct);
    var restored = false;
    try
    {
        restored = session.Restore(withFiles);
        return restored;
    }
    finally
    {
        if (!restored)
            foreach (var id in (withFiles.Files ?? []).Select(f => f.Id).Concat((withFiles.Images ?? []).Select(i => i.Id)))
                storage.Delete(id);
    }
}

static bool PasswordMatches(string given, string expected) =>
    CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(given)), SHA256.HashData(Encoding.UTF8.GetBytes(expected)));

// Adresy IPv4 aktywnych kart sieciowych, bez pętli zwrotnej i adresów APIPA (169.254.*).
static IEnumerable<string> LanAddresses() =>
    NetworkInterface.GetAllNetworkInterfaces()
        .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
        .SelectMany(n => n.GetIPProperties().UnicastAddresses)
        .Select(a => a.Address)
        .Where(a => a.AddressFamily == AddressFamily.InterNetwork && !a.ToString().StartsWith("169.254."))
        .Select(a => a.ToString())
        .Distinct();

// Nasz eksport to UTF-8, ale plik zapisany ponownie w polskim Excelu bywa w Windows-1250.
static string DecodeCsv(byte[] bytes)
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

record LoginRequest(string? Password);
record StartRequest(int TaskCount, string? ClassName, string? Topic, bool Overwrite);
record TemplateRequest(string? ClassName, string? Topic, bool Overwrite);
record TaskRequest(string? Title, string? Description = null);
record CategoryRequest(string? Category);
record SurveyStartRequest(string?[]? Questions, bool Named);

public partial class Program;

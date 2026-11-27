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
const long maxResultImageBytes = 5L * 1024 * 1024; // obrazek z odpowiedzi ucznia (przeglądarka zmniejsza go do 1600 px)
const long maxZipBytes = 1024L * 1024 * 1024; // eksport lekcji z materiałami (web.config i nginx mają ten sam limit)

// Komunikaty powtarzane w wielu endpointach.
const string SessionRunning = "Sesja już trwa – najpierw ją zakończ.";
const string NoSession = "Brak aktywnej sesji.";
const string UnsupportedImage = "Obsługiwane obrazki: PNG, JPEG, GIF, WebP.";

// Zapisy lekcji: domyślnie w danych aplikacji użytkownika, na którym działa serwer (katalog programu bywa tylko do odczytu – IIS, /opt).
var savesPath = builder.Configuration["TeacherHelp:SavesPath"] is { Length: > 0 } configured
    ? configured
    : DefaultSavesPath();

// Na Linuksie GetFolderPath zwraca pusty napis, gdy ~/.local/share jeszcze nie istnieje (np. świeży użytkownik
// usługi) – stąd Create. Katalog programu to ostateczność: pod systemd (ProtectSystem) i IIS bywa tylko do odczytu.
static string DefaultSavesPath()
{
    try
    {
        if (Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData,
                Environment.SpecialFolderOption.Create) is { Length: > 0 } appData)
            return Path.Combine(appData, "TeacherHelp", "zapisy");
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    return Path.Combine(AppContext.BaseDirectory, "zapisy");
}
// Pokoje lekcji: pokoje.json w katalogu zapisów, każdy pokój ma własną lekcję, zapisy (pokoje/<kod>/) i pliki.
// Zegar wstrzykiwany zamiast DateTime.Now – w testach można podać własny.
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton(sp => new RoomRegistry(savesPath, Path.Combine(Path.GetTempPath(), "TeacherHelp", "files"),
    sp.GetRequiredService<ILoggerFactory>(), sp.GetRequiredService<TimeProvider>()));
builder.Services.AddHostedService(sp => sp.GetRequiredService<RoomRegistry>());
builder.Services.Configure<RouteOptions>(o => o.SetParameterPolicy<RoomRouteConstraint>("room"));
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
var clock = app.Services.GetRequiredService<TimeProvider>();
var roomRegistry = app.Services.GetRequiredService<RoomRegistry>();
app.Logger.LogInformation("Zapisy lekcji: {Path} (pokoje: {Count}, lista w {Config})",
    Path.Combine(roomRegistry.SavesRoot, RoomRegistry.RoomsDir), roomRegistry.All().Count, roomRegistry.ConfigPath);

// Adres DNS-owy dla uczniów (np. lekcja.szkola.pl, https://lekcja.szkola.pl albo lekcja:5000) – panel pokazuje go
// zamiast adresów IP kart sieciowych serwera. Bez schematu zakładamy http://.
var publicUrl = NormalizePublicUrl(app.Configuration["TeacherHelp:PublicUrl"]);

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

// Pokoje lekcji: lista (też przez hub nauczyciela), dodanie, zmiana nazwy, usunięcie (tylko status w pokoje.json).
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

// Lekcja w pokoju: wszystko poniżej działa tylko na lekcji, zapisach i plikach tego pokoju.
// {room:room} pasuje tylko do istniejącego pokoju – nieznany kod daje 404.
var lessonApi = roomsApi.MapGroup("/{room:room}");

// Nowa lekcja. Gdy zapis o tej nazwie (klasa_data_temat) już jest, a nauczyciel nie zgodził się nadpisać,
// odpowiadamy 409 z { exists: nazwa } – panel pyta wtedy „Nadpisać czy wczytać istniejący?”.
lessonApi.MapPost("/session/start", async (StartRequest req, Room room) =>
{
    if (req.TaskCount < 1 || req.TaskCount > SessionService.MaxTasks)
        return Results.BadRequest($"Liczba zadań musi być od 1 do {SessionService.MaxTasks}.");
    return await WithNewLesson(req.ClassName, req.Topic, req.Overwrite, room, clock,
        lesson => Task.FromResult(room.Session.Start(req.TaskCount, lesson, requireApproval: true, helpVisible: req.HelpVisible)));
});

// Wznowienie lekcji ze starego pliku CSV (dawny „Eksport CSV” albo wyniki.csv z zapisu) – z klasą i tematem,
// od których zależy autozapis.
// Formularz czytamy ręcznie, jak przy plikach (bez antiforgery).
lessonApi.MapPost("/session/import", async (HttpRequest request, Room room, CancellationToken ct) =>
{
    var (upload, error) = await ReadCsvUploadAsync(request, "Plik jest za duży jak na wyniki lekcji.", ct);
    if (upload is null) return error!;
    var form = upload.Form;
    return await WithNewLesson(form["className"], form["topic"], form["overwrite"] == "true", room, clock,
        lesson => Task.FromResult(room.Session.Import(upload.Csv, lesson)));
});

lessonApi.MapPost("/session/end", (Room room) =>
{
    if (!room.Saver.EndSession()) return Results.Conflict(NoSession);
    room.Files.Clear();
    return Results.NoContent();
});

// Zapisane lekcje pokoju (okno startowe): lista, wczytanie, wczytanie jako szablon dla innej klasy, usunięcie.
lessonApi.MapGet("/saves", (Room room) => Results.Ok(new { path = room.Store.Root, saves = room.Store.List() }));

lessonApi.MapPost("/saves/{name}/load", async (string name, Room room, CancellationToken ct) =>
{
    try
    {
        if (room.Session.IsActive) return Results.Conflict(SessionRunning);
        return await RestoreWithFiles(name, room.Store.Load(name), room, ct)
            ? Results.NoContent() : Results.Conflict(SessionRunning);
    }
    catch (FileNotFoundException) { return Results.NotFound("Nie ma takiego zapisu."); }
    catch (FormatException e) { return Results.BadRequest(e.Message); }
});

// Szablon: zadania i pliki z zapisu, bez uczniów – dla innej klasy, z dzisiejszą datą.
lessonApi.MapPost("/saves/{name}/template", async (string name, TemplateRequest req, Room room, CancellationToken ct) =>
{
    LessonState source;
    try { source = room.Store.Load(name); }
    catch (FileNotFoundException) { return Results.NotFound("Nie ma takiego zapisu."); }
    catch (FormatException e) { return Results.BadRequest(e.Message); }
    return await WithNewLesson(req.ClassName, req.Topic, req.Overwrite, room, clock,
        lesson => RestoreWithFiles(name, source.AsTemplate(lesson), room, ct));
});

// Eksport zapisu do ZIP-a (lekcja.json, wyniki.csv, pliki/). Trwającą lekcję najpierw zapisujemy.
// Pakujemy do pliku tymczasowego – ZipArchive pisze synchronicznie, a Kestrel nie pozwala na to w odpowiedzi.
lessonApi.MapGet("/saves/{name}/zip", (string name, Room room) =>
{
    var temp = new FileStream(Path.Combine(Path.GetTempPath(), $"TeacherHelp-{Guid.NewGuid():N}.zip"), FileMode.CreateNew,
        FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.DeleteOnClose);
    try
    {
        room.Saver.WhileSaved(() => { room.Store.WriteZip(name, temp); return true; });
        temp.Position = 0;
        return Results.File(temp, "application/zip", $"{name}.zip");
    }
    catch (FileNotFoundException)
    {
        temp.Dispose();
        return Results.NotFound("Nie ma takiego zapisu.");
    }
});

// Wczytanie lekcji z ZIP-a: rozpakowanie jako zapis w pokoju i od razu wznowienie lekcji.
// Plik idzie w treści żądania (bez formularza – limit formularzy to 200 MB, a ZIP z materiałami bywa większy).
lessonApi.MapPost("/saves/import", async (HttpRequest request, bool? overwrite, Room room, CancellationToken ct) =>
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
        if (room.Session.IsActive) return Results.Conflict(SessionRunning);
        if (overwrite != true && room.Store.Exists(name)) return Results.Conflict(new { exists = name });
        room.Store.InstallZip(zip, state, prefix);
        return await RestoreWithFiles(name, room.Store.Load(name), room, ct)
            ? Results.NoContent() : Results.Conflict(SessionRunning);
    }
    catch (InvalidDataException) { return Results.BadRequest("To nie jest poprawny plik ZIP."); }
    catch (FormatException e) { return Results.BadRequest(e.Message); }
    catch (BadHttpRequestException) { return Results.BadRequest("Plik jest za duży (limit 1 GB)."); }
    finally { File.Delete(path); }
});

lessonApi.MapDelete("/saves/{name}", (string name, Room room) =>
{
    if (string.Equals(room.Session.CurrentSaveName, name, StringComparison.OrdinalIgnoreCase))
        return Results.Conflict("To jest zapis trwającej lekcji – najpierw ją zakończ.");
    return room.Store.Delete(name) ? Results.NoContent() : Results.NotFound("Nie ma takiego zapisu.");
});

lessonApi.MapPost("/tasks", (TaskRequest req, Room room) =>
    room.Session.AddTask(req.Title, requiresApproval: true) is { } task ? Results.Ok(task) : Results.Conflict("Brak aktywnej sesji lub limit zadań."));

// Przeciąganie kafelków zadań: zadanie {number} na miejsce To. Tylko zanim uczniowie zaczną pracę.
lessonApi.MapPost("/tasks/{number:int}/move", (int number, MoveTaskRequest req, Room room) =>
    room.Session.MoveTask(number, req.To) ? Results.NoContent()
        : Results.Conflict("Kolejność zadań można zmieniać tylko przed rozpoczęciem lekcji – zanim ktoś coś zgłosi."));

// Ukrycie zadania przed całą klasą (i odkrycie) – w dowolnym momencie lekcji.
lessonApi.MapPost("/tasks/{number:int}/hidden", (int number, HiddenRequest req, Room room) =>
    room.Session.SetTaskHidden(number, req.Hidden) ? Results.NoContent() : Results.NotFound());

// Panel zadania: tytuł i treść (HTML z edytora; oczyszczana przy wyświetlaniu u nauczyciela i ucznia).
lessonApi.MapPut("/tasks/{number:int}", (int number, TaskRequest req, Room room) =>
{
    try { return room.Session.UpdateTask(number, req.Title, req.Description, req.GroupDescriptions, req.RequiresApproval, req.Hidden) ? Results.NoContent() : Results.NotFound(); }
    catch (FormatException e) { return Results.BadRequest(e.Message); }
});

// Obrazek wklejony do treści zadania (przeglądarka już go zmniejszyła). Treść żądania = sam obrazek.
// Adres w treści (api/images/{id}) jest bez pokoju – Id jest losowe, serwer szuka obrazka we wszystkich pokojach.
lessonApi.MapPost("/images", async (HttpRequest request, Room room, CancellationToken ct) =>
{
    var type = MediaType(request);
    if (!SessionService.ImageTypes.Contains(type)) return Results.BadRequest(UnsupportedImage);
    if (request.ContentLength > maxImageBytes) return Results.BadRequest("Obrazek jest za duży (limit 20 MB).");
    if (!room.Session.IsActive) return Results.Conflict(NoSession);
    var id = Guid.NewGuid().ToString("N");
    await using (var body = await ReadBodyAsync(request, maxImageBytes, ct))
    {
        if (body is null) return Results.BadRequest("Obrazek jest za duży (limit 20 MB).");
        await room.Files.SaveAsync(id, body, ct);
    }
    if (!room.Session.AddImage(id, type))
    {
        room.Files.Delete(id);
        return Results.Conflict(NoSession);
    }
    return Results.Ok(new { id, url = $"api/images/{id}" });
});

lessonApi.MapDelete("/students/{id}", (string id, Room room) =>
    room.Session.RemoveStudent(id) ? Results.NoContent() : Results.NotFound());

lessonApi.MapPost("/students/{id}/disconnect", (string id, Room room) =>
    room.Session.DisconnectStudent(id) ? Results.NoContent() : Results.NotFound());

// Zatwierdzanie zadań ucznia: zatwierdź (także bez zgłoszenia), do poprawy z komentarzem, odsłoń zablokowane zadanie.
lessonApi.MapPost("/students/{id}/tasks/{number:int}/approve", (string id, int number, Room room) =>
    room.Session.Approve(id, number) ? Results.NoContent() : Results.Conflict("Zadanie jest już zatwierdzone albo nie ma takiego ucznia."));

lessonApi.MapPost("/students/{id}/tasks/{number:int}/reject", (string id, int number, RejectRequest req, Room room) =>
{
    try
    {
        return room.Session.Reject(id, number, req.Comment) ? Results.NoContent() : Results.Conflict("Uczeń nie zgłosił tego zadania.");
    }
    catch (FormatException e) { return Results.BadRequest(e.Message); }
});

lessonApi.MapPost("/students/{id}/tasks/{number:int}/unlock", (string id, int number, Room room) =>
    room.Session.Unlock(id, number) ? Results.NoContent() : Results.Conflict("Zadanie jest już odsłonięte albo nie ma takiego ucznia."));

// Rączka: nauczyciel opuszcza prośbę ucznia o pomoc i decyduje, czy klasa widzi prośby (można zmienić w trakcie lekcji).
lessonApi.MapDelete("/students/{id}/hand", (string id, Room room) =>
    room.Session.LowerHandByTeacher(id) ? Results.NoContent() : Results.NotFound("Ten uczeń nie prosi już o pomoc."));

lessonApi.MapPut("/help-visible", (HelpVisibleRequest req, Room room) =>
    room.Session.SetHelpVisible(req.Visible) ? Results.NoContent() : Results.Conflict(NoSession));

lessonApi.MapPut("/students/{id}/category", (string id, CategoryRequest req, Room room) =>
    room.Session.SetCategory(id, req.Category) ? Results.NoContent() : Results.NotFound());

// Lista klasy (CSV: dane ucznia; kategoria A/B/C). Formularz czytamy ręcznie, jak przy imporcie sesji.
lessonApi.MapPost("/roster", async (HttpRequest request, Room room, CancellationToken ct) =>
{
    var (upload, error) = await ReadCsvUploadAsync(request, "Plik jest za duży jak na listę klasy.", ct);
    if (upload is null) return error!;
    try
    {
        return room.Session.LoadRoster(upload.Csv) is { } result ? Results.Ok(result) : Results.Conflict(NoSession);
    }
    catch (FormatException e)
    {
        return Results.BadRequest(e.Message);
    }
});

// Formularz czytamy ręcznie (bez bindowania IFormFile), żeby nie wymagać tokenów antiforgery.
lessonApi.MapPost("/files", async (HttpRequest request, Room room, CancellationToken ct) =>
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
            await room.Files.SaveAsync(id, content, ct);
        if (room.Session.AddFile(id, upload.FileName, upload.Length, taskNumber, categories) is { } file) added.Add(file);
        else
        {
            room.Files.Delete(id);
            return Results.Conflict("Brak aktywnej sesji, nie ma takiego zadania albo nieznana grupa.");
        }
    }
    return Results.Ok(added);
});

lessonApi.MapDelete("/files/{id}", (string id, Room room) =>
{
    if (!room.Session.RemoveFile(id)) return Results.NotFound();
    room.Files.Delete(id);
    return Results.NoContent();
});


secured.MapPost("/survey/start", (SurveyStartRequest req, SurveyService survey) =>
    survey.Start(req.Questions, req.Named)
        ? Results.NoContent()
        : Results.BadRequest($"Wpisz od 1 do {SurveyService.MaxQuestions} pytań."));

secured.MapPost("/survey/close", (SurveyService survey) =>
    survey.Close() ? Results.NoContent() : Results.Conflict("Brak otwartej ankiety."));

secured.MapGet("/survey/export.csv", (SurveyService survey) =>
    survey.ExportCsv() is { } csv ? CsvFile(csv, $"co-kumam-{clock.GetLocalNow():yyyy-MM-dd-HHmm}.csv") : Results.NotFound());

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
    CsvFile(budget.ExportCsv(), $"budzet-domowy-{clock.GetLocalNow():yyyy-MM-dd-HHmm}.csv"));

// Wznowienie gry z pliku z eksportu – jak przy lekcji (formularz czytamy ręcznie, bez antiforgery).
secured.MapPost("/budget/import", async (HttpRequest request, BudgetService budget, CancellationToken ct) =>
{
    var (upload, error) = await ReadCsvUploadAsync(request, "Plik jest za duży jak na zapis gry.", ct);
    if (upload is null) return error!;
    try
    {
        return budget.Import(upload.Csv) ? Results.NoContent() : Results.Conflict("Gra trwa – najpierw ją zakończ.");
    }
    catch (FormatException e)
    {
        return Results.BadRequest(e.Message);
    }
});

secured.MapDelete("/budget/players/{id}", (string id, BudgetService budget) =>
    budget.RemovePlayer(id) ? Results.NoContent() : Results.NotFound());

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
    if (request.ContentLength > maxResultImageBytes) return Results.BadRequest("Obrazek jest za duży (limit 5 MB).");
    if (rooms.All().FirstOrDefault(r => r.Session.CanAddResultImage(token)) is not { } room)
        return Results.Conflict("Nie można teraz dodać obrazka (brak lekcji albo za dużo obrazków).");
    var id = Guid.NewGuid().ToString("N");
    await using (var body = await ReadBodyAsync(request, maxResultImageBytes, ct))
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

app.Run();

// Wspólne dla nowej lekcji, importu CSV i szablonu: opis lekcji z dzisiejszą datą i pytanie o nadpisanie istniejącego zapisu.
static async Task<IResult> WithNewLesson(string? className, string? topic, bool overwrite, Room room, TimeProvider clock,
    Func<LessonInfo, Task<bool>> start)
{
    try
    {
        var lesson = LessonInfo.Create(className, topic, DateOnly.FromDateTime(clock.GetLocalNow().DateTime));
        if (room.Session.IsActive) return Results.Conflict(SessionRunning);
        if (!overwrite && room.Store.Exists(lesson.SaveName)) return Results.Conflict(new { exists = lesson.SaveName });
        return await start(lesson) ? Results.NoContent() : Results.Conflict(SessionRunning);
    }
    catch (FormatException e)
    {
        return Results.BadRequest(e.Message);
    }
}

// Kopiuje pliki zapisu do katalogu roboczego lekcji i odtwarza lekcję. Przy niepowodzeniu sprząta skopiowane pliki.
static async Task<bool> RestoreWithFiles(string saveName, LessonState state, Room room, CancellationToken ct)
{
    var withFiles = await room.Store.CopyFilesAsync(saveName, state, room.Files, ct);
    var restored = false;
    try
    {
        restored = room.Session.Restore(withFiles);
        return restored;
    }
    finally
    {
        if (!restored)
            foreach (var id in (withFiles.Files ?? []).Select(f => f.Id).Concat((withFiles.Images ?? []).Select(i => i.Id))
                .Concat((withFiles.ResultImages ?? []).Select(i => i.Id)))
                room.Files.Delete(id);
    }
}

// Typ treści bez parametrów („image/png; charset=…” → „image/png”).
static string MediaType(HttpRequest request) => request.ContentType?.Split(';')[0].Trim().ToLowerInvariant() ?? "";

// Treść żądania w pamięci, czytana najwyżej do limitu + 1 bajt – żądanie bez Content-Length (chunked) nie zapełni pamięci.
// Null = treść przekracza limit.
static async Task<MemoryStream?> ReadBodyAsync(HttpRequest request, long maxBytes, CancellationToken ct)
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

// Jeden plik CSV z formularza (czytany ręcznie, bez bindowania IFormFile – nie wymaga tokenów antiforgery).
// Przy błędzie Upload == null, a Error to gotowa odpowiedź 400.
static async Task<(CsvUpload? Upload, IResult? Error)> ReadCsvUploadAsync(HttpRequest request, string tooLarge, CancellationToken ct)
{
    if (!request.HasFormContentType) return (null, Results.BadRequest("Oczekiwano formularza z plikiem."));
    var form = await request.ReadFormAsync(ct);
    if (form.Files.Count != 1) return (null, Results.BadRequest("Wybierz jeden plik CSV."));
    if (form.Files[0].Length > maxImportBytes) return (null, Results.BadRequest(tooLarge));
    using var buffer = new MemoryStream();
    await form.Files[0].CopyToAsync(buffer, ct);
    return (new CsvUpload(form, DecodeCsv(buffer.ToArray())), null);
}

// CSV dla polskiego Excela: UTF-8 z BOM, inaczej Excel pokaże krzaki zamiast polskich liter.
static IResult CsvFile(string csv, string fileName) =>
    Results.File(Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(csv)).ToArray(), "text/csv; charset=utf-8", fileName);

// Obrazek lekcji z dysku pokoju. Typ z listy obrazków rastrowych i nosniff – przeglądarka nie potraktuje pliku jako HTML-a ani skryptu.
static IResult ImageFile(HttpContext ctx, Room room, string id, string type)
{
    if (room.Files.OpenRead(id) is not { } stream) return Results.NotFound();
    ctx.Response.Headers.XContentTypeOptions = "nosniff";
    ctx.Response.Headers.CacheControl = "private, max-age=86400";
    return Results.File(stream, type);
}

static bool PasswordMatches(string given, string expected) =>
    CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(given)), SHA256.HashData(Encoding.UTF8.GetBytes(expected)));

static string NormalizePublicUrl(string? value)
{
    var url = value?.Trim().TrimEnd('/') ?? "";
    return url.Length == 0 || url.Contains("://") ? url : "http://" + url;
}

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
record RoomRequest(string? Name);
record StartRequest(int TaskCount, string? ClassName, string? Topic, bool Overwrite, bool HelpVisible = true);
record TemplateRequest(string? ClassName, string? Topic, bool Overwrite);
record MoveTaskRequest(int To);
record HiddenRequest(bool Hidden);
record TaskRequest(string? Title, string? Description = null, Dictionary<string, string?>? GroupDescriptions = null, bool? RequiresApproval = null,
    bool? Hidden = null);
record RejectRequest(string? Comment);
record CategoryRequest(string? Category);
record HelpVisibleRequest(bool Visible);
record SurveyStartRequest(string?[]? Questions, bool Named);
record CsvUpload(IFormCollection Form, string Csv);

public partial class Program;

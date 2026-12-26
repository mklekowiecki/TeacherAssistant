using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.HttpOverrides;
using TeacherHelp.Endpoints;
using TeacherHelp.Hubs;
using TeacherHelp.Session;

// Content root = katalog exe: wwwroot i appsettings.json sÄ… znajdowane niezaleÅ¼nie od katalogu,
// z ktÃ³rego uruchomiono program (dwuklik, skrÃ³t, Harmonogram zadaÅ„).
var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    ContentRootPath = AppContext.BaseDirectory,
});

// Wszystkie aplikacje na jednym porcie, domyÅ›lnie 80 na wszystkich interfejsach â€“ strona gÅ‚Ã³wna to panel
// nauczyciela, uczniowie wpisujÄ… adres komputera z podstronÄ… (/lekcja, /ankieta, /obwod, /budzet, /wyscig, /statki, /barwy). Inny port: "Urls" w appsettings.json albo --urls; pod IIS â€“ powiÄ…zanie witryny.
if (string.IsNullOrWhiteSpace(builder.Configuration[WebHostDefaults.ServerUrlsKey]))
    builder.WebHost.UseUrls("http://0.0.0.0:80");

// Zapisy lekcji: domyÅ›lnie w danych aplikacji uÅ¼ytkownika, na ktÃ³rym dziaÅ‚a serwer (katalog programu bywa tylko do odczytu â€“ IIS, /opt).
var savesPath = builder.Configuration["TeacherHelp:SavesPath"] is { Length: > 0 } configured
    ? configured
    : DefaultSavesPath();

// Na Linuksie GetFolderPath zwraca pusty napis, gdy ~/.local/share jeszcze nie istnieje (np. Å›wieÅ¼y uÅ¼ytkownik
// usÅ‚ugi) â€“ stÄ…d Create. Katalog programu to ostatecznoÅ›Ä‡: pod systemd (ProtectSystem) i IIS bywa tylko do odczytu.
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
// Pokoje lekcji: pokoje.json w katalogu zapisÃ³w, kaÅ¼dy pokÃ³j ma wÅ‚asnÄ… lekcjÄ™, zapisy (pokoje/<kod>/) i pliki.
// Zegar wstrzykiwany zamiast DateTime.Now â€“ w testach moÅ¼na podaÄ‡ wÅ‚asny.
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton(sp =>
{
    return new RoomRegistry(savesPath, Path.Combine(Path.GetTempPath(), "TeacherHelp", "files"),
        sp.GetRequiredService<ILoggerFactory>(), sp.GetRequiredService<TimeProvider>());
});
// Klasy należą do pokoi; Zamek i mBot2 są wspólne i wskazują klasę po id.
builder.Services.AddSingleton<IClassDirectory>(sp => sp.GetRequiredService<RoomRegistry>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<RoomRegistry>());
builder.Services.Configure<RouteOptions>(o => o.SetParameterPolicy<RoomRouteConstraint>("room"));
builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = UploadLimits.MaxUploadBytes);
builder.Services.AddHostedService<SessionNotifier>();
builder.Services.AddSingleton<SurveyService>();
builder.Services.AddHostedService<SurveyNotifier>();
builder.Services.AddSingleton(new BudgetService());
builder.Services.AddHostedService<BudgetNotifier>();
// Autozapis gry w budzet/*.csv (jak „Eksport CSV”) – gdyby nauczyciel zapomniał wyeksportować.
builder.Services.AddSingleton(sp => new BudgetAutoSaver(sp.GetRequiredService<BudgetService>(), Path.Combine(savesPath, "budzet"),
    sp.GetRequiredService<TimeProvider>(), sp.GetRequiredService<ILogger<BudgetAutoSaver>>()));
builder.Services.AddHostedService(sp => sp.GetRequiredService<BudgetAutoSaver>());
// Szachy 3D: zestawy figur z modeli STL uczniów, obok zapisów lekcji (szachy/<id>/zestaw.json + <typ>.stl).
builder.Services.AddSingleton(sp => new ChessSetStore(Path.Combine(savesPath, "szachy"), sp.GetRequiredService<TimeProvider>()));
// Partie na dwóch urządzeniach: szachy-partie/<KOD>.json – przetrwają restart serwera do następnej lekcji.
builder.Services.AddSingleton(sp => new ChessGameService(Path.Combine(savesPath, "szachy-partie"),
    sp.GetRequiredService<ChessSetStore>(), sp.GetRequiredService<TimeProvider>()));
builder.Services.AddHostedService<ChessGameNotifier>();
// Zegar szachowy: domyślne tempo od nauczyciela (szachy/zegar.json) i pilnowanie końca czasu.
builder.Services.AddSingleton(new ChessClockStore(Path.Combine(savesPath, "szachy")));
builder.Services.AddHostedService<ChessClockWatcher>();
// mBot2 – wspólne plansze (/mbot): lista w mbot/plansze.json, pozycje robotów tylko w pamięci, rozsyłane 20 razy na sekundę.
builder.Services.AddSingleton(sp => new MbotBoards(Path.Combine(savesPath, "mbot"), sp.GetRequiredService<TimeProvider>(),
    id => sp.GetRequiredService<IClassDirectory>().FindClass(id)?.Class));
builder.Services.AddSingleton(new MbotScenarios(Path.Combine(savesPath, "mbot")));
builder.Services.AddHostedService<MbotBroadcaster>();
// Klasy sprzed podziału na pokoje (zamek/klasy.json) – przenosimy je, zanim wystartuje Zamek.
builder.Services.AddSingleton(sp => new UnassignedClasses(sp.GetRequiredService<RoomRegistry>(), Path.Combine(savesPath, "zamek"),
    sp.GetRequiredService<ILogger<UnassignedClasses>>()));
// Zamek szyfrowy: panele przy drzwiach, zadania na tablet i obecność w zamek/*.json – przetrwają restart serwera.
builder.Services.AddSingleton(sp =>
{
    var unassigned = sp.GetRequiredService<UnassignedClasses>();
    var doors = new DoorLockService(Path.Combine(savesPath, "zamek"), sp.GetRequiredService<IClassDirectory>(),
        sp.GetRequiredService<TimeProvider>(), sp.GetRequiredService<BellScheduleStore>().Schedule);
    unassigned.Attach(doors);
    return doors;
});
builder.Services.AddHostedService<DoorNotifier>();
builder.Services.AddHostedService<SelfAssessmentNotifier>();
// Dzwonek i monitor Zamka: wspólny schemat godzin lekcji (dzwonek/schemat.json) i ustawienia monitora (zamek/monitor.json).
builder.Services.AddSingleton(new BellScheduleStore(savesPath));
// Kafelki ekranu wyboru: lista z programu, zastępowana własnym kafelki.json z katalogu zapisów.
builder.Services.AddSingleton(new TileCatalog(Path.Combine(AppContext.BaseDirectory, TileCatalog.FileName),
    Path.Combine(savesPath, TileCatalog.FileName)));
builder.Services.AddSignalR()
    .AddHubOptions<MbotHub>(o => o.MaximumReceiveMessageSize = 512 * 1024)   // podgląd ucznia to cały jego program, domyślnie jest 32 KB
    .AddJsonProtocol(o => o.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter()));
builder.Services
    .AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(options =>
    {
        options.Cookie.Name = "TeacherHelp.Teacher";
        options.Cookie.SameSite = SameSiteMode.Strict;
        options.ExpireTimeSpan = TimeSpan.FromHours(12);
        // API zwraca 401/403 zamiast przekierowania na stronÄ™ logowania.
        options.Events.OnRedirectToLogin = ctx => { ctx.Response.StatusCode = 401; return Task.CompletedTask; };
        options.Events.OnRedirectToAccessDenied = ctx => { ctx.Response.StatusCode = 403; return Task.CompletedTask; };
    });
builder.Services.AddAuthorization();

// Za reverse proxy (nginx na Linuksie): adres ucznia i https bierzemy z nagÅ‚Ã³wkÃ³w X-Forwarded-*.
// DomyÅ›lnie ufamy tylko proxy na tym samym komputerze (127.0.0.1/::1), wiÄ™c bez proxy nic siÄ™ nie zmienia.
builder.Services.Configure<ForwardedHeadersOptions>(o =>
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto);

// HasÅ‚o nauczyciela jest jedno â€“ ograniczamy liczbÄ™ prÃ³b logowania z jednego adresu (waÅ¼ne, gdy serwer jest w internecie).
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("login", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
});

var app = builder.Build();

var roomRegistry = app.Services.GetRequiredService<RoomRegistry>();
app.Logger.LogInformation("Zapisy lekcji: {Path} (pokoje: {Count}, lista w {Config})",
    Path.Combine(roomRegistry.SavesRoot, RoomRegistry.RoomsDir), roomRegistry.All().Count, roomRegistry.ConfigPath);

// Adres DNS-owy dla uczniÃ³w (np. lekcja.szkola.pl, https://lekcja.szkola.pl albo lekcja:5000) â€“ panel pokazuje go
// zamiast adresÃ³w IP kart sieciowych serwera. Bez schematu zakÅ‚adamy http://.
var publicUrl = NormalizePublicUrl(app.Configuration["TeacherHelp:PublicUrl"]);

var teacherPassword = app.Configuration["TeacherHelp:TeacherPassword"] ?? "";
if (teacherPassword.Length == 0)
    app.Logger.LogWarning("Brak hasÅ‚a nauczyciela (TeacherHelp:TeacherPassword) - logowanie do panelu bÄ™dzie niemoÅ¼liwe.");

// Wszystko na jednym porcie; krÃ³tkie adresy do przepisania z tablicy prowadzÄ… do stron w wwwroot.
// Strona gÅ‚Ã³wna â€ž/â€ to panel nauczyciela (â€ž/nauczycielâ€ zostaje dla starych zakÅ‚adek).
// â€ž/ankieta/â€ przekierowujemy na â€ž/ankietaâ€ â€“ strony uÅ¼ywajÄ… Å›cieÅ¼ek wzglÄ™dnych (style.css, hubs/...).
var pages = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
{
    ["/"] = "/teacher.html",
    ["/lekcja"] = "/lekcja.html",
    ["/ankieta"] = "/survey.html",
    ["/obwod"] = "/obwod.html",
    ["/budzet"] = "/budzet.html",
    ["/wyscig"] = "/wyscig.html",
    ["/statki"] = "/statki.html",
    ["/barwy"] = "/barwy.html",
    ["/srodki"] = "/srodki.html",
    ["/szachy"] = "/szachy.html",
    ["/zamek"] = "/zamek.html",
    ["/samoocena"] = "/samoocena.html",
    ["/nagrody"] = "/nagrody.html",
    ["/zamek-nauczyciel"] = "/zamek-nauczyciel.html",
    ["/dzwonek"] = "/dzwonek.html",
    ["/mbot"] = "/mbot.html",      // mBot2 na wspólnej planszy
    ["/mbot-solo"] = "/mbot.html", // wersja dla jednej osoby – mbot-shared.js rozróżnia je po adresie
    ["/kaprekar"] = "/kaprekar.html",
    ["/liczymy/"] = "/liczymy/index.html",
    ["/nauczyciel"] = "/teacher.html",
};
app.UseForwardedHeaders();
app.Use((ctx, next) =>
{
    var path = ctx.Request.Path.Value ?? "";
    // Liczymy z gwiazdkami to osobny katalog (submoduł) ze ścieżkami względnymi – tu ukośnik na końcu jest potrzebny.
    if (path.Equals("/liczymy", StringComparison.OrdinalIgnoreCase))
    {
        ctx.Response.Redirect(ctx.Request.PathBase + "/liczymy/" + ctx.Request.QueryString);
        return Task.CompletedTask;
    }
    if (path.Length > 1 && path.EndsWith('/') && pages.ContainsKey(path.TrimEnd('/')))
    {
        ctx.Response.Redirect(path.TrimEnd('/') + ctx.Request.QueryString);
        return Task.CompletedTask;
    }
    if (pages.TryGetValue(path, out var page)) ctx.Request.Path = page;
    return next();
});
// no-cache: przeglÄ…darka zawsze pyta, czy plik siÄ™ zmieniÅ‚ (zwykle 304) â€“ po aktualizacji serwera
// uczniowie i nauczyciel od razu dostajÄ… nowe strony i skrypty, a nie stare z pamiÄ™ci podrÄ™cznej.
// mBot2 – Python: Pyodide ładuje swój moduł .mjs przez import() (musi przyjść jako JavaScript),
// a sprawdzarka kodu to plik .py (domyślnie nieznany typ – serwer by go nie wysłał).
var contentTypes = new Microsoft.AspNetCore.StaticFiles.FileExtensionContentTypeProvider();
contentTypes.Mappings[".mjs"] = "text/javascript";
contentTypes.Mappings[".py"] = "text/plain; charset=utf-8";
app.UseStaticFiles(new StaticFileOptions
{
    ContentTypeProvider = contentTypes,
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
app.MapHub<ChessHub>("/hubs/chess");
app.MapHub<ChessTeacherHub>("/hubs/chess-teacher");
app.MapHub<MbotHub>("/hubs/mbot");
app.MapHub<MbotTeacherHub>("/hubs/mbot-teacher");
app.MapHub<DoorPanelHub>("/hubs/door");
app.MapHub<DoorTeacherHub>("/hubs/door-teacher");
app.MapHub<SelfAssessmentHub>("/hubs/self-assessment");
app.MapHub<SelfAssessmentTeacherHub>("/hubs/self-assessment-teacher");

// Endpointy API â€“ kaÅ¼da grupa w osobnym pliku w Endpoints/.
var teacher = app.MapGroup("/api/teacher");
teacher.MapTeacherLogin(teacherPassword);

var secured = teacher.MapGroup("").RequireAuthorization();
secured.MapTeacherInfo(publicUrl);
secured.MapGet("/tiles", (TileCatalog catalog) => Results.Ok(catalog.Load()));
// Lekcja w pokoju: {room:room} pasuje tylko do istniejÄ…cego pokoju â€“ nieznany kod daje 404.
var roomApi = secured.MapRoomEndpoints().MapGroup("/{room:room}");
roomApi.MapLessonEndpoints();
roomApi.MapAwardEndpoints();
roomApi.MapRoomClassEndpoints();
roomApi.MapRoomDoorEndpoints();
secured.MapClassEndpoints();
secured.MapSurveyEndpoints();
secured.MapBudgetEndpoints();
secured.MapChessTeacherEndpoints();
secured.MapMbotEndpoints();
secured.MapDoorEndpoints();
secured.MapDoorMonitorEndpoints();
secured.MapSelfAssessmentEndpoints();
// Schemat dzwonków: wspólny dla Dzwonka i Zamka, bez logowania (Dzwonek działa bez hasła).
app.MapBellEndpoints();
// Szachy 3D: lista kompletnych zestawów i modele bez logowania – gra na tablicy działa jak inne gry.
app.MapChessPublicEndpoints();
// Obrazek komunikatu na zamkniętym panelu Zamka – tablet przy drzwiach działa bez logowania.
app.MapDoorPublicEndpoints();
// Nagrody z linku dla uczniów i obrazki nagród – bez logowania, klucz w adresie.
app.MapAwardPublicEndpoints();

// Pliki i obrazki lekcji â€“ adresy bez pokoju, bez wymogu logowania (uczeÅ„ podaje token).
app.MapLessonFileEndpoints();

app.Run();

static string NormalizePublicUrl(string? value)
{
    var url = value?.Trim().TrimEnd('/') ?? "";
    return url.Length == 0 || url.Contains("://") ? url : "http://" + url;
}

public partial class Program;

using System.Diagnostics;
using System.Net.Sockets;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

// Start aplikacji z pakietu MSIX. Katalog pakietu jest tylko do odczytu, a pliki pakietu w AppData znikają przy
// odinstalowaniu – dlatego ustawienia i zapisy lekcji leżą w %USERPROFILE%\TeacherHelp. Ustawienia (ten sam układ co
// appsettings.json) trafiają do serwera jako zmienne środowiskowe, więc sam serwer nic o MSIX nie wie.
Console.OutputEncoding = Encoding.UTF8;
Console.Title = "Pomocnik nauczyciela";

var dir = Environment.GetEnvironmentVariable("TEACHERHELP_HOME") is { Length: > 0 } custom
    ? custom
    : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "TeacherHelp");
var file = Path.Combine(dir, "appsettings.json");

try
{
    Directory.CreateDirectory(dir);
    var settings = File.Exists(file)
        ? JsonNode.Parse(File.ReadAllText(file)) as JsonObject ?? throw new JsonException("to nie jest obiekt JSON")
        : new JsonObject();
    var app = settings["TeacherHelp"] as JsonObject;
    if (app is null) settings["TeacherHelp"] = app = new JsonObject();

    var changed = false;
    if (app["TeacherPassword"]?.ToString() is not { Length: > 0 }) { app["TeacherPassword"] = AskPassword(); changed = true; }
    if (settings["Urls"]?.ToString() is not { Length: > 0 }) { settings["Urls"] = "http://0.0.0.0:80"; changed = true; }
    if (app["SavesPath"]?.ToString() is not { Length: > 0 }) { app["SavesPath"] = Path.Combine(dir, "zapisy"); changed = true; }
    if (changed)
        File.WriteAllText(file, settings.ToJsonString(new JsonSerializerOptions
        {
            WriteIndented = true,
            Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        }));

    var uri = new Uri(settings["Urls"]!.ToString().Split(';')[0]
        .Replace("0.0.0.0", "localhost").Replace("[::]", "localhost").Replace("*", "localhost").Replace("+", "localhost"));

    // Port zajęty: albo aplikacja już działa, albo używa go inny program (np. IIS) – nie zgadujemy który.
    if (CanConnect(uri.Port))
    {
        Console.Error.WriteLine($"Port {uri.Port} jest już zajęty – aplikacja już działa albo używa go inny program (np. IIS).");
        Console.Error.WriteLine($"Jeśli aplikacja działa, otwórz {uri}");
        Console.Error.WriteLine($"Inny port ustawisz w polu „Urls” w pliku {file}");
        return Pause(1);
    }

    var info = new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory, "TeacherHelp.exe")) { UseShellExecute = false };
    info.Environment["ASPNETCORE_ENVIRONMENT"] = "Production";
    AddSettings(info, settings, "");

    Console.WriteLine($"Panel nauczyciela: {uri}");
    Console.WriteLine($"Ustawienia i zapisy: {dir}");
    Console.WriteLine("Zamknięcie tego okna kończy pracę serwera.");
    Console.WriteLine();

    Console.CancelKeyPress += (_, e) => e.Cancel = true; // Ctrl+C dostaje też serwer – czekamy, aż sam się zamknie
    using var server = Process.Start(info)!;
    if (Environment.GetEnvironmentVariable("TEACHERHELP_NO_BROWSER") is null) _ = OpenBrowser(server, uri);
    server.WaitForExit();
    return server.ExitCode == 0 ? 0 : Pause(server.ExitCode);
}
catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException or UriFormatException)
{
    Console.Error.WriteLine($"Nie udało się wczytać lub zapisać ustawień {file}: {e.Message}");
    return Pause(1);
}

// { "TeacherHelp": { "PublicUrl": "x" } } → TeacherHelp__PublicUrl=x
static void AddSettings(ProcessStartInfo info, JsonObject node, string prefix)
{
    foreach (var (key, value) in node)
        if (value is JsonObject child) AddSettings(info, child, $"{prefix}{key}__");
        else if (value is not null) info.Environment[prefix + key] = value.ToString();
}

static async Task OpenBrowser(Process server, Uri uri)
{
    for (var i = 0; i < 60 && !server.HasExited; i++)
    {
        if (CanConnect(uri.Port))
        {
            Process.Start(new ProcessStartInfo(uri.ToString()) { UseShellExecute = true });
            return;
        }
        await Task.Delay(500);
    }
}

static string AskPassword()
{
    Console.WriteLine("Pierwsze uruchomienie – ustaw hasło nauczyciela do panelu.");
    while (true)
    {
        var first = ReadHidden("Hasło: ");
        if (first.Length == 0) continue;
        if (first == ReadHidden("Powtórz hasło: ")) return first;
        Console.WriteLine("Hasła są różne – jeszcze raz.");
    }
}

static string ReadHidden(string prompt)
{
    Console.Write(prompt);
    var text = new StringBuilder();
    while (true)
    {
        var key = Console.ReadKey(intercept: true);
        if (key.Key == ConsoleKey.Enter) break;
        if (key.Key == ConsoleKey.Backspace) { if (text.Length > 0) text.Length--; }
        else if (!char.IsControl(key.KeyChar)) text.Append(key.KeyChar);
    }
    Console.WriteLine();
    return text.ToString();
}

static bool CanConnect(int port)
{
    try
    {
        using var client = new TcpClient();
        return client.ConnectAsync("127.0.0.1", port).Wait(1000) && client.Connected;
    }
    catch (AggregateException) { return false; }
}

// Okno uruchomione z menu Start zniknęłoby razem z komunikatem.
static int Pause(int code)
{
    if (!Console.IsInputRedirected)
    {
        Console.WriteLine("Naciśnij dowolny klawisz…");
        Console.ReadKey(intercept: true);
    }
    return code;
}

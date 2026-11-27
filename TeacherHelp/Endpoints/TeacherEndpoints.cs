using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;

namespace TeacherHelp.Endpoints;

/// <summary>Logowanie nauczyciela i informacje o serwerze dla panelu.</summary>
internal static class TeacherEndpoints
{
    /// <summary>Logowanie i wylogowanie (<c>/api/teacher/login</c>, <c>/logout</c>) – jedno hasło nauczyciela z konfiguracji.</summary>
    public static IEndpointRouteBuilder MapTeacherLogin(this IEndpointRouteBuilder teacher, string teacherPassword)
    {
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

        return teacher;
    }

    /// <summary>Sprawdzenie zalogowania i adresy serwera dla uczniów (grupa wymagająca logowania).</summary>
    /// <param name="publicUrl">Adres DNS-owy z konfiguracji (pusty = adresy IP kart sieciowych).</param>
    public static IEndpointRouteBuilder MapTeacherInfo(this IEndpointRouteBuilder secured, string publicUrl)
    {
        secured.MapGet("/me", () => Results.NoContent());

        // Adresy, pod którymi uczniowie widzą ten komputer – panel pokazuje je przy każdej aplikacji
        // (nauczyciel zwykle wchodzi przez localhost, więc sam adres z paska przeglądarki nic nie mówi).
        secured.MapGet("/addresses", (HttpRequest request) =>
        {
            if (publicUrl.Length > 0) return Results.Ok(new[] { publicUrl });
            var port = request.Host.Port is { } p && p != 80 ? $":{p}" : "";
            return Results.Ok(LanAddresses().Select(ip => $"http://{ip}{port}"));
        });

        return secured;
    }

    private static bool PasswordMatches(string given, string expected) =>
        CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(given)), SHA256.HashData(Encoding.UTF8.GetBytes(expected)));

    // Adresy IPv4 aktywnych kart sieciowych, bez pętli zwrotnej i adresów APIPA (169.254.*).
    private static IEnumerable<string> LanAddresses() =>
        NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
            .SelectMany(n => n.GetIPProperties().UnicastAddresses)
            .Select(a => a.Address)
            .Where(a => a.AddressFamily == AddressFamily.InterNetwork && !a.ToString().StartsWith("169.254."))
            .Select(a => a.ToString())
            .Distinct();
}

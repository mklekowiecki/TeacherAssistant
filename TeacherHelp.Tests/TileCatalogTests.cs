using TeacherHelp.Session;

namespace TeacherHelp.Tests;

public sealed class TileCatalogTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("kafelki").FullName;
    // Plik dostarczany z programem, skopiowany obok testów razem z wynikiem buildu aplikacji.
    private static readonly string Shipped = Path.Combine(AppContext.BaseDirectory, TileCatalog.FileName);
    private string Custom => Path.Combine(_dir, TileCatalog.FileName);

    public void Dispose() => Directory.Delete(_dir, true);

    private static string One(string fields) =>
        $$"""{ "grupy": [{ "id": "g", "nazwa": "Grupa" }], "kafelki": [{ "nazwa": "X", {{fields}} }] }""";

    [Fact]
    public void ShippedFileIsValid()
    {
        var result = new TileCatalog(Shipped, Custom).Load();
        Assert.Null(result.Error);
        Assert.Contains(result.List.Tiles, t => t.Address == "#lekcja");
        Assert.Contains(result.List.Tiles, t => t.Address == "https://pistacja.tv/");
        Assert.Contains(result.List.Tiles, t => t.Address == "https://wordwall.net/");
        Assert.Contains(result.List.Tiles, t => t.Address == "https://app.edtool.com/");
        Assert.Contains(result.List.Tiles, t => t.Address == "https://whiteboard.fi/");
        Assert.Contains(result.List.Tiles, t => t.Address == "https://learningapps.org/");
        Assert.Contains(result.List.Tiles, t => t.Address == "https://www.geogebra.org/m/eeQh6mX2");
        Assert.Contains(result.List.Tiles, t => t.Address == "https://phet.colorado.edu/pl");
        Assert.All(result.List.Tiles, t => Assert.InRange(t.Short?.Length ?? 0, 1, 45)); // dwa wiersze na kafelku
    }

    // Własne listy sprzed pola „skrot” działają dalej.
    [Fact]
    public void ShortDescriptionIsOptional()
    {
        Assert.Null(Assert.Single(TileCatalog.Parse(One("\"adres\": \"#lekcja\", \"grupa\": \"g\"")).Tiles).Short);
        Assert.Equal("Krótko", Assert.Single(TileCatalog.Parse(One("\"adres\": \"#lekcja\", \"grupa\": \"g\", \"skrot\": \"Krótko\"")).Tiles).Short);
    }

    [Fact]
    public void CustomFileReplacesShippedAndIsReadAgain()
    {
        var catalog = new TileCatalog(Shipped, Custom);
        File.WriteAllText(Custom, One("\"adres\": \"https://a.pl\", \"grupa\": \"g\", // komentarz\n"));
        Assert.Equal("https://a.pl", Assert.Single(catalog.Load().List.Tiles).Address);
        File.WriteAllText(Custom, One("\"adres\": \"https://b.pl\", \"grupa\": \"g\""));
        Assert.Equal("https://b.pl", Assert.Single(catalog.Load().List.Tiles).Address);
    }

    [Fact]
    public void BrokenCustomFileFallsBackWithMessage()
    {
        File.WriteAllText(Custom, "{\n  \"grupy\": [\n  oops");
        var result = new TileCatalog(Shipped, Custom).Load();
        Assert.Contains("wierszu 3", result.Error);
        Assert.True(result.List.Tiles.Count > 1);
    }

    [Theory]
    [InlineData("#lekcja")]
    [InlineData("zamek-nauczyciel")]
    [InlineData("http://strona.pl/x?y=1")]
    public void AcceptsAddress(string address) =>
        Assert.Single(TileCatalog.Parse(One($"\"adres\": \"{address}\", \"grupa\": \"g\"")).Tiles);

    [Theory]
    [InlineData("\"adres\": \"javascript:alert(1)\", \"grupa\": \"g\"", "adres")]
    [InlineData("\"adres\": \"//strona.pl\", \"grupa\": \"g\"", "adres")]
    [InlineData("\"adres\": \"pistacja.tv\", \"grupa\": \"g\"", "adres")]
    [InlineData("\"grupa\": \"g\"", "adres")]
    [InlineData("\"adres\": \"https://a.pl\", \"grupa\": \"brak\"", "brak")]
    [InlineData("\"adres\": \"https://a.pl\", \"grupa\": \"g\", \"kolor\": \"różowy\"", "kolor")]
    public void RejectsBadTile(string fields, string expected) =>
        Assert.Contains(expected, Assert.Throws<ArgumentException>(() => TileCatalog.Parse(One(fields))).Message);
}

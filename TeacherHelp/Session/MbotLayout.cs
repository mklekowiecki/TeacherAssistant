using System.Text.Json.Serialization;

namespace TeacherHelp.Session;

/// <summary>Miejsce robota: cm, początek w lewym dolnym rogu; kierunek 0° = w prawo, 90° = w górę.</summary>
public sealed record MbotPlace(double X, double Y, double Heading);

/// <summary>Przeszkoda: Kind "rect" (W, H) albo "circle" (R); X, Y to środek.</summary>
public sealed record MbotObstacle(string Kind, double X, double Y, string Color,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? W = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? H = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? R = null);

/// <summary>Linia z taśmy na podłodze; Points to pary [x, y].</summary>
public sealed record MbotLine(IReadOnlyList<double[]> Points, double Width, string Color);

/// <summary>Kolorowe pole na podłodze; X, Y to środek.</summary>
public sealed record MbotZone(double X, double Y, double W, double H, string Color);

/// <summary>
/// Układ wspólnej planszy – ten sam format co plansza ucznia (mbot-arena.js), tylko z wieloma miejscami startowymi:
/// robot nr 1 rusza z Starts[0] itd.
/// </summary>
public sealed record MbotLayout(double W, double H, string QuadMount, IReadOnlyList<MbotObstacle> Obstacles,
    IReadOnlyList<MbotLine> Lines, IReadOnlyList<MbotZone> Zones, IReadOnlyList<MbotPlace> Starts)
{
    public const double MinSize = 40, MaxSize = 1000;
    public const int MaxStarts = 40, MaxItems = 200;

    private static readonly HashSet<string> Colors = ["white", "black", "red", "yellow", "green", "cyan", "blue", "purple"];

    /// <summary>
    /// Zagroda: ściany planszy i kilka przeszkód, kolorowe pola za punkty, roboty dookoła przodem do środka.
    /// Kolory pól są inne niż biała podłoga; sąsiednie pola mają różne kolory.
    /// </summary>
    public static MbotLayout Zagroda { get; } = new(400, 300, "bottom",
        [
            new("rect", 200, 150, "white", W: 60, H: 6), new("rect", 110, 215, "white", W: 6, H: 40),
            new("rect", 290, 85, "white", W: 6, H: 40), new("circle", 120, 90, "white", R: 8), new("circle", 280, 210, "white", R: 8),
        ],
        [],
        [
            new(75, 150, 30, 30, "red"), new(160, 95, 30, 30, "green"), new(240, 95, 30, 30, "yellow"),
            new(325, 150, 30, 30, "blue"), new(240, 205, 30, 30, "red"), new(160, 205, 30, 30, "blue"),
        ],
        [
            new(20, 150, 0), new(380, 150, 180), new(200, 20, 90), new(200, 280, 270),
            new(80, 20, 90), new(320, 280, 270), new(320, 20, 90), new(80, 280, 270),
            new(20, 60, 0), new(380, 240, 180), new(20, 240, 0), new(380, 60, 180),
        ]);

    /// <summary>
    /// Zagroda dla klasy: 5 × 5 m i 28 miejsc na jednej planszy. Cztery takie same ćwiartki (obrót o 90° wokół środka),
    /// więc z każdej strony jedzie się tak samo. Kolejne numery stoją z różnych stron planszy.
    /// </summary>
    public static MbotLayout ZagrodaForClass { get; } = new(500, 500, "bottom",
        [
            new("circle", 250, 250, "white", R: 10), new("rect", 190, 368, "white", W: 50, H: 6), new("rect", 132, 190, "white", W: 6, H: 50),
            new("rect", 310, 132, "white", W: 50, H: 6), new("rect", 368, 310, "white", W: 6, H: 50), new("circle", 420, 420, "white", R: 8),
            new("circle", 80, 420, "white", R: 8), new("circle", 80, 80, "white", R: 8), new("circle", 420, 80, "white", R: 8),
        ],
        [],
        [
            new(250, 420, 30, 30, "red"), new(80, 250, 30, 30, "green"), new(250, 80, 30, 30, "yellow"), new(420, 250, 30, 30, "blue"),
            new(380, 360, 30, 30, "green"), new(140, 380, 30, 30, "yellow"), new(120, 140, 30, 30, "blue"), new(360, 120, 30, 30, "red"),
            new(316, 310, 30, 30, "yellow"), new(190, 316, 30, 30, "blue"), new(184, 190, 30, 30, "red"), new(310, 184, 30, 30, "green"),
            new(190, 415, 30, 30, "green"), new(85, 190, 30, 30, "yellow"), new(310, 85, 30, 30, "blue"), new(415, 310, 30, 30, "red"),
            new(75, 370, 30, 30, "red"), new(130, 75, 30, 30, "green"), new(425, 130, 30, 30, "yellow"), new(370, 425, 30, 30, "blue"),
        ],
        [
            new(250, 20, 90), new(70, 480, 270), new(480, 190, 180), new(20, 130, 0), new(370, 480, 270), new(310, 20, 90), new(20, 430, 0),
            new(480, 250, 180), new(20, 70, 0), new(310, 480, 270), new(370, 20, 90), new(20, 370, 0), new(480, 310, 180), new(70, 20, 90),
            new(250, 480, 270), new(430, 20, 90), new(20, 310, 0), new(480, 370, 180), new(130, 20, 90), new(190, 480, 270), new(480, 70, 180),
            new(20, 250, 0), new(480, 430, 180), new(190, 20, 90), new(130, 480, 270), new(480, 130, 180), new(20, 190, 0), new(430, 480, 270),
        ]);

    /// <summary>Komunikat dla nauczyciela, gdy układ jest niepoprawny; null = w porządku. Nakładanie się elementów sprawdza edytor.</summary>
    public string? Problem()
    {
        if (!Size(W) || !Size(H)) return $"Plansza musi mieć boki od {MinSize} do {MaxSize} cm.";
        if (QuadMount is not ("bottom" or "front")) return "Nieznany montaż czujnika Quad RGB.";
        if (Obstacles is null || Lines is null || Zones is null || Starts is null) return "Niepełny układ planszy.";
        if (Obstacles.Count + Lines.Count + Zones.Count > MaxItems) return $"Na planszy może być najwyżej {MaxItems} elementów.";
        if (Starts.Count is 0 or > MaxStarts) return $"Miejsc startowych musi być od 1 do {MaxStarts}.";
        if (!Starts.All(s => s is not null && Inside(s.X, s.Y) && double.IsFinite(s.Heading))) return "Miejsce startowe jest poza planszą.";
        var ok = Obstacles.All(o => o is not null && Inside(o.X, o.Y) && Color(o.Color) &&
                                    (o.Kind == "circle" ? Length(o.R) : o.Kind == "rect" && Length(o.W) && Length(o.H)))
            && Zones.All(z => z is not null && Inside(z.X, z.Y) && Color(z.Color) && Length(z.W) && Length(z.H))
            && Lines.All(l => l is { Points.Count: >= 2 and <= 500 } && Color(l.Color) && l.Width is > 0 and <= 50 &&
                              l.Points.All(p => p is { Length: 2 } && double.IsFinite(p[0]) && double.IsFinite(p[1])));
        return ok ? null : "Układ planszy ma nieprawidłowy element.";
    }

    private bool Inside(double x, double y) => x >= 0 && x <= W && y >= 0 && y <= H;
    private static bool Size(double v) => v is >= MinSize and <= MaxSize;
    private static bool Length(double? v) => v is > 0 and <= MaxSize;
    private static bool Color(string? c) => c is not null && Colors.Contains(c);
}

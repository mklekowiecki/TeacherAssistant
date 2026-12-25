using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Układ planszy mBot2 i scenariusze nauczyciela.</summary>
public class MbotScenariosTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly MbotScenarios _scenarios;

    public MbotScenariosTests() => _scenarios = new MbotScenarios(_root);

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    [Fact]
    public void Built_in_scenarios_are_correct_and_cannot_be_changed()
    {
        var builtIn = _scenarios.List();

        Assert.Equal([("Zagroda dla klasy", 28), ("Zagroda", 12)], builtIn.Select(s => (s.Name, s.Layout.Starts.Count)));
        Assert.All(builtIn, s => Assert.True(s.BuiltIn));
        Assert.All(builtIn, s => Assert.Null(s.Layout.Problem()));
        Assert.Throws<FormatException>(() => _scenarios.Save(" zagroda ", MbotLayout.Zagroda));
        Assert.False(_scenarios.Delete("Zagroda"));
    }

    [Fact]
    public void Saving_again_replaces_the_scenario_with_the_same_name()
    {
        _scenarios.Save("Ciasna", MbotLayout.Zagroda);
        _scenarios.Save(" ciasna ", MbotLayout.Zagroda with { H = 290 });

        var saved = new MbotScenarios(_root).List();

        Assert.Equal(["Zagroda dla klasy", "Zagroda", "ciasna"], saved.Select(s => s.Name));
        Assert.Equal((290, false), (saved[2].Layout.H, saved[2].BuiltIn));
        Assert.True(_scenarios.Delete("Ciasna"));
        Assert.All(_scenarios.List(), s => Assert.True(s.BuiltIn));
    }

    [Fact]
    public void Bad_scenarios_are_refused()
    {
        Assert.Throws<FormatException>(() => _scenarios.Save("  ", MbotLayout.Zagroda));
        Assert.Throws<FormatException>(() => _scenarios.Save("Bez planszy", null));
        Assert.Throws<FormatException>(() => _scenarios.Save("Zła", MbotLayout.Zagroda with { Starts = [] }));
        Assert.All(_scenarios.List(), s => Assert.True(s.BuiltIn));
    }

    public static TheoryData<MbotLayout> BadLayouts => new()
    {
        MbotLayout.Zagroda with { H = double.NaN },
        MbotLayout.Zagroda with { QuadMount = "obok" },
        MbotLayout.Zagroda with { Starts = null! },
        MbotLayout.Zagroda with { Starts = [new(500, 10, 0)] },
        MbotLayout.Zagroda with { Starts = [new(20, 10, double.PositiveInfinity)] },
        MbotLayout.Zagroda with { Obstacles = [new("rect", 50, 50, "white", W: 10)] },
        MbotLayout.Zagroda with { Obstacles = [new("circle", 50, 50, "różowy", R: 10)] },
        MbotLayout.Zagroda with { Obstacles = [new("trójkąt", 50, 50, "white", W: 10, H: 10, R: 10)] },
        MbotLayout.Zagroda with { Zones = [new(50, 50, -5, 10, "red")] },
        MbotLayout.Zagroda with { Lines = [new([[10, 10], [20]], 2, "black")] },
        MbotLayout.Zagroda with { Lines = [new([[10, 10]], 2, "black")] },
    };

    [Theory]
    [MemberData(nameof(BadLayouts))]
    public void Bad_layout_has_a_message(MbotLayout layout) => Assert.NotNull(layout.Problem());
}

using TeacherHelp.Session;

namespace TeacherHelp.Tests;

public class BellScheduleStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    [Fact]
    public void Starts_with_default_schedule_and_monitor_settings()
    {
        var store = new BellScheduleStore(_root);

        var lessons = store.Schedule().Lessons;
        Assert.Equal(9, lessons.Count);
        Assert.Equal(new BellLesson("08:00", "08:45"), lessons[0]);
        Assert.Equal(new BellLesson("08:55", "09:40"), lessons[1]);
        Assert.Equal(DoorMonitorSettings.Default, store.Monitor());
    }

    [Fact]
    public void Saved_schedule_and_monitor_settings_survive_restart()
    {
        var store = new BellScheduleStore(_root);
        store.SaveSchedule(new BellSchedule([new("8:00", "8:45"), new("09:00", "09:45")]));
        store.SaveMonitor(new DoorMonitorSettings(3, 2, "kuranty", 0.4));

        var again = new BellScheduleStore(_root);
        Assert.Equal([new("08:00", "08:45"), new("09:00", "09:45")], again.Schedule().Lessons);
        Assert.Equal(new DoorMonitorSettings(3, 2, "kuranty", 0.4), again.Monitor());
    }

    [Theory]
    [InlineData("08:00", "07:59")]
    [InlineData("8", "09:00")]
    [InlineData("25:00", "26:00")]
    public void Invalid_lesson_is_rejected(string start, string end)
    {
        var store = new BellScheduleStore(_root);
        Assert.Throws<ArgumentException>(() => store.SaveSchedule(new BellSchedule([new(start, end)])));
        Assert.Equal(9, store.Schedule().Lessons.Count);
    }

    [Fact]
    public void Overlapping_or_empty_schedule_is_rejected()
    {
        var store = new BellScheduleStore(_root);
        Assert.Throws<ArgumentException>(() => store.SaveSchedule(new BellSchedule([])));
        Assert.Throws<ArgumentException>(() => store.SaveSchedule(new BellSchedule([new("08:00", "08:45"), new("08:30", "09:15")])));
    }

    [Theory]
    [InlineData(0, 5, "gong", 0.5)]
    [InlineData(31, 5, "gong", 0.5)]
    [InlineData(1, 0, "gong", 0.5)]
    [InlineData(1, 5, "trabka", 0.5)]
    [InlineData(1, 5, "gong", 1.5)]
    public void Invalid_monitor_settings_are_rejected(int idle, int warn, string sound, double volume)
    {
        var store = new BellScheduleStore(_root);
        Assert.Throws<ArgumentException>(() => store.SaveMonitor(new DoorMonitorSettings(idle, warn, sound, volume)));
        Assert.Equal(DoorMonitorSettings.Default, store.Monitor());
    }
}

using System.Globalization;
using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Zegar z ustawianą godziną lokalną (strefa UTC).</summary>
internal sealed class LocalClock(string now) : TimeProvider
{
    public string Now { get; set; } = now;
    public override DateTimeOffset GetUtcNow() => new(DateTime.Parse(Now, CultureInfo.InvariantCulture), TimeSpan.Zero);
    public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
}

/// <summary>Sesje zamka (klasa + data + lekcja) i ich historia. Domyślny plan: lekcja 1 8:00–8:45, 2 8:55–9:40, 3 9:50–10:35…</summary>
public class DoorSessionTests : IDisposable
{
    private const string PanelId = "0123456789abcdef0123456789abcdef";
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly LocalClock _clock = new("2026-12-07 09:47"); // poniedziałek, przerwa przed lekcją 3
    private readonly TestRooms _rooms;
    private readonly DoorLockService _doors;
    private readonly SchoolClass _a;
    private readonly SchoolClass _b;

    public DoorSessionTests()
    {
        _rooms = new TestRooms(_root);
        _doors = NewService();
        _doors.Connect("c1", PanelId);
        _a = _rooms.Room.Classes.Save(null, "4a", ["Anna Żak", "Jan Kowalski", "Ola Lis"])!;
        _b = _rooms.Room.Classes.Save(null, "5b", ["Ewa Nowak"])!;
    }

    public void Dispose()
    {
        _rooms.Dispose();
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private DoorLockService NewService() => new(_root, _rooms.Registry, _clock);
    private DoorPanelDashboard Panel => _doors.Dashboard().Panels.Single();
    private void Enter(SchoolClass cls, int index) => Assert.Equal(DoorEnterStatus.Ok, _doors.Enter(PanelId, cls.Students[index].Id));

    [Theory]
    [InlineData("2026-12-07 07:30", 1)]
    [InlineData("2026-12-07 08:44", 1)]
    [InlineData("2026-12-07 08:45", 2)] // przerwa – następna lekcja
    [InlineData("2026-12-07 09:47", 3)]
    [InlineData("2026-12-07 18:00", null)]
    [InlineData("2026-12-12 10:00", null)] // sobota
    public void Lesson_number_comes_from_bell_schedule(string now, int? lesson) =>
        Assert.Equal(lesson, DoorLockService.LessonAt(DateTime.Parse(now, CultureInfo.InvariantCulture), BellScheduleStore.DefaultSchedule()));

    [Fact]
    public void Reopening_in_the_same_lesson_resumes_the_session_even_after_another_class()
    {
        _doors.Open(PanelId, _a.Id);
        Enter(_a, 0);
        _doors.Close(PanelId);
        Assert.Equal(_a.Id, Panel.LastClassId);

        _clock.Now = "2026-12-07 10:00";
        _doors.Open(PanelId, _b.Id); // pomyłka
        _doors.Open(PanelId, _a.Id);
        Assert.Equal(["Anna Żak"], Panel.Present.Select(s => s.Name));
        Assert.Equal(3, Panel.Lesson);
        Assert.Equal("4a", Assert.Single(_doors.Sessions(_rooms.Room.Code)).ClassName); // pusta sesja 5b nie trafia do historii
    }

    [Fact]
    public void Open_door_keeps_the_session_after_the_bell_but_reopening_starts_a_new_one()
    {
        _doors.Open(PanelId, _a.Id);
        Enter(_a, 0);
        _clock.Now = "2026-12-07 10:50"; // lekcja 4
        Enter(_a, 1);
        _doors.Open(PanelId, _a.Id); // już otwarte – bez zmian
        Assert.Equal(2, Panel.Present.Count);

        _doors.Close(PanelId);
        _doors.Open(PanelId, _a.Id);
        Assert.Empty(Panel.Present);
        Enter(_a, 2);
        Assert.Equal([4, 3], _doors.Sessions(_rooms.Room.Code).Select(s => s.Lesson));
    }

    [Fact]
    public void Sessions_outside_lessons_are_one_per_day()
    {
        _clock.Now = "2026-12-12 10:00";
        _doors.Open(PanelId, _a.Id);
        Enter(_a, 0);
        _doors.Close(PanelId);
        _clock.Now = "2026-12-12 15:00";
        _doors.Open(PanelId, _a.Id);
        Assert.Single(Panel.Present);
        Assert.Null(Panel.Lesson);
    }

    [Fact]
    public void Date_change_closes_the_door_and_keeps_history()
    {
        _doors.Open(PanelId, _a.Id);
        Enter(_a, 0);
        var changed = 0;
        _doors.PanelChanged += _ => changed++;
        _clock.Now = "2026-12-08 07:50";
        Assert.Equal(DoorEnterStatus.Closed, _doors.Enter(PanelId, _a.Students[1].Id));
        Assert.Equal(1, changed);
        Assert.Null(Panel.ClassId);

        _doors.Open(PanelId, _a.Id);
        Assert.Empty(Panel.Present);
        Assert.Equal(1, Assert.Single(_doors.Sessions(_rooms.Room.Code)).Present);
    }

    [Fact]
    public void History_keeps_the_roster_of_the_day_and_allows_corrections()
    {
        _doors.Open(PanelId, _a.Id);
        Enter(_a, 0);
        _doors.Close(PanelId);
        var id = _doors.Sessions(_rooms.Room.Code).Single().Id;
        _rooms.Room.Classes.Save(_a.Id, "4a", ["Anna Żak"]);

        var restarted = NewService();
        Assert.Equal(["Kowalski Jan", "Lis Ola"], restarted.Session(id)!.Absent.Select(s => s.SurnameFirst));
        Assert.True(restarted.SetPresent(id, _a.Students[1].Id, true));
        Assert.False(restarted.SetPresent(id, _a.Students[1].Id, true));
        Assert.False(restarted.SetPresent(id, "obcy", true));
        Assert.Equal(["Kowalski Jan", "Żak Anna"], NewService().Session(id)!.Present.Select(s => s.SurnameFirst));
        Assert.True(restarted.SetPresent(id, _a.Students[1].Id, false));

        Assert.True(_rooms.Room.Classes.Delete(_a.Id));
        Assert.NotNull(restarted.Session(id));
        Assert.Equal(DoorSessionDelete.Ok, restarted.DeleteSession(id));
        Assert.Empty(NewService().Sessions(_rooms.Room.Code));
    }

    [Fact]
    public void Open_session_cannot_be_deleted_and_correction_refreshes_the_panel()
    {
        _doors.Open(PanelId, _a.Id);
        Enter(_a, 0);
        var id = _doors.Sessions(_rooms.Room.Code).Single().Id;
        Assert.Equal(DoorSessionDelete.Open, _doors.DeleteSession(id));
        _doors.SetPresent(id, _a.Students[1].Id, true);
        Assert.Equal(2, Panel.Present.Count);
        Assert.Single(_doors.PanelView(PanelId)!.Waiting);
    }

    [Fact]
    public void School_year_history_is_removed_on_31_august()
    {
        _doors.Open(PanelId, _a.Id);
        Enter(_a, 0);
        _clock.Now = "2027-08-30 12:00";
        _doors.Maintain();
        Assert.Single(_doors.Sessions(_rooms.Room.Code));
        _clock.Now = "2027-08-31 00:01";
        _doors.Maintain();
        Assert.Empty(_doors.Sessions(_rooms.Room.Code));
        Assert.Empty(Directory.GetFiles(Path.Combine(_root, "sesje")));
    }
}

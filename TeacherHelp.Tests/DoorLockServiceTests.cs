using TeacherHelp.Session;

namespace TeacherHelp.Tests;

public class DoorLockServiceTests : IDisposable
{
    private const string PanelId = "0123456789abcdef0123456789abcdef";
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private static DoorClass AddClass(DoorLockService doors, params string[] students) =>
        doors.SaveClass(null, "4a", students, DoorSettings.Default)!;

    [Fact]
    public void New_panel_is_registered_closed_with_next_free_name()
    {
        var doors = new DoorLockService(_root);
        var view = doors.Connect("c1", PanelId)!;

        Assert.Equal("Panel 1", view.Name);
        Assert.Equal("0123", view.Code);
        Assert.False(view.Open);
        Assert.True(doors.Dashboard().Panels.Single().Online);
        Assert.Null(doors.Connect("c2", "nie-hex"));

        doors.Disconnect("c1");
        Assert.False(doors.Dashboard().Panels.Single().Online);
    }

    [Fact]
    public void Deleted_online_panel_comes_back_reset_and_offline_one_returns_on_reconnect()
    {
        var doors = new DoorLockService(_root);
        var cls = AddClass(doors, "Anna Nowak");
        doors.Connect("c1", PanelId);
        doors.RenamePanel(PanelId, "Sala 12");
        doors.Open(PanelId, cls.Id);
        doors.SetMessage(PanelId, "Witajcie");

        // Tablet w sieci: po usunięciu od razu wraca na listę jako nowy, zamknięty „Panel N”.
        Assert.True(doors.DeletePanel(PanelId));
        var panel = doors.Dashboard().Panels.Single();
        Assert.Equal(PanelId, panel.Id);
        Assert.Equal("Panel 1", panel.Name);
        Assert.True(panel.Online);
        Assert.Null(panel.ClassId);
        Assert.Null(panel.Message);
        Assert.Equal(PanelId, doors.PanelOf("c1"));

        // Rozłączony: znika z listy, ale wraca, gdy tablet znów się połączy.
        doors.Disconnect("c1");
        Assert.True(doors.DeletePanel(PanelId));
        Assert.Empty(doors.Dashboard().Panels);
        Assert.Equal("Panel 1", doors.Connect("c2", PanelId)!.Name);
        Assert.Single(doors.Dashboard().Panels);
    }

    [Fact]
    public void Student_enters_once_and_leaves_absent_list()
    {
        var doors = new DoorLockService(_root);
        doors.Connect("c1", PanelId);
        var cls = AddClass(doors, "Anna Nowak", "Jan Kowalski");
        var ania = cls.Students.Single(s => s.Name == "Anna Nowak").Id;

        Assert.Equal(DoorEnterStatus.Closed, doors.Enter(PanelId, ania));
        Assert.True(doors.Open(PanelId, cls.Id));
        Assert.Equal(["Anna N.", "Jan K."], doors.PanelView(PanelId)!.Waiting.Select(s => s.Label));

        string? entered = null;
        doors.Entered += (_, label) => entered = label;
        Assert.Equal(DoorEnterStatus.Ok, doors.Enter(PanelId, ania));
        Assert.Equal("Anna N.", entered);
        Assert.Equal(DoorEnterStatus.AlreadyIn, doors.Enter(PanelId, ania));
        Assert.Equal(DoorEnterStatus.UnknownStudent, doors.Enter(PanelId, "obcy"));

        var panel = doors.Dashboard().Panels.Single();
        Assert.Equal(["Anna Nowak"], panel.Present.Select(p => p.Name));
        Assert.Equal(["Jan Kowalski"], panel.Absent.Select(p => p.Name));
        Assert.Equal(["Jan K."], doors.PanelView(PanelId)!.Waiting.Select(s => s.Label));
    }

    [Fact]
    public void Attendance_survives_restart_and_reopen_starts_from_zero()
    {
        var doors = new DoorLockService(_root);
        doors.Connect("c1", PanelId);
        var cls = AddClass(doors, "Anna Nowak");
        doors.Open(PanelId, cls.Id);
        doors.Enter(PanelId, cls.Students[0].Id);

        var restarted = new DoorLockService(_root);
        Assert.Single(restarted.Dashboard().Panels.Single().Present);
        Assert.False(restarted.Dashboard().Panels.Single().Online);

        restarted.Open(PanelId, cls.Id);
        Assert.Empty(restarted.Dashboard().Panels.Single().Present);
        restarted.Close(PanelId);
        Assert.False(restarted.PanelView(PanelId)!.Open);
    }

    [Fact]
    public void Editing_class_keeps_ids_of_remaining_students_and_drops_removed_from_attendance()
    {
        var doors = new DoorLockService(_root);
        doors.Connect("c1", PanelId);
        var cls = AddClass(doors, "Anna Nowak", "Jan Kowalski");
        doors.Open(PanelId, cls.Id);
        foreach (var s in cls.Students) doors.Enter(PanelId, s.Id);

        var edited = doors.SaveClass(cls.Id, "4a", ["  anna   nowak ", "Ola Wiśniewska"], DoorSettings.Default)!;
        Assert.Equal(cls.Students[0].Id, edited.Students[0].Id);
        var panel = doors.Dashboard().Panels.Single();
        Assert.Equal([cls.Students[0].Id], panel.Present.Select(p => p.Id));
        Assert.Equal(["Ola Wiśniewska"], panel.Absent.Select(p => p.Name));
    }

    [Fact]
    public void Attempts_and_returns_are_reported_only_while_open()
    {
        var doors = new DoorLockService(_root);
        doors.Connect("c1", PanelId);
        var cls = AddClass(doors, "Anna Nowak");
        var attempts = new List<(bool Ok, string Text)>();
        var returns = 0;
        doors.Attempted += (_, ok, text) => attempts.Add((ok, text));
        doors.Returned += _ => returns++;

        Assert.False(doors.Attempt(PanelId, false, "2 + 2 = 5"));
        Assert.False(doors.Return(PanelId));

        doors.Open(PanelId, cls.Id);
        Assert.True(doors.Attempt(PanelId, false, "  2 +  2 = 5 "));
        Assert.True(doors.Attempt(PanelId, true, new string('x', 200)));
        Assert.True(doors.Return(PanelId));

        Assert.Equal((false, "2 + 2 = 5"), attempts[0]);
        Assert.Equal(DoorLockService.MaxAttemptLength, attempts[1].Text.Length);
        Assert.Equal(1, returns);
        Assert.Empty(doors.Dashboard().Panels.Single().Present); // powrót nie zmienia obecności
    }

    [Fact]
    public void Current_task_is_shown_while_open_and_cleared_on_close()
    {
        var doors = new DoorLockService(_root);
        doors.Connect("c1", PanelId);
        var cls = AddClass(doors, "Anna Nowak");
        DoorTask? shown = null;
        doors.TaskShown += (_, task) => shown = task;

        Assert.False(doors.ShowTask(PanelId, "2 + 2 = ?", "4"));
        doors.Open(PanelId, cls.Id);
        Assert.True(doors.ShowTask(PanelId, " 4 cm  2 mm = ? mm", "42"));
        Assert.Equal(new DoorTask("4 cm 2 mm = ? mm", "42"), shown);
        Assert.Equal(shown, doors.Dashboard().Panels.Single().Task);

        doors.Close(PanelId);
        doors.Open(PanelId, cls.Id);
        Assert.Null(doors.Dashboard().Panels.Single().Task); // nowe otwarcie – czekamy na nowe zadanie z panelu
    }

    [Fact]
    public void New_task_can_be_requested_only_for_open_panel()
    {
        var doors = new DoorLockService(_root);
        doors.Connect("c1", PanelId);
        var cls = AddClass(doors, "Anna Nowak");
        var requested = new List<string>();
        doors.NewTaskRequested += requested.Add;

        Assert.False(doors.NewTask(PanelId));
        Assert.False(doors.NewTask("nieznany"));
        doors.Open(PanelId, cls.Id);
        Assert.True(doors.NewTask(PanelId));
        Assert.Equal([PanelId], requested);
    }

    [Fact]
    public void Message_stays_through_open_close_and_restart_until_cleared()
    {
        var doors = new DoorLockService(_root);
        doors.Connect("c1", PanelId);
        var cls = AddClass(doors, "Anna Nowak");
        var changed = 0;
        doors.PanelChanged += _ => changed++;

        Assert.True(doors.SetMessage(PanelId, "  Dzisiaj   mamy Dzień Matki!  "));
        Assert.Equal(1, changed);
        Assert.Equal("Dzisiaj mamy Dzień Matki!", doors.PanelView(PanelId)!.Message);
        Assert.Equal("Dzisiaj mamy Dzień Matki!", doors.Dashboard().Panels.Single().Message);

        // Otwarcie i zamknięcie wejścia nie kasują komunikatu (przy otwartym panel go tylko chowa).
        doors.Open(PanelId, cls.Id);
        Assert.Equal("Dzisiaj mamy Dzień Matki!", doors.PanelView(PanelId)!.Message);
        Assert.Equal("Dzisiaj mamy Dzień Matki!", doors.Dashboard().Panels.Single().Message);
        doors.Close(PanelId);
        doors.DeleteClass(cls.Id);

        var restarted = new DoorLockService(_root);
        Assert.Equal("Dzisiaj mamy Dzień Matki!", restarted.Connect("c2", PanelId)!.Message);

        Assert.True(restarted.SetMessage(PanelId, "   "));
        Assert.Null(restarted.PanelView(PanelId)!.Message);
        Assert.False(restarted.SetMessage("ffffffffffffffffffffffffffffffff", "x"));
    }

    [Fact]
    public void Message_keeps_lines_and_rejects_too_long_or_too_many_lines()
    {
        Assert.Equal("Klasa 6b\nlekcja w auli", DoorLockService.CleanMessage("Klasa 6b\r\n\r\n  lekcja  w auli \n"));
        Assert.Null(DoorLockService.CleanMessage(null));
        Assert.Throws<ArgumentException>(() => DoorLockService.CleanMessage("1\n2\n3\n4\n5"));
        Assert.Throws<ArgumentException>(() => DoorLockService.CleanMessage(new string('a', DoorLockService.MaxMessageLength + 1)));
        Assert.NotNull(DoorLockService.CleanMessage(new string('a', DoorLockService.MaxMessageLength)));

        var doors = new DoorLockService(_root);
        doors.Connect("c1", PanelId);
        doors.SetMessage(PanelId, "Dzień Matki");
        Assert.Throws<ArgumentException>(() => doors.SetMessage(PanelId, new string('a', 500)));
        Assert.Equal("Dzień Matki", doors.PanelView(PanelId)!.Message);
    }

    [Fact]
    public void Deleting_open_class_closes_the_door()
    {
        var doors = new DoorLockService(_root);
        doors.Connect("c1", PanelId);
        var cls = AddClass(doors, "Anna Nowak");
        doors.Open(PanelId, cls.Id);

        Assert.True(doors.DeleteClass(cls.Id));
        Assert.False(doors.PanelView(PanelId)!.Open);
    }

    [Fact]
    public void Invalid_settings_are_rejected()
    {
        var doors = new DoorLockService(_root);
        Assert.Throws<ArgumentException>(() => doors.SaveClass(null, "4a", [], new DoorSettings([], 100, false, false)));
        Assert.Throws<ArgumentException>(() => doors.SaveClass(null, "4a", [], new DoorSettings(["add"], 5, false, false)));
        Assert.Throws<ArgumentException>(() => doors.SaveClass(null, " ", [], DoorSettings.Default));
        var saved = doors.SaveClass(null, "4a", [], new DoorSettings(["time", "nieznany", "add"], 20, true, true))!;
        Assert.Equal(["add", "time"], saved.Settings.Topics);
    }

    [Fact]
    public void Labels_are_extended_until_unique()
    {
        var students = new List<DoorStudent>
        {
            new("1", "Anna Kowalska"), new("2", "Anna Krawczyk"), new("3", "Jan Nowak"), new("4", "Ola"),
            new("5", "Piotr Lis"), new("6", "Piotr Lis"), new("7", "Jan Maria Wójcik"),
        };
        var labels = DoorLockService.Labels(students);
        Assert.Equal("Anna Ko.", labels["1"]);
        Assert.Equal("Anna Kr.", labels["2"]);
        Assert.Equal("Jan N.", labels["3"]);
        Assert.Equal("Ola", labels["4"]);
        Assert.Equal("Piotr Lis", labels["5"]);
        Assert.Equal("Piotr Lis (2)", labels["6"]);
        Assert.Equal("Jan W.", labels["7"]);
    }
}

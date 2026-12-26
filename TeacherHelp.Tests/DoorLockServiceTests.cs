using TeacherHelp.Session;

namespace TeacherHelp.Tests;

public class DoorLockServiceTests : IDisposable
{
    private const string PanelId = "0123456789abcdef0123456789abcdef";
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));

    private readonly TestRooms _rooms;

    public DoorLockServiceTests() => _rooms = new TestRooms(_root);

    public void Dispose()
    {
        _rooms.Dispose();
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private SchoolClass AddClass(params string[] students) => _rooms.Class("4a", students);

    [Fact]
    public void New_panel_is_registered_closed_with_next_free_name()
    {
        var doors = new DoorLockService(_root, _rooms.Registry);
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
        var doors = new DoorLockService(_root, _rooms.Registry);
        var cls = AddClass("Anna Nowak");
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
        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);
        var cls = AddClass("Anna Nowak", "Jan Kowalski");
        var ania = cls.Students.Single(s => s.Name == "Anna Nowak").Id;

        Assert.Equal(DoorEnterStatus.Closed, doors.Enter(PanelId, ania));
        Assert.Equal(DoorOpenStatus.Ok, doors.Open(PanelId, cls.Id));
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
    public void Absent_list_is_surname_first_and_sorted_by_surname()
    {
        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);
        var cls = AddClass("Adam Żak", "Zofia Nowak", "Anna Nowakowska", "Jan Maria Kowalski", "Ola", "Ewa Łoś", "Adam Nowak", "Piotr Lis");
        doors.Open(PanelId, cls.Id);
        doors.Enter(PanelId, cls.Students.Single(s => s.Name == "Piotr Lis").Id);

        Assert.Equal(["Kowalski Jan Maria", "Łoś Ewa", "Nowak Adam", "Nowak Zofia", "Nowakowska Anna", "Ola", "Żak Adam"],
            doors.Dashboard().Panels.Single().Absent.Select(s => s.SurnameFirst));
    }

    [Fact]
    public void Attendance_survives_restart_and_close()
    {
        var clock = new LocalClock("2026-12-07 09:10");
        var doors = new DoorLockService(_root, _rooms.Registry, clock);
        doors.Connect("c1", PanelId);
        var cls = AddClass("Anna Nowak");
        doors.Open(PanelId, cls.Id);
        doors.Enter(PanelId, cls.Students[0].Id);

        var restarted = new DoorLockService(_root, _rooms.Registry, clock);
        Assert.Single(restarted.Dashboard().Panels.Single().Present);
        Assert.False(restarted.Dashboard().Panels.Single().Online);

        restarted.Close(PanelId);
        Assert.False(restarted.PanelView(PanelId)!.Open);
        restarted.Open(PanelId, cls.Id);
        Assert.Single(restarted.Dashboard().Panels.Single().Present);
    }

    [Fact]
    public void Editing_class_keeps_ids_of_remaining_students_and_drops_removed_from_attendance()
    {
        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);
        var cls = AddClass("Anna Nowak", "Jan Kowalski");
        doors.Open(PanelId, cls.Id);
        foreach (var s in cls.Students) doors.Enter(PanelId, s.Id);

        var edited = _rooms.Room.Classes.Save(cls.Id, "4a", ["  anna   nowak ", "Ola Wiśniewska"])!;
        Assert.Equal(cls.Students[0].Id, edited.Students[0].Id);
        var panel = doors.Dashboard().Panels.Single();
        Assert.Equal([cls.Students[0].Id], panel.Present.Select(p => p.Id));
        Assert.Equal(["Ola Wiśniewska"], panel.Absent.Select(p => p.Name));
    }

    [Fact]
    public void Attempts_and_returns_are_reported_only_while_open()
    {
        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);
        var cls = AddClass("Anna Nowak");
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
        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);
        var cls = AddClass("Anna Nowak");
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
        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);
        var cls = AddClass("Anna Nowak");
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
        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);
        var cls = AddClass("Anna Nowak");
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
        _rooms.Room.Classes.Delete(cls.Id);

        var restarted = new DoorLockService(_root, _rooms.Registry);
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

        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);
        doors.SetMessage(PanelId, "Dzień Matki");
        Assert.Throws<ArgumentException>(() => doors.SetMessage(PanelId, new string('a', 500)));
        Assert.Equal("Dzień Matki", doors.PanelView(PanelId)!.Message);
    }

    private static readonly byte[] Png = [0x89, (byte)'P', (byte)'N', (byte)'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];
    private static readonly byte[] Jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3];

    private string ImagesDir => Path.Combine(_root, "obrazki");

    [Fact]
    public void Notice_with_title_text_and_image_is_set_and_cleared_as_a_whole()
    {
        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);

        Assert.True(doors.SetMessage(PanelId, " Dzień  Matki \n\n z 4a", "Apel o 10:00", new DoorImageUpload(Png), false));
        var view = doors.PanelView(PanelId)!;
        Assert.Equal("Dzień Matki\nz 4a", view.Title);
        Assert.Equal("Apel o 10:00", view.Message);
        Assert.Matches($"^{PanelId}-[0-9a-f]{{32}}\\.png$", view.Image);
        Assert.Equal(view.Image, doors.Dashboard().Panels.Single().Image);
        var stored = doors.Image(view.Image)!.Value;
        Assert.Equal("image/png", stored.ContentType);
        Assert.Equal(Png, File.ReadAllBytes(stored.Path));

        // Zmiana tekstu z keepImage – ten sam obrazek; bez keepImage – obrazek znika razem z plikiem.
        Assert.True(doors.SetMessage(PanelId, null, "Apel o 11:00", null, true));
        Assert.Equal(view.Image, doors.PanelView(PanelId)!.Image);
        Assert.Null(doors.PanelView(PanelId)!.Title);
        Assert.True(doors.SetMessage(PanelId, "Tytuł", null, null, false));
        Assert.Null(doors.PanelView(PanelId)!.Image);
        Assert.Null(doors.Image(view.Image));
        Assert.Empty(Directory.GetFiles(ImagesDir));

        // Sam obrazek też jest komunikatem; nowy obrazek dostaje nową nazwę, a stary plik znika.
        doors.SetMessage(PanelId, null, null, new DoorImageUpload(Png), false);
        var first = doors.PanelView(PanelId)!.Image;
        doors.SetMessage(PanelId, null, null, new DoorImageUpload(Jpeg), true);
        var second = doors.PanelView(PanelId)!.Image!;
        Assert.NotEqual(first, second);
        Assert.EndsWith(".jpg", second);
        Assert.Equal([second], Directory.GetFiles(ImagesDir).Select(Path.GetFileName));

        // Po restarcie obrazek zostaje; wszystko puste kasuje komunikat.
        var restarted = new DoorLockService(_root, _rooms.Registry);
        Assert.Equal(second, restarted.PanelView(PanelId)!.Image);
        Assert.True(restarted.SetMessage(PanelId, " ", "", null, false));
        var cleared = restarted.PanelView(PanelId)!;
        Assert.Null(cleared.Title ?? cleared.Message ?? cleared.Image);
        Assert.Empty(Directory.GetFiles(ImagesDir));
    }

    [Fact]
    public void Notice_rejects_bad_image_or_title_and_keeps_the_old_one()
    {
        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);
        doors.SetMessage(PanelId, "Stary", null, new DoorImageUpload(Png), false);
        var image = doors.PanelView(PanelId)!.Image;

        Assert.Throws<ArgumentException>(() => doors.SetMessage(PanelId, null, null, new DoorImageUpload("<html>"u8.ToArray()), false));
        Assert.Throws<ArgumentException>(() => doors.SetMessage(PanelId, "1\n2\n3\n4", null, null, false));
        Assert.Throws<ArgumentException>(() => doors.SetMessage(PanelId, new string('a', DoorLockService.MaxTitleLength + 1), null, null, false));
        var big = new byte[DoorLockService.MaxImageBytes + 1];
        Png.CopyTo(big, 0);
        Assert.Throws<ArgumentException>(() => doors.SetMessage(PanelId, null, null, new DoorImageUpload(big), false));
        Assert.Equal(("Stary", image), (doors.PanelView(PanelId)!.Title, doors.PanelView(PanelId)!.Image));

        // Nieznany panel – nowy plik nie zostaje na dysku.
        Assert.False(doors.SetMessage("ffffffffffffffffffffffffffffffff", null, null, new DoorImageUpload(Png), false));
        Assert.Single(Directory.GetFiles(ImagesDir));
        Assert.Null(doors.Image("cudzy.png"));
        Assert.Null(doors.Image("..\\panele.json"));
    }

    [Fact]
    public void Deleting_panel_removes_its_image_and_orphans_are_cleaned_on_start()
    {
        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);
        doors.SetMessage(PanelId, null, null, new DoorImageUpload(Png), false);
        File.WriteAllBytes(Path.Combine(ImagesDir, "sierota.png"), Png);

        _ = new DoorLockService(_root, _rooms.Registry);
        Assert.Single(Directory.GetFiles(ImagesDir));

        doors.DeletePanel(PanelId);
        Assert.Empty(Directory.GetFiles(ImagesDir));
    }

    [Fact]
    public void Deleting_open_class_closes_the_door()
    {
        var doors = new DoorLockService(_root, _rooms.Registry);
        doors.Connect("c1", PanelId);
        var cls = AddClass("Anna Nowak");
        doors.Open(PanelId, cls.Id);

        Assert.True(_rooms.Room.Classes.Delete(cls.Id));
        Assert.False(doors.PanelView(PanelId)!.Open);
    }

    [Fact]
    public void Invalid_settings_are_rejected()
    {
        var doors = new DoorLockService(_root, _rooms.Registry);
        var cls = AddClass();
        Assert.Throws<ArgumentException>(() => doors.SetSettings(cls.Id, new DoorSettings([], 100, false, false)));
        Assert.Throws<ArgumentException>(() => doors.SetSettings(cls.Id, new DoorSettings(["add"], 5, false, false)));
        Assert.Equal(DoorSettings.Default, doors.SettingsOf(cls.Id));
        Assert.Equal(["add", "time"], doors.SetSettings(cls.Id, new DoorSettings(["time", "nieznany", "add"], 20, true, true))!.Topics);
        Assert.Null(doors.SetSettings("obca", DoorSettings.Default));
    }

    [Fact]
    public void Labels_are_extended_until_unique()
    {
        var students = new List<ClassStudent>
        {
            new("1", "Anna Kowalska"), new("2", "Anna Krawczyk"), new("3", "Jan Nowak"), new("4", "Ola"),
            new("5", "Piotr Lis"), new("6", "Piotr Lis"), new("7", "Jan Maria Wójcik"),
        };
        var labels = StudentNames.Labels(students);
        Assert.Equal("Anna Ko.", labels["1"]);
        Assert.Equal("Anna Kr.", labels["2"]);
        Assert.Equal("Jan N.", labels["3"]);
        Assert.Equal("Ola", labels["4"]);
        Assert.Equal("Piotr Lis", labels["5"]);
        Assert.Equal("Piotr Lis (2)", labels["6"]);
        Assert.Equal("Jan W.", labels["7"]);
    }

    // ---------- Kara za zbyt szybkie zgadywanie ----------

    private const int Fast = 1_000;  // szybciej niż FastAttemptMs – zgadywanie
    private const int Slow = 8_000;  // po namyśle – niewiedza, nie zgadywanie

    private (DoorLockService Doors, ManualClock Clock, SchoolClass Class) OpenDoor()
    {
        var clock = new ManualClock { Now = new DateTimeOffset(2026, 12, 16, 8, 0, 0, TimeSpan.Zero) };
        var doors = new DoorLockService(_root, _rooms.Registry, clock);
        doors.Connect("c1", PanelId);
        var cls = AddClass("Anna Nowak", "Tomek Lis");
        doors.Open(PanelId, cls.Id);
        return (doors, clock, cls);
    }

    [Theory]
    [InlineData(1, 0)]
    [InlineData(2, 5)]
    [InlineData(3, 10)]
    [InlineData(4, 20)]
    [InlineData(5, 40)]
    [InlineData(6, 60)]
    [InlineData(20, 60)]
    public void Penalty_grows_step_by_step_up_to_the_limit(int strikes, int seconds) =>
        Assert.Equal(seconds, DoorLockService.LockSecondsFor(strikes));

    [Fact]
    public void Slow_wrong_answers_are_never_punished()
    {
        var (doors, clock, _) = OpenDoor();
        for (var i = 0; i < 10; i++)
        {
            var result = doors.Attempt(PanelId, false, "15% z 80 = 11", Slow)!;
            Assert.Equal(new DoorAttemptResult(false, 0, 0), result);
            clock.Now += TimeSpan.FromSeconds(10);
        }
        Assert.Equal(0, doors.Dashboard().Panels.Single().LockSeconds);
    }

    [Fact]
    public void First_fast_mistake_is_a_warning_then_penalty_escalates()
    {
        var (doors, clock, _) = OpenDoor();

        Assert.Equal(new DoorAttemptResult(true, 1, 0), doors.Attempt(PanelId, false, "1", Fast));
        clock.Now += TimeSpan.FromSeconds(3);
        Assert.Equal(new DoorAttemptResult(true, 2, 5), doors.Attempt(PanelId, false, "5", Fast));
        Assert.Equal(5, doors.PanelView(PanelId)!.LockSeconds);
        Assert.Equal(5, doors.Dashboard().Panels.Single().LockSeconds);

        foreach (var expected in new[] { 10, 20, 40, 60, 60 })
        {
            // Kara minęła 2 s temu – ta sama osoba strzela dalej.
            clock.Now += TimeSpan.FromSeconds(doors.PanelView(PanelId)!.LockSeconds + 2);
            Assert.Equal(expected, doors.Attempt(PanelId, false, "9", Fast)!.LockSeconds);
        }
    }

    [Fact]
    public void Attempt_during_penalty_is_ignored_and_not_reported()
    {
        var (doors, clock, _) = OpenDoor();
        var reported = 0;
        doors.Attempted += (_, _, _) => reported++;
        doors.Attempt(PanelId, false, "1", Fast);
        doors.Attempt(PanelId, false, "2", Fast); // kara 5 s

        clock.Now += TimeSpan.FromSeconds(2);
        Assert.Equal(new DoorAttemptResult(false, 2, 3), doors.Attempt(PanelId, false, "3", Fast));
        Assert.Equal(2, reported);

        clock.Now += TimeSpan.FromSeconds(3);
        Assert.Equal(0, doors.PanelView(PanelId)!.LockSeconds);
    }

    [Fact]
    public void Slow_mistake_and_correct_answer_do_not_reset_the_counter()
    {
        var (doors, clock, _) = OpenDoor();
        doors.Attempt(PanelId, false, "1", Fast);
        clock.Now += TimeSpan.FromSeconds(5);
        doors.Attempt(PanelId, false, "11", Slow);
        clock.Now += TimeSpan.FromSeconds(5);
        doors.Attempt(PanelId, true, "12", Fast); // dobra odpowiedź, ale bez wejścia
        clock.Now += TimeSpan.FromSeconds(5);
        Assert.Equal(new DoorAttemptResult(true, 2, 5), doors.Attempt(PanelId, false, "2", Fast));
    }

    [Fact]
    public void Counter_resets_after_30_seconds_without_attempts_counted_from_end_of_penalty()
    {
        var (doors, clock, _) = OpenDoor();
        doors.Attempt(PanelId, false, "1", Fast);
        clock.Now += TimeSpan.FromSeconds(29);
        Assert.Equal(2, doors.Attempt(PanelId, false, "2", Fast)!.Strikes); // jeszcze ta sama osoba – kara 5 s

        // 30 s od ostatniej próby, ale tylko 25 s od końca kary – licznik zostaje.
        clock.Now += TimeSpan.FromSeconds(30);
        Assert.Equal(new DoorAttemptResult(true, 3, 10), doors.Attempt(PanelId, false, "3", Fast));

        // 30 s spokoju po końcu kary – przy drzwiach jest już ktoś inny.
        clock.Now += TimeSpan.FromSeconds(10 + 30);
        Assert.Equal(new DoorAttemptResult(true, 1, 0), doors.Attempt(PanelId, false, "4", Fast));
    }

    [Fact]
    public void Entering_or_returning_resets_the_counter()
    {
        var (doors, clock, cls) = OpenDoor();
        doors.Attempt(PanelId, false, "1", Fast);
        doors.Attempt(PanelId, true, "2 + 2 = 4", Slow);
        Assert.Equal(DoorEnterStatus.Ok, doors.Enter(PanelId, cls.Students[0].Id));
        Assert.Equal(1, doors.Attempt(PanelId, false, "1", Fast)!.Strikes);

        doors.Attempt(PanelId, true, "2 + 2 = 4", Slow);
        Assert.True(doors.Return(PanelId));
        Assert.Equal(1, doors.Attempt(PanelId, false, "1", Fast)!.Strikes);

        // Już obecny uczeń stuka swoje imię jeszcze raz – drzwi się otwierają, licznik też od zera.
        doors.Attempt(PanelId, true, "2 + 2 = 4", Slow);
        Assert.Equal(DoorEnterStatus.AlreadyIn, doors.Enter(PanelId, cls.Students[0].Id));
        Assert.Equal(1, doors.Attempt(PanelId, false, "1", Fast)!.Strikes);
    }

    [Fact]
    public void Teacher_skip_lifts_penalty_and_resets_the_counter()
    {
        var (doors, clock, _) = OpenDoor();
        var changed = new List<string>();
        doors.PanelChanged += changed.Add;
        doors.Attempt(PanelId, false, "1", Fast);
        doors.Attempt(PanelId, false, "2", Fast);
        doors.Attempt(PanelId, false, "3", Fast); // w trakcie kary – pominięta
        Assert.Equal(5, doors.PanelView(PanelId)!.LockSeconds);

        Assert.True(doors.Unlock(PanelId));
        Assert.Equal([PanelId], changed); // panel dostaje nowy stan (bez kary) i od razu wraca do zadania
        Assert.Equal(0, doors.PanelView(PanelId)!.LockSeconds);
        Assert.Equal(0, doors.Dashboard().Panels.Single().LockSeconds);
        Assert.Equal(new DoorAttemptResult(true, 1, 0), doors.Attempt(PanelId, false, "4", Fast));

        Assert.False(doors.Unlock("ffffffffffffffffffffffffffffffff"));
    }

    [Fact]
    public void Closing_or_reopening_the_door_clears_penalty()
    {
        var (doors, clock, cls) = OpenDoor();
        doors.Attempt(PanelId, false, "1", Fast);
        doors.Attempt(PanelId, false, "2", Fast);
        Assert.True(doors.Close(PanelId));
        Assert.Null(doors.Attempt(PanelId, false, "3", Fast)); // zamknięte – nic nie liczymy

        doors.Open(PanelId, cls.Id);
        Assert.Equal(0, doors.PanelView(PanelId)!.LockSeconds);
        Assert.Equal(1, doors.Attempt(PanelId, false, "1", Fast)!.Strikes);
    }

    [Fact]
    public void Starting_a_penalty_refreshes_teacher_dashboard()
    {
        var (doors, _, _) = OpenDoor();
        var dashboards = 0;
        doors.DashboardChanged += () => dashboards++;
        doors.Attempt(PanelId, false, "1", Fast);
        Assert.Equal(0, dashboards); // ostrzeżenie – bez zmiany na pulpicie
        doors.Attempt(PanelId, false, "2", Fast);
        Assert.Equal(1, dashboards);
    }

    private sealed class ManualClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; }
        public override DateTimeOffset GetUtcNow() => Now;
        public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
    }
}

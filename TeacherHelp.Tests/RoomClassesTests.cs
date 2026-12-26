using System.Text.Json;
using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Klasy w pokojach: niezależne listy, wspólne tablety Zamka i przeniesienie klas sprzed podziału na pokoje.</summary>
public class RoomClassesTests : IDisposable
{
    private const string PanelId = "0123456789abcdef0123456789abcdef";
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly LocalClock _clock = new("2026-12-07 10:00"); // poniedziałek, lekcja 3
    private readonly List<RoomRegistry> _started = [];

    public void Dispose()
    {
        foreach (var rooms in _started) rooms.StopAsync(CancellationToken.None).GetAwaiter().GetResult();
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private string DoorRoot => Path.Combine(_root, "zamek");
    private string OldFile => Path.Combine(DoorRoot, UnassignedClasses.FileName);

    /// <summary>Serwer po (kolejnym) uruchomieniu – kolejność jak w Program.cs.</summary>
    private (RoomRegistry Rooms, UnassignedClasses Unassigned, DoorLockService Doors) StartServer()
    {
        var rooms = new RoomRegistry(_root, Path.Combine(_root, "pliki"));
        _started.Add(rooms);
        var unassigned = new UnassignedClasses(rooms, DoorRoot);
        var doors = new DoorLockService(DoorRoot, rooms, _clock);
        unassigned.Attach(doors);
        return (rooms, unassigned, doors);
    }

    private static string FileOf(Room room) => Path.Combine(room.Store.Root, RoomClasses.FileName);
    private static string[] Names(Room room) => room.Session.GetDashboard().Students.Select(s => s.Name).ToArray();
    private static LessonInfo Lesson(string cls = "7b") => LessonInfo.Create(cls, "Ułamki", new DateOnly(2026, 12, 7));

    /// <summary>Plik klas ze starszej wersji: 7b (Anna, Jan) z własnymi zadaniami i 8a (Ola).</summary>
    private void OldClasses(params string[] ids)
    {
        Directory.CreateDirectory(DoorRoot);
        const string all = """
            [
              {"id":"k7b","name":"7b","students":[{"id":"u1","name":"Anna Nowak"},{"id":"u2","name":"Jan Kowalski"}],
               "settings":{"topics":["mul"],"maxNumber":20,"decimals":false,"newTaskAfterError":true},"modified":"2026-12-01T08:00:00Z"},
              {"id":"k8a","name":"8a","students":[{"id":"u3","name":"Ola Lis"}],
               "settings":{"topics":["add","sub"],"maxNumber":100,"decimals":false,"newTaskAfterError":false},"modified":"2026-12-01T08:00:00Z"}
            ]
            """;
        var classes = JsonSerializer.Deserialize<List<JsonElement>>(all)!.Where(c => ids.Length == 0 || ids.Contains(c.GetProperty("id").GetString()));
        File.WriteAllText(OldFile, JsonSerializer.Serialize(classes));
    }

    /// <summary>Sesja zapisana przez starszą wersję – bez pokoju.</summary>
    private void OldSession(string id, string classId, string className, string date = "2026-12-04")
    {
        Directory.CreateDirectory(Path.Combine(DoorRoot, "sesje"));
        File.WriteAllText(Path.Combine(DoorRoot, "sesje", id + ".json"), $$"""
            {"id":"{{id}}","panelId":"{{PanelId}}","panelName":"Sala 12","classId":"{{classId}}","className":"{{className}}","date":"{{date}}","lesson":3,
             "opened":"{{date}}T09:50:00Z","students":[{"id":"u1","name":"Anna Nowak"}],"present":["u1"]}
            """);
    }

    // ---------- Dwa pokoje ----------

    [Fact]
    public void The_same_class_in_two_rooms_is_two_independent_lists()
    {
        var (rooms, _, doors) = StartServer();
        var mine = rooms.Create("Sala 12");
        var other = rooms.Create("p. Nowak");
        var a = mine.Classes.Save(null, "7b", ["Anna Nowak"])!;
        var b = other.Classes.Save(null, "7b", ["Anna Nowak"])!;
        Assert.NotEqual(a.Id, b.Id);
        Assert.NotEqual(a.Students[0].Id, b.Students[0].Id);
        Assert.True(mine.Session.Start(1, Lesson(), cls: a));
        Assert.True(other.Session.Start(1, Lesson(), cls: b));
        doors.SetSettings(a.Id, new DoorSettings(["mul"], 20, false, false));

        mine.Classes.Save(a.Id, "7b", ["Anna Nowak", "Kuba Lis"]);

        Assert.Equal(["Anna Nowak", "Kuba Lis"], Names(mine));
        Assert.Equal(["Anna Nowak"], Names(other));
        Assert.Equal(DoorSettings.Default, doors.SettingsOf(b.Id));
        Assert.Null(other.Classes.Get(a.Id));
        Assert.Equal([("Sala 12", 2), ("p. Nowak", 1)], doors.Dashboard().Classes.Select(c => (c.RoomName, c.Students)));

        // Usunięcie jednej nie rusza drugiej ani jej zadań.
        doors.SetSettings(b.Id, new DoorSettings(["time"], 100, false, false));
        Assert.True(mine.Classes.Delete(a.Id));
        Assert.Equal(DoorSettings.Default, doors.SettingsOf(a.Id));
        Assert.Equal(["time"], doors.SettingsOf(b.Id).Topics);
        Assert.Equal(b.Id, other.Session.GetDashboard().ClassId);
    }

    [Fact]
    public void Tablet_open_for_another_room_has_to_be_taken_over_and_history_stays_in_its_room()
    {
        var (rooms, _, doors) = StartServer();
        var mine = rooms.Create("Sala 12");
        var other = rooms.Create("p. Nowak");
        var a = mine.Classes.Save(null, "7b", ["Anna Nowak"])!;
        var a2 = mine.Classes.Save(null, "8a", ["Ola Lis"])!;
        var b = other.Classes.Save(null, "7b", ["Jan Kowalski"])!;
        doors.Connect("c1", PanelId);

        Assert.Equal(DoorOpenStatus.NotFound, doors.Open(PanelId, "obca"));
        Assert.Equal(DoorOpenStatus.Ok, doors.Open(PanelId, a.Id));
        doors.Enter(PanelId, a.Students[0].Id);
        Assert.Equal((mine.Code, "Sala 12"), (doors.Dashboard().Panels[0].Room, doors.Dashboard().Panels[0].RoomName));

        Assert.Equal(DoorOpenStatus.Busy, doors.Open(PanelId, b.Id));
        Assert.Equal(a.Id, doors.Dashboard().Panels[0].ClassId);
        Assert.Equal(DoorOpenStatus.Ok, doors.Open(PanelId, b.Id, takeOver: true));
        doors.Enter(PanelId, b.Students[0].Id);

        var session = Assert.Single(doors.Sessions(mine.Code));
        Assert.Equal((1, false), (session.Present, session.Open));
        Assert.Equal(mine.Code, doors.RoomOfSession(session.Id));
        Assert.True(Assert.Single(doors.Sessions(other.Code)).Open);

        // W obrębie pokoju zmiana klasy nie wymaga potwierdzenia, a powrót do przerwanej sesji przywraca obecność.
        Assert.Equal(DoorOpenStatus.Ok, doors.Open(PanelId, a2.Id, takeOver: true));
        Assert.Equal(DoorOpenStatus.Ok, doors.Open(PanelId, a.Id));
        Assert.Equal(["Anna Nowak"], doors.Dashboard().Panels[0].Present.Select(s => s.Name));
    }

    [Fact]
    public void Tasks_for_the_tablet_reach_an_open_panel_and_survive_restart()
    {
        var (rooms, _, doors) = StartServer();
        var cls = rooms.Create("Sala 12").Classes.Save(null, "7b", ["Anna Nowak"])!;
        doors.Connect("c1", PanelId);
        doors.Open(PanelId, cls.Id);
        var changed = new List<string>();
        doors.PanelChanged += changed.Add;

        doors.SetSettings(cls.Id, new DoorSettings(["percent"], 1000, true, true));
        Assert.Equal([PanelId], changed);
        Assert.Equal(["percent"], doors.PanelView(PanelId)!.Settings!.Topics);
        Assert.Equal(["percent"], StartServer().Doors.PanelView(PanelId)!.Settings!.Topics);
    }

    [Fact]
    public void Deleted_room_hides_its_classes_and_restored_one_brings_them_back()
    {
        var (rooms, _, doors) = StartServer();
        var room = rooms.Create("Sala 12");
        rooms.Create("p. Nowak");
        var cls = room.Classes.Save(null, "7b", ["Anna Nowak"])!;
        doors.SetSettings(cls.Id, new DoorSettings(["mul"], 20, false, false));
        doors.Connect("c1", PanelId);
        doors.Open(PanelId, cls.Id);
        doors.Enter(PanelId, cls.Students[0].Id);

        Assert.Equal(RoomDeleteResult.Ok, rooms.Delete(room.Code));
        Assert.False(doors.PanelView(PanelId)!.Open);
        Assert.Null(rooms.FindClass(cls.Id));
        Assert.Empty(doors.Dashboard().Classes);

        // Administrator przywraca pokój w pokoje.json i uruchamia serwer ponownie.
        File.WriteAllText(rooms.ConfigPath, File.ReadAllText(rooms.ConfigPath).Replace("deleted", "active"));
        (rooms, _, doors) = StartServer();
        Assert.Equal("7b", rooms.FindClass(cls.Id)!.Class.Name);
        Assert.Equal(["mul"], doors.SettingsOf(cls.Id).Topics);
        Assert.Single(doors.Sessions(room.Code));
    }

    [Fact]
    public void Broken_file_switches_classes_off_and_is_not_overwritten()
    {
        var (rooms, _, _) = StartServer();
        var room = rooms.Create("Sala 12");
        var cls = room.Classes.Save(null, "7b", ["Anna Nowak"])!;
        var good = File.ReadAllText(FileOf(room));
        File.WriteAllText(FileOf(room), "{nie json");

        (rooms, _, _) = StartServer();
        room = rooms.All().Single();
        Assert.Null(rooms.FindClass(cls.Id));
        Assert.Empty(rooms.AllClasses());
        Assert.Throws<InvalidOperationException>(() => room.Classes.All());
        Assert.Throws<InvalidOperationException>(() => room.Classes.Save(null, "8a", []));
        Assert.Equal("{nie json", File.ReadAllText(FileOf(room)));

        File.WriteAllText(FileOf(room), good);
        Assert.Equal("Anna Nowak", room.Classes.All().Single().Students.Single().Name); // bez restartu
    }

    [Fact]
    public void Name_is_required_and_deleting_unknown_class_does_nothing()
    {
        var room = StartServer().Rooms.Create("Sala 12");
        Assert.Throws<ArgumentException>(() => room.Classes.Save(null, " ", []));
        Assert.Throws<ArgumentException>(() => room.Classes.Save(null, "7b", Enumerable.Range(1, 61).Select(i => $"Uczeń {i}").ToList()));
        Assert.Null(room.Classes.Save("obca", "7b", []));
        Assert.False(room.Classes.Delete("obca"));
        Assert.Empty(room.Store.List()); // plik klas nie jest zapisem lekcji
    }

    // ---------- Przeniesienie klas sprzed podziału na pokoje ----------

    [Fact]
    public void With_one_room_everything_moves_by_itself_and_an_open_door_stays_open()
    {
        var room = StartServer().Rooms.Create("Sala 12");
        OldClasses();
        OldSession("s1", "k7b", "7b", "2026-12-07");
        OldSession("s2", "stara", "6c"); // klasa usunięta przed zmianą
        File.WriteAllText(Path.Combine(DoorRoot, "panele.json"),
            $$"""[{"id":"{{PanelId}}","name":"Drzwi","openClassId":"k7b","sessionId":"s1","opened":"2026-12-07T09:50:00Z"}]""");

        var (rooms, unassigned, doors) = StartServer();

        Assert.Equal(["7b", "8a"], rooms.Get(room.Code)!.Classes.All().Select(c => c.Name));
        Assert.Equal(["u1", "u2"], rooms.FindClass("k7b")!.Class.Students.Select(s => s.Id));
        Assert.Equal(["mul"], doors.SettingsOf("k7b").Topics);
        Assert.Equal(20, doors.SettingsOf("k7b").MaxNumber);
        Assert.True(doors.PanelView(PanelId)!.Open);
        Assert.Equal(["s1", "s2"], doors.Sessions(room.Code).Select(s => s.Id));
        Assert.Empty(unassigned.List());
        Assert.False(File.Exists(OldFile));
        Assert.True(File.Exists(Path.Combine(DoorRoot, UnassignedClasses.BackupName)));
    }

    [Fact]
    public void With_several_rooms_the_teacher_chooses_and_awards_suggest_the_room()
    {
        var before = StartServer().Rooms;
        var first = before.Create("Sala 12");
        var second = before.Create("p. Nowak");
        OldClasses();
        OldSession("s1", "k7b", "7b");
        OldSession("s2", "stara", "6c");
        // Nagrody i grupy z poprzedniej wersji, w której klasa była wspólna.
        var old = new SchoolClass("k7b", "7b", [new ClassStudent("u1", "Anna Nowak")], default);
        Assert.True(second.Awards.Give(second.Awards.Overview([]).Kinds[0].Id, old, "u1"));
        Assert.True(first.Awards.Give(first.Awards.Overview([]).Kinds[0].Id, old, "u1"));
        first.Groups.Set("k8a", [("Ola Lis", "B")]);

        var (rooms, unassigned, doors) = StartServer();
        Assert.Equal([new("k7b", "7b", 2, 1, first.Code), new("k8a", "8a", 1, 0, first.Code), new("stara", "6c", null, 1, null)], unassigned.List());
        Assert.Empty(rooms.AllClasses());
        doors.Connect("c1", PanelId);
        Assert.Equal(DoorOpenStatus.NotFound, doors.Open(PanelId, "k7b"));

        Assert.Equal(AssignResult.NoSuchRoom, unassigned.Assign("k7b", "brak"));
        Assert.Equal(AssignResult.NoSuchClass, unassigned.Assign("obca", second.Code));
        Assert.Equal(AssignResult.Ok, unassigned.Assign("k7b", second.Code));
        Assert.Equal(AssignResult.Ok, unassigned.Assign("stara", first.Code));
        Assert.Equal(["k8a"], unassigned.List().Select(c => c.Id));

        var (roomA, roomB) = (rooms.Get(first.Code)!, rooms.Get(second.Code)!);
        Assert.Equal(["s1"], doors.Sessions(second.Code).Select(s => s.Id));
        Assert.Equal(["s2"], doors.Sessions(first.Code).Select(s => s.Id));
        Assert.Equal(["mul"], doors.SettingsOf("k7b").Topics);
        Assert.Single(roomB.Awards.Overview(roomB.Classes.All()).Classes.Single().Students[0].Awards);
        // W pokoju, do którego klasa nie trafiła, nagrody nie giną: czekają na przeniesienie na listę z tego pokoju.
        Assert.Equal("Anna Nowak", roomA.Awards.Overview(roomA.Classes.All()).Orphans.Single().Name);

        // Po restarcie czeka już tylko to, czego nauczyciel nie wskazał.
        var again = StartServer();
        Assert.Equal(["k8a"], again.Unassigned.List().Select(c => c.Id));
        Assert.Equal(["k7b"], again.Rooms.AllClasses().Select(c => c.Class.Id));
    }

    [Fact]
    public void Door_open_for_a_waiting_class_is_closed_for_good()
    {
        var before = StartServer().Rooms;
        var room = before.Create("Sala 12");
        before.Create("p. Nowak");
        OldClasses("k7b");
        OldSession("s1", "k7b", "7b", "2026-12-07");
        File.WriteAllText(Path.Combine(DoorRoot, "panele.json"),
            $$"""[{"id":"{{PanelId}}","name":"Drzwi","openClassId":"k7b","sessionId":"s1","opened":"2026-12-07T09:50:00Z"}]""");

        var (_, unassigned, doors) = StartServer();
        Assert.False(doors.PanelView(PanelId)!.Open);
        Assert.Equal(AssignResult.Ok, unassigned.Assign("k7b", room.Code));

        // Klasa ma już pokój, ale wejścia nikt nie otworzył – restart nie może go otworzyć sam.
        doors = StartServer().Doors;
        Assert.False(doors.PanelView(PanelId)!.Open);
        Assert.Equal(["s1"], doors.Sessions(room.Code).Select(s => s.Id));
        Assert.Equal(DoorOpenStatus.Ok, doors.Open(PanelId, "k7b"));
    }

    [Fact]
    public void Without_rooms_classes_wait_for_the_first_one()
    {
        OldClasses();
        OldSession("s2", "stara", "6c");
        var (rooms, unassigned, doors) = StartServer();
        Assert.Equal(3, unassigned.List().Count);

        var room = rooms.Create("Sala 12");
        Assert.Equal(["7b", "8a"], room.Classes.All().Select(c => c.Name));
        Assert.Equal(["s2"], doors.Sessions(room.Code).Select(s => s.Id));
        Assert.Empty(unassigned.List());
    }

    [Fact]
    public void Interrupted_move_is_finished_without_a_copy_in_another_room()
    {
        var before = StartServer().Rooms;
        var first = before.Create("Sala 12");
        before.Create("p. Nowak");
        OldClasses("k7b");
        Assert.Equal(AssignResult.Ok, StartServer().Unassigned.Assign("k7b", first.Code));
        OldClasses(); // przerwa w zasilaniu: 7b jest w pokoju, ale została też w starym pliku

        var (rooms, unassigned, _) = StartServer();
        Assert.Equal(["k8a"], unassigned.List().Select(c => c.Id));
        Assert.Single(rooms.AllClasses());
        Assert.Equal(["k8a"], JsonDocument.Parse(File.ReadAllText(OldFile)).RootElement.EnumerateArray().Select(c => c.GetProperty("id").GetString()));
    }

    [Fact]
    public void Broken_old_file_is_left_for_repair()
    {
        StartServer().Rooms.Create("Sala 12");
        Directory.CreateDirectory(DoorRoot);
        File.WriteAllText(OldFile, "{nie json");
        Assert.Empty(StartServer().Unassigned.List());
        Assert.Equal("{nie json", File.ReadAllText(OldFile));
    }

    [Fact]
    public void Lesson_saved_with_a_class_that_went_to_another_room_keeps_its_own_list()
    {
        var (rooms, _, _) = StartServer();
        var room = rooms.Create("Sala 12");
        var other = rooms.Create("p. Nowak");
        var cls = other.Classes.Save(null, "7b", ["Anna Nowak"])!;
        Assert.True(room.Session.Start(1, Lesson(), cls: cls)); // zapis ze starszej wersji: klasa była wspólna
        var state = LessonState.FromJson(room.Session.Snapshot()!.State.ToJson());
        room.Session.End();
        other.Classes.Save(cls.Id, "7b", ["Anna Nowak", "Kuba Lis"]);

        Assert.True(room.Session.Restore(state, room.Classes.Get(state.ClassId)));
        Assert.Equal(["Anna Nowak"], Names(room));
        Assert.Null(room.Session.GetDashboard().ClassId);
    }
}

using System.Text.Json;
using TeacherHelp.Session;

namespace TeacherHelp.Tests;

public class RoomRegistryTests : IDisposable
{
    private static readonly DateOnly Day = new(2026, 11, 25);
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private string Saves => Path.Combine(_root, "zapisy");
    private string Files => Path.Combine(_root, "files");

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private RoomRegistry Registry() => new(Saves, Files);

    private static string C() => Guid.NewGuid().ToString("N");

    [Fact]
    public void New_room_gets_unique_code_from_safe_alphabet_and_is_saved_to_file()
    {
        var rooms = Registry();
        var a = rooms.Create("  Sala 12 – p. Nowak ");
        var b = rooms.Create("Sala 12 – p. Nowak"); // nazwy nie muszą być unikalne

        Assert.Equal("Sala 12 – p. Nowak", a.Name);
        Assert.NotEqual(a.Code, b.Code);
        foreach (var code in new[] { a.Code, b.Code })
        {
            Assert.Equal(RoomRegistry.CodeLength, code.Length);
            Assert.All(code, ch => Assert.Contains(ch, RoomRegistry.CodeAlphabet));
        }

        var reloaded = Registry();
        Assert.Equal(new[] { a.Code, b.Code }.Order(), reloaded.All().Select(r => r.Code).Order());
        Assert.Equal("Sala 12 – p. Nowak", reloaded.Get(a.Code.ToUpperInvariant())!.Name);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData(null)]
    public void Room_requires_a_name(string? name) => Assert.Throws<FormatException>(() => Registry().Create(name));

    [Fact]
    public void Rename_keeps_code_and_saves()
    {
        var rooms = Registry();
        var room = rooms.Create("Sala 12");
        room.Session.Start(2, LessonInfo.Create("7b", "Ułamki", Day));
        room.Saver.EndSession();

        Assert.True(rooms.Rename(room.Code, "Pracownia 3"));
        Assert.False(rooms.Rename("nieznany", "X"));

        var reloaded = Registry().Get(room.Code)!;
        Assert.Equal("Pracownia 3", reloaded.Name);
        Assert.Single(reloaded.Store.List());
    }

    [Fact]
    public void Room_with_lesson_cannot_be_deleted_and_deleted_room_stays_in_file()
    {
        var rooms = Registry();
        var room = rooms.Create("Sala 12");
        room.Session.Start(1, LessonInfo.Create("7b", "Ułamki", Day));

        Assert.Equal(RoomDeleteResult.LessonActive, rooms.Delete(room.Code));
        room.Saver.EndSession();
        Assert.Equal(RoomDeleteResult.Ok, rooms.Delete(room.Code));
        Assert.Equal(RoomDeleteResult.NotFound, rooms.Delete(room.Code));
        Assert.Null(rooms.Get(room.Code));

        // Zapisy zostają na dysku, a pokój – w pliku ze statusem „deleted” (przywraca go administrator).
        Assert.True(Directory.Exists(Path.Combine(Saves, RoomRegistry.RoomsDir, room.Code)));
        var json = File.ReadAllText(Path.Combine(Saves, RoomRegistry.ConfigFile));
        Assert.Contains("\"deleted\"", json);
        Assert.Null(Registry().Get(room.Code));

        File.WriteAllText(Path.Combine(Saves, RoomRegistry.ConfigFile), json.Replace("\"deleted\"", "\"active\""));
        Assert.Equal("Sala 12", Registry().Get(room.Code)!.Name);
    }

    [Fact]
    public void Manually_edited_file_with_bad_codes_skips_them()
    {
        Directory.CreateDirectory(Saves);
        File.WriteAllText(Path.Combine(Saves, RoomRegistry.ConfigFile), JsonSerializer.Serialize(new
        {
            rooms = new object[]
            {
                new { code = "ABC234", name = "Dobry", status = "active", created = "2026-11-25T08:00:00" },
                new { code = "../x", name = "Zły", status = "active", created = "2026-11-25T08:00:00" },
                new { code = "abc234", name = "Powtórzony", status = "active", created = "2026-11-25T08:00:00" },
            },
        }));

        var room = Assert.Single(Registry().All());
        Assert.Equal("abc234", room.Code);
        Assert.Equal("Dobry", room.Name);
    }

    [Fact]
    public void Broken_file_stops_startup_instead_of_being_overwritten()
    {
        Directory.CreateDirectory(Saves);
        File.WriteAllText(Path.Combine(Saves, RoomRegistry.ConfigFile), "{ to nie jest json");
        Assert.Throws<InvalidOperationException>(() => Registry());
    }

    [Fact]
    public void Lessons_in_two_rooms_are_independent()
    {
        var rooms = Registry();
        var a = rooms.Create("A");
        var b = rooms.Create("B");
        Assert.True(a.Session.Start(1, LessonInfo.Create("7a", "Ułamki", Day)));
        Assert.True(b.Session.Start(2, LessonInfo.Create("8b", "Pętle", Day)));

        var token = a.Session.Join("Ala", "Nowak", C()).Token;
        Assert.Equal("active", a.Session.GetStudentView(token).State);
        Assert.Equal("login", b.Session.GetStudentView(token).State); // token z pokoju A nie działa w B
        Assert.Empty(b.Session.GetDashboard().Students);

        var file = C();
        Assert.NotNull(a.Session.AddFile(file, "karta.pdf", 10, null));
        Assert.NotNull(a.Session.GetFileForStudent(file, token));
        Assert.Null(b.Session.GetFile(file));

        a.Saver.EndSession();
        b.Saver.EndSession();
        Assert.Equal(["7a_2026-11-25_Ułamki"], a.Store.List().Select(s => s.Name));
        Assert.Equal(["8b_2026-11-25_Pętle"], b.Store.List().Select(s => s.Name));
    }

    [Fact]
    public void Students_see_only_rooms_with_lesson_and_list_changes_are_signalled()
    {
        var rooms = Registry();
        var signals = 0;
        rooms.RoomsChanged += () => signals++;
        var a = rooms.Create("A");
        rooms.Create("B");
        Assert.Equal(2, signals);
        Assert.Empty(rooms.WithLesson());

        a.Session.Start(1);
        Assert.Equal(3, signals);
        Assert.Equal([new RoomChoice(a.Code, "A")], rooms.WithLesson()); // lekcja bez klasy i tematu

        a.Session.AddTask("Drugie"); // zmiana w lekcji, ale lista pokoi z lekcją ta sama
        Assert.Equal(3, signals);

        a.Session.End();
        Assert.Equal(4, signals);
        Assert.Empty(rooms.WithLesson());
    }

    [Fact]
    public void Room_choice_carries_class_and_topic_of_the_lesson()
    {
        var rooms = Registry();
        var a = rooms.Create("A");
        var lesson = new LessonInfo("3b", "Ułamki", DateOnly.FromDateTime(DateTime.Today));
        a.Session.Start(1, lesson);
        Assert.Equal([new RoomChoice(a.Code, "A", lesson)], rooms.WithLesson());
    }
}

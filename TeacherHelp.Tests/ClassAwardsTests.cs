using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Nagrody w pokoju: katalog, odznaki uczniów klas z Zamka, link dla uczniów i trwałość pliku.</summary>
public class ClassAwardsTests : IDisposable
{
    private sealed class Clock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
        public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
    }

    private static readonly byte[] Png = [0x89, (byte)'P', (byte)'N', (byte)'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly Clock _clock = new(new DateTimeOffset(2026, 12, 26, 10, 0, 0, TimeSpan.Zero));
    private readonly DoorLockService _doors;
    private readonly RoomRegistry _rooms;
    private readonly Room _room;

    public ClassAwardsTests()
    {
        _doors = new DoorLockService(Path.Combine(_root, "zapisy", "zamek"));
        _rooms = new RoomRegistry(Path.Combine(_root, "zapisy"), Path.Combine(_root, "pliki"), clock: _clock);
        _doors.ClassChanged += _rooms.OnClassChanged; // jak w Program.cs
        _room = _rooms.Create("Sala 12");
    }

    public void Dispose()
    {
        _rooms.StopAsync(CancellationToken.None).GetAwaiter().GetResult();
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private string AwardsFile => Path.Combine(_room.Store.Root, ClassAwards.FileName);
    private DoorClass Class(params string[] students) => _doors.SaveClass(null, "7b", students, null)!;
    private DoorClass Change(DoorClass cls, string name, params string[] students) => _doors.SaveClass(cls.Id, name, students, null)!;
    private AwardsOverview Overview() => _room.Awards.Overview(_doors.Classes());
    private AwardKind Kind(string title) => Overview().Kinds.Single(k => k.Title == title);
    private static string Id(DoorClass cls, string name) => cls.Students.Single(s => s.Name == name).Id;
    private void Give(DoorClass cls, string name, string title = "Pomagam innym", string? note = null) =>
        Assert.True(_room.Awards.Give(Kind(title).Id, cls, Id(cls, name), note, _room.Session.TopicFor(cls.Id)));
    private IReadOnlyList<AwardView> Awards(DoorClass cls, string name) => _room.Awards.For(Id(cls, name))!.Awards;
    /// <summary>Ten sam pokój po restarcie serwera.</summary>
    private ClassAwards Reopened() => new(_room.Store.Root, _clock);

    [Fact]
    public void New_catalog_has_the_agreed_awards()
    {
        Assert.Equal(["Pracuję samodzielnie", "Pomagam innym", "Mistrz/yni Technologii", "Mistrz/yni Programowania", "Pomocnik roku"],
            Overview().Kinds.Select(k => k.Title));
        Assert.All(Overview().Kinds, k => Assert.False(string.IsNullOrEmpty(k.Emoji)));
    }

    [Fact]
    public void The_same_award_given_five_times_is_five_badges_with_dates()
    {
        var cls = Class("Anna Nowak");
        for (var i = 0; i < 5; i++)
        {
            Give(cls, "Anna Nowak");
            _clock.Now = _clock.Now.AddDays(1);
        }

        var awards = Awards(cls, "Anna Nowak");
        Assert.Equal([30, 29, 28, 27, 26], awards.Select(a => a.Date.Day)); // od najnowszej
        Assert.Equal(5, awards.Select(a => a.Id).Distinct().Count());
        Assert.Equal(awards.Select(a => a.Id), Reopened().For(Id(cls, "Anna Nowak"))!.Awards.Select(a => a.Id));
    }

    [Fact]
    public void Note_is_optional_and_topic_comes_only_from_a_running_lesson_of_the_class()
    {
        var cls = Class("Anna Nowak");
        var other = _doors.SaveClass(null, "8a", ["Jan Kowalski"], null)!;
        Give(cls, "Anna Nowak");
        Assert.True(Awards(cls, "Anna Nowak")[0] is { Note: null, Topic: null });

        Assert.True(_room.Session.Start(1, LessonInfo.Create("7b", "Pętle", new DateOnly(2026, 12, 26)), cls: cls));
        _clock.Now = _clock.Now.AddMinutes(1);
        Give(cls, "Anna Nowak", note: "  za cierpliwe\n tłumaczenie ");
        Give(other, "Jan Kowalski");
        Assert.True(Awards(cls, "Anna Nowak")[0] is { Note: "za cierpliwe tłumaczenie", Topic: "Pętle" });
        Assert.Null(Awards(other, "Jan Kowalski")[0].Topic);
        Assert.Throws<ArgumentException>(() => _room.Awards.Give(Kind("Pomagam innym").Id, cls, Id(cls, "Anna Nowak"), new string('a', 201)));
    }

    [Fact]
    public void School_year_starts_in_september_and_class_renamed_in_september_keeps_history()
    {
        var cls = Class("Anna Nowak");
        _clock.Now = new DateTimeOffset(2027, 8, 31, 12, 0, 0, TimeSpan.Zero);
        Give(cls, "Anna Nowak", "Pomocnik roku");
        _clock.Now = new DateTimeOffset(2027, 9, 1, 8, 0, 0, TimeSpan.Zero);
        cls = Change(cls, "8b", "Anna Nowak");
        Give(cls, "Anna Nowak");

        Assert.Equal([2027, 2026], Awards(cls, "Anna Nowak").Select(a => a.Year));
        Assert.Equal(2027, Overview().CurrentYear);
        Assert.Empty(Overview().Orphans);
    }

    [Fact]
    public void Teacher_sees_the_whole_class_including_students_without_awards()
    {
        var cls = Class("Anna Nowak", "Jan Kowalski");
        Give(cls, "Anna Nowak");
        Assert.Equal([("Anna Nowak", 1), ("Jan Kowalski", 0)], Overview().Classes.Single().Students.Select(s => (s.Name, s.Awards.Count)));
    }

    [Fact]
    public void Corrected_name_does_not_lose_awards_and_they_can_be_moved()
    {
        var cls = Class("Piotr Kowlaski", "Anna Nowak");
        Give(cls, "Piotr Kowlaski");
        Give(cls, "Piotr Kowlaski", "Mistrz/yni Technologii");
        cls = Change(cls, "7b", "Piotr Kowalski", "Anna Nowak");

        var orphan = Overview().Orphans.Single();
        Assert.True(orphan is { Name: "Piotr Kowlaski", ClassName: "7b", Awards.Count: 2 });
        Assert.Empty(Awards(cls, "Piotr Kowalski"));

        Assert.True(_room.Awards.Move(orphan.Id, cls, Id(cls, "Piotr Kowalski")));
        Assert.Empty(Overview().Orphans);
        Assert.Equal(2, Awards(cls, "Piotr Kowalski").Count);
        Assert.False(_room.Awards.Move(orphan.Id, cls, Id(cls, "Piotr Kowalski"))); // nie ma już czego przenosić
    }

    [Fact]
    public void Deleted_class_leaves_awards_for_the_teacher_until_removed()
    {
        var cls = Class("Anna Nowak");
        Give(cls, "Anna Nowak");
        var key = _room.Awards.NewLink(cls.Id);
        _doors.DeleteClass(cls.Id);

        var orphan = Overview().Orphans.Single();
        Assert.Equal("Anna Nowak", orphan.Name);
        Assert.Null(_doors.GetClass(_room.Awards.ClassOfLink(key)!)); // link prowadzi donikąd
        Assert.True(_room.Awards.RemoveStudent(orphan.Id));
        Assert.Empty(Overview().Orphans);
    }

    [Fact]
    public void Editing_award_changes_given_badges_and_removing_it_leaves_them()
    {
        var cls = Class("Anna Nowak");
        Give(cls, "Anna Nowak");
        var kind = Kind("Pomagam innym");
        Assert.NotNull(_room.Awards.SaveKind(kind.Id, "Pomocna dłoń", "👐"));
        Assert.True(Awards(cls, "Anna Nowak")[0] is { Title: "Pomocna dłoń", Emoji: "👐" });

        Assert.True(_room.Awards.RemoveKind(kind.Id));
        Assert.DoesNotContain(Overview().Kinds, k => k.Id == kind.Id);
        Assert.Equal("Pomocna dłoń", Awards(cls, "Anna Nowak")[0].Title);
        Assert.False(_room.Awards.Give(kind.Id, cls, Id(cls, "Anna Nowak")));
        Assert.Null(_room.Awards.SaveKind(kind.Id, "Znowu", "👐"));

        Assert.True(_room.Awards.TakeBack(Awards(cls, "Anna Nowak")[0].Id));
        Assert.Empty(Awards(cls, "Anna Nowak"));
        Assert.DoesNotContain(kind.Id, File.ReadAllText(AwardsFile)); // nikomu już niepotrzebna
    }

    [Fact]
    public void Own_image_replaces_emoji_and_old_files_disappear()
    {
        var kind = _room.Awards.SaveKind(null, "Rekin matematyki", null, Png)!;
        Assert.Null(kind.Emoji);
        var first = _room.Awards.Image(kind.Image)!.Value;
        Assert.Equal("image/png", first.ContentType);

        Assert.Equal(kind.Image, _room.Awards.SaveKind(kind.Id, "Rekin", null, keepImage: true)!.Image);
        var changed = _room.Awards.SaveKind(kind.Id, "Rekin", null, Png)!;
        Assert.False(File.Exists(first.Path));
        var second = _room.Awards.Image(changed.Image)!.Value;
        Assert.Null(_room.Awards.SaveKind(kind.Id, "Rekin", "🦈")!.Image);
        Assert.False(File.Exists(second.Path));

        Assert.Throws<ArgumentException>(() => _room.Awards.SaveKind(null, "Plik", null, "<svg/>"u8.ToArray()));
        Assert.Null(_room.Awards.Image("../nagrody.json"));
        // Katalog obrazków nie może udawać uszkodzonego zapisu lekcji (z przyciskiem „Usuń”).
        Assert.Empty(_room.Store.List());
    }

    [Theory]
    [InlineData("", "🏅")]
    [InlineData("Tytuł", "")]
    [InlineData("Tytuł", "🏅🏅")]
    [InlineData("Tytuł dłuższy niż czterdzieści znaków, czyli za długi", "🏅")]
    public void Award_needs_a_title_and_one_emoji(string title, string emoji) =>
        Assert.Throws<ArgumentException>(() => _room.Awards.SaveKind(null, title, emoji));

    [Fact]
    public void Emoji_made_of_many_characters_is_one_emoji() =>
        Assert.Equal("👩🏽‍💻", _room.Awards.SaveKind(null, "Programistka", " 👩🏽‍💻 ")!.Emoji);

    [Fact]
    public void Animation_is_shown_once_and_only_to_the_student_who_got_the_award()
    {
        var cls = Class("Anna Nowak", "Jan Kowalski");
        Give(cls, "Anna Nowak");
        var id = Awards(cls, "Anna Nowak")[0].Id;

        _room.Awards.MarkSeen(Id(cls, "Jan Kowalski"), [id]); // cudzej nie da się odhaczyć
        Assert.False(Awards(cls, "Anna Nowak")[0].Seen);
        _room.Awards.MarkSeen(Id(cls, "Anna Nowak"), [id]);
        Assert.True(Awards(cls, "Anna Nowak")[0].Seen);
        Assert.True(Reopened().For(Id(cls, "Anna Nowak"))!.Awards[0].Seen);
        Assert.Empty(Awards(cls, "Jan Kowalski"));
    }

    [Fact]
    public void Lesson_knows_which_students_are_on_the_class_list()
    {
        var cls = Class("Kowalski Jan", "Piotr Kowlaski");
        Assert.True(_room.Session.Start(1, LessonInfo.Create("7b", "Pętle", new DateOnly(2026, 12, 26)), cls: cls));
        var jan = _room.Session.GetDashboard().Students.Single(s => s.Name == "Kowalski Jan");
        Assert.Equal(Id(cls, "Kowalski Jan"), jan.MemberId);

        var token = _room.Session.Claim(jan.Id, "c1").Token;
        Assert.Equal(jan.MemberId, _room.Session.ClassMemberOf(token));
        var guest = _room.Session.Join("Ola", "Gość", "c2").Token;
        Assert.Null(_room.Session.ClassMemberOf(guest));
        Assert.Null(_room.Session.ClassMemberOf(null));

        // Po poprawieniu literówki nagrody dostaje nowy wpis, a stary już nie.
        cls = Change(cls, "7b", "Kowalski Jan", "Piotr Kowalski");
        var rows = _room.Session.GetDashboard().Students.ToDictionary(s => s.Name, s => s.MemberId);
        Assert.Null(rows["Piotr Kowlaski"]);
        Assert.Equal(Id(cls, "Piotr Kowalski"), rows["Piotr Kowalski"]);

        _doors.DeleteClass(cls.Id);
        Assert.Null(_room.Session.ClassMemberOf(token));
        Assert.Null(_room.Session.TopicFor(cls.Id));
    }

    [Fact]
    public void Lesson_restored_from_save_still_recognizes_students()
    {
        var cls = Class("Anna Nowak");
        Assert.True(_room.Session.Start(1, LessonInfo.Create("7b", "Pętle", new DateOnly(2026, 12, 26)), cls: cls));
        _room.Saver.EndSession();
        Assert.True(_room.Session.Restore(_room.Store.Load(_room.Store.List().Single().Name), cls));
        Assert.Equal(Id(cls, "Anna Nowak"), _room.Session.GetDashboard().Students.Single().MemberId);
    }

    [Fact]
    public void Student_sees_nothing_until_the_teacher_uses_awards()
    {
        var cls = Class("Anna Nowak", "Jan Kowalski");
        Assert.Null(_room.Awards.For(Id(cls, "Anna Nowak")));
        Give(cls, "Jan Kowalski");
        Assert.Empty(Awards(cls, "Anna Nowak"));
    }

    [Fact]
    public void Awards_belong_to_the_room_and_survive_deleting_the_lesson()
    {
        var cls = Class("Anna Nowak");
        Assert.True(_room.Session.Start(1, LessonInfo.Create("7b", "Pętle", new DateOnly(2026, 12, 26)), cls: cls));
        Give(cls, "Anna Nowak");
        _room.Saver.EndSession();
        Assert.True(_room.Store.Delete(_room.Store.List().Single().Name));

        Assert.Single(Awards(cls, "Anna Nowak"));
        var other = _rooms.Create("Sala 7");
        Assert.Null(other.Awards.For(Id(cls, "Anna Nowak")));
        Assert.Empty(other.Awards.Overview(_doors.Classes()).Classes.Single().Students.Single().Awards);
    }

    [Fact]
    public void New_link_replaces_the_old_one()
    {
        var cls = Class("Anna Nowak");
        Assert.Null(Overview().Classes.Single().LinkKey);
        var first = _room.Awards.NewLink(cls.Id);
        Assert.Equal(cls.Id, _room.Awards.ClassOfLink(first));

        var second = _room.Awards.NewLink(cls.Id);
        Assert.NotEqual(first, second);
        Assert.Null(_room.Awards.ClassOfLink(first));
        Assert.Equal(second, Overview().Classes.Single().LinkKey);
        Assert.Equal(cls.Id, Reopened().ClassOfLink(second));
        Assert.Null(_room.Awards.ClassOfLink(null));
        Assert.Null(_room.Awards.ClassOfLink(_room.Code)); // kod pokoju to nie klucz
    }

    [Fact]
    public void Broken_file_turns_awards_off_but_is_never_overwritten()
    {
        var cls = Class("Anna Nowak");
        Give(cls, "Anna Nowak");
        var good = File.ReadAllText(AwardsFile);
        File.WriteAllText(AwardsFile, good[..(good.Length / 2)]);

        var awards = Reopened();
        Assert.Null(awards.For(Id(cls, "Anna Nowak"))); // lekcja działa, tylko bez nagród
        Assert.Throws<InvalidOperationException>(() => awards.Overview(_doors.Classes()));
        Assert.Throws<InvalidOperationException>(() => awards.SaveKind(null, "Nowa", "🏅"));
        Assert.Throws<InvalidOperationException>(() => awards.NewLink(cls.Id));
        awards.MarkSeen(Id(cls, "Anna Nowak"), ["x"]);
        Assert.Equal(good[..(good.Length / 2)], File.ReadAllText(AwardsFile));

        File.WriteAllText(AwardsFile, good); // naprawiony plik działa bez restartu
        Assert.Single(awards.Overview(_doors.Classes()).Classes.Single().Students.Single().Awards);
        Assert.Single(awards.For(Id(cls, "Anna Nowak"))!.Awards);
    }

    [Fact]
    public void Award_that_could_not_be_saved_is_not_given()
    {
        var cls = Class("Anna Nowak");
        Give(cls, "Anna Nowak");
        var kind = Kind("Pomagam innym").Id;
        using (new FileStream(AwardsFile, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            if (!OperatingSystem.IsWindows()) return; // Linux pozwala podmienić otwarty plik
            Assert.ThrowsAny<SystemException>(() => _room.Awards.Give(kind, cls, Id(cls, "Anna Nowak")));
        }
        Assert.Single(Awards(cls, "Anna Nowak"));
    }
}

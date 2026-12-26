using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Samoocena w sesji zamka: tylko obecni, raz na ucznia i przeglądarkę, start i koniec niezależne od drzwi.</summary>
public class SelfAssessmentTests : IDisposable
{
    private const string PanelId = "0123456789abcdef0123456789abcdef";
    private static readonly string B1 = new('1', 32);
    private static readonly string B2 = new('2', 32);
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));
    private readonly LocalClock _clock = new("2026-12-07 10:00"); // poniedziałek, lekcja 3
    private readonly TestRooms _rooms;
    private readonly DoorLockService _doors;
    private readonly SchoolClass _a;
    private readonly SchoolClass _b;
    private readonly string _session;

    public SelfAssessmentTests()
    {
        _rooms = new TestRooms(_root);
        _doors = NewService();
        _doors.Connect("c1", PanelId);
        _a = _rooms.Room.Classes.Save(null, "4a", ["Anna Żak", "Jan Kowalski", "Ola Lis"])!;
        _b = _rooms.Room.Classes.Save(null, "5b", ["Ewa Nowak"])!;
        _doors.Open(PanelId, _a.Id);
        _doors.Enter(PanelId, _a.Students[0].Id);
        _doors.Enter(PanelId, _a.Students[1].Id);
        _session = _doors.Sessions(_rooms.Room.Code).Single().Id;
    }

    public void Dispose()
    {
        _rooms.Dispose();
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private DoorLockService NewService() => new(_root, _rooms.Registry, _clock);
    private string Student(int index) => _a.Students[index].Id;
    private SelfSubmitStatus Submit(string browser, int student, int grade = 4, string? reason = "Bo się starałam") =>
        _doors.SubmitSelfAssessment(browser, _session, Student(student), grade, reason);

    [Fact]
    public void Works_after_the_door_is_closed_and_the_bell_rang_and_lists_only_present_students()
    {
        Assert.Equal("waiting", _doors.SelfStudentView(B1).State);
        Assert.Equal(SelfSubmitStatus.NotOpen, Submit(B1, 0));
        _doors.Close(PanelId);
        Assert.True(_doors.StartSelfAssessment(_session));
        _clock.Now = "2026-12-07 10:36"; // przerwa – według zamka to już lekcja 4
        _doors.Maintain();

        var view = _doors.SelfStudentView(B1);
        Assert.Equal("open", view.State);
        Assert.Equal(["Anna Ż.", "Jan K."], view.Students.Select(s => s.Label));
        Assert.Equal(6, view.Descriptions.Count);
        Assert.Equal(SelfSubmitStatus.UnknownStudent, Submit(B1, 2)); // nieobecna
        Assert.Equal(SelfSubmitStatus.Ok, Submit(B1, 0));

        Assert.True(_doors.EndSelfAssessment(_session));
        Assert.False(_doors.EndSelfAssessment(_session));
        Assert.Equal(SelfSubmitStatus.NotOpen, Submit(B2, 1));
        var self = _doors.Session(_session)!.Self!;
        Assert.Equal(["Kowalski Jan"], self.Missing);
        Assert.Equal(("Żak Anna", 4, "Bo się starałam"), (self.Sent[0].Name, self.Sent[0].Grade, self.Sent[0].Reason));
    }

    [Fact]
    public void One_entry_per_student_and_per_browser_until_the_teacher_undoes_it()
    {
        _doors.StartSelfAssessment(_session);
        Assert.Equal(SelfSubmitStatus.Ok, Submit(B1, 0));
        Assert.Equal("sent", _doors.SelfStudentView(B1).State);
        Assert.Equal(["Jan K."], _doors.SelfStudentView(B2).Students.Select(s => s.Label));
        Assert.Equal(SelfSubmitStatus.BrowserAlreadySent, Submit(B1, 1));
        Assert.Equal(SelfSubmitStatus.StudentAlreadySent, Submit(B2, 0));

        // Koniec i wznowienie nie pozwalają wysłać drugi raz.
        _doors.EndSelfAssessment(_session);
        _doors.StartSelfAssessment(_session);
        Assert.Equal("sent", _doors.SelfStudentView(B1).State);

        Assert.True(_doors.UndoSelfAssessment(_session, Student(0)));
        Assert.False(_doors.UndoSelfAssessment(_session, Student(0)));
        Assert.Equal("open", _doors.SelfStudentView(B1).State);
        Assert.Equal(SelfSubmitStatus.Ok, Submit(B2, 0));
        Assert.Equal(SelfSubmitStatus.Ok, Submit(B1, 1));
    }

    [Theory]
    [InlineData(0, "ok")]
    [InlineData(7, "ok")]
    [InlineData(3, null)]
    [InlineData(3, " \n ")]
    public void Grade_and_reason_are_required(int grade, string? reason)
    {
        _doors.StartSelfAssessment(_session);
        Assert.Equal(SelfSubmitStatus.Invalid, Submit(B1, 0, grade, reason));
        Assert.Equal(SelfSubmitStatus.Invalid, Submit("zly", 0));
        Assert.Equal(SelfSubmitStatus.Invalid, Submit(B1, 0, 3, new string('x', DoorLockService.MaxReasonLength + 1)));
    }

    [Fact]
    public void Only_one_session_at_a_time_and_only_todays_with_someone_present()
    {
        Assert.False(_doors.StartSelfAssessment("obca"));
        _doors.StartSelfAssessment(_session);
        _doors.Open(PanelId, _b.Id);
        _doors.Enter(PanelId, _b.Students[0].Id);
        var other = _doors.Sessions(_rooms.Room.Code).Single(s => s.ClassName == "5b").Id;
        Assert.Contains("4a", Assert.Throws<ArgumentException>(() => _doors.StartSelfAssessment(other)).Message);
        _doors.EndSelfAssessment(_session);
        _doors.SetPresent(other, _b.Students[0].Id, false);
        Assert.Throws<ArgumentException>(() => _doors.StartSelfAssessment(other));

        _clock.Now = "2026-12-08 08:00";
        Assert.Throws<ArgumentException>(() => _doors.StartSelfAssessment(_session));
    }

    [Fact]
    public void Survives_restart_and_ends_with_the_day()
    {
        _doors.StartSelfAssessment(_session);
        Submit(B1, 0);
        var restarted = NewService();
        Assert.Equal("sent", restarted.SelfStudentView(B1).State);
        Assert.True(restarted.SelfDashboard().Sessions.Single().Active);

        var changed = 0;
        restarted.SelfAssessmentChanged += () => changed++;
        _clock.Now = "2026-12-08 00:01";
        restarted.Maintain();
        Assert.Equal(1, changed);
        Assert.Equal("waiting", restarted.SelfStudentView(B1).State);
        Assert.Empty(restarted.SelfDashboard().Sessions);
        Assert.Single(restarted.Session(_session)!.Self!.Sent);
    }

    [Fact]
    public void Entry_stays_after_roster_and_attendance_changes_and_goes_with_the_session()
    {
        _doors.StartSelfAssessment(_session);
        Submit(B1, 0);
        _rooms.Room.Classes.Save(_a.Id, "4a", ["Jan Kowalski"]);
        _doors.SetPresent(_session, Student(1), false);
        Assert.Equal("Żak Anna", _doors.Session(_session)!.Self!.Sent.Single().Name);
        Assert.Single(_doors.Sessions(_rooms.Room.Code)); // nikt nie jest obecny, ale wpis trzyma sesję w historii
        _doors.Close(PanelId);

        Assert.Equal(DoorSessionDelete.Ok, _doors.DeleteSession(_session));
        Assert.Equal("waiting", NewService().SelfStudentView(B2).State);
    }

    [Fact]
    public void Descriptions_are_validated_and_saved()
    {
        Assert.Throws<ArgumentException>(() => _doors.SetSelfDescriptions(["a"]));
        Assert.Throws<ArgumentException>(() => _doors.SetSelfDescriptions([new string('x', DoorLockService.MaxDescriptionLength + 1), "", "", "", "", ""]));
        _doors.SetSelfDescriptions(["  Nic   nie robiłem ", null, "c", "d", "e", "f"]);
        Assert.Equal(["Nic nie robiłem", "", "c", "d", "e", "f"], NewService().SelfDashboard().Descriptions);
    }
}

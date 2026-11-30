using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Rączka: prośby o pomoc w lekcji.</summary>
public class HelpHandTests
{
    private static int _connections;
    private static string C() => $"hand-conn-{Interlocked.Increment(ref _connections)}";

    private static (SessionService S, string Ania, string Bartek, string AniaId) Lesson(int tasks = 3, bool helpVisible = true)
    {
        var s = new SessionService();
        s.Start(tasks, helpVisible: helpVisible);
        var ania = s.Join("Ania", "Kowalska", C()).Token!;
        var bartek = s.Join("Bartek", "Nowak", C()).Token!;
        var aniaId = s.GetDashboard().Students.Single(x => x.FirstName == "Ania").Id;
        return (s, ania, bartek, aniaId);
    }

    [Fact]
    public void Raised_hand_is_visible_to_teacher_and_class_with_waiting_time_and_current_task()
    {
        var (s, ania, bartek, aniaId) = Lesson();
        var now = new DateTime(2026, 11, 26, 10, 0, 0, DateTimeKind.Utc);
        s.Now = () => now;
        Assert.True(s.RaiseHand(ania));
        Assert.False(s.RaiseHand(ania)); // już podniesiona
        now = now.AddSeconds(95);

        var hand = Assert.Single(s.GetDashboard().Hands!);
        Assert.Equal(new HandView(aniaId, "Ania Kowalska", 1, 95), hand);

        var bartekView = s.GetStudentView(bartek);
        Assert.True(bartekView.HelpVisible);
        Assert.Equal(aniaId, Assert.Single(bartekView.Hands!).StudentId);
        Assert.Null(bartekView.MyHand);

        var aniaView = s.GetStudentView(ania);
        Assert.Equal(95, aniaView.MyHand!.WaitingSeconds);
        Assert.Empty(aniaView.Hands!); // własnej prośby nie ma na pasku
    }

    [Fact]
    public void Hands_are_sorted_from_longest_waiting()
    {
        var (s, ania, bartek, aniaId) = Lesson();
        var now = DateTime.UtcNow;
        s.Now = () => now;
        s.RaiseHand(bartek);
        now = now.AddSeconds(10);
        s.RaiseHand(ania);
        Assert.Equal(["Bartek Nowak", "Ania Kowalska"], s.GetDashboard().Hands!.Select(h => h.Name));
    }

    [Fact]
    public void Task_number_follows_first_unapproved_task_and_is_null_when_all_done()
    {
        var (s, ania, _, aniaId) = Lesson(tasks: 2);
        s.RaiseHand(ania);
        Assert.True(s.Approve(aniaId, 1));
        Assert.Equal(2, s.GetDashboard().Hands![0].TaskNumber);
        Assert.True(s.Approve(aniaId, 2));
        Assert.Null(s.GetDashboard().Hands![0].TaskNumber);
    }

    [Fact]
    public void Hand_raised_at_a_task_shows_that_task_and_can_move_to_another_keeping_the_wait()
    {
        var (s, ania, _, aniaId) = Lesson(tasks: 3);
        var now = new DateTime(2026, 11, 27, 10, 0, 0, DateTimeKind.Utc);
        s.Now = () => now;
        Assert.True(s.Approve(aniaId, 1));
        Assert.True(s.RaiseHandFor(ania, 3));
        Assert.Equal(3, s.GetDashboard().Hands![0].TaskNumber); // nie bieżące (2), tylko wskazane
        Assert.False(s.RaiseHandFor(ania, 3)); // nic się nie zmienia
        Assert.False(s.RaiseHand(ania)); // ręka już w górze

        now = now.AddSeconds(30);
        Assert.True(s.RaiseHandFor(ania, 2));
        Assert.Equal(new HandView(aniaId, "Ania Kowalska", 2, 30), s.GetStudentView(ania).MyHand);

        Assert.True(s.LowerHand(ania));
        s.Now = () => DateTime.UtcNow.AddSeconds(SessionService.CooldownSeconds + 1);
        Assert.True(s.RaiseHand(ania)); // z nagłówka – znowu bieżące zadanie
        Assert.Equal(2, s.GetDashboard().Hands![0].TaskNumber);
    }

    [Fact]
    public void Hand_cannot_point_at_a_missing_task()
    {
        var (s, ania, _, _) = Lesson(tasks: 2);
        Assert.False(s.RaiseHandFor(ania, 5));
        Assert.False(s.RaiseHandFor("zly-token", 1));
        Assert.Empty(s.GetDashboard().Hands!);
    }

    [Fact]
    public void Student_and_teacher_can_lower_the_hand()
    {
        var (s, ania, _, aniaId) = Lesson();
        s.RaiseHand(ania);
        Assert.True(s.LowerHand(ania));
        Assert.False(s.LowerHand(ania));
        Assert.Empty(s.GetDashboard().Hands!);

        s.Now = () => DateTime.UtcNow.AddSeconds(SessionService.CooldownSeconds + 1);
        s.RaiseHand(ania);
        Assert.True(s.LowerHandByTeacher(aniaId));
        Assert.False(s.LowerHandByTeacher(aniaId));
        Assert.Empty(s.GetDashboard().Hands!);
    }

    [Fact]
    public void Student_who_lowered_the_hand_waits_before_asking_again()
    {
        var (s, ania, bartek, _) = Lesson();
        var now = DateTime.UtcNow;
        s.Now = () => now;
        s.RaiseHandFor(ania, 1);
        Assert.True(s.RaiseHandFor(ania, 2)); // przeniesienie prośby nie czeka
        s.LowerHand(ania);
        Assert.Equal(15, s.GetStudentView(ania).HandCooldown);
        Assert.Equal(0, s.GetStudentView(bartek).HandCooldown);
        now = now.AddSeconds(14.5);
        Assert.False(s.RaiseHand(ania));
        Assert.False(s.RaiseHandFor(ania, 1));
        Assert.Equal(1, s.GetStudentView(ania).HandCooldown);
        now = now.AddSeconds(0.5);
        Assert.True(s.RaiseHandFor(ania, 1));
    }

    [Fact]
    public void Hand_lowered_by_teacher_or_helper_can_be_raised_at_once()
    {
        var (s, ania, bartek, aniaId) = Lesson();
        s.RaiseHand(ania);
        s.LowerHandByTeacher(aniaId);
        Assert.True(s.RaiseHand(ania));
        Assert.Null(s.HelpWith(bartek, aniaId).Error);
        Assert.True(s.RaiseHand(ania));
    }

    [Fact]
    public void Withdrawn_task_can_be_submitted_again_after_a_while()
    {
        var s = new SessionService();
        s.Start(2, requireApproval: true);
        var ania = s.Join("Ania", "Kowalska", C()).Token!;
        var now = DateTime.UtcNow;
        s.Now = () => now;
        Assert.Null(s.Submit(ania, 1, null, null));
        s.Withdraw(ania, 1);
        Assert.Equal(15, s.GetStudentView(ania).Tasks[0].SubmitCooldown);
        Assert.NotNull(s.Submit(ania, 1, null, null));
        now = now.AddSeconds(15);
        Assert.Null(s.Submit(ania, 1, null, null));
        s.Reject(s.GetDashboard().Students[0].Id, 1, "popraw");
        Assert.Null(s.Submit(ania, 1, null, null)); // po „do poprawy” od razu
    }

    [Fact]
    public void Submission_is_unseen_until_opened_and_again_after_resubmitting()
    {
        var s = new SessionService();
        s.Start(1, requireApproval: true);
        var ania = s.Join("Ania", "Kowalska", C()).Token!;
        var id = s.GetDashboard().Students[0].Id;
        bool Seen() => s.GetDashboard().Students[0].Progress![0].Seen;
        Assert.False(s.MarkSeen(id, 1)); // jeszcze nie zgłoszone
        s.Submit(ania, 1, null, null);
        Assert.False(Seen());
        var version = s.GetDashboard().Version;
        Assert.True(s.MarkSeen(id, 1));
        Assert.True(Seen());
        Assert.True(s.GetDashboard().Version > version);
        s.Reject(id, 1, "popraw");
        s.Submit(ania, 1, null, null);
        Assert.False(Seen());
    }

    [Fact]
    public void Hand_survives_lost_connection_but_not_end_of_lesson()
    {
        var s = new SessionService();
        s.Start(2);
        var connection = C();
        var ania = s.Join("Ania", "Kowalska", connection).Token!;
        s.RaiseHand(ania);

        s.Disconnect(connection);
        Assert.Single(s.GetDashboard().Hands!);
        s.Connect(C(), ania);
        Assert.NotNull(s.GetStudentView(ania).MyHand);

        s.End();
        s.Start(2);
        Assert.Empty(s.GetDashboard().Hands!);
    }

    [Fact]
    public void Teacher_disconnecting_student_lowers_the_hand()
    {
        var (s, ania, _, aniaId) = Lesson();
        s.RaiseHand(ania);
        Assert.True(s.DisconnectStudent(aniaId));
        Assert.Empty(s.GetDashboard().Hands!);
    }

    [Fact]
    public void Going_to_help_lowers_the_hand_and_tells_the_asker_who_is_coming()
    {
        var s = new SessionService();
        s.Start(2);
        var aniaConnection = C();
        var ania = s.Join("Ania", "Kowalska", aniaConnection).Token!;
        var bartek = s.Join("Bartek", "Nowak", C()).Token!;
        var cela = s.Join("Cela", "Wiśniewska", C()).Token!;
        var aniaId = s.GetDashboard().Students.Single(x => x.FirstName == "Ania").Id;
        s.RaiseHand(ania);

        var result = s.HelpWith(bartek, aniaId);
        Assert.Null(result.Error);
        Assert.Equal("Bartek Nowak", result.HelperName);
        Assert.Equal([aniaConnection], result.AskerConnections);
        Assert.Empty(s.GetDashboard().Hands!);
        Assert.Null(s.GetStudentView(ania).MyHand);

        // Drugi pomocnik spóźnił się o chwilę.
        Assert.NotNull(s.HelpWith(cela, aniaId).Error);
    }

    [Fact]
    public void Student_with_raised_hand_cannot_help_and_nobody_helps_himself()
    {
        var (s, ania, bartek, aniaId) = Lesson();
        s.RaiseHand(ania);
        s.RaiseHand(bartek);
        Assert.Contains("opuść swoją rękę", s.HelpWith(bartek, aniaId).Error);
        Assert.NotNull(s.HelpWith(ania, aniaId).Error);
        Assert.Equal(2, s.GetDashboard().Hands!.Count);
    }

    [Fact]
    public void When_class_does_not_see_hands_only_teacher_gets_them()
    {
        var (s, ania, bartek, aniaId) = Lesson(helpVisible: false);
        s.RaiseHand(ania);
        Assert.False(s.GetDashboard().HelpVisible);
        Assert.Single(s.GetDashboard().Hands!);
        var view = s.GetStudentView(bartek);
        Assert.False(view.HelpVisible);
        Assert.Empty(view.Hands!);
        Assert.Equal(SessionService.HelpHidden, s.HelpWith(bartek, aniaId).Error);

        // Nauczyciel włącza widoczność w trakcie lekcji.
        Assert.True(s.SetHelpVisible(true));
        Assert.Single(s.GetStudentView(bartek).Hands!);
        Assert.Null(s.HelpWith(bartek, aniaId).Error);
    }

    [Fact]
    public void Help_is_visible_by_default_and_after_restore()
    {
        var s = new SessionService();
        s.Start(1);
        Assert.True(s.GetDashboard().HelpVisible);
        s.SetHelpVisible(false);
        s.End();
        s.Start(1);
        Assert.True(s.GetDashboard().HelpVisible);
    }

    [Fact]
    public void Hands_do_not_trigger_autosave_but_dashboard_version_grows()
    {
        var s = new SessionService();
        s.Start(2, LessonInfo.Create("7b", "Ułamki", new DateOnly(2026, 11, 26)));
        var ania = s.Join("Ania", "Kowalska", C()).Token!;
        var saved = s.Snapshot()!.Version;
        var dashboard = s.GetDashboard().Version;

        s.RaiseHand(ania);
        s.SetHelpVisible(false);
        Assert.Equal(saved, s.Snapshot()!.Version);
        Assert.True(s.GetDashboard().Version > dashboard);
        Assert.DoesNotContain("hand", s.Snapshot()!.State.ToJson(), StringComparison.OrdinalIgnoreCase);
    }
}

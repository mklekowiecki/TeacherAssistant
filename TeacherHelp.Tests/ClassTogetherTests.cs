using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Tryb „Klasa idzie razem”: granica klasy, którą przesuwa nauczyciel, i zachęta do pomagania.</summary>
public class ClassTogetherTests
{
    private static int _connections;
    private static string C() => $"class-{Interlocked.Increment(ref _connections)}";

    private static (SessionService S, string Ania, string Bartek) Lesson(int tasks = 5, bool helpVisible = true, bool approval = false)
    {
        var s = new SessionService();
        s.Start(tasks, LessonInfo.Create("7b", "Ułamki", new DateOnly(2026, 11, 28)), approval, helpVisible);
        return (s, s.Join("Ania", "A", C()).Token!, s.Join("Bartek", "B", C()).Token!);
    }

    private static StudentTaskView T(SessionService s, string token, int n) => s.GetStudentView(token).Tasks.Single(t => t.Number == n);
    private static void Do(SessionService s, string token, params int[] numbers)
    {
        foreach (var n in numbers) Assert.Null(s.Submit(token, n, null, null));
    }
    private static string Id(SessionService s, string name) => s.GetDashboard().Students.Single(x => x.FirstName == name).Id;

    [Fact]
    public void Off_by_default()
    {
        var (s, ania, _) = Lesson();
        Assert.Null(s.GetDashboard().ClassTask);
        Do(s, ania, 1);
        Assert.False(T(s, ania, 2).Locked);
        Assert.False(s.GetStudentView(ania).WaitingForClass);
    }

    [Fact]
    public void Finished_student_waits_with_points_until_teacher_moves_on()
    {
        var (s, ania, bartek) = Lesson();
        s.SetClassTask(1);
        var file = s.AddFile(Guid.NewGuid().ToString("N"), "a.pdf", 1, 2)!;
        Do(s, ania, 1);
        var view = s.GetStudentView(ania);
        Assert.True(view.WaitingForClass);
        Assert.Equal(1, view.MyPoints!.Total);
        Assert.True(T(s, ania, 1).NextHeld);
        Assert.True(T(s, ania, 2).Locked);
        Assert.Null(s.GetFileForStudent(file.Id, ania));
        Assert.NotNull(s.Submit(ania, 2, null, null));
        Assert.True(s.GetDashboard().Students[0].Progress![1].Held);
        Assert.False(s.GetDashboard().Students[1].Progress![1].Held); // Bartek: zwykła kolejność

        s.SetClassTask(2);
        Assert.False(T(s, ania, 2).Locked);
        Assert.False(s.GetStudentView(ania).WaitingForClass);
        Assert.True(T(s, bartek, 2).Locked);
        Do(s, bartek, 1);
        Assert.False(T(s, bartek, 2).Locked); // dogania bez czekania
    }

    [Fact]
    public void Waiting_starts_after_approval_not_after_submission()
    {
        var (s, ania, _) = Lesson(approval: true);
        s.SetClassTask(1);
        Do(s, ania, 1);
        Assert.False(s.GetStudentView(ania).WaitingForClass);
        s.Approve(Id(s, "Ania"), 1);
        Assert.True(s.GetStudentView(ania).WaitingForClass);
    }

    [Fact]
    public void Open_tasks_stay_open_but_normal_order_still_applies()
    {
        var (s, ania, bartek) = Lesson();
        Do(s, ania, 1, 2, 3);
        Do(s, bartek, 1);
        s.SetClassTask(2);
        Assert.False(T(s, ania, 4).Locked);
        Assert.False(s.GetStudentView(ania).WaitingForClass); // pracuje nad 4
        s.Reject(Id(s, "Ania"), 3, "popraw");
        Assert.False(T(s, ania, 3).Locked);
        Assert.True(T(s, ania, 4).Locked);
        Do(s, ania, 3);
        Assert.False(T(s, ania, 4).Locked);
        Do(s, ania, 4);
        Assert.True(T(s, ania, 5).Locked);
        Assert.True(s.GetStudentView(ania).WaitingForClass);
    }

    [Fact]
    public void Moving_back_does_not_close_and_switching_off_releases()
    {
        var (s, ania, bartek) = Lesson();
        s.SetClassTask(2);
        Do(s, ania, 1);
        s.SetClassTask(1);
        Assert.False(T(s, ania, 2).Locked);
        Do(s, bartek, 1);
        Assert.True(T(s, bartek, 2).Locked);
        s.SetClassTask(null);
        Assert.False(T(s, bartek, 2).Locked);
    }

    [Fact]
    public void Unlock_bypasses_the_limit()
    {
        var (s, ania, _) = Lesson();
        s.SetClassTask(1);
        Do(s, ania, 1);
        Assert.True(s.Unlock(Id(s, "Ania"), 2));
        Assert.False(T(s, ania, 2).Locked);
        Assert.False(s.GetStudentView(ania).WaitingForClass);
    }

    [Fact]
    public void Last_task_has_nothing_to_wait_for_until_one_is_added()
    {
        var (s, ania, _) = Lesson(tasks: 1);
        s.SetClassTask(1);
        Do(s, ania, 1);
        Assert.False(s.GetStudentView(ania).WaitingForClass);
        s.AddTask("nowe");
        Assert.True(s.GetStudentView(ania).WaitingForClass);
    }

    [Fact]
    public void Hidden_tasks_are_skipped()
    {
        var (s, ania, _) = Lesson();
        s.SetTaskHidden(3, true);
        Assert.False(s.SetClassTask(3));
        Assert.False(s.SetClassTask(6));
        s.SetClassTask(2);
        Do(s, ania, 1, 2);
        Assert.True(T(s, ania, 4).Locked);
        Assert.True(T(s, ania, 2).NextHeld);
        s.SetTaskHidden(2, true);
        Assert.Equal(1, s.GetDashboard().ClassTask);
        s.SetTaskHidden(1, true);
        Assert.Equal(4, s.GetDashboard().ClassTask);
        Assert.False(T(s, ania, 4).Locked); // pierwsze widoczne
    }

    [Fact]
    public void Helpers_are_counted_only_for_those_still_working()
    {
        var (s, ania, bartek) = Lesson();
        s.SetClassTask(1);
        Assert.Equal(0, s.GetStudentView(bartek).HelpersReady);
        Do(s, ania, 1);
        Assert.Equal(1, s.GetStudentView(bartek).HelpersReady);
        Assert.Equal(0, s.GetStudentView(ania).HelpersReady);
        s.RaiseHand(ania);
        Assert.Equal(0, s.GetStudentView(bartek).HelpersReady);
        s.LowerHand(ania);
        s.SetHelpVisible(false);
        Assert.Equal(0, s.GetStudentView(bartek).HelpersReady);
        s.SetHelpVisible(true);
        s.DisconnectStudent(Id(s, "Ania"));
        Assert.Equal(0, s.GetStudentView(bartek).HelpersReady);
    }

    [Fact]
    public void Switching_on_shows_requests_but_moving_on_respects_teachers_choice()
    {
        var (s, _, _) = Lesson(helpVisible: false);
        s.SetClassTask(1);
        Assert.True(s.GetDashboard().HelpVisible);
        s.SetHelpVisible(false);
        s.SetClassTask(2);
        Assert.False(s.GetDashboard().HelpVisible);
    }

    [Fact]
    public void Survives_save_and_template_starts_over()
    {
        var (s, ania, _) = Lesson();
        Do(s, ania, 1, 2, 3);
        s.SetClassTask(2);
        var json = s.Snapshot()!.State.ToJson();

        var r = new SessionService();
        r.Restore(LessonState.FromJson(json));
        Assert.Equal(2, r.GetDashboard().ClassTask);
        Assert.False(r.GetDashboard().Students[0].Progress![3].Locked);

        var template = new SessionService();
        template.Restore(LessonState.FromJson(json).AsTemplate(LessonInfo.Create("7c", "U", new DateOnly(2026, 11, 28))));
        Assert.Equal(1, template.GetDashboard().ClassTask);

        s.SetClassTask(null);
        r.End();
        r.Restore(s.Snapshot()!.State);
        Assert.Null(r.GetDashboard().ClassTask);
    }
}

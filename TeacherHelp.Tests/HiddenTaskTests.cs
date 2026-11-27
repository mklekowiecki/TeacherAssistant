using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Zadania ukryte przed całą klasą: uczeń ich nie widzi, a łańcuch blokad je pomija.</summary>
public class HiddenTaskTests
{
    private static readonly DateOnly Day = new(2026, 11, 27);
    private static int _connections;
    private static string C() => $"hidden-{Interlocked.Increment(ref _connections)}";

    private static StudentTaskView? TaskOf(SessionService s, string? token, int number) =>
        s.GetStudentView(token).Tasks.SingleOrDefault(t => t.Number == number);

    [Fact]
    public void Student_gets_no_trace_of_hidden_task_and_numbers_stay_as_teachers()
    {
        var s = new SessionService();
        s.Start(4);
        s.UpdateTask(3, "Niespodzianka", "<p>Sekret</p>");
        var file = s.AddFile(Guid.NewGuid().ToString("N"), "karta.pdf", 1, 3)!;
        var token = s.Join("Ala", "Nowak", C()).Token;

        Assert.True(s.SetTaskHidden(3, true));
        Assert.Equal([1, 2, 4], s.GetStudentView(token).Tasks.Select(t => t.Number));
        Assert.Null(TaskOf(s, token, 3));
        Assert.Null(s.GetFileForStudent(file.Id, token));
        Assert.Equal("Nie ma takiego zadania.", s.Submit(token, 3, "x", null));

        // Nauczyciel widzi je dalej.
        Assert.True(s.GetDashboard().Tasks[2].Hidden);
        Assert.Equal(4, s.GetDashboard().Tasks.Count);

        Assert.True(s.SetTaskHidden(3, false));
        Assert.Equal("Niespodzianka", TaskOf(s, token, 3)!.Title);
        Assert.False(s.SetTaskHidden(9, true));
    }

    [Fact]
    public void Hidden_task_drops_out_of_the_lock_chain()
    {
        var s = new SessionService();
        s.Start(4);
        var token = s.Join("Ala", "Nowak", C()).Token;
        s.SetTaskHidden(3, true);

        Assert.True(TaskOf(s, token, 4)!.Locked);
        Assert.Null(s.Submit(token, 1, null, null));
        Assert.True(TaskOf(s, token, 4)!.Locked);
        Assert.Null(s.Submit(token, 2, null, null));
        Assert.False(TaskOf(s, token, 4)!.Locked); // po 2 od razu 4

        // Po odkryciu łańcuch znowu biegnie przez 3: ono jest otwarte (2 zatwierdzone), a 4 czeka na nie.
        s.SetTaskHidden(3, false);
        Assert.False(TaskOf(s, token, 3)!.Locked);
        Assert.True(TaskOf(s, token, 4)!.Locked);
    }

    [Fact]
    public void Hidden_first_task_leaves_the_next_one_open()
    {
        var s = new SessionService();
        s.Start(2);
        var token = s.Join("Ala", "Nowak", C()).Token;
        s.SetTaskHidden(1, true);
        Assert.False(TaskOf(s, token, 2)!.Locked);
    }

    [Fact]
    public void Rehiding_keeps_work_in_stats_and_shows_it_again_after_reveal()
    {
        var s = new SessionService();
        s.Start(2);
        s.UpdateTask(2, null, null, requiresApproval: true);
        var token = s.Join("Ala", "Nowak", C()).Token;
        s.Submit(token, 1, null, null);
        Assert.Null(s.Submit(token, 2, "moja odpowiedź", null));
        var id = s.GetDashboard().Students.Single().Id;
        s.Approve(id, 2);

        s.SetTaskHidden(2, true);
        Assert.False(s.Withdraw(token, 2));
        var d = s.GetDashboard();
        Assert.Equal(1, d.Stats[1].DoneCount);
        Assert.Equal(100, d.Stats[1].Percent);
        Assert.Equal("moja odpowiedź", d.Students.Single().Progress![1].Text);
        Assert.Contains(";x;x", s.ExportCsv());

        s.SetTaskHidden(2, false);
        var t = TaskOf(s, token, 2)!;
        Assert.Equal(WorkStatus.Approved, t.Status);
        Assert.Equal("moja odpowiedź", t.ResultText);
    }

    [Fact]
    public void Raised_hand_points_at_first_visible_unfinished_task()
    {
        var s = new SessionService();
        s.Start(3);
        var token = s.Join("Ala", "Nowak", C()).Token;
        s.SetTaskHidden(1, true);
        s.RaiseHand(token);
        Assert.Equal(2, s.GetDashboard().Hands![0].TaskNumber);
    }

    [Fact]
    public void Hiding_does_not_start_the_lesson_and_moves_with_the_task()
    {
        var s = new SessionService();
        s.Start(3);
        s.Join("Ala", "Nowak", C());
        s.SetTaskHidden(1, true);
        Assert.False(s.GetDashboard().Started);
        Assert.True(s.MoveTask(1, 3));
        Assert.Equal([false, false, true], s.GetDashboard().Tasks.Select(t => t.Hidden));
    }

    [Fact]
    public void Editor_can_set_hidden_and_null_keeps_it()
    {
        var s = new SessionService();
        s.Start(1);
        s.UpdateTask(1, "A", null, hidden: true);
        Assert.True(s.GetDashboard().Tasks[0].Hidden);
        s.UpdateTask(1, "B", null);
        Assert.True(s.GetDashboard().Tasks[0].Hidden);
        s.UpdateTask(1, "B", null, hidden: false);
        Assert.False(s.GetDashboard().Tasks[0].Hidden);
    }

    [Fact]
    public void Hidden_is_saved_restored_and_kept_in_template()
    {
        var s = new SessionService();
        s.Start(3, LessonInfo.Create("7b", "Ułamki", Day));
        s.SetTaskHidden(2, true);
        var json = s.Snapshot()!.State.ToJson();
        Assert.Contains("\"hidden\": true", json);

        var restored = new SessionService();
        restored.Restore(LessonState.FromJson(json));
        Assert.Equal([false, true, false], restored.GetDashboard().Tasks.Select(t => t.Hidden));

        var other = new SessionService();
        other.Restore(LessonState.FromJson(json).AsTemplate(LessonInfo.Create("7c", "Ułamki", Day)));
        Assert.Equal([false, true, false], other.GetDashboard().Tasks.Select(t => t.Hidden));
    }

    [Fact]
    public void Old_saves_without_hidden_load_as_visible()
    {
        var json = """
            { "format": 2, "className": "7b", "topic": "Stary", "date": "2026-11-20", "rosterOnly": false,
              "tasks": [ { "number": 1, "title": "A" } ], "students": [] }
            """;
        var s = new SessionService();
        s.Restore(LessonState.FromJson(json));
        Assert.False(s.GetDashboard().Tasks[0].Hidden);
    }
}

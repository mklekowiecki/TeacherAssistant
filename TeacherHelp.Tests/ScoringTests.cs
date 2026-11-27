using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Punktacja: punkty za zatwierdzone zadania i za pomoc, liczone ze stanu i konfigurowane w sesji.</summary>
public class ScoringTests
{
    private static int _connections;
    private static string C() => $"score-conn-{Interlocked.Increment(ref _connections)}";
    private static readonly DateOnly Day = new(2026, 11, 27);

    private static (SessionService S, string Ania, string AniaId) Lesson(Scoring? scoring = null, int tasks = 3)
    {
        var s = new SessionService();
        s.Start(tasks, LessonInfo.Create("7b", "Ułamki", Day), scoring: scoring);
        var ania = s.Join("Ania", "Kowalska", C()).Token!;
        var aniaId = s.GetDashboard().Students.Single().Id;
        return (s, ania, aniaId);
    }

    private static Points PointsOf(SessionService s, string id) => s.GetDashboard().Students.Single(x => x.Id == id).Points!;

    [Fact]
    public void Default_scoring_is_one_point_for_task_and_one_for_help()
    {
        var (s, ania, id) = Lesson();
        Assert.Equal(new Scoring(1, 1), s.GetDashboard().Scoring);
        s.Submit(ania, 1, null, null);
        s.AddHelp(id, 1);
        Assert.Equal(new Points(1, 1, 1, 1), PointsOf(s, id));
        Assert.Equal(2, PointsOf(s, id).Total);
    }

    [Fact]
    public void Task_points_follow_approved_state_withdraw_and_rejection()
    {
        var (s, ania, id) = Lesson(new Scoring(2, 1));
        s.Submit(ania, 1, null, null); // bez zatwierdzania – od razu zatwierdzone
        Assert.Equal(2, PointsOf(s, id).TaskPoints);
        Assert.True(s.Withdraw(ania, 1));
        Assert.Equal(0, PointsOf(s, id).TaskPoints);
        s.Approve(id, 1);
        Assert.Equal(2, PointsOf(s, id).TaskPoints);
        s.Reject(id, 1, "Popraw");
        Assert.Equal(0, PointsOf(s, id).TaskPoints);
    }

    [Fact]
    public void Help_counter_goes_up_and_down_but_never_below_zero()
    {
        var (s, _, id) = Lesson();
        Assert.False(s.AddHelp(id, -1));
        Assert.True(s.AddHelp(id, 1));
        Assert.True(s.AddHelp(id, 1));
        Assert.True(s.AddHelp(id, -1));
        Assert.Equal(1, PointsOf(s, id).HelpCount);
        Assert.False(s.AddHelp(id, 2)); // tylko po jednej
        Assert.False(s.AddHelp("nie-ma", 1));
    }

    [Fact]
    public void Changing_scoring_recalculates_points_and_student_sees_breakdown()
    {
        var (s, ania, id) = Lesson();
        s.Submit(ania, 1, null, null);
        s.Submit(ania, 2, null, null);
        s.AddHelp(id, 1);
        Assert.True(s.SetScoring(3, 5));
        Assert.Equal(new Points(2, 1, 6, 5), PointsOf(s, id));

        var view = s.GetStudentView(ania);
        Assert.Equal(new Points(2, 1, 6, 5), view.MyPoints);
        Assert.Equal(new Scoring(3, 5), view.Scoring);

        Assert.False(s.SetScoring(11, 1));
        Assert.False(s.SetScoring(1, -1));
        Assert.Equal(new Scoring(3, 5), s.GetDashboard().Scoring);
    }

    [Fact]
    public void Invalid_scoring_at_start_is_rejected()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => new SessionService().Start(3, scoring: new Scoring(11, 1)));
    }

    [Fact]
    public void Scoring_and_help_counts_survive_save_and_restore()
    {
        var (s, ania, id) = Lesson(new Scoring(2, 3));
        s.Submit(ania, 1, null, null);
        s.AddHelp(id, 1);
        s.AddHelp(id, 1);
        var json = s.Snapshot()!.State.ToJson();

        var restored = new SessionService();
        Assert.True(restored.Restore(LessonState.FromJson(json)));
        Assert.Equal(new Scoring(2, 3), restored.GetDashboard().Scoring);
        var student = restored.GetDashboard().Students.Single();
        Assert.Equal(new Points(1, 2, 2, 6), student.Points);
    }

    [Fact]
    public void Help_change_triggers_autosave_version()
    {
        var (s, _, id) = Lesson();
        var before = s.Snapshot()!.Version;
        s.AddHelp(id, 1);
        Assert.True(s.Snapshot()!.Version > before);
        before = s.Snapshot()!.Version;
        s.SetScoring(2, 2);
        Assert.True(s.Snapshot()!.Version > before);
    }

    [Fact]
    public void Old_save_without_scoring_gets_default_scoring()
    {
        var (s, ania, _) = Lesson();
        s.Submit(ania, 1, null, null);
        var state = s.Snapshot()!.State with { PointsPerTask = null, PointsPerHelp = null };
        var restored = new SessionService();
        restored.Restore(state);
        Assert.Equal(Scoring.Default, restored.GetDashboard().Scoring);
        Assert.Equal(0, restored.GetDashboard().Students.Single().Points!.HelpCount);
    }

    [Fact]
    public void Csv_has_point_columns_and_import_brings_back_scoring_and_help()
    {
        var (s, ania, id) = Lesson(new Scoring(2, 3), tasks: 2);
        s.Submit(ania, 1, null, null);
        s.AddHelp(id, 1);
        var csv = s.ExportCsv();
        var lines = csv.Split(Environment.NewLine);
        Assert.Equal("Imię;Nazwisko;Zadanie 1;Zadanie 2;Pomoc;Punkty za zadania (×2);Punkty za pomoc (×3);Punkty razem", lines[0]);
        Assert.Equal("Ania;Kowalska;x;;1;2;3;5", lines[1]);

        var imported = new SessionService();
        Assert.True(imported.Import(csv));
        var d = imported.GetDashboard();
        Assert.Equal(2, d.Tasks.Count); // kolumny punktów to nie zadania
        Assert.Equal(new Scoring(2, 3), d.Scoring);
        Assert.Equal(new Points(1, 1, 2, 3), d.Students.Single().Points);
    }

    [Fact]
    public void Old_csv_without_point_columns_still_imports()
    {
        var s = new SessionService();
        Assert.True(s.Import("Imię;Nazwisko;Zadanie 1;Zadanie 2\nAla;Kot;x;\n"));
        var d = s.GetDashboard();
        Assert.Equal(2, d.Tasks.Count);
        Assert.Equal(Scoring.Default, d.Scoring);
        Assert.Equal(new Points(1, 0, 1, 0), d.Students.Single().Points);
    }
}

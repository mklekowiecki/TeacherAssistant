using TeacherHelp.Session;

namespace TeacherHelp.Tests;

public class SessionServiceTests
{
    private static int _connections;
    /// <summary>Nowe połączenie przeglądarki.</summary>
    private static string C() => $"conn-{Interlocked.Increment(ref _connections)}";

    [Fact]
    public void Student_sees_waiting_until_session_starts()
    {
        var s = new SessionService();
        Assert.Equal("waiting", s.GetStudentView(null).State);
        Assert.Equal(JoinStatus.NoSession, s.Join("Ala", "Nowak", C()).Status);

        s.Start(3);
        Assert.Equal("login", s.GetStudentView(null).State);
    }

    [Fact]
    public void Start_creates_numbered_tasks_and_cannot_start_twice()
    {
        var s = new SessionService();
        Assert.True(s.Start(3));
        Assert.False(s.Start(5));
        Assert.Equal([1, 2, 3], s.GetDashboard().Tasks.Select(t => t.Number));
    }

    [Fact]
    public void Full_name_is_unique_case_insensitive_and_trimmed()
    {
        var s = new SessionService();
        s.Start(1);
        Assert.Equal(JoinStatus.Ok, s.Join("  Kuba ", " Nowak  ", C()).Status);
        Assert.Equal(JoinStatus.NameTaken, s.Join("kuba", "NOWAK", C()).Status);
        Assert.Equal(JoinStatus.Ok, s.Join("Kuba", "Kowalski", C()).Status);
        Assert.Equal(JoinStatus.Ok, s.Join("Anna  Maria", "Nowak", C()).Status);
        Assert.Equal(JoinStatus.InvalidName, s.Join("   ", "Nowak", C()).Status);
        Assert.Equal(JoinStatus.InvalidName, s.Join("Kuba", "", C()).Status);
        Assert.Equal(JoinStatus.InvalidName, s.Join(new string('a', 41), "Nowak", C()).Status);

        var students = s.GetDashboard().Students;
        Assert.Equal(["Kuba Nowak", "Kuba Kowalski", "Anna Maria Nowak"], students.Select(st => st.Name));
        Assert.Equal(("Kuba", "Nowak"), (students[0].FirstName, students[0].LastName));
        Assert.All(students, st => Assert.True(st.Connected));
    }

    private static StudentTaskView TaskOf(SessionService s, string? token, int number) => s.GetStudentView(token).Tasks[number - 1];

    [Fact]
    public void Next_task_is_locked_until_previous_is_approved()
    {
        var s = new SessionService();
        s.Start(3);
        s.UpdateTask(2, "Pętle", "<p>Treść</p>");
        var token = s.Join("Ala", "Nowak", C()).Token;

        Assert.False(TaskOf(s, token, 1).Locked);
        var locked = TaskOf(s, token, 2);
        Assert.True(locked.Locked);
        Assert.Equal("Pętle", locked.Title);
        Assert.Null(locked.Description); // treści zablokowanego zadania serwer nie wysyła
        Assert.Equal("To zadanie jest jeszcze zablokowane.", s.Submit(token, 2, null, null));

        // Zadanie bez zatwierdzania: zgłoszenie od razu zatwierdza i odsłania następne.
        Assert.Null(s.Submit(token, 1, "gotowe", null));
        Assert.Equal(WorkStatus.Approved, TaskOf(s, token, 1).Status);
        Assert.True(TaskOf(s, token, 1).CanWithdraw);
        Assert.False(TaskOf(s, token, 2).Locked);
        Assert.Equal("<p>Treść</p>", TaskOf(s, token, 2).Description);
        Assert.True(TaskOf(s, token, 3).Locked);

        // Cofnięcie zgłoszenia znowu blokuje następne zadanie; odpowiedź zostaje do poprawienia.
        Assert.True(s.Withdraw(token, 1));
        Assert.Equal(WorkStatus.New, TaskOf(s, token, 1).Status);
        Assert.Equal("gotowe", TaskOf(s, token, 1).ResultText);
        Assert.True(TaskOf(s, token, 2).Locked);
        Assert.False(s.Withdraw(token, 1));
        Assert.Equal("Nie ma takiego zadania.", s.Submit(token, 9, null, null));
        Assert.Equal("Nie ma takiego zadania.", s.Submit("nieznany", 1, null, null));
    }

    [Fact]
    public void Task_requiring_approval_goes_through_teacher_with_comment()
    {
        var s = new SessionService();
        s.Start(2);
        s.UpdateTask(1, null, null, requiresApproval: true);
        var token = s.Join("Ala", "Nowak", C()).Token;
        var id = s.GetDashboard().Students.Single().Id;

        Assert.Null(s.Submit(token, 1, "x = 5", null));
        Assert.Equal(WorkStatus.Submitted, TaskOf(s, token, 1).Status);
        Assert.True(TaskOf(s, token, 2).Locked); // czeka na nauczyciela
        Assert.Equal("To zadanie jest już zgłoszone.", s.Submit(token, 1, "inaczej", null));
        Assert.Equal(1, s.GetDashboard().Stats[0].PendingCount);

        Assert.Throws<FormatException>(() => s.Reject(id, 1, "  "));
        Assert.True(s.Reject(id, 1, "Sprawdź znak"));
        var rejected = TaskOf(s, token, 1);
        Assert.Equal((WorkStatus.NeedsWork, "Sprawdź znak"), (rejected.Status, rejected.Comment));
        Assert.Null(rejected.ResultText); // uczeń zaczyna od pustego pola…
        Assert.Equal("x = 5", s.GetDashboard().Students.Single().Progress![0].Text); // …a nauczyciel widzi ostatnie zgłoszenie
        Assert.False(s.Reject(id, 1, "znowu")); // nic nie czeka

        Assert.Null(s.Submit(token, 1, "x = -5", null));
        Assert.Equal("Sprawdź znak", TaskOf(s, token, 1).Comment); // komentarz zostaje przy nowym zgłoszeniu
        Assert.True(s.Withdraw(token, 1));
        s.Now = () => DateTime.UtcNow.AddSeconds(SessionService.CooldownSeconds + 1);
        Assert.Equal(WorkStatus.NeedsWork, TaskOf(s, token, 1).Status); // wraca do „do poprawy”
        Assert.Equal("x = -5", TaskOf(s, token, 1).ResultText);
        Assert.Null(s.Submit(token, 1, "x = -5", null));

        Assert.True(s.Approve(id, 1));
        var approved = TaskOf(s, token, 1);
        Assert.Equal((WorkStatus.Approved, null, false), (approved.Status, approved.Comment, approved.CanWithdraw));
        Assert.False(s.Withdraw(token, 1)); // zatwierdzone przez nauczyciela
        Assert.False(TaskOf(s, token, 2).Locked);
        Assert.Equal([1], s.GetDashboard().Students.Single().Done);
    }

    [Fact]
    public void Teacher_can_unlock_next_task_or_approve_without_submission()
    {
        var s = new SessionService();
        s.Start(3);
        var token = s.Join("Ala", "Nowak", C()).Token;
        var id = s.GetDashboard().Students.Single().Id;

        Assert.True(s.Unlock(id, 2));
        Assert.False(s.Unlock(id, 2));
        Assert.False(TaskOf(s, token, 2).Locked);
        Assert.Equal(WorkStatus.New, TaskOf(s, token, 1).Status); // poprzednie zostaje, jak było
        Assert.True(TaskOf(s, token, 3).Locked);

        Assert.True(s.Approve(id, 2)); // bez zgłoszenia
        Assert.False(TaskOf(s, token, 3).Locked);
        Assert.False(s.Approve(id, 2));
        Assert.False(s.Approve("nieznany", 1));
    }

    [Fact]
    public void Turning_approval_off_approves_waiting_submissions()
    {
        var s = new SessionService();
        s.Start(2);
        s.UpdateTask(1, null, null, requiresApproval: true);
        var token = s.Join("Ala", "Nowak", C()).Token;
        s.Submit(token, 1, null, null);

        Assert.True(s.UpdateTask(1, null, null)); // bez zmiany ustawienia
        Assert.Equal(WorkStatus.Submitted, TaskOf(s, token, 1).Status);
        Assert.True(s.UpdateTask(1, null, null, requiresApproval: false));
        Assert.Equal(WorkStatus.Approved, TaskOf(s, token, 1).Status);
    }

    [Fact]
    public void Result_images_belong_to_the_student_who_sent_them()
    {
        var s = new SessionService();
        s.Start(1);
        var ala = s.Join("Ala", "Nowak", C()).Token;
        var ola = s.Join("Ola", "Kot", C()).Token;
        var image = Guid.NewGuid().ToString("N");

        Assert.False(s.AddResultImage(ala, image, "image/svg+xml"));
        Assert.True(s.AddResultImage(ala, image, "image/png"));
        Assert.Equal("Nie udało się dołączyć obrazka – wklej go jeszcze raz.", s.Submit(ola, 1, null, [image]));
        Assert.Equal("Możesz dołączyć najwyżej 3 obrazki.",
            s.Submit(ala, 1, null, [.. Enumerable.Range(0, 4).Select(_ => Guid.NewGuid().ToString("N"))]));
        Assert.Null(s.Submit(ala, 1, null, [image]));

        Assert.Equal([image], TaskOf(s, ala, 1).ResultImages);
        Assert.Equal("image/png", s.GetResultImageType(image, ala, teacher: false));
        Assert.Null(s.GetResultImageType(image, ola, teacher: false));
        Assert.Equal("image/png", s.GetResultImageType(image, null, teacher: true));
    }

    [Fact]
    public void Files_of_locked_tasks_are_not_given_to_student()
    {
        var s = new SessionService();
        s.Start(2);
        var token = s.Join("Ala", "Nowak", C()).Token;
        var file = s.AddFile(Guid.NewGuid().ToString("N"), "karta.pdf", 1, 2)!;

        Assert.Empty(TaskOf(s, token, 2).Files);
        Assert.Null(s.GetFileForStudent(file.Id, token));
        s.Submit(token, 1, null, null);
        Assert.Single(TaskOf(s, token, 2).Files);
        Assert.NotNull(s.GetFileForStudent(file.Id, token));
    }

    [Fact]
    public void Percent_is_relative_to_logged_in_students()
    {
        var s = new SessionService();
        s.Start(2);
        var a = s.Join("A", "Nowak", C()).Token;
        s.Join("B", "Nowak", C());
        var c = s.Join("C", "Nowak", C()).Token;
        s.Submit(a, 1, null, null);
        s.Submit(c, 1, null, null);

        var stats = s.GetDashboard().Stats;
        Assert.Equal(67, stats[0].Percent);
        Assert.Equal(2, stats[0].DoneCount);
        Assert.Equal(0, stats[1].Percent);
    }

    [Fact]
    public void Percent_is_zero_without_students()
    {
        var s = new SessionService();
        s.Start(1);
        Assert.Equal(0, s.GetDashboard().Stats.Single().Percent);
    }

    [Fact]
    public void Removing_student_invalidates_token_and_frees_login()
    {
        var s = new SessionService();
        s.Start(1);
        var token = s.Join("Kupa", "Nowak", C()).Token;
        var id = s.GetDashboard().Students.Single().Id;

        Assert.True(s.RemoveStudent(id));
        Assert.Equal("login", s.GetStudentView(token).State);
        Assert.Empty(s.GetDashboard().Students);
        Assert.Equal(JoinStatus.Ok, s.Join("Kupa", "Nowak", C()).Status);
    }

    [Fact]
    public void Tasks_can_be_added_and_renamed_during_session()
    {
        var s = new SessionService();
        s.Start(2);
        var added = s.AddTask("  Bonus  ");
        Assert.Equal(new TaskItem(3, "Bonus"), added);

        Assert.True(s.RenameTask(1, "Wstęp"));
        Assert.True(s.RenameTask(3, "   "));
        Assert.False(s.RenameTask(4, "x"));
        Assert.Equal(["Wstęp", null, null], s.GetDashboard().Tasks.Select(t => t.Title));
    }

    [Fact]
    public void End_clears_everything()
    {
        var s = new SessionService();
        s.Start(2);
        var token = s.Join("Ala", "Nowak", C()).Token;
        Assert.True(s.End());

        Assert.Equal("waiting", s.GetStudentView(token).State);
        var d = s.GetDashboard();
        Assert.False(d.Active);
        Assert.Empty(d.Tasks);
        Assert.Empty(d.Students);
        Assert.Null(s.AddTask("x"));
    }

    [Fact]
    public void Version_increases_and_changed_fires_on_every_mutation()
    {
        var s = new SessionService();
        var fired = 0;
        s.Changed += () => fired++;

        s.Start(1);
        var v1 = s.GetDashboard().Version;
        var token = s.Join("Ala", "Nowak", C()).Token;
        s.Submit(token, 1, null, null);

        Assert.Equal(3, fired);
        Assert.True(s.GetDashboard().Version > v1);
    }

    [Fact]
    public void Csv_has_header_rows_percent_and_escapes_formulas()
    {
        var s = new SessionService();
        s.Start(2);
        s.RenameTask(2, "Pętle; for");
        var token = s.Join("=HYPERLINK()", "Nowak", C()).Token;
        s.Submit(token, 1, null, null);

        var lines = s.ExportCsv().TrimEnd().Split(Environment.NewLine);
        Assert.Equal("Imię;Nazwisko;Zadanie 1;\"2. Pętle; for\";Pomoc;Punkty za zadania (×1);Punkty za pomoc (×1);Punkty razem", lines[0]);
        Assert.Equal("'=HYPERLINK();Nowak;x;;0;1;0;1", lines[1]);
        Assert.Equal("Procent;;100%;0%", lines[2]);
    }

    [Fact]
    public void Files_are_split_into_general_and_per_task_for_students()
    {
        var s = new SessionService();
        s.Start(2);
        var token = s.Join("Ala", "Nowak", C()).Token;

        Assert.NotNull(s.AddFile("g", "plan.pdf", 10, null));
        Assert.NotNull(s.AddFile("t2", "dane.csv", 20, 2));
        Assert.Null(s.AddFile("t3", "x.txt", 1, 3));
        s.Submit(token, 1, null, null); // pliki zadania 2 widać dopiero po odsłonięciu zadania

        var view = s.GetStudentView(token);
        Assert.Equal(["plan.pdf"], view.Files.Select(f => f.Name));
        Assert.Empty(view.Tasks[0].Files);
        Assert.Equal(["dane.csv"], view.Tasks[1].Files.Select(f => f.Name));
        Assert.Equal(2, s.GetDashboard().Files.Count);
    }

    [Fact]
    public void File_name_is_stripped_of_path_and_control_chars()
    {
        var s = new SessionService();
        s.Start(1);
        Assert.Equal("zad1.py", s.AddFile("a", @"C:\Users\nauczyciel\zad1.py", 1, null)!.Name);
        Assert.Equal("a.txt", s.AddFile("b", "../../a\u0007.txt", 1, null)!.Name);
        Assert.Equal("plik", s.AddFile("c", "  ", 1, null)!.Name);
    }

    [Fact]
    public void Files_can_be_removed_and_disappear_when_session_ends()
    {
        var s = new SessionService();
        Assert.Null(s.AddFile("a", "x", 1, null));
        s.Start(1);
        s.AddFile("a", "a.txt", 1, null);
        s.AddFile("b", "b.txt", 1, 1);

        Assert.True(s.RemoveFile("a"));
        Assert.False(s.RemoveFile("a"));
        Assert.Null(s.GetFile("a"));
        Assert.NotNull(s.GetFile("b"));

        s.End();
        Assert.Null(s.GetFile("b"));
        s.Start(1);
        Assert.Empty(s.GetDashboard().Files);
    }

    [Fact]
    public void Import_restores_exported_session_with_all_students_disconnected()
    {
        var source = new SessionService();
        source.Start(3);
        source.RenameTask(2, "Pętle; \"for\"");
        var ala = source.Join("Ala", "Nowak", C()).Token;
        var hacker = source.Join("=1+1", "-Kowalski", C()).Token;
        var ids = source.GetDashboard().Students.Select(st => st.Id).ToList();
        source.Submit(ala, 1, null, null);
        source.Approve(ids[0], 3); // nauczyciel może zatwierdzić też zablokowane zadanie
        source.Approve(ids[1], 2);
        var csv = source.ExportCsv();

        var s = new SessionService();
        Assert.True(s.Import(csv));
        Assert.False(s.Import(csv)); // sesja już trwa

        var d = s.GetDashboard();
        Assert.True(d.Active);
        Assert.Equal([null, "Pętle; \"for\"", null], d.Tasks.Select(t => t.Title));
        Assert.Equal(["Ala Nowak", "=1+1 -Kowalski"], d.Students.Select(st => st.Name));
        Assert.Equal([1, 3], d.Students[0].Done);
        Assert.Equal([2], d.Students[1].Done);
        Assert.All(d.Students, st => Assert.False(st.Connected));
        Assert.Equal(source.ExportCsv(), s.ExportCsv());
    }

    [Fact]
    public void Student_returns_to_imported_session_by_picking_themselves_or_typing_name()
    {
        var s = new SessionService();
        s.Import("Imię;Nazwisko;Zadanie 1\nAla;Nowak;x\nOla;Kot;\nProcent;;50%\n");

        var view = s.GetStudentView(null);
        Assert.Equal("login", view.State);
        Assert.Equal(["Ala Nowak", "Ola Kot"], view.Disconnected.Select(c => c.Name));

        var ala = s.Claim(view.Disconnected[0].Id, C());
        Assert.Equal(JoinStatus.Ok, ala.Status);
        Assert.Equal(JoinStatus.NotAvailable, s.Claim(view.Disconnected[0].Id, C()).Status);
        Assert.Equal(JoinStatus.NotAvailable, s.Claim("nieznany", C()).Status);
        Assert.Equal("Ala Nowak", s.GetStudentView(ala.Token).Name);
        Assert.True(s.GetStudentView(ala.Token).Tasks.Single().Done);
        Assert.Equal(["Ola Kot"], s.GetStudentView(null).Disconnected.Select(c => c.Name));

        // Wpisanie tego samego imienia i nazwiska też łączy z zapisanym uczniem (zamiast tworzyć nowego).
        Assert.Equal(JoinStatus.NameTaken, s.Join("ala", "nowak", C()).Status);
        Assert.Equal(JoinStatus.Ok, s.Join("ola", "kot", C()).Status);
        Assert.Equal(2, s.GetDashboard().Students.Count);
        Assert.Empty(s.GetStudentView(null).Disconnected);
    }

    [Fact]
    public void New_student_can_join_imported_session()
    {
        var s = new SessionService();
        s.Import("Imię;Nazwisko;Zadanie 1;Zadanie 2\nAla;Nowak;x;\n");

        var nowy = s.Join("Jan", "Nowy", C());
        Assert.Equal(JoinStatus.Ok, nowy.Status);
        Assert.Equal("Jan Nowy", s.GetStudentView(nowy.Token).Name);
        Assert.All(s.GetStudentView(nowy.Token).Tasks, t => Assert.False(t.Done));
        Assert.Equal(["Ala Nowak"], s.GetStudentView(null).Disconnected.Select(c => c.Name));
        Assert.Equal(["Ala Nowak", "Jan Nowy"], s.GetDashboard().Students.Select(st => st.Name));
        Assert.Equal(50, s.GetDashboard().Stats[0].Percent);
    }

    [Fact]
    public void Student_who_closed_browser_appears_on_list_and_can_return_with_progress()
    {
        var s = new SessionService();
        s.Start(2);
        var oldTab = C();
        var oldToken = s.Join("Ala", "Nowak", oldTab).Token;
        s.Submit(oldToken, 1, null, null);
        s.Connect(oldTab, oldToken);
        Assert.Empty(s.GetStudentView(null).Disconnected);

        // Odświeżenie strony: nowe połączenie z tym samym tokenem, potem zamknięcie starego – uczeń zostaje połączony.
        var refreshed = C();
        s.Connect(refreshed, oldToken);
        s.Disconnect(oldTab);
        Assert.Empty(s.GetStudentView(null).Disconnected);
        Assert.True(s.GetDashboard().Students.Single().Connected);
        Assert.Equal(JoinStatus.NameTaken, s.Join("Ala", "Nowak", C()).Status);

        // Zamknięcie przeglądarki: uczeń trafia na listę, a nauczyciel widzi go jako niepołączonego.
        s.Disconnect(refreshed);
        var choice = s.GetStudentView(null).Disconnected.Single();
        Assert.Equal("Ala Nowak", choice.Name);
        Assert.False(s.GetDashboard().Students.Single().Connected);

        // Powrót z wyczyszczoną pamięcią przeglądarki: wybór z listy przywraca postęp, stary token przestaje działać.
        var back = s.Claim(choice.Id, C());
        Assert.Equal(JoinStatus.Ok, back.Status);
        Assert.True(s.GetStudentView(back.Token).Tasks[0].Done);
        Assert.Equal("login", s.GetStudentView(oldToken).State);
        Assert.Empty(s.GetStudentView(null).Disconnected);
        Assert.Single(s.GetDashboard().Students);
    }

    [Fact]
    public void Connection_changes_bump_version_only_when_student_goes_online_or_offline()
    {
        var s = new SessionService();
        s.Start(1);
        var tab = C();
        var token = s.Join("Ala", "Nowak", tab).Token;
        var fired = 0;
        s.Changed += () => fired++;

        s.Connect(tab, token);       // już połączony tą kartą
        s.Connect(C(), token);       // druga karta
        s.Connect(C(), "nieznany");  // obcy token
        Assert.Equal(0, fired);

        s.Disconnect(tab);
        Assert.Equal(0, fired);      // została druga karta
    }

    [Fact]
    public void Teacher_can_disconnect_student_who_keeps_progress()
    {
        var s = new SessionService();
        s.Start(2);
        var token = s.Join("Ala", "Nowak", C()).Token;
        var id = s.GetDashboard().Students.Single().Id;
        s.Approve(id, 2);

        Assert.True(s.DisconnectStudent(id));
        Assert.False(s.DisconnectStudent(id));
        Assert.Equal("login", s.GetStudentView(token).State);
        Assert.False(s.GetDashboard().Students.Single().Connected);

        var back = s.Claim(s.GetStudentView(null).Disconnected.Single().Id, C()).Token;
        Assert.Equal([false, true], s.GetStudentView(back).Tasks.Select(t => t.Done));
    }

    [Fact]
    public void Import_accepts_old_single_column_format_and_comma_separator()
    {
        var s = new SessionService();
        Assert.True(s.Import("\uFEFFUczeń,Zadanie 1,2. Wstęp\r\nJan Maria Kowalski,,x\r\nProcent,0%,100%\r\n"));
        var student = s.GetDashboard().Students.Single();
        Assert.Equal(("Jan Maria", "Kowalski"), (student.FirstName, student.LastName));
        Assert.Equal([2], student.Done);
        Assert.Equal([null, "Wstęp"], s.GetDashboard().Tasks.Select(t => t.Title));
    }

    [Theory]
    [InlineData("coś zupełnie innego")]
    [InlineData("Imię;Nazwisko\nAla;Nowak\n")]
    [InlineData("Imię;Nazwisko;Zadanie 1\nAla;Nowak;x\nala;NOWAK;\n")]
    [InlineData("Imię;Nazwisko;Zadanie 1\n;Nowak;x\n")]
    public void Import_rejects_invalid_files_without_starting_session(string csv)
    {
        var s = new SessionService();
        Assert.Throws<FormatException>(() => s.Import(csv));
        Assert.False(s.GetDashboard().Active);
    }

    private const string Roster = "﻿Dane ucznia;Kategoria\r\nKowalski Jan;A\r\nNowak Ala;b\r\nWiśniewska Ola;C\r\n";

    [Fact]
    public void Roster_adds_disconnected_students_with_categories()
    {
        var s = new SessionService();
        Assert.Null(s.LoadRoster(Roster)); // brak sesji
        s.Start(1);
        Assert.Equal(new RosterResult(3, 0), s.LoadRoster(Roster));

        var d = s.GetDashboard();
        Assert.True(d.RosterOnly);
        Assert.Equal(["Kowalski Jan", "Nowak Ala", "Wiśniewska Ola"], d.Students.Select(st => st.Name));
        Assert.Equal(["A", "B", "C"], d.Students.Select(st => st.Category));
        Assert.All(d.Students, st => Assert.False(st.Connected));

        var view = s.GetStudentView(null);
        Assert.True(view.RosterOnly);
        Assert.Equal(3, view.Disconnected.Count);
    }

    [Fact]
    public void After_roster_a_student_outside_it_can_still_join_and_gets_group_A()
    {
        var s = new SessionService();
        s.Start(1);
        s.LoadRoster(Roster);

        Assert.Equal(JoinStatus.Ok, s.Join("Ktoś", "Obcy", C()).Status);
        var obcy = s.GetDashboard().Students.Single(st => st.Name == "Ktoś Obcy");
        Assert.Equal("A", obcy.Category);

        // Uczeń z listy wpisujący imię i nazwisko w innej kolejności trafia do siebie z listy (grupa B zostaje).
        Assert.Equal(JoinStatus.Ok, s.Join("ala", "nowak", C()).Status);
        var d = s.GetDashboard();
        Assert.Equal(4, d.Students.Count);
        Assert.True(d.Students.Single(st => st.Name == "Nowak Ala") is { Connected: true, Category: "B" });
    }

    [Fact]
    public void Roster_matches_students_already_in_lesson_regardless_of_word_order()
    {
        var s = new SessionService();
        s.Start(2);
        var jan = s.Join("jan", "KOWALSKI", C()).Token;
        s.Approve(s.GetDashboard().Students.Single().Id, 2);
        s.Join("Spoza", "Listy", C());

        Assert.Equal(new RosterResult(2, 1), s.LoadRoster(Roster));
        var d = s.GetDashboard();
        Assert.Equal(4, d.Students.Count);
        var row = d.Students.Single(st => st.Name == "Kowalski Jan");
        Assert.Equal(("A", true), (row.Category, row.Connected));
        Assert.Equal([2], row.Done);
        Assert.Null(d.Students.Single(st => st.Name == "Spoza Listy").Category);
        Assert.Equal("Kowalski Jan", s.GetStudentView(jan).Name);
    }

    [Fact]
    public void Student_sees_only_files_of_own_group_without_learning_the_group()
    {
        var s = new SessionService();
        s.Start(1);
        s.LoadRoster("Kowalski Jan,A\nNowak Ala,B\n"); // bez nagłówka, przecinek
        var view = s.GetStudentView(null);
        var jan = s.Claim(view.Disconnected.Single(c => c.Name == "Kowalski Jan").Id, C()).Token;
        var ala = s.Claim(view.Disconnected.Single(c => c.Name == "Nowak Ala").Id, C()).Token;

        s.AddFile("all", "wspolne.pdf", 1, null);
        s.AddFile("a", "grupa-a.pdf", 1, null, ["A"]);
        s.AddFile("bc", "grupa-bc.pdf", 1, 1, ["b", "C"]);
        Assert.Null(s.AddFile("x", "x.pdf", 1, null, ["D"]));
        Assert.Equal(["A"], s.GetDashboard().Files.Single(f => f.Id == "a").Categories);
        Assert.Empty(s.AddFile("abc", "abc.pdf", 1, null, ["A", "B", "C"])!.Categories); // wszystkie grupy = wszyscy

        var janView = s.GetStudentView(jan);
        Assert.Equal(["wspolne.pdf", "grupa-a.pdf", "abc.pdf"], janView.Files.Select(f => f.Name));
        Assert.Empty(janView.Tasks[0].Files);
        Assert.All(janView.Files, f => Assert.Empty(f.Categories));

        var alaView = s.GetStudentView(ala);
        Assert.Equal(["wspolne.pdf", "abc.pdf"], alaView.Files.Select(f => f.Name));
        Assert.Equal(["grupa-bc.pdf"], alaView.Tasks[0].Files.Select(f => f.Name));

        Assert.NotNull(s.GetFileForStudent("a", jan));
        Assert.Null(s.GetFileForStudent("a", ala));
        Assert.Null(s.GetFileForStudent("all", null));
        Assert.Null(s.GetFileForStudent("all", "nieznany-token"));
        Assert.NotNull(s.GetFile("a")); // nauczyciel

        var alaId = s.GetDashboard().Students.Single(st => st.Name == "Nowak Ala").Id;
        Assert.True(s.SetCategory(alaId, "a"));
        Assert.NotNull(s.GetFileForStudent("a", ala));
        Assert.False(s.SetCategory(alaId, "Z"));
        Assert.True(s.SetCategory(alaId, null));
        Assert.Null(s.GetFileForStudent("a", ala));
        Assert.NotNull(s.GetFileForStudent("all", ala));
    }

    [Fact]
    public void Export_keeps_groups_and_import_restores_roster_mode()
    {
        var source = new SessionService();
        source.Start(1);
        source.LoadRoster(Roster);
        var csv = source.ExportCsv();
        Assert.StartsWith("Imię;Nazwisko;Kategoria;Zadanie 1", csv);

        var s = new SessionService();
        Assert.True(s.Import(csv));
        var d = s.GetDashboard();
        Assert.True(d.RosterOnly);
        Assert.Equal(["A", "B", "C"], d.Students.Select(st => st.Category));
        Assert.Equal(source.ExportCsv(), s.ExportCsv());

        s.End();
        s.Start(1);
        Assert.False(s.GetDashboard().RosterOnly);
        Assert.Equal(JoinStatus.Ok, s.Join("Ala", "Nowak", C()).Status);
    }

    [Theory]
    [InlineData("Dane ucznia;Kategoria\n")]
    [InlineData("Kowalski Jan;D\n")]
    [InlineData("Kowalski Jan;A\njan kowalski;B\n")]
    [InlineData(";A\n")]
    public void Roster_rejects_invalid_files_without_changes(string csv)
    {
        var s = new SessionService();
        s.Start(1);
        Assert.Throws<FormatException>(() => s.LoadRoster(csv));
        Assert.False(s.GetDashboard().RosterOnly);
        Assert.Empty(s.GetDashboard().Students);
    }

    [Fact]
    public void Tasks_can_be_reordered_until_someone_submits()
    {
        var s = new SessionService();
        s.Start(3);
        s.UpdateTask(1, "Pierwsze", null);
        s.UpdateTask(3, "Trzecie", null);
        var file = s.AddFile(Guid.NewGuid().ToString("N"), "karta.pdf", 1, 3)!;
        var token = s.Join("Ala", "Nowak", C()).Token;
        Assert.False(s.GetDashboard().Started); // uczeń dołączył, ale nic nie zrobił

        Assert.True(s.MoveTask(3, 1));
        var d = s.GetDashboard();
        Assert.Equal([1, 2, 3], d.Tasks.Select(t => t.Number));
        Assert.Equal(["Trzecie", "Pierwsze", null], d.Tasks.Select(t => t.Title));
        Assert.Equal(1, d.Files.Single(f => f.Id == file.Id).TaskNumber); // plik poszedł z zadaniem
        Assert.False(s.MoveTask(0, 2));
        Assert.False(s.MoveTask(1, 4));

        Assert.Null(s.Submit(token, 1, "gotowe", null));
        Assert.True(s.GetDashboard().Started);
        Assert.False(s.MoveTask(1, 2));
        Assert.Equal("Trzecie", s.GetDashboard().Tasks[0].Title);
    }
}

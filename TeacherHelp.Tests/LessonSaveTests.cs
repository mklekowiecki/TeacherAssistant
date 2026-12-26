using System.IO.Compression;
using Microsoft.Extensions.Logging.Abstractions;
using TeacherHelp.Session;

namespace TeacherHelp.Tests;

public class LessonSaveTests : IDisposable
{
    private static readonly DateOnly Day = new(2026, 11, 25);
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private static LessonInfo Lesson(string topic = "Ułamki zwykłe") => LessonInfo.Create("7b", topic, Day);

    [Fact]
    public void Save_name_is_class_date_topic_without_forbidden_characters()
    {
        Assert.Equal("7b_2026-11-25_Ułamki zwykłe", Lesson().SaveName);
        Assert.Equal("7b_2026-11-25_Co to- plik-folder", LessonInfo.Create(" 7b ", "  Co to?  plik/folder... ", Day).SaveName);
        Assert.Equal("7b_2026-11-25_lekcja", LessonInfo.Create("7b", "...", Day).SaveName);
    }

    [Theory]
    [InlineData("", "Temat")]
    [InlineData("1234567890123456789012345678901234567890123456789012345678901", "Temat")]
    [InlineData("7b", "   ")]
    public void Lesson_requires_class_and_topic(string className, string topic) =>
        Assert.Throws<FormatException>(() => LessonInfo.Create(className, topic, Day));

    [Theory]
    [InlineData("7b – grupa 1", "7b – grupa 1_2026-11-25_Temat")]
    [InlineData("7b/..", "7b-_2026-11-25_Temat")]
    [InlineData("..", "klasa_2026-11-25_Temat")]
    [InlineData(".7b", "7b_2026-11-25_Temat")]
    public void Class_name_from_door_lock_is_kept_and_made_safe_for_the_folder(string className, string saveName)
    {
        var lesson = LessonInfo.Create(className, "Temat", Day);
        Assert.Equal(className, lesson.ClassName);
        Assert.Equal(saveName, lesson.SaveName);

        // Taki zapis da się utworzyć, znaleźć i wczytać.
        var store = new LessonStore(_root);
        var s = new SessionService();
        s.Start(1, lesson);
        store.Save(s.Snapshot()!);
        Assert.Equal(className, store.Load(Assert.Single(store.List()).Name).ClassName);
    }

    [Fact]
    public void Save_name_is_shortened_only_with_a_long_class_name()
    {
        var topic = new string('ż', LessonInfo.MaxTopicLength);
        Assert.EndsWith("_" + topic, LessonInfo.Create("1234567890", topic, Day).SaveName); // jak przed zmianą
        var longest = LessonInfo.Create(new string('ż', LessonInfo.MaxClassLength), topic, Day).SaveName;
        Assert.True(System.Text.Encoding.UTF8.GetByteCount(longest) <= 255); // limit nazwy katalogu na Linuksie
    }

    [Fact]
    public void Snapshot_and_restore_bring_back_tasks_students_groups_and_progress()
    {
        var s = new SessionService();
        Assert.Null(s.Snapshot()); // brak sesji
        s.Start(3, Lesson());
        s.RenameTask(2, "Tabela");
        var token = s.Join("Ala", "Nowak", "c1").Token;
        s.Approve(s.GetDashboard().Students.Single().Id, 2);
        s.LoadRoster("Kowalski Jan;B\nAla Nowak;A");

        var json = s.Snapshot()!.State.ToJson();
        Assert.Contains("Ułamki", json); // polskie litery czytelne
        var restored = new SessionService();
        Assert.True(restored.Restore(LessonState.FromJson(json)));

        var d = restored.GetDashboard();
        Assert.Equal(Lesson(), d.Lesson);
        Assert.True(d.RosterOnly);
        Assert.Equal([null, "Tabela", null], d.Tasks.Select(t => t.Title));
        var ala = d.Students.Single(x => x.Name == "Ala Nowak");
        Assert.Equal([2], ala.Done);
        Assert.Equal("A", ala.Category);
        Assert.False(ala.Connected);
        Assert.Equal("B", d.Students.Single(x => x.Name == "Kowalski Jan").Category);
        Assert.False(restored.Restore(LessonState.FromJson(json))); // sesja już trwa
    }

    [Fact]
    public void Template_keeps_tasks_but_drops_students_and_takes_new_class()
    {
        var s = new SessionService();
        s.Start(2, Lesson());
        s.RenameTask(1, "Wstęp");
        s.LoadRoster("Ala Nowak;A");
        var template = s.Snapshot()!.State.AsTemplate(LessonInfo.Create("7c", "Ułamki zwykłe", Day.AddDays(1)));

        var other = new SessionService();
        other.Restore(template);
        var d = other.GetDashboard();
        Assert.Equal("7c_2026-11-26_Ułamki zwykłe", d.Lesson!.SaveName);
        Assert.Empty(d.Students);
        Assert.False(d.RosterOnly);
        Assert.Equal(["Wstęp", null], d.Tasks.Select(t => t.Title));
    }

    [Fact]
    public void Restore_rejects_broken_state()
    {
        var empty = new LessonState(1, "7b", "Temat", Day, false, [], []);
        Assert.Throws<FormatException>(() => new SessionService().Restore(empty));
        Assert.Throws<FormatException>(() => LessonState.FromJson("{nie json"));
        Assert.Throws<FormatException>(() => LessonState.FromJson("""{"format":99,"tasks":[],"students":[]}"""));
    }

    [Fact]
    public void Store_saves_lists_loads_and_deletes()
    {
        var store = new LessonStore(_root);
        var s = new SessionService();
        s.Start(2, Lesson());
        store.Save(s.Snapshot()!);

        var name = Lesson().SaveName;
        Assert.True(store.Exists(name));
        Assert.True(File.Exists(Path.Combine(_root, name, LessonStore.ResultsFile)));
        var saved = Assert.Single(store.List());
        Assert.Equal((name, "7b", 2, 0), (saved.Name, saved.ClassName, saved.Tasks, saved.Students));
        Assert.Equal(2, store.Load(name).Tasks.Count);

        Directory.CreateDirectory(Path.Combine(_root, "śmieci"));
        Assert.Contains(store.List(), x => x is { Name: "śmieci", Broken: true });

        Assert.True(store.Delete(name));
        Assert.False(store.Exists(name));
        Assert.Throws<FileNotFoundException>(() => store.Load(name));
    }

    [Theory]
    [InlineData("..")]
    [InlineData("../x")]
    [InlineData("..\\x")]
    [InlineData("C:\\Windows")]
    [InlineData("")]
    public void Store_does_not_leave_its_folder(string name)
    {
        var store = new LessonStore(_root);
        Assert.False(store.Exists(name));
        Assert.False(store.Delete(name));
        Assert.Throws<FileNotFoundException>(() => store.Load(name));
    }

    [Fact]
    public async Task Autosave_writes_after_changes_and_on_end()
    {
        var store = new LessonStore(_root);
        var s = new SessionService();
        using var saver = new LessonAutoSaver(s, store, NullLogger<LessonAutoSaver>.Instance);
        await saver.StartAsync(default);

        s.Start(2, Lesson());
        var token = s.Join("Ala", "Nowak", "c1").Token;
        s.Submit(token, 1, null, null);
        var name = Lesson().SaveName;
        await WaitFor(() => store.Exists(name) && store.Load(name).Students.Count == 1);
        Assert.Equal([1], store.Load(name).Students[0].Done);

        // Zmiana tuż przed końcem lekcji nie przepada, choć autozapis czeka jeszcze na swój termin.
        s.Submit(token, 2, null, null);
        Assert.True(saver.EndSession());
        Assert.Equal([1, 2], store.Load(name).Students[0].Done);
        Assert.False(s.IsActive);
        await saver.StopAsync(default);
    }

    [Fact]
    public void Save_status_reports_success_and_failure()
    {
        var store = new LessonStore(_root);
        var s = new SessionService();
        using var saver = new LessonAutoSaver(s, store, NullLogger<LessonAutoSaver>.Instance);
        var statuses = new List<SaveStatus>();
        saver.Saved += statuses.Add;
        s.Start(1, Lesson());

        saver.SaveNow();
        var ok = Assert.Single(statuses);
        Assert.Equal((Lesson().SaveName, (string?)null), (ok.Name, ok.Error));
        saver.SaveNow(); // bez zmian – nie zapisuje drugi raz
        Assert.Single(statuses);

        // Zablokowany lekcja.json (np. otwarty w innym programie) – błąd trafia do statusu zamiast wywrócić serwer.
        var path = Path.Combine(_root, Lesson().SaveName, LessonStore.StateFile);
        using (new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.None))
        {
            s.RenameTask(1, "zmiana");
            saver.SaveNow();
        }
        Assert.NotNull(statuses[^1].Error);
        Assert.Equal(statuses[^1], saver.LastStatus);

        saver.SaveNow(); // plik już wolny – kolejna próba się udaje
        Assert.Null(statuses[^1].Error);
    }

    [Fact]
    public async Task Lesson_without_description_is_not_saved()
    {
        var store = new LessonStore(_root);
        var s = new SessionService();
        using var saver = new LessonAutoSaver(s, store, NullLogger<LessonAutoSaver>.Instance);
        await saver.StartAsync(default);
        s.Start(2);
        saver.SaveNow();
        Assert.Empty(store.List());
    }

    /// <summary>Lekcja z dwoma plikami (jeden dla zadania 1 i grupy A, drugi ogólny), zapisana w <paramref name="store"/>.</summary>
    private async Task<(SessionService Session, FileStorage Storage, string A, string B)> LessonWithFiles(LessonStore store)
    {
        var storage = new FileStorage(Path.Combine(_root, ".work"));
        var s = new SessionService();
        s.Start(2, Lesson());
        var (a, b) = (Guid.NewGuid().ToString("N"), Guid.NewGuid().ToString("N"));
        await storage.SaveAsync(a, new MemoryStream("zadanie"u8.ToArray()), default);
        await storage.SaveAsync(b, new MemoryStream("ogólny"u8.ToArray()), default);
        s.AddFile(a, "karta.pdf", 7, 1, ["A"]);
        s.AddFile(b, "notatki.docx", 7, null);
        using var saver = new LessonAutoSaver(s, store, NullLogger<LessonAutoSaver>.Instance, storage);
        saver.SaveNow();
        return (s, storage, a, b);
    }

    private static string Read(FileStorage storage, string id)
    {
        using var reader = new StreamReader(storage.OpenRead(id)!);
        return reader.ReadToEnd();
    }

    [Fact]
    public async Task Files_are_saved_with_lesson_and_come_back_on_restore()
    {
        var store = new LessonStore(_root);
        var (s, storage, a, b) = await LessonWithFiles(store);
        var dir = Path.Combine(_root, Lesson().SaveName, LessonStore.FilesDir);
        Assert.Equal(new[] { a, b }.Order(), Directory.GetFiles(dir).Select(Path.GetFileName).Order());

        // Usunięty plik znika też z zapisu.
        s.RemoveFile(b);
        using (var saver = new LessonAutoSaver(s, store, NullLogger<LessonAutoSaver>.Instance, storage)) saver.SaveNow();
        Assert.Equal([a], Directory.GetFiles(dir).Select(Path.GetFileName));

        storage.Clear(); // koniec lekcji / restart serwera
        var restored = new SessionService();
        var state = await store.CopyFilesAsync(Lesson().SaveName, store.Load(Lesson().SaveName), storage, default);
        Assert.True(restored.Restore(state));
        var file = Assert.Single(restored.GetDashboard().Files);
        Assert.Equal((a, "karta.pdf", 1, "A"), (file.Id, file.Name, file.TaskNumber, file.Categories.Single()));
        Assert.Equal("zadanie", Read(storage, a));
    }

    [Fact]
    public async Task Missing_file_content_is_dropped_on_restore()
    {
        var store = new LessonStore(_root);
        var (_, storage, a, b) = await LessonWithFiles(store);
        File.Delete(Path.Combine(_root, Lesson().SaveName, LessonStore.FilesDir, a));
        storage.Clear();
        var state = await store.CopyFilesAsync(Lesson().SaveName, store.Load(Lesson().SaveName), storage, default);
        Assert.Equal([b], state.Files!.Select(f => f.Id));
    }

    [Fact]
    public async Task Zip_export_and_import_round_trip()
    {
        var store = new LessonStore(_root);
        await LessonWithFiles(store);
        using var zipStream = new MemoryStream();
        store.WriteZip(Lesson().SaveName, zipStream);

        zipStream.Position = 0;
        using (var zip = new ZipArchive(zipStream, ZipArchiveMode.Read, leaveOpen: true))
        {
            var names = zip.Entries.Select(e => e.FullName).ToList();
            Assert.Contains(LessonStore.StateFile, names);
            Assert.Contains(LessonStore.ResultsFile, names);
            Assert.Equal(2, names.Count(n => n.StartsWith("pliki/")));
        }

        var other = new LessonStore(Path.Combine(_root, "inny-serwer"));
        zipStream.Position = 0;
        using (var zip = new ZipArchive(zipStream, ZipArchiveMode.Read))
        {
            var (state, prefix) = LessonStore.ReadZip(zip);
            Assert.Equal(Lesson().SaveName, other.InstallZip(zip, state, prefix));
        }
        var saved = Assert.Single(other.List());
        Assert.Equal((2, 2), (saved.Tasks, saved.Files));
    }

    [Fact]
    public void Zip_import_takes_only_lesson_files_and_accepts_zipped_folder()
    {
        var store = new LessonStore(_root);
        var id = Guid.NewGuid().ToString("N");
        var state = new LessonState(1, "7b", "Ułamki zwykłe", Day, false, [new LessonStateTask(1, null)], [],
            [new LessonStateFile(id, "karta.pdf", 3, 1, [])]);
        using var zipStream = new MemoryStream();
        using (var zip = new ZipArchive(zipStream, ZipArchiveMode.Create, leaveOpen: true))
        {
            void Add(string name, string content)
            {
                using var w = new StreamWriter(zip.CreateEntry(name).Open());
                w.Write(content);
            }
            Add("folder/lekcja.json", state.ToJson());
            Add($"folder/pliki/{id}", "abc");
            Add("folder/../../zly.txt", "x");
            Add("folder/pliki/obcy.exe", "x");
        }
        zipStream.Position = 0;
        using (var zip = new ZipArchive(zipStream, ZipArchiveMode.Read))
        {
            var (read, prefix) = LessonStore.ReadZip(zip);
            Assert.Equal("folder/", prefix);
            store.InstallZip(zip, read, prefix);
        }
        var dir = Path.Combine(_root, Lesson().SaveName);
        Assert.Equal([id], Directory.GetFiles(Path.Combine(dir, LessonStore.FilesDir)).Select(Path.GetFileName));
        Assert.False(File.Exists(Path.Combine(_root, "..", "zly.txt")));
        Assert.Single(store.List()); // katalog roboczy importu nie został
    }

    [Fact]
    public void Zip_without_lesson_is_rejected()
    {
        using var zipStream = new MemoryStream();
        using (var zip = new ZipArchive(zipStream, ZipArchiveMode.Create, leaveOpen: true)) zip.CreateEntry("cos.txt");
        zipStream.Position = 0;
        using var read = new ZipArchive(zipStream, ZipArchiveMode.Read);
        Assert.Throws<FormatException>(() => LessonStore.ReadZip(read));
    }

    [Fact]
    public void Template_keeps_files()
    {
        var state = new LessonState(1, "7b", "T", Day, true, [new LessonStateTask(1, null)],
            [new LessonStateStudent("Ala", "", "A", [1])], [new LessonStateFile(Guid.NewGuid().ToString("N"), "a.pdf", 1, 1, ["A"])]);
        var template = state.AsTemplate(LessonInfo.Create("7c", "T", Day));
        Assert.Single(template.Files!);
        Assert.Empty(template.Students);
    }

    [Fact]
    public async Task Descriptions_and_used_images_are_saved_zipped_and_restored()
    {
        var store = new LessonStore(_root);
        var storage = new FileStorage(Path.Combine(_root, ".work"));
        var s = new SessionService();
        s.Start(2, Lesson());
        var (used, unused) = (Guid.NewGuid().ToString("N"), Guid.NewGuid().ToString("N"));
        foreach (var id in new[] { used, unused })
        {
            await storage.SaveAsync(id, new MemoryStream([1, 2, 3]), default);
            Assert.True(s.AddImage(id, "image/png"));
        }
        Assert.False(s.AddImage(Guid.NewGuid().ToString("N"), "image/svg+xml"));
        Assert.True(s.UpdateTask(1, "Tytuł", $"<p><b>Policz</b></p><img src=\"api/images/{used}\">"));
        Assert.True(s.UpdateTask(2, null, "<p><br></p>")); // pusty edytor = brak opisu
        Assert.Equal("image/png", s.GetImageType(unused));

        var snapshot = s.Snapshot()!;
        Assert.Null(snapshot.State.Tasks[1].Description);
        Assert.Equal([used], snapshot.State.Images!.Select(i => i.Id)); // nieużyty obrazek nie trafia do zapisu
        store.Save(snapshot, storage.OpenRead);
        Assert.Equal([used], Directory.GetFiles(Path.Combine(_root, Lesson().SaveName, LessonStore.ImagesDir)).Select(Path.GetFileName));

        using var zipStream = new MemoryStream();
        store.WriteZip(Lesson().SaveName, zipStream);
        zipStream.Position = 0;
        var other = new LessonStore(Path.Combine(_root, "inny"));
        using (var zip = new ZipArchive(zipStream, ZipArchiveMode.Read))
        {
            Assert.Contains($"obrazy/{used}", zip.Entries.Select(e => e.FullName));
            var (state, prefix) = LessonStore.ReadZip(zip);
            other.InstallZip(zip, state, prefix);
        }

        var otherStorage = new FileStorage(Path.Combine(_root, ".work2"));
        var restored = new SessionService();
        restored.Restore(await other.CopyFilesAsync(Lesson().SaveName, other.Load(Lesson().SaveName), otherStorage, default));
        var task = restored.GetDashboard().Tasks[0];
        Assert.Equal(("Tytuł", true), (task.Title, task.Description!.Contains($"api/images/{used}")));
        Assert.Equal("image/png", restored.GetImageType(used));
        Assert.Null(restored.GetImageType(unused));
        using (var content = otherStorage.OpenRead(used)) Assert.NotNull(content);
        var join = restored.Join("Ala", "Nowak", "c1");
        Assert.Equal(task.Description, restored.GetStudentView(join.Token).Tasks[0].Description);
    }

    [Fact]
    public async Task Statuses_results_and_result_images_are_saved_zipped_and_restored()
    {
        var store = new LessonStore(_root);
        var storage = new FileStorage(Path.Combine(_root, ".work"));
        var s = new SessionService();
        s.Start(3, Lesson());
        s.UpdateTask(2, null, null, requiresApproval: true);
        var token = s.Join("Ala", "Nowak", "c1").Token;
        var id = s.GetDashboard().Students.Single().Id;
        var (sent, draft) = (Guid.NewGuid().ToString("N"), Guid.NewGuid().ToString("N"));
        foreach (var image in new[] { sent, draft })
        {
            await storage.SaveAsync(image, new MemoryStream([1, 2, 3]), default);
            Assert.True(s.AddResultImage(token, image, "image/png"));
        }
        s.Submit(token, 1, "odpowiedź", null);
        s.Submit(token, 2, "zrzut", [sent]);
        s.Reject(id, 2, "Popraw tabelę");
        s.Submit(token, 2, "drugi zrzut", [sent]);
        s.Unlock(id, 3);

        var snapshot = s.Snapshot()!;
        Assert.Equal(LessonState.CurrentFormat, snapshot.State.Format);
        Assert.Equal([sent], snapshot.State.ResultImages!.Select(i => i.Id)); // obrazek bez zgłoszenia nie trafia do zapisu
        store.Save(snapshot, storage.OpenRead);

        using var zipStream = new MemoryStream();
        store.WriteZip(Lesson().SaveName, zipStream);
        zipStream.Position = 0;
        var other = new LessonStore(Path.Combine(_root, "inny"));
        using (var zip = new ZipArchive(zipStream, ZipArchiveMode.Read))
        {
            Assert.Contains($"rezultaty/{sent}", zip.Entries.Select(e => e.FullName));
            var (state, prefix) = LessonStore.ReadZip(zip);
            other.InstallZip(zip, state, prefix);
        }

        var otherStorage = new FileStorage(Path.Combine(_root, ".work2"));
        var restored = new SessionService();
        Assert.True(restored.Restore(await other.CopyFilesAsync(Lesson().SaveName, other.Load(Lesson().SaveName), otherStorage, default)));
        Assert.True(restored.GetDashboard().Tasks[1].RequiresApproval);
        var ala = restored.Join("Ala", "Nowak", "c2").Token;
        var tasks = restored.GetStudentView(ala).Tasks;
        Assert.Equal((WorkStatus.Approved, "odpowiedź"), (tasks[0].Status, tasks[0].ResultText));
        Assert.Equal((WorkStatus.Submitted, "drugi zrzut", "Popraw tabelę"), (tasks[1].Status, tasks[1].ResultText, tasks[1].Comment));
        Assert.Equal([sent], tasks[1].ResultImages);
        Assert.False(tasks[2].Locked); // odsłonięte przez nauczyciela
        Assert.Equal("image/png", restored.GetResultImageType(sent, ala, teacher: false));
        Assert.Null(restored.GetResultImageType(draft, ala, teacher: false));
        using (var content = otherStorage.OpenRead(sent)) Assert.NotNull(content);
        Assert.True(restored.Withdraw(ala, 2)); // cofnięcie wraca do „do poprawy”
        Assert.Equal(WorkStatus.NeedsWork, restored.GetStudentView(ala).Tasks[1].Status);
    }

    [Fact]
    public void Old_saves_treat_done_tasks_as_approved()
    {
        var state = new LessonState(1, "7b", "T", Day, false, [new LessonStateTask(1, null), new LessonStateTask(2, null), new LessonStateTask(3, null)],
            [new LessonStateStudent("Ala", "Nowak", null, [1, 2])]);
        var s = new SessionService();
        Assert.True(s.Restore(LessonState.FromJson(state.ToJson())));
        var token = s.Join("Ala", "Nowak", "c1").Token;
        Assert.Equal([WorkStatus.Approved, WorkStatus.Approved, WorkStatus.New], s.GetStudentView(token).Tasks.Select(t => t.Status));
        Assert.False(s.GetStudentView(token).Tasks[2].Locked);
    }

    [Fact]
    public void Template_drops_results_but_keeps_approval_setting()
    {
        var state = new LessonState(2, "7b", "T", Day, false, [new LessonStateTask(1, null, RequiresApproval: true)],
            [new LessonStateStudent("Ala", "", null, [1])], ResultImages: [new LessonStateImage(Guid.NewGuid().ToString("N"), "image/png")]);
        var template = state.AsTemplate(LessonInfo.Create("7c", "T", Day));
        Assert.Empty(template.ResultImages!);
        Assert.True(template.Tasks[0].RequiresApproval);
    }

    [Fact]
    public void Group_variants_reach_only_their_group_and_survive_save()
    {
        var s = new SessionService();
        s.Start(1, Lesson());
        s.LoadRoster("Ala Nowak;A\nJan Kowalski;C\nOla Lis");
        var image = Guid.NewGuid().ToString("N");
        s.AddImage(image, "image/png");
        Assert.True(s.UpdateTask(1, null, "<p>wspólna</p>", new Dictionary<string, string?>
        {
            ["a"] = $"<p>trudniej</p><img src=\"api/images/{image}\">", ["B"] = "<p><br></p>", ["C"] = "<p>łatwiej</p>",
        }));
        Assert.Throws<FormatException>(() => s.UpdateTask(1, null, null, new Dictionary<string, string?> { ["D"] = "x" }));

        var task = s.GetDashboard().Tasks[0];
        Assert.Equal(["A", "C"], task.GroupDescriptions!.Keys); // pusty wariant B pominięty

        string? Variant(string name)
        {
            var id = s.GetDashboard().Students.Single(x => x.Name == name).Id;
            var token = s.Claim(id, $"conn-{name}").Token;
            var view = s.GetStudentView(token).Tasks[0];
            Assert.Equal("<p>wspólna</p>", view.Description);
            return view.GroupDescription;
        }
        Assert.Contains("trudniej", Variant("Ala Nowak"));
        Assert.Equal("<p>łatwiej</p>", Variant("Jan Kowalski"));
        Assert.Null(Variant("Ola Lis")); // bez grupy – tylko treść wspólna

        var snapshot = s.Snapshot()!;
        Assert.Equal([image], snapshot.State.Images!.Select(i => i.Id)); // obrazek z wariantu też się zapisuje
        var restored = new SessionService();
        restored.Restore(LessonState.FromJson(snapshot.State.ToJson()));
        Assert.Equal("<p>łatwiej</p>", restored.GetDashboard().Tasks[0].GroupDescriptions!["C"]);
    }

    [Fact]
    public void Too_long_description_is_rejected()
    {
        var s = new SessionService();
        s.Start(1, Lesson());
        Assert.Throws<FormatException>(() => s.UpdateTask(1, null, new string('x', SessionService.MaxDescriptionLength + 1)));
    }

    private static async Task WaitFor(Func<bool> condition)
    {
        for (var i = 0; i < 100 && !condition(); i++) await Task.Delay(50);
        Assert.True(condition());
    }

    [Fact]
    public void Task_order_changed_just_before_end_is_saved()
    {
        var s = new SessionService();
        var store = new LessonStore(_root);
        using var saver = new LessonAutoSaver(s, store, NullLogger<LessonAutoSaver>.Instance);
        s.Start(3, Lesson());
        for (var i = 1; i <= 3; i++) s.RenameTask(i, $"T{i}");
        saver.SaveNow();

        Assert.True(s.MoveTask(3, 1));
        Assert.True(saver.EndSession());

        Assert.Equal(["T3", "T1", "T2"], store.Load(Lesson().SaveName).Tasks.Select(t => t.Title));
    }
}

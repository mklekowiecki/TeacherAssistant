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
    [InlineData("7 b", "Temat")]
    [InlineData("7b/..", "Temat")]
    [InlineData("7b", "   ")]
    public void Lesson_requires_class_and_topic(string className, string topic) =>
        Assert.Throws<FormatException>(() => LessonInfo.Create(className, topic, Day));

    [Fact]
    public void Snapshot_and_restore_bring_back_tasks_students_groups_and_progress()
    {
        var s = new SessionService();
        Assert.Null(s.Snapshot()); // brak sesji
        s.Start(3, Lesson());
        s.RenameTask(2, "Tabela");
        var token = s.Join("Ala", "Nowak", "c1").Token;
        s.Toggle(token, 2);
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
        s.Toggle(token, 1);
        var name = Lesson().SaveName;
        await WaitFor(() => store.Exists(name) && store.Load(name).Students.Count == 1);
        Assert.Equal([1], store.Load(name).Students[0].Done);

        // Zmiana tuż przed końcem lekcji nie przepada, choć autozapis czeka jeszcze na swój termin.
        s.Toggle(token, 2);
        Assert.True(saver.EndSession());
        Assert.Equal([1, 2], store.Load(name).Students[0].Done);
        Assert.False(s.IsActive);
        await saver.StopAsync(default);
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

    private static async Task WaitFor(Func<bool> condition)
    {
        for (var i = 0; i < 100 && !condition(); i++) await Task.Delay(50);
        Assert.True(condition());
    }
}

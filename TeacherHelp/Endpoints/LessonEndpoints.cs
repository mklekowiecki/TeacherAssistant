using System.IO.Compression;
using Microsoft.AspNetCore.Http.Features;
using TeacherHelp.Session;
using static TeacherHelp.Endpoints.EndpointHelpers;
using static TeacherHelp.Endpoints.Messages;
using static TeacherHelp.Endpoints.UploadLimits;

namespace TeacherHelp.Endpoints;

/// <summary>
/// Lekcja w pokoju (<c>/rooms/{room}/…</c>): sesja, zapisy, zadania, uczniowie, lista klasy i pliki.
/// Wszystko działa tylko na lekcji, zapisach i plikach tego pokoju.
/// </summary>
internal static class LessonEndpoints
{
    public static IEndpointRouteBuilder MapLessonEndpoints(this IEndpointRouteBuilder lessonApi)
    {
        // Nowa lekcja. Gdy zapis o tej nazwie (klasa_data_temat) już jest, a nauczyciel nie zgodził się nadpisać,
        // odpowiadamy 409 z { exists: nazwa } – panel pyta wtedy „Nadpisać czy wczytać istniejący?”.
        lessonApi.MapPost("/session/start", async (StartRequest req, Room room, DoorLockService doors, TimeProvider clock) =>
        {
            if (req.TaskCount < 1 || req.TaskCount > SessionService.MaxTasks)
                return Results.BadRequest($"Liczba zadań musi być od 1 do {SessionService.MaxTasks}.");
            if (!Scoring.IsValid(req.PointsPerTask) || !Scoring.IsValid(req.PointsPerHelp)) return Results.BadRequest(BadScoring);
            if (!TryGetClass(req.ClassId, doors, out var cls)) return Results.BadRequest(NoSuchClass);
            return await WithNewLesson(cls?.Name ?? req.ClassName, req.Topic, req.Overwrite, room, clock,
                lesson => Task.FromResult(room.Session.Start(req.TaskCount, lesson, requireApproval: true, helpVisible: req.HelpVisible,
                    scoring: new Scoring(req.PointsPerTask, req.PointsPerHelp), cls: cls)));
        });

        // Wznowienie lekcji ze starego pliku CSV (dawny „Eksport CSV” albo wyniki.csv z zapisu) – z klasą i tematem,
        // od których zależy autozapis.
        // Formularz czytamy ręcznie, jak przy plikach (bez antiforgery).
        lessonApi.MapPost("/session/import", async (HttpRequest request, Room room, TimeProvider clock, CancellationToken ct) =>
        {
            var (upload, error) = await ReadCsvUploadAsync(request, "Plik jest za duży jak na wyniki lekcji.", ct);
            if (upload is null) return error!;
            var form = upload.Form;
            return await WithNewLesson(form["className"], form["topic"], form["overwrite"] == "true", room, clock,
                lesson => Task.FromResult(room.Session.Import(upload.Csv, lesson)));
        });

        lessonApi.MapPost("/session/end", (Room room) =>
        {
            if (!room.Saver.EndSession()) return Results.Conflict(NoSession);
            room.Files.Clear();
            return Results.NoContent();
        });

        // Zapisane lekcje pokoju (okno startowe): lista, wczytanie, wczytanie jako szablon dla innej klasy, usunięcie.
        lessonApi.MapGet("/saves", (Room room) => Results.Ok(new { path = room.Store.Root, saves = room.Store.List() }));

        lessonApi.MapPost("/saves/{name}/load", async (string name, Room room, DoorLockService doors, CancellationToken ct) =>
        {
            try
            {
                if (room.Session.IsActive) return Results.Conflict(SessionRunning);
                return await RestoreWithFiles(name, room.Store.Load(name), room, doors, ct)
                    ? Results.NoContent() : Results.Conflict(SessionRunning);
            }
            catch (FileNotFoundException) { return Results.NotFound(NoSuchSave); }
            catch (FormatException e) { return Results.BadRequest(e.Message); }
        });

        // Szablon: zadania i pliki z zapisu, bez uczniów – dla innej klasy, z dzisiejszą datą.
        lessonApi.MapPost("/saves/{name}/template", async (string name, TemplateRequest req, Room room, DoorLockService doors, TimeProvider clock,
            CancellationToken ct) =>
        {
            if (!TryGetClass(req.ClassId, doors, out var cls)) return Results.BadRequest(NoSuchClass);
            LessonState source;
            try { source = room.Store.Load(name); }
            catch (FileNotFoundException) { return Results.NotFound(NoSuchSave); }
            catch (FormatException e) { return Results.BadRequest(e.Message); }
            return await WithNewLesson(cls?.Name ?? req.ClassName, req.Topic, req.Overwrite, room, clock,
                lesson => RestoreWithFiles(name, source.AsTemplate(lesson) with { ClassId = cls?.Id }, room, doors, ct));
        });

        // Eksport zapisu do ZIP-a (lekcja.json, wyniki.csv, pliki/). Trwającą lekcję najpierw zapisujemy.
        // Pakujemy do pliku tymczasowego – ZipArchive pisze synchronicznie, a Kestrel nie pozwala na to w odpowiedzi.
        lessonApi.MapGet("/saves/{name}/zip", (string name, Room room) =>
        {
            var temp = new FileStream(Path.Combine(Path.GetTempPath(), $"TeacherHelp-{Guid.NewGuid():N}.zip"), FileMode.CreateNew,
                FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.DeleteOnClose);
            try
            {
                room.Saver.WhileSaved(() => { room.Store.WriteZip(name, temp); return true; });
                temp.Position = 0;
                return Results.File(temp, "application/zip", $"{name}.zip");
            }
            catch (FileNotFoundException)
            {
                temp.Dispose();
                return Results.NotFound(NoSuchSave);
            }
        });

        // Wczytanie lekcji z ZIP-a: rozpakowanie jako zapis w pokoju i od razu wznowienie lekcji.
        // Plik idzie w treści żądania (bez formularza – limit formularzy to 200 MB, a ZIP z materiałami bywa większy).
        lessonApi.MapPost("/saves/import", async (HttpRequest request, bool? overwrite, Room room, DoorLockService doors, CancellationToken ct) =>
        {
            if (request.HttpContext.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
                limit.MaxRequestBodySize = MaxZipBytes;
            var path = Path.Combine(Path.GetTempPath(), $"TeacherHelp-{Guid.NewGuid():N}.zip");
            try
            {
                await using (var file = File.Create(path)) await request.Body.CopyToAsync(file, ct);
                using var zip = ZipFile.OpenRead(path);
                var (state, prefix) = LessonStore.ReadZip(zip);
                var name = state.Info.SaveName;
                if (room.Session.IsActive) return Results.Conflict(SessionRunning);
                if (overwrite != true && room.Store.Exists(name)) return Results.Conflict(new { exists = name });
                room.Store.InstallZip(zip, state, prefix);
                return await RestoreWithFiles(name, room.Store.Load(name), room, doors, ct)
                    ? Results.NoContent() : Results.Conflict(SessionRunning);
            }
            catch (InvalidDataException) { return Results.BadRequest("To nie jest poprawny plik ZIP."); }
            catch (FormatException e) { return Results.BadRequest(e.Message); }
            catch (BadHttpRequestException) { return Results.BadRequest("Plik jest za duży (limit 1 GB)."); }
            finally { File.Delete(path); }
        });

        lessonApi.MapDelete("/saves/{name}", (string name, Room room) =>
        {
            if (string.Equals(room.Session.CurrentSaveName, name, StringComparison.OrdinalIgnoreCase))
                return Results.Conflict("To jest zapis trwającej lekcji – najpierw ją zakończ.");
            return room.Store.Delete(name) ? Results.NoContent() : Results.NotFound(NoSuchSave);
        });

        lessonApi.MapPost("/tasks", (TaskRequest req, Room room) =>
            room.Session.AddTask(req.Title, requiresApproval: true) is { } task ? Results.Ok(task) : Results.Conflict("Brak aktywnej sesji lub limit zadań."));

        // Przeciąganie kafelków zadań: zadanie {number} na miejsce To. Tylko zanim uczniowie zaczną pracę.
        lessonApi.MapPost("/tasks/{number:int}/move", (int number, MoveTaskRequest req, Room room) =>
            room.Session.MoveTask(number, req.To) ? Results.NoContent()
                : Results.Conflict("Kolejność zadań można zmieniać tylko przed rozpoczęciem lekcji – zanim ktoś coś zgłosi."));

        // Ukrycie zadania przed całą klasą (i odkrycie) – w dowolnym momencie lekcji.
        lessonApi.MapPost("/tasks/{number:int}/hidden", (int number, HiddenRequest req, Room room) =>
            room.Session.SetTaskHidden(number, req.Hidden) ? Results.NoContent() : Results.NotFound());

        // Panel zadania: tytuł i treść (HTML z edytora; oczyszczana przy wyświetlaniu u nauczyciela i ucznia).
        lessonApi.MapPut("/tasks/{number:int}", (int number, TaskRequest req, Room room) =>
        {
            try { return room.Session.UpdateTask(number, req.Title, req.Description, req.GroupDescriptions, req.RequiresApproval, req.Hidden) ? Results.NoContent() : Results.NotFound(); }
            catch (FormatException e) { return Results.BadRequest(e.Message); }
        });

        // Obrazek wklejony do treści zadania (przeglądarka już go zmniejszyła). Treść żądania = sam obrazek.
        // Adres w treści (api/images/{id}) jest bez pokoju – Id jest losowe, serwer szuka obrazka we wszystkich pokojach.
        lessonApi.MapPost("/images", async (HttpRequest request, Room room, CancellationToken ct) =>
        {
            var type = MediaType(request);
            if (!SessionService.ImageTypes.Contains(type)) return Results.BadRequest(UnsupportedImage);
            if (request.ContentLength > MaxImageBytes) return Results.BadRequest("Obrazek jest za duży (limit 20 MB).");
            if (!room.Session.IsActive) return Results.Conflict(NoSession);
            var id = FileId.New();
            await using (var body = await ReadBodyAsync(request, MaxImageBytes, ct))
            {
                if (body is null) return Results.BadRequest("Obrazek jest za duży (limit 20 MB).");
                await room.Files.SaveAsync(id, body, ct);
            }
            if (!room.Session.AddImage(id, type))
            {
                room.Files.Delete(id);
                return Results.Conflict(NoSession);
            }
            return Results.Ok(new { id, url = $"api/images/{id}" });
        });

        lessonApi.MapDelete("/students/{id}", (string id, Room room) =>
            room.Session.RemoveStudent(id) ? Results.NoContent() : Results.NotFound());

        lessonApi.MapPost("/students/{id}/disconnect", (string id, Room room) =>
            room.Session.DisconnectStudent(id) ? Results.NoContent() : Results.NotFound());

        // Zatwierdzanie zadań ucznia: zatwierdź (także bez zgłoszenia), do poprawy z komentarzem, odsłoń zablokowane zadanie.
        lessonApi.MapPost("/students/{id}/tasks/{number:int}/approve", (string id, int number, Room room) =>
            room.Session.Approve(id, number) ? Results.NoContent() : Results.Conflict("Zadanie jest już zatwierdzone albo nie ma takiego ucznia."));

        lessonApi.MapPost("/students/{id}/tasks/{number:int}/reject", (string id, int number, RejectRequest req, Room room) =>
        {
            try
            {
                return room.Session.Reject(id, number, req.Comment) ? Results.NoContent() : Results.Conflict("Uczeń nie zgłosił tego zadania.");
            }
            catch (FormatException e) { return Results.BadRequest(e.Message); }
        });

        lessonApi.MapPost("/students/{id}/tasks/{number:int}/unlock", (string id, int number, Room room) =>
            room.Session.Unlock(id, number) ? Results.NoContent() : Results.Conflict("Zadanie jest już odsłonięte albo nie ma takiego ucznia."));

        // Nauczyciel otworzył zgłoszenie – przestaje migać (na wszystkich urządzeniach).
        lessonApi.MapPost("/students/{id}/tasks/{number:int}/seen", (string id, int number, Room room) =>
            room.Session.MarkSeen(id, number) ? Results.NoContent() : Results.Conflict("To zadanie nie czeka na sprawdzenie."));

        // Rączka: nauczyciel opuszcza prośbę ucznia o pomoc i decyduje, czy klasa widzi prośby (można zmienić w trakcie lekcji).
        lessonApi.MapDelete("/students/{id}/hand", (string id, Room room) =>
            room.Session.LowerHandByTeacher(id) ? Results.NoContent() : Results.NotFound("Ten uczeń nie prosi już o pomoc."));

        lessonApi.MapPut("/help-visible", (HelpVisibleRequest req, Room room) =>
            room.Session.SetHelpVisible(req.Visible) ? Results.NoContent() : Results.Conflict(NoSession));

        // „Klasa idzie razem”: klasa jest na zadaniu Number, dalsze otwiera nauczyciel („Idziemy dalej” = następny numer); null wyłącza.
        lessonApi.MapPut("/class-task", (ClassTaskRequest req, Room room) =>
            room.Session.SetClassTask(req.Number) ? Results.NoContent() : Results.Conflict("Nie ma takiego widocznego zadania albo lekcja nie trwa."));

        // Punktacja: stawki za zadanie i za pomoc (zmiana w trakcie lekcji przelicza punkty) oraz licznik pomocy ucznia (+1/−1).
        lessonApi.MapPut("/scoring", (ScoringRequest req, Room room) =>
            !Scoring.IsValid(req.PerTask) || !Scoring.IsValid(req.PerHelp) ? Results.BadRequest(BadScoring)
            : room.Session.SetScoring(req.PerTask, req.PerHelp) ? Results.NoContent() : Results.Conflict(NoSession));

        lessonApi.MapPost("/students/{id}/help", (string id, HelpCountRequest req, Room room) =>
            req.Delta is not (1 or -1) ? Results.BadRequest("Pomoc można dodać albo odjąć po jednej.")
            : room.Session.AddHelp(id, req.Delta) ? Results.NoContent() : Results.Conflict("Nie ma takiego ucznia albo nie ma czego odjąć."));

        lessonApi.MapPut("/students/{id}/category", (string id, CategoryRequest req, Room room) =>
            room.Session.SetCategory(id, req.Category) ? Results.NoContent() : Results.NotFound());

        // Lista klasy (CSV: dane ucznia; kategoria A/B/C). Formularz czytamy ręcznie, jak przy imporcie sesji.
        lessonApi.MapPost("/roster", async (HttpRequest request, Room room, CancellationToken ct) =>
        {
            var (upload, error) = await ReadCsvUploadAsync(request, "Plik jest za duży jak na listę klasy.", ct);
            if (upload is null) return error!;
            try
            {
                return room.Session.LoadRoster(upload.Csv) is { } result ? Results.Ok(result) : Results.Conflict(NoSession);
            }
            catch (FormatException e)
            {
                return Results.BadRequest(e.Message);
            }
        });

        // Formularz czytamy ręcznie (bez bindowania IFormFile), żeby nie wymagać tokenów antiforgery.
        lessonApi.MapPost("/files", async (HttpRequest request, Room room, CancellationToken ct) =>
        {
            if (!request.HasFormContentType) return Results.BadRequest("Oczekiwano formularza z plikami.");
            if (request.HttpContext.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
                limit.MaxRequestBodySize = MaxUploadBytes; // domyślnie Kestrel przyjmuje ~30 MB
            var form = await request.ReadFormAsync(ct);
            int? taskNumber = int.TryParse(form["task"], out var n) ? n : null;
            var categories = form["categories"].ToArray();
            if (form.Files.Count == 0) return Results.BadRequest("Nie wybrano pliku.");

            var added = new List<SharedFile>();
            foreach (var upload in form.Files)
            {
                var id = FileId.New();
                await using (var content = upload.OpenReadStream())
                    await room.Files.SaveAsync(id, content, ct);
                if (room.Session.AddFile(id, upload.FileName, upload.Length, taskNumber, categories) is { } file) added.Add(file);
                else
                {
                    room.Files.Delete(id);
                    return Results.Conflict("Brak aktywnej sesji, nie ma takiego zadania albo nieznana grupa.");
                }
            }
            return Results.Ok(added);
        });

        lessonApi.MapDelete("/files/{id}", (string id, Room room) =>
        {
            if (!room.Session.RemoveFile(id)) return Results.NotFound();
            room.Files.Delete(id);
            return Results.NoContent();
        });

        return lessonApi;
    }

    // Klasa z Zamka wybrana w panelu; bez wyboru – true i null. False, gdy tej klasy już nie ma (usunięta w innej karcie).
    private static bool TryGetClass(string? classId, DoorLockService doors, out DoorClass? cls)
    {
        cls = string.IsNullOrEmpty(classId) ? null : doors.GetClass(classId);
        return cls is not null || string.IsNullOrEmpty(classId);
    }

    // Wspólne dla nowej lekcji, importu CSV i szablonu: opis lekcji z dzisiejszą datą i pytanie o nadpisanie istniejącego zapisu.
    private static async Task<IResult> WithNewLesson(string? className, string? topic, bool overwrite, Room room, TimeProvider clock,
        Func<LessonInfo, Task<bool>> start)
    {
        try
        {
            var lesson = LessonInfo.Create(className, topic, DateOnly.FromDateTime(clock.GetLocalNow().DateTime));
            if (room.Session.IsActive) return Results.Conflict(SessionRunning);
            if (!overwrite && room.Store.Exists(lesson.SaveName)) return Results.Conflict(new { exists = lesson.SaveName });
            return await start(lesson) ? Results.NoContent() : Results.Conflict(SessionRunning);
        }
        catch (FormatException e)
        {
            return Results.BadRequest(e.Message);
        }
    }

    // Kopiuje pliki zapisu do katalogu roboczego lekcji i odtwarza lekcję (z klasą z Zamka, jeśli jest w zapisie i nadal istnieje).
    // Przy niepowodzeniu sprząta skopiowane pliki.
    private static async Task<bool> RestoreWithFiles(string saveName, LessonState state, Room room, DoorLockService doors, CancellationToken ct)
    {
        var withFiles = await room.Store.CopyFilesAsync(saveName, state, room.Files, ct);
        var restored = false;
        try
        {
            restored = room.Session.Restore(withFiles, state.ClassId is { } classId ? doors.GetClass(classId) : null);
            return restored;
        }
        finally
        {
            if (!restored)
                foreach (var id in (withFiles.Files ?? []).Select(f => f.Id).Concat((withFiles.Images ?? []).Select(i => i.Id))
                    .Concat((withFiles.ResultImages ?? []).Select(i => i.Id)))
                    room.Files.Delete(id);
        }
    }
}

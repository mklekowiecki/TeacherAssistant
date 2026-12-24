using TeacherHelp.Session;

namespace TeacherHelp.Tests;

public class ChessSetStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "TeacherHelpTests", Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, true);
    }

    private static ChessSet AddPiece(ChessSetStore store, string id, string type, int triangles = 2) =>
        store.SavePiece(id, type, StlInfoTests.BinaryStl(triangles), new StlInfo(true, triangles), type + "-ucznia.stl")!;

    [Fact]
    public void New_set_has_all_six_empty_pieces_and_is_incomplete()
    {
        var store = new ChessSetStore(_root);
        var set = store.Create("  7b – 2026 ")!;

        Assert.Equal("7b – 2026", set.Name);
        Assert.Equal(ChessSetStore.PieceTypes, set.Pieces.Keys);
        Assert.All(set.Pieces.Values, p => Assert.Null(p.File));
        Assert.False(set.Complete);
    }

    [Fact]
    public void Piece_version_changes_only_on_upload()
    {
        var clock = new VersionClock();
        var store = new ChessSetStore(_root, clock);
        var id = store.Create("7b")!.Id;
        var uploaded = AddPiece(store, id, "pawn").Pieces["pawn"].Uploaded;
        Assert.Equal(clock.Now.UtcDateTime, uploaded);

        clock.Now = clock.Now.AddMinutes(5);
        var updated = store.Update(id, "7b – nowa", new Dictionary<string, ChessPieceUpdate> { ["pawn"] = new(["Ola"], 2) })!;
        Assert.Equal(uploaded, updated.Pieces["pawn"].Uploaded);           // autorzy i skala – ten sam model
        Assert.Null(updated.Pieces["rook"].Uploaded);

        clock.Now = clock.Now.AddMinutes(5);
        Assert.Equal(clock.Now.UtcDateTime, AddPiece(store, id, "pawn").Pieces["pawn"].Uploaded); // nowy plik – nowa wersja
        Assert.Equal(clock.Now.UtcDateTime, new ChessSetStore(_root, clock).Get(id)!.Pieces["pawn"].Uploaded); // po odczycie z dysku
    }

    private sealed class VersionClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 3, 8, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    [Fact]
    public void Default_look_is_validated_saved_and_cleared()
    {
        var store = new ChessSetStore(_root);
        var id = store.Create("7b")!.Id;
        Assert.Null(store.Get(id)!.Look);

        Assert.Throws<ArgumentException>(() => store.Update(id, null, null, new ChessLook("plastik", "plain")));
        Assert.Throws<ArgumentException>(() => store.Update(id, null, null, new ChessLook("wood", "plastik")));

        store.Update(id, null, null, new ChessLook("granite", "board"));
        Assert.Equal(new ChessLook("granite", "board"), new ChessSetStore(_root).Get(id)!.Look);
        Assert.Equal(new ChessLook("granite", "board"), store.Update(id, "Inna nazwa", null)!.Look); // inne zmiany go nie ruszają

        Assert.Null(store.Update(id, null, null, clearLook: true)!.Look);
        Assert.Null(new ChessSetStore(_root).Get(id)!.Look);
    }

    [Fact]
    public void Black_pieces_are_stored_separately_and_survive_switching_off()
    {
        var store = new ChessSetStore(_root);
        var id = store.Create("7b")!.Id;
        Assert.False(store.Get(id)!.SeparateBlack);
        AddPiece(store, id, "king", triangles: 2);
        store.SavePiece(id, "king", StlInfoTests.BinaryStl(5), new StlInfo(true, 5), "czarny.stl", black: true);
        store.Update(id, null, new Dictionary<string, ChessPieceUpdate> { ["king"] = new(["Ola"], null) },
            separateBlack: true, blackPieces: new Dictionary<string, ChessPieceUpdate> { ["king"] = new(["Bartek"], 3) });

        var set = new ChessSetStore(_root).Get(id)!;
        Assert.True(set.SeparateBlack);
        Assert.Equal((2, 1.0, "Ola"), (set.Pieces["king"].Triangles, set.Pieces["king"].Scale, set.Pieces["king"].Authors[0]));
        Assert.Equal((5, 3.0, "Bartek"), (set.BlackPieces!["king"].Triangles, set.BlackPieces["king"].Scale, set.BlackPieces["king"].Authors[0]));
        Assert.Equal(84 + 50 * 2, new FileInfo(store.PiecePath(id, "king")!).Length);
        Assert.Equal(84 + 50 * 5, new FileInfo(store.PiecePath(id, "king", black: true)!).Length);
        Assert.Null(store.PiecePath(id, "pawn", black: true));

        Assert.NotNull(store.Update(id, null, null, separateBlack: false)!.BlackPieces!["king"].File);
        Assert.Throws<ArgumentException>(() => store.Update(id, null, null,
            blackPieces: new Dictionary<string, ChessPieceUpdate> { ["king"] = new(null, 0) }));
    }

    [Fact]
    public void Set_is_complete_without_black_models_and_old_files_load()
    {
        var store = new ChessSetStore(_root);
        var id = store.Create("7b")!.Id;
        foreach (var type in ChessSetStore.PieceTypes) AddPiece(store, id, type);
        Assert.True(store.Update(id, null, null, separateBlack: true)!.Complete); // brakujące czarne wyglądają jak białe

        // zestaw.json sprzed osobnych figur czarnych
        var path = Path.Combine(_root, id, ChessSetStore.SetFile);
        var json = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path))!.AsObject();
        Assert.True(json.Remove("separateBlack") && json.Remove("blackPieces"));
        File.WriteAllText(path, json.ToJsonString());
        var old = store.Get(id)!;
        Assert.True(old.Complete);
        Assert.False(old.SeparateBlack);
        Assert.Equal(ChessSetStore.PieceTypes, old.BlackPieces!.Keys);
    }

    [Fact]
    public void Rejects_empty_or_too_long_name()
    {
        var store = new ChessSetStore(_root);
        Assert.Null(store.Create("   "));
        Assert.Null(store.Create(new string('x', ChessSetStore.MaxNameLength + 1)));
        Assert.Empty(store.List());
    }

    [Fact]
    public void Set_with_all_models_is_complete_and_survives_reload()
    {
        var store = new ChessSetStore(_root);
        var id = store.Create("Zestaw")!.Id;
        foreach (var type in ChessSetStore.PieceTypes) AddPiece(store, id, type, triangles: 3);

        var reloaded = new ChessSetStore(_root).Get(id)!;
        Assert.True(reloaded.Complete);
        Assert.Equal("knight.stl", reloaded.Pieces["knight"].File);
        Assert.Equal("knight-ucznia.stl", reloaded.Pieces["knight"].OriginalName);
        Assert.Equal(3, reloaded.Pieces["knight"].Triangles);
        Assert.Equal(84 + 50 * 3, new FileInfo(store.PiecePath(id, "knight")!).Length);
    }

    [Fact]
    public void Updates_name_authors_and_scale_per_piece()
    {
        var store = new ChessSetStore(_root);
        var id = store.Create("Zestaw")!.Id;

        var set = store.Update(id, "Nowa nazwa", new Dictionary<string, ChessPieceUpdate>
        {
            ["knight"] = new(["Ania K.", "  ", " Bartek M. "], 10),
            ["pawn"] = new(null, 0.1),
        })!;

        Assert.Equal("Nowa nazwa", set.Name);
        Assert.Equal(["Ania K.", "Bartek M."], set.Pieces["knight"].Authors);
        Assert.Equal(10, set.Pieces["knight"].Scale);
        Assert.Equal(0.1, set.Pieces["pawn"].Scale);
        Assert.Equal(1, set.Pieces["king"].Scale);
        Assert.Equal(["Ania K.", "Bartek M."], new ChessSetStore(_root).Get(id)!.Pieces["knight"].Authors);
    }

    [Fact]
    public void Update_without_name_keeps_name()
    {
        var store = new ChessSetStore(_root);
        var id = store.Create("Zestaw")!.Id;
        Assert.Equal("Zestaw", store.Update(id, null, null)!.Name);
    }

    [Fact]
    public void New_model_resets_scale_but_keeps_authors()
    {
        var store = new ChessSetStore(_root);
        var id = store.Create("Zestaw")!.Id;
        store.Update(id, null, new Dictionary<string, ChessPieceUpdate> { ["rook"] = new(["Ola"], 10) });

        var piece = AddPiece(store, id, "rook").Pieces["rook"];
        Assert.Equal(1, piece.Scale);
        Assert.Equal(["Ola"], piece.Authors);
    }

    [Theory]
    [InlineData("dragon", 1.0)]
    [InlineData("king", 0.0)]
    [InlineData("king", 5000.0)]
    [InlineData("king", double.NaN)]
    public void Rejects_bad_piece_updates(string type, double scale)
    {
        var store = new ChessSetStore(_root);
        var id = store.Create("Zestaw")!.Id;
        Assert.Throws<ArgumentException>(() =>
            store.Update(id, null, new Dictionary<string, ChessPieceUpdate> { [type] = new(null, scale) }));
    }

    [Fact]
    public void Rejects_too_many_authors()
    {
        var store = new ChessSetStore(_root);
        var id = store.Create("Zestaw")!.Id;
        var authors = Enumerable.Range(1, ChessSetStore.MaxAuthors + 1).Select(i => (string?)$"Uczeń {i}").ToList();
        Assert.Throws<ArgumentException>(() =>
            store.Update(id, null, new Dictionary<string, ChessPieceUpdate> { ["king"] = new(authors, null) }));
    }

    [Fact]
    public void Unknown_set_or_piece_type_and_bad_ids_are_ignored()
    {
        var store = new ChessSetStore(_root);
        var id = store.Create("Zestaw")!.Id;
        var other = Guid.NewGuid().ToString("N");

        Assert.Null(store.Get(other));
        Assert.Null(store.Get("../.."));
        Assert.Null(store.Update(other, "x", null));
        Assert.Null(store.SavePiece(other, "king", StlInfoTests.BinaryStl(1), new StlInfo(true, 1), null));
        Assert.Null(store.SavePiece(id, "dragon", StlInfoTests.BinaryStl(1), new StlInfo(true, 1), null));
        Assert.Null(store.PiecePath(id, "king"));
        Assert.Null(store.PiecePath(id, "../zestaw.json"));
        Assert.False(store.Delete("../.."));
    }

    [Fact]
    public void Delete_removes_set_with_models()
    {
        var store = new ChessSetStore(_root);
        var id = store.Create("Zestaw")!.Id;
        AddPiece(store, id, "king");

        Assert.True(store.Delete(id));
        Assert.Null(store.Get(id));
        Assert.False(Directory.Exists(Path.Combine(_root, id)));
        Assert.False(store.Delete(id));
    }

    [Fact]
    public void List_skips_broken_directories_and_orders_newest_first()
    {
        var clock = new ManualClock(new DateTimeOffset(2026, 12, 1, 8, 0, 0, TimeSpan.Zero));
        var store = new ChessSetStore(_root, clock);
        var older = store.Create("Starszy")!.Id;
        clock.Now += TimeSpan.FromHours(1);
        store.Create("Nowszy");
        clock.Now += TimeSpan.FromHours(1);
        store.Update(older, null, null); // zmiana podnosi zestaw na górę

        var broken = Directory.CreateDirectory(Path.Combine(_root, Guid.NewGuid().ToString("N")));
        File.WriteAllText(Path.Combine(broken.FullName, ChessSetStore.SetFile), "{ to nie json");
        Directory.CreateDirectory(Path.Combine(_root, "nie-zestaw"));

        Assert.Equal(["Starszy", "Nowszy"], store.List().Select(s => s.Name));
    }

    private sealed class ManualClock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }
}

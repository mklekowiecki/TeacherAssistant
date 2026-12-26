using TeacherHelp.Session;

namespace TeacherHelp.Tests;

/// <summary>Pokoje dla testów modułów, które wskazują klasy z pokoi (Zamek, Samoocena, mBot2). Na start jest jeden: „Sala 12”.</summary>
internal sealed class TestRooms : IDisposable
{
    public RoomRegistry Registry { get; }
    public Room Room { get; }

    public TestRooms(string root)
    {
        Registry = new RoomRegistry(Path.Combine(root, "zapisy"), Path.Combine(root, "pliki"));
        Room = Registry.Create("Sala 12");
    }

    public SchoolClass Class(string name, params string[] students) => Room.Classes.Save(null, name, students)!;

    public void Dispose() => Registry.StopAsync(CancellationToken.None).GetAwaiter().GetResult();
}

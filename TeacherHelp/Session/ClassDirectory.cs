namespace TeacherHelp.Session;

/// <summary>Klasa razem z pokojem, do którego należy (Room – kod, RoomName – nazwa).</summary>
public sealed record RoomClass(string Room, string RoomName, SchoolClass Class);

/// <summary>
/// Co się stało z klasą. Hidden: pokój usunięto, więc klasa zniknęła z widoku, ale wróci razem z nim – jej ustawienia zostają.
/// </summary>
public enum ClassChange { Saved, Deleted, Hidden }

/// <summary>
/// Klasy wszystkich pokoi dla modułów wspólnych dla całego serwera (tablety Zamka, plansze mBot2). Moduł pamięta samo id klasy –
/// pokój z niej wynika, więc nigdzie nie ustawia się go osobno. Realizuje to <see cref="RoomRegistry"/>.
/// </summary>
public interface IClassDirectory
{
    /// <summary>Klasa z dowolnego istniejącego pokoju; null, gdy nie ma takiej.</summary>
    RoomClass? FindClass(string? classId);

    /// <summary>Wszystkie klasy: pokojami (od najstarszego), w pokoju alfabetycznie.</summary>
    IReadOnlyList<RoomClass> AllClasses();

    /// <summary>Nazwa pokoju o tym kodzie; null dla nieznanego i usuniętego.</summary>
    string? RoomName(string? code);

    /// <summary>Zmiana klasy w którymś pokoju. Wywoływane poza blokadami.</summary>
    event Action<string, ClassChange>? ClassChanged;

    /// <summary>Zmiana na liście pokoi, także samej nazwy.</summary>
    event Action? RoomsChanged;
}

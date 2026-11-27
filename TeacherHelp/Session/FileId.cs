namespace TeacherHelp.Session;

/// <summary>
/// Losowe Id plików, obrazków, uczniów i tokenów: Guid w formacie "N" (32 cyfry szesnastkowe).
/// Tylko takie Id może być nazwą pliku na dysku – nie wyjdzie poza katalog.
/// </summary>
public static class FileId
{
    public static string New() => Guid.NewGuid().ToString("N");

    public static bool IsValid(string? id) => Guid.TryParseExact(id, "N", out _);
}

using System.Text;

namespace TeacherHelp.Session;

/// <summary>
/// Podstawowe dane pliku STL: format i liczba trójkątów – wystarczą, żeby odrzucić plik, który nie jest STL-em
/// albo jest za ciężki dla tablicy interaktywnej. Samej geometrii nie czytamy – robi to przeglądarka (Three.js).
/// </summary>
public sealed record StlInfo(bool Binary, int Triangles)
{
    private const int HeaderBytes = 80;
    private const int TriangleBytes = 50;

    /// <summary>
    /// Null, gdy treść nie jest poprawnym STL-em z co najmniej jednym trójkątem. Binarny STL rozpoznajemy po długości
    /// (80 bajtów nagłówka + 4 bajty liczby trójkątów + 50 bajtów na trójkąt) – nagłówek bywa zapisany jako „solid …”,
    /// więc sam początek pliku nie wystarczy.
    /// </summary>
    public static StlInfo? Inspect(ReadOnlySpan<byte> data)
    {
        if (data.Length >= HeaderBytes + 4)
        {
            var count = BitConverter.ToUInt32(data.Slice(HeaderBytes, 4));
            if (count > 0 && HeaderBytes + 4 + (long)count * TriangleBytes == data.Length)
                return new StlInfo(true, (int)count);
        }
        return InspectAscii(data);
    }

    // ASCII: „solid nazwa”, potem bloki „facet normal … outer loop vertex ×3 endloop endfacet”, na końcu „endsolid”.
    private static StlInfo? InspectAscii(ReadOnlySpan<byte> data)
    {
        var text = Encoding.ASCII.GetString(data);
        var trimmed = text.AsSpan().TrimStart();
        if (!trimmed.StartsWith("solid", StringComparison.OrdinalIgnoreCase)) return null;
        if (text.IndexOf("endsolid", StringComparison.OrdinalIgnoreCase) < 0) return null;

        var facets = 0;
        var vertices = 0;
        foreach (var token in text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
        {
            if (token.Equals("endfacet", StringComparison.OrdinalIgnoreCase)) facets++;
            else if (token.Equals("vertex", StringComparison.OrdinalIgnoreCase)) vertices++;
        }
        return facets > 0 && vertices == facets * 3 ? new StlInfo(false, facets) : null;
    }
}

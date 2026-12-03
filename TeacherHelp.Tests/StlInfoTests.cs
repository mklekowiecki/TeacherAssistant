using System.Text;
using TeacherHelp.Session;

namespace TeacherHelp.Tests;

public class StlInfoTests
{
    /// <summary>Binarny STL: 80 bajtów nagłówka, liczba trójkątów, 50 bajtów na trójkąt.</summary>
    public static byte[] BinaryStl(int triangles, string header = "")
    {
        var data = new byte[84 + 50 * triangles];
        Encoding.ASCII.GetBytes(header).CopyTo(data, 0);
        BitConverter.GetBytes((uint)triangles).CopyTo(data, 80);
        return data;
    }

    private static byte[] AsciiStl(int triangles)
    {
        var text = new StringBuilder("solid test\n");
        for (var i = 0; i < triangles; i++)
            text.Append("""
                facet normal 0 0 1
                  outer loop
                    vertex 0 0 0
                    vertex 1 0 0
                    vertex 0 1 0
                  endloop
                endfacet

                """);
        text.Append("endsolid test\n");
        return Encoding.ASCII.GetBytes(text.ToString());
    }

    [Fact]
    public void Reads_triangle_count_of_binary_stl()
    {
        Assert.Equal(new StlInfo(true, 3), StlInfo.Inspect(BinaryStl(3)));
    }

    [Fact]
    public void Binary_stl_with_solid_header_is_still_binary()
    {
        Assert.Equal(new StlInfo(true, 2), StlInfo.Inspect(BinaryStl(2, "solid exported by CAD")));
    }

    [Fact]
    public void Reads_triangle_count_of_ascii_stl()
    {
        Assert.Equal(new StlInfo(false, 4), StlInfo.Inspect(AsciiStl(4)));
    }

    [Fact]
    public void Rejects_truncated_binary_stl()
    {
        var data = BinaryStl(5);
        Assert.Null(StlInfo.Inspect(data.AsSpan(0, data.Length - 10)));
    }

    [Fact]
    public void Rejects_empty_models_and_other_files()
    {
        Assert.Null(StlInfo.Inspect(BinaryStl(0)));
        Assert.Null(StlInfo.Inspect(AsciiStl(0)));
        Assert.Null(StlInfo.Inspect([]));
        Assert.Null(StlInfo.Inspect(Encoding.ASCII.GetBytes("<html>nie model</html>")));
    }

    [Fact]
    public void Rejects_ascii_stl_with_broken_facet()
    {
        var text = Encoding.ASCII.GetString(AsciiStl(2));
        var broken = text.Remove(text.IndexOf("vertex", StringComparison.Ordinal), "vertex 0 0 0".Length);
        Assert.Null(StlInfo.Inspect(Encoding.ASCII.GetBytes(broken)));
    }
}

using System.Text;

namespace TeacherHelp.Session;

/// <summary>
/// CSV dla polskiego Excela, wspólny dla lekcji, ankiety i budżetu: parser, pole z ochroną przed formułami i jej cofnięcie.
/// </summary>
internal static class CsvCodec
{
    /// <summary>Znaki, od których Excel zaczyna formułę – takie pole dostaje na początku apostrof.</summary>
    private const string FormulaStart = "=+-@\t\r";

    /// <summary>Parser CSV: pola w cudzysłowach mogą zawierać separator, nową linię i podwojony cudzysłów.</summary>
    public static List<List<string>> Parse(string text, char separator)
    {
        var records = new List<List<string>>();
        var record = new List<string>();
        var field = new StringBuilder();
        var quoted = false;
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            if (quoted)
            {
                if (c != '"') field.Append(c);
                else if (i + 1 < text.Length && text[i + 1] == '"') { field.Append('"'); i++; }
                else quoted = false;
            }
            else if (c == '"' && field.Length == 0) quoted = true;
            else if (c == separator) { record.Add(field.ToString()); field.Clear(); }
            else if (c is '\r' or '\n')
            {
                if (c == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++;
                record.Add(field.ToString()); field.Clear();
                records.Add(record); record = [];
            }
            else field.Append(c);
        }
        if (field.Length > 0 || record.Count > 0) { record.Add(field.ToString()); records.Add(record); }
        return records;
    }

    /// <summary>Pole do zapisu (separator „;”). Ochrona przed wstrzykiwaniem formuł do Excela – imię i nazwisko wpisuje uczeń.</summary>
    public static string Field(string value)
    {
        if (value.Length > 0 && FormulaStart.Contains(value[0])) value = "'" + value;
        return value.IndexOfAny([';', '"', '\n', '\r']) >= 0 ? $"\"{value.Replace("\"", "\"\"")}\"" : value;
    }

    /// <summary>Cofa ochronę przed formułami dodaną w <see cref="Field"/>.</summary>
    public static string Unescape(string value) =>
        value.Length > 1 && value[0] == '\'' && FormulaStart.Contains(value[1]) ? value[1..] : value;
}

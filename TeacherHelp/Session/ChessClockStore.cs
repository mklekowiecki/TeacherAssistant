using System.Text.Encodings.Web;
using System.Text.Json;

namespace TeacherHelp.Session;

/// <summary>Tempo gry: minuty dla każdego gracza i sekundy dodawane po każdym ruchu (naciśnięciu zegara).</summary>
public sealed record ChessTempo(int Minutes, int Increment)
{
    public const int MaxMinutes = 180;
    public const int MaxIncrement = 60;

    public bool Valid => Minutes is >= 1 and <= MaxMinutes && Increment is >= 0 and <= MaxIncrement;
}

/// <summary>
/// Domyślny zegar nowych partii (wspólny dla wszystkich zestawów). Enabled = false – partie bez zegara; tempo zostaje
/// zapamiętane. Locked – uczniowie nie mogą zmienić wyboru nauczyciela.
/// </summary>
public sealed record ChessClockSettings(bool Enabled, int Minutes, int Increment, bool Locked)
{
    public static ChessClockSettings Default { get; } = new(true, 10, 5, false);

    public ChessTempo? Tempo() => Enabled ? new ChessTempo(Minutes, Increment) : null;
}

/// <summary>Ustawienia zegara szachowego od nauczyciela (zegar.json obok zestawów figur).</summary>
public sealed class ChessClockStore
{
    public const string FileName = "zegar.json";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private readonly Lock _lock = new();
    private readonly string _file;
    private ChessClockSettings _settings;

    public ChessClockStore(string root)
    {
        _file = Path.Combine(root, FileName);
        _settings = Read() ?? ChessClockSettings.Default;
    }

    public ChessClockSettings Get()
    {
        lock (_lock) return _settings;
    }

    /// <exception cref="ArgumentException">Nieprawidłowe tempo (komunikat dla nauczyciela).</exception>
    public ChessClockSettings Save(ChessClockSettings? settings)
    {
        if (settings is null || !new ChessTempo(settings.Minutes, settings.Increment).Valid)
            throw new ArgumentException($"Zegar: od 1 do {ChessTempo.MaxMinutes} minut i od 0 do {ChessTempo.MaxIncrement} sekund za ruch.");
        lock (_lock)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_file)!);
            var tmp = _file + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(settings, Json));
            File.Move(tmp, _file, overwrite: true);
            _settings = settings;
        }
        return settings;
    }

    /// <summary>Tempo nowej partii: wybór ucznia (null – bez zegara), a przy blokadzie zawsze ustawienie nauczyciela.</summary>
    public ChessTempo? Resolve(ChessTempo? requested)
    {
        var settings = Get();
        return settings.Locked ? settings.Tempo() : requested;
    }

    private ChessClockSettings? Read()
    {
        try
        {
            return File.Exists(_file)
                && JsonSerializer.Deserialize<ChessClockSettings>(File.ReadAllText(_file), Json) is { } s
                && new ChessTempo(s.Minutes, s.Increment).Valid ? s : null;
        }
        catch (Exception) { return null; } // uszkodzony plik – ustawienia domyślne
    }
}

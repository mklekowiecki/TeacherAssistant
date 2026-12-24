namespace TeacherHelp.Session;

/// <summary>
/// Bierki na planszy odtworzone z listy ruchów – bez sprawdzania legalności (to robi chess.js w przeglądarkach).
/// Potrzebne przy końcu czasu: przeciwnik z samym królem nie może dać mata, więc jest remis.
/// </summary>
public static class ChessMaterial
{
    /// <summary>Czy strona ("w"/"b") ma na planszy samego króla.</summary>
    public static bool OnlyKing(IEnumerable<ChessMove> moves, string side)
    {
        var board = Play(moves);
        return !board.Values.Any(p => char.IsUpper(p) == (side == "w") && char.ToLowerInvariant(p) != 'k');
    }

    // Pole ("e4") → bierka: wielka litera – biała, mała – czarna.
    private static Dictionary<string, char> Play(IEnumerable<ChessMove> moves)
    {
        var board = new Dictionary<string, char>();
        const string back = "rnbqkbnr";
        for (var i = 0; i < 8; i++)
        {
            var file = (char)('a' + i);
            board[$"{file}1"] = char.ToUpperInvariant(back[i]);
            board[$"{file}2"] = 'P';
            board[$"{file}7"] = 'p';
            board[$"{file}8"] = back[i];
        }
        foreach (var m in moves)
        {
            if (!board.Remove(m.From, out var piece)) continue;
            var kind = char.ToLowerInvariant(piece);
            // Bicie w przelocie: pion idzie na ukos na puste pole – znika pion stojący obok pola startowego.
            if (kind == 'p' && m.From[0] != m.To[0] && !board.ContainsKey(m.To)) board.Remove($"{m.To[0]}{m.From[1]}");
            // Roszada: król o dwa pola – wieża przeskakuje na drugą stronę króla.
            if (kind == 'k' && Math.Abs(m.From[0] - m.To[0]) == 2)
            {
                var kingSide = m.To[0] > m.From[0];
                if (board.Remove($"{(kingSide ? 'h' : 'a')}{m.From[1]}", out var rook)) board[$"{(kingSide ? 'f' : 'd')}{m.From[1]}"] = rook;
            }
            board[m.To] = m.Promotion is { Length: 1 } p ? (char.IsUpper(piece) ? char.ToUpperInvariant(p[0]) : p[0]) : piece;
        }
        return board;
    }
}

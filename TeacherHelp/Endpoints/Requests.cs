using TeacherHelp.Session;

namespace TeacherHelp.Endpoints;

// Treści żądań JSON z panelu nauczyciela.

internal sealed record LoginRequest(string? Password);
internal sealed record RoomRequest(string? Name);
internal sealed record ClassRequest(string? Name, List<string?>? Students);
// Room: kod pokoju dla klasy sprzed podziału na pokoje.
internal sealed record AssignClassRequest(string? Room);
internal sealed record MbotBoardRequest(string? Name, string? Scenario = null, string? ClassId = null);
internal sealed record MbotClassRequest(string? ClassId);
internal sealed record MbotRobotsRequest(int[]? Ids);
internal sealed record MbotShowRequest(int Seconds);
internal sealed record MbotLayoutRequest(MbotLayout? Layout, bool Reset = false);
internal sealed record MbotScenarioRequest(string? Name, MbotLayout? Layout);
internal sealed record StartRequest(int TaskCount, string? ClassName, string? Topic, bool Overwrite, bool HelpVisible = true,
    int PointsPerTask = 1, int PointsPerHelp = 1, string? ClassId = null);
// ClassId: klasa pokoju (jej nazwa i lista uczniów); bez niej ClassName wpisany ręcznie, a uczniowie dopisują się sami.
internal sealed record TemplateRequest(string? ClassName, string? Topic, bool Overwrite, string? ClassId = null);
internal sealed record MoveTaskRequest(int To);
internal sealed record HiddenRequest(bool Hidden);
internal sealed record TaskRequest(string? Title, string? Description = null, Dictionary<string, string?>? GroupDescriptions = null,
    bool? RequiresApproval = null, bool? Hidden = null);
internal sealed record RejectRequest(string? Comment);
internal sealed record CategoryRequest(string? Category);
internal sealed record HelpVisibleRequest(bool Visible);
internal sealed record ScoringRequest(int PerTask, int PerHelp);
internal sealed record ClassTaskRequest(int? Number);
internal sealed record HelpCountRequest(int Delta);
internal sealed record AwardGiveRequest(string? KindId, string? Note);
internal sealed record AwardMoveRequest(string? ClassId, string? StudentId);
internal sealed record SurveyStartRequest(string?[]? Questions, bool Named, string? Description = null);
internal sealed record ChessPieceRequest(List<string?>? Authors, double? Scale);
// Look: domyślny wygląd zestawu; ClearLook – usuwa go.
internal sealed record ChessSetRequest(string? Name, Dictionary<string, ChessPieceRequest>? Pieces = null,
    ChessLookRequest? Look = null, bool ClearLook = false,
    bool? SeparateBlack = null, Dictionary<string, ChessPieceRequest>? BlackPieces = null);
internal sealed record ChessLookRequest(string? Board, string? Pieces);

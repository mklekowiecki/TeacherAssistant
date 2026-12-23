using TeacherHelp.Session;

namespace TeacherHelp.Endpoints;

public sealed record SelfDescriptionsRequest(List<string?>? Descriptions);

/// <summary>Samoocena (za hasłem): początek i koniec w sesji zamka, cofnięcie wpisu, opisy ocen. Stan na żywo idzie przez hub.</summary>
internal static class SelfAssessmentEndpoints
{
    public static IEndpointRouteBuilder MapSelfAssessmentEndpoints(this IEndpointRouteBuilder secured)
    {
        var self = secured.MapGroup("/self-assessment");
        self.MapPut("/descriptions", (SelfDescriptionsRequest body, DoorLockService doors) => Try(() =>
        {
            doors.SetSelfDescriptions(body.Descriptions);
            return true;
        }));
        self.MapPost("/sessions/{id}/start", (string id, DoorLockService doors) => Try(() => doors.StartSelfAssessment(id)));
        self.MapPost("/sessions/{id}/end", (string id, DoorLockService doors) => Try(() => doors.EndSelfAssessment(id)));
        self.MapDelete("/sessions/{id}/students/{studentId}", (string id, string studentId, DoorLockService doors) =>
            Try(() => doors.UndoSelfAssessment(id, studentId)));
        return secured;
    }

    private static IResult Try(Func<bool> action)
    {
        try { return action() ? Results.NoContent() : Results.NotFound(); }
        catch (ArgumentException e) { return Results.BadRequest(e.Message); }
    }
}

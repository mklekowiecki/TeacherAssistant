using TeacherHelp.Session;
using static TeacherHelp.Endpoints.EndpointHelpers;

namespace TeacherHelp.Endpoints;

/// <summary>Ankieta „Co kumam” – start, zamknięcie i eksport wyników (stan na żywo idzie przez huby ankiety).</summary>
internal static class SurveyEndpoints
{
    public static IEndpointRouteBuilder MapSurveyEndpoints(this IEndpointRouteBuilder secured)
    {
        secured.MapPost("/survey/start", (SurveyStartRequest req, SurveyService survey) =>
            survey.Start(req.Questions, req.Named, req.Description)
                ? Results.NoContent()
                : Results.BadRequest($"Wpisz od 1 do {SurveyService.MaxQuestions} pytań."));

        secured.MapPost("/survey/close", (SurveyService survey) =>
            survey.Close() ? Results.NoContent() : Results.Conflict("Brak otwartej ankiety."));

        secured.MapGet("/survey/export.csv", (SurveyService survey, TimeProvider clock) =>
            survey.ExportCsv() is { } csv ? CsvFile(csv, ExportName("co-kumam", clock)) : Results.NotFound());

        return secured;
    }
}

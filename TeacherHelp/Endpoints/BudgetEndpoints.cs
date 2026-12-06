using TeacherHelp.Session;
using static TeacherHelp.Endpoints.EndpointHelpers;

namespace TeacherHelp.Endpoints;

/// <summary>Gra „Budżet domowy” – sterowanie grą przez nauczyciela, eksport i wznowienie z pliku.</summary>
internal static class BudgetEndpoints
{
    public static IEndpointRouteBuilder MapBudgetEndpoints(this IEndpointRouteBuilder secured)
    {
        secured.MapPost("/budget/start", (BudgetService budget) =>
        {
            budget.Start();
            return Results.NoContent();
        });

        secured.MapPost("/budget/finish", (BudgetService budget) =>
            budget.Finish() ? Results.NoContent() : Results.Conflict("Gra nie trwa."));

        secured.MapPost("/budget/players/{id}/next", (string id, BudgetService budget) =>
            budget.NextMonth(id) ? Results.NoContent() : Results.Conflict("Gra nie trwa albo gracz ma już ostatni miesiąc."));

        secured.MapPost("/budget/players/{id}/disconnect", (string id, BudgetService budget) =>
            budget.DisconnectPlayer(id) ? Results.NoContent() : Results.NotFound());

        secured.MapGet("/budget/export.csv", (BudgetService budget, TimeProvider clock) =>
            CsvFile(budget.ExportCsv(), ExportName("budzet-domowy", clock)));

        // Wznowienie gry z pliku z eksportu – jak przy lekcji (formularz czytamy ręcznie, bez antiforgery).
        secured.MapPost("/budget/import", async (HttpRequest request, BudgetService budget, CancellationToken ct) =>
        {
            var (upload, error) = await ReadCsvUploadAsync(request, "Plik jest za duży jak na zapis gry.", ct);
            if (upload is null) return error!;
            try
            {
                return budget.Import(upload.Csv) ? Results.NoContent() : Results.Conflict("Gra trwa – najpierw ją zakończ.");
            }
            catch (FormatException e)
            {
                return Results.BadRequest(e.Message);
            }
        });

        // Autozapisy (na wypadek, gdy nauczyciel zapomniał o eksporcie): lista, pobranie i wznowienie.
        secured.MapGet("/budget/saves", (BudgetAutoSaver saver) => saver.List());

        secured.MapGet("/budget/saves/{name}", (string name, BudgetAutoSaver saver) =>
            saver.Read(name) is { } csv ? CsvFile(csv.TrimStart('﻿'), name) : Results.NotFound());

        secured.MapPost("/budget/saves/{name}/restore", (string name, BudgetAutoSaver saver, BudgetService budget) =>
        {
            if (saver.Read(name) is not { } csv) return Results.NotFound();
            try
            {
                return budget.Import(csv) ? Results.NoContent() : Results.Conflict("Gra trwa – najpierw ją zakończ.");
            }
            catch (FormatException e)
            {
                return Results.BadRequest(e.Message);
            }
        });

        secured.MapDelete("/budget/players/{id}", (string id, BudgetService budget) =>
            budget.RemovePlayer(id) ? Results.NoContent() : Results.NotFound());

        return secured;
    }
}

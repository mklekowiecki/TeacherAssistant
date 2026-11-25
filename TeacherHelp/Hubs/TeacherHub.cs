using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using TeacherHelp.Session;

namespace TeacherHelp.Hubs;

/// <summary>Hub nauczyciela: tylko odczyt. Zmiany idą przez endpointy /api/teacher/*.</summary>
[Authorize]
public sealed class TeacherHub(SessionService session, LessonAutoSaver saver) : Hub
{
    public Dashboard GetDashboard() => session.GetDashboard();

    /// <summary>Ostatni autozapis – panel pokazuje go po połączeniu; potem dostaje "saveStatus" po każdym zapisie.</summary>
    public SaveStatus? GetSaveStatus() => saver.LastStatus;
}

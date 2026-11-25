using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using TeacherHelp.Session;

namespace TeacherHelp.Hubs;

/// <summary>
/// Hub nauczyciela: tylko odczyt. Zmiany idą przez endpointy /api/teacher/*.
/// Połączenie obserwuje jeden pokój naraz (ten otwarty w panelu) – dostaje jego "dashboard" i "saveStatus";
/// listę pokoi ("rooms") dostają wszyscy nauczyciele.
/// </summary>
[Authorize]
public sealed class TeacherHub(RoomRegistry rooms) : Hub
{
    private const string WatchedKey = "room";

    public static string Group(string room) => $"room:{room}";

    public IReadOnlyList<RoomSummary> GetRooms() => rooms.Summaries();

    /// <summary>Przełącza obserwowany pokój i zwraca jego dashboard (null = bez pokoju albo nie ma takiego pokoju).</summary>
    public async Task<Dashboard?> GetDashboard(string? room)
    {
        var r = rooms.Get(room);
        var previous = Context.Items.TryGetValue(WatchedKey, out var value) ? value as string : null;
        if (previous is not null && previous != r?.Code) await Groups.RemoveFromGroupAsync(Context.ConnectionId, Group(previous));
        if (r is null)
        {
            Context.Items.Remove(WatchedKey);
            return null;
        }
        if (previous != r.Code) await Groups.AddToGroupAsync(Context.ConnectionId, Group(r.Code));
        Context.Items[WatchedKey] = r.Code;
        return r.Session.GetDashboard();
    }

    /// <summary>Ostatni autozapis pokoju – panel pokazuje go po wejściu; potem dostaje "saveStatus" po każdym zapisie.</summary>
    public SaveStatus? GetSaveStatus(string? room) => rooms.Get(room)?.Saver.LastStatus;
}

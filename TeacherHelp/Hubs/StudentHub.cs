using Microsoft.AspNetCore.SignalR;
using TeacherHelp.Session;

namespace TeacherHelp.Hubs;

/// <summary>
/// Widok ucznia w pokoju: kod i nazwa pokoju oraz stan lekcji w nim. Awards – tylko nagrody tego ucznia (null, gdy nie wszedł,
/// nie ma go na liście klasy albo nauczyciel nie używa nagród).
/// </summary>
public sealed record RoomStudentView(string Code, string Name, StudentView View, StudentAwards? Awards = null);

/// <summary>
/// Hub ucznia. Uczeń najpierw wybiera pokój (z listy pokoi z trwającą lekcją albo z linku ?pokoj=kod),
/// potem identyfikuje się tokenem otrzymanym przy dołączeniu (trzymanym w localStorage osobno dla każdego pokoju),
/// więc odświeżenie strony nie gubi jego kliknięć. Po każdej zmianie w pokoju serwer wysyła "changed",
/// a klient pobiera swój aktualny widok przez GetView. Zmiana listy pokoi z lekcją – sygnał "rooms".
/// </summary>
public sealed class StudentHub(RoomRegistry rooms) : Hub
{
    public static string Group(string room) => $"room:{room}";

    /// <summary>Pokoje, w których trwa lekcja (do wyboru, gdy jest ich więcej niż jeden).</summary>
    public IReadOnlyList<RoomChoice> GetRooms() => rooms.WithLesson();

    /// <summary>Null = nie ma takiego pokoju (albo został usunięty).</summary>
    public async Task<RoomStudentView?> GetView(string? room, string? token)
    {
        if (rooms.Get(room) is not { } r) return null;
        await Groups.AddToGroupAsync(Context.ConnectionId, Group(r.Code));
        r.Session.Connect(Context.ConnectionId, token);
        var awards = r.Session.ClassMemberOf(token) is { } member ? r.Awards.For(member) : null;
        return new RoomStudentView(r.Code, r.Name, r.Session.GetStudentView(token), awards);
    }

    public JoinResult Join(string? room, string? firstName, string? lastName) =>
        rooms.Get(room)?.Session.Join(firstName, lastName, Context.ConnectionId) ?? new JoinResult(JoinStatus.NoSession);

    /// <summary>Powrót do sesji: uczeń wybiera siebie z listy rozłączonych uczniów.</summary>
    public JoinResult Claim(string? room, string? studentId) =>
        rooms.Get(room)?.Session.Claim(studentId, Context.ConnectionId) ?? new JoinResult(JoinStatus.NoSession);

    /// <summary>Zamknięta karta: uczeń bez innych otwartych kart pojawia się na liście do wybrania.</summary>
    public override Task OnDisconnectedAsync(Exception? exception)
    {
        rooms.Disconnect(Context.ConnectionId);
        return base.OnDisconnectedAsync(exception);
    }

    /// <summary>Zgłoszenie zadania z opcjonalnym tekstem i Id obrazków (wysłanych przez /api/student/result-images). Null = OK, inaczej komunikat.</summary>
    public string? Submit(string? room, string? token, int number, string? text, string[]? images) =>
        rooms.Get(room) is { } r ? r.Session.Submit(token, number, text, images) : "Ta lekcja już się skończyła.";

    /// <summary>Cofnięcie zgłoszenia, którego nauczyciel jeszcze nie rozpatrzył.</summary>
    public bool Withdraw(string? room, string? token, int number) => rooms.Get(room)?.Session.Withdraw(token, number) ?? false;

    /// <summary>Uczeń zobaczył swoje nowe nagrody – animacja już się nie powtórzy.</summary>
    public void AwardsSeen(string? room, string? token, string[]? ids)
    {
        if (rooms.Get(room) is { } r && r.Session.ClassMemberOf(token) is { } member) r.Awards.MarkSeen(member, ids ?? []);
    }

    /// <summary>Prośba o pomoc (Rączka). False, gdy ręka już jest podniesiona albo lekcja się skończyła.</summary>
    public bool RaiseHand(string? room, string? token) => rooms.Get(room)?.Session.RaiseHand(token) ?? false;

    /// <summary>Prośba o pomoc przy konkretnym zadaniu (kafelek albo okno zadania); przenosi już podniesioną rękę.</summary>
    public bool RaiseHandFor(string? room, string? token, int number) => rooms.Get(room)?.Session.RaiseHandFor(token, number) ?? false;

    public bool LowerHand(string? room, string? token) => rooms.Get(room)?.Session.LowerHand(token) ?? false;

    /// <summary>
    /// „Idę pomóc”. Null = OK, inaczej komunikat dla pomocnika. Proszący dostaje "helpComing" z imieniem pomocnika
    /// (tylko jego karty – reszta klasy widzi po "changed", że prośba zniknęła).
    /// </summary>
    public async Task<string?> HelpWith(string? room, string? token, string? studentId)
    {
        if (rooms.Get(room) is not { } r) return "Ta lekcja już się skończyła.";
        var result = r.Session.HelpWith(token, studentId);
        if (result.Error is null && result.AskerConnections.Count > 0)
            await Clients.Clients(result.AskerConnections).SendAsync("helpComing", result.HelperName);
        return result.Error;
    }
}

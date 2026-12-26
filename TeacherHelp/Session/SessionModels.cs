using System.Text.Json.Serialization;

namespace TeacherHelp.Session;

// Widoki i wyniki operacji lekcji (SessionService) – to, co dostają huby, endpointy i klienci.

/// <summary>
/// Status zadania u ucznia. New → (uczeń zgłasza) Submitted → (nauczyciel) Approved albo NeedsWork (z komentarzem).
/// Zadanie bez wymaganego zatwierdzenia po zgłoszeniu od razu jest Approved. Kolejne zadanie odsłania się po Approved.
/// </summary>
[JsonConverter(typeof(JsonStringEnumConverter<WorkStatus>))]
public enum WorkStatus { New, Submitted, NeedsWork, Approved }

/// <summary>
/// Description: treść zadania dla wszystkich jako HTML (z edytora nauczyciela). GroupDescriptions: warianty treści
/// dla grup A/B/C (uczeń widzi treść wspólną i wariant swojej grupy). Klienci przepuszczają HTML przez RichText.sanitize.
/// </summary>
/// RequiresApproval: zgłoszenie ucznia czeka na zatwierdzenie nauczyciela (inaczej od razu jest zatwierdzone).
/// Hidden: zadanie ukryte przed całą klasą – uczeń nie dostaje o nim nic, a w łańcuchu blokad jest pomijane.
public sealed record TaskItem(int Number, string? Title, string? Description = null, IReadOnlyDictionary<string, string>? GroupDescriptions = null,
    bool RequiresApproval = false, bool Hidden = false)
{
    /// <summary>Wszystkie fragmenty treści (wspólna i warianty) – np. do szukania obrazków.</summary>
    public IEnumerable<string?> AllDescriptions() => GroupDescriptions is null ? [Description] : [Description, .. GroupDescriptions.Values];
}

/// <summary>
/// Plik udostępniony przez nauczyciela. TaskNumber == null oznacza materiał ogólny dla całej lekcji.
/// Categories: grupy (A/B/C), które widzą plik; pusta lista = wszyscy uczniowie.
/// Uczeń dostaje pliki zawsze z pustą listą – nie może po niej poznać swojej grupy.
/// </summary>
public sealed record SharedFile(string Id, string Name, long Size, int? TaskNumber, IReadOnlyList<string> Categories)
{
    public SharedFile(string id, string name, long size, int? taskNumber) : this(id, name, size, taskNumber, []) { }
}

/// <summary>
/// GroupDescription: wariant treści dla grupy ucznia (bez nazwy grupy – uczeń nie powinien jej poznać).
/// Locked: poprzednie zadanie nie jest jeszcze zatwierdzone – bez treści i plików (serwer ich nie wysyła).
/// ResultText/ResultImages: ostatnie zgłoszenie (puste po „do poprawy” – uczeń zaczyna od nowa).
/// Comment: komentarz nauczyciela przy „do poprawy” (zostaje widoczny do zatwierdzenia).
/// SubmitCooldown: za ile sekund uczeń może zgłosić zadanie ponownie po własnym cofnięciu (0 = od razu).
/// NextHeld: następne zadanie wstrzymuje granica klasy – po zatwierdzeniu tego uczeń „czeka na resztę klasy”.
/// </summary>
public sealed record StudentTaskView(int Number, string? Title, bool Done, IReadOnlyList<SharedFile> Files, string? Description = null,
    string? GroupDescription = null, WorkStatus Status = WorkStatus.New, bool Locked = false, bool RequiresApproval = false,
    string? Comment = null, string? ResultText = null, IReadOnlyList<string>? ResultImages = null, bool CanWithdraw = false,
    bool NextHeld = false, int SubmitCooldown = 0);

/// <summary>
/// Postęp ucznia w zadaniu dla nauczyciela: ostatnie zgłoszenie (tekst, Id obrazków), komentarz, odsłonięcie.
/// Held: zadanie zablokowane tylko przez granicę klasy (poprzednie jest zatwierdzone).
/// Seen: nauczyciel otworzył to zgłoszenie. WaitingSeconds: ile zgłoszenie już czeka (klient odlicza dalej).
/// </summary>
public sealed record StudentTaskRow(int Number, WorkStatus Status, bool Locked, string? Text, IReadOnlyList<string> Images,
    string? Comment, DateTime? SubmittedAt, bool Unlocked, bool Held = false, bool Seen = false, int WaitingSeconds = 0);

/// <summary>Uczeń bez otwartej przeglądarki (zamknął ją, wznowienie sesji z CSV), do wybrania na ekranie logowania.</summary>
public sealed record StudentChoice(string Id, string Name);

/// <summary>
/// Co widzi uczeń. State: "waiting" (brak sesji), "login" (sesja trwa, uczeń niezalogowany), "active".
/// Disconnected – tylko w stanie "login": uczniowie sesji, za których nikt jeszcze nie wrócił.
/// RosterOnly – nauczyciel wczytał listę klasy: uczeń wybiera siebie z listy, a kogo na niej nie ma – wpisuje imię i nazwisko.
/// WaitingForClass: uczeń zrobił, co mógł, i czeka na resztę klasy (może pomagać). HelpersReady: tylko dla ucznia, który nie skończył
/// zadania klasy – ilu kolegów może mu pomóc (sama liczba, bez nazwisk; 0 przy wyłączonej widoczności próśb).
/// HandCooldown: za ile sekund uczeń może znowu poprosić o pomoc po własnym opuszczeniu ręki (0 = od razu).
/// </summary>
public sealed record StudentView(
    string State,
    string? Name,
    IReadOnlyList<StudentTaskView> Tasks,
    IReadOnlyList<SharedFile> Files,
    IReadOnlyList<StudentChoice> Disconnected,
    bool RosterOnly = false,
    HandView? MyHand = null,
    bool HelpVisible = false,
    IReadOnlyList<HandView>? Hands = null,
    Points? MyPoints = null,
    Scoring? Scoring = null,
    bool WaitingForClass = false,
    int HelpersReady = 0,
    int HandCooldown = 0);

/// <summary>
/// Prośba o pomoc (podniesiona ręka). TaskNumber: pierwsze niezatwierdzone zadanie (null = wszystkie zatwierdzone).
/// WaitingSeconds: ile uczeń już czeka – klient odlicza dalej od chwili odebrania (bez porównywania zegarów).
/// </summary>
public sealed record HandView(string StudentId, string Name, int? TaskNumber, int WaitingSeconds);

/// <summary>Wynik „Idę pomóc”: Error = komunikat dla pomocnika; przy sukcesie połączenia proszącego i imię pomocnika.</summary>
public sealed record HelpResult(string? Error, IReadOnlyList<string> AskerConnections, string? HelperName = null);

/// <summary>
/// Connected == false: uczeń jest w sesji, ale nie ma otwartej przeglądarki (zamknął ją albo jest z importu CSV).
/// Category: grupa A/B/C albo null (uczeń widzi tylko pliki dla wszystkich).
/// Joined == false: nikt go jeszcze nie wybrał – jest tylko na liście klasy.
/// MemberId: id na liście klasy (null = nie ma go na niej, więc nie można mu dać nagrody).
/// </summary>
/// Done: zadania zatwierdzone. Progress: status każdego zadania (w kolejności zadań).
public sealed record StudentRow(string Id, string FirstName, string LastName, string Name, bool Connected, IReadOnlyList<int> Done, string? Category = null,
    IReadOnlyList<StudentTaskRow>? Progress = null, Points? Points = null, bool Joined = true, string? MemberId = null);

/// <summary>Punktacja lekcji: punkty za każde zatwierdzone zadanie i za każdą pomoc (liczoną przez nauczyciela). 0 = bez punktów.</summary>
public sealed record Scoring(int PerTask, int PerHelp)
{
    public const int Max = 10;
    public static readonly Scoring Default = new(1, 1);
    public static bool IsValid(int points) => points is >= 0 and <= Max;
}

/// <summary>
/// Punkty ucznia – zawsze liczone ze stanu: zatwierdzone zadania × <see cref="Scoring.PerTask"/>
/// i pomoce × <see cref="Scoring.PerHelp"/>. Zmiana punktacji przelicza je wstecz.
/// </summary>
public sealed record Points(int TaskCount, int HelpCount, int TaskPoints, int HelpPoints)
{
    public static readonly Points Zero = new(0, 0, 0, 0);
    public int Total => TaskPoints + HelpPoints;
    public static Points operator +(Points a, Points b) =>
        new(a.TaskCount + b.TaskCount, a.HelpCount + b.HelpCount, a.TaskPoints + b.TaskPoints, a.HelpPoints + b.HelpPoints);
    public static Points Of(int taskCount, int helpCount, Scoring scoring) =>
        new(taskCount, helpCount, taskCount * scoring.PerTask, helpCount * scoring.PerHelp);
}

/// <summary>DoneCount: zatwierdzone; PendingCount: zgłoszone, czekają na nauczyciela.</summary>
public sealed record TaskStat(int Number, int DoneCount, int Percent, int PendingCount = 0);

/// <summary>ClassId: klasa pokoju, z której jest lista uczniów (null = lekcja bez niej).</summary>
public sealed record Dashboard(
    long Version,
    bool Active,
    IReadOnlyList<TaskItem> Tasks,
    IReadOnlyList<StudentRow> Students,
    IReadOnlyList<TaskStat> Stats,
    IReadOnlyList<SharedFile> Files,
    bool RosterOnly = false,
    LessonInfo? Lesson = null,
    IReadOnlyList<HandView>? Hands = null,
    bool HelpVisible = true,
    bool Started = false,
    Scoring? Scoring = null,
    int? ClassTask = null,
    string? ClassId = null);

/// <summary>RosterOnly: nieużywany (dawniej blokada wpisywania imienia po wczytaniu listy klasy); zostaje dla zgodności klienta.</summary>
public enum JoinStatus { Ok, NoSession, InvalidName, NameTaken, NotAvailable, RosterOnly }

/// <summary>Wynik wczytania listy klasy: ilu uczniów dopisano, a ilu już było w sesji (dostali tylko kategorię).</summary>
public sealed record RosterResult(int Added, int Matched);

public sealed record JoinResult(JoinStatus Status, string? Token = null);

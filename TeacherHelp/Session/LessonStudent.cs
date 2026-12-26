namespace TeacherHelp.Session;

/// <summary>
/// Uczeń w trwającej lekcji. Sam nie jest thread-safe – czyta go i zmienia tylko <see cref="SessionService"/> pod swoją blokadą.
/// </summary>
internal sealed class LessonStudent(string id, string? token, string firstName, string lastName)
{
    public string Id { get; } = id;
    /// <summary>Null = nikt jeszcze nie wrócił za tego ucznia (np. po imporcie CSV) albo nauczyciel go odłączył.</summary>
    public string? Token { get; set; } = token;
    /// <summary>Otwarte połączenia (karty przeglądarki) ucznia. Puste = uczeń rozłączony, można go wybrać z listy.</summary>
    public HashSet<string> Connections { get; } = [];
    public bool Online => Connections.Count > 0;
    /// <summary>Ktoś już wybrał tego ucznia na tej lekcji. False = tylko wpis z listy klasy („jeszcze nie wszedł”).</summary>
    public bool Joined { get; set; }
    /// <summary>Uczniowie z listy klasy mają całe „Dane ucznia” w FirstName i puste LastName (nie dzielimy napisu).</summary>
    public string FirstName { get; set; } = firstName;
    public string LastName { get; set; } = lastName;
    public string Name => $"{FirstName} {LastName}".Trim();
    public Dictionary<int, TaskProgress> Tasks { get; } = [];
    public string? Category { get; set; }
    /// <summary>Prośba o pomoc (null = ręka opuszczona). Tylko w pamięci – nie trafia do zapisu lekcji.</summary>
    public DateTime? HandRaisedAt { get; set; }
    /// <summary>Zadanie, przy którym uczeń poprosił o pomoc (null = przycisk w nagłówku – liczy się bieżące zadanie).</summary>
    public int? HandTask { get; set; }
    /// <summary>Kiedy uczeń sam opuścił rękę – przez chwilę nie może poprosić znowu. Tylko w pamięci.</summary>
    public DateTime? HandLoweredAt { get; set; }
    /// <summary>Ile razy uczeń pomógł innym – liczy nauczyciel (+/−), zapisywane razem z lekcją.</summary>
    public int HelpCount { get; set; }

    /// <summary>Postęp w zadaniu; brakujący jest tworzony (status New).</summary>
    public TaskProgress Get(int number) => Tasks.TryGetValue(number, out var p) ? p : Tasks[number] = new TaskProgress();
    public WorkStatus StatusOf(int number) => Tasks.TryGetValue(number, out var p) ? p.Status : WorkStatus.New;
    public bool Approved(int number) => StatusOf(number) == WorkStatus.Approved;
    public Points PointsFor(Scoring scoring) => Points.Of(Tasks.Values.Count(p => p.Status == WorkStatus.Approved), HelpCount, scoring);
    public IReadOnlyList<int> Done => Tasks.Where(t => t.Value.Status == WorkStatus.Approved).Select(t => t.Key).Order().ToList();
}

/// <summary>Stan zadania u ucznia. Text/Images – tylko ostatnie zgłoszenie.</summary>
internal sealed class TaskProgress
{
    public WorkStatus Status { get; set; }
    /// <summary>Status sprzed zgłoszenia – do niego wraca uczeń, gdy cofnie zgłoszenie.</summary>
    public WorkStatus Reopened { get; set; }
    public string? Text { get; set; }
    public List<string> Images { get; set; } = [];
    public string? Comment { get; set; }
    public DateTime? SubmittedAt { get; set; }
    /// <summary>Kiedy uczeń cofnął zgłoszenie – przez chwilę nie może zgłosić znowu. Tylko w pamięci.</summary>
    public DateTime? WithdrawnAt { get; set; }
    /// <summary>Nauczyciel otworzył ostatnie zgłoszenie (na którymkolwiek urządzeniu). Tylko w pamięci.</summary>
    public bool Seen { get; set; }
    /// <summary>Nauczyciel odsłonił zadanie, choć poprzednie nie jest zatwierdzone.</summary>
    public bool Unlocked { get; set; }
    /// <summary>
    /// Zadanie było już otwarte, gdy nauczyciel ustawiał granicę klasy – granica go nie zamyka (zwykła kolejność nadal działa).
    /// </summary>
    public bool Kept { get; set; }
    /// <summary>Zatwierdzone samo (zadanie bez zatwierdzania) – uczeń może je cofnąć.</summary>
    public bool AutoApproved { get; set; }
    /// <summary>Zgłoszenie odrzucone („do poprawy”) – uczeń go już nie widzi, nauczyciel tak.</summary>
    public bool Rejected { get; set; }

    /// <summary>Uczeń może cofnąć zgłoszenie, którego nauczyciel jeszcze nie rozpatrzył (albo zatwierdzone samo).</summary>
    public bool CanWithdraw => Status == WorkStatus.Submitted || Status == WorkStatus.Approved && AutoApproved;
}

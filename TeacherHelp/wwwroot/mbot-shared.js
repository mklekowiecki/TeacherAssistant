// mBot2 – wspólna plansza (docs/mbot2-wspolna-plansza.md), strona /mbot: planszę daje nauczyciel, a na niej jeżdżą roboty
// innych uczniów. /mbot?kod=<kod> – prosto na daną planszę. Ten sam mbot.html pod /mbot-solo to wersja dla jednej osoby:
// własna plansza, szybkość i zadania, bez serwera.
// Ruch swojego robota liczy ta przeglądarka (mbot-run.py). Serwer rozsyła pozycje wszystkich robotów 20 razy na sekundę,
// a cudze roboty są dla naszego symulatora przeszkodami, które widzi czujnik i w które można uderzyć.

export const SHARED = !/\/mbot-solo$/i.test(location.pathname);

const SEND_MS = 50;
const PEEK_MS = 250;
const PEEK_MAX = 300_000;             // znaków; większej wiadomości serwer nie przyjmie i zerwałby połączenie
const ROBOT_SPAN_CM = 22;             // bliżej niż tyle dwa roboty mogą się dotykać
// sessionStorage (do zamknięcia karty, więc następna klasa przy tym komputerze zaczyna od nowa):
const LAST_KEY = "mbot.board";        // po odświeżeniu strony wracamy na tę samą planszę { code, who }
const WINDOW_KEY = "mbot.window";     // losowy znak tego okna – serwer oddaje mu jego robota, choć stare połączenie jeszcze wisi
const GUEST = "";                     // who: „nie ma mnie na liście” (null – jeszcze nie wybrano)

export const session = {
  get(key) { try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* tryb prywatny */ } },
};

function windowId() {
  let id = session.get(WINDOW_KEY);
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
    session.set(WINDOW_KEY, id);
  }
  return id;
}

/**
 * Łączy z serwerem i pilnuje, na której planszy jest uczeń. Jedna plansza – wchodzi sam, kilka – wybiera.
 * Na planszy z listą klasy wybiera jeszcze siebie.
 * onWait(tekst) – nie ma gdzie wejść; onPick(plansze) – do wyboru; onNames(plansza, uczniowie) – wybierz siebie;
 * onJoin(plansza) – także po odzyskaniu połączenia; onLeave(powód, zdjęty przez nauczyciela) – robot znika z planszy; onRobots(numer, inne roboty, podpis);
 * onRobots dostaje na końcu wynik naszego robota w pokazie; lastResult(kod planszy) – wynik do przypomnienia serwerowi albo null;
 * isReady(kod planszy) – czy uczeń ma zgłoszony program; onShow(pokaz albo null) – pokaz się zaczął lub skończył, także po wejściu;
 * onStatus(tekst, stan); onList(można zmienić planszę); onLayout(plansza, reset) – nauczyciel zmienił układ, a przy reset
 * wszystkie roboty wracają na start; onReset() – na start wraca tylko nasz.
 */
export async function connectBoards({ onWait, onPick, onNames, onJoin, onLeave, onRobots, onStatus, onList, onLayout, onReset,
  onShow, isReady, lastResult }) {
  const pinned = new URLSearchParams(location.search).get("kod")?.trim().toLowerCase() || null;
  const hub = new window.signalR.HubConnectionBuilder()
    .withUrl("hubs/mbot")
    .withAutomaticReconnect({ nextRetryDelayInMilliseconds: () => 2000 })
    .build();
  let list = [];                      // plansze z serwera: { code, name, robots, places }
  let me = null;                      // { code, name, id, start, who, label } – nasze miejsce; name – plansza, label – podpis robota
  let naming = null;                  // plansza, na której uczeń właśnie wybiera siebie: { code, name }
  let others = [];
  let connected = false;
  let joining = false;
  let lateLayout = null;              // zmiana układu, która przyszła w trakcie wchodzenia: { code, change }
  let lateShow = null;                // tak samo pokaz: { code, show }
  let picking = false;                // uczeń sam poprosił o zmianę planszy – nie wchodzimy za niego
  let sentAt = 0;
  let sentKey = "";
  let peek = null;                    // nauczyciel ogląda nasz program: { at – kiedy ostatnio wysłany, key – co wysłane }

  function status() {
    onStatus(me ? `${me.name} · ${me.label ?? `robot nr ${me.id}`} · na planszy: ${others.length + 1}` : "Bez planszy", me ? "ready" : "loading");
    onList(!!(me || naming) && !pinned && list.length > 1);
  }

  /** Układ planszy z naszym miejscem startowym – taki sam jak plansza w /mbot. */
  function myArena(layout) {
    me.start = layout.starts[me.id - 1];
    return { ...layout, start: me.start };
  }

  function showRobots(robots) {
    if (!me) return;
    others = robots.filter(r => r.id !== me.id);
    const mine = robots.find(r => r.id === me.id);
    me.label = mine?.name ?? null;
    onRobots(me.id, others, me.label, mine?.points ?? null);
    status();
  }

  async function join(code, who = null) {
    if (joining) return;
    joining = true;
    try {
      const res = await hub.invoke("Join", code, me?.code === code ? me.id : null, who, windowId());
      if (res.status !== "Ok") {
        if (me) { me = null; others = []; onLeave(null); }
        if (res.status === "Full") window.ui.toast(`Na planszy „${res.name}” nie ma już wolnych miejsc`, "error");
        if (res.status === "Taken") window.ui.toast("Ktoś już pracuje pod tym imieniem. Jeśli to nie Ty, powiedz nauczycielowi.", "error");
        if (res.status === "PickName" || res.status === "Taken") {
          naming = { code: res.code, name: res.name };
          await showNames();
        } else {
          naming = null;
          choose(false);
        }
        return;
      }
      me = { code: res.code, name: res.name, id: res.place.id, start: null, who, label: null };
      naming = null;
      connected = true;
      picking = false;
      sentKey = "";
      session.set(LAST_KEY, { code: me.code, who });
      const late = lateLayout?.code === me.code ? lateLayout.change : null;
      onJoin(myArena(late?.layout ?? res.place.layout));
      showRobots(res.place.robots);
      if (isReady(me.code)) hub.send("SetReady", true);
      const result = lastResult(me.code);          // serwer zapomniał go razem z robotem, gdy zerwało się połączenie
      if (result) hub.send("SetResult", result.show, result.robot, result.real);
      onShow(lateShow?.code === me.code ? lateShow.show : res.place.show);
    } finally {
      joining = false;
      lateLayout = lateShow = null;
    }
  }

  /** Lista klasy z zaznaczonymi zajętymi imionami. */
  async function showNames() {
    status();
    const board = naming;
    const students = await hub.invoke("GetStudents", board.code);
    if (naming !== board) return;                  // w tym czasie uczeń wszedł albo wrócił do wyboru planszy
    if (students) onNames(board, students);
    else { naming = null; choose(false); }         // nauczyciel właśnie wyłączył listę
  }

  /** Bez planszy: wejdź tam, gdzie wiadomo, a jak nie wiadomo – zapytaj. */
  function choose(auto = true) {
    status();
    const open = list.filter(b => !pinned || b.code === pinned);
    if (!open.length) {
      onWait(pinned ? "Nie ma takiej planszy. Sprawdź link od nauczyciela."
        : "Nauczyciel nie przygotował jeszcze wspólnej planszy. Strona przełączy się sama.");
      return;
    }
    const last = session.get(LAST_KEY);
    const target = open.length === 1 ? open[0] : open.find(b => b.code === last?.code);
    // Zdjęty z jedynej planszy, a jest na niej lista klasy – od razu do imion (bez listy robot wróciłby tam sam).
    const toNames = open.length === 1 && open[0].className && !last;
    if (auto && (!picking || toNames) && target && target.robots < target.places) return join(target.code, last?.code === target.code ? last.who : null);
    onPick(open);
  }

  function setList(boards) {
    list = boards;
    if (naming && list.some(b => b.code === naming.code)) return showNames();   // ktoś wszedł albo wyszedł
    naming = null;
    if (!me) return choose();
    const mine = list.find(b => b.code === me.code);
    if (mine) {
      me.name = mine.name;
      status();
      return;
    }
    me = null;
    others = [];
    onLeave("Nauczyciel zamknął tę planszę");
    choose();
  }

  async function enter() {
    connected = true;
    if (me) await join(me.code, me.who);
    setList(await hub.invoke("GetBoards"));
  }

  hub.on("robots", showRobots);
  hub.on("layout", (code, change) => {
    if (joining) lateLayout = { code, change };
    else if (me?.code === code) onLayout(myArena(change.layout), change.reset);
  });
  hub.on("show", (code, show) => {
    if (joining) lateShow = { code, show };
    else if (me?.code === code) onShow(show);
  });
  hub.on("reset", () => { if (me) onReset(); });
  hub.on("removed", why => {
    if (!me) return;
    me = null;
    others = [];
    picking = true;                                // nie wchodzimy z powrotem sami
    session.set(LAST_KEY, null);
    onLeave(why, true);
    choose();
  });
  hub.on("boards", setList);
  hub.on("peek", on => { peek = on ? { at: -Infinity, key: "" } : null; });
  hub.onreconnecting(() => { connected = false; peek = null; onStatus("Brak połączenia – łączę ponownie…", "failed"); });
  hub.onreconnected(enter);
  await hub.start();
  await enter();

  return {
    join,
    /** Uczeń wybrał siebie z listy; bez id – „nie ma mnie na liście”. */
    pickName(id = GUEST) { if (naming) return join(naming.code, id); },
    /** Zejście z planszy (albo z listy imion), żeby wybrać inną. */
    async change() {
      picking = true;
      naming = null;
      if (me) {
        me = null;
        others = [];
        onLeave(null);
        await hub.invoke("Leave");
      }
      choose();
    },
    /** Wysyła pozycję swojego robota, najwyżej co 50 ms; now = true – od razu (koniec jazdy, powrót na start). */
    send(pose, now = false) {
      const key = `${pose.x},${pose.y},${pose.heading}`;
      const t = performance.now();
      if (!me || !connected || key === sentKey || (!now && t - sentAt < SEND_MS)) return;
      sentKey = key;
      sentAt = t;
      hub.send("Move", pose.x, pose.y, pose.heading).catch(() => { sentKey = ""; });
    },
    /** Podgląd dla nauczyciela, tylko gdy ogląda właśnie nas: 4 razy na sekundę i jeśli coś się zmieniło. build() – co pokazać. */
    sharePeek(build) {
      const t = performance.now();
      if (!peek || !me || !connected || t - peek.at < PEEK_MS) return;
      const sent = peek;
      sent.at = t;
      const view = build();
      const key = JSON.stringify(view);
      if (key === sent.key || key.length > PEEK_MAX) return;
      sent.key = key;
      hub.send("SendPeek", view).catch(() => { sent.key = ""; });
    },
    /** Zgłoszenie programu do pokazu (serwer dostaje samą informację, bez kodu). */
    setReady(ready) { if (me && connected) hub.send("SetReady", ready); },
    /** Wynik robota w pokazie: { show – numer pokazu, robot – liczba z ekranu, real – policzone przez symulator }. */
    setResult({ show, robot, real }) { if (me && connected) hub.send("SetResult", show, robot, real).catch(() => { /* wyśle się po powrocie */ }); },
    get joined() { return !!me; },
    get code() { return me?.code; },
    get start() { return me?.start; },
    /** Robot, który stoi na naszym miejscu startowym, albo null. */
    blockedBy: () => others.find(o => Math.hypot(o.x - me.start.x, o.y - me.start.y) < ROBOT_SPAN_CM) ?? null,
  };
}

/**
 * Animacja strony staje, gdy uczeń przełączy kartę albo zasłoni okno, a robot na wspólnej planszy ma jechać dalej.
 * Zegar w osobnym wątku (Worker) nie jest wtedy spowalniany. Czy animacja stoi, sprawdza tick() po czasie ostatniej
 * klatki – document.hidden nie wystarcza, bo nie każda zasłonięta strona jest „ukryta”.
 */
export function backgroundTicker(tick) {
  const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${SEND_MS})`], { type: "text/javascript" }));
  const worker = new Worker(url);
  worker.onmessage = tick;
}

"""Symulator mBot2 – uruchamianie programu ucznia (etap 2, docs/mbot2-symulator.md).

Program ucznia działa w przeglądarce (Pyodide) w CZASIE WIRTUALNYM:
- kod jest przepisywany (AST): każde wywołanie funkcji idzie przez _sim_call, a każdy obieg pętli
  oddaje sterowanie (yield) – dzięki temu time.sleep(), mbot2.straight() czy pętla
  `while not is_press("a"): pass` nie zamrażają strony,
- planista (Sim.run_until) wznawia zadania (program główny i funkcje @event) według czasu wirtualnego,
  a pomiędzy nimi liczy ruch robota krokami po 10 ms,
- ten sam program daje zawsze ten sam przebieg (losowość ma ziarno podawane z zewnątrz).

Moduły cyberpi, mbot2, mbuild, event i time są podmienione na symulowane. Funkcje spoza listy
nie przerywają programu: dają uwagę „nie obsługiwane w symulatorze” i zwracają None.
Opis funkcji (zakresy, dozwolone wartości) – mbot-api.json, ten sam co dla sprawdzarki.

Funkcje dla JavaScriptu: sim_start(code, api_json, cfg_json), sim_run_until(t), sim_input(json), sim_stop(),
sim_others(json) – pozycje robotów innych uczniów na wspólnej planszy (docs/mbot2-wspolna-plansza.md).
Każda zwraca tekst JSON.
"""
import ast
import builtins
import inspect
import json
import math
import random
import re
import symtable
import types

PROGRAM = "<program>"

# Funkcje wbudowane, które nigdy nie czekają – wywołujemy je wprost (szybciej, czytelniejsze błędy).
DIRECT_CALLS = {
    "print", "len", "range", "int", "float", "str", "bool", "abs", "min", "max", "round", "sum", "list",
    "dict", "set", "tuple", "isinstance", "enumerate", "zip", "sorted", "reversed", "type", "super", "chr",
    "ord", "divmod", "pow", "repr", "format", "any", "all", "hex", "bin", "oct", "id", "hash", "iter", "next",
}

PROBES = ("L2", "L1", "R1", "R2")
COLOR_RGB = {
    "black": (0, 0, 0), "white": (255, 255, 255), "red": (255, 0, 0), "yellow": (255, 255, 0),
    "green": (0, 255, 0), "cyan": (0, 255, 255), "blue": (0, 0, 255), "purple": (128, 0, 255),
}
# Odbicie światła (0–100) dla get_gray / get_light – przybliżenie [kalibracja].
COLOR_GRAY = {"black": 5, "white": 95, "red": 45, "yellow": 80, "green": 40, "cyan": 70, "blue": 30, "purple": 30}

DEFAULT_CFG = {
    "wheelDiameterCm": 6.4,   # [kalibracja] średnica koła
    "trackCm": 11.5,          # [kalibracja] rozstaw kół
    "powerToRpm": 2.0,        # [kalibracja] drive_power 100 % ≈ 200 obr/min
    "loopCostMs": 1.0,        # obieg pętli z odczytem czujnika / poleceniem robota
    "pureLoopCostMs": 0.05,   # obieg pętli bez poleceń robota (same obliczenia)
    "seed": None,
    "inputs": {},
    "arena": None,
    "countPoints": False,     # wspólna plansza: licz zaliczone kolorowe pola (do porównania z wynikiem programu)
    # Obrys robota względem osi kół (cm) i ultradźwięki [kalibracja]
    "bodyFrontCm": 9.0,       # od osi kół do przodu (czujnik ultradźwiękowy)
    "bodyBackCm": 6.0,        # od osi kół do tyłu
    "bodyWidthCm": 13.0,
    "usMinCm": 3.0,           # bliżej czujnik nie mierzy
    "usMaxCm": 300.0,         # „nic nie widzę”
    "usHalfAngleDeg": 15.0,   # połowa kąta wiązki
    # Czujnik Quad RGB [kalibracja]
    "quadForwardCm": 6.0,     # montaż pod spodem: sondy tyle przed osią kół
    "quadOffsetsCm": {"L2": 2.4, "L1": 0.8, "R1": -0.8, "R2": -2.4},   # w bok (+ = w lewo)
    "quadFrontRangeCm": 6.0,  # montaż z przodu: z jakiej odległości widzi kolor przeszkody
}

# Plansza domyślna (gdy strona jej nie poda): 200 × 150 cm, robot na środku, przodem w prawo.
DEFAULT_ARENA = {"w": 200, "h": 150, "start": {"x": 100, "y": 75, "heading": 0}, "obstacles": []}

ROBOT_HIT = "w innego robota"   # początek opisu zderzenia z robotem innego ucznia

SIM = None   # bieżąca symulacja (jedna naraz)


class SimError(Exception):
    """Błąd z polskim komunikatem dla ucznia (zły argument funkcji robota itp.)."""


# ---------------------------------------------------------------- przepisanie kodu (AST)

class _Transform(ast.NodeTransformer):
    """Wywołania → (yield from _sim_call(f, ...)), pętle → yield na początku obiegu.

    Tam, gdzie yield jest niedozwolony (lambda, wyrażenia listowe, ciało klasy, metody __x__, dekoratory),
    wywołanie idzie przez _sim_sync – czekanie liczy się wtedy „od razu”, bez przełączania zadań."""

    def __init__(self, user_names):
        self.ctx = [True]
        self.user_names = user_names

    def _in(self, node, yieldable):
        self.ctx.append(yieldable)
        try:
            return self.generic_visit(node)
        finally:
            self.ctx.pop()

    def _sync(self, node):
        return self._in(node, False) if isinstance(node, ast.AST) else node

    def visit_FunctionDef(self, node):
        node.decorator_list = [self._sync_expr(d) for d in node.decorator_list]
        node.args = self.visit(node.args)
        node.returns = None
        dunder = node.name.startswith("__") and node.name.endswith("__")
        self.ctx.append(not dunder)
        try:
            node.body = self._stmts(node.body)
        finally:
            self.ctx.pop()
        return node

    def _sync_expr(self, expr):
        self.ctx.append(False)
        try:
            return self.visit(expr)
        finally:
            self.ctx.pop()

    def _stmts(self, stmts):
        out = []
        for s in stmts:
            r = self.visit(s)
            if r is None:
                continue
            out.extend(r if isinstance(r, list) else [r])
        return out or [ast.Pass()]

    def visit_ClassDef(self, node):
        return self._in(node, False)

    def visit_Lambda(self, node):
        return self._in(node, False)

    def visit_ListComp(self, node):
        return self._in(node, False)

    visit_SetComp = visit_DictComp = visit_GeneratorExp = visit_JoinedStr = visit_ListComp

    def visit_Call(self, node):
        self.generic_visit(node)
        f = node.func
        if isinstance(f, ast.Name) and (f.id.startswith("_sim_") or (f.id in DIRECT_CALLS and f.id not in self.user_names)):
            return node
        yieldable = self.ctx[-1]
        call = ast.Call(func=ast.Name("_sim_call" if yieldable else "_sim_sync", ast.Load()),
                        args=[f] + node.args, keywords=node.keywords)
        ast.copy_location(call, node)
        ast.copy_location(call.func, node)
        if not yieldable:
            return call
        return ast.copy_location(ast.YieldFrom(call), node)

    def _loop(self, node):
        self.generic_visit(node)
        if self.ctx[-1]:
            y = ast.Expr(ast.Yield(None))
            ast.copy_location(y, node)
            ast.copy_location(y.value, node)
            y.end_lineno = y.value.end_lineno = node.lineno
            node.body.insert(0, y)
        return node

    visit_While = visit_For = _loop


def _reject_unsupported(tree):
    for n in ast.walk(tree):
        if isinstance(n, (ast.Yield, ast.YieldFrom)):
            raise _CompileError(n.lineno, "yield (własne generatory) nie jest obsługiwane w symulatorze.")
        if isinstance(n, (ast.AsyncFunctionDef, ast.Await, ast.AsyncFor, ast.AsyncWith)):
            raise _CompileError(n.lineno, "async/await nie działa na mBot2 ani w symulatorze.")


class _CompileError(Exception):
    def __init__(self, line, text):
        super().__init__(text)
        self.line, self.text = line, text


def compile_program(src):
    """Kod ucznia → obiekt kodu definiujący _sim_main() (generator) w globalnych programu."""
    try:
        tree = ast.parse(src, PROGRAM)
    except SyntaxError as e:
        raise _CompileError(e.lineno or 1, "Błąd składni – kliknij „Sprawdź kod”, żeby zobaczyć szczegóły.")
    _reject_unsupported(tree)

    table = symtable.symtable(src, PROGRAM, "exec")
    top_names = sorted(s.get_name() for s in table.get_symbols()
                       if (s.is_assigned() or s.is_imported()) and not s.get_name().startswith("_sim_"))
    user_names = set(top_names)
    for n in ast.walk(tree):
        if isinstance(n, (ast.FunctionDef, ast.ClassDef)):
            user_names.add(n.name)

    body = []
    for stmt in tree.body:
        if isinstance(stmt, ast.Global):
            continue                                   # na poziomie modułu i tak nic nie robi
        if isinstance(stmt, ast.ImportFrom) and any(a.name == "*" for a in stmt.names):
            call = ast.Expr(ast.Call(ast.Name("_sim_star", ast.Load()), [ast.Constant(stmt.module or "")], []))
            body.append(ast.copy_location(call, stmt))
            continue
        if isinstance(stmt, ast.AnnAssign):            # `x: int = 5` – adnotacja nie może stać przy global
            stmt = (ast.copy_location(ast.Assign([stmt.target], stmt.value), stmt) if stmt.value is not None
                    else ast.copy_location(ast.Pass(), stmt))
        body.append(stmt)

    tr = _Transform(user_names)
    body = tr._stmts(body)
    if top_names:
        body.insert(0, ast.Global(top_names))
    main = ast.FunctionDef(name="_sim_main",
                           args=ast.arguments(posonlyargs=[], args=[], kwonlyargs=[], kw_defaults=[], defaults=[]),
                           body=body, decorator_list=[], returns=None, type_params=[])
    ast.copy_location(main, tree.body[0] if tree.body else ast.Pass(lineno=1, col_offset=0))
    mod = ast.Module(body=[main], type_ignores=[])
    ast.fix_missing_locations(mod)
    return compile(mod, PROGRAM, "exec")


def _sim_call(_sim_f, /, *args, **kwargs):
    r = _sim_f(*args, **kwargs)
    if type(r) is types.GeneratorType:
        r = yield from r
    return r


def _sim_sync(_sim_f, /, *args, **kwargs):
    r = _sim_f(*args, **kwargs)
    if type(r) is types.GeneratorType:
        r = SIM.drive_sync(r)
    return r


# ---------------------------------------------------------------- opis API i sprawdzanie argumentów

SPECS = {}
COLORS = list(COLOR_RGB)


def _bind_error_pl(e):
    msg = str(e)
    m = re.search(r"missing a required argument: '(\w+)'", msg)
    if m:
        return f"brakuje argumentu „{m.group(1)}”"
    if "too many positional arguments" in msg:
        return "za dużo argumentów"
    m = re.search(r"unexpected keyword argument '(\w+)'", msg)
    if m:
        return f"nieznany argument „{m.group(1)}=”"
    m = re.search(r"multiple values for argument '(\w+)'", msg)
    if m:
        return f"argument „{m.group(1)}” podany dwa razy"
    return msg


def _type_pl(v):
    return {str: "tekst", int: "liczba", float: "liczba", bool: "True/False", type(None): "None",
            list: "lista", tuple: "krotka", dict: "słownik"}.get(type(v), type(v).__name__)


def _check_param(fname, spec, p, args):
    name = p["name"]
    if name not in args:
        return
    v = args[name]
    if v is None and p.get("opt"):
        return
    verified = spec.get("verified", True)
    if p.get("type") == "num":
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            raise SimError(f"{fname}(): „{name}” musi być liczbą, a dostało {_type_pl(v)} {v!r}.")
        lo, hi = p.get("min"), p.get("max")
        if (lo is not None and v < lo) or (hi is not None and v > hi):
            rng = f"{lo if lo is not None else '…'}…{hi if hi is not None else '…'}"
            if verified:
                clamped = max(lo, v) if lo is not None else v
                clamped = min(hi, clamped) if hi is not None else clamped
                SIM.warn_once(f"range:{fname}:{name}",
                              f"{fname}(): {name} = {v} jest poza zakresem {rng} – robot użyje {clamped}.")
                args[name] = clamped
            else:
                SIM.warn_once(f"range:{fname}:{name}",
                              f"{fname}(): {name} = {v} – spodziewany zakres {rng} (do sprawdzenia na robocie).")
    values = p.get("values")
    if p.get("valuesFrom") == "colors":
        values = COLORS
    if values:
        ci = p.get("ci")
        norm = v.lower() if ci and isinstance(v, str) else v
        allowed = [x.lower() if ci and isinstance(x, str) else x for x in values]
        if norm in allowed:
            args[name] = values[allowed.index(norm)]
        elif verified:
            shown = ", ".join(repr(x) for x in values)
            raise SimError(f"{fname}(): {name} = {v!r} – dozwolone wartości: {shown}.")
        else:
            SIM.warn_once(f"value:{fname}:{name}", f"{fname}(): {name} = {v!r} – nieznana wartość (do sprawdzenia).")


_MISSING = object()
_FAST_CHECKS = {}       # nazwa funkcji → szybkie sprawdzenie typowych argumentów (czyszczone w sim_start)


def _fast_checks(fname):
    checks = _FAST_CHECKS.get(fname)
    if checks is None:
        spec = SPECS.get(fname, {})
        checks = []
        for p in spec.get("params", []):
            values = COLORS if p.get("valuesFrom") == "colors" else p.get("values")
            checks.append((p["name"], p.get("type") == "num", p.get("min"), p.get("max"),
                           frozenset(values) if values else None, bool(p.get("opt")), p))
        _FAST_CHECKS[fname] = checks = (spec, checks)
    return checks


def api(fname):
    """Dekorator funkcji symulatora: wiązanie argumentów jak w Pythonie + sprawdzenie zakresów z mbot-api.json.

    Wywołania są bardzo częste (pętle z czujnikami), więc typowy przypadek idzie szybką ścieżką;
    przy czymkolwiek nietypowym – pełne wiązanie przez inspect i polskie komunikaty."""
    def deco(fn):
        sig = inspect.signature(fn)
        params = list(sig.parameters.values())
        varargs = any(p.kind == p.VAR_POSITIONAL for p in params)
        names = [p.name for p in params]
        defaults = {p.name: p.default for p in params if p.default is not p.empty}

        def bind(a, k):
            if len(a) <= len(names) and all(key in names for key in k):
                args = dict(zip(names, a))
                if not any(key in args for key in k):
                    args.update(k)
                    for n in names:
                        if n not in args:
                            if n not in defaults:
                                break
                            args[n] = defaults[n]
                    else:
                        return args
            try:
                bound = sig.bind(*a, **k)
            except TypeError as e:
                raise SimError(f"{fname}(): {_bind_error_pl(e)}.") from None
            bound.apply_defaults()
            return dict(bound.arguments)

        def wrapper(*a, **k):
            SIM.api_calls += 1
            if varargs:
                return fn(*a, **k)
            args = bind(a, k)
            spec, checks = _fast_checks(fname)
            for name, num, lo, hi, allowed, opt, p in checks:
                v = args.get(name, _MISSING)
                if v is _MISSING or (v is None and opt):
                    continue
                if num:
                    if (type(v) is int or type(v) is float) and (lo is None or v >= lo) and (hi is None or v <= hi):
                        continue
                elif allowed is None:
                    continue
                else:
                    try:
                        if v in allowed:
                            continue
                    except TypeError:
                        pass
                _check_param(fname, spec, p, args)
            return fn(**args)

        wrapper.__name__ = fn.__name__
        wrapper.__qualname__ = fname
        return wrapper
    return deco


class SimModule:
    """Symulowany moduł; nieznany atrybut → Unsupported (uwaga zamiast błędu)."""

    def __init__(self, path, **attrs):
        self._path = path
        self.__dict__.update(attrs)

    def __getattr__(self, attr):
        if attr.startswith("__"):
            raise AttributeError(attr)
        return Unsupported(f"{self._path}.{attr}")

    def __repr__(self):
        return f"<moduł {self._path}>"


class Unsupported:
    def __init__(self, path):
        self._path = path

    def __getattr__(self, attr):
        if attr.startswith("__"):
            raise AttributeError(attr)
        return Unsupported(f"{self._path}.{attr}")

    def __call__(self, *a, **k):
        if self._path.startswith("event."):
            SIM.warn_once("unsup:" + self._path,
                          f"Zdarzenie {self._path} nie jest obsługiwane w symulatorze – ta funkcja się nie uruchomi.")
            if len(a) == 1 and not k and callable(a[0]):
                return a[0]
            return lambda f: f
        SIM.warn_once("unsup:" + self._path,
                      f"{self._path}() – symulator jeszcze tego nie obsługuje, pomijam (na robocie może działać).")
        return None

    def __repr__(self):
        return f"<{self._path}>"


# ---------------------------------------------------------------- symulacja

class Task:
    __slots__ = ("gen", "wake", "seq", "name", "handler", "api_mark")

    def __init__(self, gen, wake, seq, name, handler=None):
        self.gen, self.wake, self.seq, self.name, self.handler = gen, wake, seq, name, handler
        self.api_mark = -1


class Sim:
    def __init__(self, cfg):
        self.cfg = {**DEFAULT_CFG, **cfg}
        c = self.cfg
        self.cm_per_rpm = math.pi * c["wheelDiameterCm"] / 60.0     # cm/s przy 1 obr/min
        self.track = c["trackCm"]
        self.now = 0.0
        self.tasks = []
        self.seq = 0
        self.api_calls = 0
        self.handlers = []          # (rodzaj, argument, funkcja)
        self.main_done = False
        self.status = "running"
        self.end_time = None        # kiedy skończyło się ostatnie zadanie programu
        self.error = None
        self.log = []
        self.warned = set()
        self.sync_warned = False
        # stan robota
        self.wheels = [0.0, 0.0]    # obr/min, + = do przodu (lewe, prawe)
        # Plansza: cm, początek w lewym dolnym rogu, y w górę; kierunek 0° = w prawo, 90° = w górę.
        self.arena = c.get("arena") or DEFAULT_ARENA
        start = self.arena.get("start") or DEFAULT_ARENA["start"]
        self.x, self.y = float(start["x"]), float(start["y"])
        self.theta = math.radians(float(start.get("heading", 0)))
        self.front, self.back = c["bodyFrontCm"], c["bodyBackCm"]
        self.half_w = c["bodyWidthCm"] / 2
        self.reach = 2 * math.hypot(max(self.front, self.back), self.half_w)   # dalej dwa roboty się nie dotkną
        self.others = []            # roboty innych uczniów (wspólna plansza) – patrz set_others()
        self.others_rev = 0         # rośnie przy każdej zmianie ich pozycji
        self.under = []             # przeszkody postawione na naszym robocie – patrz set_arena()
        self._robot_bump_t = {}     # opis robota → kiedy ostatnio go uderzyliśmy
        self.bumping = None         # w co robot właśnie się wbija (None = nie stoi na przeszkodzie)
        self._contact = (0.0, 0.0, 0.0)   # gdzie robot stał, gdy zaczęło się zderzenie (x, y, theta)
        self._stuck = None          # obroty kół, przy których robot stoi wbity (pomijamy wtedy liczenie ruchu)
        self.bumps = []             # zderzenia: {t, x, y, what}
        self.us_beam = None         # ostatni pomiar ultradźwięków (do narysowania wiązki)
        self._us_cache = None
        self.odometer = 0.0
        self.yaw = 0.0              # stopnie, + = w prawo (jak turn())
        self.timer0 = 0.0
        # CyberPi
        self.screen_mode = "console"
        self.console = [""]
        self.labels = {}
        self.leds = [[0, 0, 0] for _ in range(5)]
        self.tone = None
        self.tone_id = 0
        self.volume = 50
        self.sensor_led = None
        # wejścia (panel)
        self.buttons = set()
        self.pressed_queue = []
        # Naciśnięcia zaplanowane przez zadanie: [{"t": 0.5, "button": "a", "dur": 0.2}] → (czas, przycisk, wciśnięty)
        self.script = sorted([(float(p["t"]), p["button"], True) for p in c.get("presses") or []] +
                             [(float(p["t"]) + float(p.get("dur", 0.2)), p["button"], False) for p in c.get("presses") or []],
                             key=lambda e: (e[0], not e[2]))
        inp = c.get("inputs") or {}
        self.quad_mount = self.arena.get("quadMount", "bottom")   # "bottom" = pod spodem, "front" = z przodu
        self.floor_segs = _floor_segments(self.arena)
        self.brightness = float(inp.get("brightness", 50))
        self.loudness = float(inp.get("loudness", 0))
        self.rng = random.Random(c["seed"])
        # Punkty liczone przez symulator, osobno dla każdej sondy – program ucznia może czytać dowolną z nich.
        self.points = dict.fromkeys(PROBES, 0) if c["countPoints"] else None
        self._last_field = dict.fromkeys(PROBES)
        self._count_fields()

    def _count_fields(self):
        """Punkt za wjazd na kolor inny niż ostatnio zaliczony; biała podłoga się nie liczy."""
        if self.points is None or self.quad_mount == "front":
            return
        for p in PROBES:
            color = self.probe_color(p)
            if color != "white" and color != self._last_field[p]:
                self._last_field[p] = color
                self.points[p] += 1

    # --- komunikaty
    def emit(self, kind, text):
        self.log.append({"t": round(self.now, 2), "kind": kind, "text": text})

    def warn_once(self, key, text):
        if key not in self.warned:
            self.warned.add(key)
            self.emit("warn", text)

    # --- ruch
    def set_wheels(self, left, right):
        self.wheels = [float(left), float(right)]
        self._stuck = None

    def advance_to(self, t):
        if t <= self.now:
            return
        if self.wheels[0] == 0 and self.wheels[1] == 0:
            self.now = t
            return
        while self.now < t - 1e-12:
            dt = min(0.01, t - self.now)
            self._step(dt)
            self.now += dt
        self.now = t

    def _pose_after(self, dt):
        vl = self.wheels[0] * self.cm_per_rpm
        vr = self.wheels[1] * self.cm_per_rpm
        v = (vl + vr) / 2
        w = (vr - vl) / self.track
        th, x, y = self.theta, self.x, self.y
        if abs(w) < 1e-9:
            x += v * math.cos(th) * dt
            y += v * math.sin(th) * dt
        else:
            x += v / w * (math.sin(th + w * dt) - math.sin(th))
            y -= v / w * (math.cos(th + w * dt) - math.cos(th))
        return x, y, th + w * dt, abs(v) * dt, -math.degrees(w * dt)

    def _step(self, dt):
        if self._stuck is not None:
            return                  # wbity w przeszkodę z tymi samymi obrotami kół – nic się nie zmieni
        x, y, th, dist, dyaw = self._pose_after(dt)
        hit = self.collision(x, y, th)
        if hit is None:
            self.x, self.y, self.theta = x, y, th
            self.odometer += dist
            self.yaw += dyaw
            self._count_fields()
            # Drgnięcie w miejscu styku to dalej to samo zderzenie, a nie nowe.
            if self.bumping and (abs(x - self._contact[0]) + abs(y - self._contact[1]) > 0.05 or abs(th - self._contact[2]) > 0.005):
                self.bumping = None
            if self.under:
                pts = self.corners(x, y, th)
                self.under = [ob for ob in self.under if _robot_touches(pts, x, y, th, ob, self)]
            return
        # Zderzenie: dojeżdżamy do miejsca styku (bisekcja), dalej koła „buksują” – robot stoi.
        lo, hi = 0.0, 1.0
        for _ in range(8):
            mid = (lo + hi) / 2
            if self.collision(*self._pose_after(dt * mid)[:3]) is None:
                lo = mid
            else:
                hi = mid
        if lo > 0:
            x, y, th, dist, dyaw = self._pose_after(dt * lo)
            self.x, self.y, self.theta = x, y, th
            self.odometer += dist
            self.yaw += dyaw
        elif dt >= 0.0005:
            self._stuck = tuple(self.wheels)
        if self.bumping != hit:
            self.bumping = hit
            self._contact = (self.x, self.y, self.theta)
            if hit.startswith(ROBOT_HIT):
                # Popychany robot odjeżdża i znów go dotykamy – to jedno zderzenie, a nie kilkanaście na sekundę.
                last = self._robot_bump_t.get(hit, -math.inf)
                self._robot_bump_t[hit] = self.now
                if self.now - last < 1.0:
                    return
            fx, fy = math.cos(self.theta), math.sin(self.theta)
            px, py = self.x + fx * self.front, self.y + fy * self.front
            self.bumps.append({"t": round(self.now, 2), "x": round(px, 1), "y": round(py, 1), "what": hit})
            self.emit("warn", f"Zderzenie: robot uderzył {hit} – koła buksują, robot stoi.")

    # --- geometria planszy
    def corners(self, x, y, th):
        fx, fy = math.cos(th), math.sin(th)
        lx, ly = -fy, fx
        f, b, h = self.front, self.back, self.half_w
        return [(x + fx * f + lx * h, y + fy * f + ly * h), (x + fx * f - lx * h, y + fy * f - ly * h),
                (x - fx * b - lx * h, y - fy * b - ly * h), (x - fx * b + lx * h, y - fy * b + ly * h)]

    def collision(self, x, y, th):
        """Opis przeszkody, w którą wbiłby się robot w tej pozycji, albo None."""
        pts = self.corners(x, y, th)
        W, H = self.arena["w"], self.arena["h"]
        if any(px < 0 or px > W or py < 0 or py > H for px, py in pts):
            return "w ścianę planszy"
        fx, fy = math.cos(th), math.sin(th)
        for ob in self.arena.get("obstacles", []):
            if _robot_touches(pts, x, y, th, ob, self) and not (self.under and any(ob is u for u in self.under)):
                return _obstacle_name(ob)
        for o in self.others:
            if (o["x"] - x) ** 2 + (o["y"] - y) ** 2 >= self.reach ** 2:
                continue
            depth = _overlap_depth(pts, (fx, fy), o)
            # Pozycje z sieci są o ułamek sekundy spóźnione, więc roboty mogą już na siebie nachodzić.
            # Wtedy wolno odjechać (nachodzić płycej), a nie wolno wjechać głębiej – inaczej oba by utknęły.
            if depth > 0 and depth > _overlap_depth(self.corners(self.x, self.y, self.theta),
                                                    (math.cos(self.theta), math.sin(self.theta)), o) + 1e-9:
                return o["what"]
        return None

    def set_arena(self, arena):
        """Nauczyciel zmienił wspólną planszę w trakcie jazdy; robot jedzie dalej z miejsca, w którym jest."""
        self.arena = arena
        self.quad_mount = arena.get("quadMount", "bottom")
        self.floor_segs = _floor_segments(arena)
        # Przeszkoda, która wylądowała na robocie, przepuszcza go, dopóki z niej nie wyjedzie – inaczej by utknął.
        pts = self.corners(self.x, self.y, self.theta)
        self.under = [ob for ob in arena.get("obstacles", []) if _robot_touches(pts, self.x, self.y, self.theta, ob, self)]
        self.others_rev += 1        # ultradźwięki liczymy od nowa
        self._stuck = None
        self._count_fields()        # pole mogło pojawić się pod stojącym robotem

    def set_others(self, robots):
        """Roboty innych uczniów: [{"name", "x", "y", "heading"}] – ten sam układ i obrys co nasz robot."""
        self.others = []
        for r in robots:
            x, y, th = float(r["x"]), float(r["y"]), math.radians(float(r.get("heading", 0)))
            name = str(r.get("name") or "").strip()
            self.others.append({"x": x, "y": y, "dir": (math.cos(th), math.sin(th)), "pts": self.corners(x, y, th),
                                "what": ROBOT_HIT + (f" ({name})" if name else "")})
        self.others_rev += 1
        self._stuck = None          # robot, na którym stoimy, mógł odjechać

    def _robots_in_beam(self, ox, oy, fx, fy, half):
        """Roboty, które w ogóle mogą być w stożku czujnika – żeby nie liczyć promieni do całej klasy."""
        r, tan = self.reach / 2, math.tan(half)
        out = []
        for o in self.others:
            dx, dy = o["x"] - ox, o["y"] - oy
            ahead = dx * fx + dy * fy
            if -r <= ahead <= self.cfg["usMaxCm"] + r and abs(dy * fx - dx * fy) <= (ahead + r) * tan + r:
                out.append(o)
        return out

    def probe_point(self, ch):
        """Punkt planszy, który widzi sonda (montaż pod spodem) albo początek jej promienia (z przodu)."""
        c = self.cfg
        fx, fy = math.cos(self.theta), math.sin(self.theta)
        off = c["quadOffsetsCm"].get(ch, 0.0)
        ahead = self.front if self.quad_mount == "front" else c["quadForwardCm"]
        return self.x + fx * ahead - fy * off, self.y + fy * ahead + fx * off

    def probe_color(self, ch):
        px, py = self.probe_point(ch)
        if self.quad_mount == "front":
            dist, color = _ray_hit(px, py, math.cos(self.theta), math.sin(self.theta), self.arena)
            # Bez przeszkody w zasięgu czujnik nie dostaje odbicia – przyjmujemy „czarny” [weryfikacja].
            return color if dist <= self.cfg["quadFrontRangeCm"] else "black"
        for x0, x1, y0, y1, ax, ay, dx, dy, l2, h2, color in self.floor_segs:
            if x0 <= px <= x1 and y0 <= py <= y1:
                t = 0.0 if l2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
                ex, ey = px - ax - t * dx, py - ay - t * dy
                if ex * ex + ey * ey <= h2:
                    return color
        for z in reversed(self.arena.get("zones", [])):
            if abs(px - z["x"]) <= z["w"] / 2 and abs(py - z["y"]) <= z["h"] / 2:
                return z.get("color", "white")
        return "white"

    def ultrasonic(self):
        """Odległość (cm) z wiązki ultradźwięków: kilka promieni w stożku, najbliższe trafienie."""
        key = (self.x, self.y, self.theta, self.others_rev)
        if self._us_cache and self._us_cache[0] == key:      # robot stoi – ten sam wynik (pętle czekające)
            self.us_beam = dict(self.us_beam, t=self.now)
            return self._us_cache[1]
        d = self._ultrasonic()
        self._us_cache = (key, d)
        return d

    def _ultrasonic(self):
        c = self.cfg
        fx, fy = math.cos(self.theta), math.sin(self.theta)
        ox, oy = self.x + fx * self.front, self.y + fy * self.front
        half = math.radians(c["usHalfAngleDeg"])
        best, best_dir = math.inf, (fx, fy)
        robots = self._robots_in_beam(ox, oy, fx, fy, half) if self.others else ()
        for i in range(7):
            a = self.theta - half + 2 * half * i / 6
            dx, dy = math.cos(a), math.sin(a)
            d = _ray_distance(ox, oy, dx, dy, self.arena)
            for o in robots:
                d = min(d, _ray_robot(ox, oy, dx, dy, o, self.front, self.back, self.half_w))
            if d < best:
                best, best_dir = d, (dx, dy)
        hit = best <= c["usMaxCm"]
        shown = min(best, c["usMaxCm"])
        self.us_beam = {"t": self.now, "x": round(ox, 1), "y": round(oy, 1),
                        "x2": round(ox + best_dir[0] * shown, 1), "y2": round(oy + best_dir[1] * shown, 1), "hit": hit}
        if not hit:
            return c["usMaxCm"]
        return max(c["usMinCm"], best)

    # --- planista
    def spawn(self, fn, name, handler=None, args=()):
        self.seq += 1
        self.tasks.append(Task(_sim_call(fn, *args), self.now, self.seq, name, handler))

    def drive_sync(self, gen):
        if not self.sync_warned:
            self.sync_warned = True
            self.emit("info", "Czekanie wewnątrz lambda / wyrażenia listowego / klasy – inne zdarzenia w tym czasie stoją.")
        while True:
            try:
                tok = gen.send(None)
            except StopIteration as e:
                return e.value
            self.advance_to(self.now + (self.cfg["pureLoopCostMs"] / 1000 if tok is None else max(0.0, float(tok))))

    def _dispatch_presses(self):
        while self.pressed_queue:
            btn = self.pressed_queue.pop(0)
            for h in self.handlers:
                kind, arg, fn = h
                if kind != "press" or not _press_matches(arg, {btn}):
                    continue
                if any(t.handler is h for t in self.tasks):
                    continue                    # ta funkcja jeszcze działa – kolejne naciśnięcie pomijamy
                self.spawn(fn, getattr(fn, "__name__", "zdarzenie"), handler=h)

    def run_until(self, target):
        budget = 200_000
        while budget > 0 and self.error is None:
            self._dispatch_presses()
            task = min(self.tasks, key=lambda t: (t.wake, t.seq), default=None)
            nxt = self.script[0][0] if self.script else math.inf
            if nxt <= target and (task is None or nxt <= task.wake):
                self.advance_to(nxt)
                _, btn, down = self.script.pop(0)
                self.press(btn, down)
                continue
            if task is None or task.wake > target:
                break
            if task.wake > self.now:
                self.advance_to(task.wake)
            budget -= 1
            try:
                tok = task.gen.send(None)
            except StopIteration:
                self.tasks.remove(task)
                self.end_time = self.now
                if task.name == "main":
                    self.main_done = True
                    for kind, arg, fn in self.handlers:
                        if kind == "start":
                            self.spawn(fn, getattr(fn, "__name__", "start"))
                continue
            except BaseException as e:      # noqa: BLE001 – każdy błąd programu ucznia kończy przebieg
                self.fail(e)
                break
            if tok is None:
                cost = self.cfg["loopCostMs"] if task.api_mark != self.api_calls else self.cfg["pureLoopCostMs"]
                task.api_mark = self.api_calls
                task.wake = self.now + cost / 1000
            else:
                task.wake = self.now + max(0.0, float(tok))
            self.seq += 1
            task.seq = self.seq
        if self.error is None and budget > 0:
            self.advance_to(target)
        self._update_status()

    def press(self, name, down):
        if down:
            if name not in self.buttons:
                self.buttons.add(name)
                self.pressed_queue.append(name)
        else:
            self.buttons.discard(name)

    def _update_status(self):
        if self.error is not None:
            self.status = "error"
        elif self.tasks:
            self.status = "running"
        elif any(k == "press" for k, _, _ in self.handlers):
            self.status = "waiting"
        else:
            self.status = "finished"

    def fail(self, e):
        line = None
        tb = e.__traceback__
        while tb is not None:
            if tb.tb_frame.f_code.co_filename == PROGRAM:
                line = tb.tb_lineno
            tb = tb.tb_next
        self.error = {"line": line, "text": explain(e)}
        self.emit("error", (f"Linia {line}: " if line else "") + self.error["text"])
        self.wheels = [0.0, 0.0]
        self.tasks = []

    def current_lines(self):
        lines = set()
        for t in self.tasks:
            g, line = t.gen, None
            while g is not None:
                fr = getattr(g, "gi_frame", None)
                if fr is None:
                    break
                if fr.f_code.co_filename == PROGRAM:
                    line = fr.f_lineno
                g = getattr(g, "gi_yieldfrom", None)
            if line:
                lines.add(line)
        return sorted(lines)

    def snapshot(self):
        log, self.log = self.log, []
        tone = self.tone if self.tone and self.tone["until"] > self.now else None
        return {
            "t": round(self.now, 3),
            "status": self.status,
            "endT": None if self.end_time is None else round(self.end_time, 3),
            "error": self.error,
            "lines": self.current_lines(),
            "log": log,
            "screen": {"mode": self.screen_mode, "console": self.console[-40:],
                       "labels": [dict(v, index=k) for k, v in sorted(self.labels.items())]},
            "leds": self.leds,
            "wheels": [round(w, 1) for w in self.wheels],
            "odometer": round(self.odometer, 1),
            "yaw": round(_wrap180(self.yaw), 1),
            "pose": {"x": round(self.x, 2), "y": round(self.y, 2), "heading": round(math.degrees(self.theta) % 360, 2)},
            "bumping": self.bumping,
            "bumps": self.bumps,
            "us": self.us_beam if self.us_beam and self.now - self.us_beam["t"] < 0.3 else None,
            "tone": tone and {"id": tone["id"], "freq": tone["freq"], "dur": tone["dur"], "vol": self.volume},
            "sensorLed": self.sensor_led,
            "probes": {p: self.probe_color(p) for p in PROBES},
            "points": self.points,
        }


def _wrap180(a):
    return (a + 180) % 360 - 180


def _press_matches(name, pressed):
    if name == "any":
        return bool(pressed)
    if name == "any_button":
        return bool(pressed & {"a", "b"})
    if name == "any_direction":
        return bool(pressed & {"up", "down", "left", "right", "middle"})
    return name in pressed


COLOR_PL = {"black": "czarną", "white": "białą", "red": "czerwoną", "yellow": "żółtą", "green": "zieloną",
            "cyan": "błękitną", "blue": "niebieską", "purple": "fioletową"}


def _obstacle_name(ob):
    color = COLOR_PL.get(ob.get("color"), "")
    return f"w {color} przeszkodę".replace("  ", " ")


def _rect_overlaps(pts, ob, fx, fy):
    """Czy obrócony prostokąt robota (pts) nachodzi na prostokąt przeszkody (środek x, y; w, h) – test osi (SAT)."""
    x0, x1 = ob["x"] - ob["w"] / 2, ob["x"] + ob["w"] / 2
    y0, y1 = ob["y"] - ob["h"] / 2, ob["y"] + ob["h"] / 2
    rect = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    for ax, ay in ((1, 0), (0, 1), (fx, fy), (-fy, fx)):
        a = [px * ax + py * ay for px, py in pts]
        b = [px * ax + py * ay for px, py in rect]
        if max(a) <= min(b) or max(b) <= min(a):
            return False
    return True


def _robot_touches(pts, x, y, th, ob, sim):
    """Czy robot o rogach pts, ustawiony w (x, y, th), nachodzi na przeszkodę."""
    fx, fy = math.cos(th), math.sin(th)
    if ob.get("kind") != "circle":
        return _rect_overlaps(pts, ob, fx, fy)
    dx, dy = ob["x"] - x, ob["y"] - y
    lf = max(-sim.back, min(sim.front, dx * fx + dy * fy))
    ll = max(-sim.half_w, min(sim.half_w, -dx * fy + dy * fx))
    cx, cy = x + fx * lf - fy * ll, y + fy * lf + fx * ll
    return (ob["x"] - cx) ** 2 + (ob["y"] - cy) ** 2 < ob["r"] ** 2


def _overlap_depth(pts, direction, other):
    """Jak głęboko (cm) robot o rogach pts i kierunku direction nachodzi na innego robota; 0 = nie nachodzi (SAT)."""
    depth = math.inf
    for cx, cy in (direction, other["dir"]):
        for ax, ay in ((cx, cy), (-cy, cx)):
            a = [px * ax + py * ay for px, py in pts]
            b = [px * ax + py * ay for px, py in other["pts"]]
            depth = min(depth, max(a) - min(b), max(b) - min(a))
            if depth <= 0:
                return 0.0
    return depth


def _ray_robot(ox, oy, dx, dy, other, front, back, half_w):
    """Odległość wzdłuż promienia do obrysu innego robota (inf = promień go mija)."""
    c, s = other["dir"]
    rx, ry = ox - other["x"], oy - other["y"]
    tmin, tmax = 0.0, math.inf
    # w układzie tamtego robota: oś x = jego przód, więc obrys to zwykły prostokąt
    for o, d, lo, hi in ((rx * c + ry * s, dx * c + dy * s, -back, front),
                         (ry * c - rx * s, dy * c - dx * s, -half_w, half_w)):
        if abs(d) < 1e-12:
            if o < lo or o > hi:
                return math.inf
        else:
            t1, t2 = (lo - o) / d, (hi - o) / d
            tmin, tmax = max(tmin, min(t1, t2)), min(tmax, max(t1, t2))
    return tmin if tmin <= tmax else math.inf


def _floor_segments(arena):
    """Odcinki taśmy z prostokątami do szybkiego odrzucania; kolejność: ostatnia linia (na wierzchu) pierwsza."""
    segs = []
    for ln in reversed(arena.get("lines", [])):
        pts, half = ln.get("points", []), ln.get("width", 2) / 2
        for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
            dx, dy = x2 - x1, y2 - y1
            segs.append((min(x1, x2) - half, max(x1, x2) + half, min(y1, y2) - half, max(y1, y2) + half,
                         x1, y1, dx, dy, dx * dx + dy * dy, half * half, ln.get("color", "black")))
    return segs


def floor_color(arena, x, y):
    """Kolor podłogi w punkcie: linie (taśma) nad polami, pola nad białym tłem; ostatnie na liście są na wierzchu."""
    for ln in reversed(arena.get("lines", [])):
        pts, half = ln.get("points", []), ln.get("width", 2) / 2
        for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
            dx, dy = x2 - x1, y2 - y1
            L2 = dx * dx + dy * dy
            t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / L2))
            if (x - x1 - t * dx) ** 2 + (y - y1 - t * dy) ** 2 <= half * half:
                return ln.get("color", "black")
    for z in reversed(arena.get("zones", [])):
        if abs(x - z["x"]) <= z["w"] / 2 and abs(y - z["y"]) <= z["h"] / 2:
            return z.get("color", "white")
    return "white"


def _ray_distance(ox, oy, dx, dy, arena):
    """Odległość wzdłuż promienia do najbliższej przeszkody albo ściany planszy."""
    return _ray_hit(ox, oy, dx, dy, arena)[0]


def _ray_hit(ox, oy, dx, dy, arena):
    """(odległość, kolor) najbliższej przeszkody / ściany planszy (ściany są białe) wzdłuż promienia."""
    best, color = math.inf, "white"
    W, H = arena["w"], arena["h"]
    # ściany planszy (promień zaczyna się w środku planszy – szukamy wyjścia)
    for t in ((W - ox) / dx if dx > 1e-12 else math.inf, -ox / dx if dx < -1e-12 else math.inf,
              (H - oy) / dy if dy > 1e-12 else math.inf, -oy / dy if dy < -1e-12 else math.inf):
        if 0 <= t < best:
            best, color = t, "white"
    for ob in arena.get("obstacles", []):
        if ob.get("kind") == "circle":
            cx, cy = ox - ob["x"], oy - ob["y"]
            b = cx * dx + cy * dy
            c = cx * cx + cy * cy - ob["r"] ** 2
            disc = b * b - c
            if disc >= 0:
                t = -b - math.sqrt(disc)
                if t < 0 <= -b + math.sqrt(disc):
                    t = 0.0                      # czujnik w środku przeszkody
                if 0 <= t < best:
                    best, color = t, ob.get("color", "white")
        else:
            tmin, tmax = -math.inf, math.inf
            for o, d, lo, hi in ((ox, dx, ob["x"] - ob["w"] / 2, ob["x"] + ob["w"] / 2),
                                 (oy, dy, ob["y"] - ob["h"] / 2, ob["y"] + ob["h"] / 2)):
                if abs(d) < 1e-12:
                    if o < lo or o > hi:
                        tmin, tmax = math.inf, -math.inf
                        break
                else:
                    t1, t2 = (lo - o) / d, (hi - o) / d
                    tmin, tmax = max(tmin, min(t1, t2)), min(tmax, max(t1, t2))
            if tmin <= tmax and tmax >= 0:
                t = max(tmin, 0.0)
                if t < best:
                    best, color = t, ob.get("color", "white")
    return best, color


# ---------------------------------------------------------------- błędy po polsku

def explain(e):
    msg = str(e)
    if isinstance(e, (SimError, ImportError)):
        return msg
    if isinstance(e, UnboundLocalError):
        m = re.search(r"'(\w+)'", msg)
        v = m.group(1) if m else "?"
        return (f"Zmienna „{v}” jest używana w funkcji, zanim dostała wartość. Jeśli to zmienna z programu "
                f"głównego, dopisz na początku funkcji: global {v}")
    if isinstance(e, NameError):
        m = re.search(r"name '(\w+)' is not defined", msg)
        return f"Nieznana nazwa „{m.group(1) if m else msg}” – literówka albo zmienna bez wartości?"
    if isinstance(e, ZeroDivisionError):
        return "Dzielenie przez zero."
    if isinstance(e, RecursionError):
        return "Funkcja wywołuje samą siebie bez końca (za głęboka rekurencja)."
    if isinstance(e, TypeError):
        if re.search(r'can only concatenate str \(not "(int|float)"\) to str', msg) or \
                re.search(r"unsupported operand type\(s\) for \+: '(int|float)' and 'str'", msg):
            return "Nie można dodać liczby do tekstu. Zamień liczbę na tekst: str(liczba)."
        m = re.search(r"'([<>]=?)' not supported between instances of '(\w+)' and '(\w+)'", msg)
        if m:
            return f"Nie można porównać ({m.group(1)}) {_tname(m.group(2))} z {_tname(m.group(3), 5)}."
        m = re.search(r"'(\w+)' object is not callable", msg)
        if m:
            return f"To nie jest funkcja ({_tname(m.group(1))}) – usuń nawiasy () albo sprawdź nazwę."
        m = re.search(r"(\w+)\(\) takes (\d+) positional arguments? but (\d+) (?:was|were) given", msg)
        if m:
            return f"Funkcja {m.group(1)}() przyjmuje {m.group(2)} arg., a dostała {m.group(3)}."
        m = re.search(r"(\w+)\(\) missing \d+ required positional arguments?: (.+)", msg)
        if m:
            return f"Funkcji {m.group(1)}() brakuje argumentu: {m.group(2)}."
        return "Błąd typu: " + msg
    if isinstance(e, ValueError):
        if "invalid literal for int()" in msg or "could not convert string to float" in msg:
            return "Nie da się zamienić tego tekstu na liczbę: " + msg.split(":", 1)[-1].strip()
        return "Zła wartość: " + msg
    if isinstance(e, IndexError):
        return "Indeks poza listą – lista jest krótsza, niż myślisz (numeracja od 0)."
    if isinstance(e, KeyError):
        return f"Brak klucza {msg} w słowniku."
    if isinstance(e, AttributeError):
        m = re.search(r"'(\w+)' object has no attribute '(\w+)'", msg)
        if m:
            return f"{_tname(m.group(1)).capitalize()} nie ma „{m.group(2)}”."
        return "Błąd atrybutu: " + msg
    return f"{type(e).__name__}: {msg}"


def _tname(t, case=1):
    names = {"str": ("tekst", "tekstem"), "int": ("liczba", "liczbą"), "float": ("liczba", "liczbą"),
             "NoneType": ("None", "None"), "list": ("lista", "listą"), "bool": ("True/False", "True/False")}
    pair = names.get(t, (t, t))
    return pair[1] if case == 5 else pair[0]


# ---------------------------------------------------------------- moduły symulowane
# Każda funkcja czekająca jest generatorem: `yield sekundy` = czekaj tyle czasu wirtualnego.

def _sign(v):
    return (v > 0) - (v < 0)


# --- mbot2
@api("mbot2.forward")
def m_forward(speed, run_time=None):
    SIM.set_wheels(speed, speed)
    if run_time is not None:
        yield float(run_time)
        SIM.set_wheels(0, 0)


@api("mbot2.backward")
def m_backward(speed, run_time=None):
    SIM.set_wheels(-speed, -speed)
    if run_time is not None:
        yield float(run_time)
        SIM.set_wheels(0, 0)


@api("mbot2.turn_left")
def m_turn_left(speed, run_time=None):
    SIM.set_wheels(-speed, speed)
    if run_time is not None:
        yield float(run_time)
        SIM.set_wheels(0, 0)


@api("mbot2.turn_right")
def m_turn_right(speed, run_time=None):
    SIM.set_wheels(speed, -speed)
    if run_time is not None:
        yield float(run_time)
        SIM.set_wheels(0, 0)


@api("mbot2.straight")
def m_straight(distance, speed=50):
    if not isinstance(distance, (int, float)) or isinstance(distance, bool):
        raise SimError(f"mbot2.straight(): odległość musi być liczbą (cm), a dostało {_type_pl(distance)} {distance!r}.")
    if speed == 0:
        raise SimError("mbot2.straight(): prędkość 0 – robot nigdy nie dojedzie.")
    s = abs(speed) * _sign(distance)
    SIM.set_wheels(s, s)
    yield abs(distance) / (abs(speed) * SIM.cm_per_rpm)
    SIM.set_wheels(0, 0)


@api("mbot2.turn")
def m_turn(angle, speed=50):
    if not isinstance(angle, (int, float)) or isinstance(angle, bool):
        raise SimError(f"mbot2.turn(): kąt musi być liczbą (stopnie), a dostało {_type_pl(angle)} {angle!r}.")
    if speed == 0:
        raise SimError("mbot2.turn(): prędkość 0 – robot nigdy się nie obróci.")
    s = abs(speed) * _sign(angle)
    SIM.set_wheels(s, -s)                    # kąt dodatni = w prawo
    arc = math.pi * SIM.track * abs(angle) / 360
    yield arc / (abs(speed) * SIM.cm_per_rpm)
    SIM.set_wheels(0, 0)


@api("mbot2.drive_power")
def m_drive_power(left, right):
    # Prawe koło ma odwrotny znak: jazda prosto to drive_power(50, -50) (instrukcja Makeblocka).
    k = SIM.cfg["powerToRpm"]
    SIM.set_wheels(left * k, -right * k)


@api("mbot2.drive_speed")
def m_drive_speed(em1, em2):
    SIM.set_wheels(em1, -em2)               # [weryfikacja] przyjęto ten sam kierunek co drive_power


@api("mbot2.EM_stop")
def m_em_stop(port="all"):
    l, r = SIM.wheels
    if port in ("all", "EM1"):
        l = 0
    if port in ("all", "EM2"):
        r = 0
    SIM.set_wheels(l, r)


# --- mbuild.ultrasonic2
@api("mbuild.ultrasonic2.get")
def u_get(index=1):
    return round(SIM.ultrasonic(), 1)


# --- mbuild.quad_rgb_sensor
def _probe_color(ch):
    return SIM.probe_color(ch)


def _front_line_warning(fname):
    if SIM.quad_mount == "front":
        SIM.warn_once("front:" + fname, f"{fname}() przy czujniku Quad RGB z przodu nie ma sensu – czujnik nie widzi "
                                        "podłogi. Zmień montaż w ustawieniach robota na planszy albo użyj get_color_sta().")


@api("mbuild.quad_rgb_sensor.is_line")
def q_is_line(ch, index=1):
    _front_line_warning("is_line")
    return _probe_color(ch) == "black"


def _line_bits(test):
    bits = 0
    for i, p in enumerate(PROBES):            # [weryfikacja] L2 = najstarszy bit
        if test(_probe_color(p)):
            bits |= 1 << (3 - i)
    return bits


@api("mbuild.quad_rgb_sensor.get_line_sta")
def q_line_sta(ch="all", index=1):
    _front_line_warning("get_line_sta")
    if ch == "all":
        return _line_bits(lambda c: c == "black")
    return int(_probe_color(ch) == "black")


@api("mbuild.quad_rgb_sensor.get_ground_sta")
def q_ground_sta(ch="all", index=1):
    if ch == "all":
        return _line_bits(lambda c: c != "black")
    return int(_probe_color(ch) != "black")


@api("mbuild.quad_rgb_sensor.get_offset_track")
def q_offset(index=1):
    _front_line_warning("get_offset_track")
    pos = {"L2": -1.5, "L1": -0.5, "R1": 0.5, "R2": 1.5}
    on = [pos[p] for p in PROBES if _probe_color(p) == "black"]
    if not on:
        return 0
    return round(-sum(on) / len(on) / 1.5 * 100)   # −100 = czujnik na lewo od linii (linia pod R2)


@api("mbuild.quad_rgb_sensor.get_gray")
def q_gray(ch, index=1):
    return COLOR_GRAY.get(_probe_color(ch), 50)


@api("mbuild.quad_rgb_sensor.get_light")
def q_light(ch, index=1):
    return COLOR_GRAY.get(_probe_color(ch), 50)


@api("mbuild.quad_rgb_sensor.get_color_sta")
def q_color_sta(ch, index=1):
    return _probe_color(ch)


@api("mbuild.quad_rgb_sensor.get_color")
def q_color(ch, index=1):
    r, g, b = COLOR_RGB.get(_probe_color(ch), (0, 0, 0))
    return (r << 16) | (g << 8) | b


@api("mbuild.quad_rgb_sensor.get_red")
def q_red(ch, index=1):
    return COLOR_RGB.get(_probe_color(ch), (0, 0, 0))[0]


@api("mbuild.quad_rgb_sensor.get_green")
def q_green(ch, index=1):
    return COLOR_RGB.get(_probe_color(ch), (0, 0, 0))[1]


@api("mbuild.quad_rgb_sensor.get_blue")
def q_blue(ch, index=1):
    return COLOR_RGB.get(_probe_color(ch), (0, 0, 0))[2]


@api("mbuild.quad_rgb_sensor.set_led")
def q_set_led(color="white", index=1):
    SIM.sensor_led = color


@api("mbuild.quad_rgb_sensor.off_led")
def q_off_led(index=1):
    SIM.sensor_led = None


# --- cyberpi
def _text(v):
    return v if isinstance(v, str) else str(v)


@api("cyberpi.console.print")
def c_print(message):
    _console_mode()
    parts = _text(message).split("\n")
    SIM.console[-1] += parts[0]
    SIM.console.extend(parts[1:])


@api("cyberpi.console.println")
def c_println(message):
    c_print(message)
    SIM.api_calls -= 1
    SIM.console.append("")


@api("cyberpi.console.clear")
def c_clear():
    _console_mode()
    SIM.console = [""]


def _console_mode():
    if SIM.screen_mode != "console":
        SIM.screen_mode = "console"
        SIM.console = [""]


@api("cyberpi.display.show_label")
def d_show_label(message, size=16, x=0, y=0, index=0):
    if SIM.screen_mode != "label":
        SIM.screen_mode = "label"
        SIM.labels = {}
    SIM.labels[index] = {"text": _text(message), "size": size, "x": x, "y": y}


def _led_ids(id):
    return range(5) if id == "all" else [int(id) - 1]


@api("cyberpi.led.on")
def l_on(r, g, b, id="all"):
    for i in _led_ids(id):
        SIM.leds[i] = [int(r), int(g), int(b)]


@api("cyberpi.led.off")
def l_off(id="all"):
    for i in _led_ids(id):
        SIM.leds[i] = [0, 0, 0]


@api("cyberpi.audio.play_tone")
def a_play_tone(frequency, t):
    SIM.tone_id += 1
    SIM.tone = {"id": SIM.tone_id, "freq": frequency, "dur": float(t), "until": SIM.now + float(t)}
    yield float(t)


@api("cyberpi.audio.set_vol")
def a_set_vol(vol):
    SIM.volume = vol


@api("cyberpi.controller.is_press")
def k_is_press(name):
    return _press_matches(name, SIM.buttons)


@api("cyberpi.get_brightness")
def c_brightness():
    return round(SIM.brightness)


@api("cyberpi.get_loudness")
def c_loudness(*args):
    return round(SIM.loudness)


@api("cyberpi.get_yaw")
def c_yaw():
    return round(_wrap180(SIM.yaw), 1)


@api("cyberpi.get_pitch")
def c_pitch():
    return 0


@api("cyberpi.get_roll")
def c_roll():
    return 0


@api("cyberpi.reset_yaw")
def c_reset_yaw():
    SIM.yaw = 0.0


@api("cyberpi.timer.get")
def t_get():
    return round(SIM.now - SIM.timer0, 3)


@api("cyberpi.timer.reset")
def t_reset():
    SIM.timer0 = SIM.now


# --- time (MicroPython)
@api("time.sleep")
def tm_sleep(seconds):
    yield float(seconds)


def tm_sleep_ms(ms):
    SIM.api_calls += 1
    yield ms / 1000


def tm_sleep_us(us):
    SIM.api_calls += 1
    yield us / 1_000_000


def tm_ticks_ms():
    return int(SIM.now * 1000)


def tm_ticks_us():
    return int(SIM.now * 1_000_000)


def tm_time():
    return SIM.now


# --- event
def ev_start(fn):
    SIM.handlers.append(("start", None, fn))
    return fn


def ev_is_press(name):
    names = ("a", "b", "up", "down", "left", "right", "middle", "any_direction", "any_button", "any")
    if not isinstance(name, str) or name.lower() not in names:
        raise SimError(f"event.is_press(): nieznany przycisk {name!r} – dozwolone: {', '.join(names)}.")
    if not SPECS.get("event.is_press", {}).get("verified", True):
        if "ev:is_press" not in SIM.warned:
            SIM.warned.add("ev:is_press")
            SIM.emit("info", "@event.is_press – zapis do sprawdzenia w mBlocku; w symulatorze działa.")

    def deco(fn):
        SIM.handlers.append(("press", name.lower(), fn))
        return fn
    return deco


def _build_modules():
    ultrasonic2 = SimModule("mbuild.ultrasonic2", get=u_get)
    quad = SimModule("mbuild.quad_rgb_sensor", is_line=q_is_line, get_line_sta=q_line_sta,
                     get_ground_sta=q_ground_sta, get_offset_track=q_offset, get_gray=q_gray, get_light=q_light,
                     get_color_sta=q_color_sta, get_color=q_color, get_red=q_red, get_green=q_green,
                     get_blue=q_blue, set_led=q_set_led, off_led=q_off_led)
    mbot2 = SimModule("mbot2", forward=m_forward, backward=m_backward, turn_left=m_turn_left,
                      turn_right=m_turn_right, straight=m_straight, turn=m_turn, drive_power=m_drive_power,
                      drive_speed=m_drive_speed, EM_stop=m_em_stop)
    mbuild = SimModule("mbuild", ultrasonic2=ultrasonic2, quad_rgb_sensor=quad)
    cyberpi = SimModule(
        "cyberpi",
        console=SimModule("cyberpi.console", print=c_print, println=c_println, clear=c_clear),
        display=SimModule("cyberpi.display", show_label=d_show_label),
        led=SimModule("cyberpi.led", on=l_on, off=l_off),
        audio=SimModule("cyberpi.audio", play_tone=a_play_tone, set_vol=a_set_vol),
        controller=SimModule("cyberpi.controller", is_press=k_is_press),
        timer=SimModule("cyberpi.timer", get=t_get, reset=t_reset),
        get_brightness=c_brightness, get_loudness=c_loudness, get_yaw=c_yaw, get_pitch=c_pitch,
        get_roll=c_roll, reset_yaw=c_reset_yaw,
        mbot2=mbot2, ultrasonic2=ultrasonic2, quad_rgb_sensor=quad,
    )
    time_mod = SimModule("time", sleep=tm_sleep, sleep_ms=tm_sleep_ms, sleep_us=tm_sleep_us, ticks_ms=tm_ticks_ms,
                         ticks_us=tm_ticks_us, ticks_diff=lambda a, b: a - b, time=tm_time, monotonic=tm_time,
                         perf_counter=tm_time)
    event = SimModule("event", start=ev_start, is_press=ev_is_press)
    rng = SIM.rng
    random_mod = SimModule("random", random=rng.random, randint=rng.randint, randrange=rng.randrange,
                           choice=rng.choice, uniform=rng.uniform, shuffle=rng.shuffle, seed=rng.seed)
    return {"cyberpi": cyberpi, "mbot2": mbot2, "mbuild": mbuild, "time": time_mod, "event": event,
            "math": math, "random": random_mod}


def _make_builtins(modules):
    b = dict(vars(builtins))
    real_import = builtins.__import__

    def sim_import(name, globals=None, locals=None, fromlist=(), level=0):
        root = name.split(".")[0]
        if root in modules:
            mod = modules[root]
            if fromlist or "." not in name:
                for part in name.split(".")[1:]:
                    mod = getattr(mod, part)
            return mod
        raise ImportError(f"Moduł „{name}” nie jest dostępny na mBot2 w symulatorze "
                          f"(dostępne: {', '.join(sorted(modules))}).")

    def sim_print(*args, sep=" ", end="\n", file=None, flush=False):
        text = sep.join(str(a) for a in args) + end
        for line in text.rstrip("\n").split("\n"):
            SIM.emit("print", line)

    def sim_input(*a, **k):
        raise SimError("input() nie działa na robocie – CyberPi nie ma klawiatury. "
                       "Użyj przycisku, np. cyberpi.controller.is_press('a').")

    b["__import__"] = sim_import
    b["print"] = sim_print
    b["input"] = sim_input
    b.pop("open", None)
    del real_import
    return b


# ---------------------------------------------------------------- funkcje dla JavaScriptu

def sim_start(code, api_json, cfg_json="{}"):
    """Kompiluje program i tworzy nową symulację. Zwraca JSON: {ok} albo {ok: false, error}."""
    global SIM
    spec = json.loads(api_json)
    SPECS.clear()
    _FAST_CHECKS.clear()
    for f in spec.get("functions", []):
        SPECS[f["name"]] = f
    COLORS[:] = spec.get("colors", COLORS)
    SIM = Sim(json.loads(cfg_json or "{}"))
    try:
        code_obj = compile_program(code)
    except _CompileError as e:
        SIM.error = {"line": e.line, "text": e.text}
        SIM.status = "error"
        return json.dumps({"ok": False, "error": SIM.error}, ensure_ascii=False)
    modules = _build_modules()
    g = {"__builtins__": _make_builtins(modules), "__name__": "__main__",
         "_sim_call": _sim_call, "_sim_sync": _sim_sync}

    def _sim_star(name):
        mod = g["__builtins__"]["__import__"](name, g, None, ("*",), 0)
        for k, v in vars(mod).items():
            if not k.startswith("_"):
                g[k] = v
    g["_sim_star"] = _sim_star
    exec(code_obj, g)
    SIM.tasks.append(Task(_sim_call(g["_sim_main"]), 0.0, 0, "main"))
    return json.dumps({"ok": True})


def sim_run_until(t):
    SIM.run_until(float(t))
    return json.dumps(SIM.snapshot(), ensure_ascii=False)


def sim_input(data_json):
    """Wejścia z panelu: {"button": "a", "down": true} / {"brightness": 50} / {"loudness": 10}."""
    d = json.loads(data_json)
    if SIM is None:
        return "{}"
    if "button" in d:
        SIM.press(d["button"], bool(d.get("down")))
    if "brightness" in d:
        SIM.brightness = float(d["brightness"])
    if "loudness" in d:
        SIM.loudness = float(d["loudness"])
    return "{}"


def sim_others(data_json):
    """Pozycje robotów innych uczniów na wspólnej planszy: [{"name": "nr 2", "x": 80, "y": 40, "heading": 90}]."""
    if SIM is not None:
        SIM.set_others(json.loads(data_json))
    return "{}"


def sim_arena(data_json):
    """Nowy układ wspólnej planszy w trakcie jazdy (ten sam format co plansza w sim_start)."""
    if SIM is not None:
        SIM.set_arena(json.loads(data_json))
    return "{}"


def sim_stop():
    if SIM is not None:
        SIM.tasks = []
        SIM.wheels = [0.0, 0.0]
        SIM.status = "stopped"
    return "{}"


# ---------------------------------------------------------------- zadania ze sprawdzaniem (etap 5)
# Zadanie (JSON): {"title", "description", "timeLimit": s, "presses": [...], "goals": [...],
#                  "variants": [{"name", "arena", "goals": [...]}]}. Zaliczenie = wszystkie warianty.
# Warunki (goals): no_collision, stop_before {min, max}, reach_zone {color, stay}, avoid_zone {color},
# follow_line {maxOff, minDistance}, end_near_start {maxDist, minDistance}, finish {max},
# display_shows {text}, led_color {color}.

COLOR_NAME_PL = {"black": "czarny", "white": "biały", "red": "czerwony", "yellow": "żółty", "green": "zielony",
                 "cyan": "błękitny", "blue": "niebieski", "purple": "fioletowy"}


def _fmt(v, digits=1):
    return f"{v:.{digits}f}".replace(".", ",")


def _line_distance(arena, x, y):
    best = math.inf
    for ln in arena.get("lines", []):
        pts = ln.get("points", [])
        for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
            dx, dy = x2 - x1, y2 - y1
            L2 = dx * dx + dy * dy
            t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / L2))
            best = min(best, math.hypot(x - x1 - t * dx, y - y1 - t * dy))
    return best


def _nearest_color(rgb):
    return min(COLOR_RGB, key=lambda c: sum((a - b) ** 2 for a, b in zip(COLOR_RGB[c], rgb)))


class _Monitor:
    """Zbiera w trakcie przejazdu to, czego potrzebują warunki zadania."""

    def __init__(self, sim, goals):
        self.sim, self.goals = sim, goals
        self.entered = {}            # kolor pola → czas pierwszego wjazdu
        self.line_max = 0.0
        self.line_lost = None        # (czas, odległość) pierwszego zjazdu z linii
        self.trail = [[round(sim.x, 1), round(sim.y, 1)]]
        self.last_trail_t = 0.0
        self.max_off = min([g.get("maxOff", 3) for g in goals if g["type"] == "follow_line"] or [math.inf])

    def body_center(self):
        """Punkt, którym robot „stoi na polu”: miejsce czujnika Quad RGB pod spodem (przed osią kół)."""
        s = self.sim
        k = s.cfg["quadForwardCm"]
        return s.x + math.cos(s.theta) * k, s.y + math.sin(s.theta) * k

    def zone_colors_at(self, x, y):
        return {z.get("color") for z in self.sim.arena.get("zones", [])
                if abs(x - z["x"]) <= z["w"] / 2 and abs(y - z["y"]) <= z["h"] / 2}

    def sample(self):
        s = self.sim
        cx, cy = self.body_center()
        for c in self.zone_colors_at(cx, cy):
            self.entered.setdefault(c, s.now)
        if self.max_off < math.inf:
            qx = s.x + math.cos(s.theta) * s.cfg["quadForwardCm"]
            qy = s.y + math.sin(s.theta) * s.cfg["quadForwardCm"]
            d = _line_distance(s.arena, qx, qy)
            self.line_max = max(self.line_max, d)
            if d > self.max_off and self.line_lost is None:
                self.line_lost = (s.now, d)
        if s.now - self.last_trail_t >= 0.1:
            self.last_trail_t = s.now
            self.trail.append([round(s.x, 1), round(s.y, 1)])


def _evaluate(goal, sim, mon, start, finished_at):
    """(zaliczony, tekst) dla jednego warunku."""
    kind = goal["type"]
    stopped = sim.wheels[0] == 0 and sim.wheels[1] == 0
    if kind == "no_collision":
        if not sim.bumps:
            return True, "Bez zderzeń."
        b = sim.bumps[0]
        return False, f"Robot uderzył {b['what']} po {_fmt(b['t'])} s."
    if kind == "stop_before":
        lo, hi = goal.get("min", 5), goal.get("max", 15)
        fx, fy = math.cos(sim.theta), math.sin(sim.theta)
        d = _ray_distance(sim.x + fx * sim.front, sim.y + fy * sim.front, fx, fy, sim.arena)
        if sim.bumping is not None:
            return False, f"Robot stoi wbity w przeszkodę – miał się zatrzymać {lo}–{hi} cm przed nią."
        if not stopped:
            return False, f"Robot się nie zatrzymał – na końcu koła dalej się kręcą (miał stanąć {lo}–{hi} cm przed przeszkodą)."
        if lo <= d <= hi:
            return True, f"Zatrzymał się {_fmt(d)} cm przed przeszkodą (miało być {lo}–{hi} cm)."
        return False, f"Zatrzymał się {_fmt(d)} cm przed przeszkodą – miało być {lo}–{hi} cm."
    if kind == "reach_zone":
        color = goal["color"]
        name = COLOR_NAME_PL.get(color, color)
        if color not in mon.entered:
            return False, f"Nie dojechał do pola (kolor: {name})."
        if goal.get("stay"):
            if color not in mon.zone_colors_at(*mon.body_center()):
                return False, f"Wjechał na pole ({name}), ale na końcu na nim nie stoi."
            if not stopped:
                return False, f"Jest na polu ({name}), ale się nie zatrzymał."
        return True, f"Dojechał do pola (kolor: {name}) po {_fmt(mon.entered[color])} s."
    if kind == "avoid_zone":
        color = goal["color"]
        name = COLOR_NAME_PL.get(color, color)
        if color in mon.entered:
            return False, f"Wjechał na zakazane pole ({name}) po {_fmt(mon.entered[color])} s."
        return True, f"Nie wjechał na zakazane pole ({name})."
    if kind == "follow_line":
        need = goal.get("minDistance", 0)
        if mon.line_lost:
            t, d = mon.line_lost
            return False, f"Zjechał z linii po {_fmt(t)} s (czujnik {_fmt(d)} cm od niej, wolno {_fmt(goal.get('maxOff', 3))} cm)."
        if sim.odometer < need:
            return False, f"Przejechał po linii tylko {_fmt(sim.odometer, 0)} cm – miało być co najmniej {need} cm."
        return True, f"Trzymał się linii (najdalej {_fmt(mon.line_max)} cm od niej), przejechał {_fmt(sim.odometer, 0)} cm."
    if kind == "end_near_start":
        d = math.hypot(sim.x - start[0], sim.y - start[1])
        need, max_d = goal.get("minDistance", 0), goal.get("maxDist", 5)
        if sim.odometer < need:
            return False, f"Przejechał tylko {_fmt(sim.odometer, 0)} cm – miało być co najmniej {need} cm."
        if not stopped:
            return False, "Na końcu robot dalej jedzie."
        if d <= max_d:
            return True, f"Wrócił na start ({_fmt(d)} cm od miejsca startu)."
        return False, f"Skończył {_fmt(d)} cm od startu – miało być najwyżej {max_d} cm."
    if kind == "finish":
        mx = goal.get("max", 30)
        if finished_at is not None and finished_at <= mx:
            return True, f"Program skończył się po {_fmt(finished_at)} s."
        return False, f"Program nie skończył się w {mx} s."
    if kind == "display_shows":
        text = str(goal.get("text", ""))
        shown = "\n".join(sim.console) + "\n" + "\n".join(l["text"] for l in sim.labels.values())
        if text.lower() in shown.lower():
            return True, f"Na ekranie jest „{text}”."
        return False, f"Na końcu na ekranie CyberPi nie ma napisu „{text}”."
    if kind == "led_color":
        color = goal["color"]
        lit = [tuple(l) for l in sim.leds if any(l)]
        name = COLOR_NAME_PL.get(color, color)
        if lit and all(_nearest_color(l) == color for l in lit):
            return True, f"Diody świecą na kolor: {name}."
        if not lit:
            return False, f"Na końcu diody nie świecą – miały świecić na kolor: {name}."
        return False, f"Diody świecą na inny kolor – miały na kolor: {name}."
    return False, f"Nieznany warunek zadania: {kind}."


def sim_check_variant(code, api_json, task_json, index):
    """Sprawdza program na jednym wariancie zadania (bez rysowania, w czasie wirtualnym). Zwraca JSON z wynikiem."""
    task = json.loads(task_json)
    variant = task["variants"][int(index)]
    goals = list(task.get("goals", [])) + list(variant.get("goals", []))
    cfg = {"arena": variant["arena"], "seed": 1000 + int(index), "presses": task.get("presses", [])}
    started = json.loads(sim_start(code, api_json, json.dumps(cfg)))
    out = {"name": variant.get("name", f"Wariant {int(index) + 1}"), "passed": False, "results": [], "t": 0}
    if not started["ok"]:
        out["error"] = started["error"]
        out["results"].append({"ok": False, "text": f"Linia {started['error']['line']}: {started['error']['text']}"})
        return json.dumps(out, ensure_ascii=False)
    sim = SIM
    start = (sim.x, sim.y)
    mon = _Monitor(sim, goals)
    limit = float(task.get("timeLimit", 30))
    t, finished_at = 0.0, None
    while t < limit - 1e-9:
        t = min(limit, t + 0.02)
        sim.run_until(t)
        mon.sample()
        if sim.status == "error":
            break
        stopped = sim.wheels[0] == 0 and sim.wheels[1] == 0
        if sim.status == "finished" and finished_at is None:
            finished_at = sim.end_time if sim.end_time is not None else sim.now
        if stopped and (sim.status == "finished" or (sim.status == "waiting" and not sim.script)):
            break
    mon.trail.append([round(sim.x, 1), round(sim.y, 1)])
    out["t"] = round(sim.now, 2)
    if sim.error:
        line = sim.error.get("line")
        out["error"] = sim.error
        out["results"].append({"ok": False, "text": (f"Błąd w linii {line}: " if line else "Błąd: ") + sim.error["text"]})
    for g in goals:
        ok, text = _evaluate(g, sim, mon, start, finished_at)
        out["results"].append({"ok": ok, "text": text})
    out["passed"] = not sim.error and all(r["ok"] for r in out["results"])
    out["replay"] = {"trail": mon.trail, "bumps": sim.bumps,
                     "pose": {"x": round(sim.x, 2), "y": round(sim.y, 2), "heading": round(math.degrees(sim.theta) % 360, 2)},
                     "leds": sim.leds}
    out["log"] = [e for e in sim.log if e["kind"] in ("warn", "error") and not e["text"].startswith("Zderzenie")][:10]
    return json.dumps(out, ensure_ascii=False)

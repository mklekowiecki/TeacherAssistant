# Symulator mBot2, etap 1: sprawdzanie kodu ucznia bez uruchamiania (docs/mbot2-symulator.md).
# Działa w przeglądarce przez Pyodide (mbot.js woła check(kod, api_json)), da się też uruchomić zwykłym Pythonem.
# Zwraca JSON: lista komunikatów {line, col, endLine, endCol, level: error|warning|info, text} – po polsku, dla ucznia.
# Zasada: „error” tylko gdy na pewno nie zadziała; przy funkcjach z verified=false (mbot-api.json) – ostrzeżenia.
import ast
import builtins
import difflib
import json
import keyword
import re

ROBOT_MODULES = ("cyberpi", "mbot2", "mbuild", "event", "time")
# Funkcje modułu time w MicroPythonie, których nie opisujemy w ściądze, ale są poprawne.
TIME_EXTRA = {"sleep_ms", "sleep_us", "ticks_ms", "ticks_us", "ticks_diff", "time"}
BUILTINS = set(dir(builtins))


class Api:
    def __init__(self, data):
        self.functions = {f["name"]: f for f in data["functions"]}
        self.modules = data["modules"]
        self.namespaces = data["namespaces"]
        self.aliases = data["aliases"]
        self.allowed_imports = set(data["allowedImports"])
        self.colors = data["colors"]
        self.polish_colors = data["polishColors"]
        self.paths = set(self.functions) | set(self.modules) | set(self.namespaces)

    def canonical(self, path):
        for alias, target in self.aliases.items():
            if path == alias or path.startswith(alias + "."):
                return target + path[len(alias):]
        return path

    def children(self, prefix):
        """Nazwy bezpośrednio pod prefiksem, np. dla „mbot2” → forward, turn, …"""
        out = set()
        for p in self.paths:
            if p.startswith(prefix + "."):
                out.add(p[len(prefix) + 1:].split(".")[0])
        if prefix == "cyberpi":
            out |= {a.split(".")[1] for a in self.aliases if a.startswith("cyberpi.")}
        return sorted(out)


def check(code, api_json):
    return json.dumps(Checker(code, Api(json.loads(api_json))).run(), ensure_ascii=False)


# ---------- błędy składni ----------

CONSTRUCTS = {
    "'if' statement": "„if”", "'elif' statement": "„elif”", "'else' statement": "„else”",
    "'while' statement": "„while”", "'for' statement": "„for”", "'try' statement": "„try”",
    "'except' statement": "„except”", "'finally' statement": "„finally”", "'with' statement": "„with”",
    "function definition": "definicji funkcji „def”", "class definition": "definicji klasy",
}


def translate_syntax(msg):
    m = re.match(r"expected an indented block after (.+?) on line (\d+)", msg)
    if m:
        what = CONSTRUCTS.get(m.group(1), m.group(1))
        return f"Po {what} z linii {m.group(2)} musi być wcięty blok – dodaj 4 spacje na początku następnej linii."
    m = re.match(r"'(.)' was never closed", msg)
    if m:
        return f"Nawias „{m.group(1)}” otwarty tutaj nie został zamknięty."
    m = re.match(r"unmatched '(.)'", msg)
    if m:
        return f"Nadmiarowy nawias „{m.group(1)}” – nie pasuje do żadnego otwartego."
    m = re.match(r"closing parenthesis '(.)' does not match opening parenthesis '(.)'", msg)
    if m:
        return f"Nawias „{m.group(1)}” nie pasuje do otwartego wcześniej „{m.group(2)}”."
    m = re.match(r"invalid character '(.)' \(U\+([0-9A-F]+)\)", msg)
    if m:
        ch = m.group(1)
        if ch in "“”„«»":
            return f"Niedozwolony znak {ch} – użyj zwykłego cudzysłowu \" (taki znak pojawia się po skopiowaniu z Worda)."
        if ch in "‘’":
            return f"Niedozwolony znak {ch} – użyj zwykłego apostrofu '."
        return f"Niedozwolony znak „{ch}” – usuń go albo przepisz linię."
    m = re.search(r"Did you mean '([^']+)'\?", msg)
    if m and "print" not in msg:
        return f"Błąd składni – może chodziło o „{m.group(1)}”?"
    if "Missing parentheses in call to 'print'" in msg:
        return "Brakuje nawiasów – w Pythonie 3 piszemy print(\"tekst\")."
    if "Maybe you meant '==' or ':=' instead of '='" in msg or "Maybe you meant '==' instead of '='" in msg:
        return "W warunku porównujemy przez „==”, a nie „=”."
    if msg.startswith("expected ':'"):
        return "Brakuje dwukropka „:” na końcu linii (po if, elif, else, while, for, def)."
    if msg.startswith("unterminated triple-quoted string"):
        return "Niezamknięty napis w potrójnym cudzysłowie."
    if msg.startswith("unterminated string literal"):
        return "Niezamknięty napis – brakuje cudzysłowu na końcu tekstu."
    if msg.startswith("unexpected indent"):
        return "Niepotrzebne wcięcie – ta linia jest przesunięta w prawo bardziej niż powinna."
    if msg.startswith("unindent does not match"):
        return "Wcięcie nie pasuje do żadnego bloku wyżej – wyrównaj tę linię do linii nad nią."
    if msg.startswith("inconsistent use of tabs"):
        return "Wymieszane tabulatory i spacje we wcięciach – używaj samych spacji."
    if msg.startswith("invalid syntax. Perhaps you forgot a comma"):
        return "Błąd składni – może brakuje przecinka między argumentami?"
    if msg.startswith("invalid decimal literal"):
        return "Nieprawidłowa liczba – nazwy nie mogą zaczynać się od cyfry, a ułamki piszemy z kropką (0.5)."
    if msg.startswith("cannot assign to"):
        return "Nie można tu użyć „=” – do porównania służy „==”, a po lewej stronie „=” musi być nazwa zmiennej."
    if msg.startswith("'return' outside function"):
        return "„return” może być tylko wewnątrz funkcji (def)."
    if msg.startswith("'break' outside loop"):
        return "„break” może być tylko wewnątrz pętli."
    if msg.startswith("'continue' not properly in loop"):
        return "„continue” może być tylko wewnątrz pętli."
    if msg.startswith("expected 'except' or 'finally' block"):
        return "Po „try:” musi być blok „except:” albo „finally:”."
    if msg.startswith("expected '('"):
        return "Brakuje nawiasu „(” – np. def nazwa():"
    if msg.startswith("invalid syntax"):
        return "Błąd składni – Python nie rozumie tej linii. Sprawdź nawiasy, dwukropki i cudzysłowy."
    return "Błąd składni: " + msg


def keyword_typo(code, line):
    """„whiel True:” → podpowiedź „while”. Python 3.14 mówi wtedy tylko „invalid syntax”."""
    lines = code.splitlines()
    if not 0 < line <= len(lines):
        return None
    m = re.match(r"\s*([A-Za-z_]+)", lines[line - 1])
    if not m or keyword.iskeyword(m.group(1)):
        return None
    close = difflib.get_close_matches(m.group(1), ["if", "elif", "else", "while", "for", "def", "import", "from",
                                                    "return", "break", "continue", "pass", "try", "except"],
                                      n=1, cutoff=0.75)
    return f"Błąd składni – może chodziło o słowo „{close[0]}”?" if close else None


# ---------- analiza ----------

def dotted(node):
    """a.b.c → ['a', 'b', 'c']; None, gdy to nie sam łańcuch nazw."""
    parts = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if isinstance(node, ast.Name):
        parts.append(node.id)
        return parts[::-1]
    return None


def const_value(node):
    """Stała z kodu (także liczba ujemna); (True, wartość) albo (False, None)."""
    if isinstance(node, ast.Constant):
        return True, node.value
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)) \
            and isinstance(node.operand, ast.Constant) and isinstance(node.operand.value, (int, float)) \
            and not isinstance(node.operand.value, bool):
        v = node.operand.value
        return True, -v if isinstance(node.op, ast.USub) else v
    return False, None


def fmt(v):
    if isinstance(v, str):
        return f"\"{v}\""
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).replace("-", "−")


def is_true(node):
    ok, v = const_value(node)
    return ok and v is True or ok and v == 1


class Checker:
    def __init__(self, code, api):
        self.code = code
        self.api = api
        self.msgs = []
        self.imports = {}        # nazwa w kodzie → ścieżka modułu/funkcji, np. cpi → cyberpi, sleep → time.sleep
        self.star = []           # from modul import *
        self.defined = set()
        self.parents = {}
        self.suppressed = set()  # węzły, dla których dany komunikat już padł (nie powtarzamy ogólnego)
        self.motions = []        # (węzeł, nazwa) – ruch bez końca
        self.stops = 0
        self.color_vars = set()

    # -- komunikaty --
    def add(self, node, level, text):
        line = getattr(node, "lineno", 1) or 1
        col = getattr(node, "col_offset", 0) or 0
        self.msgs.append({
            "line": line, "col": col,
            "endLine": getattr(node, "end_lineno", None) or line,
            "endCol": getattr(node, "end_col_offset", None) or col + 1,
            "level": level, "text": text,
        })

    def run(self):
        if not self.code.strip():
            self.msgs.append({"line": 1, "col": 0, "endLine": 1, "endCol": 1, "level": "info",
                              "text": "Program jest pusty – zacznij od importu, np. import cyberpi, mbot2, mbuild, time"})
            return self.msgs
        try:
            tree = ast.parse(self.code)
        except SyntaxError as e:
            line = e.lineno or 1
            col = max((e.offset or 1) - 1, 0)
            end_line = e.end_lineno or line
            end_col = (e.end_offset - 1) if e.end_offset and e.end_offset > 1 and end_line == line else col + 1
            if end_col <= col:
                end_col = col + 1
            text = translate_syntax(e.msg or "")
            if (e.msg or "") == "invalid syntax":
                text = keyword_typo(self.code, line) or text
            self.msgs.append({"line": line, "col": col, "endLine": end_line, "endCol": end_col,
                              "level": "error", "text": text})
            return self.msgs
        for parent in ast.walk(tree):
            for child in ast.iter_child_nodes(parent):
                self.parents[child] = parent
        self.collect(tree)
        self.check_imports(tree)
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef):
                self.check_decorators(node)
        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                self.check_call(node)
        for node in ast.walk(tree):
            if isinstance(node, ast.Attribute) and not isinstance(self.parents.get(node), ast.Attribute):
                self.check_attribute(node)
            elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load):
                self.check_name(node)
            elif isinstance(node, ast.Compare):
                self.check_color_compare(node)
            elif isinstance(node, ast.Match):
                self.add(node, "warning", "Instrukcja match może nie działać w MicroPythonie na robocie – użyj if/elif.")
        self.check_flow(tree)
        if self.motions and not self.stops:
            node, name = self.motions[0]
            self.add(node, "warning",
                     f"Po {name}(…) robot jedzie bez końca, a w programie nie ma zatrzymania (mbot2.EM_stop()). "
                     "Jeśli ma tak jechać, np. w pętli z czujnikiem – zignoruj.")
        self.msgs.sort(key=lambda m: (m["line"], m["col"], m["level"] != "error"))
        return self.msgs

    # -- nazwy --
    def collect(self, tree):
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for a in node.names:
                    if a.asname:
                        self.imports[a.asname] = a.name
                    else:
                        self.imports[a.name.split(".")[0]] = a.name.split(".")[0]
            elif isinstance(node, ast.ImportFrom) and node.module:
                for a in node.names:
                    if a.name == "*":
                        self.star.append(node.module)
                    else:
                        self.imports[a.asname or a.name] = f"{node.module}.{a.name}"
            elif isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
                self.defined.add(node.id)
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                self.defined.add(node.name)
            elif isinstance(node, ast.arg):
                self.defined.add(node.arg)
            elif isinstance(node, ast.ExceptHandler) and node.name:
                self.defined.add(node.name)
            elif isinstance(node, (ast.Global, ast.Nonlocal)):
                self.defined.update(node.names)
            elif isinstance(node, ast.MatchAs) and node.name:
                self.defined.add(node.name)
            if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name) \
                    and isinstance(node.value, ast.Call):
                f = self.resolve(node.value.func)
                if f and self.api.functions.get(f, {}).get("colorResult"):
                    self.color_vars.add(node.targets[0].id)

    def resolve(self, node):
        """Węzeł → kanoniczna ścieżka API (np. cpi.mbot2.forward → mbot2.forward) albo None."""
        parts = dotted(node)
        if not parts:
            return None
        root = parts[0]
        if root in self.imports:
            path = ".".join([self.imports[root]] + parts[1:])
        else:
            path = None
            for mod in self.star:
                cand = ".".join([mod] + parts)
                if self.api.canonical(cand) in self.api.paths:
                    path = cand
            if path is None:
                return None
        return self.api.canonical(path)

    def check_imports(self, tree):
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module:
                names = [node.module]
                for a in node.names:
                    full = self.api.canonical(f"{node.module}.{a.name}")
                    if a.name != "*" and node.module in ROBOT_MODULES and full not in self.api.paths \
                            and not (node.module == "time" and a.name in TIME_EXTRA):
                        self.unknown_member(node, node.module, a.name)
            for name in names:
                root = name.split(".")[0]
                if root in self.api.allowed_imports:
                    continue
                close = difflib.get_close_matches(root, ROBOT_MODULES, n=1, cutoff=0.6)
                if close:
                    self.add(node, "error", f"Nie ma modułu „{root}” – czy chodziło o „{close[0]}”?")
                else:
                    self.add(node, "warning",
                             f"Moduł „{root}” może nie istnieć na robocie (MicroPython), a symulator go nie zna.")

    def unknown_member(self, node, prefix, member):
        self.report_unknown(node, f"{prefix}.{member}", prefix, member, prefix)

    def report_unknown(self, node, shown, prefix, member, shown_prefix):
        """Nieznana funkcja robota. Bardzo podobna do znanej → literówka (błąd). Mniej podobna → tylko ostrzeżenie,
        bo w mBlocku jest więcej funkcji, niż opisuje ściąga."""
        close = difflib.get_close_matches(member, self.api.children(prefix), n=1, cutoff=0.6)
        sure = close and difflib.SequenceMatcher(None, member, close[0]).ratio() >= 0.8
        if sure:
            self.add(node, "error", f"„{shown}” nie istnieje – czy chodziło o „{shown_prefix}.{close[0]}”?")
        elif close:
            self.add(node, "warning",
                     f"Nie znam „{shown}” – czy chodziło o „{shown_prefix}.{close[0]}”? Jeśli taka funkcja jest "
                     "w mBlocku, symulator jeszcze jej nie obsługuje.")
        else:
            self.add(node, "warning",
                     f"Nie znam „{shown}” – sprawdź pisownię. Jeśli taka funkcja jest w mBlocku, "
                     "symulator jeszcze jej nie obsługuje.")

    def check_attribute(self, node):
        parts = dotted(node)
        if not parts or node in self.suppressed:
            return
        root = parts[0]
        if root not in self.imports:
            return  # brak importu zgłasza check_name dla korzenia
        full = ".".join([self.imports[root]] + parts[1:])
        path = self.api.canonical(full)
        top = path.split(".")[0]
        if top not in ROBOT_MODULES:
            return
        if path in self.api.paths:
            self.check_reference(node, path)
            return
        if top == "time" and len(parts) >= 2 and path.split(".")[1] in TIME_EXTRA:
            return
        # najdłuższy znany prefiks
        segs = path.split(".")
        for i in range(len(segs) - 1, 0, -1):
            prefix = ".".join(segs[:i])
            if prefix in self.api.paths or prefix in self.api.aliases:
                if prefix in self.api.functions:
                    return  # np. wynik funkcji z atrybutem – nie oceniamy
                # segment segs[i] w zapisie ucznia (alias cpi.mbot2 ma inną długość niż mbot2)
                j = max(len(parts) - (len(segs) - i), 1)
                self.report_unknown(node, ".".join(parts), prefix, segs[i], ".".join(parts[:j]))
                return

    def check_reference(self, node, path):
        """Funkcja API użyta bez wywołania – najczęściej zapomniane nawiasy."""
        f = self.api.functions.get(path)
        if not f:
            return
        parent = self.parents.get(node)
        if isinstance(parent, ast.Call) and parent.func is node:
            return
        if isinstance(parent, ast.FunctionDef) and node in parent.decorator_list:
            return
        shown = ".".join(dotted(node))
        if isinstance(parent, ast.Expr):
            self.add(node, "warning", f"Brakuje nawiasów – samo „{shown}” nic nie robi. Napisz {shown}(…).")
        elif self.in_condition(node):
            self.add(node, "warning",
                     f"Brakuje nawiasów – „{shown}” bez () jest zawsze prawdą. Napisz {shown}(…).")
        else:
            self.add(node, "warning", f"„{shown}” bez nawiasów to sama funkcja, a nie jej wynik. Napisz {shown}(…).")

    def in_condition(self, node):
        child, parent = node, self.parents.get(node)
        while parent is not None:
            if isinstance(parent, (ast.If, ast.While, ast.IfExp)) and parent.test is child:
                return True
            if not isinstance(parent, (ast.BoolOp, ast.UnaryOp, ast.Compare)):
                return False
            child, parent = parent, self.parents.get(parent)
        return False

    def check_name(self, node):
        name = node.id
        if node in self.suppressed or name in self.defined or name in self.imports or name in BUILTINS:
            return
        if any(self.api.canonical(f"{m}.{name}") in self.api.paths for m in self.star):
            return
        if name in ("true", "false", "none", "TRUE", "FALSE"):
            self.add(node, "error", f"„{name}” – w Pythonie piszemy {name.capitalize()} (wielką literą).")
            return
        if name in ROBOT_MODULES or name in ("math", "random"):
            hint = ""
            if name in ("mbot2",) and "cyberpi" in self.imports.values():
                alias = next(k for k, v in self.imports.items() if v == "cyberpi")
                hint = f" albo pisz {alias}.mbot2…"
            self.add(node, "error", f"Brakuje importu – dodaj na początku programu: import {name}{hint}")
            return
        if name in ("cpi",):
            self.add(node, "error", "Nazwa „cpi” nie jest zdefiniowana – brakuje „import cyberpi as cpi”.")
            return
        if name == "sleep":
            self.add(node, "error", "Brakuje importu – dodaj „from time import sleep” albo pisz time.sleep(…).")
            return
        pool = sorted(self.defined | set(self.imports) | {"print", "range", "int", "str", "len", "abs", "round"})
        close = difflib.get_close_matches(name, pool, n=1, cutoff=0.7)
        if close:
            self.add(node, "error", f"Nieznana nazwa „{name}” – czy chodziło o „{close[0]}”?")
        else:
            self.add(node, "error",
                     f"Nieznana nazwa „{name}” – ta zmienna nie dostała wcześniej wartości. "
                     "Jeśli to tekst, weź go w cudzysłów.")

    # -- dekoratory zdarzeń --
    def check_decorators(self, fn):
        for d in fn.decorator_list:
            target = d.func if isinstance(d, ast.Call) else d
            path = self.resolve(target)
            f = self.api.functions.get(path) if path else None
            if not f or not f.get("decorator"):
                continue
            shown = ".".join(dotted(target))
            if f["decorator"] == "bare" and isinstance(d, ast.Call):
                self.add(d, "warning", f"Ten dekorator piszemy bez nawiasów: @{shown}")
            if f["decorator"] == "call" and not isinstance(d, ast.Call):
                self.add(d, "error", f"Podaj przycisk w nawiasach, np. @{shown}(\"a\")")
            if fn.args.args:
                self.add(fn, "warning", f"Funkcja zdarzenia „{fn.name}” nie powinna mieć parametrów – zostaw puste ().")

    # -- wywołania --
    def check_call(self, call):
        func = call.func
        if isinstance(func, ast.Name) and func.id == "input" and "input" not in self.defined:
            self.add(call, "error", "Na robocie nie ma klawiatury – input() nie zadziała. Użyj przycisków CyberPi.")
            return
        path = self.resolve(func)
        f = self.api.functions.get(path) if path else None
        if not f:
            return
        parent = self.parents.get(call)
        if f.get("decorator") and not (isinstance(parent, ast.FunctionDef) and call in parent.decorator_list):
            self.add(call, "warning", f"„{path}” to dekorator – pisz go jako @{path} nad def.")
            return
        if call.args or call.keywords:
            self.track_motion(call, f)
        if f.get("varargs"):
            return
        shown = ".".join(dotted(func))
        level = "error" if f.get("verified") else "warning"
        params = f["params"]
        names = [p["name"] for p in params]
        kw_unknown = any(p.get("kwUnknown") for p in params)
        bound = {}
        if any(isinstance(a, ast.Starred) for a in call.args):
            return
        if len(call.args) > len(params):
            most = len(params)
            text = (f"Za dużo argumentów: {shown} przyjmuje " +
                    (f"najwyżej {most} ({', '.join(names)})" if most else "puste nawiasy ()") +
                    f", a podano {len(call.args)}.")
            seg = ast.get_source_segment(self.code, call) or ""
            if re.search(r"\d\s*,\s*\d", seg):
                text += " Jeśli to miał być ułamek – w Pythonie piszemy kropkę: 0.5, a nie 0,5."
            self.add(call, level, text)
        for p, a in zip(params, call.args):
            bound[p["name"]] = a
        unmatched_kw = False
        for kw in call.keywords:
            if kw.arg is None:
                return
            if kw.arg in bound:
                self.add(kw, level, f"Argument „{kw.arg}” podano dwa razy.")
                continue
            if kw.arg not in names:
                unmatched_kw = True
                close = difflib.get_close_matches(kw.arg, names, n=1, cutoff=0.6)
                hint = f" – czy chodziło o „{close[0]}”?" if close else (
                    f" Dostępne: {', '.join(names)}." if names else "")
                self.add(kw, "warning" if kw_unknown else level, f"Nieznany argument „{kw.arg}”{hint}")
                continue
            bound[kw.arg] = kw.value
        if not unmatched_kw:
            missing = [p for p in params if not p.get("opt") and p["name"] not in bound]
            if missing:
                p = missing[0]
                self.add(call, level, f"Brakuje argumentu: {shown}(…) potrzebuje „{p['name']}” – {p['desc']}.")
        for p in params:
            if p["name"] in bound:
                self.check_value(bound[p["name"]], p, level)

    def check_value(self, node, p, level):
        ok, v = const_value(node)
        values = self.api.colors if p.get("valuesFrom") == "colors" else p.get("values")
        if not ok:
            if isinstance(node, ast.Name) and node.id not in self.defined and node.id not in self.imports \
                    and node.id not in BUILTINS and values \
                    and any(isinstance(x, str) and x.lower() == node.id.lower() for x in values):
                self.suppressed.add(node)
                self.add(node, "error", f"Brakuje cudzysłowu: napisz \"{node.id}\" zamiast {node.id}.")
            return
        t = p["type"]
        is_num = isinstance(v, (int, float)) and not isinstance(v, bool)
        if t == "num" and isinstance(v, str):
            self.add(node, level, f"„{p['name']}” musi być liczbą, a podano tekst {fmt(v)} – usuń cudzysłów.")
            return
        if t == "str" and is_num:
            self.add(node, level, f"„{p['name']}” to tekst w cudzysłowie – {p['desc']}.")
            return
        if values is not None:
            if isinstance(v, str) and p.get("ci"):
                match = any(isinstance(x, str) and x.lower() == v.lower() for x in values)
            else:
                match = v in values
            if not match:
                if isinstance(v, str) and v.lower() in self.api.polish_colors and p.get("valuesFrom") == "colors":
                    self.add(node, level,
                             f"Kolory piszemy po angielsku: zamiast {fmt(v)} napisz \"{self.api.polish_colors[v.lower()]}\".")
                    return
                ci_hit = [x for x in values if isinstance(x, str) and isinstance(v, str) and x.lower() == v.lower()]
                if ci_hit:
                    self.add(node, level, f"Wielkość liter ma znaczenie: napisz {fmt(ci_hit[0])} zamiast {fmt(v)}.")
                    return
                text_vals = [str(x) for x in values]
                close = difflib.get_close_matches(str(v), text_vals, n=1, cutoff=0.5) if isinstance(v, str) else []
                hint = f" Czy chodziło o {fmt(values[text_vals.index(close[0])])}?" if close else ""
                self.add(node, level,
                         f"{fmt(v)} – niedozwolona wartość „{p['name']}”. Można: {', '.join(fmt(x) for x in values)}.{hint}")
            return
        if is_num:
            lo, hi = p.get("min"), p.get("max")
            if (lo is not None and v < lo) or (hi is not None and v > hi):
                rng = f"{fmt(lo)}…{fmt(hi)}" if lo is not None and hi is not None else (
                    f"co najmniej {fmt(lo)}" if lo is not None else f"najwyżej {fmt(hi)}")
                self.add(node, level, f"{fmt(v)} jest poza zakresem dla „{p['name']}” ({rng}) – {p['desc']}.")

    def track_motion(self, call, f):
        name = f["name"]
        consts = [const_value(a) for a in call.args]
        all_zero = consts and all(ok and v == 0 for ok, v in consts)
        if f.get("stop"):
            self.stops += 1
        elif f.get("motion") == "always":
            if all_zero:
                self.stops += 1
            else:
                self.motions.append((call, name))
        elif f.get("motion") == "timed":
            has_time = len(call.args) >= 2 or any(k.arg == "run_time" for k in call.keywords)
            if all_zero:
                self.stops += 1
            elif not has_time:
                self.motions.append((call, name))

    # -- kolory po polsku --
    def check_color_compare(self, node):
        sides = [node.left] + list(node.comparators)
        is_color = False
        for s in sides:
            if isinstance(s, ast.Call):
                path = self.resolve(s.func)
                if path and self.api.functions.get(path, {}).get("colorResult"):
                    is_color = True
            if isinstance(s, ast.Name) and s.id in self.color_vars:
                is_color = True
        if not is_color:
            return
        for s in sides:
            ok, v = const_value(s)
            if ok and isinstance(v, str) and v not in self.api.colors:
                if v.lower() in self.api.polish_colors:
                    self.add(s, "warning",
                             f"Czujnik podaje kolory po angielsku – zamiast {fmt(v)} napisz \"{self.api.polish_colors[v.lower()]}\".")
                elif v.lower() in self.api.colors:
                    self.add(s, "warning", f"Czujnik podaje nazwy małymi literami – napisz \"{v.lower()}\".")
                else:
                    self.add(s, "warning",
                             f"Czujnik nie zwraca koloru {fmt(v)}. Możliwe: {', '.join(self.api.colors)}.")

    # -- przebieg programu --
    def check_flow(self, tree):
        for node in ast.walk(tree):
            for field in ("body", "orelse", "finalbody"):
                stmts = getattr(node, field, None)
                if not isinstance(stmts, list):
                    continue
                for i, st in enumerate(stmts):
                    if isinstance(st, ast.While) and is_true(st.test) and not self.has_break(st):
                        if not any(isinstance(n, ast.Call) for n in ast.walk(st)):
                            self.add(st, "warning", "Pętla bez końca, która nic nie robi – program zatrzyma się tutaj na zawsze.")
                        if i + 1 < len(stmts):
                            self.add(stmts[i + 1], "warning",
                                     f"Ta linia nigdy się nie wykona – wyżej (linia {st.lineno}) jest pętla while True bez break.")

    @staticmethod
    def has_break(loop):
        stack = list(loop.body)
        while stack:
            n = stack.pop()
            if isinstance(n, ast.Break):
                return True
            if isinstance(n, (ast.While, ast.For, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                continue
            stack.extend(ast.iter_child_nodes(n))
        return False

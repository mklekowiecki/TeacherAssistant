#!/usr/bin/env python3
"""Sprawdza program na mBot2 i uruchamia go w symulatorze. Użycie: python test_program.py program.py [opcje]"""
import argparse
import json
import math
import runpy
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent


def source_dir():
    """W repozytorium Teacher Help bierz aktualny symulator, poza nim kopię dołączoną do skilla."""
    for parent in HERE.parents:
        d = parent / "TeacherHelp" / "wwwroot"
        if (d / "mbot-run.py").exists():
            return d
    return HERE


def color_at(text):
    color, _, dist = text.partition("@")
    return color, float(dist)


def press_at(text):
    button, _, t = text.partition("@")
    return {"button": button, "t": float(t or 0.5), "dur": 0.2}


def oval(cx=100, cy=75, a=45, r=45, n=12):
    arc = lambda x, start: [[round(x + r * math.cos(start + math.pi * i / n), 1),
                             round(cy + r * math.sin(start + math.pi * i / n), 1)] for i in range(n + 1)]
    pts = arc(cx + a, -math.pi / 2) + arc(cx - a, math.pi / 2)
    return pts + [pts[0]]


def build_arena(o):
    if o.arena:
        arena = json.loads(Path(o.arena).read_text(encoding="utf-8"))
    else:
        far = [o.wall or 0] + [d for _, d in o.obstacle + o.zone]
        w = max(200, 60 + max(far) + 60)
        start = {"x": 100, "y": 30, "heading": 0} if o.line else {"x": 40 if max(far) else 100, "y": 75, "heading": 0}
        arena = {"w": w, "h": 150, "start": start, "quadMount": "bottom", "obstacles": [], "lines": [], "zones": []}
    sx, sy = arena["start"]["x"], arena["start"]["y"]
    if o.wall:                       # odległość liczona od przodu robota (9 cm przed osią kół)
        arena["obstacles"].append({"kind": "rect", "x": sx + 9 + o.wall + 2, "y": sy, "w": 4, "h": 100, "color": "white"})
    for color, d in o.obstacle:
        arena["obstacles"].append({"kind": "rect", "x": sx + 9 + d + 5, "y": sy, "w": 10, "h": 30, "color": color})
    for color, d in o.zone:          # odległość liczona od czujnika (6 cm przed osią kół)
        arena["zones"].append({"x": sx + 6 + d, "y": sy, "w": 20, "h": 60, "color": color})
    if o.line:
        arena["lines"].append({"points": oval(), "width": 2, "color": "black"})
    if o.front:
        arena["quadMount"] = "front"
    return arena


def main():
    ap = argparse.ArgumentParser(description="Sprawdza i symuluje program na mBot2.")
    ap.add_argument("program", nargs="?")
    ap.add_argument("--press", type=press_at, action="append", default=[], metavar="a@0.5")
    ap.add_argument("--wall", type=float, metavar="CM")
    ap.add_argument("--obstacle", type=color_at, action="append", default=[], metavar="red@60")
    ap.add_argument("--zone", type=color_at, action="append", default=[], metavar="green@50")
    ap.add_argument("--line", action="store_true")
    ap.add_argument("--front", action="store_true")
    ap.add_argument("--arena", metavar="PLIK")
    ap.add_argument("--task", metavar="ID")
    ap.add_argument("--list-tasks", action="store_true")
    ap.add_argument("--time", type=float, default=30)
    o = ap.parse_args()

    src = source_dir()
    read = lambda name: (src / name).read_text(encoding="utf-8")
    tasks = {t["id"]: t for t in json.loads(read("mbot-tasks.json"))["tasks"]}
    if o.list_tasks:
        for t in tasks.values():
            print(f"{t['id']}: {t['title']} – {t['description']}")
        return 0
    if not o.program:
        ap.error("podaj plik z programem")
    if o.task and o.task not in tasks:
        ap.error(f"nie ma zadania {o.task}; dostępne: {', '.join(tasks)}")

    code = Path(o.program).read_text(encoding="utf-8-sig")
    api = read("mbot-api.json")
    issues = json.loads(runpy.run_path(str(src / "mbot-check.py"))["check"](code, api))
    print("== Sprawdzenie kodu ==")
    for i in issues:
        print(f"{i['level']}, linia {i['line']}: {i['text']}")
    if any(i["level"] == "error" for i in issues):
        print("Są błędy – program nie został uruchomiony.")
        return 1
    if not issues:
        print("bez uwag")

    run = runpy.run_path(str(src / "mbot-run.py"))
    if o.task:
        task, passed = dict(tasks[o.task]), True
        # Program zwykle czeka na A; bez naciśnięcia stałby do końca limitu czasu.
        task["presses"] = o.press or task.get("presses") or [press_at("a@0.5")]
        print(f"\n== Zadanie: {task['title']} ==")
        for n in range(len(task["variants"])):
            r = json.loads(run["sim_check_variant"](code, api, json.dumps(task), n))
            passed = passed and r["passed"]
            print(f"{'ZALICZONE' if r['passed'] else 'NIE'}: {r['name']} ({r['t']} s)")
            for x in r["results"]:
                print(f"   {'+' if x['ok'] else '-'} {x['text']}")
        return 0 if passed else 1

    cfg = {"seed": 1, "arena": build_arena(o), "presses": o.press}
    started = json.loads(run["sim_start"](code, api, json.dumps(cfg)))
    if not started["ok"]:
        print(f"Błąd, linia {started['error']['line']}: {started['error']['text']}")
        return 1
    print("\n== Przejazd ==\n   czas     x     y  kierunek  koła (obr./min)")
    t, last = 0.0, None
    while True:
        s = json.loads(run["sim_run_until"](t))
        p, wheels = s["pose"], [round(v) for v in s["wheels"]]
        row = (round(p["x"]), round(p["y"]), round(p["heading"]), wheels)
        end = s["status"] == "error" or (s["status"] == "finished" and not any(s["wheels"])) or t >= o.time
        if row != last and (t * 2) % 1 == 0 or end:
            print(f"{s['t']:6.1f}s {p['x']:6.1f}{p['y']:6.1f}{p['heading']:8.0f}°  {wheels}")
            last = row
        if end:
            break
        t = round(t + 0.1, 1)

    state = {"finished": "program się skończył", "running": "program nadal działa (koniec czasu symulacji)",
             "waiting": "czeka na zdarzenie", "error": "BŁĄD"}
    print(f"\n== Wynik po {s['t']:.1f} s: {state.get(s['status'], s['status'])} ==")
    if s["error"]:
        print(f"linia {s['error'].get('line')}: {s['error']['text']}")
    print(f"przejechane: {s['odometer']:.0f} cm, zderzenia: {len(s['bumps'])}, koła na końcu: {s['wheels']}")
    for b in s["bumps"][:5]:
        print(f"zderzenie po {b['t']:.1f} s: robot uderzył {b['what']}")
    if s["status"] == "finished" and any(s["wheels"]):
        print("UWAGA: program się skończył, ale koła dalej się kręcą – brakuje mbot2.EM_stop(\"all\")")
    print("ekran:", json.dumps(s["screen"], ensure_ascii=False))
    print("diody:", s["leds"])
    print("sondy:", s["probes"])
    return 1 if s["error"] else 0


if __name__ == "__main__":
    sys.exit(main())

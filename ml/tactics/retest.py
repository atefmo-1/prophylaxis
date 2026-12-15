"""One more try for tactics.combine, which failed one of its four conditions: on chess.com its discovered attacks lost
0.039 precision, and 0.03 is the limit.

Same model, same conditions (combine.conditions). Only the discovered attack's cut-offs change: `tighten` picks them on
the training mistakes, asking for precision PRECISION_MARGIN above the live model's there rather than about level with it.
Then `test` scores it once, on chess.com games nobody had looked at: the test players' other games, without anyone who was
in a training game (chesscom_games.fresh). It refuses to run twice.

    python -m tactics.retest tighten | test | ship | report      # from ml/; `test` after chesscom_games fresh and site_lines
"""

import json
import sys

import numpy as np

from . import combine
from . import finetune as ft
from .combine import RULE_THEMES, WORK, Set, Train, table
from .dataset import THEMES
from .fetch import DATA

THEME = "discoveredAttack"
PRECISION_MARGIN = 0.02
FLOORS = [0.02, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5]
ONNX = WORK / "onnx" / "tactics-int8.onnx"


def tighten() -> dict:
    failed = json.loads((WORK / "final.json").read_text())
    train = Train()
    e, i = train.score, THEMES.index(THEME)
    p = np.load(WORK / "oof-lr{lr}-real{real_share}-passes{passes}-alpha{alpha}.npy".format(**failed["recipe"]))[:, i]
    rule, y = e.lines[:, RULE_THEMES.index(THEME)], e.y[:, i]
    score = lambda g, f: ft._f1(y, ((p >= g) | (rule & (p >= f))).astype(np.uint8))
    live = ft._f1(y, combine.live_on_training(train)[:, i])
    tried = [(score(g, f), float(g), f) for g in [*ft.GRID, 1.01] for f in FLOORS if f < g]
    best = max((s for s in tried if s[0]["precision"] >= live["precision"] + PRECISION_MARGIN), key=lambda s: s[0]["f1"])
    thresholds, floors = list(failed["thresholds"]), dict(failed["floors"])
    out = {"theme": THEME, "before": {"threshold": thresholds[i], "floor": floors[THEME], **score(thresholds[i], floors[THEME])},
           "after": {"threshold": round(best[1], 2), "floor": best[2], **best[0]}, "live": live}
    thresholds[i], floors[THEME] = round(best[1], 2), best[2]
    out.update(thresholds=thresholds, floors=floors)
    (WORK / "tightened.json").write_text(json.dumps(out, indent=1) + "\n")
    print(json.dumps(out, indent=1))
    return out


def fresh() -> list[dict]:
    return [json.loads(line) for line in (DATA / "games-chesscom" / "fresh-blunders.jsonl").open()]


def test() -> dict:
    from .export import run

    path = WORK / "retest.json"
    if path.exists():
        raise SystemExit("already scored: these games can't be used again")
    s, failed = json.loads((WORK / "tightened.json").read_text()), json.loads((WORK / "final.json").read_text())
    seen = {combine._position(ex) for ex in combine.chesscom("train") + ft.september("val")}
    examples = fresh()
    sets = {"chess_com": examples, "chess_com_new_positions": [ex for ex in examples if combine._position(ex) not in seen],
            "lichess": ft.september("test") + ft.november()}
    scored = {}
    for label, rows in sets.items():
        e = Set(rows)
        scored[label] = ft.compare(e, combine.live(e), combine.shows(e, run(ONNX, e.x), s["thresholds"], s["floors"]))
        ft.show(label, scored[label])
    puzzles = failed["puzzles"]  # the same weights: the cut-offs play no part in this score
    rule = combine.conditions({"chess_com": scored["chess_com"], "lichess": scored["lichess"]}, puzzles)
    without = combine.conditions({"chess_com": scored["chess_com_new_positions"], "lichess": scored["lichess"]}, puzzles)
    result = {**{k: failed[k] for k in ("recipe", "trained_on", "from_lichess")}, "tests": scored, "puzzles": puzzles,
              "thresholds": s["thresholds"], "floors": s["floors"], "rule": rule, "passes": all(rule.values()),
              "rule_without_shared_positions": without}
    path.write_text(json.dumps(result, indent=1) + "\n")
    print("all mistakes:", rule, "\nwithout shared positions:", without, "\npasses:", result["passes"], flush=True)
    return result


def report() -> None:
    from .report import RESULTS

    r, cut, failed = (json.loads((WORK / f"{n}.json").read_text()) for n in ("retest", "tightened", "final"))
    site, new, lichess = (r["tests"][k] for k in ("chess_com", "chess_com_new_positions", "lichess"))
    macro = {k: v["macro_f1"] for k, v in r["puzzles"].items()}
    was, now, live = cut["before"], cut["after"], cut["live"]
    say = lambda ok: "yes" if ok else "no"
    rule = "\n".join(f"| {k.replace('_', ' ')} | **{say(v)}** | **{say(r['rule_without_shared_positions'][k])}** |" for k, v in r["rule"].items())
    (RESULTS / "retest.json").write_text(json.dumps({"retest": r, "tightened": cut}, indent=1) + "\n")
    (RESULTS / "retest.md").write_text(f"""# The tactic model with chess.com mistakes and three exact rules, second try

`python -m tactics.retest` (ml/tactics). The first try (`combine.md`) failed one of its four conditions: on chess.com its
discovered attacks lost 0.039 precision, and 0.03 is the limit. This is the same model with stricter cut-offs for that one
theme, scored once on chess.com games nobody had looked at. "Before" is the model the site ran until now (`finetune.md`).

**{"Shipped: it passed all four conditions, the same ones as the first try" if r["passes"] else "Not shipped: it did not pass the same four conditions"}:**

| Condition | All mistakes (decides) | Without positions shared with training |
|---|---|---|
{rule}

## What changed since the first try

Where the exact rule finds a discovered attack, the model now has to give it at least {now['floor']:.0%} instead of {was['floor']:.0%}. That was
picked on the {r['trained_on']:,} training mistakes: the best F1 among cut-offs at least {PRECISION_MARGIN} above the live model's precision there.

| On the training mistakes | Precision | Recall | F1 |
|---|---:|---:|---:|
| live model | {live['precision']:.3f} | {live['recall']:.3f} | {live['f1']:.3f} |
| first try | {was['precision']:.3f} | {was['recall']:.3f} | {was['f1']:.3f} |
| this one | {now['precision']:.3f} | {now['recall']:.3f} | {now['f1']:.3f} |

The weights and every other cut-off are the first try's.

## New chess.com games

{site['mistakes']:,} mistakes from {site['games']:,} rapid and blitz games between players rated 1300 or less, read by the site's own engine. They
are other games of the first try's test players. Nobody in them, on either side, was in a training game.

{table(site)}

Without the positions (mostly common openings) that some training mistake also has, {new['mistakes']:,} mistakes:

{table(new)}

## Held-out Lichess games

{lichess['mistakes']:,} mistakes from {lichess['games']:,} games, the ones every earlier round was scored on. This is the fourth time they are
used, so only the chess.com half above is new evidence. Nothing was tuned on them.

{table(lichess)}

## Puzzles

Macro F1 on the test split, which the cut-offs play no part in: puzzle-trained {macro['puzzle_trained']:.3f}, the model before {macro['live']:.3f}, this one
**{macro['new']:.3f}**.

## Limits

- **A second try.** The theme to fix was known from the first test ({failed['tests']['chess_com']['mistakes']:,} mistakes). The new cut-offs came from training data
  and the new games were scored once, but a pass on a second try is weaker evidence than a pass on the first.
- **The gain is mostly trapped pieces**, then skewers and discovered attacks. Forks and hanging pieces stay level: forks
  are right more often and found less often.
- **The labels are a program's**, and the rules follow its definitions, so part of the gain is agreeing with it more closely.
  The check by a person (REPORT.md) was of an earlier model.
- Each position was read on a fresh hash; the site reads a game's positions in order.
""")


if __name__ == "__main__":
    {"tighten": tighten, "test": test, "ship": lambda: combine.ship("retest.json"), "report": report}[sys.argv[1]]()

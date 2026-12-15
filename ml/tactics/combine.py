"""The tactic model with chess.com mistakes to learn from, and with three exact rules beside it.

tactics.finetune left three limits: too few chess.com mistakes to confirm anything there, a puzzle score that fell from
0.914 to 0.909, and trapped pieces, the weakest name. This round answers each:
  - chess.com: thousands of mistakes by other players (tactics.chesscom_games), split by player into train and test;
  - puzzles: the fine-tuned weights are averaged with the puzzle-trained ones (a share ALPHA of the change is kept);
  - trapped pieces, skewers and discovered attacks: exact rules read off the engine's line (tactics.line_rules). A name
    is shown where the model is sure (p >= its threshold), or where the rule finds it and the model doesn't rule it out
    (p >= a lower one).

Everything is chosen on the training mistakes by 5-fold cross-validation by game: the September val half and the chess.com
train half, read by the site's own engine. Only blends whose macro F1 on the puzzle val split is within 0.002 of the
puzzle-trained model's are allowed.

The rule for shipping, fixed before any chess.com test mistake was scored. Against the live model, for what the site shows:
  - on the chess.com test players, the mean F1 over the six named themes is higher, with a 95% interval above zero;
  - there and on the 30,943 held-out Lichess mistakes, no theme loses more than 0.01 F1 or 0.03 precision. A theme with
    fewer than 100 chess.com cases is judged on Lichess alone;
  - on the puzzle test split the macro F1 is within 0.003 of the puzzle-trained model's 0.914.

    python -m tactics.combine cv | final | ship | report      # from ml/, after chesscom_games and site_lines
"""

import copy
import json
import sys

import chess
import numpy as np
import torch

from . import cnn
from . import finetune as ft
from .dataset import THEMES
from .encode import Planes, arrays
from .fetch import DATA
from .line_rules import RULE_THEMES, line_rules
from .metrics import best_thresholds, per_theme

WORK = DATA / "finetune" / "combine"
LIVE_ONNX = DATA / "finetune" / "site" / "onnx" / "tactics-int8.onnx"  # what tactics.finetune shipped
RECIPES = [(1e-3, 0.25, 3), (1e-3, 0.25, 6), (3e-4, 0.25, 6)]
ALPHAS = [0.4, 0.6, 0.8, 1.0]
PUZZLE_SLACK = 0.002
FLOORS = [0.0, 0.01, 0.02, 0.05, 0.1, 0.2, 0.3]
MIN_CASES = 100
SHOWN, COLS = ft.SHOWN, ft.COLS


def chesscom(which: str) -> list[dict]:
    rows = map(json.loads, (DATA / "games-chesscom" / "blunders.jsonl").open())
    return [ex for ex in rows if ex["half"] == which]


def _position(ex: dict) -> str:
    return " ".join(ex["fen"].split()[:4])


def _line_rules(ex: dict) -> list[int]:
    found = line_rules(chess.Board(ex["fen"]), [chess.Move.from_uci(u) for u in ex["line"]])
    return [int(t in found) for t in RULE_THEMES]


class Set(ft.Examples):
    """Mistakes on the site's lines, with the line rules' answers."""

    def __init__(self, examples: list[dict]):
        examples = ft.with_site_lines(examples)
        super().__init__(examples)
        with ft.Pool() as pool:
            self.lines = np.array(pool.map(_line_rules, examples, chunksize=200), np.uint8)


class Train:
    """What tactics.finetune.tune trains on, from both sites: each mistake with both its lines."""

    def __init__(self):
        deep = ft.september("val") + chesscom("train")
        self.score = Set(deep)
        site = ft.with_site_lines(deep)
        same = np.array([a["line"][0] == b["line"][0] for a, b in zip(deep, site)])
        with ft.Pool() as pool:
            d = np.stack(pool.map(ft.planes_of, deep, chunksize=200))
        self.x = np.concatenate([d, self.score.x[same]])
        self.y = np.concatenate([self.score.y, self.score.y[same]])
        self.row = np.concatenate([np.arange(len(deep)), np.flatnonzero(same)])
        self.puzzles, self.y_puzzles = Planes("train"), arrays("train", "labels")
        self.lichess = len(ft.september("val"))


def blend(tuned: torch.nn.Module, alpha: float) -> torch.nn.Module:
    """The puzzle-trained weights moved a share `alpha` of the way to the fine-tuned ones."""
    out = copy.deepcopy(tuned).cpu()
    base = cnn.load()[0].state_dict()
    out.load_state_dict({k: base[k] + alpha * (v - base[k]) if v.is_floating_point() else v for k, v in out.state_dict().items()})
    return out.eval()


def shows(e: Set, p: np.ndarray, thresholds: list[float], floors: dict[str, float]) -> np.ndarray:
    """What the site names. `floors`: for a theme with a line rule, the lowest p at which the rule's find counts."""
    out = ft.site_shows(e, p, thresholds)
    for t, floor in floors.items():
        i = THEMES.index(t)
        out[:, i] |= e.lines[:, RULE_THEMES.index(t)] & (p[:, i] >= floor)
    return out


def pick(e: Set, p: np.ndarray, start: list[float], least: np.ndarray) -> tuple[list[float], dict[str, float]]:
    """Thresholds and floors with the best F1 on the training mistakes, at no less than the live model's precision
    there (less finetune.PRECISION_SLACK), if any reaches it."""
    thresholds = ft.pick_thresholds(e, p, start, least)
    floors = {}
    for t in RULE_THEMES:
        i, rule = THEMES.index(t), e.lines[:, RULE_THEMES.index(t)]
        tried = [(ft._f1(e.y[:, i], ((p[:, i] >= g) | (rule & (p[:, i] >= f))).astype(np.uint8)), float(g), f)
                 for g in [*ft.GRID, 1.01] for f in FLOORS if f < g]
        tried = [s for s in tried if s[0]["precision"] >= least[i] - ft.PRECISION_SLACK] or tried
        best = max(tried, key=lambda s: s[0]["f1"])
        if best[0]["f1"] > ft._f1(e.y[:, i], (p[:, i] >= thresholds[i]).astype(np.uint8))["f1"]:
            thresholds[i], floors[t] = best[1], best[2]
    return thresholds, floors


def live(e: Set) -> np.ndarray:
    from .export import run

    th = json.loads((DATA / "finetune" / "site" / "final.json").read_text())["thresholds"]
    return ft.site_shows(e, run(LIVE_ONNX, e.x), th)


def live_on_training(train: Train) -> np.ndarray:
    """The live model on the training mistakes, without flattering it: it learned from the September ones, so those
    take the scores tactics.finetune's cross-validation gave them while they were left out."""
    from .export import run

    site = DATA / "finetune" / "site"
    final = json.loads((site / "final.json").read_text())
    unseen = np.load(site / "oof-lr{lr}-real{real_share}-passes{passes}.npy".format(**final["recipe"]))
    assert len(unseen) == train.lichess
    p = np.concatenate([unseen, run(LIVE_ONNX, train.score.x[train.lichess:])])
    return ft.site_shows(train.score, p, final["thresholds"])


def f1s(e: Set, shown: np.ndarray) -> dict:
    return {t: ft._f1(e.y[:, i], shown[:, i]) for i, t in zip(COLS, SHOWN)}


def mean_f1(scored: dict) -> float:
    return round(float(np.mean([v["f1"] for v in scored.values()])), 4)


def puzzle_macro(model: torch.nn.Module, split_planes: Planes, y: np.ndarray) -> float:
    dev = cnn.device()
    model = model.to(dev)
    p = np.concatenate([cnn.predict(model, split_planes[np.arange(i, min(i + 40_000, len(y)))], dev) for i in range(0, len(y), 40_000)])
    scored = per_theme(y, (p >= best_thresholds(y, p)).astype(np.uint8))
    return round(float(np.mean([v["f1"] for v in scored.values()])), 4)


def cv() -> dict:
    WORK.mkdir(parents=True, exist_ok=True)
    path = WORK / "cv.json"
    done = json.loads(path.read_text()) if path.exists() else {}
    train = Train()
    e = train.score
    val, y_val = Planes("val"), arrays("val", "labels")
    now = live_on_training(train)
    least = np.array([ft._f1(e.y[:, i], now[:, i])["precision"] for i in range(len(THEMES))])
    done["live"] = {"mean_f1": mean_f1(f1s(e, now)), "themes": f1s(e, now), "mistakes": len(e.y), "from_lichess": train.lichess}
    done.setdefault("puzzle_trained", {"puzzle_val": puzzle_macro(cnn.load()[0], val, y_val)})
    print("live", done["live"], "\npuzzle-trained", done["puzzle_trained"], flush=True)
    ids = np.unique(e.games)
    fold = dict(zip(np.random.default_rng(5).permutation(ids), np.arange(len(ids)) % ft.FOLDS))
    f = np.array([fold[g] for g in e.games])
    for recipe in RECIPES:
        names = {a: "lr{}-real{}-passes{}-alpha{}".format(*recipe, a) for a in ALPHAS}
        if all(n in done for n in names.values()):
            continue
        p = {a: np.zeros(e.y.shape, np.float32) for a in ALPHAS}
        for k in range(ft.FOLDS):
            tuned = ft.tune(train, np.flatnonzero((f != k)[train.row]), recipe)
            for a in ALPHAS:
                p[a][f == k] = cnn.predict(blend(tuned, a).to(cnn.device()), e.x[f == k], cnn.device())
        whole = ft.tune(train, np.arange(len(train.x)), recipe)
        for a, name in names.items():
            np.save(WORK / f"oof-{name}.npy", p[a])
            thresholds, floors = pick(e, p[a], ft.SHIPPED_THRESHOLDS, least)
            model_only = ft.site_shows(e, p[a], ft.pick_thresholds(e, p[a], ft.SHIPPED_THRESHOLDS, least))
            scored = f1s(e, shows(e, p[a], thresholds, floors))
            done[name] = {"recipe": [*recipe, a], "mean_f1": mean_f1(scored), "mean_f1_model_only": mean_f1(f1s(e, model_only)),
                          "puzzle_val": puzzle_macro(blend(whole, a), val, y_val), "themes": scored, "floors": floors}
            print(name, {k: done[name][k] for k in ("mean_f1", "mean_f1_model_only", "puzzle_val", "floors")}, flush=True)
        path.write_text(json.dumps(done, indent=1))
    return done


def chosen() -> dict:
    done = json.loads((WORK / "cv.json").read_text())
    allowed = [v for v in done.values() if "recipe" in v and v["puzzle_val"] >= done["puzzle_trained"]["puzzle_val"] - PUZZLE_SLACK]
    if not allowed:
        raise SystemExit("no blend keeps the puzzle score")
    return max(allowed, key=lambda v: v["mean_f1"])


def conditions(tests: dict, puzzles: dict) -> dict:
    """The four conditions for shipping (the module's docstring). tactics.retest applies the same ones."""
    judged = lambda label: [v for v in tests[label]["themes"].values() if label == "lichess" or v["old"]["cases"] >= MIN_CASES]
    return {
        "chess_com_mean_gain_above_zero": tests["chess_com"]["mean_f1_gain_95"][0] > 0,
        "no_theme_loses_0.01_f1": all(v["new"]["f1"] >= v["old"]["f1"] - 0.01 for k in tests for v in judged(k)),
        "no_theme_loses_0.03_precision": all(v["new"]["precision"] >= v["old"]["precision"] - 0.03 for k in tests for v in judged(k)),
        "puzzles_within_0.003": puzzles["new"]["macro_f1"] >= puzzles["puzzle_trained"]["macro_f1"] - 0.003,
    }


def final() -> dict:
    from .export import run, to_onnx

    best = chosen()
    *recipe, alpha = best["recipe"]
    name = "lr{}-real{}-passes{}-alpha{}".format(*best["recipe"])
    train = Train()
    e = train.score
    now = live_on_training(train)
    least = np.array([ft._f1(e.y[:, i], now[:, i])["precision"] for i in range(len(THEMES))])
    model = blend(ft.tune(train, np.arange(len(train.x)), tuple(recipe)), alpha)
    torch.save({"state": model.state_dict(), "themes": THEMES, "channels": cnn.CHANNELS, "blocks": cnn.BLOCKS}, WORK / "cnn-combined.pt")
    _, onnx = to_onnx(model, WORK / "onnx", Planes("val"))
    puzzles = {"puzzle_trained": ft.puzzle_scores(ft.SHIPPED_ONNX)[0], "live": ft.puzzle_scores(LIVE_ONNX)[0]}
    puzzles["new"], start = ft.puzzle_scores(onnx)
    thresholds, floors = pick(e, np.load(WORK / f"oof-{name}.npy"), [round(float(t), 2) for t in start], least)
    print(name, "thresholds", thresholds, "floors", floors, "\npuzzles", {k: v["macro_f1"] for k, v in puzzles.items()}, flush=True)
    tests = {}
    for label, examples in (("chess_com", chesscom("test")), ("lichess", ft.september("test") + ft.november())):
        s = Set(examples)
        now = live(s)
        tests[label] = ft.compare(s, now, shows(s, run(onnx, s.x), thresholds, floors))
        ft.show(label, tests[label])
        if label == "chess_com":  # reported only: did tactics.finetune's training help on chess.com too?
            earlier = ft.compare(s, ft.site_shows(s, run(ft.SHIPPED_ONNX, s.x), ft.SHIPPED_THRESHOLDS), now)
            ft.show("chess_com, puzzle-trained -> live", earlier)
            # Reported only: without the positions (mostly common openings) that some training mistake also has.
            seen = {_position(ex) for ex in chesscom("train") + ft.september("val")}
            fresh = [ex for ex in examples if _position(ex) not in seen]
            f = Set(fresh)
            new_positions = ft.compare(f, live(f), shows(f, run(onnx, f.x), thresholds, floors))
            ft.show("chess_com, positions not in training", new_positions)
    rule = conditions(tests, puzzles)
    result = {"recipe": dict(zip(("lr", "real_share", "passes", "alpha"), best["recipe"])), "trained_on": len(e.y), "from_lichess": train.lichess,
              "tests": tests, "earlier_round_on_chess_com": earlier,
              "chess_com_new_positions": new_positions, "puzzles": puzzles, "thresholds": thresholds, "floors": floors, "rule": rule, "passes": all(rule.values())}
    (WORK / "final.json").write_text(json.dumps(result, indent=1) + "\n")
    print(rule, flush=True)
    return result


def ship(result: str = "final.json") -> None:
    import hashlib

    from .export import WEB_MODELS

    r = json.loads((WORK / result).read_text())
    if not r["passes"]:
        raise SystemExit("did not pass its rule: nothing to ship")
    onnx = (WORK / "onnx" / "tactics-int8.onnx").read_bytes()
    path = WEB_MODELS / "tactics.json"
    meta = json.loads(path.read_text())
    meta.update(version=hashlib.sha256(onnx).hexdigest()[:12], thresholds=r["thresholds"], floors=r["floors"], tuned_on_real=r["trained_on"])
    (WEB_MODELS / "tactics.onnx").write_bytes(onnx)
    path.write_text(json.dumps(meta, indent=1) + "\n")
    print("shipped", meta["version"], f"{len(onnx):,} bytes")


def signed(ci: list[float]) -> str:
    return f"{ci[0]:+.3f} to {ci[1]:+.3f}"


def table(c: dict) -> str:
    rows = [f"| {t} | {v['old']['cases']:,} | {v['old']['f1']:.3f} → {v['new']['f1']:.3f} | {signed(v['f1_gain_95'])} | "
            f"{v['old']['precision']:.2f} → {v['new']['precision']:.2f} | {v['old']['recall']:.2f} → {v['new']['recall']:.2f} |"
            for t, v in c["themes"].items()]
    rows.append(f"| **mean of the six** | | **{c['mean_f1']['old']:.3f} → {c['mean_f1']['new']:.3f}** | **{signed(c['mean_f1_gain_95'])}** | | |")
    head = "| Theme | Cases | F1, before → after | 95% for the gain | Precision | Recall |\n|---|---:|---|---|---|---|"
    return "\n".join([head, *rows])


def report() -> None:
    from .report import RESULTS

    r, tried = (json.loads((WORK / f"{n}.json").read_text()) for n in ("final", "cv"))
    site, lichess, earlier = r["tests"]["chess_com"], r["tests"]["lichess"], r["earlier_round_on_chess_com"]
    best = tried["lr{lr}-real{real_share}-passes{passes}-alpha{alpha}".format(**r["recipe"])]
    macro = {k: v["macro_f1"] for k, v in r["puzzles"].items()}
    floors = ", ".join(f"{t} {f}" for t, f in r["floors"].items()) or "none was worth using"
    rule = "\n".join(f"- {k.replace('_', ' ')}: **{'yes' if v else 'no'}**" for k, v in r["rule"].items())
    (RESULTS / "combine.json").write_text(json.dumps({"final": r, "cv": tried}, indent=1) + "\n")
    (RESULTS / "combine.md").write_text(f"""# The tactic model with chess.com mistakes and three exact rules

`python -m tactics.combine` (ml/tactics). Three limits were left by `finetune.md`: too few chess.com mistakes to confirm
anything there, a puzzle score that had slipped, and trapped pieces, the weakest name. "Before" is the model from that
round; "after" learned from {r['trained_on']:,} real mistakes ({r['from_lichess']:,} from Lichess, the rest from chess.com), and has three
exact rules beside it (`line_rules.py`). Every mistake is read by the site's own engine, and labels are Lichess's tagger's.

**{'Shipped: it passed' if r['passes'] else 'Not shipped: it did not pass'} the rule fixed before any of these test mistakes was scored for this round:**

{rule}

Discovered attacks lost 0.039 precision on chess.com. With stricter cut-offs for them, picked on the training mistakes, the
same model passed all four conditions on other games and shipped: see `retest.md`.

## chess.com players it never saw

{site['mistakes']:,} mistakes from {site['games']:,} rapid and blitz games between players rated 1300 or less, split by player from the ones it
learned from. A theme with fewer than {MIN_CASES} cases here was judged on Lichess alone.

{table(site)}

No player is on both sides of the split, opponents included. Some common opening positions are: without them, on
{r['chess_com_new_positions']['mistakes']:,} mistakes, the mean goes {r['chess_com_new_positions']['mean_f1']['old']:.3f} → {r['chess_com_new_positions']['mean_f1']['new']:.3f} ({signed(r['chess_com_new_positions']['mean_f1_gain_95'])}).

**Did the earlier round help on chess.com?** `finetune.md` couldn't say, with 690 mistakes. On these {earlier['mistakes']:,}, the mean
went {earlier['mean_f1']['old']:.3f} → {earlier['mean_f1']['new']:.3f} ({signed(earlier['mean_f1_gain_95'])}) from the puzzle-trained model to that round's.

## Held-out Lichess games

{lichess['mistakes']:,} mistakes from {lichess['games']:,} games, the same ones `finetune.md` was scored on. This is the third time they are used,
once per round, and nothing was tuned on them.

{table(lichess)}

## Puzzles

Macro F1 on the test split: puzzle-trained {macro['puzzle_trained']:.3f}, the earlier round {macro['live']:.3f}, this one **{macro['new']:.3f}**.

## How it was chosen

- **The blend.** Only {r['recipe']['alpha']:.0%} of the change that training on real mistakes made to the weights is kept, which is what holds the
  puzzle score.
- **The rules.** Where a rule finds its tactic, the model needs a much lower probability to agree: {floors}.
- **Five-fold cross-validation by game** inside the training mistakes, over {sum('recipe' in v for v in tried.values())} versions. Mean F1 there: the earlier model
  {tried['live']['mean_f1']:.3f}, this one without the rules {best['mean_f1_model_only']:.3f}, with them {best['mean_f1']:.3f}.

## Limits

- The labels are a program's, and the rules follow its definitions. The check by a person (REPORT.md) was of an earlier
  model.
- Back-rank mates are rare on chess.com ({site['themes']['backRankMate']['old']['cases']} cases), so there they say little.
- Each position was read on a fresh hash; the site reads a game's positions in order.
""")


if __name__ == "__main__":
    {"cv": cv, "final": final, "ship": ship, "report": report}[sys.argv[1]]()

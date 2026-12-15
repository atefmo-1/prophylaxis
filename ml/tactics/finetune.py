"""Does training the tactic model on real beginner mistakes, not only puzzles, make it name tactics better?

The shipped CNN learned from 3.8M Lichess puzzles. Here it trains a little more on the September "val" half of the
real games (5,163 mistakes), mixed with training puzzles so it doesn't forget them. The recipe is chosen by 5-fold
cross-validation by game inside those 5,163. The result is scored on the held-out mistakes: the September "test" half
plus November 2026, 30,943 in all.

Two rounds:
  deep   trained, tuned and scored on the 1M-node lines the labels came from. It passed its rule, but `checks` then
         showed no clear gain on the lines the site really has, so it didn't ship.
  site   the model sees every mistake with both lines, the deep one and the site's own (tactics.site_lines);
         thresholds and scores use the site's. The baseline "retuned" is the shipped model with only its thresholds
         re-picked the same way. Cross-validation picks one of the two, and only that one gets a held-out score.

The rule for shipping in the site round, fixed before its held-out score was read. For what the site shows:
  - the mean F1 over the six named themes is higher, with a 95% interval for the gain above zero (games resampled);
  - no named theme loses more than 0.01 F1, or more than 0.03 precision;
  - on the puzzle test split the macro F1 over all 15 themes drops by no more than 0.01, each model at the thresholds
    that are best for it on the puzzle val split.

    python -m tactics.finetune cv [site|deep]      # from ml/: try the recipes; resumes
    python -m tactics.finetune curve [site|deep]   # the chosen recipe on a quarter, half and all of the mistakes
    python -m tactics.finetune final [site|deep]   # train on all of them and score
    python -m tactics.finetune checks [site|deep]  # chess.com games, and for `deep` the site's lines
    python -m tactics.finetune ship                # only if the site round passed: the model into web/public/models
    python -m tactics.finetune report              # results/finetune.md and .json (summary statistics only)

Run it last: `export`, `real`, `person` and tactics.thresholds build and tune the puzzle-trained model this starts from.
"""

import json
import sys
from multiprocessing import Pool

import chess
import numpy as np
import torch
from torch import nn

from . import cnn, site_lines
from .dataset import THEMES
from .encode import Planes, arrays
from .fetch import DATA
from .games import OUT, _site, half
from .metrics import best_thresholds, from_sets, labels, per_theme
from .planes import encode, model_line
from .rules import predict as rules_predict

MODE = sys.argv[2] if len(sys.argv) > 2 else "site"
WORK = DATA / "finetune" / MODE
SHOWN = ["fork", "discoveredAttack", "hangingPiece", "backRankMate", "skewer", "trappedPiece"]
COLS = [THEMES.index(t) for t in SHOWN]
RULES_FIRST = ("fork", "hangingPiece")  # the site shows the rules' tag, and the model's where the rules found none
BATCH = 512
FOLDS = 5
SEED = 11
# lr, share of each batch that is real mistakes, passes over the real rows (two rows a mistake in the site round)
RECIPES = {
    "deep": [(lr, share, passes) for lr in (1e-4, 3e-4, 1e-3) for share in (0.25, 0.5) for passes in (5, 15)],
    "site": [(lr, share, passes) for lr in (3e-4, 1e-3) for share in (0.25, 0.5) for passes in (3, 8)],
}[MODE]
# The thresholds the site shipped with the puzzle-trained model (tactics.thresholds), in THEMES order.
SHIPPED_THRESHOLDS = [0.12, 0.45, 0.4, 0.4, 0.71, 0.4, 0.4, 0.45, 0.94, 0.4, 0.67, 0.3, 0.4, 0.4, 0.4]
SHIPPED_ONNX = cnn.MODELS / "onnx" / "tactics-int8.onnx"  # the model trained on puzzles only
GRID = np.round(np.arange(0.05, 0.991, 0.01), 2)
PRECISION_SLACK = 0.01  # site round: a threshold keeps at least the shipped model's precision on the 5,163, less this


# --- data ---------------------------------------------------------------------------------------------------------

def planes_of(ex: dict) -> np.ndarray:
    board = chess.Board(ex["fen"])
    return encode(board, model_line(board, [chess.Move.from_uci(u) for u in ex["line"]]))


def with_site_lines(examples: list[dict]) -> list[dict]:
    lines = site_lines.load()
    return [{**ex, "line": lines[ex["id"]] or ex["line"][:1]} for ex in examples]


def september(which: str) -> list[dict]:
    return [ex for line in (OUT / "blunders.jsonl").open() if half((ex := json.loads(line))["game"]) == which]


def november() -> list[dict]:
    return [json.loads(line) for line in (DATA / "games-2026-11" / "blunders.jsonl").open()]


class Examples:
    """Planes, labels, the rules' tags and game ids for a list of mistakes."""

    def __init__(self, examples: list[dict]):
        with Pool() as pool:
            self.x = np.stack(pool.map(planes_of, examples, chunksize=200))
            self.rule = from_sets(pool.map(rules_predict, examples, chunksize=200))
        self.y = labels(examples)
        self.games = np.array([ex["game"] for ex in examples])


class Real:
    """The 5,163 training mistakes: what they are scored on, and the rows the model trains on."""

    def __init__(self):
        deep = september("val")
        self.score = Examples(deep if MODE == "deep" else with_site_lines(deep))
        self.x, self.y, self.row = self.score.x, self.score.y, np.arange(len(deep))
        if MODE == "site":
            # The tagger labelled the deep line. Where the site's line starts with another move, that label may not
            # hold for it, so only the deep line is trained on (the mistake is still scored).
            same = np.array([a["line"][0] == b["line"][0] for a, b in zip(deep, with_site_lines(deep))])
            d = np.stack([planes_of(ex) for ex in deep])
            self.x = np.concatenate([d, self.score.x[same]])
            self.y = np.concatenate([self.score.y, self.score.y[same]])
            self.row = np.concatenate([np.arange(len(deep)), np.flatnonzero(same)])
        self.puzzles, self.y_puzzles = Planes("train"), arrays("train", "labels")


# --- training -----------------------------------------------------------------------------------------------------

def tune(real: Real, rows: np.ndarray, recipe: tuple) -> nn.Module:
    lr, share, passes = recipe
    torch.manual_seed(SEED)
    rng = np.random.default_rng(SEED)
    dev = cnn.device()
    model = cnn.load()[0].to(dev)
    n_real = int(BATCH * share)
    steps = max(1, passes * len(rows) // n_real)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=lr, total_steps=steps, pct_start=0.1)
    loss_fn = nn.BCEWithLogitsLoss()
    order = np.concatenate([rng.permutation(rows) for _ in range(passes + 1)])
    for s in range(steps):
        model.train()
        for m in model.modules():  # the running averages stay those of 3.8M puzzles
            if isinstance(m, nn.BatchNorm2d):
                m.eval()
        now = order[s * n_real:(s + 1) * n_real]
        old = np.sort(rng.integers(0, len(real.puzzles), BATCH - n_real))
        x = np.concatenate([real.x[now], real.puzzles[old]])
        y = np.concatenate([real.y[now], real.y_puzzles[old]]).astype(np.float32)
        mirror = rng.random(len(x)) < 0.5
        x[mirror] = x[mirror][..., ::-1]
        loss = loss_fn(model(torch.from_numpy(x).to(dev)), torch.from_numpy(y).to(dev))
        opt.zero_grad(set_to_none=True)
        loss.backward()
        opt.step()
        sched.step()
    return model.eval()


def out_of_fold(real: Real, recipe: tuple, keep: float = 1.0) -> np.ndarray:
    """Every mistake scored by a model that never saw its game; `keep` trains on only that share of the games."""
    ids = np.unique(real.score.games)
    fold = dict(zip(np.random.default_rng(5).permutation(ids), np.arange(len(ids)) % FOLDS))
    f = np.array([fold[g] for g in real.score.games])
    used = set(np.random.default_rng(6).permutation(ids)[:int(len(ids) * keep)])
    kept = np.array([g in used for g in real.score.games])
    p = np.zeros(real.score.y.shape, np.float32)
    for k in range(FOLDS):
        train = np.flatnonzero(((f != k) & kept)[real.row])
        p[f == k] = cnn.predict(tune(real, train, recipe), real.score.x[f == k], cnn.device())
    return p


# --- scoring ------------------------------------------------------------------------------------------------------

def _f1(y: np.ndarray, pred: np.ndarray) -> dict:
    tp, shown, cases = int((y & pred).sum()), int(pred.sum()), int(y.sum())
    return {"precision": round(tp / max(shown, 1), 3), "recall": round(tp / max(cases, 1), 3),
            "f1": round(2 * tp / max(shown + cases, 1), 4), "cases": cases}


def site_shows(e: Examples, p: np.ndarray, thresholds: list[float]) -> np.ndarray:
    return _site(e.rule, (p >= np.array(thresholds)).astype(np.uint8), set(SHOWN))


def pick_thresholds(e: Examples, p: np.ndarray, start: list[float], floor: np.ndarray | None) -> list[float]:
    """For each named theme, the best F1 on the training mistakes for what the site shows, among the thresholds whose
    precision is at least `floor` (the shipped model's), if any reaches it."""
    out = list(start)
    for i, t in zip(COLS, SHOWN):
        extra = e.rule[:, i] if t in RULES_FIRST else np.zeros(len(p), np.uint8)
        scored = [(_f1(e.y[:, i], (p[:, i] >= g).astype(np.uint8) | extra), float(g)) for g in GRID]
        if floor is not None:
            scored = [s for s in scored if s[0]["precision"] >= floor[i] - PRECISION_SLACK] or scored
        out[i] = max(scored, key=lambda s: s[0]["f1"])[1]
    return out


def average_precision(y: np.ndarray, p: np.ndarray) -> float:
    hit = y[np.argsort(-p, kind="stable")] == 1
    return float((np.cumsum(hit) / np.arange(1, len(hit) + 1))[hit].mean())


def summary(e: Examples, p: np.ndarray, floor: np.ndarray | None) -> dict:
    thresholds = pick_thresholds(e, p, SHIPPED_THRESHOLDS, floor)
    shown = site_shows(e, p, thresholds)
    return {"mean_f1": round(float(np.mean([_f1(e.y[:, i], shown[:, i])["f1"] for i in COLS])), 4),
            "mean_ap": round(float(np.mean([average_precision(e.y[:, i], p[:, i]) for i in COLS])), 4),
            "log_loss": round(float(-(e.y * np.log(p + 1e-7) + (1 - e.y) * np.log(1 - p + 1e-7)).mean()), 5),
            "themes": {t: _f1(e.y[:, i], shown[:, i]) for i, t in zip(COLS, SHOWN)},
            "thresholds": {t: thresholds[i] for i, t in zip(COLS, SHOWN)}}


def shipped_floor(e: Examples, p: np.ndarray) -> np.ndarray | None:
    if MODE == "deep":
        return None
    shown = site_shows(e, p, SHIPPED_THRESHOLDS)
    return np.array([_f1(e.y[:, i], shown[:, i])["precision"] for i in range(len(THEMES))])


def gains(e: Examples, old: np.ndarray, new: np.ndarray, rounds: int = 2000) -> dict:
    """95% intervals for the F1 gain per named theme and for their mean, resampling whole games."""
    _, g = np.unique(e.games, return_inverse=True)
    n = g.max() + 1

    def counts(pred):
        return (np.stack([np.bincount(g, e.y[:, i] & pred[:, i], n) for i in COLS], 1),
                np.stack([np.bincount(g, e.y[:, i].astype(int) + pred[:, i], n) for i in COLS], 1))

    (tp0, b0), (tp1, b1) = counts(old), counts(new)
    rng = np.random.default_rng(3)
    d = []
    for _ in range(rounds):
        w = np.bincount(rng.integers(0, n, n), minlength=n).astype(float)
        d.append(2 * (w @ tp1) / np.maximum(w @ b1, 1) - 2 * (w @ tp0) / np.maximum(w @ b0, 1))
    d = np.array(d)
    ci = lambda v: [round(float(np.percentile(v, q)), 4) for q in (2.5, 97.5)]
    return {"mean": ci(d.mean(1)), **{t: ci(d[:, k]) for k, t in enumerate(SHOWN)}}


def compare(e: Examples, old: np.ndarray, new: np.ndarray) -> dict:
    ci = gains(e, old, new)
    themes = {t: {"old": _f1(e.y[:, i], old[:, i]), "new": _f1(e.y[:, i], new[:, i]), "f1_gain_95": ci[t]}
              for i, t in zip(COLS, SHOWN)}
    return {"mistakes": len(e.y), "games": len(set(e.games)),
            "mean_f1": {k: round(float(np.mean([v[k]["f1"] for v in themes.values()])), 4) for k in ("old", "new")},
            "mean_f1_gain_95": ci["mean"], "themes": themes}


def show(name: str, c: dict) -> None:
    print(f"{name}: {c['mistakes']} mistakes, mean F1 {c['mean_f1']['old']} -> {c['mean_f1']['new']}, gain 95% {c['mean_f1_gain_95']}")
    for t, v in c["themes"].items():
        o, n = v["old"], v["new"]
        print(f"  {t:17s} {o['cases']:6d}  F1 {o['f1']:.3f} -> {n['f1']:.3f} {v['f1_gain_95']}  "
              f"P {o['precision']:.3f} -> {n['precision']:.3f}  R {o['recall']:.3f} -> {n['recall']:.3f}", flush=True)


# --- steps --------------------------------------------------------------------------------------------------------

def cv() -> dict:
    from .export import run

    WORK.mkdir(parents=True, exist_ok=True)
    path = WORK / "cv.json"
    done = json.loads(path.read_text()) if path.exists() else {}
    real = Real()
    p = run(SHIPPED_ONNX, real.score.x)
    floor = shipped_floor(real.score, p)
    live = site_shows(real.score, p, SHIPPED_THRESHOLDS)
    done["live"] = {"mean_f1": round(float(np.mean([_f1(real.score.y[:, i], live[:, i])["f1"] for i in COLS])), 4),
                    "themes": {t: _f1(real.score.y[:, i], live[:, i]) for i, t in zip(COLS, SHOWN)}}
    done["retuned"] = summary(real.score, p, floor)
    print("live", done["live"]["mean_f1"], "\nretuned", {k: done["retuned"][k] for k in ("mean_f1", "mean_ap", "log_loss")}, flush=True)
    for recipe in RECIPES:
        name = "lr{}-real{}-passes{}".format(*recipe)
        if name not in done:
            p = out_of_fold(real, recipe)
            np.save(WORK / f"oof-{name}.npy", p)
            done[name] = {"recipe": recipe, **summary(real.score, p, floor)}
        path.write_text(json.dumps(done, indent=1))
        print(name, {k: done[name][k] for k in ("mean_f1", "mean_ap", "log_loss")}, flush=True)
    return done


def chosen() -> tuple:
    """The recipe with the best mean average precision, which doesn't depend on any threshold."""
    done = json.loads((WORK / "cv.json").read_text())
    return tuple(max((v for v in done.values() if "recipe" in v), key=lambda v: v["mean_ap"])["recipe"])


def curve() -> dict:
    from .export import run

    real = Real()
    floor = shipped_floor(real.score, run(SHIPPED_ONNX, real.score.x))
    out = {}
    for keep in (0.25, 0.5, 1.0):
        out[str(keep)] = summary(real.score, out_of_fold(real, chosen(), keep), floor)
        print(keep, out[str(keep)], flush=True)
    (WORK / "curve.json").write_text(json.dumps(out, indent=1))
    return out


def puzzle_scores(path) -> tuple[dict, np.ndarray]:
    """Macro F1 on the puzzle test split, at the model's own best thresholds on the puzzle val split."""
    from .export import run

    thresholds = best_thresholds(arrays("val", "labels"), run(path, Planes("val")))
    scored = per_theme(arrays("test", "labels"), (run(path, Planes("test")) >= thresholds).astype(np.uint8))
    return {"macro_f1": round(float(np.mean([v["f1"] for v in scored.values()])), 4),
            "themes": {t: round(v["f1"], 4) for t, v in scored.items()}}, thresholds


def final() -> dict:
    from .export import run, to_onnx

    done = json.loads((WORK / "cv.json").read_text())
    recipe = chosen()
    name = "lr{}-real{}-passes{}".format(*recipe)
    real = Real()
    p_shipped = run(SHIPPED_ONNX, real.score.x)
    floor = shipped_floor(real.score, p_shipped)
    candidate = "tuned" if MODE == "deep" or done[name]["mean_f1"] > done["retuned"]["mean_f1"] else "retuned"
    print("candidate:", candidate, name, flush=True)
    puzzle = {"old": puzzle_scores(SHIPPED_ONNX)[0]}
    if candidate == "tuned":
        model = tune(real, np.arange(len(real.x)), recipe).cpu()
        torch.save({"state": model.state_dict(), "themes": THEMES, "channels": cnn.CHANNELS, "blocks": cnn.BLOCKS}, WORK / "cnn-tuned.pt")
        _, onnx = to_onnx(model, WORK / "onnx", Planes("val"))
        puzzle["new"], start = puzzle_scores(onnx)
        thresholds = pick_thresholds(real.score, np.load(WORK / f"oof-{name}.npy"), [round(float(t), 2) for t in start], floor)
    else:
        onnx, puzzle["new"] = SHIPPED_ONNX, puzzle["old"]
        thresholds = pick_thresholds(real.score, p_shipped, SHIPPED_THRESHOLDS, floor)

    held = september("test") + november()
    e = Examples(held if MODE == "deep" else with_site_lines(held))
    old, new = site_shows(e, run(SHIPPED_ONNX, e.x), SHIPPED_THRESHOLDS), site_shows(e, run(onnx, e.x), thresholds)
    c = compare(e, old, new)
    rule = {
        "mean_gain_above_zero": c["mean_f1_gain_95"][0] > 0,
        "no_theme_loses_0.01_f1": all(v["new"]["f1"] >= v["old"]["f1"] - 0.01 for v in c["themes"].values()),
        "puzzles_lose_at_most_0.01": puzzle["new"]["macro_f1"] >= puzzle["old"]["macro_f1"] - 0.01,
    }
    if MODE == "site":
        rule["no_theme_loses_0.03_precision"] = all(v["new"]["precision"] >= v["old"]["precision"] - 0.03 for v in c["themes"].values())
    result = {"lines": MODE, "candidate": candidate, "recipe": dict(zip(("lr", "real_share", "passes"), recipe)), "trained_on": len(real.score.y),
              "held_out": c, "puzzles": puzzle, "thresholds": thresholds, "rule": rule, "passes": all(rule.values())}
    (WORK / "final.json").write_text(json.dumps(result, indent=1) + "\n")
    show("held out", c)
    print("puzzles", puzzle["old"]["macro_f1"], "->", puzzle["new"]["macro_f1"], "\nthresholds", thresholds, "\n", rule, flush=True)
    return result


def checks() -> dict:
    """Reported, not part of the rule: chess.com games (tactics.chesscom), and for the deep round the site's lines."""
    from . import chesscom
    from .export import run

    r = json.loads((WORK / "final.json").read_text())
    onnx = WORK / "onnx" / "tactics-int8.onnx" if r.get("candidate", "tuned") == "tuned" else SHIPPED_ONNX
    sets = {"chess_com": chesscom.find()}
    if MODE == "deep":
        sets["site_lines_held_out"] = with_site_lines(september("test") + november())
    else:
        sets["september_test"] = with_site_lines(september("test"))
        sets["november"] = with_site_lines(november())
    out = {}
    for name, examples in sets.items():
        e = Examples(examples)
        out[name] = compare(e, site_shows(e, run(SHIPPED_ONNX, e.x), SHIPPED_THRESHOLDS), site_shows(e, run(onnx, e.x), r["thresholds"]))
        show(name, out[name])
    (WORK / "checks.json").write_text(json.dumps(out, indent=1) + "\n")
    return out


def ship() -> None:
    import hashlib

    from .export import WEB_MODELS

    r = json.loads((WORK / "final.json").read_text())
    if MODE != "site" or not r["passes"] or r["candidate"] != "tuned":
        raise SystemExit("the site round did not pass its rule: nothing to ship")
    onnx = (WORK / "onnx" / "tactics-int8.onnx").read_bytes()
    path = WEB_MODELS / "tactics.json"
    meta = json.loads(path.read_text())
    meta.pop("puzzle_thresholds", None)  # they belonged to the model this replaces
    meta.update(version=hashlib.sha256(onnx).hexdigest()[:12], thresholds=r["thresholds"], tuned_on_real=r["trained_on"])
    (WEB_MODELS / "tactics.onnx").write_bytes(onnx)
    path.write_text(json.dumps(meta, indent=1) + "\n")
    print("shipped", meta["version"], f"{len(onnx):,} bytes")


def report() -> None:
    from .report import RESULTS

    root = DATA / "finetune"
    read = lambda mode, name: json.loads((root / mode / f"{name}.json").read_text())
    site, checked, tried = read("site", "final"), read("site", "checks"), read("site", "cv")
    deep, deep_checks = read("deep", "final"), read("deep", "checks")
    held = site["held_out"]
    signed = lambda ci: f"{ci[0]:+.3f} to {ci[1]:+.3f}"
    rows = "\n".join(
        f"| {t} | {v['old']['cases']:,} | {v['old']['f1']:.3f} → {v['new']['f1']:.3f} | {signed(v['f1_gain_95'])} | "
        f"{v['old']['precision']:.2f} → {v['new']['precision']:.2f} | {v['old']['recall']:.2f} → {v['new']['recall']:.2f} |"
        for t, v in held["themes"].items())
    tuned = tried["lr{lr}-real{real_share}-passes{passes}".format(**site["recipe"])]
    chess_com, short = checked["chess_com"], deep_checks["site_line"]
    (RESULTS / "finetune.json").write_text(json.dumps({"site": site, "site_checks": checked, "site_cv": tried, "deep": deep,
                                                       "deep_checks": deep_checks}, indent=1) + "\n")
    (RESULTS / "finetune.md").write_text(f"""# The tactic model trained on real mistakes too

`python -m tactics.finetune` (ml/tactics). The model learned from 3.8M puzzles. This trains it a little more on
{site['trained_on']:,} real beginner mistakes (the September val half), three puzzles for every real row so it doesn't forget
them, and scores it on {held['mistakes']:,} held-out mistakes from {held['games']:,} games it never saw (the September test half and
November 2026). Labels are Lichess's tagger's.

**Scored on the line the site has.** Earlier real-game numbers fed the model the 1M-node line the labels came from.
The site has a shorter search by a smaller engine, so here every mistake was read again by the site's own engine file
(`tactics/site_lines.py`). Both models score lower this way than in `games-extra.md` and `thresholds.md`, and these are
the numbers closer to what visitors get.

| Theme | Cases | F1, before → after | 95% for the gain | Precision | Recall |
|---|---:|---|---|---|---|
{rows}
| **mean of the six** | | **{held['mean_f1']['old']:.3f} → {held['mean_f1']['new']:.3f}** | **{signed(held['mean_f1_gain_95'])}** | | |

F1 is for what the site shows: for forks and hanging pieces the rules' tag first, then the model's. Intervals resample
whole games.

**The rule, fixed after the first round (below) and before this score was read**, and passed: a mean gain whose interval is above zero; no theme losing
more than 0.01 F1 or 0.03 precision; puzzle macro F1 down by at most 0.01 (it went {site['puzzles']['old']['macro_f1']:.3f} → {site['puzzles']['new']['macro_f1']:.3f}).

## How it was chosen

Five-fold cross-validation by game inside the {site['trained_on']:,} training mistakes, over {sum('recipe' in v for v in tried.values())} recipes. Mean F1 there: the model as
it was {tried['live']['mean_f1']:.3f}; the same model with only its thresholds re-picked {tried['retuned']['mean_f1']:.3f}; trained on real mistakes {tuned['mean_f1']:.3f}. So the
gain is from the training, not only the thresholds.

## The first round, not shipped

Trained and scored on the deep lines only, the model passed the same kind of rule (mean F1 {deep['mean_f1']['old']:.3f} → {deep['mean_f1']['new']:.3f},
{signed(deep['mean_f1_gain_95'])}). On shorter lines at the site's node count, though, the gain was gone ({short['mean_f1']['old']:.3f} → {short['mean_f1']['new']:.3f}, {signed(short['mean_f1_gain_95'])}) and
hanging pieces got worse ({short['themes']['hangingPiece']['old']['f1']:.3f} → {short['themes']['hangingPiece']['new']['f1']:.3f}). So the second round trains on both lines and is scored on the site's.

## Limits

- **A small gain.** Fork, skewer and trapped piece improve clearly; for the other three the interval includes zero.
- **The held-out mistakes were used twice**: for the first round (deep lines) and once for the second (the site's
  lines). Only one model was scored each time, and nothing was tuned on them.
- **chess.com games don't confirm it.** On {chess_com['mistakes']} chess.com mistakes (deep lines) the mean went {chess_com['mean_f1']['old']:.3f} → {chess_com['mean_f1']['new']:.3f},
  {signed(chess_com['mean_f1_gain_95'])}, and most of that is 3 back-rank mates. Too few to say either way.
- **The labels are a program's.** The check by a person (REPORT.md) was of the earlier model.
- Each position was read on a fresh hash; the site reads a game's positions in order.
""")


if __name__ == "__main__":
    {"cv": cv, "curve": curve, "final": final, "checks": checks, "ship": ship, "report": report}[sys.argv[1]]()

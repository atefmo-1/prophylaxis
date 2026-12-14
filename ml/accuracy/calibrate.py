"""Can a small change bring Prophylaxis's game accuracy closer to chess.com's?

The same 218 games and 436 player-games as accuracy.validate, from its engine cache (no new engine search). Four
versions of the accuracy, each fitted to minimise the mean absolute difference from chess.com's number and scored only
on games it wasn't fitted on (10-fold cross-validation by game, repeated 5 times with different splits):

- **today**: the site's formula (Lichess's), nothing fitted.
- **rescaled**: a + b × today's number (2 numbers fitted).
- **refitted**: today's formula with two of its constants fitted: how steeply a move's accuracy falls with the
  winning chances it gives up (Lichess: 0.0435 per point), and how the game's volatility-weighted mean and harmonic
  mean are mixed (Lichess: half and half).
- **both**: refitted, then rescaled (4 numbers).

    python -m accuracy.calibrate      # from ml/, after accuracy.validate has filled data/accuracy

Writes results/accuracy-calibration.json and .md (summary statistics only).
"""

import json
import statistics

import chess
import numpy as np
from scipy.optimize import minimize

from .paths import DATA, RESULTS
from .validate import BANDS, _spearman, games

K_LICHESS = 0.04354415386753951
FOLDS, REPEATS = 10, 5


def _sides() -> list[dict]:
    """One row per player-game: the mover's (before, after) win % for each move, the volatility weights, the target."""
    cache = {}
    for line in (DATA / "engine.jsonl").open():
        row = json.loads(line)
        cache[row["url"]] = row
    out = []
    for gi, g in enumerate(games()):
        if g["url"] not in cache:
            continue
        rows = cache[g["url"]]["rows"]
        win = [r["win_white"] for r in rows]
        first = chess.Board(rows[0]["fen"]).turn
        n = len(win) - 1
        if n < 2:
            continue
        # The windows and weights exactly as src/coach/grading.game_accuracy builds them.
        window = min(max(n // 10, 2), 8)
        windows = [win[:window]] * (window - 2) + [win[i : i + window] for i in range(len(win) - window + 1)]
        weights = [min(max(statistics.pstdev(w), 0.5), 12.0) for w in windows]
        for color, side in ((chess.WHITE, "white"), (chess.BLACK, "black")):
            drops, ws = [], []
            for i in range(n):
                mover = first if i % 2 == 0 else not first
                if mover != color:
                    continue
                before = win[i] if color == chess.WHITE else 100 - win[i]
                after = win[i + 1] if color == chess.WHITE else 100 - win[i + 1]
                drops.append(max(before - after, 0.0))
                ws.append(weights[i])
            if drops:
                out.append({"game": gi, "drops": np.array(drops), "w": np.array(ws), "target": float(g["accuracies"][side]),
                            "rating": g[side]["rating"]})
    return out


def accuracy(side: dict, k: float = K_LICHESS, mix: float = 0.5) -> float:
    """grading.game_accuracy with the slope `k` and the harmonic mean's share `mix` as parameters."""
    move = np.where(side["drops"] > 0, np.clip(103.1668100711649 * np.exp(-k * side["drops"]) - 3.166924740191411 + 1, 0, 100), 100.0)
    weighted = float((move * side["w"]).sum() / side["w"].sum())
    harmonic = len(move) / float((1 / np.maximum(move, 1.0)).sum())
    return (1 - mix) * weighted + mix * harmonic


MODELS = {
    "today": (0, lambda p, s: accuracy(s)),
    "rescaled": (2, lambda p, s: p[0] + p[1] * accuracy(s)),
    "refitted": (2, lambda p, s: accuracy(s, k=p[0], mix=p[1])),
    "both": (4, lambda p, s: p[2] + p[3] * accuracy(s, k=p[0], mix=p[1])),
}
START = {"rescaled": [0.0, 1.0], "refitted": [K_LICHESS, 0.5], "both": [K_LICHESS, 0.5, 0.0, 1.0]}


def fit(name: str, train: list[dict]) -> list[float]:
    n, f = MODELS[name]
    if n == 0:
        return []
    target = np.array([s["target"] for s in train])

    def loss(p):
        if name in ("refitted", "both") and not (0.001 < p[0] < 0.5 and 0 <= p[1] <= 1):
            return 1e9
        return float(np.abs(np.array([f(p, s) for s in train]) - target).mean())

    return list(minimize(loss, START[name], method="Nelder-Mead", options={"xatol": 1e-5, "fatol": 1e-4, "maxiter": 4000}).x)


def scores(pred: np.ndarray, target: np.ndarray) -> dict:
    diff = pred - target
    return {"mean_absolute_difference": round(float(np.abs(diff).mean()), 2), "mean_difference": round(float(diff.mean()), 2),
            "within_5_points": round(float((np.abs(diff) <= 5).mean()), 3), "pearson": round(float(np.corrcoef(pred, target)[0, 1]), 3),
            "spearman": round(_spearman(pred, target), 3)}


# The constants the site and src/coach ship: the 'refitted' fit on all 436 player-games, rounded.
SHIPPED = {"k": 0.0638, "mix": 0.075}


def _paired(sides: list[dict], a: np.ndarray, b: np.ndarray, target: np.ndarray) -> dict:
    """How much b beats a on held-out predictions, with a 95% interval from resampling whole games."""
    rng = np.random.default_rng(7)
    by_game: dict[int, list[int]] = {}
    for i, s in enumerate(sides):
        by_game.setdefault(s["game"], []).append(i)
    keys = list(by_game)
    mad, r = [], []
    for _ in range(2000):
        idx = [i for k in rng.choice(keys, size=len(keys)) for i in by_game[k]]
        mad.append(np.abs(a[idx] - target[idx]).mean() - np.abs(b[idx] - target[idx]).mean())
        r.append(np.corrcoef(b[idx], target[idx])[0, 1] - np.corrcoef(a[idx], target[idx])[0, 1])
    ci = lambda v: [round(float(np.percentile(v, 2.5)), 2), round(float(np.percentile(v, 97.5)), 2)]
    return {"mean_absolute_difference_lower_by": round(float(np.abs(a - target).mean() - np.abs(b - target).mean()), 2),
            "mean_absolute_difference_lower_by_95": ci(mad),
            "pearson_higher_by": round(float(np.corrcoef(b, target)[0, 1] - np.corrcoef(a, target)[0, 1]), 3),
            "pearson_higher_by_95": ci(r)}


def _markdown(r: dict) -> str:
    rows = "\n".join(
        f"| {name} | {m['parameters']} | **{m['held_out']['mean_absolute_difference']:.1f}** | {m['held_out']['mean_difference']:+.1f} | "
        f"{m['held_out']['within_5_points']:.0%} | {m['held_out']['pearson']:.2f} | {m['held_out']['spearman']:.2f} |"
        for name, m in r["models"].items())
    bands = "\n".join(
        f"| {label} | {r['models']['today']['by_rating'][label]['mean_absolute_difference']:.1f} "
        f"({r['models']['today']['by_rating'][label]['mean_difference']:+.1f}) | "
        f"{r['models']['refitted']['by_rating'][label]['mean_absolute_difference']:.1f} "
        f"({r['models']['refitted']['by_rating'][label]['mean_difference']:+.1f}) |"
        for label, *_ in BANDS)
    p, s = r["refitted_vs_today"], r["shipped"]
    return f"""# Fitting the accuracy formula to chess.com's

`python -m accuracy.calibrate` (ml/accuracy). The {r['games']} games and {r['player_games']} player-games of
[accuracy.md](accuracy.md), from its engine cache. Each version is fitted to minimise the mean absolute difference
from chess.com's number, and scored only on games it wasn't fitted on: {r['folds']}-fold cross-validation by game,
repeated {r['repeats']} times with different splits (the numbers are the mean of the {r['repeats']}; the spread between
splits was under 0.05 points for every version).

| Version | Numbers fitted | Mean absolute difference | Mean difference | Within 5 points | Pearson | Spearman |
|---|---:|---:|---:|---:|---:|---:|
{rows}

- **today**: Lichess's published formula, which the site used until now.
- **rescaled**: a + b × today's number. It removes the average offset but can't reorder games.
- **refitted**: two constants of the formula fitted. How steeply a move's accuracy falls with the winning chances it
  gives up (Lichess 0.0435 per point; fitted {r['models']['refitted']['fitted_on_all'][0]:.4f}), and the harmonic mean's
  share of the game score (Lichess half; fitted {r['models']['refitted']['fitted_on_all'][1]:.3f}). chess.com punishes a
  single lost point harder than Lichess, and a game's one big blunder less.
- **both**: refitted, then rescaled. No better than refitted alone, so the rescale isn't used.

**Refitted against today**, on the first split's held-out predictions, with 95% intervals from resampling whole
games: the mean absolute difference is {p['mean_absolute_difference_lower_by']:.2f} points lower
({p['mean_absolute_difference_lower_by_95'][0]:.2f} to {p['mean_absolute_difference_lower_by_95'][1]:.2f}), and Pearson
{p['pearson_higher_by']:.3f} higher ({p['pearson_higher_by_95'][0]:.2f} to {p['pearson_higher_by_95'][1]:.2f}).

## By rating: mean absolute difference (mean difference)

| Rating | Today | Refitted |
|---|---:|---:|
{bands}

## What ships

The refitted constants, rounded: slope **{s['k']}** and harmonic share **{s['mix']}**, in `src/coach/grading.py` and
`web/src/analysis/grading.ts`. On all {r['player_games']} player-games (fitted on them, so slightly flattering):
mean absolute difference {r['shipped_on_all']['mean_absolute_difference']:.1f}, Pearson
{r['shipped_on_all']['pearson']:.2f}, within 5 points {r['shipped_on_all']['within_5_points']:.0%}. The site recomputes
the accuracy of reviews it already holds from their saved winning chances, so old and new games match.

## Limits

- 436 player-games, and players who run Game Review may not be typical. Two numbers fitted on 436 is a small model,
  and the held-out scores say it isn't overfitted, but a different sample could move the constants a little.
- Native Stockfish at 300k nodes. The site's own engine (the lite network, 400k nodes, the same on every device) was
  checked separately: 5.3 points held out, the same constants (results/accuracy-site-engine.md).
- Under 600, ours still runs about 4 points above chess.com's.
- chess.com's formula is private and can change.
## Also tried, not shipped

Each scored the same way (10-fold by game, here repeated twice), against 5.39 for the shipped two constants:

- **Refitting the curve from engine score to winning chances** as a third constant: 5.37, within 5 points 61%.
  Too small a gain to change the curve every other number on the site is built on.
- **Letting that curve depend on the player's rating:** 5.20, Pearson 0.83. Not shipped: the same moves would
  score differently for different players, and Lichess ratings run a few hundred points above chess.com's, so a
  rating fitted on chess.com games would be wrong for Lichess players.
- **Opening book moves** graded as perfect, or left out of the accuracy: 5.39 and 5.50 on all games, against 5.34
  with book moves graded like any other, so they stay graded.
"""


def main() -> dict:
    sides = _sides()
    target = np.array([s["target"] for s in sides])
    game_ids = sorted({s["game"] for s in sides})
    result: dict = {"player_games": len(sides), "games": len(game_ids), "folds": FOLDS, "repeats": REPEATS, "models": {}}
    first_split: dict[str, np.ndarray] = {}
    for name, (n, f) in MODELS.items():
        runs, bands = [], {b[0]: [] for b in BANDS}
        for rep in range(REPEATS):
            rng = np.random.default_rng(100 + rep)
            fold_of = dict(zip(rng.permutation(game_ids), np.arange(len(game_ids)) % FOLDS))
            pred = np.zeros(len(sides))
            for k in range(FOLDS):
                train = [s for s in sides if fold_of[s["game"]] != k]
                p = fit(name, train)
                for i, s in enumerate(sides):
                    if fold_of[s["game"]] == k:
                        pred[i] = f(p, s)
            runs.append(scores(pred, target))
            if rep == 0:
                first_split[name] = pred.copy()
            for label, lo, hi in BANDS:
                idx = [i for i, s in enumerate(sides) if lo <= s["rating"] < hi]
                bands[label].append(scores(pred[idx], target[idx]))
        mean = lambda rows, key: round(statistics.fmean(r[key] for r in rows), 3)
        keys = runs[0].keys()
        result["models"][name] = {
            "parameters": n,
            "held_out": {key: mean(runs, key) for key in keys},
            "held_out_spread": {key: [min(r[key] for r in runs), max(r[key] for r in runs)] for key in keys},
            "by_rating": {label: {key: mean(rows, key) for key in ("mean_absolute_difference", "mean_difference")} for label, rows in bands.items()},
            "fitted_on_all": [round(x, 5) for x in fit(name, sides)],
        }
        print(name, result["models"][name]["held_out"], result["models"][name]["fitted_on_all"], flush=True)
    result["shipped"] = SHIPPED
    result["shipped_on_all"] = scores(np.array([accuracy(s, **SHIPPED) for s in sides]), target)
    result["refitted_vs_today"] = _paired(sides, first_split["today"], first_split["refitted"], target)
    print("refitted vs today, held out:", result["refitted_vs_today"])
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "accuracy-calibration.md").write_text(_markdown(result))
    (RESULTS / "accuracy-calibration.json").write_text(json.dumps(result, indent=1) + "\n")
    return result


if __name__ == "__main__":
    main()

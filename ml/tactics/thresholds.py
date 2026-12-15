"""Thresholds for the themes the site names, tuned on real beginner blunders instead of puzzles.

The shipped thresholds were picked on the puzzle val split. Here each named theme's threshold is picked on the
September "val" half of the real games (the half that already decides what ships), to maximise F1 against Lichess's
tagger, and both sets are scored on the held-out blunders: the September "test" half plus November 2026. Nothing about
the held-out games is used to choose.

    uv run python -m tactics.thresholds      # from ml/, after `games` and `games-extra`

Writes results/thresholds.json and results/thresholds.md (counts and summary statistics only).
"""

import json

import chess
import numpy as np

from .games import DATA, NAMED, OUT, THEMES, _bootstrap_f1, half
from .report import RESULTS

MONTH = "2026-11"
GRID = np.round(np.arange(0.05, 0.951, 0.01), 2)
MIN_GAIN = 0.005  # F1 on the val half a new threshold must add before it replaces the puzzle one


def _markdown(r: dict) -> str:
    rows = []
    for t, e in r["themes"].items():
        o, n = e["held_out_old"], e["held_out_new"]
        change = f"{e['old']} → **{e['new']}**" if e["new"] != e["old"] else f"{e['old']} (kept)"
        gain = f"{e['f1_gain']:+.3f} ({e['f1_gain_90'][0]:+.3f} to {e['f1_gain_90'][1]:+.3f})" if e["new"] != e["old"] else "–"
        rows.append(f"| {t} | {e['site']} | {e['val_cases']} / {e['held_out_cases']} | {change} | {o['f1']:.2f} → {n['f1']:.2f} | "
                    f"{o['precision']:.2f} → {n['precision']:.2f} | {o['recall']:.2f} → {n['recall']:.2f} | {gain} |")
    table = "\n".join(rows)
    return f"""# Tactic thresholds tuned on real blunders

`python -m tactics.thresholds` (ml/tactics). The model's thresholds were first picked on the puzzle val split. Here
each theme the site names gets the threshold that maximises F1 against Lichess's tagger on the September **val** half
of the real beginner games ({r['val_blunders']:,} blunders), and replaces the puzzle one only if that gains at least
{MIN_GAIN} F1 there. Everything below is scored on the held-out blunders, which played no part in choosing: the
September test half plus November 2026, {r['held_out_blunders']:,} blunders from {r['held_out_games']:,} games. F1 is
for what the site shows (for forks and hanging pieces the rules' tag first, then the model's). The gain's interval is
90%, resampling whole games.

| Theme | Site shows | Cases (val / held out) | Threshold | F1 | Precision | Recall | F1 gain |
|---|---|---:|---|---|---|---|---|
{table}

Raising a threshold trades a little recall for precision: the site names these tactics less often and is wrong less
often when it does. Forks and hanging pieces gain nothing because the rules already name most of them.
"""


def _probs(examples: list[dict]) -> np.ndarray:
    from .export import WEB_MODELS, run
    from .planes import encode, model_line

    def planes_of(ex: dict) -> np.ndarray:
        board = chess.Board(ex["fen"])
        return encode(board, model_line(board, [chess.Move.from_uci(u) for u in ex["line"]]))

    out = []
    for i in range(0, len(examples), 4096):
        out.append(run(WEB_MODELS / "tactics.onnx", np.stack([planes_of(ex) for ex in examples[i : i + 4096]])))
    return np.concatenate(out)


def _f1(y: np.ndarray, pred: np.ndarray) -> tuple[float, float, float]:
    tp = int((y & pred).sum())
    p = tp / max(int(pred.sum()), 1)
    r = tp / max(int(y.sum()), 1)
    return p, r, 0.0 if tp == 0 else 2 * p * r / (p + r)


def main() -> dict:
    from .export import WEB_MODELS
    from .metrics import labels

    sept = [json.loads(line) for line in (OUT / "blunders.jsonl").open()]
    later = [json.loads(line) for line in (DATA / f"games-{MONTH}" / "blunders.jsonl").open()]
    examples = sept + later
    y = labels(examples).astype(bool)
    probs = _probs(examples)
    games = np.array([ex["game"] for ex in examples])
    val = np.array([i < len(sept) and half(ex["game"]) == "val" for i, ex in enumerate(examples)])
    held = ~val
    from multiprocessing import Pool

    from .metrics import from_sets
    from .rules import predict

    with Pool() as pool:
        rule = from_sets(pool.map(predict, examples, chunksize=200)).astype(bool)
    meta_path = WEB_MODELS / "tactics.json"
    meta = json.loads(meta_path.read_text())
    if "tuned_on_real" in meta:
        raise SystemExit("tactics.json holds the model tactics.finetune trained on these val mistakes; its thresholds "
                         "can't be picked on them. Run `tactics export` first to go back to the puzzle-trained model.")
    # The thresholds picked on puzzles, kept so this step can be run again after it has written its own.
    puzzle = meta.get("puzzle_thresholds", meta["thresholds"])
    chosen = list(puzzle)
    named = [t for t in meta["trusted"] if t in NAMED or t == "backRankMate"]
    result = {"val_blunders": int(val.sum()), "held_out_blunders": int(held.sum()), "held_out_games": len(set(games[held])),
              "themes": {}}
    for t in named:
        i = THEMES.index(t)
        old = puzzle[i]
        # What the site shows for this theme at threshold g: for forks and hanging pieces the rules' tag, with the
        # model's only where the rules found none (games._site); for the others the model's alone.
        if t in ("fork", "hangingPiece"):
            def shown(rows, g, i=i):
                return rule[rows, i] | (probs[rows, i] >= g)
        else:
            def shown(rows, g, i=i):
                return probs[rows, i] >= g
        f1s = [_f1(y[val, i], shown(val, g))[2] for g in GRID]
        best = float(GRID[int(np.argmax(f1s))])
        # Decided on the val half alone: a new threshold has to gain at least MIN_GAIN F1 there.
        val_gain = max(f1s) - _f1(y[val, i], shown(val, old))[2]
        new = best if val_gain >= MIN_GAIN else old
        chosen[i] = new
        entry = {"val_cases": int(y[val, i].sum()), "held_out_cases": int(y[held, i].sum()), "old": old, "best_on_val": best,
                 "val_gain": round(val_gain, 4), "new": new,
                 "site": "rules, then the model" if t in ("fork", "hangingPiece") else "the model"}
        for name, th in (("old", old), ("new", new)):
            pred = shown(held, th)
            p, r, f = _f1(y[held, i], pred)
            lo, hi = _bootstrap_f1(y[held, i].astype(np.uint8), pred.astype(np.uint8), games[held])
            entry[f"held_out_{name}"] = {"precision": round(p, 3), "recall": round(r, 3), "f1": round(f, 3), "f1_90": [lo, hi]}
        # The gain itself, resampling whole held-out games together for both thresholds.
        rng = np.random.default_rng(3)
        by_game: dict[str, list[int]] = {}
        for j in np.flatnonzero(held):
            by_game.setdefault(games[j], []).append(j)
        keys = list(by_game)
        gains = []
        for _ in range(1000):
            idx = np.array([j for k in rng.choice(len(keys), size=len(keys)) for j in by_game[keys[k]]])
            gains.append(_f1(y[idx, i], shown(idx, new))[2] - _f1(y[idx, i], shown(idx, old))[2])
        entry["f1_gain"] = round(entry["held_out_new"]["f1"] - entry["held_out_old"]["f1"], 3)
        entry["f1_gain_90"] = [round(float(np.percentile(gains, 5)), 3), round(float(np.percentile(gains, 95)), 3)]
        result["themes"][t] = entry
        print(t, entry, flush=True)
    meta["puzzle_thresholds"] = puzzle
    meta["thresholds"] = chosen
    meta_path.write_text(json.dumps(meta, indent=1) + "\n")
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "thresholds.json").write_text(json.dumps(result, indent=1) + "\n")
    (RESULTS / "thresholds.md").write_text(_markdown(result))
    return result


if __name__ == "__main__":
    main()

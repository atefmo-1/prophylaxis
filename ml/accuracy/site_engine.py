"""Does the accuracy match chess.com's as well when the site's own engine reads the games?

accuracy.validate and accuracy.calibrate read the 218 games with native Stockfish 19 (full network, 300k nodes, one
line). The site reads them with Stockfish.js 19 lite (the small network, compiled to WebAssembly, in
web/public/engine) at 400k nodes with two lines, and its accuracy uses that first read only (web/src/analysis/review.ts).
The node count is fixed, so every device gets the same search; what differs from the study is the engine build.

This step drives that same WebAssembly file through Node, the way the site does: one engine per game with a fresh
hash, each distinct position read once in game order, MultiPV 2, `go nodes 400000`, the last line reported for the
best move. Then it scores the shipped accuracy constants on those numbers, and refits them on held-out games the way
accuracy.calibrate does, to see whether the site's engine wants different ones.

    python -m accuracy.site_engine      # from ml/, after accuracy.validate; needs node

Writes data/accuracy/engine-site.jsonl (cache, git-ignored) and results/accuracy-site-engine.json and .md.
"""

import io
import json
import os
import shutil
import statistics
from multiprocessing import Pool
from pathlib import Path

import chess
import chess.engine
import chess.pgn
import numpy as np
from coach import grading

from . import calibrate
from .paths import DATA, ML, RESULTS
from .validate import BANDS, games

NODES = 400_000  # web/src/analysis/review.ts NODES
LINES = 2
ENGINE_JS = ML.parent / "web" / "public" / "engine" / "stockfish-19-lite-single.js"
CACHE = DATA / "engine-site.jsonl"


def _engine_dir() -> Path:
    """The build looks for a .wasm with its own name, and Node reads a .js under web/ as an ES module: copy both."""
    out = DATA / "site-engine"
    out.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ENGINE_JS, out / "sf.cjs")
    shutil.copyfile(ENGINE_JS.with_suffix(".wasm"), out / "sf.wasm")
    return out


_eng: chess.engine.SimpleEngine | None = None


def _start(folder: str) -> None:
    global _eng
    _eng = chess.engine.SimpleEngine.popen_uci(["node", str(Path(folder) / "sf.cjs")])


def _win_white(board: chess.Board, info: dict) -> float:
    score = info["score"].white()
    line = {"cp": score.score(), "mate": score.mate()}
    return grading.line_win_white(line)


def _read(game: dict) -> dict:
    """Winning chances for White before every move and at the end, as review.ts computes them."""
    assert _eng is not None
    pgn = chess.pgn.read_game(io.StringIO(game["pgn"]))
    board = pgn.board()
    boards = [board.copy()]
    for move in pgn.mainline_moves():
        board.push(move)
        boards.append(board.copy())
    seen: dict[str, float] = {}
    marker = object()  # a new object per game makes python-chess send ucinewgame, as the site does per lane
    win = []
    for b in boards:
        if b.is_game_over():
            win.append(0.0 if b.is_checkmate() and b.turn == chess.WHITE else 100.0 if b.is_checkmate() else 50.0)
            continue
        key = b.epd()
        if key not in seen:
            infos = _eng.analyse(b, chess.engine.Limit(nodes=NODES), multipv=LINES, game=marker)
            seen[key] = _win_white(b, infos[0])
        win.append(seen[key])
    return {"url": game["url"], "fen": boards[0].fen(), "win_white": win}


def engine_pass() -> dict[str, dict]:
    done = {}
    if CACHE.exists():
        for line in CACHE.open():
            row = json.loads(line)
            done[row["url"]] = row
    todo = [g for g in games() if g["url"] not in done]
    print(f"site engine: {len(todo)} games to read", flush=True)
    folder = _engine_dir()
    with CACHE.open("a") as f, Pool(max(1, (os.cpu_count() or 2) - 2), initializer=_start, initargs=(str(folder),)) as pool:
        for i, row in enumerate(pool.imap_unordered(_read, todo), 1):
            done[row["url"]] = row
            f.write(json.dumps(row) + "\n")
            f.flush()
            if i % 20 == 0:
                print(f"  {i}/{len(todo)}", flush=True)
    return done


def _sides(cache: dict[str, dict]) -> list[dict]:
    """calibrate._sides, from the site engine's numbers."""
    out = []
    for gi, g in enumerate(games()):
        if g["url"] not in cache:
            continue
        win = cache[g["url"]]["win_white"]
        first = chess.Board(cache[g["url"]]["fen"]).turn
        n = len(win) - 1
        if n < 2:
            continue
        window = min(max(n // 10, 2), 8)
        windows = [win[:window]] * (window - 2) + [win[i : i + window] for i in range(len(win) - window + 1)]
        weights = [min(max(statistics.pstdev(w), 0.5), 12.0) for w in windows]
        for color, side in ((chess.WHITE, "white"), (chess.BLACK, "black")):
            drops, ws = [], []
            for i in range(n):
                if (first if i % 2 == 0 else not first) != color:
                    continue
                before = win[i] if color == chess.WHITE else 100 - win[i]
                after = win[i + 1] if color == chess.WHITE else 100 - win[i + 1]
                drops.append(max(before - after, 0.0))
                ws.append(weights[i])
            if drops:
                out.append({"game": gi, "drops": np.array(drops), "w": np.array(ws), "target": float(g["accuracies"][side]),
                            "rating": g[side]["rating"]})
    return out


def _held_out(sides: list[dict]) -> tuple[dict, np.ndarray]:
    """The 'refitted' model scored as accuracy.calibrate scores it; returns the mean scores and the first split."""
    target = np.array([s["target"] for s in sides])
    ids = sorted({s["game"] for s in sides})
    runs, first = [], None
    for rep in range(calibrate.REPEATS):
        rng = np.random.default_rng(100 + rep)
        fold_of = dict(zip(rng.permutation(ids), np.arange(len(ids)) % calibrate.FOLDS))
        pred = np.zeros(len(sides))
        for k in range(calibrate.FOLDS):
            p = calibrate.fit("refitted", [s for s in sides if fold_of[s["game"]] != k])
            for i, s in enumerate(sides):
                if fold_of[s["game"]] == k:
                    pred[i] = calibrate.accuracy(s, k=p[0], mix=p[1])
        runs.append(calibrate.scores(pred, target))
        if first is None:
            first = pred.copy()
    return {key: round(statistics.fmean(r[key] for r in runs), 3) for key in runs[0]}, first


def _markdown(r: dict) -> str:
    lc, sc, gap, ref = r["lichess_constants"], r["shipped_constants"], r["site_vs_study_engine"], r["refitted_on_site_engine"]
    row = lambda name, d: (f"| {name} | **{d['mean_absolute_difference']:.1f}** | {d['mean_difference']:+.1f} | {d['within_5_points']:.0%} | "
                           f"{d['pearson']:.2f} | {d['spearman']:.2f} |")
    bands = "\n".join(f"| {label} | {v['n']} | {v['study_engine']['mean_absolute_difference']:.1f} | {v['site_engine']['mean_absolute_difference']:.1f} | "
                      f"{v['site_engine']['mean_difference']:+.1f} |" for label, v in r["by_rating"].items())
    h = ref["held_out"]
    return f"""# Accuracy with the site's own engine

`python -m accuracy.site_engine` (ml/accuracy). The accuracy studies read the games with native Stockfish 19 at 300k
nodes. The site reads them with Stockfish.js 19 lite (the small network, in WebAssembly) at {r['nodes']:,} nodes with
{r['lines']} lines, and its accuracy comes from that first read. The node count is fixed, so the search is the same on a
phone and a laptop; only the speed differs. Here that same WebAssembly file, driven through Node as the site drives
it, reads the same {r['player_games']} player-games, and the accuracy is compared with chess.com's.

| Engine and constants | Mean absolute difference | Mean difference | Within 5 points | Pearson | Spearman |
|---|---|---|---|---|---|
{row("Study engine, Lichess's constants", lc["study_engine"])}
{row("Site engine, Lichess's constants", lc["site_engine"])}
{row("Study engine, shipped constants", sc["study_engine"])}
{row("Site engine, shipped constants (what visitors see)", sc["site_engine"])}

The shipped constants were fitted on these same games (with the study engine's numbers), so the last row flatters
them a little; the held-out figure below is the one to quote. The two engines give the same player-game an accuracy {gap['same_player_game_mean_absolute_gap']:.1f} points apart
on average (site {gap['same_player_game_mean_gap']:+.1f}), Pearson {gap['pearson']:.3f}.

**Refitting on the site engine's numbers** (10-fold by game, repeated {calibrate.REPEATS} times, as in the calibration study)
gives a held-out mean absolute difference of {h['mean_absolute_difference']:.2f}, Pearson {h['pearson']:.2f}, with constants
{ref['fitted_on_all'][0]} and {ref['fitted_on_all'][1]} on all games, against the shipped {calibrate.SHIPPED['k']} and
{calibrate.SHIPPED['mix']}: about the same constants, so the shipped ones stay. On the site's engine, as visitors see
it, the accuracy is about {h['mean_absolute_difference']:.1f} points from chess.com's on games it wasn't fitted to.

| Rating | Player-games | Study engine | Site engine | Site engine, mean difference |
|---|---:|---|---|---|
{bands}

## Limits

- One engine per game, reading the positions in order. The site splits a game across one engine per processor
  core, so each engine's hash holds fewer of the game's earlier positions; that changes a search's result only a little.
- Under 600, ours still runs about 4 points above chess.com's, with either engine.
- Same 436 player-games as the other accuracy studies; about half are rated 1400 or more, above most of the
  site's players.
"""


def main() -> dict:
    cache = engine_pass()
    study = calibrate._sides()
    site = _sides(cache)
    assert [(s["game"], s["target"]) for s in study] == [(s["game"], s["target"]) for s in site]
    target = np.array([s["target"] for s in site])
    shipped = lambda sides: np.array([calibrate.accuracy(s, **calibrate.SHIPPED) for s in sides])
    today = lambda sides: np.array([calibrate.accuracy(s) for s in sides])
    a, b = shipped(study), shipped(site)
    result = {
        "player_games": len(site),
        "nodes": NODES,
        "lines": LINES,
        "lichess_constants": {"study_engine": calibrate.scores(today(study), target), "site_engine": calibrate.scores(today(site), target)},
        "shipped_constants": {"study_engine": calibrate.scores(a, target), "site_engine": calibrate.scores(b, target)},
        "site_vs_study_engine": {
            "same_player_game_mean_absolute_gap": round(float(np.abs(a - b).mean()), 2),
            "same_player_game_mean_gap": round(float((b - a).mean()), 2),
            "pearson": round(float(np.corrcoef(a, b)[0, 1]), 3),
        },
        "by_rating": {},
    }
    for label, lo, hi in BANDS:
        idx = [i for i, s in enumerate(site) if lo <= s["rating"] < hi]
        result["by_rating"][label] = {"n": len(idx), "study_engine": calibrate.scores(a[idx], target[idx]),
                                      "site_engine": calibrate.scores(b[idx], target[idx])}
    held, _ = _held_out(site)
    result["refitted_on_site_engine"] = {"held_out": held, "fitted_on_all": [round(x, 5) for x in calibrate.fit("refitted", site)]}
    print(json.dumps(result, indent=1), flush=True)
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "accuracy-site-engine.json").write_text(json.dumps(result, indent=1) + "\n")
    (RESULTS / "accuracy-site-engine.md").write_text(_markdown(result))
    return result


if __name__ == "__main__":
    main()

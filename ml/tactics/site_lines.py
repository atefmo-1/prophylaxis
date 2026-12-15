"""The line the site itself would hand the model, for every real mistake.

The labels came from a 1M-node line of native Stockfish. The site has Stockfish.js 19 lite at 400k nodes with two
lines, carried on when the line stops short (web/src/analysis/review.ts, NODES and extendLine). This runs that same
WebAssembly file through Node, as accuracy.site_engine does. One difference: each position is read on a fresh hash,
where the site reads a game's positions in order.

    python -m tactics.site_lines      # from ml/; needs node; about 36,000 searches; resumes

Writes data/finetune/site-lines.jsonl (id and line; git-ignored).
"""

import json
import os
from multiprocessing import Pool
from pathlib import Path

import chess
import chess.engine

from accuracy.site_engine import LINES, NODES, _engine_dir

from .fetch import DATA
from .games import OUT

CACHE = DATA / "finetune" / "site-lines.jsonl"
EXTEND_PLIES, EXTEND_NODES, EXTEND_ROUNDS = 12, NODES // 4, 4  # web/src/analysis/review.ts
SOURCES = [OUT / "blunders.jsonl", DATA / "games-2026-11" / "blunders.jsonl", DATA / "games-chesscom" / "blunders.jsonl",
           DATA / "games-chesscom" / "fresh-blunders.jsonl"]
_engine: chess.engine.SimpleEngine | None = None


def _start(folder: str) -> None:
    global _engine
    _engine = chess.engine.SimpleEngine.popen_uci(["node", str(Path(folder) / "sf.cjs")])


def _read(ex: dict) -> dict:
    marker = object()
    board = chess.Board(ex["fen"])
    pv = list(_engine.analyse(board, chess.engine.Limit(nodes=NODES), multipv=LINES, game=marker)[0].get("pv", []))
    for move in pv:
        board.push(move)
    for _ in range(EXTEND_ROUNDS):
        if not pv or len(pv) >= EXTEND_PLIES or board.is_game_over():
            break
        more = _engine.analyse(board, chess.engine.Limit(nodes=EXTEND_NODES), game=marker).get("pv", [])
        if not more:
            break
        for move in more:
            board.push(move)
        pv += more
    return {"id": ex["id"], "pv": [m.uci() for m in pv]}


def load() -> dict[str, list[str]]:
    return {row["id"]: row["pv"] for row in map(json.loads, CACHE.open())} if CACHE.exists() else {}


def main(workers: int = max(1, (os.cpu_count() or 2) - 2)) -> None:
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    examples = [json.loads(line) for path in SOURCES if path.exists() for line in path.open()]
    done = load()
    todo = [ex for ex in examples if ex["id"] not in done]
    print(f"{len(done)} lines read, {len(todo)} to go", flush=True)
    with CACHE.open("a") as f, Pool(workers, initializer=_start, initargs=(str(_engine_dir()),)) as pool:
        for i, row in enumerate(pool.imap_unordered(_read, todo, chunksize=4), 1):
            f.write(json.dumps(row, separators=(",", ":")) + "\n")
            if i % 1000 == 0:
                f.flush()
                print(f"  {i} / {len(todo)}", flush=True)


if __name__ == "__main__":
    main()

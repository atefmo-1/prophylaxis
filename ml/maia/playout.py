# SPDX-License-Identifier: AGPL-3.0
# Runs the Maia-3 model the site ships (CSSLab/maia3, AGPL-3.0); see LICENSES/AGPL-3.0.txt.
"""Does Maia-3 play won positions out the way chess.com beginners do?

"Win your won games" lets a player replay a game they were winning against Maia at their opponent's rating. That is only
good practice if Maia defends, and slips, about as well as the people did. So: from every game of the rating study
(ml/data/rating) where one side reached a clearly winning position, Maia plays both sides at the players' ratings, and how
often the winning side wins is compared with what the two people managed from the same positions.

Move choice: sampled from Maia's chances, with a temperature (1: as people choose; lower: more often the likeliest move).
The temperature is picked on half the games; the other half gives the numbers reported.

    python -m maia.playout      # from ml/; writes results/playout.json and results/playout.md (counts only)
"""

import io
import json
import random
import sys
from concurrent.futures import ThreadPoolExecutor

import chess
import chess.pgn
import numpy as np
import onnxruntime as ort

from .export import CHESSCOM_TO_MAIA, WEB
from .predict import ML

WINNING = 80.0  # chances, at two positions running, as on the site (web/src/lib/wins.ts)
FROM_PLY = 10
MAX_RATING = 1300
ROLLOUTS = 6
MAX_PLIES = 300
TEMPERATURES = [1.0, 0.8, 0.6, 0.4]
HISTORY = 8
ROLES = [chess.PAWN, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN, chess.KING]


def maia_rating(r: float) -> float:
    xs, ys = zip(*CHESSCOM_TO_MAIA)
    return float(np.interp(r, xs, ys)) if r <= xs[-1] else min(2600.0, r + ys[-1] - xs[-1])


def planes(board: chess.Board) -> np.ndarray:
    """64 squares by 12 channels, from the side to move (web/src/analysis/maia.ts encode)."""
    out = np.zeros((64, 12), np.float32)
    flip = 0 if board.turn else 56
    for k, role in enumerate(ROLES):
        for own in (True, False):
            for sq in board.pieces(role, board.turn == own):
                out[sq ^ flip, k + (0 if own else 6)] = 1
    return out


def index(move: chess.Move, black: bool) -> int:
    flip = 56 if black else 0
    a, b = move.from_square ^ flip, move.to_square ^ flip
    if move.promotion:
        return 4096 + ((a & 7) * 8 + (b & 7)) * 4 + [chess.QUEEN, chess.ROOK, chess.BISHOP, chess.KNIGHT].index(move.promotion)
    return a * 64 + b


def starts() -> list[dict]:
    games = {}
    for line in (ML / "data/rating/games.jsonl").open():
        g = json.loads(line)
        games[g["url"]] = g
    out = []
    for line in (ML / "data/rating/reviewed.jsonl").open():
        r = json.loads(line)
        g = games.get(r["url"])
        wins = r.get("win_white")
        if not g or not wins or g.get("rules") != "chess" or max(g["white"]["rating"], g["black"]["rating"]) > MAX_RATING:
            continue
        node = chess.pgn.read_game(io.StringIO(g["pgn"]))
        if "FEN" in node.headers:
            continue
        moves = [n.move for n in node.mainline()]
        for i in range(FROM_PLY, min(len(wins), len(moves)) - 1):
            pair = wins[i : i + 2]
            side = True if min(pair) >= WINNING else False if max(pair) <= 100 - WINNING else None
            if side is None:
                continue
            board = node.board()
            past = []
            for m in moves[: i + 2]:
                past.append(planes(board))
                board.push(m)
            if board.is_game_over():
                break
            codes = (g["white"]["result"], g["black"]["result"])
            mine, theirs = codes if side else codes[::-1]
            out.append({"fen": board.fen(), "past": past[-(HISTORY - 1) :], "side": side, "stack": board,
                        "white": g["white"]["rating"], "black": g["black"]["rating"],
                        "score": 1.0 if mine == "win" else 0.0 if theirs == "win" else 0.5,
                        "clock": "timeout" in codes or "abandoned" in codes or "timevsinsufficient" in codes})
            break
    return out


def play(session: ort.InferenceSession, pool: ThreadPoolExecutor, where: list[dict], temperature: float, seed: int) -> list[list[float | None]]:
    """Maia against itself, ROLLOUTS times from each position: the winning side's score, or None if it never ended."""
    rng = random.Random(seed)
    live = []
    scores: list[list[float | None]] = [[] for _ in where]
    for i, s in enumerate(where):
        for _ in range(ROLLOUTS):
            live.append({"i": i, "b": s["stack"].copy(), "h": list(s["past"]), "n": 0})
    while live:
        rest = []
        for x in live:
            end = x["b"].outcome(claim_draw=True)
            if end or x["n"] >= MAX_PLIES:
                won = None if not end else 0.5 if end.winner is None else float(end.winner == where[x["i"]]["side"])
                scores[x["i"]].append(won)
            else:
                rest.append(x)
        live = rest

        def step(part):
            tok = np.zeros((len(part), 64, HISTORY * 12), np.float32)
            me, them = np.zeros(len(part), np.float32), np.zeros(len(part), np.float32)
            for k, x in enumerate(part):
                now = planes(x["b"])
                boards = [*x["h"][-(HISTORY - 1) :], now]
                boards = [boards[0]] * (HISTORY - len(boards)) + boards
                tok[k] = np.concatenate(boards, axis=1)
                x["h"] = boards[1:]
                w, b = (maia_rating(where[x["i"]][c]) for c in ("white", "black"))
                me[k], them[k] = (w, b) if x["b"].turn else (b, w)
            return session.run(["logits_move"], {"tokens": tok, "elo_self": me, "elo_oppo": them})[0]

        parts = [live[k : k + 64] for k in range(0, len(live), 64)]
        for part, logits in zip(parts, pool.map(step, parts)):
            for x, l in zip(part, logits):
                legal = list(x["b"].legal_moves)
                v = np.array([l[index(m, not x["b"].turn)] for m in legal]) / temperature
                p = np.exp(v - v.max())
                x["b"].push(rng.choices(legal, p.tolist())[0])
                x["n"] += 1
    return scores


def summary(where: list[dict], scores: list[list[float | None]]) -> dict:
    """Only games people finished on the board: Maia has no clock to lose on."""
    keep = [k for k, s in enumerate(where) if not s["clock"]]
    people = np.array([where[k]["score"] for k in keep])
    maia = np.array([np.mean([0.5 if v is None else v for v in scores[k]]) for k in keep])
    rng = np.random.default_rng(1)
    picks = rng.integers(0, len(keep), (4000, len(keep)))
    gap = maia[picks].mean(1) - people[picks].mean(1)
    ends = [v for k in keep for v in scores[k]]
    return {"games": len(keep), "people": float(people.mean()), "maia": float(maia.mean()),
            "gap_90": [float(np.quantile(gap, q)) for q in (0.05, 0.95)],
            "maia_wins": ends.count(1.0) / len(ends), "maia_draws": ends.count(0.5) / len(ends), "maia_unfinished": ends.count(None) / len(ends),
            "people_wins": float((people == 1).mean()), "people_draws": float((people == 0.5).mean())}


def main() -> None:
    where = starts()
    tune, test = where[::2], where[1::2]
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
    session = ort.InferenceSession(str(WEB / "maia3.onnx"), options)
    print(f"{len(where)} positions, {sum(s['clock'] for s in where)} decided by the clock", flush=True)
    with ThreadPoolExecutor(8) as pool:
        tuned = {}
        for t in TEMPERATURES:
            tuned[t] = summary(tune, play(session, pool, tune, t, 1))
            print(t, tuned[t], flush=True)
        best = min(TEMPERATURES, key=lambda t: abs(tuned[t]["maia"] - tuned[t]["people"]))
        scores = play(session, pool, test, best, 2)
    result = {"positions": len(where), "by_clock": sum(s["clock"] for s in where), "rollouts": ROLLOUTS, "tune": tuned, "temperature": best, "test": summary(test, scores), "bands": {}}
    for name, lo, hi in (("Under 600", 0, 600), ("600 to 899", 600, 900), ("900 to 1300", 900, 1301)):
        at = [k for k, s in enumerate(test) if lo <= (s["white"] + s["black"]) / 2 < hi]
        result["bands"][name] = summary([test[k] for k in at], [scores[k] for k in at])
    print(json.dumps(result, indent=1))
    (ML / "results/playout.json").write_text(json.dumps(result, indent=1) + "\n")


if __name__ == "__main__":
    sys.exit(main())

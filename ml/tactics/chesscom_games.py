"""Thousands of chess.com beginner mistakes, to train on and to test on.

tactics.chesscom has 690 mistakes, too few to tell two models apart. The rating study (ml/rating) cached the monthly
archives of the random players it sampled and used a game or two of each. This takes more games from that cache, with no
new requests: rated rapid and blitz, both players rated 1300 or less, at most PER_PLAYER per sampled player. Each player
is in one half only, "train" or "test", opponents included: a training game with anyone from a test game is dropped. Games already used by tactics.chesscom are left out. Mistakes are found and
labelled exactly as in tactics.games. Usernames are used to split and never written.

    python -m tactics.chesscom_games            # from ml/; resumes; about 4 hours on 8 workers
    python -m tactics.chesscom_games fresh      # the test players' other games, for tactics.retest; as long again

Writes data/games-chesscom/ (git-ignored).
"""

import hashlib
import json
import random
import sys
from collections import defaultdict
from multiprocessing import Pool

from . import games
from .chesscom import _pgn, _scan
from .fetch import DATA

CACHE = DATA / "rating" / "cache"
OUT = DATA / "games-chesscom"
MAX_RATING = 1300
PER_PLAYER = 60
N_GAMES = 20_000
OWNER = "atefmo"  # the site's owner: none of their games are ever used


def half(player: str) -> str:
    return "train" if hashlib.blake2b(player.encode(), digest_size=1).digest()[0] < 154 else "test"  # 60 / 40


def apart(picked: list[dict]) -> list[dict]:
    """Without the training games that have a player, on either side, who is also in a test game."""
    tested = {name for r in picked if r["half"] == "test" for name in r["names"]}
    return [r for r in picked if r["half"] == "test" or not tested & r["names"]]


def select(n: int, per_player: int = PER_PLAYER) -> list[dict]:
    """n games in a fixed random order: {id, half, names, text}. `names` stays in memory."""
    used = {json.loads(line)["url"] for line in (DATA / "rating" / "games.jsonl").open()}
    by_player: dict[str, dict[str, dict]] = defaultdict(dict)
    for path in sorted(CACHE.glob("*.json")):
        body = json.loads(path.read_text())
        body = body.get("body", body) if isinstance(body, dict) else body
        rows = body.get("games") if isinstance(body, dict) else None
        if not rows:
            continue
        counts: dict[str, int] = defaultdict(int)
        for g in rows:
            for side in ("white", "black"):
                counts[g[side]["username"].lower()] += 1
        player = max(counts, key=lambda u: (counts[u], u))  # an archive is one player's month
        for g in rows:
            names = g["white"]["username"].lower(), g["black"]["username"].lower()
            if (g.get("rules") == "chess" and g.get("rated") and g["time_class"] in ("rapid", "blitz") and g.get("pgn")
                    and max(g["white"]["rating"], g["black"]["rating"]) <= MAX_RATING and g["url"] not in used
                    and not any(OWNER in name for name in names)):
                by_player[player][g["url"]] = g
    players = set(by_player)
    picked: dict[str, dict] = {}
    for player in sorted(by_player):
        rng = random.Random(player)
        urls = sorted(by_player[player])
        for url in rng.sample(urls, min(per_player, len(urls))):
            g = by_player[player][url]
            names = {g["white"]["username"].lower(), g["black"]["username"].lower()}
            if len({half(p) for p in names & players}) > 1:
                continue  # between a training and a test player
            picked[url] = {"id": url.rsplit("/", 1)[-1], "half": half(player), "names": names, "text": _pgn(g)}
    rows = apart([picked[u] for u in sorted(picked)])
    random.Random(7).shuffle(rows)
    return rows[:n]


def fresh() -> list[dict]:
    """The test players' games beyond the first PER_PLAYER, for tactics.retest: none scanned or scored before. The model is
    trained by now, so here it's the new game that goes if anyone in it was in a training game."""
    first = select(N_GAMES)
    seen = {r["id"] for r in first}
    trained_on = {name for r in first if r["half"] == "train" for name in r["names"]}
    return [r for r in select(10**9, 10**9) if r["half"] == "test" and r["id"] not in seen and not trained_on & r["names"]]


def main(rows: list[dict], prefix: str = "", workers: int = 8) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    cache = OUT / f"{prefix}scanned.jsonl"
    done = {r["game"]: r for r in map(json.loads, cache.open())} if cache.exists() else {}
    todo = [r for r in rows if r["id"] not in done]
    print(f"{len(rows)} games ({sum(r['half'] == 'test' for r in rows)} test), {len(todo)} to scan", flush=True)
    with cache.open("a") as f, Pool(workers, initializer=games._start) as pool:
        for i, (r, found) in enumerate(zip(todo, pool.imap(_scan, [r["text"] for r in todo], chunksize=2)), 1):
            done[r["id"]] = {"game": r["id"], "half": r["half"], "blunders": found}
            f.write(json.dumps(done[r["id"]], separators=(",", ":")) + "\n")
            if i % 250 == 0:
                f.flush()
                print(f"  {i} / {len(todo)}", flush=True)
    cook = games.tagger()
    with (OUT / f"{prefix}blunders.jsonl").open("w") as f:
        for r in rows:
            for ex in done[r["id"]]["blunders"]:
                f.write(json.dumps({**ex, "half": r["half"], "themes": games.label(cook, ex, ex["cp"])}, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    if sys.argv[1:] == ["fresh"]:
        main(fresh(), "fresh-")
    else:
        main(select(N_GAMES))

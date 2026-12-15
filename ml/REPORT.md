# Tactic classifier: report

PLAN.md §7.1. A model that looks at one of your mistakes and names the tactic behind it: a fork, a pin, a
skewer, a discovered attack, a hanging piece, a back-rank mate. It is measured against the hand-written rules
the site already used, first on Lichess puzzles and then on real beginner games. It is put in the browser only for
the themes where it beats the rules on both.

## What it is for

Stockfish says how much a move cost; the rules said why only for a few kinds of mistake, and filed the rest as
"you lost material" or "you missed a winning tactic". Those generic tags don't teach anything. The model names
them, and every name feeds the rest of the site:

- **Habits.** "Walking into pins: 3 of your last 10 games" becomes a ranked habit, with its own advice, and counts
  towards the piece-safety and spotting-tactics skills.
- **The board.** In a review, arrows show the tactic on your own board: the forking piece and both targets, or the
  pinning bishop through your knight to your king.
- **Practice.** Each habit links to Lichess puzzles of that tactic, at your level, getting harder as you solve them.
  The loop is: a review names your mistake, the Habits page counts how often you make it, and the puzzles train it.

## Result

| | Rules | LightGBM | CNN v1 | **CNN v2 (shipped)** |
|---|---:|---:|---:|---:|
| Input | engine line | position + move (84 features) | position + move (32 planes) | position + move + engine line (96 planes) |
| Puzzle test, macro F1 over 15 themes | 0.268 | 0.800 | 0.806 | **0.914** |
| Real beginner games, pin / discovered attack / skewer / trapped piece F1 | 0 / 0 / 0 / 0 | – | 0.65 / 0.69 / 0.56 / 0.64 | **0.81 / 0.89 / 0.83 / 0.78** |
| Real beginner games, fork F1 | 0.81 | – | 0.82 | **0.91** |

- **The shipped model:** a 915k-parameter ResNet, 0.98 MB as int8 ONNX. It runs in the browser in onnxruntime-web.
- **A check by a person** (46 real blunders, answered by the owner with some help from Claude) agrees with the
  model and the tagger when they agree (16 of 18). It accepts about half the extra tactics only the model sees,
  which puts the share of the model's names a person would accept at about 83%. Pin and trapped piece looked
  weakest.
- **Since December 15, 2026 the site runs this model trained a little more on real mistakes, with three exact rules
  beside it** (below, "chess.com mistakes and three exact rules"): puzzle macro F1 0.913, and better names on the lines the
  site really has. The table above is the puzzle-trained model on the deeper labelling lines.
- **Where the rules still win:** mate-in-2 (puzzles 0.998 against 0.991; real games 1.00 against 0.90). The site
  keeps the rules for mates.
- **What changed from v1 to v2:** the model now also sees the next moves of the engine's line, which the site has
  anyway, and it trained on all 4.8M eligible puzzles instead of 40% of them.
- **Data:** Lichess puzzles and games (CC0), public chess.com games (kept out of git; only counts and scores are
  committed), and the site's synthetic sample player. None of the owner's games were used.

## Reproduce

Needs [uv](https://docs.astral.sh/uv/), Stockfish, Node 22+ and `npm --prefix web install`.

```bash
cd ml
uv sync
uv run tactics all     # every step below, in order, each in its own process
uv run pytest
```

| Step | Does | Time (M5 MacBook) |
|---|---|---|
| `fetch` | downloads the Lichess puzzle database (293 MB) | 1 min |
| `data` | builds the train/val/test split | 3 min |
| `rules` | scores the Python and TypeScript rules | 1 min |
| `encode` | handcrafted features and bit-packed board planes | 20 min |
| `lgbm` | LightGBM, one booster per theme | 35 min |
| `cnn` | the CNN on the GPU (MPS): 6 epochs of 507–542 s each in the logged run | 55 min |
| `export` | int8 ONNX into `web/public/models/` | 2 min |
| `web` | scores the model as the browser runs it | 20 min |
| `fixtures`, `report`, `analysis` | parity fixtures, `results/metrics.md`, `results/analysis.json` | 5 min |
| `dedup` | test puzzles whose position is also in train or val, and the scores without them | 1 min |
| `games`, `blunders` | 10,000 real games; Stockfish finds the blunders | 3 h on 7 cores |
| `real` | scores the real blunders and decides what ships | 3 min |
| `siteline` | the test half again, with the line the site's shallower search gives | 6 min |
| `games-extra 2026-11 25000 8` | 25,000 November games; Stockfish finds the blunders (report only) | 4 h 40 min on 8 workers |
| `real-extra 2026-11` | scores the September test half plus November, with intervals | 5 min |
| `python -m tactics.thresholds` | picks the named themes' thresholds on the September val half and scores them on the 30,943 held-out blunders; writes them into tactics.json | 6 min |
| `python -m tactics.site_lines` | reads every real mistake, from both sites, with the site's own engine file (needs node) | 40 min for the first 36,106, on 8 workers |
| `python -m tactics.finetune cv`, `final`, `checks`, `ship`, `report` | trains the model on the September val half too, scores it once on the held-out mistakes, and ships it if it passes its rule | 15 min |
| `python -m tactics.chesscom_games`, then `... fresh` | chess.com games from the rating study's players, split by player; Stockfish finds the mistakes. `fresh` takes the test players' unused games | 3 h 30 min each on 8 workers |
| `python -m tactics.combine cv`, `final`, `report` | trains on both sites' mistakes, adds the exact rules, and scores it once (this round did not ship) | 1 h |
| `python -m tactics.retest tighten`, `test`, `ship`, `report` | stricter cut-offs for discovered attacks, scored once on the fresh games; ships if all four conditions pass | 10 min |
| `bundle` | practice puzzles into `web/public/puzzles/` | 1 min |

- **Resuming.** Each step reads the previous one's output from `ml/data/` (ignored by git), so any step can be
  re-run alone. The Stockfish scan caches every game, so an interrupted run resumes.
- **Seeds** are fixed.
- **OpenMP on macOS.** LightGBM's macOS wheel links against Homebrew's OpenMP; without it, `tactics/gbm.py` re-runs
  itself with the copy scikit-learn ships.
- **What gets committed:** the code; the shipped model and its `tactics.json`; the practice puzzles; the summary
  numbers in `ml/results/`; and a small encoder fixture.

## Data

- **Source:** the [Lichess puzzle database](https://database.lichess.org/#puzzles), downloaded 2026-10-24:
  6,157,341 puzzles.
- **Filter:** puzzle rating ≤ 2000 (beginner to intermediate), at least 20 plays, popularity ≥ 0. That leaves
  **4,806,250 puzzles**, all of them used.
- **Example:** a puzzle's FEN is the position *before* the opponent's move. Its first move is that opponent's
  mistake. Each example is the position after that move, plus the solution, plus the puzzle's themes.
- **Themes (15):** mateIn1, mateIn2, fork, pin, discoveredAttack, deflection, hangingPiece, attraction,
  backRankMate, promotion, skewer, trappedPiece, capturingDefender, doubleCheck, smotheredMate. 25% of puzzles have
  none of them and stay in as all-negative examples.
- **Split:** 80 / 10 / 10, **grouped by source game** (all puzzles from one game land in the same split) and
  **stratified by theme** (each game is stratified by the rarest theme among its puzzles). That gives 3,845,004 /
  480,626 / 480,620 puzzles, with every theme's share within 0.05 points across splits (`tests/test_dataset.py`).
- **Duplicate positions** (`uv run tactics dedup`, `results/dedup.md`). Grouping by game keeps a game out of two splits,
  but two games can reach the same position after the same mistake, like a common opening trap. 4,433 test puzzles
  (0.9%) have a position that is also in train or val (same board, side to move, castling and en passant); 3,282 of
  them are the same puzzle, solution and all. Scored without them, at the same thresholds, the shipped model's macro
  F1 is 0.914 on the other 476,187 (0.91406, against 0.91434 on all 480,620); LightGBM goes from 0.800 to 0.799 and
  the rules stay at 0.268. No theme moves by more than 0.002 (trapped piece, 0.790 to 0.789), so the split was kept and nothing was retrained. The
  model does better on the seen positions (0.964), but they are too few to move the total.

## The approaches

### Rules: the baseline

These are `src/coach/motifs.py` and its TypeScript port, `web/src/analysis/motifs.ts`. A puzzle goes through
`motifs.detect` exactly as a blunder does in a game: the opponent's first move is the mistake, and the solution
plays the part of the engine's reply. Tags map to themes (`hanging_piece` → hangingPiece, and so on), and the rules
can name 5 of the 15. On all 480,620 test puzzles, **the Python and TypeScript rules agree on every one.**

**A bug the baseline found.** The back-rank rule's docstring said the king is "boxed in by its own pawns", but its
code never checked it. Its precision against Lichess was 0.28. It now requires every square in front of the king to
hold one of its own pieces, with tests, which raises its F1 from 0.43 to 0.78. Almost all the false positives left
are mates where a boxing piece is also attacked; Lichess's labels exclude that case, and the site's text doesn't.

### LightGBM on 84 handcrafted features

What a coach looks at, computed with python-chess (`tactics/features.py`):
- material and the move itself;
- whether the captured piece was loose and what it defended;
- the safety of the moved piece and what it now attacks;
- discovered attacks, pin- and skewer-shaped lines, x-rays, pinned pieces;
- loose material before and after the move, and trapped pieces;
- both kings' escape squares and back ranks, replies, and pawns about to promote.

There is one booster per theme. The top features by gain are the ones you would hope for (fork: `hits_winnable`,
`hits_king`; pin: `their_pinned_after`, `pin_lines`; hangingPiece: `captured_loose`).

### CNN v1: the position and the move

32 planes of 8×8, seen from the side to move: pieces before and after the move, the from-square and to-square,
both sides' attack counts before and after, and whether the move gives check or mate. The network is a ResNet with
6 residual blocks of 64 channels and a head that keeps the board layout. It was trained on 40% of the puzzles. This
is the model the previous version of this report shipped.

### CNN v2: the position, the move and the engine line (shipped)

Lichess's labeller reads the whole solution. A skewer or a mate-in-2 is often only clear one or two moves after
the key move. So v2 adds 16 planes for each of the **next 4 moves of the line**: the pieces after it, its from- and
to-squares, a "move present" plane and a "checkmate" plane. That makes 96 planes in all (`tactics/planes.py`).

- **Which line.** The line is cut where the tactic is over: at mate, or at the first move after which the side to
  move is at least 2 points up and still is after the reply. Where the line has no such point, only the first move
  is used. Training puzzles, the site and the real-game evaluation all cut lines the same way. The TypeScript port
  in `web/src/analysis/planes.ts` is identical on all 114 fixture positions.
- **Network:** 8 residual blocks of 64 channels. Trained on all 3.8M training puzzles for 6 epochs (9 minutes each
  on MPS), with left–right mirroring. The planes are stored bit-packed, about 1 KB per example.
- **Thresholds:** per theme, chosen to maximise F1 on the validation split. The test split is scored once.

## Results on puzzles (test split, 480,620 puzzles)

| Theme | Test n | Rules | LightGBM | CNN v2 | CNN v2 int8 (P / R) | In the browser |
|---|---:|---:|---:|---:|---:|---:|
| mateIn1 | 87,720 | 0.998 | 0.998 | 0.998 | 0.998 (1.00 / 1.00) | 0.998 |
| mateIn2 | 77,620 | **0.998** | 0.859 | 0.992 | 0.991 (0.99 / 0.99) | 0.991 |
| fork | 66,332 | 0.685 | 0.875 | **0.956** | 0.955 (0.97 / 0.94) | 0.955 |
| pin | 26,296 | 0 | 0.776 | **0.835** | 0.834 (0.90 / 0.78) | 0.834 |
| discoveredAttack | 24,733 | 0 | 0.797 | **0.930** | 0.930 (0.96 / 0.91) | 0.930 |
| deflection | 20,218 | 0 | 0.610 | **0.898** | 0.898 (0.93 / 0.87) | 0.898 |
| hangingPiece | 18,137 | 0.557 | **0.876** | 0.856 | 0.855 (0.82 / 0.90) | 0.855 |
| attraction | 16,276 | 0 | 0.802 | **0.921** | 0.921 (0.95 / 0.90) | 0.921 |
| backRankMate | 19,973 | 0.780 | 0.900 | **0.988** | 0.988 (0.99 / 0.99) | 0.988 |
| promotion | 11,080 | 0 | 0.698 | **0.906** | 0.906 (0.94 / 0.87) | 0.906 |
| skewer | 11,549 | 0 | 0.698 | **0.938** | 0.938 (0.96 / 0.92) | 0.938 |
| trappedPiece | 5,210 | 0 | 0.706 | **0.790** | 0.790 (0.78 / 0.80) | 0.790 |
| capturingDefender | 3,161 | 0 | 0.568 | **0.796** | 0.791 (0.84 / 0.75) | 0.791 |
| doubleCheck | 2,412 | 0 | 0.869 | **0.928** | 0.929 (0.97 / 0.89) | 0.929 |
| smotheredMate | 2,406 | 0 | 0.972 | **0.991** | 0.991 (0.99 / 0.99) | 0.991 |
| **Macro F1, all 15** | | 0.268 | 0.800 | 0.915 | 0.914 | 0.914 |
| **Macro F1, the 5 the rules can name** | | 0.804 | 0.901 | 0.958 | 0.958 | 0.958 |

`uv run tactics report` regenerates this table as `results/metrics.md`.

- **The int8 model loses at most 0.005 F1** on any theme to the full-precision one.
- **In the browser** means the same file run the way the site runs it: TypeScript planes and onnxruntime-web on
  WebAssembly. It makes **0 of 7,209,300 theme decisions** differently from Python's onnxruntime.
- **CNN v1 can't be shown in this table,** because it was trained on a different 40% sample, and some of this test
  split was in its training data. On its own 192,067-puzzle test split it scored 0.807 macro F1, against 0.791 for
  LightGBM. The fair comparison with v2 is on real games, below, which neither model saw.
- **Where LightGBM still wins:** hangingPiece. One handcrafted feature, "the captured piece was undefended", carries
  almost all of that theme.

**By puzzle rating** (rules → v2, test split): the model is best on the easiest puzzles, which are the closest to
what beginners meet.

| Rating | Puzzles | fork | hangingPiece | backRankMate | pin | skewer | Macro F1 |
|---|---:|---|---|---|---|---|---:|
| < 1000 | 137,592 | 0.85 → 0.99 | 0.32 → 0.85 | 0.80 → 0.99 | 0 → 0.92 | 0 → 0.98 | 0.935 |
| 1000–1399 | 154,200 | 0.70 → 0.97 | 0.60 → 0.87 | 0.76 → 0.98 | 0 → 0.89 | 0 → 0.96 | 0.935 |
| 1400–2000 | 188,828 | 0.51 → 0.91 | 0.64 → 0.85 | 0.62 → 0.94 | 0 → 0.79 | 0 → 0.88 | 0.884 |

## Results on real beginner games

Puzzles are curated. To check that the model works on the mistakes beginners actually make, it was also scored on
real games (`tactics/games.py`; `results/games.md`, `results/games.json`).

- **Games:** the first 10,000 games in the September 2026 Lichess database that are rated rapid, between two
  players rated 1300 or less, and ended normally or on time. Any game that produced a training puzzle was dropped
  first. That is roughly chess.com 600–1000; the blunders' games average 1011.
- **Blunders:** Stockfish 19 read every position at 50,000 nodes. A blunder loses at least 20 points of winning
  chances and leaves the opponent at 70% or better. Each one then got a 1M-node search with two lines, and was kept
  only if the best punishment beats the second best by 15 points, and its line wins material or mates within 7
  plies. Lichess builds its puzzles the same way. That gives **10,324 blunders from 6,181 games**. 59% are punished
  in a single move, mostly by taking a free piece.
- **Labels:** Lichess's own puzzle tagger (`cook.py` from lichess-puzzler, AGPL). It is downloaded at a pinned commit
  (the last one before a 2026-10-23 change to how forks are tagged), checked against pinned hashes, and never
  committed. On 5,000 of our test puzzles it gives back the database's themes in all but 1 of 4,107 cases, so these
  labels mean what the training labels meant.
- **Two halves, split by game.** The *val* half (5,163 blunders) decides which themes the site may use. The *test*
  half (5,161 blunders, 3,090 games) is only reported.

**Test half** (F1 with a 90% interval from resampling whole games):

| Theme | Blunders | Rules | CNN v1 | CNN v2 (P / R) | What the site shows |
|---|---:|---:|---:|---:|---:|
| hangingPiece | 1,894 | 0.86 (0.84–0.87) | 0.93 | 0.93 (0.97 / 0.89) | 0.86 (0.85–0.87) |
| fork | 582 | 0.81 (0.79–0.83) | 0.82 | **0.91** (0.87 / 0.95) | 0.87 (0.85–0.88) |
| mateIn1 | 277 | 1.00 | 1.00 | 1.00 | 1.00 |
| pin | 214 | 0 | 0.65 | **0.81** (0.84 / 0.78) | 0.81 (0.77–0.84) |
| trappedPiece | 197 | 0 | 0.64 | **0.78** (0.79 / 0.77) | 0.78 (0.73–0.81) |
| discoveredAttack | 152 | 0 | 0.69 | **0.89** (0.90 / 0.87) | 0.89 (0.85–0.92) |
| mateIn2 | 86 | **1.00** | 0.75 | 0.90 (0.82 / 1.00) | 1.00 |
| promotion | 60 | 0 | 0.68 | 0.95 (0.95 / 0.95) | not shown |
| deflection | 57 | 0 | 0.52 | 0.86 (0.89 / 0.84) | not shown |
| skewer | 53 | 0 | 0.56 | **0.83** (0.78 / 0.89) | 0.83 (0.76–0.89) |
| backRankMate | 29 | 0.74 (0.64–0.83) | 0.95 | 0.92 (0.85 / 1.00) | 0.92 (0.86–0.97) |
| attraction | 24 | 0 | 0.38 | 0.79 (0.72 / 0.88) | not shown |
| capturingDefender | 23 | 0 | 0.39 | 0.67 (0.61 / 0.74) | not shown |

The CNN v1 column is the previous shipped model, run once on the same blunders.

- **The line input is what made the difference on real games.** From v1 to v2: pin 0.65 → 0.81, discovered attack
  0.69 → 0.89, skewer 0.56 → 0.83, trapped piece 0.64 → 0.78, fork 0.82 → 0.91. v1's skewers were wrong about
  half the time, and the site stopped naming them; v2's pass the bar.
- **Back-rank mate dips slightly** (0.95 → 0.92), on 29 cases; the intervals overlap.
- **Real games are a little harder than puzzles** for the same model (pin 0.83 → 0.81, trapped piece 0.79 → 0.78,
  fork 0.96 → 0.91), but not by much.
- **The rules stay perfect on mates.**
- **When there's nothing to name:** on the 1,712 test-half blunders with none of the 15 themes, the model names one
  for 9.9% of them. On puzzles with none, it does so for 6.5% (v1: 16.6%; the rules: 9.7%).

**With the line the site would actually have** (`siteline` step, `results/games-site-lines.json`). The labels above
come from a 1M-node line, and the model was given that same line. In the site, the model gets the line from the
site's own 400,000-node search instead. So each test-half blunder was searched again at that depth, in a separate
search, and the model was given that line while the labels stayed the same. (The site runs Stockfish 19 *Lite* in
the browser; this used full Stockfish 19 at the same node count and number of lines, which is close but not
identical.)

| Theme | With the labelling line | With the site's line (P / R) |
|---|---:|---:|
| fork | 0.91 | 0.89 (0.88 / 0.91) |
| hangingPiece | 0.93 | 0.93 (0.97 / 0.89) |
| pin | 0.81 | 0.79 (0.85 / 0.73) |
| discoveredAttack | 0.89 | 0.84 (0.85 / 0.83) |
| skewer | 0.83 | 0.75 (0.73 / 0.77) |
| trappedPiece | 0.78 | 0.73 (0.80 / 0.67) |
| backRankMate | 0.92 | 0.92 (0.85 / 1.00) |

The shallower search starts with the same move every time, but its line often differs after that. The model loses
0 to 8 points of F1, mostly in recall. Every theme the site shows keeps a precision of 0.73 or more, so a name the
site shows is still right about three times in four or better.

**A second, larger test set from November** (`games-extra` and `real-extra` steps; `results/games-extra.md`,
`results/games-extra.json`). The test half has only 53 skewers, 152 discovered attacks and 197 trapped pieces, too
few for tight intervals. So 25,000 more games were scanned the same way, from the November 2026 Lichess database
(the first 25,000 of 443,174 that pass the same filter). Every one was played after the puzzles were downloaded
(2026-10-24), so none can be a training puzzle. That gives **25,782 more blunders from 15,503 games**. Pooled with the
September test half: **30,943 blunders from 18,593 games**. This set is only reported; what the site names was
still decided on the September val half, and nothing shipped changed.

| Theme | Blunders: Sept test → pooled | CNN v2, Sept test | CNN v2, November only | CNN v2, pooled (P / R) |
|---|---:|---:|---:|---:|
| skewer | 53 → **311** | 0.83 (0.76–0.89) | 0.82 (0.79–0.85) | **0.82 (0.80–0.85)** (0.74 / 0.92) |
| discoveredAttack | 152 → **937** | 0.89 (0.85–0.92) | 0.89 (0.88–0.91) | **0.89 (0.88–0.90)** (0.89 / 0.90) |
| trappedPiece | 197 → **1,070** | 0.78 (0.73–0.81) | 0.76 (0.74–0.78) | **0.77 (0.75–0.78)** (0.79 / 0.74) |
| pin | 214 → 1,347 | 0.81 (0.77–0.84) | 0.81 (0.79–0.82) | 0.81 (0.79–0.82) (0.85 / 0.77) |
| fork | 582 → 3,721 | 0.91 (0.89–0.92) | 0.91 (0.90–0.91) | 0.91 (0.90–0.91) (0.87 / 0.95) |
| backRankMate | 29 → 182 | 0.92 (0.86–0.97) | 0.92 (0.89–0.95) | 0.92 (0.90–0.95) (0.86 / 1.00) |

- **The September numbers hold.** On games the model and the ship decisions never saw, each of these six lands within 2
  points of its September test score, and each pooled interval is at most 5 points wide (skewer's was 13).
- **The rules still score 0 on all four** of skewer, discovered attack, trapped piece and pin; on fork they score
  0.83 (0.82–0.83) pooled, against the model's 0.91.
- **Skewer is the weakest on precision** (0.74): the model calls some lines a skewer that the tagger doesn't. Trapped
  piece is the weakest overall (0.77), mostly on recall.
- **When there's nothing to name:** on the 10,194 pooled blunders with none of the 15 themes, the model names one
  for 9.3% of them (September test half: 9.9%).
- **The full table**, all 15 themes with the rules and the site columns, is in `results/games-extra.md`. These use
  the same 1M-node labelling line as the test half above; the site's-line check was run on the September test half
  only.

**What ships**, decided on the val half (`real` step). A theme the model beat the rules on in the puzzle test must
also beat them on real blunders, with **precision of at least 0.6, on at least 20 cases**:

- **Shipped**, with val-half F1 (rules' F1 in brackets where they can name it) and precision:
  - fork 0.93 (0.81), 0.89
  - hangingPiece 0.92 (0.85), 0.98
  - pin 0.83, 0.83
  - discoveredAttack 0.86, 0.87
  - skewer 0.82, 0.76
  - trappedPiece 0.74, 0.78
  - backRankMate 0.87 (0.71), 0.77
  - deflection 0.88, 0.86
  - promotion 0.85, 0.88
  - capturingDefender 0.75, 0.70

  The site named the first seven; the last three it doesn't show. Pin was later taken off the list by the check
  by a person below, so the site now names six.
- **Not shipped:** attraction, doubleCheck, smotheredMate, each with fewer than 20 real cases to judge them on.

**Thresholds tuned on real blunders** (`python -m tactics.thresholds`; `results/thresholds.md`). The thresholds
above were picked on puzzles. Picking each named theme's threshold on the September val half instead, and keeping
the new one only where it adds at least 0.005 F1 there, changes three. On the 30,943 held-out blunders (September
test half plus November, never used to choose), with 90% intervals for the gain from resampling whole games:

- **skewer** 0.34 → 0.67: F1 0.82 → **0.88** (+0.043 to +0.082), precision 0.74 → 0.88
- **backRankMate** 0.34 → 0.94: F1 0.92 → **0.96** (+0.024 to +0.056), precision 0.86 → 0.93
- **discoveredAttack** 0.40 → 0.71: F1 0.89 → **0.91** (+0.006 to +0.025), precision 0.89 → 0.96
- **kept:** fork and hangingPiece (the rules name most of them, so what the site shows doesn't move) and
  trappedPiece (its puzzle threshold was already the best on val, F1 0.77).

The site used these from December 13, 2026, until the model below replaced them a day later. The other results in this
section, `results/games-extra.md` included, were measured with the puzzle thresholds.

**Trained on real mistakes too** (`python -m tactics.finetune`; `results/finetune.md`). Real mistakes aren't like
puzzles: 35% are hanging pieces against 4% of the puzzles, and 3.2% trapped pieces against 1.1%. So the model
the site ran on December 14 trained a little more on the 5,163 September val mistakes, mixed with puzzles, with the recipe and thresholds chosen by
cross-validation inside them.

- **A first version was dropped.** Trained and scored on the 1M-node labelling lines it passed its rule, but at the
  site's node count the gain was gone and hanging pieces got worse.
- **The version that ships** trains on the labelling line and on the line from the site's own engine file, and is
  scored on the latter. On the 30,943 held-out mistakes the mean F1 of the six named themes goes 0.843 → **0.852**
  (95% interval for the gain 0.004 to 0.015): fork 0.859 → 0.878, skewer 0.816 → 0.834, trappedPiece 0.716 → 0.735.
  The other three don't move clearly. Puzzle macro F1 goes 0.914 → 0.909.
- **The site's lines cost more than the training gains.** The puzzle-trained model's mean F1 is 0.875 on the labelling
  lines and 0.843 on the site's.

**chess.com mistakes and three exact rules** (`python -m tactics.combine` and `tactics.retest`; `results/combine.md`,
`results/retest.md`). That round left three limits: only 690 chess.com mistakes to check on, a lower puzzle score, and
trapped pieces at F1 0.735. So the next model trained on 16,501 real mistakes, 11,338 of them from chess.com; it keeps 80%
of the change that training made to the weights, which holds the puzzle score; and a trapped piece, a skewer and a
discovered attack are also read off the engine's line by exact rules (`line_rules.py`, the same in the browser).

- **The first try failed.** It had to pass four conditions fixed in advance, and on 7,704 chess.com mistakes its discovered
  attacks lost 0.039 precision, where 0.03 was the limit. It did not ship.
- **The second try passed all four.** The only change was stricter cut-offs for discovered attacks, picked on the training
  mistakes. On 17,654 mistakes from chess.com games not looked at before, with no one from a training game, the mean F1 of
  the six named themes goes 0.852 → **0.885** (95% interval for the gain 0.026 to 0.040): trappedPiece 0.729 → 0.850,
  skewer 0.843 → 0.882, discoveredAttack 0.818 → 0.846. Fork and hangingPiece stay level. Without the positions shared with
  training the mean goes 0.851 → 0.883, and all four conditions still pass.
- **On the 30,943 Lichess mistakes** it goes 0.852 → 0.884, but those have now been used in four rounds.
- **Puzzle macro F1** goes 0.909 → 0.913, against 0.914 before any training on real mistakes.

### On chess.com beginners

The site is for chess.com players, many rated well under the 1300 Lichess cutoff above. So the same blunder search
and labels were run on chess.com games (`uv run tactics chesscom`; `results/chesscom.md`, `results/chesscom.json`):
the 670 random public games collected for the rating study (one game per random player, kept out of git; only the
numbers are committed). That gives **690 blunders with one clear punishment**, **385** of them from 196 games where the
two players average under 1000. Nothing is decided on these games; they are only reported.

| Theme | Blunders (under 1000) | Rules | Model (P / R) | What the site shows |
|---|---:|---:|---:|---:|
| hangingPiece | 137 | 0.86 | 0.90 (0.97 / 0.84) | 0.86 |
| fork | 58 | 0.85 | 0.90 (0.88 / 0.91) | 0.88 |
| discoveredAttack | 13 | 0 | 1.00 (1.00 / 1.00) | 1.00 |
| pin | 12 | 0 | 0.78 (0.82 / 0.75) | not shown |
| trappedPiece | 7 | 0 | 0.80 (0.75 / 0.86) | 0.80 |
| skewer | 6 | 0 | 0.91 (1.00 / 0.83) | 0.91 |
| mateIn1 / mateIn2 | 10 / 9 | 1.00 / 1.00 | 1.00 / 0.86 | 1.00 / 1.00 |

- **It holds up on the players the site is for.** Every name the site shows scores 0.80 or more here, about what
  it scored on Lichess. Below 600 the shown names score 0.75 to 1.00.
- **The counts are small** beyond hanging pieces and forks: 6 to 13 cases for the rarer tactics, so their
  intervals are wide (skewer 0.67–1.00, trapped piece 0.57–0.96).
- **Most beginner blunders are simple.** Hanging pieces and forks are three in four of the named ones, and the
  rules already catch most of those. A third of the blunders (125 of 385) have none of the 15 themes; the model
  names one for 9% of those.

### A check by a person

Lichess's tagger is a program, so agreeing with it is not the same as being right. To check that, 46 test-half
blunders were picked for the six tactics the site names (`uv run tactics human`). Each tactic got three kinds of
case, shown in a shuffled order without saying which was which:
- both the model and the tagger see the tactic;
- only the model sees it;
- only the tagger does.

Each case came with its line in plain English and one yes/no question about the board, on a review page.

- **The rule the answers use:** a tactic counts if the side that moves first uses it *anywhere in the line*, which
  is how the tagger defines a theme. A pin that is on the board but plays no part in how the line wins counts as
  no.
- **Who answered:** the site's owner, who is new to chess, with some answers checked with Claude's help. These are
  not purely human labels; read them as a cross-check, not as ground truth.
- **Automatic answers:** two back-rank cases whose line doesn't end in checkmate were answered no automatically,
  since that is a fact. The site could never show them anyway: it asks about back-rank mate only when the engine's
  line is a mate. 44 were answered on the page, none "not sure" (`results/human.json`).

| | Both see it | Only the model | Only the tagger |
|---|---:|---:|---:|
| The person says the tactic is there | **16 of 18** | **9 of 18** | **8 of 10** |
| fork | 3 of 3 | 2 of 3 | 2 of 2 |
| skewer | 3 of 3 | 3 of 3 | 2 of 2 |
| discoveredAttack | 3 of 3 | 2 of 3 | 2 of 2 |
| backRankMate | 3 of 3 | 1 of 3 (2 automatic no) | none to ask |
| trappedPiece | 3 of 3 | 0 of 3 | 1 of 2 |
| pin | 1 of 3 | 1 of 3 | 1 of 2 |

What this says, with the caveat that each cell holds only 2 or 3 cases:

- **When the model and the tagger agree, they are almost always right** (16 of 18).
- **When only the model sees a tactic, it is right about half the time** (9 of 18). Against the tagger's labels all
  of these count as model errors, so the puzzle and real-game precision numbers undercount the model a little.
  Combining the two rates with how often the model's calls agree with the tagger on real games (84% on average
  across these six), the share of the model's names a person would accept comes out at about 83%. That is close
  to the 84% measured against the tagger.
- **When only the tagger sees a tactic, it is usually really there** (8 of 10): the model's misses are real misses.
- **Pin is the one a person doesn't accept.** Even cases where both programs agree were often judged not to be a pin
  that matters (1 of 3), so the definition itself is the hard part. For trapped piece, the model's own extra calls
  weren't accepted (0 of 3), but those are the minority of its calls.

**The check as a ship rule** (`uv run tactics person`, `results/person-check.json`). For each theme the site names,
the share of the model's names a person would accept is estimated from the two groups: the cases where the model and
the tagger agree, weighted by how often they agree on the val half of the real games (the model's precision there),
and the model-only cases for the rest. A theme under **60%**, the same bar as precision against the tagger, stops
being named:

| Theme | Agrees with the tagger | Person accepts: both / model only | Estimated share accepted | |
|---|---:|---:|---:|---|
| fork | 0.89 | 3 of 3 / 2 of 3 | 96% | kept |
| discoveredAttack | 0.87 | 3 of 3 / 2 of 3 | 96% | kept |
| skewer | 0.76 | 3 of 3 / 3 of 3 | 100% | kept |
| backRankMate | 0.77 | 3 of 3 / 1 of 3 | 85% | kept |
| trappedPiece | 0.78 | 3 of 3 / 0 of 3 | 78% | kept |
| **pin** | 0.83 | 1 of 3 / 1 of 3 | **33%** | **no longer named** |

So the site no longer calls a mistake a pin; those moves keep the rules' plain "you lost material" or "you missed a
tactic". With 3 cases a cell this is a rough estimate, and a larger check could bring pin back.

### Puzzles score a definition

A label is Lichess's definition of a theme, and for two themes that definition is narrower than the site's tag:

- **Hanging piece.** The site's tag means a piece "could be taken for free or by a cheaper piece". Lichess calls a
  piece hanging only when it is undefended. Of the test puzzles where the rules say hangingPiece and Lichess
  doesn't, 59% are a defended piece taken by a cheaper one.
- **Fork.** Lichess leaves out a fork when the forking piece can itself be won. Of the puzzles where the rules see
  a fork and Lichess doesn't, 72% are exactly that. A knight that checks the king and attacks the queen is still a
  fork to a beginner.

An earlier version let the model overrule the rules on these two themes. On the sample player it removed 8 correct
hanging-piece tags and called a royal knight fork a "pin". So for forks and hanging pieces the site keeps the
rules' tag, which the engine's line has confirmed, and the model only adds the name where the rules had none. On
real games that combination scores 0.87 on fork and 0.86 on hanging piece. That is below the model alone (which
matches Lichess's definition), by design, and still above the rules alone.

## In the browser

- **Export** (`tactics/export.py`). The model goes to ONNX (opset 17, sigmoid included) and is statically quantised
  to int8: QDQ, per-channel weights, 2,048 calibration positions. The sigmoid stays in float, so probabilities
  don't snap to steps of 1/255. The result is **0.98 MB**; fp32 is 3.66 MB. `tactics.json` holds the themes,
  thresholds, the shipped themes and a version (a hash of the model). The site's version also hashes the list of
  themes it names, so changing that list re-tags saved reviews too.
- **Runtime.**
  - `web/src/analysis/tactics.worker.ts` runs onnxruntime-web 1.30.0, WebAssembly on one thread, in its own Web
    Worker: a 14 MB runtime (3.7 MB gzipped) plus the model. The extension's offscreen page uses the same worker,
    and runs under the extension's security policy.
  - **It loads only when it is needed.** A visit reads `tactics.json` (a few hundred bytes); the runtime and the
    model start only when there are games to review, or a saved review was tagged by an older model. A return visit
    with no new games downloads none of it.
  - If the model can't load within 30 s, or the worker fails, reviews use the rules alone.
- **How tags change** (`web/src/analysis/tactics.ts`).
  - The rules still decide *whether* a move lost or missed material, and how much, from Stockfish's lines.
  - Only where they could not say how (`lost_material`, `missed_tactic`) is the model asked. It sees the position
    after your move with the opponent's best line, or the position before it with your best line.
  - The first shipped theme it sees names the tag, in the order hanging piece, fork, discovered attack, pin, skewer,
    trapped piece. For allowed mates, the model decides `back_rank_mate`.
  - There are eight model-named tags (pin, skewer, discovered attack and trapped piece, each allowed or missed),
    each with its own habit text in `catalog.ts` and `stats.py`.
- **Older reviews are re-tagged.**
  - Each saved review records the model version that tagged it.
  - When the site opens, reviews from an older model, or from none, are re-tagged from the engine lines they stored.
    No Stockfish search is needed: the sample player's 36 games take 37 ms.
- **Practice puzzles** (`tactics/bundle.py`, `web/src/lib/puzzles.ts`, `web/src/pages/Puzzles.tsx`).
  - For each tactic: well-liked Lichess puzzles with settled ratings, 400–1700, at most three moves to find, 50 per
    100 rating points. That is about 5,400 puzzles, 0.5 MB.
  - They start near the player's level (chess.com rating + 400), and move 40 points up after a first-time solve and
    40 down otherwise, per habit.
- **The tactic on the board** (`web/src/lib/shapes.ts`).
  - Next to the move's arrow, thin arrows go to every piece it newly attacks, from the moved piece or a piece it
    uncovers. For a long-range piece, the arrow continues to a second piece behind.
  - This is geometry, not the model, so it can't be wrong about what is attacked. It also only shows attacks, not
    the full idea.

## Effect on the sample player

The sample player's reviews were rebuilt with `web/scripts/make-sample-reviews.mjs`. Every engine value and move
grade is identical to the rules-only version. Two tags changed, both generic tags the model named: s20 move 30
(Ra6; the best move Nc4+ was a discovered attack) and s27 move 13 (Nc2; exf5 started a pin). The sample is a weak
engine's games, with few tactics, so this shows the model is careful, not that it is right; the real-game test
above is the evidence for that.

## Honest limits

- **The labels come from a program, and the check by a person is small.** Lichess's tagger is itself a set of
  hand-written rules, so the model learned to agree with another rule set. The 46-case check above suggests a
  person would accept about the same share of the model's names (about 83%), but it was answered by someone new to
  chess with some help from Claude, and has only 2 or 3 cases per tactic and group. Pin and trapped piece deserve a
  larger check.
- **The model sees the line that defines the label.** On puzzles, the line is the solution the tagger labelled.
  On real games, it is Stockfish's line, cut the same way, and the labels come from that same line. That is by
  design, since the site has the engine's line, but it makes the task easier than "name the tactic from the
  position alone" (v1 did that harder task and scored 0.81 on puzzles). Given the site's own shallower line
  instead, the model drops by 0 to 8 points of F1 and keeps a precision of 0.73 or more on every theme it names.
- **Rare themes have little real evidence.** Attraction, double check and smothered mate had fewer than 20 real
  blunders in the deciding half, so the site doesn't use them. Back-rank mate shipped on 29 test cases; with
  November added it has 182, at 0.92 (0.90–0.95).
- **Mostly Lichess.** The sections above on real games, apart from the last round's chess.com test, use Lichess rapid games
  rated 1300 or less. A chess.com 225 player is weaker than most of them.
- **The puzzle split for v2 is not v1's.** Comparisons between the two models are made on real games, which neither
  trained on.
- **The Python pipeline (`src/coach/`) uses only the rules.** It knows the new tags' wording but never emits them.

# Accuracy with the site's own engine

`python -m accuracy.site_engine` (ml/accuracy). The accuracy studies read the games with native Stockfish 19 at 300k
nodes. The site reads them with Stockfish.js 19 lite (the small network, in WebAssembly) at 400,000 nodes with
2 lines, and its accuracy comes from that first read. The node count is fixed, so the search is the same on a
phone and a laptop; only the speed differs. Here that same WebAssembly file, driven through Node as the site drives
it, reads the same 436 player-games, and the accuracy is compared with chess.com's.

| Engine and constants | Mean absolute difference | Mean difference | Within 5 points | Pearson | Spearman |
|---|---|---|---|---|---|
| Study engine, Lichess's constants | **7.6** | +1.5 | 44% | 0.71 | 0.75 |
| Site engine, Lichess's constants | **7.5** | +2.9 | 44% | 0.72 | 0.77 |
| Study engine, shipped constants | **5.3** | +0.2 | 58% | 0.81 | 0.79 |
| Site engine, shipped constants (what visitors see) | **5.2** | +0.7 | 59% | 0.82 | 0.81 |

The shipped constants were fitted on these same games (with the study engine's numbers), so the last row flatters
them a little; the held-out figure below is the one to quote. The two engines give the same player-game an accuracy 1.4 points apart
on average (site +0.5), Pearson 0.985.

**Refitting on the site engine's numbers** (10-fold by game, repeated 5 times, as in the calibration study)
gives a held-out mean absolute difference of 5.29, Pearson 0.81, with constants
0.06498 and 0.07536 on all games, against the shipped 0.0638 and
0.075: about the same constants, so the shipped ones stay. On the site's engine, as visitors see
it, the accuracy is about 5.3 points from chess.com's on games it wasn't fitted to.

| Rating | Player-games | Study engine | Site engine | Site engine, mean difference |
|---|---:|---|---|---|
| Under 600 | 85 | 6.4 | 6.4 | +4.3 |
| 600 to 999 | 91 | 5.1 | 5.1 | +2.7 |
| 1000 to 1399 | 50 | 4.4 | 4.5 | +0.6 |
| 1400 and up | 210 | 5.3 | 5.0 | -1.6 |

## Limits

- One engine per game, reading the positions in order. The site splits a game across one engine per processor
  core, so each engine's hash holds fewer of the game's earlier positions; that changes a search's result only a little.
- Under 600, ours still runs about 4 points above chess.com's, with either engine.
- Same 436 player-games as the other accuracy studies; about half are rated 1400 or more, above most of the
  site's players.

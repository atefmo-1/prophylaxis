# Fitting the accuracy formula to chess.com's

`python -m accuracy.calibrate` (ml/accuracy). The 218 games and 436 player-games of
[accuracy.md](accuracy.md), from its engine cache. Each version is fitted to minimise the mean absolute difference
from chess.com's number, and scored only on games it wasn't fitted on: 10-fold cross-validation by game,
repeated 5 times with different splits (the numbers are the mean of the 5; the spread between
splits was under 0.05 points for every version).

| Version | Numbers fitted | Mean absolute difference | Mean difference | Within 5 points | Pearson | Spearman |
|---|---:|---:|---:|---:|---:|---:|
| today | 0 | **7.6** | +1.5 | 44% | 0.71 | 0.75 |
| rescaled | 2 | **6.4** | -0.1 | 51% | 0.70 | 0.75 |
| refitted | 2 | **5.4** | +0.3 | 58% | 0.80 | 0.79 |
| both | 4 | **5.4** | +0.3 | 58% | 0.80 | 0.79 |

- **today**: Lichess's published formula, which the site used until now.
- **rescaled**: a + b × today's number. It removes the average offset but can't reorder games.
- **refitted**: two constants of the formula fitted. How steeply a move's accuracy falls with the winning chances it
  gives up (Lichess 0.0435 per point; fitted 0.0638), and the harmonic mean's
  share of the game score (Lichess half; fitted 0.075). chess.com punishes a
  single lost point harder than Lichess, and a game's one big blunder less.
- **both**: refitted, then rescaled. No better than refitted alone, so the rescale isn't used.

**Refitted against today**, on the first split's held-out predictions, with 95% intervals from resampling whole
games: the mean absolute difference is 2.20 points lower
(1.56 to 2.86), and Pearson
0.095 higher (0.05 to 0.14).

## By rating: mean absolute difference (mean difference)

| Rating | Today | Refitted |
|---|---:|---:|
| Under 600 | 9.3 (+3.3) | 6.4 (+4.0) |
| 600 to 999 | 8.0 (+3.9) | 5.1 (+2.5) |
| 1000 to 1399 | 8.6 (-1.8) | 4.5 (+0.1) |
| 1400 and up | 6.5 (+0.6) | 5.3 (-2.2) |

## What ships

The refitted constants, rounded: slope **0.0638** and harmonic share **0.075**, in `src/coach/grading.py` and
`web/src/analysis/grading.ts`. On all 436 player-games (fitted on them, so slightly flattering):
mean absolute difference 5.3, Pearson
0.81, within 5 points 58%. The site recomputes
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

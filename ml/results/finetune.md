# The tactic model trained on real mistakes too

`python -m tactics.finetune` (ml/tactics). The model learned from 3.8M puzzles. This trains it a little more on
5,163 real beginner mistakes (the September val half), three puzzles for every real row so it doesn't forget
them, and scores it on 30,943 held-out mistakes from 18,593 games it never saw (the September test half and
November 2026). Labels are Lichess's tagger's.

**Scored on the line the site has.** Earlier real-game numbers fed the model the 1M-node line the labels came from.
The site has a shorter search by a smaller engine, so here every mistake was read again by the site's own engine file
(`tactics/site_lines.py`). Both models score lower this way than in `games-extra.md` and `thresholds.md`, and these are
the numbers closer to what visitors get.

| Theme | Cases | F1, before → after | 95% for the gain | Precision | Recall |
|---|---:|---|---|---|---|
| fork | 3,721 | 0.859 → 0.878 | +0.015 to +0.022 | 0.79 → 0.83 | 0.94 → 0.93 |
| discoveredAttack | 937 | 0.833 → 0.829 | -0.013 to +0.004 | 0.89 → 0.89 | 0.79 → 0.78 |
| hangingPiece | 11,223 | 0.869 → 0.870 | -0.001 to +0.002 | 0.78 → 0.78 | 0.98 → 0.99 |
| backRankMate | 182 | 0.963 → 0.969 | -0.020 to +0.032 | 0.93 → 0.99 | 1.00 → 0.95 |
| skewer | 311 | 0.816 → 0.834 | +0.002 to +0.036 | 0.83 → 0.87 | 0.80 → 0.80 |
| trappedPiece | 1,070 | 0.716 → 0.735 | +0.005 to +0.033 | 0.76 → 0.77 | 0.67 → 0.70 |
| **mean of the six** | | **0.843 → 0.852** | **+0.004 to +0.015** | | |

F1 is for what the site shows: for forks and hanging pieces the rules' tag first, then the model's. Intervals resample
whole games.

**The rule, fixed after the first round (below) and before this score was read**, and passed: a mean gain whose interval is above zero; no theme losing
more than 0.01 F1 or 0.03 precision; puzzle macro F1 down by at most 0.01 (it went 0.914 → 0.909).

## How it was chosen

Five-fold cross-validation by game inside the 5,163 training mistakes, over 8 recipes. Mean F1 there: the model as
it was 0.817; the same model with only its thresholds re-picked 0.826; trained on real mistakes 0.841. So the
gain is from the training, not only the thresholds.

## The first round, not shipped

Trained and scored on the deep lines only, the model passed the same kind of rule (mean F1 0.875 → 0.883,
+0.003 to +0.013). On shorter lines at the site's node count, though, the gain was gone (0.846 → 0.849, -0.008 to +0.012) and
hanging pieces got worse (0.870 → 0.858). So the second round trains on both lines and is scored on the site's.

## Limits

- **A small gain.** Fork, skewer and trapped piece improve clearly; for the other three the interval includes zero.
- **The held-out mistakes were used twice**: for the first round (deep lines) and once for the second (the site's
  lines). Only one model was scored each time, and nothing was tuned on them.
- **chess.com games don't confirm it.** On 690 chess.com mistakes (deep lines) the mean went 0.867 → 0.889,
  -0.020 to +0.087, and most of that is 3 back-rank mates. Too few to say either way.
- **The labels are a program's.** The check by a person (REPORT.md) was of the earlier model.
- Each position was read on a fresh hash; the site reads a game's positions in order.

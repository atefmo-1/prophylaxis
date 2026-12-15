# The tactic model with chess.com mistakes and three exact rules

`python -m tactics.combine` (ml/tactics). Three limits were left by `finetune.md`: too few chess.com mistakes to confirm
anything there, a puzzle score that had slipped, and trapped pieces, the weakest name. "Before" is the model from that
round; "after" learned from 16,501 real mistakes (5,163 from Lichess, the rest from chess.com), and has three
exact rules beside it (`line_rules.py`). Every mistake is read by the site's own engine, and labels are Lichess's tagger's.

**Not shipped: it did not pass the rule fixed before any of these test mistakes was scored for this round:**

- chess com mean gain above zero: **yes**
- no theme loses 0.01 f1: **yes**
- no theme loses 0.03 precision: **no**
- puzzles within 0.003: **yes**

Discovered attacks lost 0.039 precision on chess.com. With stricter cut-offs for them, picked on the training mistakes, the
same model passed all four conditions on other games and shipped: see `retest.md`.

## chess.com players it never saw

7,704 mistakes from 4,738 rapid and blitz games between players rated 1300 or less, split by player from the ones it
learned from. A theme with fewer than 100 cases here was judged on Lichess alone.

| Theme | Cases | F1, before → after | 95% for the gain | Precision | Recall |
|---|---:|---|---|---|---|
| fork | 943 | 0.851 → 0.857 | -0.003 to +0.016 | 0.81 → 0.85 | 0.90 → 0.86 |
| discoveredAttack | 228 | 0.806 → 0.836 | -0.001 to +0.062 | 0.86 → 0.82 | 0.76 → 0.85 |
| hangingPiece | 2,592 | 0.876 → 0.875 | -0.003 to +0.001 | 0.79 → 0.78 | 0.99 → 0.99 |
| backRankMate | 51 | 0.970 → 0.980 | -0.025 to +0.048 | 0.98 → 1.00 | 0.96 → 0.96 |
| skewer | 101 | 0.871 → 0.878 | -0.021 to +0.035 | 0.91 → 0.91 | 0.83 → 0.85 |
| trappedPiece | 301 | 0.747 → 0.874 | +0.089 to +0.166 | 0.79 → 0.88 | 0.71 → 0.86 |
| **mean of the six** | | **0.854 → 0.883** | **+0.019 to +0.041** | | |

No player is on both sides of the split, opponents included. Some common opening positions are: without them, on
7,539 mistakes, the mean goes 0.851 → 0.880 (+0.019 to +0.041).

**Did the earlier round help on chess.com?** `finetune.md` couldn't say, with 690 mistakes. On these 7,704, the mean
went 0.838 → 0.854 (+0.004 to +0.028) from the puzzle-trained model to that round's.

## Held-out Lichess games

30,943 mistakes from 18,593 games, the same ones `finetune.md` was scored on. This is the third time they are used,
once per round, and nothing was tuned on them.

| Theme | Cases | F1, before → after | 95% for the gain | Precision | Recall |
|---|---:|---|---|---|---|
| fork | 3,721 | 0.878 → 0.880 | -0.003 to +0.007 | 0.83 → 0.87 | 0.93 → 0.89 |
| discoveredAttack | 937 | 0.829 → 0.879 | +0.036 to +0.064 | 0.89 → 0.88 | 0.78 → 0.88 |
| hangingPiece | 11,223 | 0.870 → 0.871 | +0.000 to +0.002 | 0.78 → 0.78 | 0.99 → 0.99 |
| backRankMate | 182 | 0.969 → 0.963 | -0.026 to +0.013 | 0.99 → 1.00 | 0.95 → 0.93 |
| skewer | 311 | 0.834 → 0.867 | +0.015 to +0.053 | 0.87 → 0.91 | 0.80 → 0.83 |
| trappedPiece | 1,070 | 0.735 → 0.855 | +0.101 to +0.142 | 0.77 → 0.84 | 0.70 → 0.87 |
| **mean of the six** | | **0.852 → 0.886** | **+0.028 to +0.040** | | |

## Puzzles

Macro F1 on the test split: puzzle-trained 0.914, the earlier round 0.909, this one **0.913**.

## How it was chosen

- **The blend.** Only 80% of the change that training on real mistakes made to the weights is kept, which is what holds the
  puzzle score.
- **The rules.** Where a rule finds its tactic, the model needs a much lower probability to agree: trappedPiece 0.0, skewer 0.1, discoveredAttack 0.02.
- **Five-fold cross-validation by game** inside the training mistakes, over 12 versions. Mean F1 there: the earlier model
  0.842, this one without the rules 0.844, with them 0.877.

## Limits

- The labels are a program's, and the rules follow its definitions. The check by a person (REPORT.md) was of an earlier
  model.
- Back-rank mates are rare on chess.com (51 cases), so there they say little.
- Each position was read on a fresh hash; the site reads a game's positions in order.

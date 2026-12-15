# The tactic model with chess.com mistakes and three exact rules, second try

`python -m tactics.retest` (ml/tactics). The first try (`combine.md`) failed one of its four conditions: on chess.com its
discovered attacks lost 0.039 precision, and 0.03 is the limit. This is the same model with stricter cut-offs for that one
theme, scored once on chess.com games nobody had looked at. "Before" is the model the site ran until now (`finetune.md`).

**Shipped: it passed all four conditions, the same ones as the first try:**

| Condition | All mistakes (decides) | Without positions shared with training |
|---|---|---|
| chess com mean gain above zero | **yes** | **yes** |
| no theme loses 0.01 f1 | **yes** | **yes** |
| no theme loses 0.03 precision | **yes** | **yes** |
| puzzles within 0.003 | **yes** | **yes** |

## What changed since the first try

Where the exact rule finds a discovered attack, the model now has to give it at least 25% instead of 2%. That was
picked on the 16,501 training mistakes: the best F1 among cut-offs at least 0.02 above the live model's precision there.

| On the training mistakes | Precision | Recall | F1 |
|---|---:|---:|---:|
| live model | 0.864 | 0.736 | 0.795 |
| first try | 0.858 | 0.834 | 0.846 |
| this one | 0.887 | 0.791 | 0.837 |

The weights and every other cut-off are the first try's.

## New chess.com games

17,654 mistakes from 11,094 rapid and blitz games between players rated 1300 or less, read by the site's own engine. They
are other games of the first try's test players. Nobody in them, on either side, was in a training game.

| Theme | Cases | F1, before → after | 95% for the gain | Precision | Recall |
|---|---:|---|---|---|---|
| fork | 2,230 | 0.880 → 0.881 | -0.006 to +0.007 | 0.84 → 0.87 | 0.93 → 0.89 |
| discoveredAttack | 590 | 0.818 → 0.846 | +0.015 to +0.044 | 0.86 → 0.87 | 0.78 → 0.82 |
| hangingPiece | 5,671 | 0.870 → 0.869 | -0.002 to +0.000 | 0.78 → 0.77 | 0.99 → 0.99 |
| backRankMate | 109 | 0.972 → 0.981 | -0.014 to +0.034 | 1.00 → 1.00 | 0.94 → 0.96 |
| skewer | 258 | 0.843 → 0.882 | +0.018 to +0.060 | 0.89 → 0.93 | 0.80 → 0.84 |
| trappedPiece | 598 | 0.729 → 0.850 | +0.096 to +0.148 | 0.73 → 0.85 | 0.73 → 0.85 |
| **mean of the six** | | **0.852 → 0.885** | **+0.026 to +0.040** | | |

Without the positions (mostly common openings) that some training mistake also has, 17,323 mistakes:

| Theme | Cases | F1, before → after | 95% for the gain | Precision | Recall |
|---|---:|---|---|---|---|
| fork | 2,155 | 0.877 → 0.878 | -0.005 to +0.007 | 0.83 → 0.87 | 0.93 → 0.89 |
| discoveredAttack | 583 | 0.816 → 0.845 | +0.015 to +0.043 | 0.86 → 0.87 | 0.78 → 0.82 |
| hangingPiece | 5,549 | 0.868 → 0.867 | -0.002 to +0.001 | 0.77 → 0.77 | 0.99 → 0.99 |
| backRankMate | 109 | 0.972 → 0.981 | -0.013 to +0.033 | 1.00 → 1.00 | 0.94 → 0.96 |
| skewer | 258 | 0.843 → 0.882 | +0.017 to +0.061 | 0.89 → 0.93 | 0.80 → 0.84 |
| trappedPiece | 572 | 0.729 → 0.849 | +0.092 to +0.146 | 0.73 → 0.85 | 0.73 → 0.85 |
| **mean of the six** | | **0.851 → 0.883** | **+0.025 to +0.040** | | |

## Held-out Lichess games

30,943 mistakes from 18,593 games, the ones every earlier round was scored on. This is the fourth time they are
used, so only the chess.com half above is new evidence. Nothing was tuned on them.

| Theme | Cases | F1, before → after | 95% for the gain | Precision | Recall |
|---|---:|---|---|---|---|
| fork | 3,721 | 0.878 → 0.880 | -0.003 to +0.007 | 0.83 → 0.87 | 0.93 → 0.89 |
| discoveredAttack | 937 | 0.829 → 0.868 | +0.027 to +0.050 | 0.89 → 0.90 | 0.78 → 0.84 |
| hangingPiece | 11,223 | 0.870 → 0.871 | +0.000 to +0.002 | 0.78 → 0.78 | 0.99 → 0.99 |
| backRankMate | 182 | 0.969 → 0.963 | -0.026 to +0.013 | 0.99 → 1.00 | 0.95 → 0.93 |
| skewer | 311 | 0.834 → 0.867 | +0.015 to +0.053 | 0.87 → 0.91 | 0.80 → 0.83 |
| trappedPiece | 1,070 | 0.735 → 0.855 | +0.101 to +0.142 | 0.77 → 0.84 | 0.70 → 0.87 |
| **mean of the six** | | **0.852 → 0.884** | **+0.026 to +0.038** | | |

## Puzzles

Macro F1 on the test split, which the cut-offs play no part in: puzzle-trained 0.914, the model before 0.909, this one
**0.913**.

## Limits

- **A second try.** The theme to fix was known from the first test (7,704 mistakes). The new cut-offs came from training data
  and the new games were scored once, but a pass on a second try is weaker evidence than a pass on the first.
- **The gain is mostly trapped pieces**, then skewers and discovered attacks. Forks and hanging pieces stay level: forks
  are right more often and found less often.
- **The labels are a program's**, and the rules follow its definitions, so part of the gain is agreeing with it more closely.
  The check by a person (REPORT.md) was of an earlier model.
- Each position was read on a fresh hash; the site reads a game's positions in order.

# Tactic thresholds tuned on real blunders

`python -m tactics.thresholds` (ml/tactics). The model's thresholds were first picked on the puzzle val split. Here
each theme the site names gets the threshold that maximises F1 against Lichess's tagger on the September **val** half
of the real beginner games (5,163 blunders), and replaces the puzzle one only if that gains at least
0.005 F1 there. Everything below is scored on the held-out blunders, which played no part in choosing: the
September test half plus November 2026, 30,943 blunders from 18,593 games. F1 is
for what the site shows (for forks and hanging pieces the rules' tag first, then the model's). The gain's interval is
90%, resampling whole games.

| Theme | Site shows | Cases (val / held out) | Threshold | F1 | Precision | Recall | F1 gain |
|---|---|---:|---|---|---|---|---|
| fork | rules, then the model | 610 / 3721 | 0.4 (kept) | 0.87 → 0.87 | 0.79 → 0.79 | 0.97 → 0.97 | – |
| discoveredAttack | the model | 153 / 937 | 0.4 → **0.71** | 0.89 → 0.91 | 0.89 → 0.96 | 0.90 → 0.85 | +0.015 (+0.006 to +0.025) |
| hangingPiece | rules, then the model | 1826 / 11223 | 0.4 (kept) | 0.86 → 0.86 | 0.76 → 0.76 | 0.99 → 0.99 | – |
| backRankMate | the model | 27 / 182 | 0.34 → **0.94** | 0.92 → 0.96 | 0.86 → 0.93 | 1.00 → 1.00 | +0.039 (+0.024 to +0.056) |
| skewer | the model | 59 / 311 | 0.34 → **0.67** | 0.82 → 0.88 | 0.74 → 0.88 | 0.92 → 0.89 | +0.062 (+0.043 to +0.082) |
| trappedPiece | the model | 167 / 1070 | 0.3 (kept) | 0.77 → 0.77 | 0.79 → 0.79 | 0.74 → 0.74 | – |

Raising a threshold trades a little recall for precision: the site names these tactics less often and is wrong less
often when it does. Forks and hanging pieces gain nothing because the rules already name most of them.

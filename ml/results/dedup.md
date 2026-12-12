# Duplicate positions across the puzzle splits

Test split: 480,620 puzzles. A position is the board, side to move, castling and en passant.

- Test puzzles whose position is also in train: 4,138 (0.9%)
- … also in val: 1,311
- … in train or val: 4,433 (0.9%)
- Test puzzles identical to a train puzzle (same position and solution): 3,282

| Test puzzles | n | Rules | LightGBM | CNN int8 (shipped) |
|---|---:|---:|---:|---:|
| All | 480,620 | 0.268 | 0.800 | 0.914 |
| Position in neither train nor val | 476,187 | 0.268 | 0.799 | 0.914 |
| Position seen | 4,433 | 0.262 | 0.905 | 0.964 |

Macro F1 over all 15 themes, at the thresholds chosen on validation.

| Theme | n (unseen) | CNN int8, all | CNN int8, unseen |
|---|---:|---:|---:|
| mateIn1 | 87,218 | 0.998 | 0.998 |
| mateIn2 | 77,372 | 0.991 | 0.991 |
| fork | 66,040 | 0.955 | 0.955 |
| pin | 26,227 | 0.834 | 0.834 |
| discoveredAttack | 24,638 | 0.930 | 0.930 |
| deflection | 20,111 | 0.898 | 0.897 |
| hangingPiece | 18,101 | 0.855 | 0.855 |
| attraction | 16,223 | 0.921 | 0.921 |
| backRankMate | 19,963 | 0.988 | 0.988 |
| promotion | 10,671 | 0.906 | 0.906 |
| skewer | 11,438 | 0.938 | 0.937 |
| trappedPiece | 5,161 | 0.790 | 0.789 |
| capturingDefender | 3,139 | 0.791 | 0.791 |
| doubleCheck | 2,407 | 0.929 | 0.928 |
| smotheredMate | 2,378 | 0.991 | 0.991 |

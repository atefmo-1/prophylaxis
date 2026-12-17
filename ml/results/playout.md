# Maia-3 as an opponent in won positions

`python -m maia.playout` (ml/maia/playout.py). Counts only: no usernames or games are written.

## The problem

In 325 decisive chess.com games between players rated 1300 or below (the rating study's sample, ml/data/rating),
the player who lost had at least an 80% chance of winning, on two positions running after the opening, in 136 of them
(42%). "Win your won games" lets a player replay such a game from the last point they were winning, against Maia-3 at
their opponent's rating. That only trains the right thing if Maia defends, and slips, about as well as people do.

## The test

From the first point in each game where one side was winning (80% or more, two positions running, from move 6 on;
343 positions in all, 80 of them games decided by the clock, which are left out because Maia has no clock), Maia plays
both sides at the two players' ratings (the chess.com-to-Maia map from ml/results/maia.md), six times from each
position, to checkmate or a draw. Each move is drawn from Maia's chances. How often the winning side wins is compared
with what the two people did from the same position.

The temperature of the draw (1: as Maia gives the chances; lower: the likeliest move more often) was picked on the
even-numbered positions: 1.0 came closest. The numbers below are from the odd-numbered positions, which the choice
never saw.

## Result

| | Positions | Winning side's score: people | Maia | Maia minus people, 90% interval |
|---|---:|---:|---:|---:|
| All | 134 | 67.2% | 71.1% | -2.6 to +10.8 points |
| Players averaging under 600 | 46 | 65.2% | 72.5% | -3.6 to +18.7 |
| 600 to 899 | 46 | 65.2% | 69.0% | -6.5 to +14.1 |
| 900 to 1300 | 42 | 71.4% | 71.8% | -11.5 to +13.1 |

Score counts a draw as half. Wins alone: people 64.2%, Maia 64.6%. Draws: people 6.0%, Maia 13.1% (Maia's games all
ended; people sometimes resign or abandon before a draw would come).

So from a winning position, Maia at these ratings throws away about as many wins as people do: the difference is within
the noise, and if anything Maia keeps the win slightly more often. A replay against it is close to a replay against
the person, not against an engine that never errs or a bot that blunders everything back.

Tried on the even half: temperature 0.8 gave 72.8% against people's 64.3%, 0.6 gave 74.1%, 0.4 gave 71.7%. Sharper
sampling makes the defender *worse* here, because the likeliest move for a beginner is often the natural-looking one
that loses.

## In the browser

web/src/lib/wins.ts and web/src/library/opponent.ts: the same model file (web/public/models/maia3.onnx) and the same
draw at temperature 1. On the sample player's six won-then-lost games, Stockfish playing the player's side won all six
against it (6 to 13 moves); each of the bot's moves, together with the engine's check of the player's move, took
0.73 s on a laptop (median), of which 0.7 s is a deliberate pause.

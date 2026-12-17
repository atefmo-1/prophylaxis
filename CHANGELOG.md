# What's new

The changes a player would notice, newest first. Each links to the study or report behind it.

## December 17, 2026

- **Win your won games:** the games you were winning and didn't win, from the last point you were winning, to play out
  again against a bot that moves like players at your opponent's rating. If a move lets the win slip, you're told why and
  can take it back. Under Practice, and in a game's summary. The bot is Maia-3: from won positions in real beginner games
  it kept the win 65% of the time, where the people kept it 64% ([study](ml/results/playout.md)).
- **Try your own move:** "Try another move here", under a mistake or an answered key moment, lets you play any move and
  see where it would have led: your chances, the grade, why, and your opponent's best answer. On the Moves tab you can
  just play on the board. It goes up to six moves deep, only in finished games. On the sample player's 79 mistakes it
  gave the same grade as the full review 71 times, and a neighbouring grade the other 8.
- **A wrong try says why:** in key moments, Practice and puzzles, "Not quite" now adds what's wrong with your move, without
  giving the answer away.
- **How the game ended:** the summary tells you when you lost on time in a winning position, drew a won game, or lost with more
  than half your clock unused.
- **More mistakes explained:** when no rule can say why a move was bad, the review tells you what your opponent's best
  answer takes or attacks.
- **Save a copy of your games:** one file from the player menu, with your reviews and practice, to keep safe or to open
  on another device. And if your browser refuses to save your reviews, the page now says so instead of losing them quietly.
- **Fixed:** on a small laptop or a phone, the bottom of the player menu, with "Switch player", was off the screen.
- **A new address: [prophylaxis.atefmohamed.com](https://prophylaxis.atefmohamed.com/).** The old one keeps working. If you
  have saved games there, "Move my games" brings your reviews, practice and puzzles to the new address, from one tab to
  the other inside your browser. If you have the Chrome extension, stay at the old address until it updates to 0.1.3.
- **Chrome extension 0.1.2:** it names tactics with the model of December 15 and works out accuracy as the site does.

## December 16, 2026

- **Moves have sounds:** short marimba notes in Review, Practice, puzzles and the opening tree. A move, a capture,
  castling, a check, a new queen, checkmate and a draw each have their own, and so do a wrong try and a solved position.
  Turn them off under "Move sounds" in the player menu.
- **No more endless "Loading your games":** if the chess engine's file didn't arrive, the page waited for ever without
  saying so. It's now asked for up to three times, the engines that do start carry on without the others, and if none
  does the page says what happened and has a "Try again" button. Compare does the same.
- **An engine that gets stuck in the middle of a game is replaced:** if it says nothing for 30 seconds, a new one takes
  over from the same position, and your review still opens. If no new one starts, the page says so.

## December 15, 2026

- **Trapped pieces named much better:** on 17,654 mistakes from chess.com games the model never saw, a trapped piece the
  site names is right 85% of the time instead of 73%, and it finds 85% of them instead of 73%. Skewers are right 93% of
  the time instead of 89%, and discovered attacks are found 82% of the time instead of 78%. Forks are right more often (87%
  instead of 84%) but found less often (89% instead of 93%). The model now learned from 16,501 real mistakes, most of
  them from chess.com, and three exact checks on the engine's line work beside it. Reviews you already have are re-tagged
  once. A first version failed one of its four conditions and was not released.
  ([the study](ml/results/retest.md), [the version that failed](ml/results/combine.md))

## December 14, 2026

- **Better tactic names:** the model that names tactics now also learned from 5,163 real beginner mistakes, not only
  puzzles. On 30,943 mistakes it never saw, read by the site's own engine, forks, skewers and trapped pieces are named
  more accurately: a fork is right 83% of the time instead of 79%, a skewer 87% instead of 83%. Reviews you already
  have are re-tagged once. These scores are lower than yesterday's because they use the shorter engine line the site
  has, not the deep one the labels came from. ([the study](ml/results/finetune.md))

## December 13, 2026

- **Accuracy checked with the site's own engine:** the 436 player-games re-read by the same WebAssembly Stockfish the
  site runs (lite network, 400,000 nodes, the same on every device). The accuracy visitors see is 5.3 points from
  chess.com's on held-out games, and refitting on these numbers gives the same constants, so nothing changes.
  ([the check](ml/results/accuracy-site-engine.md))
- **Fewer wrong tactic names:** the model's cut-offs for skewers, discovered attacks and back-rank mates are now tuned
  on real beginner games instead of puzzles. On 30,943 held-out blunders, a skewer the site names is right 88% of
  the time instead of 74% (F1 0.82 → 0.88); back-rank mates 0.92 → 0.96; discovered attacks 0.89 → 0.91. Reviews
  you already have are re-tagged once. ([the study](ml/results/thresholds.md))
- **Accuracy closer to chess.com's:** the accuracy formula is Lichess's with two constants now fitted to chess.com's
  own numbers on 436 player-games. On games left out of the fit it's 5.4 points from chess.com's on average instead
  of 7.6, and within 5 points in 58% of games instead of 44%. A single lost point costs more than before, and one
  big blunder weighs less on the game's score. Games you've already reviewed are recomputed, so old and new match.
  ([the study](ml/results/accuracy-calibration.md))
- **Lichess players start sooner:** Lichess sends a player's games at about 24 a second, so loading 100 took about
  4 s before anything began. A first visit now asks for the newest game alone, reviews it, and loads the rest
  meanwhile. Timed on a laptop for the same player: reviewing starts at 1.5 s instead of 5.1 s, and the first review
  opens at about 7 s instead of 10.9 s.
- **Time pressure in bullet:** a mistake counts as time pressure with under a minute left, but in games of under 4
  minutes that was every move. There, it's now under a quarter of your starting time (15 s in a 1-minute game), so
  a bullet player's #1 habit is no longer always "blundering under time pressure". Games reviewed from now on.
- **"Next key moment" stays in view:** on a laptop, after you see the answer, the buttons stay at the bottom of the
  card instead of below its fold.
- **No extension link on phones:** phone and tablet browsers can't install Chrome extensions, so the landing page
  and the player menu only offer it on a computer.
- **A habit has to come back:** one seen in two or more of your games now ranks above a one-off, however costly the
  one-off was, so a single bad blunder in your first 5 games can't become your #1 habit.
- **Time left that counts down:** once a game has been reviewed, the time left uses how fast this computer actually
  went, instead of staying at "about 5 min left" while the games ticked by.
- **Practice is honest about when:** a missed position comes back the next day only if it was new to you; one you'd
  found before comes back sooner than if you'd found it, which can be a week. The wording now says "soon".
- **Extension 0.1.1 with real icons:** the old icons were blank. Submitted to the Chrome Web Store for review.

## December 12, 2026

- **The Chrome extension is on the Chrome Web Store:** install it from
  [its listing](https://chromewebstore.google.com/detail/prophylaxis/bgodmljmfmalkipeaobgmeefpmimneom), linked from
  the landing page and the player menu, instead of loading it by hand.
- **A link that fills in your username:** `?u=yourname` (add `&site=lichess` for Lichess) opens the landing page
  with the name already typed. It never starts a review until you click.
- **Two more anonymous counts:** that a player was added (only whether on chess.com or Lichess) and that the website
  reviewed a game. Never a username or a game; the same opt-out turns them off, and the extension counts nothing.
  [What is counted](https://atefmo-1.github.io/prophylaxis/privacy.html).
- **The tactic names, checked on 25,000 more games:** November games between Lichess players rated 1300 or less,
  played after the model's training puzzles were collected. Skewers, discovered attacks and trapped pieces now
  each have 300 or more real cases behind them, and the scores held (0.82, 0.89 and 0.77). Nothing the site shows
  changed. [The report](ml/REPORT.md).

## December 11, 2026

- **The better line, drawn on the board:** on a mistake, the board now shows how the better move goes on as
  numbered arrows, each number on the piece that moves: 1 your better move, 2 their reply, 3 your next move. Your
  moves are green, theirs blue, and a line under the note names them ("On the board: 1 Nxc4, your better move; …").
  When the move you missed was a fork, pin, skewer or discovered attack, the thin arrows to what it attacks stay too.
  It shows in Moves, in Key moments once the answer is shown, and in Practice after each answer.

## December 4, 2026

- **Game review on phones keeps the board in view:** in Key moments and Moves the board stays pinned at the top
  while the notes scroll under it, and the move buttons sit right under the board instead of at the bottom of the
  page. If you scroll past a note and press next, the new move's note comes back up under the board.
- **The whole note, when it's long:** an icon beside the review tabs shrinks the board just enough for a long note
  (or a key moment's buttons) to show in full. It only appears when the note doesn't fit.
- **Return visits are counted, anonymously:** once a day the website counts whether a visit is a first one or a
  return, and roughly how long since the last ("2 to 7 days"). The day of your last visit stays on your device and
  is never sent ([privacy.html](https://atefmo-1.github.io/prophylaxis/privacy.html)).

## November 28, 2026

- **A privacy page** ([privacy.html](https://atefmo-1.github.io/prophylaxis/privacy.html)), linked from the player
  menu: your games stay on your device, what the anonymous visit counts contain, and how to stop them.
- **Anonymous visit counts are on** for the website only: never in the Chrome extension, never inside another page,
  and never with Do Not Track or Global Privacy Control.
- **The Chrome extension is ready for the Chrome Web Store:** a store package without the development-only match,
  and the listing, screenshots and privacy answers in [docs/web-store](docs/web-store/README.md).

## November 27, 2026

- **Better keyboard use:** the review's tabs and every choice group (results, colour, theme, site) move with the
  arrow keys; the player menu closes when you click elsewhere, and the theme switch is back in it on wide screens.
- **Moves written like a chess book:** piece symbols instead of letters (♘f3, ♕xd5, e8=♕) in the move list,
  explanations, practice and Compare. Screen readers still hear "N f3", and copied moves are ordinary notation.
- **Calmer pages:** the last 7 days read as one sentence, skill areas as a table, Practice leads with the task, and
  fewer boxes inside boxes. The theme switch lives in the player menu.
- **Lichess players too:** choose chess.com or Lichess on the first screen. Lichess games are reviewed the same
  way, Compare looks players up on your own site, and Maia reads Lichess ratings as they are (it learned from
  Lichess games). The Chrome extension stays chess.com-only.
- **Your last 7 days** at the top of Habits: games played, how many showed your #1 habit against the week before,
  and the practice you did.
- **Readable board coordinates** on every board, and a check of every page against WCAG 2.1 AA.
- **"Was this explanation right?"** and a feedback link in the player menu.
- **How hard was it, at your rating?** On each of your mistakes, the review says how many players at your rating
  find the better move ("about 3 in 10", "only about 1 in 20"), and when the move you played is a common mistake at
  your level. It comes from Maia-3, a model of how people play at each rating, and its numbers were checked against
  11,230 moves from real chess.com games ([ml/results/maia.md](ml/results/maia.md)).
- **Your opponent's answer:** when your move allowed something, the review says how many players at your opponent's
  rating find the punishing reply, and whether your opponent did.
- **Key moments and practice start with the ones worth fixing:** misses most players at your rating would find come
  first; very hard ones come last.
- **A word about time:** a quick move in a position that's hard at your rating, with time on the clock, gets a nudge to
  slow down there.
- **Accuracy checked against chess.com's on 218 games** instead of 17 ([ml/results/accuracy.md](ml/results/accuracy.md)).

## November 26, 2026

- **Practice on a real spaced-repetition schedule:** positions come back when you're about to forget them (FSRS, the
  model behind Anki), checked against the reference implementation.
- **More reasons:** "your opponent already threatened this, and your move didn't stop it", pawns lost and pawns
  missed, and reasons that only show a few moves past where the engine's line stopped. About half the mistakes that
  had no reason now have one ([reports/](reports/)).
- **The tactic model loads only when needed** and no longer names pins, which a person accepted only about a third
  of the time.

## November 25, 2026

- **A new look:** white and navy, a pawn mark, and decluttered pages.
- **Grades match chess.com more closely:** an only-move recapture counts as Great; Excellent also means giving up
  less than a third of a pawn.
- **The landing page shows the coach at work** instead of describing it.

## October 24 and 25, 2026

- **Prophylaxis works for any chess.com player, in the browser,** with a sample player to look around with.
- **Compare with any player,** with tips for beating them and an opening tree.
- **The Chrome extension** reviews each game when it ends, and shares reviews with the site.
- **A trained tactic model** names discovered attacks, skewers and trapped pieces the rules couldn't
  ([ml/REPORT.md](ml/REPORT.md)), with Lichess puzzles of each tactic to practise.
- **No estimated rating per game:** a study of 529 games showed it would be off by about 300 points
  ([ml/rating/REPORT.md](ml/rating/REPORT.md)).

# Launch plan: getting real players

Drafts and a plan only. Nothing here has been posted anywhere. Things only you can fill in are in `[brackets]`.

## Goal

Get real chess.com and Lichess players to use Prophylaxis, hear what's wrong with it, and have honest numbers on use.

## What to measure

| Metric | Where to read it | Counts |
|---|---|---|
| Players added | GoatCounter (atefmo.goatcounter.com), events `player-added/chesscom` and `player-added/lichess` | Once per player per browser, the first time their games load. Not the sample, not players loaded for Compare. |
| Games reviewed | GoatCounter, `games-reviewed/own` and `games-reviewed/compare` | One per game the site's engine finishes. Not reviews imported from the extension, not the sample. |
| Return visits | GoatCounter, `visit/1-day/...`, `visit/2-7-days/...`, `visit/8-30-days/...`, `visit/31-plus-days/...` | Once a day per browser. `/own-games` means they came back with their own games, which is the one that matters. |
| Extension users | Chrome Web Store developer dashboard, "Users" and "Installs" | Weekly users. The extension itself counts nothing. |
| GitHub stars | github.com/atefmo-1/prophylaxis | |
| What people say | Replies, GitHub issues, the "Was this explanation right?" votes (`vote/yes/...`, `vote/no/...`) | |

Visitors with Do Not Track, Global Privacy Control or "Stop counting my visits" aren't counted, so every number is a floor.

**One page for all of it:** [stats.html](https://atefmo-1.github.io/prophylaxis/stats.html) (not linked from the site) reads
these counts from GoatCounter and shows the "Was this explanation right?" answers by tactic, with a 90% interval on
the share right. It asks for a GoatCounter API token once (your username in GoatCounter's top menu → API, with only
"Read statistics" ticked); the token stays in that browser and goes only to GoatCounter.

**Turn off GoatCounter's Sessions setting** (Settings → Data collection → Sessions) before the first post. With it on,
GoatCounter counts each path at most once per browser every 8 hours, so ten games reviewed in one sitting show as
one, and several "no" answers on forks in one sitting show as one. With it off, every event counts. That's a
setting in your GoatCounter account, so it's yours to change.

Write down the numbers the day before the first post (the baseline), then after each post.

## Channel rules (checked December 12, 2026)

### r/chessbeginners: not verified

Reddit blocked every automated read (403s and refusals for reddit.com, old.reddit.com and the JSON endpoints), so I couldn't read this sub's rules, sidebar or flairs. Before posting, read them yourself:

- https://www.reddit.com/r/chessbeginners/about/rules
- the sidebar and the post-flair menu on https://www.reddit.com/r/chessbeginners/
- the wiki, if there is one: https://www.reddit.com/r/chessbeginners/wiki/index

If the rules don't clearly allow a free tool post, send the mods a short modmail first (draft below). It costs a day and avoids a removal.

### r/chess: partly seen, not verified

I couldn't open the rules page either. Search snippets of a mirror of the r/chess rules wiki (not reddit.com itself) showed:

- Rule 6: "Limited self-promotion is allowed based upon Reddit's 10% guideline", and the sub isn't to be used as a blog.
- From an April 2024 mod post on reworking the rules: "accounts with no history of participation in the r/chess community will not be allowed to self-promote"; promoting paid products "is generally not allowed"; if unsure, "send in a message via modmail".

Check the real pages before posting: https://www.reddit.com/r/chess/about/rules and https://www.reddit.com/r/chess/wiki/rules. In practice this means:

- Comment in r/chess for a few weeks before posting.
- It's free and open source, which helps.
- Lead with something real, not a bare link.
- Modmail first if in doubt.

### Lichess: verified

- **Forum boards** (https://lichess.org/forum): General Chess Discussion, Lichess Feedback (bug reports and feature requests for Lichess itself), Game Analysis, Off-Topic Discussion. There's no board for third-party tools.
- **Forum etiquette** (https://lichess.org/page/forum-etiquette): "Posts that are purely promotional are not welcome in the forum." Also, "keep all advertisements outside of Lichess". Threads in the wrong board get closed.
- **Blog etiquette** (https://lichess.org/page/blog-etiquette): "some advertising and promotion in blogs is allowed". Lichess may limit the reach of posts that are mostly promotion, and content written "entirely or mostly" by AI tools isn't allowed. Write the post in your own words.
- **Community guidelines** (https://lichess.org/page/community-guidelines): no "irrelevant, unsolicited or repetitive messages."
- **Extensions** (https://lichess.org/page/play-extensions) and **Terms** (https://lichess.org/terms-of-service): anything that helps you play moves during a game is cheating. Prophylaxis's extension only works on chess.com, and only on finished games, so say that plainly.
- **For developers:** the Terms link the Lichess Discord, https://lichess.org/api and https://github.com/lichess-org. The API docs send people to the Discord for help.

So on Lichess:

1. The fitting place is a **Lichess blog post** about what it found in games, with the tool as the way you found it.
2. In the forum, reply where it actually answers someone, such as "how do I stop blundering" threads in General Chess Discussion, not a standalone ad thread.
3. The Lichess Discord is the place for developer feedback.

### chess.com clubs and forums: verified, and the riskiest

- **Community Policy** (https://www.chess.com/legal/community): "Do not post spam, advertisements, or copy/paste comments and messages", and "Do not excessively promote your club".
- **User Agreement** (https://www.chess.com/legal/user-agreement): you may not post links that "contain any advertisements of any kind ... on or off of Chess.com". Unsolicited promotion is allowed only "in those areas that are designated for such purpose".
- **Spam** (https://support.chess.com/en/articles/8615342-what-is-spamming): no auto-join club links, and no burst of posts.
- **Fair play** (https://www.chess.com/legal/fair-play): no "browser extensions, or any tools that analyze positions during play", and no "'blunder checking' of your games in progress". Reviewing finished games is outside that. The boundary is "during play".

So on chess.com:

- Don't post in public forums.
- Only post in a club whose admin says yes first, one club at a time, and never the same text across clubs.
- Always say the extension does nothing until the game is over.

## Order and timing

| When | Where | Why |
|---|---|---|
| Day 0 | Write down the baseline numbers. Check the `?u=` link works on the live site. Read r/chessbeginners' rules. | |
| Day 1, a weekday morning (US Eastern) | r/chessbeginners | Beginners are who it's for, and they'll tell you what's confusing. |
| Day 1 to 3 | Answer every reply the same day. Fix the small things people hit. | First replies decide whether a thread lives. |
| Day 3 or 4 | Lichess blog post. After that, forum replies only where they fit. | A second, more analytical crowd. Lichess players can use it too. |
| Day 8 | **One-week check-in** (below) | |
| Day 10 to 14, after fixes | r/chess, if the account has a real history there (otherwise modmail first) | The biggest crowd: go once the rough edges from week one are fixed. |
| Later, one at a time | chess.com clubs whose admin agreed | Slow, and only with permission. |

Don't post the same day to two places: you want to be around to answer.

### One-week check-in (day 8)

Compare against the baseline:

- **Players added:** chess.com vs Lichess.
- **Games reviewed per player added.** A low number means people leave before the first review finishes.
- **Return visits with `/own-games`.** The real sign it's useful.
- **Web Store users.**
- **GitHub stars.**
- **The top 3 complaints or questions** from replies, and what you changed.
- **Votes:** which explanation kinds get "no".

Write it up in a few lines (date, numbers, what changed). That's the evidence for interviews, and it decides whether r/chess goes ahead.

## Ready answers

Short, plain, in your own words when you reply.

**Does it upload my games? Where does my data go?**
No. Everything runs in your browser. It downloads your public games from chess.com or Lichess, and Stockfish reviews them on your own computer. There's no server and no account. The site counts anonymous things like "a game was reviewed", never your username or your games. You can turn that off in the menu, and it's all listed here: https://atefmo-1.github.io/prophylaxis/privacy.html

**Is this allowed? Fair play?**
It only looks at finished games, like any post-game review. The extension does nothing until the game is over, then opens the review in a side panel. Nothing looks at a game you're still playing.

**Why not just use Lichess analysis or chess.com Game Review?**
Those are great for one game. This looks across all your recent games and tells you which habit costs you most, like moving too fast or leaving pieces hanging, with how often it happens. Then it gives you practice positions from your own mistakes. And it's free, without a game-review limit.

**Is this AI slop?**
Fair question. The explanations aren't written by a chatbot. Every sentence comes from engine facts or a rule, and the tactic names come from a small model I trained and tested on real beginner games. It names a tactic only when the engine's line confirms it. I published the numbers, including the ones that came out worse than I hoped. [If asked how you built it: I used an AI coding assistant to help write the code. The checking, the numbers and the decisions are mine.]

**How accurate is it?**
Its accuracy score correlates 0.71 with chess.com's on 436 player-games. It isn't identical: chess.com's formula is private, and this one uses Lichess's published one. On average, a single game's score is about 7 or 8 points off. Details:
- https://github.com/atefmo-1/prophylaxis/blob/main/ml/results/accuracy.md
- tactic model report: https://github.com/atefmo-1/prophylaxis/blob/main/ml/REPORT.md

**Why does the first review take a few minutes?**
Stockfish is running on your computer, not a server. The first visit reviews about five minutes' worth of your newest games, and more as you go.

**Does it work on my phone?**
Yes, the site does. Reviews are slower on a phone. The extension is Chrome on desktop only.

**Is it open source?**
Yes, GPL-3.0: https://github.com/atefmo-1/prophylaxis

## Links

- Site: https://atefmo-1.github.io/prophylaxis/
- Demo, a made-up sample player: https://atefmo-1.github.io/prophylaxis/?demo
- Your own games directly: `https://atefmo-1.github.io/prophylaxis/?u=<username>` fills in the username for chess.com; add `&site=lichess` for Lichess. Check both on the live site before posting.
- Chrome extension: https://chromewebstore.google.com/detail/prophylaxis/bgodmljmfmalkipeaobgmeefpmimneom
- Source: https://github.com/atefmo-1/prophylaxis

## Drafts

The concrete example in each draft comes from the sample player (`?demo`). That's 36 made-up beginner games played by weak engine settings, so say it's a sample. What the demo shows:

- Its #1 habit is **moving too fast**: a mistake played in under 3 seconds while there was still time on the clock.
- It cost about **20% winning chances a game**.
- **14%** of its moves made in under 3 seconds went wrong, against **6%** of moves made in 3 to 10 seconds.

If you'd rather lead with your own games, swap in your real #1 habit.

### r/chessbeginners

**Title:** i made a free tool that finds the habit behind your losses, not just the blunders. would love feedback

> i'm [new to chess, about [rating] on chess.com] and kept losing the same way without seeing it. game review tells you the blunder in one game. it doesn't tell you that you do the same thing every game.
>
> so i built prophylaxis. you type your chess.com or lichess username and it reviews your recent games with stockfish, right in your browser, then ranks your habits by how much they cost you.
>
> example from the sample player (made-up beginner games): the #1 habit is moving too fast. moves made in under 3 seconds went wrong 14% of the time vs 6% when it took 3-10 seconds. that habit cost about 20% winning chances a game. then it gives you practice positions from your own mistakes.
>
> - try the sample, no username needed: https://atefmo-1.github.io/prophylaxis/?demo
> - with your games: https://atefmo-1.github.io/prophylaxis/?u=yourname (on lichess, add &site=lichess)
> - there's also a chrome extension that opens the review when a chess.com game ends: [Web Store link]
>
> it's free, no account, and your games never leave your browser. only finished games, never live ones.
>
> i'm a student, not a coach, so i'd really like to know what's confusing or wrong. what's your #1 habit?

**Modmail, if the rules aren't clear:**

> Hi, I built a free, open-source tool for beginners that reviews your finished chess.com/Lichess games and shows which habit costs you most. No account, no ads, nothing to buy. Would a one-time post asking for feedback be OK here, and with which flair? Thanks.

### Lichess blog

Write and edit this in your own words: Lichess doesn't allow mostly AI-written blog posts.

**Title:** Your blunders aren't random: finding the one habit that costs the most

> I'm [new to chess] and I kept doing what everyone says: look at the blunder, see the better move, move on. The next game I'd lose the same way.
>
> So I built a small tool to look across games instead of inside one. It reviews your recent games with Stockfish, in your browser, then groups your mistakes into habits and ranks them by how much winning chance each one costs.
>
> The clearest example is in the sample player I made for it: 36 made-up beginner games.
> - Its #1 habit is moving too fast: a mistake played in under 3 seconds while there was still time on the clock.
> - Moves made in under 3 seconds went wrong 14% of the time. Moves that took 3 to 10 seconds went wrong 6% of the time.
> - That habit cost about 20% winning chances per game, more than hanging pieces.
>
> The fix isn't a new opening. It's five seconds to ask what the last move threatens.
>
> If you want to try it on your own games, it works with Lichess usernames: https://atefmo-1.github.io/prophylaxis/?u=yourname&site=lichess
>
> It's free and open source (GPL), with no account, and nothing is uploaded. The engine runs in your browser. It only reviews finished games.
>
> - Sample: https://atefmo-1.github.io/prophylaxis/?demo
> - Source: https://github.com/atefmo-1/prophylaxis
> - How accurate it is, including where it falls short: https://github.com/atefmo-1/prophylaxis/blob/main/ml/results/accuracy.md
>
> I'd like to hear where it's wrong. What habit did it find for you?

**Forum reply**, only in a thread where someone asks how to stop losing the same way. Keep it short:

> One thing that helped me: look for the habit across games, not the blunder in one. In my [or: a sample set of] games, moves made in under 3 seconds went wrong more than twice as often as moves that took 3-10 seconds. I built a free tool that does this count for you, if it's useful: https://atefmo-1.github.io/prophylaxis/ (it runs in your browser and only looks at finished games).

### r/chess

Only after week one, and with a real history in the sub (or a modmail yes).

**Title:** I built a free, open-source coach that ranks your habits across games (runs in your browser, no account)

> I'm [new to chess, [rating]] and a [student at [school]]. I built Prophylaxis because game review explains one game at a time, and my losses kept coming from the same few habits.
>
> It reviews your recent chess.com or Lichess games with Stockfish 19 in your browser. Then it ranks habits by the winning chance each one costs per game, with how often each shows up and its likely range. Then it gives you practice from your own positions.
>
> - Try the sample (made-up beginner games): https://atefmo-1.github.io/prophylaxis/?demo. Its #1 habit is moving too fast: under 3 seconds, 14% of moves went wrong, against 6% at 3-10 seconds.
> - Your own games: https://atefmo-1.github.io/prophylaxis/?u=yourname
> - Chrome extension (review opens when a chess.com game ends, finished games only): [Web Store link]
> - Source and methods: https://github.com/atefmo-1/prophylaxis
>
> Some honest numbers:
> - Its accuracy correlates 0.71 with chess.com's on 436 player-games. Not 1: their formula is private.
> - The tactic names come from a small model I trained. It only names a tactic when the engine line confirms it.
>
> Since week one I've changed [what changed after r/chessbeginners and Lichess].
>
> No server, no account, no ads. I'd like to hear what's wrong with it.

### chess.com club

**To the club admin first:**

> Hi, I built a free, open-source tool that reviews your finished chess.com games and shows which habit costs you the most, with practice from your own mistakes. No account, no ads, and it never looks at a game in progress. Would it be OK to share it once in the club? Happy to skip it if not.

**Club post, only if they say yes:**

> I built a free tool that looks across your recent games and tells you which habit costs you most, not just where you blundered. In the sample (made-up beginner games), the top habit is moving too fast: moves under 3 seconds went wrong 14% of the time vs 6% at 3-10 seconds.
>
> - Try it: https://atefmo-1.github.io/prophylaxis/?demo
> - Or with your games: https://atefmo-1.github.io/prophylaxis/?u=yourname
>
> It runs in your browser, needs no account, and only reviews finished games. [Admin's name] said it was OK to share. Feedback welcome.

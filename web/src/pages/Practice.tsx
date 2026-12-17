// Practice: five positions from your own games, due ones first, then your top habits. Same retry as the review.
import { Notation } from "../components/Notation";
import { useMemo, useState } from "react";
import { Board, type Movable } from "../components/Board";
import { ClassIcon } from "../components/ClassIcon";
import { IconNext } from "../components/Icons";
import { NotEnough } from "../components/Progress";
import { useOverview, usePractice, useWonGames } from "../data";
import { countEvent } from "../lib/analytics";
import { findableLine, HARD, plainReason, tagSentence } from "../lib/explain";
import { exploreMove } from "../library/explore";
import { WhyNot } from "../review/explore";
import { CLASS_META, day, moveLabel } from "../lib/format";
import { gradeOf, loadPractice, recordAttempt } from "../lib/practice";
import { hasPuzzles } from "../lib/puzzles";
import { betterLine, tacticArrows } from "../lib/shapes";
import { LineKey } from "../components/LineKey";
import { dragToUci, legalDests, pieceAt, playUci, sanOf } from "../lib/rules";
import { href } from "../router";
import { EvalBar } from "../review/parts";
import { loadReplays } from "../lib/wins";
import type { Move, PracticePosition, TagInfo } from "../types";
import "../review/review.css";
import "./pages.css";
import { LoadError } from "../components/LoadError";

const SESSION = 5;
const DAY = 24 * 60 * 60 * 1000;

/** When a position comes back, from its schedule: "back tomorrow", "back in 4 days", "back in about 2 months". */
function backIn(game: string, ply: number): string {
  const item = loadPractice().find((i) => i.game === game && i.ply === ply);
  if (!item) return "";
  const days = Math.max(1, Math.round((item.due - Date.now()) / DAY));
  if (days === 1) return "back tomorrow";
  if (days === 7) return "back in a week";
  if (days >= 45) return `back in about ${Math.round(days / 30)} months`;
  return `back in ${days} days`;
}

function buildSession(pool: PracticePosition[], tag: string | null, rank: Map<string, number>): PracticePosition[] {
  const now = Date.now();
  const stored = loadPractice();
  const seen = new Set(stored.map((i) => `${i.game}-${i.ply}`));
  const matches = (p: PracticePosition) => !tag || p.tags.some((t) => t.tag === tag);
  const due = stored
    .filter((i) => i.due <= now)
    .map((i) => pool.find((p) => p.game === i.game && p.ply === i.ply))
    .filter((p): p is PracticePosition => !!p && matches(p));
  const best = (p: PracticePosition) => Math.min(...p.tags.map((t) => rank.get(t.tag) ?? 99), 99);
  // New positions: ones most players at your rating would find before hard ones (Maia), then by habit.
  const hard = (p: PracticePosition) => Number(p.findable !== null && p.findable < HARD);
  const fresh = pool.filter((p) => !seen.has(p.id) && matches(p)).sort((a, b) => hard(a) - hard(b) || best(a) - best(b));
  return [...due, ...fresh].slice(0, SESSION);
}

type Attempt = { status: "trying" | "found" | "shown"; tries: string[]; hint: boolean; found: string | null };
const fresh: Attempt = { status: "trying", tries: [], hint: false, found: null };

export function Practice({ tag }: { tag: string | null }) {
  const pool = usePractice();
  const overview = useOverview();
  const [round, setRound] = useState(0);

  const ready = pool.status === "ready" && overview.status === "ready";
  // Positions arrive while games are reviewed: build the first session once there are some, then keep it steady.
  const none = pool.status === "ready" && pool.data.length === 0;
  const info = new Map<string, TagInfo>(ready && !overview.data.empty ? overview.data.weaknesses.map((w) => [w.tag, w]) : []);
  const session = useMemo(() => {
    if (pool.status !== "ready" || overview.status !== "ready" || overview.data.empty) return [];
    const rank = new Map(overview.data.weaknesses.map((w, i) => [w.tag, i]));
    return buildSession(pool.data, tag, rank);
    // A new round rebuilds the session from what is due now.
  }, [pool.status, overview.status, tag, round, none]);

  if (pool.status === "error") return <LoadError what="practice positions" detail={pool.error} />;
  if (!ready) return <div className="page" aria-busy="true" />;
  if (none) return <NotEnough title="Practice needs a few games" when="Positions appear here as soon as a reviewed game has a mistake to try again." />;
  // When there's nothing to practice: is anything scheduled for this habit, and when is the next one due?
  const matching = pool.data.filter((p) => !tag || p.tags.some((t) => t.tag === tag));
  const keys = new Set(matching.map((p) => `${p.game}-${p.ply}`));
  const next = loadPractice()
    .filter((i) => keys.has(`${i.game}-${i.ply}`))
    .reduce((a, i) => Math.min(a, i.due), Infinity);
  const empty = { any: matching.length > 0, next: Number.isFinite(next) ? next : null };
  return <Session key={`${tag}-${round}`} session={session} tag={tag} info={info} empty={empty} onAgain={() => setRound((r) => r + 1)} />;
}

function Session({
  session,
  tag,
  info,
  empty,
  onAgain,
}: {
  session: PracticePosition[];
  tag: string | null;
  info: Map<string, TagInfo>;
  empty: { any: boolean; next: number | null };
  onAgain: () => void;
}) {
  const [step, setStep] = useState(0);
  const [attempt, setAttempt] = useState<Attempt>(fresh);
  const [results, setResults] = useState<boolean[]>([]);
  const won = useWonGames();
  const replays = loadReplays();
  const waiting = won.status === "ready" ? won.data.filter((g) => !replays.get(g.game)?.won).length : 0;
  const title = tag ? (info.get(tag)?.title ?? "Practice") : "Practice";

  if (session.length === 0) {
    return (
      <div className="page">
        <header className="page-top">
          <h1>{title}</h1>
          <p>
            {!empty.any
              ? "None of your mistakes with this habit can be practiced yet: practice uses mistakes, misses and blunders, and so far this habit has only come with smaller slips."
              : `Nothing to practice right now: every position here is scheduled for later. The next one is due ${empty.next ? day(empty.next) : "soon"}.`}
          </p>
        </header>
        <div className="focus-actions">
          {tag && (
            <a className="pbtn" href={href({ name: "practice", tag: null })}>
              Practice any habit
            </a>
          )}
          <a className="pbtn" href={href({ name: "patterns" })}>
            Back to habits
          </a>
        </div>
      </div>
    );
  }

  if (step >= session.length) {
    const found = results.filter(Boolean).length;
    return (
      <div className="page">
        <header className="page-top">
          <h1>
            Session done: {found} of {session.length} found
          </h1>
          <p>
            {found === 0
              ? "These are the positions that cost you games, so missing them at first is normal. Each one comes back soon: the next day if it was new to you."
              : found === session.length
                ? "Every one found. Each comes back just before you'd be likely to forget it: later if you found it first time, sooner if it took a few tries."
                : "The ones you missed come back soon: the next day if they were new to you. The ones you found come back just before you'd be likely to forget them: later if you found it first time, sooner if it took a few tries."}
          </p>
        </header>
        <ol className="session-recap">
          {session.map((s, i) => (
            <li key={s.id}>
              <ClassIcon cls={results[i] ? "best" : "miss"} size={18} />
              <span>
                <b>
                  <Notation>{moveLabel(s.ply, s.san, s.color)}</Notation>
                </b> vs {s.opponent}
              </span>
              <span className="muted">{backIn(s.game, s.ply)}</span>
              <a href={href({ name: "game", id: s.game, ply: s.ply })}>See it in the game</a>
            </li>
          ))}
        </ol>
        <div className="focus-actions">
          <button type="button" className="pbtn pbtn--primary" onClick={onAgain}>
            Another {SESSION}
          </button>
          {waiting > 0 && (
            <a className="pbtn" href={href({ name: "win", id: null })}>
              Win your won games
            </a>
          )}
          {hasPuzzles(tag) && (
            <a className="pbtn" href={href({ name: "puzzles", tag })}>
              {SESSION} puzzles like these
            </a>
          )}
          <a className="pbtn" href={href({ name: "patterns" })}>
            Back to habits
          </a>
        </div>
      </div>
    );
  }

  const p = session[step];
  const finish = (status: "found" | "shown", uci: string | null) => {
    setAttempt((a) => ({ ...a, status, found: uci }));
    setResults((r) => [...r, status === "found"]);
    recordAttempt(p.game, p.ply, gradeOf(status === "found", !attempt.tries.length && !attempt.hint));
  };
  const onMove = (orig: string, dest: string) => {
    const uci = dragToUci(p.fen, orig, dest);
    if (p.accept.includes(uci)) {
      finish("found", uci);
      return "solved";
    }
    setAttempt((a) => ({ ...a, tries: [...a.tries, uci] }));
    return "wrong";
  };
  const next = () => {
    if (step + 1 === session.length) countEvent("practice-session-done");
    setStep((s) => s + 1);
    setAttempt(fresh);
  };
  // Skipping counts as a miss, so the position comes back soon (the next day, if it was new).
  const skip = () => {
    setResults((r) => [...r, false]);
    recordAttempt(p.game, p.ply, gradeOf(false, false));
    next();
  };

  const trying = attempt.status === "trying";
  const movable: Movable | null = trying ? { color: p.color, dests: legalDests(p.fen), onMove } : null;
  const shown = attempt.status === "found" ? attempt.found : p.best_uci;
  // The engine's move gets its line as numbered arrows, as in the review; another move that works, just its arrow.
  const drawn =
    trying || !shown
      ? { arrows: [], sans: [] }
      : shown === p.best_uci
        ? betterLine(p.fen, p.best_uci, p.best_line ?? [], p.tags)
        : { arrows: tacticArrows(p.fen, shown, "best"), sans: [] };
  const lastTry = attempt.tries[attempt.tries.length - 1];
  const asMove = { best: p.best } as Move;
  const clockOnly = !p.tags.some((t) => t.tag !== "time_pressure" && t.tag !== "rushed");
  const after = playUci(p.fen, p.uci);
  const plain = clockOnly && p.reply && after ? plainReason({ san: p.san, uci: p.uci, fen: after, reply_line: [p.reply] }, p.opponent) : null;
  const why = [plain, p.tags.map((t) => tagSentence(t, asMove)).find(Boolean)].filter(Boolean).join(" ");
  const habit = p.tags.map((t) => info.get(t.tag)).find(Boolean);
  const whiteWin = p.color === "white" ? p.before : 100 - p.before;

  return (
    <div className="rv rv--drill">
      <h1 className="visually-hidden">Practice: position {step + 1} of {session.length}</h1>
      <div className="rv-grid">
        <div className="rv-top strip">
          <span className="strip-name">
            From your game vs {p.opponent}
          </span>
          <span className="strip-acc">{day(p.t)}</span>
        </div>
        <div className="rv-eval">
          <EvalBar whiteWin={whiteWin} orientation={p.color} />
        </div>
        <div className="rv-board">
          <Board
            fen={p.fen}
            orientation={p.color}
            movable={movable}
            arrows={drawn.arrows}
            label={trying ? `Find a better move for ${p.color}` : "Solution"}
            sounds
          />
        </div>
        <div className="rv-bottom" />

        <section className="rv-panel" aria-label="Practice">
          <header className="panel-head">
            <div className="panel-title">
              <span>{title}</span>
              <small className="num">
                {step + 1} of {session.length}
              </small>
            </div>
          </header>
          <div className="panel-body">
            <div className="coach" aria-live="polite">
              <Notation>
              {trying ? (
                <>
                  <p className="coach-context">In the game you played {moveLabel(p.ply, p.san, p.color)}.</p>
                  <h2 className="coach-ask">Find a better move for {p.color}.</h2>
                  {lastTry && (
                    <p className="coach-feedback coach-feedback--no" key={attempt.tries.length}>
                      Not quite: {sanOf(p.fen, lastTry)} leaves your chances at {Math.round(p.wins[lastTry] ?? 0)}%.
                      <WhyNot fen={p.fen} uci={lastTry} tryMove={exploreMove} /> Try another move.
                    </p>
                  )}
                  {attempt.hint && p.best_uci && (
                    <p className="coach-feedback">
                      Hint: look at your {pieceAt(p.fen, p.best_uci.slice(0, 2))} on {p.best_uci.slice(0, 2)}.
                    </p>
                  )}
                  <div className="coach-actions">
                    <button type="button" className="btn" onClick={() => setAttempt((a) => ({ ...a, hint: true }))}>
                      Hint
                    </button>
                    <button type="button" className="btn" onClick={() => finish("shown", p.best_uci)}>
                      Show the answer
                    </button>
                    <button type="button" className="btn btn--quiet" onClick={skip}>
                      Skip
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className={`coach-feedback ${attempt.status === "found" ? "coach-feedback--yes" : ""}`}>
                    {attempt.status === "found" && attempt.found
                      ? attempt.found === p.best_uci
                        ? `Good move. ${sanOf(p.fen, attempt.found)} is the engine's choice too.`
                        : `Good move. ${sanOf(p.fen, attempt.found)} works; the engine's choice was ${p.best}.`
                      : `The answer was ${p.best}.`}
                  </p>
                  <LineKey sans={drawn.sans} />
                  {p.findable !== null && <p>{findableLine(p.findable)}</p>}
                  <h2 className="coach-verdict">
                    <ClassIcon cls={p.class} size={20} />
                    <span>
                      In the game, {p.san} was a {CLASS_META[p.class].label.toLowerCase()}: your chances went from {Math.round(p.before)}% to{" "}
                      {Math.round(p.after)}%.
                    </span>
                  </h2>
                  {why && <p>{why}</p>}
                  {habit && <p className="coach-habit">{habit.fix}</p>}
                  <div className="coach-actions">
                    <a className="btn" href={href({ name: "game", id: p.game, ply: p.ply })}>
                      See it in the game
                    </a>
                    <button type="button" className="btn btn--primary" onClick={next}>
                      {step + 1 === session.length ? "Finish" : "Next position"} <IconNext />
                    </button>
                  </div>
                </>
              )}
              </Notation>
            </div>
            {waiting > 0 && (
              <p className="practice-other">
                Or <a href={href({ name: "win", id: null })}>win a game you were winning</a>: {waiting} to play out.
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

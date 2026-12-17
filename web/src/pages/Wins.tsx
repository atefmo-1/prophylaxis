// Win your won games: the games you were winning and didn't win, played out again from there against Maia at your
// opponent's rating (lib/wins.ts). The engine watches your moves and stops you when one lets the win slip.
import { useEffect, useRef, useState } from "react";
import type { Tried } from "../analysis/tryMove";
import { Board, type Movable } from "../components/Board";
import { ClassIcon } from "../components/ClassIcon";
import { IconNext } from "../components/Icons";
import { LoadError } from "../components/LoadError";
import { Notation } from "../components/Notation";
import { NotEnough } from "../components/Progress";
import { useGames, useWonGames } from "../data";
import { countEvent } from "../lib/analytics";
import { day, moveLabel, plural } from "../lib/format";
import { dragToUci, isCheck, legalDests, playUci, sanOf } from "../lib/rules";
import { loadReplays, outcome, recordReplay, slipped, type Outcome, type WonGame } from "../lib/wins";
import { exploreMove } from "../library/explore";
import { opponentMove } from "../library/opponent";
import { WhyNot } from "../review/explore";
import { EvalBar, PlayerStrip } from "../review/parts";
import { href } from "../router";
import "../review/review.css";
import "./pages.css";

export function Wins({ id }: { id: string | null }) {
  const games = useGames();
  const won = useWonGames();
  if (won.status === "error") return <LoadError what="your games" detail={won.error} />;
  if (won.status !== "ready" || games.status !== "ready") return <div className="page" aria-busy="true" />;
  if (!games.data.length) return <NotEnough title="This needs a few games" when="Games you were winning and didn't win appear here as soon as they're reviewed." />;
  const game = id && won.data.find((g) => g.game === id);
  if (!game) return <List games={won.data} />;
  const replays = loadReplays();
  const next = won.data.find((g) => g.game !== game.game && !replays.get(g.game)?.won) ?? null;
  return <Play key={game.game} game={game} next={next} />;
}

function List({ games }: { games: WonGame[] }) {
  const replays = loadReplays();
  const done = games.filter((g) => replays.get(g.game)?.won).length;
  const first = games.find((g) => !replays.get(g.game)?.won);
  if (!games.length) {
    return (
      <div className="page">
        <header className="page-top">
          <h1>Win your won games</h1>
          <p>None of your reviewed games got away from you while you were clearly winning. When one does, you can play it out again here.</p>
        </header>
        <div className="focus-actions">
          <a className="pbtn" href={href({ name: "practice", tag: null })}>
            Practice your mistakes
          </a>
        </div>
      </div>
    );
  }
  return (
    <div className="page">
      <header className="page-top">
        <h1>Win your won games</h1>
        <p>
          You were winning {plural(games.length, "game")} that you didn't win. Play each one out from the last point you were winning, against a
          bot that moves like players at your opponent's rating.{done > 0 ? ` You've won ${done} of them so far.` : ""}
        </p>
      </header>
      {first && (
        <div className="focus-actions wins-start">
          <a className="pbtn pbtn--primary" href={href({ name: "win", id: first.game })}>
            Play {done ? "the next one" : "the latest"}
          </a>
        </div>
      )}
      <div className="table-scroll">
        <table className="ptable ptable--grid games">
          <thead>
            <tr>
              <th scope="col">Opponent</th>
              <th scope="col" className="num">You had</th>
              <th scope="col" className="hide-sm">In the game</th>
              <th scope="col">Replayed</th>
            </tr>
          </thead>
          <tbody>
            {games.map((g) => {
              const r = replays.get(g.game);
              return (
                <tr key={g.game}>
                  <td>
                    <a className="row-link" href={href({ name: "win", id: g.game })}>
                      <span className={`piece-dot piece-dot--${g.color}`} role="img" aria-label={`you played ${g.color}`} />
                      {g.opponent} <span className="muted num">{g.oppRating}</span>
                    </a>
                    <small>{day(g.t)}</small>
                  </td>
                  <td className="num">{Math.round(g.chances)}%</td>
                  <td className="hide-sm">{g.ending}</td>
                  <td>{r ? r.won ? <span className="result result--win">Won</span> : "Not yet won" : <span className="muted">–</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface Step {
  uci: string;
  san: string;
  fen: string; // after it
}
interface Slip {
  label: string;
  before: number;
  after: number;
}
type Phase = { kind: "you" } | { kind: "thinking" } | { kind: "slip"; reply: string | null; tried: Tried } | { kind: "over"; how: Outcome | "counted" } | { kind: "failed" };

const ENDED: Record<Outcome | "counted", [string, string]> = {
  won: ["You won it this time.", ""],
  counted: ["You won it this time.", ""],
  lost: ["It got away again.", "That was checkmate."],
  stalemate: ["It ended in a draw.", "That's stalemate: the side to move has no legal move. When you're far ahead, check that your opponent still has one."],
  repetition: ["It ended in a draw.", "The same position came up three times. When you're ahead, play something new instead."],
  fifty: ["It ended in a draw.", "That was 50 moves each without a capture or a pawn move."],
  material: ["It ended in a draw.", "Neither side has enough pieces left to give mate."],
};

const OPPONENT_MS = 700; // a moment to see your own move land
const VERDICT_MS = 4000; // then the game goes on without one
const SURE = 97; // chances this high on three moves running: the rest is technique, and can be skipped
const wait = (ms: number) => new Promise<null>((r) => setTimeout(() => r(null), ms));

function Play({ game, next }: { game: WonGame; next: WonGame | null }) {
  const start = game.fens[game.fens.length - 1];
  const [path, setPath] = useState<Step[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: "you" });
  const [slips, setSlips] = useState<Slip[]>([]);
  const [chances, setChances] = useState<number[]>([game.chances]); // after each of your moves the engine has looked at
  const round = useRef(0); // what was asked before a take-back or a new start is dropped
  useEffect(() => () => void round.current++, []);

  const fen = path.at(-1)?.fen ?? start;
  const mine = path.filter((_, i) => i % 2 === 0).length;
  const fensOf = (steps: Step[]) => [start, ...steps.map((s) => s.fen)];
  const label = (steps: Step[], i: number) => moveLabel(game.ply + i, steps[i].san, i % 2 === 0 ? game.color : game.color === "white" ? "black" : "white");

  const end = (how: Outcome | "counted") => {
    round.current++;
    setPhase({ kind: "over", how });
    recordReplay(game.game, how === "won" || how === "counted");
    countEvent("won-game-replayed");
  };
  const step = (from: string, uci: string): Step | null => {
    const after = playUci(from, uci);
    return after ? { uci, san: sanOf(from, uci), fen: after } : null;
  };
  const answer = (steps: Step[], uci: string) => {
    const reply = step(steps[steps.length - 1].fen, uci);
    if (!reply) return setPhase({ kind: "failed" });
    const now = [...steps, reply];
    setPath(now);
    const how = outcome(fensOf(now), game.color);
    if (how) end(how);
    else setPhase({ kind: "you" });
  };
  /** The opponent's turn: its move, and the engine's word on yours, whichever takes longer. */
  const opponent = async (steps: Step[], judge: boolean) => {
    const at = ++round.current;
    setPhase({ kind: "thinking" });
    const last = steps[steps.length - 1];
    const before = steps.at(-2)?.fen ?? start;
    const verdict = judge ? new Promise<Tried | null>((done) => void exploreMove(before, last.uci, done).then(done, () => done(null))) : null;
    const move = opponentMove(game, [...game.fens, ...steps.map((s) => s.fen)]).catch(() => null);
    const [uci, tried] = await Promise.all([move, verdict && Promise.race([verdict, wait(VERDICT_MS)]), wait(OPPONENT_MS)]);
    if (round.current !== at) return;
    if (tried) setChances((c) => [...c, tried.after]);
    if (tried && slipped(tried)) {
      setSlips((s) => [...s, { label: label(steps, steps.length - 1), before: tried.before, after: tried.after }]);
      return setPhase({ kind: "slip", reply: uci, tried });
    }
    if (uci) answer(steps, uci);
    else setPhase({ kind: "failed" });
  };
  const onMove = (orig: string, dest: string) => {
    const mineNow = step(fen, dragToUci(fen, orig, dest));
    if (!mineNow) return;
    const now = [...path, mineNow];
    setPath(now);
    const how = outcome(fensOf(now), game.color);
    if (how) end(how);
    else void opponent(now, true);
  };
  const again = () => {
    round.current++;
    setPath([]);
    setSlips([]);
    setChances([game.chances]);
    setPhase({ kind: "you" });
  };
  const takeBack = () => {
    round.current++;
    setPath((p) => p.slice(0, -1));
    setChances((c) => c.slice(0, -1));
    setPhase({ kind: "you" });
  };

  const movable: Movable | null = phase.kind === "you" ? { color: game.color, dests: legalDests(fen), onMove } : null;
  const mineWin = phase.kind === "over" ? (phase.how === "won" || phase.how === "counted" ? 100 : phase.how === "lost" ? 0 : 50) : chances[chances.length - 1];
  const theirs = game.color === "white" ? "black" : "white";
  const sure = chances.length > 3 && chances.slice(-3).every((c) => c >= SURE);
  const last = path.at(-1);
  const restart = (
    <button type="button" className="btn btn--quiet" onClick={again}>
      Start again
    </button>
  );

  return (
    <div className="rv rv--drill">
      <h1 className="visually-hidden">Win your won game against {game.opponent}</h1>
      <div className="rv-grid">
        <div className="rv-top">
          <PlayerStrip name={`Bot playing like ${game.opponent}`} rating={game.oppRating} color={theirs} />
        </div>
        <div className="rv-eval">
          <EvalBar whiteWin={game.color === "white" ? mineWin : 100 - mineWin} orientation={game.color} />
        </div>
        <div className="rv-board">
          <Board
            fen={fen}
            orientation={game.color}
            lastMove={last?.uci ?? null}
            check={isCheck(fen)}
            movable={movable}
            arrows={phase.kind === "slip" && phase.tried.reply ? [{ uci: phase.tried.reply.uci, brush: "threat" }] : []}
            label={phase.kind === "you" ? `Your move, as ${game.color}` : "The game being played out"}
            sounds
          />
        </div>
        <div className="rv-bottom" />

        <section className="rv-panel" aria-label="Win your won games">
          <header className="panel-head">
            <div className="panel-title">
              <span>Win your won games</span>
              <small>
                <a href={href({ name: "win", id: null })}>All of them</a>
              </small>
            </div>
          </header>
          <div className="panel-body">
            <div className="coach coach--answer" aria-live="polite">
              <Notation>
                {phase.kind === "over" ? (
                  <>
                    <h2>{ENDED[phase.how][0]}</h2>
                    {ENDED[phase.how][1] && <p>{ENDED[phase.how][1]}</p>}
                    <p>
                      {plural(mine, "move")}
                      {slips.length ? `, and the win slipped ${slips.length === 1 ? "once" : slips.length === 2 ? "twice" : `${slips.length} times`}:` : phase.how === "won" || phase.how === "counted" ? ", without letting the win slip." : ", with no single move that gave it away."}
                    </p>
                    {slips.length > 0 && (
                      <ul className="wins-slips">
                        {slips.slice(0, 5).map((s, i) => (
                          <li key={i}>
                            <b>{s.label}</b> <span className="num">{Math.round(s.before)}% → {Math.round(s.after)}%</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="coach-actions">
                      <button type="button" className="btn" onClick={again}>
                        Play it again
                      </button>
                      {next ? (
                        <a className="btn btn--primary" href={href({ name: "win", id: next.game })}>
                          Next game <IconNext />
                        </a>
                      ) : (
                        <a className="btn btn--primary" href={href({ name: "win", id: null })}>
                          Finish
                        </a>
                      )}
                    </div>
                  </>
                ) : phase.kind === "slip" ? (
                  <>
                    <h2 className="coach-verdict">
                      <ClassIcon cls={phase.tried.cls} size={20} />
                      <span>
                        {last!.san} lets the win slip: {Math.round(phase.tried.before)}% to {Math.round(phase.tried.after)}%.
                      </span>
                    </h2>
                    <p>
                      <WhyNot fen={path.at(-2)?.fen ?? start} uci={last!.uci} tryMove={exploreMove} />
                    </p>
                    <div className="coach-actions">
                      <button type="button" className="btn btn--primary" onClick={takeBack}>
                        Take it back
                      </button>
                      <button type="button" className="btn" onClick={() => (phase.reply ? answer(path, phase.reply) : setPhase({ kind: "failed" }))}>
                        Play on
                      </button>
                    </div>
                  </>
                ) : phase.kind === "failed" ? (
                  <>
                    <h2>Your opponent didn't load.</h2>
                    <p>Check your connection, then reload the page to try again.</p>
                    <div className="coach-actions">
                      <button type="button" className="btn btn--primary" onClick={() => location.reload()}>
                        Reload
                      </button>
                    </div>
                  </>
                ) : path.length === 0 ? (
                  <>
                    <h2>You were winning here: {Math.round(game.chances)}%. Win it this time.</h2>
                    <p>
                      In the game against {game.opponent} on {day(game.t)}, it ended: {game.ending.toLowerCase()}.
                    </p>
                    <p>Your opponent is a bot that moves the way players rated around {game.oppRating} do, mistakes included. You'll be told if a move lets the win slip.</p>
                    <div className="coach-actions">
                      <a className="btn btn--quiet" href={href({ name: "game", id: game.game, ply: game.ply - 1 })}>
                        See it in the game
                      </a>
                    </div>
                  </>
                ) : (
                  <>
                    <h2>{phase.kind === "thinking" ? `${game.opponent}'s bot is thinking…` : `Your move. They played ${last!.san}.`}</h2>
                    <p>Your winning chances after your last move: {Math.round(chances[chances.length - 1])}%.</p>
                    {sure && <p>This is as good as won. Finish it for the practice, or count it.</p>}
                    <div className="coach-actions">
                      {sure && phase.kind === "you" && (
                        <button type="button" className="btn" onClick={() => end("counted")}>
                          Count it as won
                        </button>
                      )}
                      {restart}
                    </div>
                  </>
                )}
              </Notation>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

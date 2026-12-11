// The game review: board first, coach panel beside it. Opens on a summary, then key moments as retry puzzles.
import * as Tabs from "@radix-ui/react-tabs";
import { usePill } from "../lib/motion";
import { Move as San, Notation } from "../components/Notation";
import { gameSite, nameOf } from "../lib/player";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Board, type Arrow, type Movable } from "../components/Board";
import { ClassIcon } from "../components/ClassIcon";
import { IconCollapseNote, IconExpandNote, IconFirst, IconLast, IconNext, IconPrev } from "../components/Icons";
import { FirstReview } from "../components/Progress";
import { Roll } from "../components/Roll";
import { useGame, useGames } from "../data";
import { useLibrary } from "../library/Library";
import { keyMoments, read } from "../lib/coach";
import { Vote } from "../components/Vote";
import { countEvent } from "../lib/analytics";
import { chancesAround, explain, findableLine, tagSentence } from "../lib/explain";
import { CLASS_META, dayTime, moveLabel, timeControl } from "../lib/format";
import { gradeOf, recordAttempt } from "../lib/practice";
import { dragToUci, isCheck, legalDests, pieceAt, playUci, sanOf, uciOfSan } from "../lib/rules";
import { tacticArrows } from "../lib/shapes";
import { href, replacePly } from "../router";
import type { Move, GameReview as ReviewData, MoveClass, MoveTag } from "../types";
import { EvalBar, Graph, PlayerStrip, Scoresheet } from "./parts";
import "./review.css";
import { LoadError } from "../components/LoadError";

const BAD: MoveClass[] = ["inaccuracy", "mistake", "miss", "blunder"];
const SUMMARY_CLASSES: MoveClass[] = ["brilliant", "great", "best", "excellent", "good", "book", "inaccuracy", "mistake", "miss", "blunder"];

type Mode = { kind: "summary" } | { kind: "moments"; step: number } | { kind: "moves" } | { kind: "done" };
type Attempt = { status: "trying" | "found" | "shown" | "skipped"; tries: string[]; last: string | null; hinted?: boolean };

// ----- engine lines played out on the board -----
// "best": what you could have played instead, from the position before the move.
// "reply": the answer the move allowed, from the position after it (for their mistake: how you could have punished it).
type LineKind = "best" | "reply";
type LineView = { kind: LineKind; at: number }; // at: how many of the line's moves are on the board (0 = its start)

/** The lines worth playing out for a move: only a clear error, while the game was still open, and longer than the
 *  one move an arrow already shows. */
function linesFor(m: Move): LineKind[] {
  if (m.decided || !BAD.includes(m.class)) return [];
  const out: LineKind[] = [];
  if (m.mine && m.best_line.length >= 2 && m.best_uci !== m.uci) out.push("best");
  if (m.reply_line.length >= 2) out.push("reply");
  return out;
}

function lineTitle(m: Move, kind: LineKind): string {
  if (kind === "best") return "The better line";
  return m.mine ? `What ${m.san} allowed` : "How you could punish it";
}

function lineButton(m: Move, kind: LineKind): string {
  if (kind === "best") return "Play the better line";
  return m.mine ? `Play what ${m.san} allowed` : "Play how to punish it";
}

/** A saved line, played out: the position after each of its moves, and the ply and side of its first move. */
function lineOf(review: ReviewData, i: number, kind: LineKind) {
  const m = review.moves[i];
  const start = kind === "best" ? (i >= 1 ? review.moves[i - 1].fen : review.start_fen) : m.fen;
  const fens = [start];
  const ucis: string[] = [];
  for (const san of kind === "best" ? m.best_line : m.reply_line) {
    const uci = uciOfSan(fens[fens.length - 1], san);
    const next = uci && playUci(fens[fens.length - 1], uci);
    if (!uci || !next) break;
    ucis.push(uci);
    fens.push(next);
  }
  const firstPly = kind === "best" ? m.ply : m.ply + 1;
  const firstColor = kind === "best" ? m.color : m.color === "white" ? ("black" as const) : ("white" as const);
  return { fens, ucis, sans: (kind === "best" ? m.best_line : m.reply_line).slice(0, ucis.length), firstPly, firstColor };
}
type PlayedLine = ReturnType<typeof lineOf>;

/** The tag that best explains a move: what it allowed beats what it missed beats the clock. */
function mainTag(tags: MoveTag[]): MoveTag | undefined {
  const order = (t: MoveTag) => (t.tag.startsWith("missed_") ? 1 : t.tag === "time_pressure" || t.tag === "rushed" ? 2 : 0);
  return [...tags].sort((a, b) => order(a) - order(b))[0];
}

function HabitLine({ review, tags }: { review: ReviewData; tags: MoveTag[] }) {
  const tag = mainTag(tags);
  const habit = tag && review.habits[tag.tag];
  const info = tag && review.tag_info[tag.tag];
  if (!tag || !habit || !info) return null;
  return (
    <p className="coach-habit">
      {info.title}
      {habit.rank ? ` is your #${habit.rank} habit` : ""}: it shows up in{" "}
      <b>
        {habit.recent_games} of the {habit.window} games up to this one
      </b>
      . <a href={href({ name: "patterns" })}>See the pattern</a>
    </p>
  );
}

// Games whose summary numbers already rolled in, so coming back to the Summary tab doesn't replay it.
const rolledIn = new Set<string>();

function Summary({ review, onStart, onMoves }: { review: ReviewData; onStart: (step: number) => void; onMoves: () => void }) {
  const coach = read(review);
  const g = review.game;
  // Decided once per game, so a re-render mid-roll doesn't cut the roll short.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const entrance = useMemo(() => !rolledIn.has(g.id), [g.id]);
  useEffect(() => {
    rolledIn.add(g.id);
  }, [g.id]);
  const figure = (n: number | null | undefined, digits = 0) => (n == null ? "–" : <Roll value={n.toFixed(digits)} entrance={entrance} />);
  const count = (side: "mine" | "theirs", c: MoveClass) => review.summary[side][c] ?? 0;
  const moments = keyMoments(review);
  const k = moments.length;
  // The moment that cost the most: the one the game turned on.
  const turn = [...coach.moments].sort((a, b) => b.loss - a.loss)[0];
  return (
    <div className="summary">
      {/* Reviews saved before "Lost by resignation" said only "Resigned". */}
      <h2>{g.ending === "Resigned" ? "Lost by resignation" : g.ending}</h2>
      <p className="summary-meta">
        <span>{Math.ceil(review.moves.length / 2)} moves</span>
        <span>{timeControl(g.time_control)}</span>
        <span>{dayTime(g.t)}</span>
      </p>

      {turn ? (
        <button type="button" className="turn" onClick={() => onStart(Math.max(0, moments.indexOf(turn.ply)))}>
          <ClassIcon cls={turn.cls} size={22} />
          <span className="turn-text">
            The game turned on{" "}
            <b>
              <Notation>{turn.label}</Notation>
            </b>
          </span>
          <span className="turn-chances num" aria-label={`your winning chances went from ${Math.round(turn.before)}% to ${Math.round(turn.after)}%`}>
            {Math.round(turn.before)}% → {Math.round(turn.after)}%
          </span>
        </button>
      ) : (
        <p className="summary-story">
          <Notation>{coach.story}</Notation>
        </p>
      )}

      <table className="rv-sumtable">
        <thead>
          <tr>
            <th scope="col">
              <span className="visually-hidden">Grade</span>
            </th>
            <th scope="col">You</th>
            <th scope="col">{g.opponent}</th>
          </tr>
        </thead>
        <tbody>
          <tr className="summary-acc">
            <th scope="row">Accuracy</th>
            <td className="num">{figure(g.accuracy, 1)}</td>
            <td className="num">{figure(g.opp_accuracy, 1)}</td>
          </tr>
          {SUMMARY_CLASSES.filter((c) => count("mine", c) + count("theirs", c) > 0).map((c) => (
            <tr key={c}>
              <th scope="row">
                <span className="rv-sumlabel">
                  <ClassIcon cls={c} size={16} />
                  {CLASS_META[c].label}
                </span>
              </th>
              <td className="num">{figure(count("mine", c))}</td>
              <td className="num">{figure(count("theirs", c))}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="summary-actions">
        {k > 0 ? (
          <button type="button" className="btn btn--primary" onClick={() => onStart(0)}>
            Review {k === 1 ? "the key moment" : `${k} key moments`}
          </button>
        ) : (
          <p className="muted">No mistakes to review in this game.</p>
        )}
        <button type="button" className="btn" onClick={onMoves}>
          Every move
        </button>
      </div>
    </div>
  );
}

export function Review({ id, ply }: { id: string | null; ply: number | null }) {
  const games = useGames();
  const list = games.status === "ready" ? games.data : [];
  const gameId = id ?? list[0]?.id ?? null;
  const review = useGame(gameId);
  const { player } = useLibrary();

  if (games.status === "error") return <LoadError what="your games" detail={games.error} />;
  if (games.status === "ready" && list.length === 0) return <FirstReview />;
  if (review.status === "error") return <LoadError what="this game" detail={review.error} />;
  if (review.status === "loading") return <div className="rv rv--loading" aria-busy="true" />;

  const position = list.findIndex((g) => g.id === review.data.game.id);
  const newer = position > 0 ? list[position - 1].id : null;
  const older = position >= 0 && position < list.length - 1 ? list[position + 1].id : null;
  return <ReviewView key={review.data.game.id} review={review.data} player={player ? nameOf(player) : "You"} initialPly={ply} newer={newer} older={older} />;
}

/** The review for one game's data. Also used by the Chrome extension's side panel. */
export function ReviewView({
  review,
  player = "You",
  initialPly = null,
  newer = null,
  older = null,
  startMode = "summary",
}: {
  review: ReviewData;
  player?: string;
  initialPly?: number | null;
  newer?: string | null;
  older?: string | null;
  startMode?: "summary" | "moments";
}) {
  const g = review.game;
  const n = review.moves.length;
  const moments = keyMoments(review);
  const openOnMoments = startMode === "moments" && initialPly === null && moments.length > 0;
  const [mode, setMode] = useState<Mode>(
    initialPly !== null ? { kind: "moves" } : openOnMoments ? { kind: "moments", step: 0 } : { kind: "summary" },
  );
  const tab = mode.kind === "moments" || mode.kind === "done" ? "moments" : mode.kind;
  const pill = usePill<HTMLDivElement>();
  const [index, setIndex] = useState(
    initialPly !== null ? Math.min(n - 1, Math.max(-1, initialPly - 1)) : openOnMoments ? moments[0] - 1 : -1,
  );
  const [attempts, setAttempts] = useState<Record<number, Attempt>>({});
  const [threat, setThreat] = useState(false);
  const [line, setLine] = useState<LineView | null>(null);

  const go = useCallback(
    (i: number) => {
      const next = Math.min(n - 1, Math.max(-1, i));
      setIndex(next);
      setThreat(false);
      setLine(null);
      replacePly(g.id, next + 1);
    },
    [n, g.id],
  );
  const stepMoves = useCallback(
    (i: number) => {
      setMode({ kind: "moves" });
      go(i);
    },
    [go],
  );

  // The line being played out on the board, if any.
  const played = line && index >= 0 ? lineOf(review, index, line.kind) : null;
  const lineAt = line && played ? Math.min(line.at, played.ucis.length) : 0;
  const openLine = (kind: LineKind) => {
    setThreat(false);
    setLine({ kind, at: 1 });
    countEvent(`line-played/${kind}`);
  };
  const stepLine = useCallback((at: number) => setLine((l) => l && { ...l, at }), []);

  // Arrow keys step through the game, except while a key moment is waiting for your move. While a line is played
  // out, they step through the line instead, and Escape goes back to the game.
  const solving = useRef(false);
  const lineLength = played?.ucis.length ?? 0;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Not while typing, and not on tabs or a choice group, whose own arrow keys move between their buttons.
      const own = (e.target as HTMLElement).closest('input, textarea, [role="tablist"], [role="group"]');
      if (e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented || solving.current || own) return;
      if (line) {
        const at: Record<string, number> = { ArrowLeft: line.at - 1, ArrowRight: line.at + 1, Home: 0, End: lineLength };
        if (e.key === "Escape") {
          e.preventDefault();
          setLine(null);
        } else if (e.key in at) {
          e.preventDefault();
          stepLine(Math.min(lineLength, Math.max(0, at[e.key])));
        }
        return;
      }
      const map: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: -1, End: n - 1 };
      if (!(e.key in map)) return;
      e.preventDefault();
      stepMoves(map[e.key]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, n, stepMoves, line, lineLength, stepLine]);

  // ----- key-moment retry -----
  const momentPly = mode.kind === "moments" ? moments[mode.step] : null;
  const moment = momentPly !== null ? review.moves[momentPly - 1] : null;
  const attempt: Attempt = (momentPly !== null && attempts[momentPly]) || { status: "trying", tries: [], last: null };
  solving.current = mode.kind === "moments" && attempt.status === "trying";
  const beforeFen = momentPly !== null ? (momentPly === 1 ? review.start_fen : review.moves[momentPly - 2].fen) : null;

  const startMoments = (step = 0) => {
    setMode({ kind: "moments", step });
    setThreat(false);
    go(moments[step] - 1);
  };

  const finishMoment = (status: Attempt["status"], uci: string | null) => {
    if (momentPly === null) return;
    setAttempts((a) => ({ ...a, [momentPly]: { ...a[momentPly], status, tries: a[momentPly]?.tries ?? [], last: uci } }));
    recordAttempt(g.id, momentPly, gradeOf(status === "found", !attempt.tries.length && !attempt.hinted));
    countEvent(status === "found" ? "key-moment-found" : "key-moment-shown");
  };

  const onRetryMove = (orig: string, dest: string) => {
    if (!moment || !beforeFen || !moment.retry) return;
    const uci = dragToUci(beforeFen, orig, dest);
    if (moment.retry.accept.includes(uci)) {
      finishMoment("found", uci);
    } else {
      setAttempts((a) => ({ ...a, [momentPly!]: { ...a[momentPly!], status: "trying", tries: [...(a[momentPly!]?.tries ?? []), uci], last: uci } }));
    }
  };

  const nextMoment = () => {
    if (mode.kind !== "moments") return;
    if (mode.step + 1 < moments.length) startMoments(mode.step + 1);
    else setMode({ kind: "done" });
  };

  // ----- what the board shows -----
  const move = index >= 0 ? review.moves[index] : null;
  let fen = move ? move.fen : review.start_fen;
  let lastMove = move?.uci ?? null;
  let arrows: Arrow[] = [];
  let badge: { square: string; cls: MoveClass } | null = move ? { square: move.uci.slice(2, 4), cls: move.class } : null;
  let movable: Movable | null = null;
  let check = !!move && /[+#]$/.test(move.san);

  if (mode.kind === "moments" && moment && beforeFen) {
    const prev = momentPly! >= 2 ? review.moves[momentPly! - 2] : null;
    if (attempt.status === "trying") {
      fen = beforeFen;
      lastMove = prev?.uci ?? null;
      badge = null;
      check = !!prev && /[+#]$/.test(prev.san);
      movable = { color: g.color, dests: legalDests(beforeFen), onMove: onRetryMove };
    } else if (threat) {
      fen = moment.fen;
      lastMove = moment.uci;
      badge = { square: moment.uci.slice(2, 4), cls: moment.class };
      const reply = moment.reply_line[0] ? uciOfSan(moment.fen, moment.reply_line[0]) : null;
      arrows = reply ? tacticArrows(moment.fen, reply, "threat") : [];
      check = /[+#]$/.test(moment.san);
    } else if (attempt.status === "found" && attempt.last && playUci(beforeFen, attempt.last)) {
      // The move you found stays on the board, where you put it.
      fen = playUci(beforeFen, attempt.last)!;
      lastMove = attempt.last;
      badge = null;
      check = isCheck(fen);
    } else {
      fen = beforeFen;
      lastMove = prev?.uci ?? null;
      badge = null;
      arrows = moment.best_uci ? tacticArrows(beforeFen, moment.best_uci, "best") : [];
    }
  } else if (mode.kind === "moves" && move && move.mine && BAD.includes(move.class) && !move.decided && move.best_uci && move.best_uci !== move.uci) {
    const before = index >= 1 ? review.moves[index - 1].fen : review.start_fen;
    arrows = tacticArrows(before, move.best_uci, "best");
  }

  if (played && line && move) {
    fen = played.fens[lineAt];
    const before = line.kind === "best" ? (index >= 1 ? review.moves[index - 1].uci : null) : move.uci;
    lastMove = lineAt > 0 ? played.ucis[lineAt - 1] : before;
    badge = null;
    arrows = [];
    movable = null;
    check = isCheck(fen);
  }

  // The eval bar follows the position on the board: before the mistake while you look for a better move.
  // A line has no evaluation of its own: the better line keeps the position before the move, the reply the one after.
  const shownPly = line
    ? line.kind === "best"
      ? index
      : index + 1
    : mode.kind === "moments" && momentPly !== null && !threat
      ? momentPly - 1
      : index + 1;
  const whiteWin = shownPly >= 1 ? review.moves[shownPly - 1].win_white : review.start_win_white;
  const me = { name: player, rating: g.rating, change: g.rating_change, accuracy: g.accuracy, color: g.color };
  const them = { name: g.opponent, rating: g.opp_rating, change: null, accuracy: g.opp_accuracy, color: g.color === "white" ? ("black" as const) : ("white" as const) };
  const nextMistake = review.moves.findIndex((m, i) => i > index && m.mine && BAD.includes(m.class) && !m.decided);

  // Phones: while stepping through moves or retrying a key moment, the board stays pinned at the top. The summary
  // is for reading, so there it scrolls away like the rest of the page.
  const pinned = mode.kind !== "summary";
  const stage = useRef<HTMLDivElement>(null);
  const wasPinned = useRef(pinned);
  useEffect(() => {
    if (pinned === wasPinned.current) return;
    wasPinned.current = pinned;
    const grid = stage.current?.parentElement;
    if (!pinned || !grid || !matchMedia("(max-width: 899px)").matches) return;
    // Bring the board to the top of the screen, with the note for the move right under it.
    const top = grid.getBoundingClientRect().top + window.scrollY - 8;
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
  }, [pinned]);

  // Phones: a long note may not fit under the pinned board. The icon beside the tabs shrinks the board just enough
  // for the whole note to show, so both stay in view; pressing it again gives the board its full size back.
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteFits, setNoteFits] = useState(true);
  const [boardCap, setBoardCap] = useState<number | null>(null);
  const fullBoard = useRef(0);
  useEffect(() => {
    const el = stage.current;
    const grid = el?.parentElement;
    const body = grid?.querySelector<HTMLElement>(".panel-body");
    if (!el || !grid || !body) return;
    const narrow = matchMedia("(max-width: 899px)");
    const measure = () => {
      const board = el.querySelector<HTMLElement>(".rv-board");
      const head = grid.querySelector<HTMLElement>(".panel-head");
      const note = body.firstElementChild as HTMLElement | null;
      if (!pinned || !narrow.matches || !board || !head || !note) {
        setNoteFits(true);
        setBoardCap(null);
        return;
      }
      // Everything pinned except the board, plus the tabs and the gap above the note.
      const chrome = el.offsetHeight - board.offsetHeight + head.offsetHeight + 8;
      const room = window.innerHeight - chrome - note.offsetHeight - 6;
      // The board's full size: what it measures whenever the cap isn't what's holding it down.
      // (A few pixels of slack: a capped board can differ from the cap by a rounding pixel.)
      if (!noteOpen || room > board.offsetHeight + 4) fullBoard.current = board.offsetHeight;
      // The icon only shows when this note needs the room; a short note leaves the board at full size.
      setNoteFits(room >= fullBoard.current);
      setBoardCap(noteOpen ? Math.max(160, Math.floor(room)) : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(body);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [pinned, noteOpen, index, mode]);

  const toggleNote = () => {
    setNoteOpen((o) => !o);
    // Line the tabs up under the board, so the note shows from its first line.
    const grid = stage.current?.parentElement;
    const head = grid?.querySelector(".panel-head");
    if (!grid || !head || !stage.current) return;
    requestAnimationFrame(() => {
      const gap = head.getBoundingClientRect().top - stage.current!.getBoundingClientRect().bottom;
      if (gap < 0 || gap > 12) window.scrollBy({ top: gap - 8 });
    });
  };

  // Phones: if you had scrolled down past the note (to the graph, say), the next move's note comes back up under the
  // board, so stepping never leaves you looking at the board without what it means.
  const shownIndex = useRef(index);
  useEffect(() => {
    if (index === shownIndex.current) return;
    shownIndex.current = index;
    const el = stage.current;
    const head = el?.parentElement?.querySelector(".panel-head");
    if (!pinned || !el || !head || !matchMedia("(max-width: 899px)").matches) return;
    const hidden = head.getBoundingClientRect().top - el.getBoundingClientRect().bottom;
    if (hidden < 0) window.scrollBy({ top: hidden - 8 });
  }, [index, pinned]);

  const boardLabel =
    played && line && move && lineAt > 0
      ? `${lineTitle(move, line.kind)}, after ${moveLabel(played.firstPly + lineAt - 1, played.sans[lineAt - 1], lineColor(played, lineAt - 1))}`
      : mode.kind === "moments" && attempt.status === "trying"
      ? `Find a better move for ${g.color}`
      : move
        ? `Position after ${moveLabel(move.ply, move.san, move.color)}`
        : "Starting position";

  // One set of move buttons: under the board on phones, under the graph beside the board on wide screens.
  const controls = (
    <div className="controls">
      <button type="button" className="btn btn--icon ctl-end" onClick={() => stepMoves(-1)} disabled={index === -1} aria-label="First position">
        <IconFirst />
      </button>
      <button type="button" className="btn btn--icon ctl-step" onClick={() => stepMoves(index - 1)} disabled={index === -1} aria-label="Previous move">
        <IconPrev />
      </button>
      <button type="button" className="btn btn--icon ctl-step" onClick={() => stepMoves(index + 1)} disabled={index === n - 1} aria-label="Next move">
        <IconNext />
      </button>
      <button type="button" className="btn btn--icon ctl-end" onClick={() => stepMoves(n - 1)} disabled={index === n - 1} aria-label="Last move">
        <IconLast />
      </button>
      <button type="button" className="btn controls-next" onClick={() => stepMoves(nextMistake)} disabled={nextMistake < 0}>
        Next mistake
      </button>
    </div>
  );

  return (
    <div className="rv rv--review" style={boardCap ? ({ "--board-cap": `${boardCap}px` } as React.CSSProperties) : undefined}>
      <h1 className="visually-hidden">
        Review: your game against {g.opponent}
      </h1>
      <div className="rv-grid">
        {/* On phones this block stays at the top of the screen while you step through moves, so the board never
            scrolls away from the buttons. On wide screens it dissolves into the grid. */}
        <div ref={stage} className={`rv-stage${pinned ? " rv-stage--pinned" : ""}`}>
        <div className="rv-top">
          <PlayerStrip {...them} />
        </div>
        <div className="rv-eval">
          <EvalBar whiteWin={whiteWin} orientation={g.color} />
        </div>
        <div className="rv-board">
          <Board fen={fen} orientation={g.color} lastMove={lastMove} check={check} arrows={arrows} badge={badge} movable={movable} label={boardLabel} />
        </div>
        <div className="rv-bottom">
          <PlayerStrip {...me} you />
        </div>
        <div className="rv-stage-controls">{controls}</div>
        </div>

        <section className="rv-panel" aria-label="Review">
          <Tabs.Root
            value={tab}
            onValueChange={(v) => {
              setLine(null);
              if (v === "summary") setMode({ kind: "summary" });
              else if (v === "moments") startMoments(0);
              else stepMoves(index);
            }}
            className="panel-tabs-root"
          >
          <header className="panel-head">
            <Tabs.List ref={pill} className="panel-tabs" aria-label="Review mode">
              <Tabs.Trigger value="summary">Summary</Tabs.Trigger>
              <Tabs.Trigger value="moments" disabled={!moments.length}>
                Key moments
              </Tabs.Trigger>
              <Tabs.Trigger value="moves">Moves</Tabs.Trigger>
            </Tabs.List>
            {!noteFits && (
              <button
                type="button"
                className="btn btn--icon note-toggle"
                onClick={toggleNote}
                aria-pressed={noteOpen}
                aria-label={noteOpen ? "Make the board bigger again" : "Show the whole note"}
                title={noteOpen ? "Bigger board" : "Whole note"}
              >
                {noteOpen ? <IconCollapseNote /> : <IconExpandNote />}
              </button>
            )}
          </header>

          <Tabs.Content value={tab} className="panel-body">
            {mode.kind === "summary" && <Summary review={review} onStart={startMoments} onMoves={() => stepMoves(-1)} />}

            {mode.kind === "moments" && moment && beforeFen && (
              <MomentCard
                review={review}
                step={mode.step}
                ply={momentPly!}
                attempt={attempt}
                beforeFen={beforeFen}
                threat={threat}
                onHint={() => setAttempts((a) => ({ ...a, [momentPly!]: { ...attempt, last: "hint", hinted: true } }))}
                onShow={() => finishMoment("shown", moment.best_uci)}
                onSkip={() => {
                  finishMoment("skipped", null);
                  nextMoment();
                }}
                onThreat={() => {
                  setLine(null);
                  setThreat((t) => !t);
                }}
                onNext={nextMoment}
                line={line}
                played={played}
                onLine={openLine}
                onStepLine={stepLine}
                onCloseLine={() => setLine(null)}
              />
            )}

            {mode.kind === "done" && (
              <div className="coach">
                <h2>
                  Done: {moments.filter((p) => attempts[p]?.status === "found").length} of {moments.length} found
                </h2>
                <p>
                  {moments.every((p) => attempts[p]?.status === "found")
                    ? "You found every one. They come back in practice later, to make them stick."
                    : "The positions you didn't find come back in practice tomorrow."}
                </p>
                <div className="summary-actions">
                  <button type="button" className="btn btn--primary" onClick={() => stepMoves(-1)}>
                    Step through every move
                  </button>
                  <button type="button" className="btn" onClick={() => setMode({ kind: "summary" })}>
                    Back to the summary
                  </button>
                </div>
              </div>
            )}

            {mode.kind === "moves" && (
              <MoveNote review={review} index={index} line={line} played={played} onLine={openLine} onStepLine={stepLine} onCloseLine={() => setLine(null)} />
            )}

            {mode.kind !== "summary" && <Scoresheet moves={review.moves} index={index} onSelect={stepMoves} />}
          </Tabs.Content>
          </Tabs.Root>

          <footer className="panel-foot">
            <Graph review={review} index={index} onSelect={stepMoves} />
            {controls}
            <p className="panel-games">
              {newer ? <a href={href({ name: "game", id: newer, ply: null })}>Newer game</a> : <span />}
              {gameSite(g.url) ? (
                <a href={g.url} target="_blank" rel="noreferrer">
                  Open on {gameSite(g.url)}
                </a>
              ) : (
                <span />
              )}
              {older ? <a href={href({ name: "game", id: older, ply: null })}>Older game</a> : <span />}
            </p>
          </footer>
        </section>
      </div>
    </div>
  );
}

function MomentCard({
  review,
  step,
  ply,
  attempt,
  beforeFen,
  threat,
  onHint,
  onShow,
  onSkip,
  onThreat,
  onNext,
  ...lines
}: {
  review: ReviewData;
  step: number;
  ply: number;
  attempt: Attempt;
  beforeFen: string;
  threat: boolean;
  onHint: () => void;
  onShow: () => void;
  onSkip: () => void;
  onThreat: () => void;
  onNext: () => void;
} & LineProps) {
  const m = review.moves[ply - 1];
  const g = review.game;
  const total = keyMoments(review).length;
  const [before, after] = chancesAround(review, ply - 1);
  const wins = m.retry?.wins ?? {};
  const lastTry = attempt.tries[attempt.tries.length - 1];
  const tag = mainTag(m.tags);
  const why = tag ? tagSentence(tag, m) : null;
  const hintPiece = m.best_uci ? pieceAt(beforeFen, m.best_uci.slice(0, 2)) : null;
  const last = step + 1 === total;

  return (
    <div className="coach">
      <Notation>
      <p className="coach-step">
        Key moment {step + 1} of {total}
        <span className="coach-dots" aria-hidden="true">
          {keyMoments(review).map((p, i) => (
            <i key={p} data-on={i <= step || undefined} data-now={i === step || undefined} />
          ))}
        </span>
      </p>

      {attempt.status === "trying" ? (
        <>
          <h2>
            You played {moveLabel(ply, m.san, m.color)}. Find a better move for {g.color}.
          </h2>
          {lastTry && (
            <p className="coach-feedback coach-feedback--no" key={attempt.tries.length}>
              Not quite: {sanOf(beforeFen, lastTry)} leaves your chances at {Math.round(wins[lastTry] ?? 0)}%. Try another move.
            </p>
          )}
          {attempt.last === "hint" && hintPiece && m.best_uci && (
            <p className="coach-feedback">
              Hint: look at your {hintPiece} on {m.best_uci.slice(0, 2)}.
            </p>
          )}
          <div className="coach-actions">
            <button type="button" className="btn" onClick={onHint}>
              Hint
            </button>
            <button type="button" className="btn" onClick={onShow}>
              Show the answer
            </button>
            <button type="button" className="btn btn--quiet" onClick={onSkip}>
              Skip
            </button>
          </div>
        </>
      ) : (
        <>
          {attempt.status === "found" && attempt.last ? (
            <p className="coach-feedback coach-feedback--yes">
              {attempt.last === m.best_uci
                ? `Good move. ${sanOf(beforeFen, attempt.last)} is the engine's choice too.`
                : `Good move. ${sanOf(beforeFen, attempt.last)} holds your position; the engine's choice was ${m.best}.`}
            </p>
          ) : (
            <p className="coach-feedback">The answer was {m.best}.</p>
          )}
          {m.human && <p>{findableLine(m.human.best)}</p>}
          <h2 className="coach-verdict">
            <ClassIcon cls={m.class} size={20} />
            <span>
              {m.san} was a {CLASS_META[m.class].label.toLowerCase()}: your chances went from {Math.round(before)}% to {Math.round(after)}%.
            </span>
          </h2>
          {why ? (
            <p>{why}</p>
          ) : (
            m.reply_line[0] && (
              <p>
                It allowed{" "}
                <button type="button" className="link-btn" onClick={onThreat}>
                  {m.reply_line[0]}
                </button>
                .
              </p>
            )
          )}
          <HabitLine review={review} tags={m.tags} />
          <Vote id={`${g.id}-${m.ply}`} kind={tag?.tag ?? "no_reason"} />
          {lines.line?.kind === "best" && lines.played && <LinePlayer move={m} {...lines} line={lines.line} played={lines.played} />}
          <div className="coach-actions">
            {linesFor(m).includes("best") && lines.line?.kind !== "best" && (
              <button type="button" className="btn" onClick={() => lines.onLine("best")}>
                Play the better line
              </button>
            )}
            {m.reply_line[0] && (
              <button type="button" className="btn" aria-pressed={threat} onClick={onThreat}>
                {threat ? "Back to the better move" : `Show what ${m.san} allowed`}
              </button>
            )}
            <button type="button" className="btn btn--primary" onClick={onNext}>
              {last ? "Finish" : "Next key moment"}
            </button>
          </div>
        </>
      )}
      </Notation>
    </div>
  );
}

type LineProps = {
  line: LineView | null;
  played: PlayedLine | null;
  onLine: (kind: LineKind) => void;
  onStepLine: (at: number) => void;
  onCloseLine: () => void;
};

const lineColor = (l: PlayedLine, i: number) => (i % 2 === 0 ? l.firstColor : l.firstColor === "white" ? "black" : "white");

/** A line played out on the board: its moves, the one on the board marked, and buttons to step through it. */
function LinePlayer({ move, line, played, onStepLine, onCloseLine }: { move: Move; line: LineView; played: PlayedLine } & Omit<LineProps, "line" | "played">) {
  const at = Math.min(line.at, played.ucis.length);
  const last = played.ucis.length;
  // Opening a line can push it below the fold of a long note: bring it into view once.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div className="line" ref={box} aria-label={lineTitle(move, line.kind)}>
      <div className="line-head">
        <p className="line-title">{lineTitle(move, line.kind)}</p>
        <button type="button" className="btn btn--quiet line-close" onClick={onCloseLine}>
          Back to the game
        </button>
      </div>
      <div className="line-body">
        <button type="button" className="btn btn--icon line-step" onClick={() => onStepLine(at - 1)} disabled={at === 0} aria-label="Previous move in the line">
          <IconPrev />
        </button>
        <button type="button" className="btn btn--icon line-step" onClick={() => onStepLine(at + 1)} disabled={at === last} aria-label="Next move in the line">
          <IconNext />
        </button>
        <ol className="line-moves">
          {played.sans.map((san, i) => {
            const ply = played.firstPly + i;
            const color = lineColor(played, i);
            const number = color === "white" || i === 0 ? moveLabel(ply, "", color).trim() : "";
            return (
              <li key={i}>
                <button type="button" className="line-move" aria-current={i + 1 === at || undefined} onClick={() => onStepLine(i + 1)}>
                  {number && <span className="line-num">{number}</span>}
                  <San san={san} />
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

function MoveNote({ review, index, ...lines }: { review: ReviewData; index: number } & LineProps) {
  if (index < 0) {
    return (
      <div className="coach coach--compact">
        <h2>Starting position</h2>
        <p className="muted">Use the arrow keys or the buttons below to step through the game.</p>
      </div>
    );
  }
  const m = review.moves[index];
  const e = explain(review, index);
  return (
    <div className="coach coach--compact" aria-live="polite">
      <Notation>
      <h2 className="coach-move">
        <ClassIcon cls={m.class} size={20} />
        <span>{e.heading}</span>
        <span className={`coach-class coach-class--${m.class}`}>{CLASS_META[m.class].label}</span>
        {!m.mine && <small>their move</small>}
      </h2>
      {m.decided ? (
        <p className="muted">The game was already decided here, so this grade matters little.</p>
      ) : (
        <>
          <p>{e.chances}</p>
          {e.lines.map((l) => (
            <p key={l}>{l}</p>
          ))}
          {lines.line && lines.played ? (
            <LinePlayer move={m} {...lines} line={lines.line} played={lines.played} />
          ) : (
            linesFor(m).length > 0 && (
              <div className="coach-actions">
                {linesFor(m).map((kind) => (
                  <button key={kind} type="button" className="btn" onClick={() => lines.onLine(kind)}>
                    {lineButton(m, kind)}
                  </button>
                ))}
              </div>
            )
          )}
          {m.mine && BAD.includes(m.class) && <HabitLine review={review} tags={m.tags} />}
          {m.mine && BAD.includes(m.class) && <Vote id={`${review.game.id}-${m.ply}`} kind={mainTag(m.tags)?.tag ?? "no_reason"} />}
        </>
      )}
      {index === review.moves.length - 1 && <p className="coach-end">Game over: {review.game.ending === "Resigned" ? "lost by resignation" : review.game.ending.charAt(0).toLowerCase() + review.game.ending.slice(1)}.</p>}
      </Notation>
    </div>
  );
}

// The game review: board first, coach panel beside it. Opens on a summary, then key moments as retry puzzles.
import * as Tabs from "@radix-ui/react-tabs";
import { usePill } from "../lib/motion";
import { Notation } from "../components/Notation";
import { LineKey } from "../components/LineKey";
import { gameSite, nameOf } from "../lib/player";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Board, type Arrow, type Movable } from "../components/Board";
import { ClassIcon } from "../components/ClassIcon";
import { IconCollapseNote, IconExpandNote, IconFirst, IconLast, IconNext, IconPrev } from "../components/Icons";
import { FirstReview } from "../components/Progress";
import { Roll } from "../components/Roll";
import { useGame, useGames } from "../data";
import { useLibrary } from "../library/Library";
import { endingNote, keyMoments, read } from "../lib/coach";
import { Vote } from "../components/Vote";
import { countEvent } from "../lib/analytics";
import { chancesAround, explain, findableLine, plainReason, tagSentence } from "../lib/explain";
import { CLASS_META, dayTime, moveLabel, timeControl } from "../lib/format";
import { gradeOf, recordAttempt } from "../lib/practice";
import { dragToUci, isCheck, legalDests, pieceAt, playUci, sanOf, uciOfSan } from "../lib/rules";
import { betterLine, tacticArrows } from "../lib/shapes";
import { wonGame } from "../lib/wins";
import { href, replacePly } from "../router";
import type { GameReview as ReviewData, MoveClass, MoveTag } from "../types";
import { EvalBar, Graph, PlayerStrip, Scoresheet } from "./parts";
import { ExploreCard, MAX_TRIED, useExplore, WhyNot } from "./explore";
import { exploreMove, type TryMove } from "../library/explore";
import "./review.css";
import { LoadError } from "../components/LoadError";

const BAD: MoveClass[] = ["inaccuracy", "mistake", "miss", "blunder"];
const SUMMARY_CLASSES: MoveClass[] = ["brilliant", "great", "best", "excellent", "good", "book", "inaccuracy", "mistake", "miss", "blunder"];

type Mode = { kind: "summary" } | { kind: "moments"; step: number } | { kind: "moves" } | { kind: "done" };
type Attempt = { status: "trying" | "found" | "shown" | "skipped"; tries: string[]; last: string | null; hinted?: boolean };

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

function Summary({ review, replay, onStart, onMoves }: { review: ReviewData; replay: boolean; onStart: (step: number) => void; onMoves: () => void }) {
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
  const ending = endingNote(review);
  const won = replay ? wonGame(review) : null;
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

      {ending && <p className="summary-ending">{ending}</p>}
      {won && (
        <p className="summary-ending">
          {ending ? "" : `You had a ${Math.round(won.chances)}% chance of winning at move ${Math.ceil(won.ply / 2)}. `}
          <a href={href({ name: "win", id: g.id })}>Play it out from where you were winning</a>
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
  return <ReviewView key={review.data.game.id} review={review.data} player={player ? nameOf(player) : "You"} initialPly={ply} newer={newer} older={older} sounds tryMove={exploreMove} />;
}

/** The review for one game's data. Also used by the Chrome extension's side panel. */
export function ReviewView({
  review,
  player = "You",
  initialPly = null,
  newer = null,
  older = null,
  startMode = "summary",
  sounds = false,
  tryMove,
}: {
  review: ReviewData;
  player?: string;
  initialPly?: number | null;
  newer?: string | null;
  older?: string | null;
  startMode?: "summary" | "moments";
  /** Pieces make a sound when they move. Not in the extension: it sits beside chess.com's own board, which has its own. */
  sounds?: boolean;
  /** Judges a move of your own (library/explore.ts). Not in the extension, which stays beside chess.com's board. */
  tryMove?: TryMove;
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
  const explore = useExplore(tryMove);
  const leaveExplore = explore.close;

  const leaveExploreRef = useRef(leaveExplore);
  leaveExploreRef.current = leaveExplore;
  const go = useCallback(
    (i: number) => {
      const next = Math.min(n - 1, Math.max(-1, i));
      setIndex(next);
      setThreat(false);
      leaveExploreRef.current();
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

  // Arrow keys step through the game, except while a key moment is waiting for your move.
  const solving = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Not while typing, and not on tabs or a choice group, whose own arrow keys move between their buttons.
      const own = e.target instanceof Element && e.target.closest('input, textarea, [role="tablist"], [role="group"]');
      if (e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented || solving.current || own) return;
      const map: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: -1, End: n - 1 };
      if (!(e.key in map)) return;
      e.preventDefault();
      stepMoves(map[e.key]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, n, stepMoves]);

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
      return "solved";
    }
    setAttempts((a) => ({ ...a, [momentPly!]: { ...a[momentPly!], status: "trying", tries: [...(a[momentPly!]?.tries ?? []), uci], last: uci } }));
    return "wrong";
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
  let lineShown: string[] = []; // the moves the numbered arrows show, for the note's caption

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
      ({ arrows, sans: lineShown } = betterLine(beforeFen, moment.best_uci, moment.best_line, moment.tags));
    }
  } else if (mode.kind === "moves" && move && move.mine && BAD.includes(move.class) && !move.decided && move.best_uci && move.best_uci !== move.uci) {
    const before = index >= 1 ? review.moves[index - 1].fen : review.start_fen;
    ({ arrows, sans: lineShown } = betterLine(before, move.best_uci, move.best_line, move.tags));
  }

  // Trying a move of your own: from the Moves tab, any position of the game can be played on from.
  const trying = explore.state;
  const gamePly = (ply: number) => (ply >= 1 && ply <= n ? review.moves[ply - 1] : null);
  const fenAt = (ply: number) => (ply >= 1 ? review.moves[ply - 1].fen : review.start_fen);
  const tryFrom = (ply: number) => explore.open(fenAt(ply - 1), ply);
  if (trying) {
    const last = trying.path.at(-1);
    fen = last?.fen ?? trying.fen;
    lastMove = last?.uci ?? gamePly(trying.ply - 1)?.uci ?? null;
    badge = last?.tried ? { square: last.uci.slice(2, 4), cls: last.tried.cls } : null;
    arrows = last?.tried?.reply ? tacticArrows(last.fen, last.tried.reply.uci, "threat") : [];
    check = isCheck(fen);
  }
  if (tryMove && (trying ? trying.path.length < MAX_TRIED : mode.kind === "moves")) {
    const from = trying ? undefined : { fen, ply: index + 2 };
    const at = fen;
    const tried = trying !== null && trying.path.length > 0;
    movable = {
      color: fen.split(" ")[1] === "b" ? "black" : "white",
      dests: legalDests(fen),
      onMove: (orig, dest) => {
        if (!tried) countEvent("own-move-tried");
        explore.play(dragToUci(at, orig, dest), from);
      },
    };
  }

  // The eval bar follows the position on the board: before the mistake while you look for a better move.
  const shownPly = mode.kind === "moments" && momentPly !== null && !threat ? momentPly - 1 : index + 1;
  const tried = trying && [...trying.path].reverse().find((s) => s.tried);
  const whiteWin = tried
    ? tried.color === "white" ? tried.tried!.after : 100 - tried.tried!.after
    : trying
      ? trying.ply >= 2 ? review.moves[trying.ply - 2].win_white : review.start_win_white
      : shownPly >= 1 ? review.moves[shownPly - 1].win_white : review.start_win_white;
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

  const boardLabel = trying
    ? trying.path.length
      ? `What if ${moveLabel(trying.path.at(-1)!.ply, trying.path.at(-1)!.san, trying.path.at(-1)!.color)}`
      : "Try your own move"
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
          <Board fen={fen} orientation={g.color} lastMove={lastMove} check={check} arrows={arrows} badge={badge} movable={movable} label={boardLabel} sounds={sounds} />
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
              if (v === "summary") {
                explore.close();
                setMode({ kind: "summary" });
              }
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
            {mode.kind === "summary" && <Summary review={review} replay={!!tryMove} onStart={startMoments} onMoves={() => stepMoves(-1)} />}

            {trying && (
              <ExploreCard
                state={trying}
                me={g.color}
                opponent={g.opponent}
                played={(() => {
                  const m = gamePly(trying.ply);
                  return m && { san: m.san, uci: m.uci, mine: m.mine, chances: chancesAround(review, trying.ply - 1)[1] };
                })()}
                onPlay={(uci) => explore.play(uci)}
                onBack={explore.back}
                onClose={explore.close}
              />
            )}

            {!trying && mode.kind === "moments" && moment && beforeFen && (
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
                onThreat={() => setThreat((t) => !t)}
                onNext={nextMoment}
                lineShown={lineShown}
                tryMove={tryMove}
                onTry={tryMove && (() => tryFrom(momentPly!))}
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
                    : "The positions you didn't find come back in practice soon."}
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

            {!trying && mode.kind === "moves" && <MoveNote review={review} index={index} lineShown={lineShown} onTry={tryMove && (() => tryFrom(index + 1))} />}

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
  lineShown,
  tryMove,
  onTry,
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
  lineShown: string[];
  tryMove?: TryMove;
  onTry?: () => void;
}) {
  const m = review.moves[ply - 1];
  const g = review.game;
  const total = keyMoments(review).length;
  const [before, after] = chancesAround(review, ply - 1);
  const wins = m.retry?.wins ?? {};
  const lastTry = attempt.tries[attempt.tries.length - 1];
  const tag = mainTag(m.tags);
  const clockOnly = !m.tags.some((t) => t.tag !== "time_pressure" && t.tag !== "rushed");
  const why = [clockOnly ? plainReason(m, g.opponent) : null, tag ? tagSentence(tag, m) : null].filter(Boolean).join(" ");
  const hintPiece = m.best_uci ? pieceAt(beforeFen, m.best_uci.slice(0, 2)) : null;
  const last = step + 1 === total;

  return (
    <div className={`coach${attempt.status === "trying" ? "" : " coach--answer"}`}>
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
              Not quite: {sanOf(beforeFen, lastTry)} leaves your chances at {Math.round(wins[lastTry] ?? 0)}%.
              {tryMove && <WhyNot fen={beforeFen} uci={lastTry} tryMove={tryMove} />} Try another move.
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
            <>
              <p className="coach-feedback">The answer was {m.best}.</p>
              <LineKey sans={lineShown} />
            </>
          )}
          {m.human && <p>{findableLine(m.human.best)}</p>}
          <h2 className="coach-verdict">
            <ClassIcon cls={m.class} size={20} />
            <span>
              {m.san} was a {CLASS_META[m.class].label.toLowerCase()}: your chances went from {Math.round(before)}% to {Math.round(after)}%.
            </span>
          </h2>
          {why && <p>{why}</p>}
          {onTry && (
            <p>
              <button type="button" className="link-btn" onClick={onTry}>
                Try another move here
              </button>
            </p>
          )}
          <HabitLine review={review} tags={m.tags} />
          <Vote id={`${g.id}-${m.ply}`} kind={tag?.tag ?? "no_reason"} />
          <div className="coach-actions">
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

function MoveNote({ review, index, lineShown, onTry }: { review: ReviewData; index: number; lineShown: string[]; onTry?: () => void }) {
  if (index < 0) {
    return (
      <div className="coach coach--compact">
        <h2>Starting position</h2>
        <p className="muted">Use the arrow keys or the buttons below to step through the game.{onTry && " To see what another move would have done, play it on the board."}</p>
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
          <LineKey sans={lineShown} />
          {m.mine && BAD.includes(m.class) && <HabitLine review={review} tags={m.tags} />}
          {m.mine && BAD.includes(m.class) && onTry && (
            <p>
              <button type="button" className="link-btn" onClick={onTry}>
                Try another move here
              </button>
            </p>
          )}
          {m.mine && BAD.includes(m.class) && <Vote id={`${review.game.id}-${m.ply}`} kind={mainTag(m.tags)?.tag ?? "no_reason"} />}
        </>
      )}
      {index === review.moves.length - 1 && <p className="coach-end">Game over: {review.game.ending === "Resigned" ? "lost by resignation" : review.game.ending.charAt(0).toLowerCase() + review.game.ending.slice(1)}.</p>}
      </Notation>
    </div>
  );
}

// "Try your own move": from any position of a finished game, play a move and see what the engine makes of it, in the
// same words as the review. For a few moves only: it's for checking an idea from this game, not a board to play on
// (and not one to follow a game being played right now with).
import { useEffect, useRef, useState } from "react";
import type { Tried } from "../analysis/tryMove";
import { ClassIcon } from "../components/ClassIcon";
import { Notation } from "../components/Notation";
import type { TryMove } from "../library/explore";
import { answer, asTry, capturedOn, tagSentence, telling } from "../lib/explain";
import { CLASS_META, moveLabel } from "../lib/format";
import { playUci, sanOf } from "../lib/rules";
import type { Color, Move } from "../types";

/** How many moves, both sides together, can be played from a position of the game. */
export const MAX_TRIED = 6;

export interface Step {
  uci: string;
  san: string;
  color: Color;
  ply: number;
  fen: string; // after the move
  tried: Tried | null;
  /** The reasons have been worked out too. */
  settled: boolean;
}

export interface Exploring {
  fen: string; // where it starts
  ply: number; // of the next move
  path: Step[];
  failed: boolean;
}

/** The state of one try-out, and the moves in it. `null` when the board shows the game itself. */
export function useExplore(tryMove: TryMove | undefined) {
  const [state, setState] = useState<Exploring | null>(null);
  const latest = useRef(state);
  latest.current = state;
  const round = useRef(0);

  const open = (fen: string, ply: number) => {
    round.current++;
    setState({ fen, ply, path: [], failed: false });
  };
  const close = () => {
    if (!latest.current) return;
    round.current++;
    setState(null);
  };
  /** Plays `uci` on the board shown: the try-out's, or the position given when there isn't one yet. */
  const play = (uci: string, from?: { fen: string; ply: number }) => {
    const now = from ? { ...from, path: [], failed: false } : latest.current;
    if (!now || !tryMove) return;
    if (from) round.current++;
    const fen = now.path.at(-1)?.fen ?? now.fen;
    const next = playUci(fen, uci);
    if (!next || now.path.length >= MAX_TRIED) return;
    const at = now.path.length;
    const step: Step = { uci, san: sanOf(fen, uci), color: fen.split(" ")[1] === "w" ? "white" : "black", ply: now.ply + at, fen: next, tried: null, settled: false };
    setState({ ...now, path: [...now.path, step], failed: false });
    const mine = round.current;
    const tell = (tried: Tried | null, settled: boolean) =>
      setState((s) => {
        // Taken back, or left, since it was asked.
        if (!s || round.current !== mine || s.path[at]?.fen !== next) return s;
        return { ...s, failed: s.failed || !tried, path: s.path.map((x, i) => (i === at ? { ...x, tried, settled } : x)) };
      });
    tryMove(fen, uci, (early) => tell(early, false)).then(
      (tried) => tell(tried, true),
      () => tell(null, true),
    );
  };
  const back = () => setState((s) => s && { ...s, path: s.path.slice(0, -1), failed: false });
  return { state, open, close, play, back };
}

// What a move allowed says why it fails; what it missed would give the answer away.
const spoils = (tag: string) => tag.startsWith("missed_");

/** Why a move that was tried doesn't work, in one sentence, without giving the answer away. Null while it isn't known. */
export function whyNot(tried: Tried, move: { san: string; uci: string; fen: string }): string | null {
  for (const t of tried.tags) {
    const sentence = spoils(t.tag) ? null : tagSentence(t, { best: null } as Move);
    if (sentence) return asTry(sentence);
  }
  if (tried.over === "stalemate") return "It leaves your opponent with no legal moves: stalemate, a draw.";
  const text = tried.reply ? answer(move.fen, tried.reply.san, capturedOn(move)) : "";
  return telling(text) ? `Your opponent's best answer is ${text}.` : null;
}

/** The reason behind the last wrong try, once the engine has looked at it. */
export function WhyNot({ fen, uci, tryMove }: { fen: string; uci: string; tryMove: TryMove }) {
  const [why, setWhy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setWhy(null);
    tryMove(fen, uci).then(
      (tried) => live && tried && setWhy(whyNot(tried, { uci, san: sanOf(fen, uci), fen: playUci(fen, uci)! })),
      () => undefined, // without the engine, the try is still marked wrong
    );
    return () => {
      live = false;
    };
  }, [fen, uci, tryMove]);
  return why ? <span className="coach-why"> <Notation>{why}</Notation></span> : null;
}

const pct = (n: number) => `${Math.round(n)}%`;

/** The note beside the board while you try moves out. */
export function ExploreCard({
  state,
  me,
  opponent,
  played,
  onPlay,
  onBack,
  onClose,
}: {
  state: Exploring;
  me: Color;
  opponent: string;
  /** The move played here in the game and your chances after it, to compare the first try with. */
  played: { san: string; uci: string; mine: boolean; chances: number } | null;
  onPlay: (uci: string) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const last = state.path.at(-1);
  const leave = (
    <button type="button" className="btn btn--quiet" onClick={onClose}>
      Back to the game
    </button>
  );
  if (!last) {
    const side = state.fen.split(" ")[1] === "w" ? "white" : "black";
    return (
      <div className="coach coach--answer" aria-live="polite">
        <Notation>
          <h2>Play any move for {side}.</h2>
          <p>
            See where it would have led.{played ? ` In the game, ${played.mine ? "you" : opponent} played ${moveLabel(state.ply, played.san, side)}.` : ""}
          </p>
          <div className="coach-actions">{leave}</div>
        </Notation>
      </div>
    );
  }
  const { tried } = last;
  const mine = last.color === me;
  const yours = (n: number) => (mine ? n : 100 - n);
  const full = state.path.length >= MAX_TRIED;
  const first = state.path.length === 1 && played;
  const lines: string[] = [];
  if (tried) {
    if (tried.over === "checkmate") lines.push(mine ? "That's checkmate: you'd have won." : "That's checkmate: you'd have lost.");
    else {
      const [a, b] = [pct(yours(tried.before)), pct(yours(tried.after))];
      lines.push(a === b ? `Your winning chances stay at ${b}.` : `Your winning chances go from ${a} to ${b}.`);
      if (tried.over) lines.push(tried.over === "stalemate" ? "That's stalemate, a draw." : "Neither side has enough pieces left to give mate: a draw.");
    }
    if (mine) {
      for (const t of tried.tags) {
        const sentence = tagSentence(t, { best: tried.best } as Move);
        if (sentence) lines.push(asTry(sentence));
      }
      if (first && last.uci === played.uci) lines.push("That's what you played in the game.");
      else if (first && played.mine && !tried.over) lines.push(`In the game, ${played.san} left you at ${pct(played.chances)}.`);
      if (tried.isBest && !tried.over) lines.push("It's the engine's choice too.");
      else if (tried.best && !tried.over) lines.push(`${tried.before - tried.after < 2 ? "It's as good as" : "The engine would play"} ${tried.best}${tried.before - tried.after < 2 ? ", the engine's choice" : ""}.`);
    }
    if (tried.reply) lines.push(mine ? `${opponent}'s best answer: ${answer(last.fen, tried.reply.san, capturedOn(last))}.` : `Your best answer: ${tried.reply.san}.`);
  }
  return (
    <div className="coach coach--answer" aria-live="polite">
      <Notation>
        <h2 className="coach-move">
          {tried && <ClassIcon cls={tried.cls} size={20} />}
          <span>What if {moveLabel(last.ply, last.san, last.color)}?</span>
          {tried && <span className={`coach-class coach-class--${tried.cls}`}>{CLASS_META[tried.cls].label}</span>}
        </h2>
        {!tried && !state.failed && <p className="muted">The engine is looking…</p>}
        {!tried && state.failed && <p>The chess engine couldn't look at this move. Check your connection, then try it again.</p>}
        {lines.map((l) => (
          <p key={l}>{l}</p>
        ))}
        {tried && !last.settled && <p className="muted">Working out why…</p>}
        {full && <p className="muted">That's as far as this goes. Take a move back to try something else.</p>}
        <div className="coach-actions">
          {tried?.reply && !full && (
            <button type="button" className="btn" onClick={() => onPlay(tried.reply!.uci)}>
              Play {tried.reply.san}
            </button>
          )}
          <button type="button" className="btn" onClick={onBack}>
            Undo
          </button>
          {leave}
        </div>
      </Notation>
    </div>
  );
}

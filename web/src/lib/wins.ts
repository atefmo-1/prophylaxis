// "Win your won games": the games you were winning and didn't win, each from the last point you were winning. You play
// it out against Maia at your opponent's rating (library/opponent.ts), which defends and slips about as well as people
// do: in positions like these it won 65% of the time where chess.com players under 1300 won 64% (ml/results/playout.md).
// The moves are drawn by chance, so it can't be used to follow a game being played right now.
import type { Color, GameReview } from "../types";
import type { Tried } from "../analysis/tryMove";
import { position } from "./rules";

/** Chances that count as winning: on two of your turns running, so one wild moment doesn't count. */
export const WINNING = 80;
/** From your sixth move on: an opening trap that worked for a move isn't a won game. */
const FROM_PLY = 10;
const HISTORY = 8; // the positions Maia looks at

export interface WonGame {
  game: string;
  url: string;
  /** The move you're about to play, counted in half-moves from 1, as in the review. */
  ply: number;
  color: Color;
  chances: number;
  /** The position, after up to seven before it, oldest first. */
  fens: string[];
  opponent: string;
  rating: number;
  oppRating: number;
  ending: string;
  t: number;
}

/** Where you were last winning in a game you didn't win, with you to move. Null if you never were. */
export function wonGame(review: GameReview): WonGame | null {
  const { game: g, moves } = review;
  if (g.result === "win") return null;
  const fens = [review.start_fen, ...moves.map((m) => m.fen)];
  const wins = [review.start_win_white, ...moves.map((m) => m.win_white)].map((w) => (g.color === "white" ? w : 100 - w));
  const mine = (i: number) => fens[i].split(" ")[1] === g.color[0];
  for (let i = fens.length - 1; i >= FROM_PLY; i--) {
    if (!mine(i) || wins[i] < WINNING || wins[i - 2] < WINNING || outcome(fens.slice(i, i + 1), g.color)) continue;
    return {
      game: g.id, url: g.url, ply: i + 1, color: g.color, chances: wins[i], fens: fens.slice(Math.max(0, i - HISTORY + 1), i + 1),
      opponent: g.opponent, rating: g.rating, oppRating: g.opp_rating, ending: g.ending, t: g.t,
    };
  }
  return null;
}

export type Outcome = "won" | "lost" | "stalemate" | "repetition" | "fifty" | "material";

/** How a game is over for `me` after these positions (the one played from first), or null while it goes on. */
export function outcome(fens: string[], me: Color): Outcome | null {
  const last = position(fens[fens.length - 1]);
  if (last.isCheckmate()) return last.turn === me ? "lost" : "won";
  if (last.isStalemate()) return "stalemate";
  if (last.isInsufficientMaterial()) return "material";
  if (last.halfmoves >= 100) return "fifty";
  const key = (fen: string) => fen.split(" ").slice(0, 4).join(" ");
  const now = key(fens[fens.length - 1]);
  return fens.filter((f) => key(f) === now).length >= 3 ? "repetition" : null;
}

/** One move by its chance: `r` from 0 to 1. */
export function pick(chances: Map<string, number>, r: number): string | null {
  let left = r;
  let last: string | null = null;
  for (const [uci, p] of chances) {
    last = uci;
    if ((left -= p) < 0) return uci;
  }
  return last;
}

/** Whether a move let the win slip: worth stopping the game for. Not once the win is already gone. */
export const slipped = (t: Pick<Tried, "before" | "after">) => t.before >= 70 && t.before - t.after >= 15 && t.after < WINNING;

// --- What is remembered ---------------------------------------------------------------------------------------------

export const WINS_KEY = "prophylaxis.wins.v1";

export interface Replay {
  game: string;
  plays: number;
  won: boolean;
  last: number;
}

const parse = (value: string | null): Replay[] => {
  try {
    const list: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(list) ? list.filter((r): r is Replay => typeof r?.game === "string") : [];
  } catch {
    return [];
  }
};

export function loadReplays(): Map<string, Replay> {
  try {
    return new Map(parse(localStorage.getItem(WINS_KEY)).map((r) => [r.game, r]));
  } catch {
    return new Map(); // storage is refused
  }
}

export function recordReplay(game: string, won: boolean, now = Date.now()) {
  const all = loadReplays();
  const before = all.get(game);
  all.set(game, { game, plays: (before?.plays ?? 0) + 1, won: won || !!before?.won, last: now });
  try {
    localStorage.setItem(WINS_KEY, JSON.stringify([...all.values()]));
  } catch {
    // Not remembered, then.
  }
}

/** Two saved lists put together (library/moving.ts): a game won on either side is won. */
export function mergeReplays(a: string, b: string): string {
  const all = new Map<string, Replay>();
  for (const r of [...parse(a), ...parse(b)]) {
    const other = all.get(r.game);
    all.set(r.game, other ? { game: r.game, plays: Math.max(r.plays, other.plays), won: r.won || other.won, last: Math.max(r.last, other.last) } : r);
  }
  return JSON.stringify([...all.values()]);
}

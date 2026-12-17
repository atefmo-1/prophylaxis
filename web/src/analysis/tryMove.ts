// "What if I'd played this instead?" One move from a position of a finished game, judged by the same engine depth and
// the same rules as a review (review.ts), so a move tried here gets the grade and the reason it would have got in the game.
import type { Position } from "chessops/chess";
import { makeFen } from "chessops/fen";
import { makeSan } from "chessops/san";
import { makeUci } from "chessops/util";
import type { MoveClass, MoveTag } from "../types";
import { position } from "../lib/rules";
import type { Analyser } from "./engine";
import { classify, lineCpWhite, lineWinWhite, pov, type Line } from "./grading";
import { ALLOWED_MIN_LOSS, detect, ignoredThreat, passed, toMove } from "./motifs";
import { EXTEND_MIN_LOSS, EXTEND_PLIES, extendLine, NODES } from "./review";
import { refineTags, type TacticModel } from "./tactics";

export interface Tried {
  /** Winning chances (0-100) of the side that moved, before and after. */
  before: number;
  after: number;
  cls: MoveClass;
  /** The engine's own choice here, and whether this was it. */
  best: string | null;
  isBest: boolean;
  /** What the move allowed or missed. Empty until the reasons have been worked out, and for moves that lose little. */
  tags: MoveTag[];
  /** The other side's best answer, if the game goes on. */
  reply: { san: string; uci: string } | null;
  over: "checkmate" | "stalemate" | "draw" | null;
}

/** What the engine has read, kept while positions of one game are explored: going back costs nothing. */
export type Reads = Map<string, Line[]>;

const fenOf = (p: Position) => makeFen(p.toSetup());

/**
 * Judges `uci` in `fen`. `early` hears the chances and the best answer as soon as they are known; the reasons take a few
 * more searches. Null if the move isn't legal.
 */
export async function tryMove(
  engine: Analyser,
  fen: string,
  uci: string,
  { tactics = null, reads = new Map(), early }: { tactics?: TacticModel | null; reads?: Reads; early?: (t: Tried) => void } = {},
): Promise<Tried | null> {
  const before = position(fen);
  const move = toMove(before, uci);
  if (!move || !before.isLegal(move)) return null;
  const after = before.clone();
  after.play(move);
  const white = before.turn === "white";

  const read = async (p: Position) => {
    const key = fenOf(p);
    const known = reads.get(key);
    if (known) return known;
    const lines = await engine.analyse(key, 2, NODES);
    reads.set(key, lines);
    return lines;
  };
  const over = after.isCheckmate() ? "checkmate" : after.isStalemate() ? "stalemate" : after.isInsufficientMaterial() ? "draw" : null;
  let lb = await read(before);
  let la = over ? null : await read(after);
  if (!lb[0] || (la && !la[0])) return null; // the engine had nothing to say

  const winBefore = pov(lineWinWhite(lb[0]), white);
  const winAfter = over === "checkmate" ? 100 : over ? 50 : pov(lineWinWhite(la![0]), white);
  const loss = Math.max(0, winBefore - winAfter);
  const cpAfter = over === "checkmate" ? (white ? 100_000 : -100_000) : over ? 0 : lineCpWhite(la![0]);
  const bestMove = toMove(before, lb[0].pv[0]);
  const isBest = over === "checkmate" || (!!bestMove && makeUci(bestMove) === makeUci(move));
  const replyUci = la?.[0].pv[0];
  const replyMove = replyUci ? toMove(after, replyUci) : null;
  const tried: Tried = {
    before: winBefore,
    after: winAfter,
    cls: classify(loss, isBest, Math.max(0, (lineCpWhite(lb[0]) - cpAfter) * (white ? 1 : -1))),
    best: bestMove ? makeSan(before, bestMove) : null,
    isBest,
    tags: [],
    reply: replyMove && replyUci ? { san: makeSan(after, replyMove), uci: replyUci } : null,
    over,
  };
  if (loss < EXTEND_MIN_LOSS) return tried;
  early?.(tried);

  const whole = async (p: Position, lines: Line[]) => {
    if (lines[0].pv.length >= EXTEND_PLIES) return lines;
    const longer = [await extendLine(engine, fenOf(p), lines[0], 0), ...lines.slice(1)];
    reads.set(fenOf(p), longer);
    return longer;
  };
  lb = await whole(before, lb);
  if (la) la = await whole(after, la);
  let tags = detect(before, move, lb, la, loss, null, null);
  if (tactics) tags = await refineTags(tactics, tags, before, uci, lb, la).catch(() => tags);
  const pass = loss >= ALLOWED_MIN_LOSS ? passed(before) : null;
  if (pass) {
    const found = (await whole(pass, await read(pass)))[0];
    const threat = ignoredThreat(before, move, la, found, loss);
    if (threat) tags = [...tags.filter(([t, d]) => !(t === "lost_pawn" && d.move === threat[1].move)), threat];
  }
  return { ...tried, tags: tags.map(([tag, detail]) => ({ tag, detail })) };
}

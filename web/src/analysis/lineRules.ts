// Three tactics checked on the engine's line itself: a trapped piece, a skewer and a discovered attack. Each has an
// exact meaning that can be read off the moves. A port of ml/tactics/line_rules.py, checked against the same fixtures.
import { between } from "chessops/attacks";
import type { Position } from "chessops/chess";
import type { NormalMove, Piece, Square } from "chessops/types";
import { captured, exchange, VALUES, winsOn } from "./grading";
import { passed, toMove } from "./motifs";
import { modelLine } from "./planes";

const SLIDERS = new Set(["bishop", "rook", "queen"]);
const value = (p: Piece) => (p.role === "king" ? 99 : VALUES[p.role]);
const isCastling = (pos: Position, m: NormalMove) => {
  const p = pos.board.get(m.from);
  if (p?.role !== "king") return false;
  const target = pos.board.get(m.to);
  return target?.color === p.color || Math.abs((m.from & 7) - (m.to & 7)) > 1;
};

/** The piece of the side to move on `square` is lost: it can be won where it stands, and wherever it goes, or
 *  whatever it takes, more is lost than gained. A pinned piece is pinned, not trapped; a king or pawn doesn't count. */
export function isTrapped(pos: Position, square: Square): boolean {
  const piece = pos.board.get(square);
  if (!piece || piece.role === "pawn" || piece.role === "king" || pos.ctx().blockers.has(square)) return false;
  const staying = passed(pos);
  if (!staying || winsOn(staying, square) <= 0) return false;
  for (const to of pos.dests(square)) {
    const move: NormalMove = { from: square, to };
    const after = pos.clone();
    after.play(move);
    if (captured(pos, move) - winsOn(after, to) >= 0) return false;
  }
  return true;
}

/** The themes found in an engine line (UCI) whose first move is the side to move's. */
export function lineRules(pos: Position, ucis: string[]): Set<string> {
  const at: Position[] = [pos.clone()]; // at[i]: the position before move i
  const line: NormalMove[] = [];
  for (const uci of modelLine(pos, ucis)) {
    const p = at[at.length - 1].clone();
    const move = toMove(p, uci);
    if (!move || !p.isLegal(move)) break;
    line.push(move);
    p.play(move);
    at.push(p);
  }
  const found = new Set<string>();
  for (let i = 0; i < line.length; i += 2) {
    const move = line[i];
    const before = at[i];
    if (!isCastling(before, move) && at[i + 1].ctx().checkers.without(move.to).nonEmpty()) found.add("discoveredAttack"); // a discovered check
    if (i < 2 || captured(before, move) === 0) continue;
    const mine = line[i - 2];
    const reply = line[i - 1];
    const behind = before.board.get(move.to); // none if taken en passant
    // Where the captured piece stood before the reply: it may have been the piece that moved.
    if (behind && isTrapped(at[i - 1], reply.to === move.to ? reply.from : move.to)) found.add("trappedPiece");
    if (!SLIDERS.has(before.board.getRole(move.from)!)) continue;
    const path = between(move.from, move.to);
    // Discovered: the punisher's previous move opened the line this capture runs along.
    if (path.has(mine.from) && !isCastling(at[i - 2], mine) && reply.to !== move.to) found.add("discoveredAttack");
    // Skewer: a more valuable piece stepped off the line, and the one behind it falls.
    if (path.has(reply.from) && behind && exchange(before, move) > 0 && value(at[i - 1].board.get(reply.from)!) > value(behind)) found.add("skewer");
  }
  return found;
}

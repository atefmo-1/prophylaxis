// The tactic drawn on the board: after a move, thin arrows to every piece of the other side that it newly attacks
// (the moved piece, or a piece it uncovers), continued through to a second piece behind, which is how a fork,
// a discovered attack, a pin or a skewer looks.
import { attacks, ray } from "chessops/attacks";
import type { Position } from "chessops/chess";
import { makeSquare } from "chessops/util";
import type { Role, Square } from "chessops/types";
import type { Arrow } from "../components/Board";
import { playUci, position, uciOfSan } from "./rules";

const VALUE: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 100 };
const SLIDERS: Role[] = ["bishop", "rook", "queen"];

function attacked(pos: Position, by: "white" | "black"): Map<Square, Square[]> {
  const out = new Map<Square, Square[]>();
  for (const from of pos.board[by]) {
    for (const to of attacks(pos.board.get(from)!, from, pos.board.occupied)) {
      if (pos.board.get(to)?.color === (by === "white" ? "black" : "white")) out.set(to, [...(out.get(to) ?? []), from]);
    }
  }
  return out;
}

/** The move's arrow plus what it attacks, in `brush` (the move) and its target brush. */
export function tacticArrows(fen: string, uci: string, brush: "best" | "threat"): Arrow[] {
  const after = playUci(fen, uci);
  if (!after) return [];
  const before = position(fen);
  const pos = position(after);
  const mover = before.turn;
  const target = brush === "best" ? "bestTarget" : "threatTarget";
  const old = attacked(before, mover);
  const arrows: Arrow[] = [{ uci, brush }];
  const seen = new Set<string>();
  for (const [victim, attackers] of attacked(pos, mover)) {
    const piece = pos.board.get(victim)!;
    const defended = pos.kingAttackers(victim, piece.color, pos.board.occupied).nonEmpty();
    for (const from of attackers) {
      const isNew = !(old.get(victim) ?? []).includes(from);
      const worth = VALUE[piece.role] >= 3 || !defended;
      if (!isNew || !worth || from === victim) continue;
      const line = `${makeSquare(from)}${makeSquare(victim)}`;
      if (line === uci || seen.has(line)) continue;
      seen.add(line);
      arrows.push({ uci: line, brush: target });
      // A slider's line goes on: a second piece of theirs right behind is what a pin or a skewer wins.
      if (SLIDERS.includes(pos.board.get(from)!.role)) {
        const behind = [...ray(from, victim)].filter((s) => s !== from && s !== victim && between(from, victim, s));
        const next = behind.sort((a, b) => dist(victim, a) - dist(victim, b)).find((s) => pos.board.has(s));
        if (next !== undefined && pos.board.get(next)!.color === piece.color && VALUE[pos.board.get(next)!.role] >= 3) {
          arrows.push({ uci: `${makeSquare(from)}${makeSquare(next)}`, brush: target });
        }
      }
    }
  }
  return arrows;
}

const dist = (a: Square, b: Square) => Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 3) - (b >> 3)));
/** `s` lies on the far side of `victim`, as seen from `from`. */
const between = (from: Square, victim: Square, s: Square) => dist(from, s) === dist(from, victim) + dist(victim, s);

/** The start of a line as numbered arrows, all drawn on the position it starts from: 1 the move, 2 the reply, 3 the
 *  move after. The first side's moves in the best move's green, the other side's in blue. Each arrow starts from a
 *  different square (move 3 may start where move 1 lands, which reads as one piece moving on), so the numbers, drawn
 *  on the starting squares, never sit on top of each other. */
export function lineArrows(fen: string, sans: string[], plies = 3): Arrow[] {
  const arrows: Arrow[] = [];
  let at = fen;
  for (const [i, san] of sans.slice(0, plies).entries()) {
    let uci = uciOfSan(at, san);
    const next = uci && playUci(at, uci);
    if (!uci || !next) break;
    // chessops writes castling as the king taking its own rook: draw the king's two-square move instead.
    if (/^O-O/.test(san)) uci = uci.slice(0, 2) + (uci[2] === "h" ? "g" : uci[2] === "a" ? "c" : uci[2]) + uci[3];
    arrows.push({ uci, brush: i % 2 === 0 ? "best" : "reply", label: String(i + 1) });
    at = next;
  }
  return arrows;
}

// Missed tactics whose point is what the move attacks: keep those thin target arrows under the numbered line.
const TARGET_TAGS = new Set(["missed_fork", "missed_pin", "missed_skewer", "missed_discovered_attack", "missed_trapped_piece"]);

/** What the board draws for a better move: the start of its line as numbered arrows (your move, their reply, your
 *  next move), plus what the move attacks when the missed tactic is about that; or, when the engine saved only the
 *  one move, that move and what it attacks. `sans` are the moves the numbered arrows show, for the caption. */
export function betterLine(fen: string, best: string | null, line: string[], tags: { tag: string }[] = []): { arrows: Arrow[]; sans: string[] } {
  const numbered = line.length >= 2 ? lineArrows(fen, line) : [];
  if (numbered.length < 2) return { arrows: best ? tacticArrows(fen, best, "best") : [], sans: [] };
  const targets = best && tags.some((t) => TARGET_TAGS.has(t.tag)) ? tacticArrows(fen, best, "best").slice(1) : [];
  return { arrows: [...targets, ...numbered], sans: line.slice(0, numbered.length) };
}

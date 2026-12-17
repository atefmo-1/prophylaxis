import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { DrawShape } from "chessground/draw";
import type { Key } from "chessground/types";
import { Chess } from "chessops/chess";
import { parseFen } from "chessops/fen";
import { parseSan } from "chessops/san";
import { makeSquare, parseUci } from "chessops/util";
import { useEffect, useRef, useState, type FormEvent } from "react";
import "chessground/assets/chessground.base.css";
import "chessground/assets/chessground.cburnett.css";
import { dragToUci, playUci } from "../lib/rules";
import { play, soundBetween, soundOfTry, type Verdict } from "../lib/sound";
import type { MoveClass } from "../types";
import { ClassIcon } from "./ClassIcon";

export interface Arrow {
  uci: string;
  brush: "best" | "played" | "threat" | "bestTarget" | "threatTarget" | "reply";
  /** A number in a circle on the arrow's starting square: its place in a line of moves. */
  label?: string;
}

export interface Movable {
  color: "white" | "black";
  dests: Map<Key, Key[]>;
  /** Says whether the move was wrong or solved the position, where that's the question: each has its own sound. */
  onMove: (orig: string, dest: string) => Verdict | void;
}

interface Props {
  fen: string;
  orientation: "white" | "black";
  lastMove?: string | null;
  check?: boolean;
  arrows?: Arrow[];
  badge?: { square: string; cls: MoveClass } | null;
  movable?: Movable | null;
  label: string;
  coordinates?: boolean;
  /** Pieces make a sound when they move. For boards the player moves, not ones that play by themselves. */
  sounds?: boolean;
}

const squares = (uci: string): [Key, Key] => [uci.slice(0, 2) as Key, uci.slice(2, 4) as Key];

// Chessground draws arrows as SVG attributes, which can't read CSS variables.
const BRUSHES = {
  best: { key: "best", color: "#629924", opacity: 0.85, lineWidth: 11 },
  played: { key: "played", color: "#3b78c7", opacity: 0.8, lineWidth: 11 },
  threat: { key: "threat", color: "#d43b32", opacity: 0.8, lineWidth: 11 },
  // What a move attacks: thinner and fainter than the move itself.
  bestTarget: { key: "bestTarget", color: "#629924", opacity: 0.5, lineWidth: 6 },
  threatTarget: { key: "threatTarget", color: "#d43b32", opacity: 0.5, lineWidth: 6 },
  // The other side's move in a line of numbered arrows.
  reply: { key: "reply", color: "#3b78c7", opacity: 0.75, lineWidth: 9 },
};

const NO_ARROWS: Arrow[] = [];

// A numbered circle in the top-left corner of a square, over the piece that makes the move. chessground draws a custom
// SVG in a box over the square, 100 units a side.
const badgeSvg = (text: string, color: string) =>
  `<circle cx="24" cy="24" r="17" fill="${color}" stroke="#fff" stroke-width="3"/>` +
  `<text x="24" y="25" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="22" font-weight="700" font-family="system-ui, sans-serif">${text}</text>`;

function config(p: { fen: string; orientation: "white" | "black"; lastMove?: string | null; check: boolean; movable?: Movable | null }) {
  const sideToMove = p.fen.split(" ")[1] === "b" ? "black" : "white";
  return {
    fen: p.fen,
    orientation: p.orientation,
    turnColor: sideToMove,
    lastMove: p.lastMove ? squares(p.lastMove) : undefined,
    check: p.check ? sideToMove : false,
    // Never viewOnly: chessground binds its mouse handlers only if the board starts interactive.
    movable: p.movable
      ? { free: false, color: p.movable.color, dests: p.movable.dests, showDests: true }
      : { color: undefined, dests: new Map() },
    draggable: { enabled: !!p.movable },
    selectable: { enabled: !!p.movable },
  } as const;
}

const shapesFor = (arrows: Arrow[]): DrawShape[] =>
  arrows.map((arrow) => {
    const [orig, dest] = squares(arrow.uci);
    return arrow.label ? { orig, dest, brush: arrow.brush, customSvg: { html: badgeSvg(arrow.label, BRUSHES[arrow.brush].color), center: "orig" as const } } : { orig, dest, brush: arrow.brush };
  });

/** A typed move ("Nf3", "exd5", "e2e4") as its from and to squares, or null when it isn't legal here. */
function readMove(fen: string, text: string): [string, string] | null {
  const pos = parseFen(fen).chain((setup) => Chess.fromSetup(setup));
  if (pos.isErr) return null;
  const typed = text.trim().replace(/[+#!?]+$/, "");
  const move = parseUci(typed.toLowerCase()) ?? parseSan(pos.value, typed.replace(/^0-0(-0)?$/, (m) => m.replace(/0/g, "O")));
  if (!move || !("from" in move) || !pos.value.isLegal(move)) return null;
  return [makeSquare(move.from), makeSquare(move.to)];
}

/**
 * Making a move without a mouse: a field that appears over the bottom of the board when it's reached with Tab, so
 * key moments, practice and puzzles can be played from the keyboard or a screen reader.
 */
function MoveEntry({ fen, movable, onMove }: { fen: string; movable: Movable; onMove: Movable["onMove"] }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const move = readMove(fen, text);
    if (!move || !movable.dests.get(move[0] as Key)?.includes(move[1] as Key)) {
      setError(text.trim() ? `${text.trim()} isn't a legal move here.` : "Type a move, like Nf3.");
      return;
    }
    setText("");
    setError("");
    onMove(move[0], move[1]);
  };
  return (
    <form className="board-type" onSubmit={submit}>
      <label>
        <span>Type your move</span>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. Nf3"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-describedby="board-type-error"
        />
      </label>
      <span id="board-type-error" className="board-type-error" role="status">
        {error}
      </span>
    </form>
  );
}

/** Chessground owns the DOM inside the wrapper; React feeds it config. Optionally playable, with a grade badge. */
export function Board(props: Props) {
  const { fen, orientation, lastMove, check = false, arrows = NO_ARROWS, badge, movable, label, coordinates = true, sounds = false } = props;
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const latest = useRef(props);
  latest.current = props;

  // A move made on the board sounds as the piece lands. The position it leads to then comes back as a new `fen` (if it was
  // the right move), which mustn't sound again.
  const shown = useRef(fen);
  const heard = useRef<string | null>(null);
  const onMove = (orig: string, dest: string) => {
    const p = latest.current;
    const uci = dragToUci(p.fen, orig, dest);
    if (p.sounds) heard.current = playUci(p.fen, uci);
    const verdict = p.movable?.onMove(orig, dest);
    if (p.sounds) play(soundOfTry(p.fen, uci, verdict));
  };

  // Created at the real position, so the first paint never animates in from the starting position.
  useEffect(() => {
    if (!el.current) return;
    const p = latest.current;
    api.current = Chessground(el.current, {
      ...config({ ...p, check: p.check ?? false }),
      coordinates,
      animation: { enabled: !matchMedia("(prefers-reduced-motion: reduce)").matches, duration: 180 },
      highlight: { lastMove: true, check: true },
      events: { move: onMove },
      drawable: { enabled: false, visible: true, brushes: BRUSHES as never, autoShapes: shapesFor(p.arrows ?? NO_ARROWS) },
    });
    return () => {
      api.current?.destroy();
      api.current = null;
    };
  }, []);

  useEffect(() => {
    const board = api.current;
    if (!board) return;
    board.set(config({ fen, orientation, lastMove, check, movable }));
    board.setAutoShapes(shapesFor(arrows));
    if (sounds && fen !== heard.current) play(soundBetween(shown.current, fen, lastMove));
    shown.current = fen;
    heard.current = null;
  }, [fen, orientation, lastMove, check, arrows, movable, sounds]);

  // Badge position: the top-right corner of the square, in board percentages.
  let badgeStyle: React.CSSProperties | undefined;
  if (badge) {
    const file = badge.square.charCodeAt(0) - 97;
    const rank = Number(badge.square[1]) - 1;
    const col = orientation === "white" ? file : 7 - file;
    const row = orientation === "white" ? 7 - rank : rank;
    badgeStyle = { left: `${(col + 1) * 12.5}%`, top: `${row * 12.5}%` };
  }

  return (
    <div className="board">
      <div ref={el} className="board-ground" role="img" aria-label={label} />
      {badge && (
        <span className="board-badge" style={badgeStyle} key={`${fen}${badge.cls}`}>
          <ClassIcon cls={badge.cls} size={26} />
        </span>
      )}
      {movable && <MoveEntry fen={fen} movable={movable} onMove={onMove} />}
    </div>
  );
}

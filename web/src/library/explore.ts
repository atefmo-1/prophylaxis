// The engine behind "what if I'd played this?" and "why doesn't this work?": one engine of its own, started the first
// time a move is tried, so it never waits behind the games being reviewed, and let go once it hasn't been used for a while.
import { EnginePool } from "../analysis/pool";
import { tryMove, type Reads, type Tried } from "../analysis/tryMove";
import { startEngine } from "./device";
import { getTactics } from "./reviewer";

const IDLE_MS = 2 * 60 * 1000;

let engine: Promise<EnginePool> | null = null;
let reads: Reads = new Map();
let busy = 0;
let idle: ReturnType<typeof setTimeout> | undefined;

function start(): Promise<EnginePool> {
  if (engine) return engine;
  const starting = startEngine().then((e) => new EnginePool([e], startEngine));
  starting.catch(() => void (engine = null)); // the next move tries again
  return (engine = starting);
}

function rest() {
  const done = engine;
  engine = null;
  reads = new Map();
  void done?.then((pool) => pool.engines[0].stop("it wasn't needed any more"), () => undefined);
}

export type TryMove = (fen: string, uci: string, early?: (t: Tried) => void) => Promise<Tried | null>;

/** Judges one move from a position of a finished game (analysis/tryMove.ts). Rejects if the engine can't run. */
export const exploreMove: TryMove = async (fen, uci, early) => {
  clearTimeout(idle);
  busy++;
  try {
    const [pool, tactics] = await Promise.all([start(), getTactics()]);
    return await tryMove(pool, fen, uci, { tactics, reads, early });
  } finally {
    if (--busy === 0) idle = setTimeout(rest, IDLE_MS);
  }
};

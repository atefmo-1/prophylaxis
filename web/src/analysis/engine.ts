// A small UCI client for Stockfish running in a Web Worker (or anything that speaks UCI line by line).
import type { Line } from "./grading";

export interface UciTransport {
  send(command: string): void;
  onLine(handler: (line: string) => void): void;
  /** Called when the engine breaks in a way the page is told about: its script didn't load, or it crashed. */
  onFail?(handler: (reason: string) => void): void;
  close?(): void;
}

/** An engine that didn't start, or that stopped working: the game it was reading is fine, so it can be tried again. */
export class EngineFailed extends Error {}

// A working engine reports every depth it finishes: the longest it was ever quiet was 0.4 s with six engines on a laptop,
// and 1.4 s with 24. Counted in checks rather than by the clock, so a laptop that slept doesn't look like a stuck engine.
const CHECK_MS = 5_000;
const SILENT_CHECKS = 6; // 30 s without a word

export function workerTransport(worker: Worker): UciTransport {
  return {
    send: (c) => worker.postMessage(c),
    onLine: (h) => {
      worker.onmessage = (e: MessageEvent) => h(String(e.data));
    },
    onFail: (h) => {
      worker.onerror = (e) => {
        e.preventDefault(); // reported here, not as an error of the page
        h(e.message || "its script didn't load");
      };
    },
    close: () => worker.terminate(),
  };
}

/**
 * Anything that reads positions: one engine, or several side by side (pool.ts). A game's searches are split into
 * `lanes`; each lane's searches run in order on one engine, which starts the game cleared, so the same game gets the
 * same answers every time on the same device.
 */
export interface Analyser {
  readonly lanes: number;
  newGame(lane: number): void;
  analyse(fen: string, multipv: number, nodes: number, lane?: number): Promise<Line[]>;
}

/** Serialises searches; each resolves with the final line per MultiPV slot, scores from white's side. */
export class Engine implements Analyser {
  readonly lanes = 1;
  private queue: Promise<unknown> = Promise.resolve();
  private listener: ((line: string) => void) | null = null;
  private quiet = 0; // checks in a row without a word
  readonly ready: Promise<void>;
  private broken: Promise<never>; // rejects when the engine fails, so nothing waits for an answer that can't come
  private fail!: (e: EngineFailed) => void;

  constructor(private io: UciTransport) {
    this.broken = new Promise((_, reject) => (this.fail = reject));
    this.broken.catch(() => undefined);
    io.onLine((line) => {
      this.quiet = 0;
      this.listener?.(line);
    });
    io.onFail?.((reason) => this.stop(reason));
    this.ready = this.waitFor("uciok", "uci").then(() => this.waitFor("readyok", "isready"));
    this.ready.catch(() => undefined); // whoever uses the engine is told
  }

  /** Gives up on this engine: whatever it was asked, and whatever it's asked from now on, fails with EngineFailed. */
  stop(reason: string) {
    this.fail(new EngineFailed(`The chess engine stopped: ${reason}`));
    this.io.close?.();
  }

  /** Waits for the engine's answer; an engine that breaks, or says nothing for too long, is given up on. */
  private async answer(answered: Promise<void>): Promise<void> {
    this.quiet = 0;
    const watch = setInterval(() => {
      if (++this.quiet >= SILENT_CHECKS) this.stop("it went silent");
    }, CHECK_MS);
    try {
      await Promise.race([answered, this.broken]);
    } finally {
      clearInterval(watch);
    }
  }

  private waitFor(token: string, command: string): Promise<void> {
    const answered = new Promise<void>((resolve) => {
      this.listener = (line) => {
        if (line.startsWith(token)) resolve();
      };
      this.io.send(command);
    });
    return this.answer(answered);
  }

  /** Forgets what earlier games taught the engine. */
  newGame() {
    this.enqueue(async () => {
      await this.ready;
      this.io.send("ucinewgame");
      await this.waitFor("readyok", "isready");
    }).catch(() => undefined); // a broken engine says so at the next search
  }

  analyse(fen: string, multipv: number, nodes: number): Promise<Line[]> {
    return this.enqueue(async () => {
      await this.ready;
      const whiteToMove = fen.split(" ")[1] === "w";
      const lines = new Map<number, Line>();
      const done = new Promise<void>((resolve) => {
        this.listener = (line) => {
          if (line.startsWith("bestmove")) return resolve();
          if (!line.startsWith("info") || !line.includes(" pv ")) return;
          const t = line.split(" ");
          const k = Number(t[t.indexOf("multipv") + 1] || 1);
          const s = t.indexOf("score");
          if (s < 0) return;
          const value = Number(t[s + 2]);
          const sign = whiteToMove ? 1 : -1;
          lines.set(k, {
            cp: t[s + 1] === "cp" ? sign * value : null,
            mate: t[s + 1] === "mate" ? sign * value : null,
            pv: t.slice(t.indexOf("pv") + 1),
          });
        };
      });
      this.io.send(`setoption name MultiPV value ${multipv}`);
      this.io.send(`position fen ${fen}`);
      this.io.send(`go nodes ${nodes}`);
      await this.answer(done);
      return [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l);
    });
  }

  private enqueue<T>(run: () => Promise<T>): Promise<T> {
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }
}

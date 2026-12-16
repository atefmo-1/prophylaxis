// What happens when an engine breaks: its work goes to a new one, and nothing is left waiting.
import { describe, expect, it } from "vitest";
import { Engine, EngineFailed, type UciTransport } from "./engine";
import { Cancelled, EnginePool } from "./pool";

const FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** An engine that answers every search with the same line, or breaks at its nth search (0: it never starts). */
function fake(breaksAt = Infinity) {
  let say: (line: string) => void = () => undefined;
  let fail: (reason: string) => void = () => undefined;
  let searches = 0;
  const io: UciTransport = {
    onLine: (h) => (say = h),
    onFail: (h) => (fail = h),
    send: (c) =>
      queueMicrotask(() => {
        if (breaksAt === 0) return fail("no script");
        if (c === "uci") say("uciok");
        if (c === "isready") say("readyok");
        if (!c.startsWith("go")) return;
        if (++searches >= breaksAt) return fail("out of memory");
        say("info depth 1 multipv 1 score cp 20 pv e2e4");
        say("bestmove e2e4");
      }),
  };
  return new Engine(io);
}
const read = (pool: EnginePool, lane = 0) => pool.analyse(FEN, 1, 1000, lane);

describe("an engine that breaks", () => {
  it("fails what it was asked, and whatever it is asked afterwards", async () => {
    const engine = fake(2);
    await engine.analyse(FEN, 1, 1000);
    await expect(engine.analyse(FEN, 1, 1000)).rejects.toThrow(EngineFailed);
    engine.newGame();
    await expect(engine.analyse(FEN, 1, 1000)).rejects.toThrow(EngineFailed);
  });

  it("is ready never, if it doesn't start", async () => {
    await expect(fake(0).ready).rejects.toThrow("no script");
  });

  it("can be given up on when it says nothing", async () => {
    const silent = new Engine({ onLine: () => undefined, send: () => undefined });
    silent.stop("it took too long to start");
    await expect(silent.ready).rejects.toThrow("too long");
  });
});

describe("a pool with a broken engine", () => {
  it("replaces it and reads the position again", async () => {
    let started = 0;
    const pool = new EnginePool([fake(2), fake()], async () => (started++, fake()));
    const found = await Promise.all([read(pool), read(pool), read(pool), read(pool, 1)]);
    expect(found.map((l) => l[0].pv[0])).toEqual(["e2e4", "e2e4", "e2e4", "e2e4"]);
    expect(started).toBe(1);
  });

  it("lets everything waiting go when there's no new engine, after asking once, and can be used again", async () => {
    let asked = 0;
    let available = false;
    const pool = new EnginePool([fake(1)], async () => {
      asked++;
      if (!available) throw new EngineFailed("no engine");
      return fake();
    });
    const results = await Promise.allSettled([read(pool), read(pool), read(pool)]);
    expect(results.map((r) => r.status === "rejected" && (r.reason as Error).message)).toEqual(["no engine", "no engine", "no engine"]);
    expect(asked).toBe(1);
    available = true;
    expect((await read(pool))[0].cp).toBe(20);
  });

  it("gives up on a position that breaks a new engine too, without calling it an engine failure", async () => {
    const pool = new EnginePool([fake(1)], async () => fake(1));
    const e = await read(pool).catch((x: unknown) => x);
    expect(e).not.toBeInstanceOf(EngineFailed);
    expect((e as Error).message).toMatch(/can't read this position/);
  });

  it("still tells a stopped game from a broken engine", async () => {
    const pool = new EnginePool([fake()]);
    const waiting = read(pool);
    pool.cancel();
    await expect(waiting).rejects.toThrow(Cancelled);
  });
});

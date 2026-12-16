// What happens when an engine breaks: its work goes to a new one, and nothing is left waiting.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Engine, EngineFailed, type UciTransport } from "./engine";
import { Cancelled, EnginePool } from "./pool";

const FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** An engine that answers every search with the same line, or breaks at its nth search (0: it never starts), or goes quiet. */
function fake(breaksAt = Infinity, how: "crash" | "silence" = "crash") {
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
        if (++searches >= breaksAt) return how === "crash" ? fail("out of memory") : undefined;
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

  it("gives up on a game whose position breaks a new engine too, without calling it an engine failure", async () => {
    let started = 0;
    const pool = new EnginePool([fake(1)], async () => (started++, fake(started === 1 ? 1 : Infinity)));
    const results = await Promise.allSettled([read(pool), read(pool)]); // two positions of one game
    for (const r of results) {
      const e = (r as PromiseRejectedResult).reason as Error;
      expect(e).not.toBeInstanceOf(EngineFailed);
      expect(e.message).toMatch(/can't read this position/);
    }
    expect(started).toBe(1);
    expect((await read(pool))[0].cp).toBe(20); // the next game starts with a new engine
    expect(pool.replaced).toBe(2);
  });

  it("still tells a stopped game from a broken engine", async () => {
    const pool = new EnginePool([fake()]);
    const waiting = read(pool);
    pool.cancel();
    await expect(waiting).rejects.toThrow(Cancelled);
  });
});

describe("an engine that goes silent", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("is given up on after 30 seconds without a word, not before", async () => {
    let outcome = "waiting";
    const search = fake(1, "silence").analyse(FEN, 1, 1000);
    search.catch((e: Error) => (outcome = e.message));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(outcome).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(outcome).toMatch(/went silent/);
    await expect(search).rejects.toThrow(EngineFailed);
  });

  it("is left alone while it keeps reporting, however long it takes", async () => {
    let say: (line: string) => void = () => undefined;
    const slow = new Engine({
      onLine: (h) => (say = h),
      send: (c) => queueMicrotask(() => (c === "uci" ? say("uciok") : c === "isready" && say("readyok"))),
    });
    const search = slow.analyse(FEN, 1, 1000);
    for (let depth = 1; depth <= 10; depth++) {
      await vi.advanceTimersByTimeAsync(25_000);
      say(`info depth ${depth} multipv 1 score cp ${depth} pv e2e4`);
    }
    say("bestmove e2e4");
    expect((await search)[0].cp).toBe(10);
    expect(vi.getTimerCount()).toBe(0); // nothing keeps checking a finished search
  });

  it("is replaced, and its position read again", async () => {
    const pool = new EnginePool([fake(2, "silence")], async () => fake());
    const searches = Promise.all([read(pool), read(pool), read(pool)]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await searches).map((l) => l[0].cp)).toEqual([20, 20, 20]);
    expect(pool.replaced).toBe(1);
  });
});

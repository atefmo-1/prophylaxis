// Win your won games: which games count, where they start, how a played-out game ends, and what is remembered.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { GameReview } from "../types";
import { loadReplays, mergeReplays, outcome, pick, recordReplay, slipped, wonGame, WINNING, WINS_KEY } from "./wins";

const sample: GameReview[] = JSON.parse(readFileSync("public/sample/reviews.json", "utf8")).map((s: { review: GameReview }) => s.review);

describe("the games you were winning and didn't win", () => {
  const found = sample.map(wonGame).filter((g) => g !== null);

  it("finds them in the sample player's games", () => {
    expect(found.map((g) => g.game)).toEqual(["s06", "s15", "s16", "s20", "s24", "s32"]);
  });

  it("never a game you won", () => {
    for (const r of sample.filter((r) => r.game.result === "win")) expect(wonGame(r)).toBeNull();
  });

  it("starts on your move, at the last point you were winning two moves running, after the opening", () => {
    for (const g of found) {
      const review = sample.find((r) => r.game.id === g.game)!;
      const fens = [review.start_fen, ...review.moves.map((m) => m.fen)];
      const mine = (w: number) => (g.color === "white" ? w : 100 - w);
      const wins = [review.start_win_white, ...review.moves.map((m) => m.win_white)].map(mine);
      const at = g.ply - 1;
      expect(g.fens.at(-1)).toBe(fens[at]);
      expect(fens[at].split(" ")[1]).toBe(g.color[0]);
      expect(at).toBeGreaterThanOrEqual(10);
      expect(Math.min(wins[at], wins[at - 2])).toBeGreaterThanOrEqual(WINNING);
      // and never later in the game
      for (let i = at + 2; i < fens.length; i += 2) expect(Math.min(wins[i], wins[i - 2])).toBeLessThan(WINNING);
      expect(g.fens.length).toBeLessThanOrEqual(8);
    }
  });
});

describe("how a played-out game ends", () => {
  it("checkmate, either way", () => {
    expect(outcome(["6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "R5k1/5ppp/8/8/8/8/8/6K1 b - - 1 1"], "white")).toBe("won");
    expect(outcome(["R5k1/5ppp/8/8/8/8/8/6K1 b - - 1 1"], "black")).toBe("lost");
  });
  it("draws", () => {
    expect(outcome(["7k/5Q2/6K1/8/8/8/8/8 b - - 0 1"], "white")).toBe("stalemate");
    expect(outcome(["7k/8/6K1/8/8/8/8/8 b - - 0 1"], "white")).toBe("material");
    expect(outcome(["7k/8/6K1/8/8/8/8/R7 b - - 100 80"], "white")).toBe("fifty");
    const a = "7k/8/6K1/8/8/8/8/R7 b - - 1 1";
    const b = "6k1/8/6K1/8/8/8/8/R7 w - - 2 2";
    expect(outcome([a, b, a, b], "white")).toBeNull();
    expect(outcome([a, b, a, b, a], "white")).toBe("repetition");
  });
  it("otherwise it goes on", () => {
    expect(outcome(["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"], "white")).toBeNull();
  });
});

describe("the bot's move", () => {
  const chances = new Map([["e2e4", 0.5], ["d2d4", 0.3], ["g1f3", 0.2]]);
  it("is drawn by its chance", () => {
    expect(pick(chances, 0)).toBe("e2e4");
    expect(pick(chances, 0.49)).toBe("e2e4");
    expect(pick(chances, 0.5)).toBe("d2d4");
    expect(pick(chances, 0.85)).toBe("g1f3");
    expect(pick(chances, 0.99999)).toBe("g1f3");
    expect(pick(new Map(), 0.5)).toBeNull();
  });
});

describe("a slip", () => {
  it("is a real drop out of a winning position", () => {
    expect(slipped({ before: 91, after: 15 })).toBe(true);
    expect(slipped({ before: 95, after: 82 })).toBe(false); // still winning
    expect(slipped({ before: 90, after: 78 })).toBe(false); // a small step
    expect(slipped({ before: 60, after: 20 })).toBe(false); // the win was already gone
  });
});

describe("what is remembered", () => {
  it("counts plays and keeps a win", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    recordReplay("s06", false, 1);
    recordReplay("s06", true, 2);
    recordReplay("s06", false, 3);
    expect(loadReplays().get("s06")).toEqual({ game: "s06", plays: 3, won: true, last: 3 });
    expect(JSON.parse(store.get(WINS_KEY)!)).toHaveLength(1);
    vi.unstubAllGlobals();
  });
  it("two devices' lists put together keep every win", () => {
    const a = JSON.stringify([{ game: "x", plays: 2, won: false, last: 5 }, { game: "y", plays: 1, won: true, last: 1 }]);
    const b = JSON.stringify([{ game: "x", plays: 1, won: true, last: 3 }]);
    expect(JSON.parse(mergeReplays(a, b))).toEqual([
      { game: "x", plays: 2, won: true, last: 5 },
      { game: "y", plays: 1, won: true, last: 1 },
    ]);
    expect(mergeReplays("not json", b)).toBe(b);
  });
});

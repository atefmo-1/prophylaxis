// A move tried on the board is judged as the review would judge it, and says nothing that gives an answer away.
import { describe, expect, it } from "vitest";
import { whyNot } from "../review/explore";
import type { Analyser } from "./engine";
import type { Line } from "./grading";
import { tryMove, type Tried } from "./tryMove";

// White to move; the queen can take a defended pawn on b7, which loses it to the bishop, or play Qe2.
const FEN = "rn1qkbnr/pbpppppp/1p6/8/4P3/1Q6/PPPP1PPP/RNB1KBNR w KQkq - 0 3";

/** An engine that answers from a list, and remembers what it was asked. */
function engine(answers: Record<string, Line>) {
  const asked: string[] = [];
  const it: Analyser = {
    lanes: 1,
    newGame: () => undefined,
    analyse: async (fen) => {
      asked.push(fen);
      const board = fen.split(" ")[0];
      const line = answers[board];
      return line ? [line] : [{ cp: 0, mate: null, pv: [] }];
    },
  };
  return { it, asked };
}
const START = FEN.split(" ")[0];
const AFTER_QXF7 = "rn1qkbnr/pbpppQpp/1p6/8/4P3/8/PPPP1PPP/RNB1KBNR";

describe("trying a move", () => {
  it("grades a blunder, names it and gives the best answer", async () => {
    const { it: e } = engine({
      [START]: { cp: 40, mate: null, pv: ["g1f3", "e7e6", "b1c3"] },
      [AFTER_QXF7]: { cp: -900, mate: null, pv: ["e8f7", "g1f3", "e7e6", "b1c3"] },
    });
    let early: Tried | null = null;
    const tried = await tryMove(e, FEN, "b3f7", { early: (t) => (early = t) });
    expect(tried).toMatchObject({ cls: "blunder", isBest: false, best: "Nf3", reply: { san: "Kxf7", uci: "e8f7" }, over: null });
    expect(tried!.before).toBeGreaterThan(50);
    expect(tried!.after).toBeLessThan(5);
    expect(tried!.tags.map((t) => t.tag)).toContain("hanging_piece");
    expect(early).toMatchObject({ cls: "blunder", tags: [] }); // the chances are told first, the reasons follow
  });

  it("keeps the engine's own choice as the best move, in one search per position", async () => {
    const { it: e, asked } = engine({ [START]: { cp: 40, mate: null, pv: ["g1f3"] } });
    const reads = new Map();
    const first = await tryMove(e, FEN, "g1f3", { reads });
    expect(first).toMatchObject({ cls: "best", isBest: true, best: "Nf3", tags: [] });
    expect(asked).toHaveLength(2);
    await tryMove(e, FEN, "g1f3", { reads });
    expect(asked).toHaveLength(2);
  });

  it("knows mate and stalemate without asking what comes next", async () => {
    const { it: e, asked } = engine({ "6k1/5ppp/8/8/8/8/8/R5K1": { cp: null, mate: 1, pv: ["a1a8"] }, "7k/8/6K1/8/8/8/8/5Q2": { cp: 900, mate: null, pv: ["f1f7"] } });
    expect(await tryMove(e, "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "a1a8")).toMatchObject({ over: "checkmate", after: 100, cls: "best", reply: null });
    expect(await tryMove(e, "7k/8/6K1/8/8/8/8/5Q2 w - - 0 1", "f1f7")).toMatchObject({ over: "stalemate", after: 50, reply: null });
    expect(asked.some((fen) => /^(R5k1|7k\/5Q2)/.test(fen) && fen.includes(" b "))).toBe(false); // the ended games themselves
  });

  it("refuses a move that isn't legal", async () => {
    expect(await tryMove(engine({}).it, FEN, "b3b8")).toBeNull();
  });
});

describe("why a try doesn't work", () => {
  const move = { san: "Qxf7+", uci: "b3f7", fen: `${AFTER_QXF7} b KQkq - 0 3` };
  const tried = (tags: Tried["tags"], reply: Tried["reply"] = { san: "Kxf7", uci: "e8f7" }): Tried => ({ before: 50, after: 5, cls: "blunder", best: "Nf3", isBest: false, tags, reply, over: null });
  it("says what the move allowed, never what it missed", () => {
    expect(whyNot(tried([{ tag: "missed_mate", detail: { in: 1 } }, { tag: "hanging_piece", detail: { piece: "queen", square: "f7" } }]), move)).toMatch(/^It leaves your queen on f7 where it can be taken/);
    expect(whyNot(tried([{ tag: "missed_free_piece", detail: { piece: "rook" } }]), { ...move, san: "Qf7+" })).toBe("Your opponent's best answer is Kxf7, taking your queen.");
  });
  it("says nothing when the answer is a quiet move", () => {
    expect(whyNot(tried([], { san: "Nc6", uci: "b8c6" }), { ...move, fen: "rn1qkbnr/pbpppppp/1p6/8/4P3/8/PPPPQPPP/RNB1KBNR b KQkq - 1 3" })).toBeNull();
  });
});

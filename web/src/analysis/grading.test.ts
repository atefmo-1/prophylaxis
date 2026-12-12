import { describe, expect, it } from "vitest";
import { Chess } from "chessops/chess";
import { parseFen } from "chessops/fen";
import type { NormalMove } from "chessops/types";
import { parseUci } from "chessops/util";
import { classify, exchange, gameAccuracy, isBrilliant, lineWinWhite, moveAccuracy, winFromCp } from "./grading";

const position = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
const move = (uci: string) => parseUci(uci) as NormalMove;

describe("winFromCp", () => {
  it("is 50 for a level position", () => {
    expect(winFromCp(0)).toBe(50);
  });

  it("is symmetric: +x for one side is -x for the other", () => {
    for (const cp of [1, 35, 100, 250, 800, 3000]) {
      expect(winFromCp(cp) + winFromCp(-cp)).toBeCloseTo(100, 10);
      expect(winFromCp(cp)).toBeGreaterThan(50);
    }
  });

  it("rises with the evaluation and stays between 0 and 100", () => {
    const cps = [-5000, -1000, -300, -100, -10, 0, 10, 100, 300, 1000, 5000];
    const wins = cps.map(winFromCp);
    for (let i = 1; i < wins.length; i++) expect(wins[i]).toBeGreaterThan(wins[i - 1]);
    expect(Math.min(...wins)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...wins)).toBeLessThanOrEqual(100);
    expect(winFromCp(5000)).toBeGreaterThan(99.9);
  });

  it("gives Lichess's curve: a pawn up is about 59%", () => {
    expect(winFromCp(100)).toBeCloseTo(59.1, 1);
  });

  it("counts a forced mate as certain, whatever the centipawns say", () => {
    expect(lineWinWhite({ cp: null, mate: 3 })).toBe(100);
    expect(lineWinWhite({ cp: 500, mate: -2 })).toBe(0);
    expect(lineWinWhite({ cp: null, mate: null })).toBe(50);
  });
});

describe("classify", () => {
  it("calls the engine's move best, whatever the loss", () => {
    expect(classify(0, true)).toBe("best");
    expect(classify(30, true, 400)).toBe("best");
  });

  it("puts each drop in winning chances in its band, lower bound inclusive", () => {
    const cases: [number, string][] = [
      [0, "excellent"],
      [1.99, "excellent"],
      [2, "good"],
      [4.99, "good"],
      [5, "inaccuracy"],
      [9.99, "inaccuracy"],
      [10, "mistake"],
      [19.99, "mistake"],
      [20, "blunder"],
      [100, "blunder"],
    ];
    for (const [loss, want] of cases) expect(classify(loss, false), `loss ${loss}`).toBe(want);
  });

  it("drops Excellent to Good once 30 centipawns or more are given up", () => {
    expect(classify(1, false, 29)).toBe("excellent");
    expect(classify(1, false, 30)).toBe("good");
  });

  it("only uses the centipawns to demote Excellent", () => {
    expect(classify(3, false, 500)).toBe("good");
    expect(classify(12, false, 0)).toBe("mistake");
    expect(classify(25, false, 0)).toBe("blunder");
  });
});

describe("moveAccuracy", () => {
  it("is 100 when the move keeps or improves the position", () => {
    expect(moveAccuracy(50, 50)).toBe(100);
    expect(moveAccuracy(40, 70)).toBe(100);
  });

  it("stays within 0-100 and falls as the drop grows", () => {
    let prev = 100;
    for (let drop = 1; drop <= 100; drop++) {
      const acc = moveAccuracy(100, 100 - drop);
      expect(acc).toBeGreaterThanOrEqual(0);
      expect(acc).toBeLessThanOrEqual(100);
      expect(acc).toBeLessThanOrEqual(prev);
      prev = acc;
    }
    expect(moveAccuracy(60, 59)).toBeLessThan(100);
  });

  it("is 0 for throwing away a won game", () => {
    expect(moveAccuracy(100, 0)).toBe(0);
  });

  it("depends only on the size of the drop", () => {
    expect(moveAccuracy(80, 70)).toBeCloseTo(moveAccuracy(50, 40), 10);
  });
});

describe("gameAccuracy", () => {
  it("needs at least two moves", () => {
    expect(gameAccuracy([])).toEqual([null, null]);
    expect(gameAccuracy([50])).toEqual([null, null]);
    expect(gameAccuracy([50, 50])).toEqual([null, null]);
  });

  it("gives 100 to both sides when nobody loses anything", () => {
    const [white, black] = gameAccuracy(Array(21).fill(50));
    expect(white).toBeCloseTo(100, 10);
    expect(black).toBeCloseTo(100, 10);
  });

  it("charges a blunder to the side that played it", () => {
    // White blunders on move 1 (50 -> 20), then nobody changes anything.
    const [white, black] = gameAccuracy([50, 20, 20, 20, 20, 20]);
    expect(white).toBeLessThan(90);
    expect(black).toBeCloseTo(100, 10);
  });

  it("is the same game seen from the other side when black moves first", () => {
    const whiteBlunders = gameAccuracy([50, 20, 20, 20, 20, 20]);
    const blackBlunders = gameAccuracy([50, 80, 80, 80, 80, 80], false);
    expect(blackBlunders[0]).toBeCloseTo(whiteBlunders[1]!, 10);
    expect(blackBlunders[1]).toBeCloseTo(whiteBlunders[0]!, 10);
  });

  it("scores the side with more and bigger mistakes lower", () => {
    // White drops 10 then 15 points on its moves; black drops 5 once.
    const win = [50, 40, 45, 45, 45, 30, 30, 30, 30, 30, 30, 30];
    const [white, black] = gameAccuracy(win);
    expect(white).not.toBeNull();
    expect(black).not.toBeNull();
    expect(white!).toBeLessThan(black!);
    for (const acc of [white!, black!]) {
      expect(acc).toBeGreaterThanOrEqual(0);
      expect(acc).toBeLessThanOrEqual(100);
    }
  });
});

describe("exchange", () => {
  it("wins a loose piece outright", () => {
    expect(exchange(position("4k3/8/8/3n4/8/8/8/3QK3 w - - 0 1"), move("d1d5"))).toBe(3);
  });

  it("counts the recapture: a pawn takes a knight defended by a pawn", () => {
    expect(exchange(position("4k3/8/4p3/3n4/4P3/8/8/4K3 w - - 0 1"), move("e4d5"))).toBe(2);
  });

  it("loses the queen for a pawn when the pawn is defended", () => {
    expect(exchange(position("4k3/8/4p3/3p4/8/8/8/3QK3 w - - 0 1"), move("d1d5"))).toBe(-8);
  });

  it("keeps trading while it pays: Rxd5 Nxd5 cxd5 leaves white a pawn down on the exchange", () => {
    // White wins a pawn and a knight but loses a rook: 1 - 5 + 3 = -1.
    expect(exchange(position("4k3/8/5n2/3p4/2P5/8/8/3RK3 w - - 0 1"), move("d1d5"))).toBe(-1);
  });

  it("assumes the opponent won't recapture at a loss", () => {
    // Qxd5 would lose the queen to exd5, so black lets the knight keep the pawn.
    expect(exchange(position("3qk3/8/8/3p4/4P3/2N5/8/4K3 w - - 0 1"), move("c3d5"))).toBe(1);
  });

  it("takes a pawn en passant", () => {
    expect(exchange(position("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1"), move("e5d6"))).toBe(1);
  });
});

describe("isBrilliant", () => {
  // After 1.e4 e5, Ba6 puts the bishop where b7 takes it for nothing: a real piece sacrifice.
  const open = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";

  it("is a sound piece sacrifice in a balanced position", () => {
    expect(isBrilliant(position(open), move("f1a6"), 55, 55, 0)).toBe(true);
  });

  it("is not a sacrifice that costs winning chances", () => {
    expect(isBrilliant(position(open), move("f1a6"), 55, 52, 3)).toBe(false);
  });

  it("is not a sacrifice when already winning anyway", () => {
    expect(isBrilliant(position(open), move("f1a6"), 95, 95, 0)).toBe(false);
  });

  it("is not a sacrifice that leaves you worse", () => {
    expect(isBrilliant(position(open), move("f1a6"), 45, 45, 0)).toBe(false);
  });

  it("is not a move that gives nothing up", () => {
    expect(isBrilliant(position(open), move("g1f3"), 55, 55, 0)).toBe(false);
  });

  it("is not a pawn sacrifice: too small", () => {
    expect(isBrilliant(position("4k3/8/8/3p4/8/8/2P5/4K3 w - - 0 1"), move("c2c4"), 55, 55, 0)).toBe(false);
  });

  it("is not a piece given up to get out of check", () => {
    // Nc3 blocks the bishop's check and is taken for nothing, but there was no choice to make.
    expect(isBrilliant(position("4k3/8/8/8/1b6/8/8/1N2K3 w - - 0 1"), move("b1c3"), 55, 55, 0)).toBe(false);
  });
});

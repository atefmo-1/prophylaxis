// What the best answer to a mistake does, and what a game's ending says: only facts anyone can check on the board or clock.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { GameReview } from "../types";
import { endingNote } from "./coach";
import { answer, plainReason, telling } from "./explain";

describe("what the best answer does", () => {
  const cases: [string, string, string | null, string][] = [
    ["r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR w KQkq - 0 3", "Qh5", null, "Qh5"], // f7 is a pawn, e5 is defended
    ["rnbqkb1r/pppp1ppp/5n2/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3", "d4", null, "d4"],
    ["rnbqkb1r/pppp1ppp/5n2/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3", "e5", null, "e5, attacking your knight"],
    ["4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1", "Rxd5", null, "Rxd5, taking your knight"],
    ["4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1", "Rxd5", "d5", "Rxd5, taking back"],
    ["4k3/4n3/8/8/8/8/8/3QK3 w - - 0 1", "Qa4+", null, "Qa4+, with check"],
    ["6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "Ra8#", null, "Ra8#, checkmate"],
    ["r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", "O-O", null, "O-O"],
    ["4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2", "exd6", null, "exd6, taking your pawn"],
  ];
  for (const [fen, san, on, text] of cases) it(`${san} in ${fen.split(" ")[0]}`, () => expect(answer(fen, san, on)).toBe(text));

  it("is left out when it says nothing", () => {
    expect(telling("Nc6")).toBe(false);
    expect(telling("exf6, taking back")).toBe(false);
    expect(plainReason({ san: "Kf1", uci: "e1f1", fen: "4k3/8/8/8/8/8/8/5K2 b - - 1 1", reply_line: ["Kd7"] })).toBeNull();
  });
});

describe("what the ending says", () => {
  const sample = (JSON.parse(readFileSync(new URL("../../public/sample/reviews.json", import.meta.url), "utf8")) as { review: GameReview }[]).map((s) => s.review);
  const game = (id: string) => structuredClone(sample.find((r) => r.game.id === id)!);
  const draw = (ending: string, win: number) => {
    const r = game("s29");
    Object.assign(r.game, { result: "draw", ending });
    r.moves.at(-1)!.win_white = r.game.color === "white" ? win : 100 - win;
    return endingNote(r);
  };

  it("points out a won position lost on time", () => expect(endingNote(game("s15"))).toMatch(/^You were winning when your time ran out/));
  it("points out a loss with most of the clock unused", () => expect(endingNote(game("s29"))).toMatch(/of your 10:00 left/));
  it("leaves a loss alone when the clock was used", () => expect(endingNote(game("s10"))).toBeNull());
  it("has nothing to say about a win", () => expect(sample.filter((r) => r.game.result === "win" && endingNote(r))).toEqual([]));
  it("points out a draw from a won position, and only from one", () => {
    expect(draw("Draw by repetition", 90)).toMatch(/third time/);
    expect(draw("Draw", 90)).toBe("You were winning (90%) when the game was drawn.");
    expect(draw("Draw by repetition", 55)).toBeNull();
  });
  it("knows a daily game has no clock to compare with", () => {
    const r = game("s29");
    r.game.time_control = "1/86400";
    expect(endingNote(r)).toBeNull();
  });
});

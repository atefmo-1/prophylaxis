// Which sound a change of position makes, and that the sounds themselves are clean.
import { describe, expect, it } from "vitest";
import { playUci } from "./rules";
import { render, soundBetween, type Sound } from "./sound";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
/** The positions of a line, from the start. */
const line = (...ucis: string[]) => ucis.reduce((fens, uci) => [...fens, playUci(fens[fens.length - 1], uci)!], [START]);

describe("the sound of a change of position", () => {
  it("is the move's own, one move forward", () => {
    const scandinavian = line("e2e4", "d7d5", "e4d5");
    expect(soundBetween(scandinavian[0], scandinavian[1], "e2e4")).toBe("move");
    expect(soundBetween(scandinavian[2], scandinavian[3], "e4d5")).toBe("capture");
    const castles = line("e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5", "e1g1");
    expect(soundBetween(castles[6], castles[7], "e1g1")).toBe("castle");
    const enPassant = line("e2e4", "a7a6", "e4e5", "d7d5", "e5d6");
    expect(soundBetween(enPassant[4], enPassant[5], "e5d6")).toBe("capture");
  });

  it("is a check's for a check or mate, even when it captures", () => {
    const mate = line("e2e4", "e7e5", "d1h5", "b8c6", "f1c4", "g8f6", "h5f7");
    expect(soundBetween(mate[6], mate[7], "h5f7")).toBe("check");
    expect(soundBetween(mate[0], mate[7], "h5f7")).toBe("check"); // a jump to it, too
  });

  it("is a piece being put down when going back or jumping within a game", () => {
    const f = line("e2e4", "d7d5", "e4d5", "d8d5");
    expect(soundBetween(f[4], f[3], "e4d5")).toBe("move");
    expect(soundBetween(f[1], f[0], null)).toBe("move"); // back to the start, where no last move is shown
    expect(soundBetween(f[0], f[4], "d8d5")).toBe("move");
  });

  it("is nothing when no piece moved, or another game's position is put up", () => {
    const f = line("e2e4", "e7e5", "g1f3", "b8c6");
    expect(soundBetween(f[1], f[1], "e2e4")).toBeNull();
    expect(soundBetween(f[4], "r5k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 30", null)).toBeNull();
  });
});

describe("the sounds", () => {
  const all: Sound[] = ["move", "capture", "castle", "check"];
  it.each(all)("%s is short, never distorts, and starts and ends in silence", (name) => {
    const s = render(name, 48_000);
    const peak = s.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    expect(s.length / 48_000).toBeLessThan(0.5);
    expect(peak).toBeGreaterThan(0.15);
    expect(peak).toBeLessThan(0.9);
    expect(Math.abs(s[0])).toBeLessThan(0.001);
    expect(Math.abs(s[s.length - 1])).toBeLessThan(0.001);
  });
});

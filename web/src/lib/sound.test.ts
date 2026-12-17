// Which sound a change of position makes, and that the sounds themselves are clean.
import { describe, expect, it } from "vitest";
import { playUci } from "./rules";
import { render, soundBetween, soundOf, soundOfTry, type Sound } from "./sound";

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

  it("is mate's for a mate, even when it captures", () => {
    const mate = line("e2e4", "e7e5", "d1h5", "b8c6", "f1c4", "g8f6", "h5f7");
    expect(soundBetween(mate[6], mate[7], "h5f7")).toBe("mate");
    expect(soundBetween(mate[0], mate[7], "h5f7")).toBe("mate"); // a jump to it, too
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

describe("the sound of one move", () => {
  it.each<[string, Sound, string, string]>([
    ["a check", "check", "rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3", "f1b5"],
    ["a check that captures", "check", "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4", "c4f7"],
    ["castling", "castle", "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 6 5", "e1g1"],
    ["a new queen", "promote", "8/4P1kp/6p1/8/8/3K2P1/7P/8 w - - 0 1", "e7e8q"],
    ["a new queen that checks", "promote", "6k1/4P2p/6p1/8/8/3K2P1/7P/8 w - - 0 1", "e7e8q"],
    ["a new queen that mates", "mate", "6k1/4Pppp/8/8/8/3K2P1/7P/8 w - - 0 1", "e7e8q"],
    ["stalemate", "draw", "7k/5K2/8/8/8/8/6Q1/8 w - - 0 1", "g2g6"],
    ["a capture that leaves two kings", "draw", "8/8/8/4k3/3P4/8/8/3K4 b - - 0 1", "e5d4"],
  ])("%s: %s", (_, sound, fen, uci) => expect(soundOf(fen, uci)).toBe(sound));

  it("says wrong or solved when that's the question, but mate is always mate", () => {
    expect(soundOfTry(START, "e2e4", "wrong")).toBe("wrong");
    expect(soundOfTry(START, "e2e4", "solved")).toBe("solved");
    expect(soundOfTry(START, "e2e4")).toBe("move");
    expect(soundOfTry("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1", "d1d8", "solved")).toBe("mate");
  });
});

describe("the sounds", () => {
  const all: Sound[] = ["move", "capture", "castle", "check", "promote", "mate", "draw", "wrong", "solved"];
  it.each(all)("%s is short, never distorts, and starts and ends in silence", (name) => {
    const s = render(name, 48_000);
    const peak = s.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    expect(s.length / 48_000).toBeLessThan(name === "mate" ? 2.5 : 1.5);
    expect(peak).toBeGreaterThan(0.15);
    expect(peak).toBeLessThan(0.9);
    expect(Math.abs(s[0])).toBeLessThan(0.001);
    expect(Math.abs(s[s.length - 1])).toBeLessThan(0.001);
  });
});

import { describe, expect, it } from "vitest";
import { timePressureS } from "./motifs";

describe("timePressureS", () => {
  it("is a minute when the clock is unknown or the game is 4 minutes or longer", () => {
    expect(timePressureS(null)).toBe(60);
    expect(timePressureS(240)).toBe(60);
    expect(timePressureS(600)).toBe(60);
  });

  it("is a quarter of the starting clock in shorter games, so bullet isn't all time pressure", () => {
    expect(timePressureS(60)).toBe(15);
    expect(timePressureS(180)).toBe(45);
  });
});

import { describe, expect, it } from "vitest";
import { merged } from "./moving";

const item = (game: string, last: number, s = 2) => ({ game, ply: 10, s, d: 5, last, reps: 1, lapses: 0, due: last + 1 });
const practice = "coach.practice.v1";

describe("what is kept when both addresses have something", () => {
  it("takes what only the old address has", () => {
    expect(merged("prophylaxis.player", null, "ana")).toBe("ana");
  });

  it("keeps a position's latest attempt, whichever side it's on, and every other position", () => {
    const mine = JSON.stringify([item("a", 500), item("b", 100)]);
    const theirs = JSON.stringify([item("a", 200), item("b", 300), item("c", 1)]);
    const both = JSON.parse(merged(practice, mine, theirs)) as { game: string; last: number }[];
    expect(Object.fromEntries(both.map((i) => [i.game, i.last]))).toEqual({ a: 500, b: 300, c: 1 });
  });

  it("puts practice attempts in order, without counting one twice", () => {
    const at = (t: number) => ({ game: "a", ply: 10, t, grade: 3, expected: null });
    const log = JSON.parse(merged("coach.practice.log.v1", JSON.stringify([at(3), at(1)]), JSON.stringify([at(2), at(1)]))) as { t: number }[];
    expect(log.map((l) => l.t)).toEqual([1, 2, 3]);
  });

  it("remembers puzzles seen at either address and the new one's level", () => {
    const mine = JSON.stringify({ level: { fork: 900 }, seen: ["x"] });
    const theirs = JSON.stringify({ level: { fork: 700, pin: 600 }, seen: ["y", "x"] });
    expect(JSON.parse(merged("prophylaxis.puzzles.v1", mine, theirs))).toEqual({ level: { fork: 900, pin: 600 }, seen: ["y", "x"] });
  });

  it("joins lists of names, keeps newer settings, and replaces the sample player with the real one", () => {
    expect(JSON.parse(merged("prophylaxis.compared.ana", '["bo"]', '["cy","bo"]'))).toEqual(["cy", "bo"]);
    expect(merged("coach.theme", "dark", "light")).toBe("dark");
    expect(merged("prophylaxis.player", "bo", "ana")).toBe("bo");
    expect(merged("prophylaxis.player", "sample-player", "ana")).toBe("ana");
  });

  it("isn't stopped by something unreadable", () => {
    expect(JSON.parse(merged(practice, "{broken", JSON.stringify([item("a", 1)])))).toHaveLength(1);
    expect(JSON.parse(merged("coach.votes.v1", "{}", '["v"]'))).toEqual(["v"]);
  });
});

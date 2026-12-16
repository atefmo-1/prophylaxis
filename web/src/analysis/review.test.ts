// A review that fails part way: the page is told why, and then hears nothing more about that game.
import { readFileSync } from "node:fs";
import { setupPosition } from "chessops/variant";
import { parseFen } from "chessops/fen";
import { makeUci } from "chessops/util";
import { describe, expect, it } from "vitest";
import { EngineFailed, type Analyser } from "./engine";
import type { Line } from "./grading";
import { buildReview, type ChessComGame } from "./review";

const game = (JSON.parse(readFileSync(new URL("../../public/sample/games.json", import.meta.url), "utf8")).games as ChessComGame[])[0];
const later = () => new Promise((r) => setTimeout(r, 5));

/** Two lanes that find each side winning in turn, so there are mistakes to look into. `breaks` picks the search that fails. */
function engines(breaks: (multipv: number) => boolean): Analyser {
  let broken = false;
  return {
    lanes: 2,
    newGame: () => undefined,
    analyse: async (fen, multipv) => {
      if (!broken && breaks(multipv)) {
        broken = true;
        throw new EngineFailed("no engine");
      }
      await later();
      const pos = setupPosition("chess", parseFen(fen).unwrap()).unwrap();
      const moves = [...pos.allDests()].flatMap(([from, dests]) => [...dests].map((to) => makeUci({ from, to })));
      const cp = (pos.fullmoves + (pos.turn === "white" ? 0 : 1)) % 2 ? 200 : -200; // white throws it away every other move
      return moves.slice(0, multipv).map((uci): Line => ({ cp, mate: null, pv: Array<string>(12).fill(uci) }));
    },
  };
}

async function review(breaks: (multipv: number) => boolean) {
  const heard: string[] = [];
  const outcome = await buildReview(game, "sample-player", engines(breaks), null, (_done, _total, stage) => void heard.push(stage)).catch((e: Error) => e);
  const atTheEnd = heard.length;
  await later();
  await later();
  return { outcome, heard, after: heard.length - atTheEnd };
}

describe("a review", () => {
  it("reports both stages when nothing fails", async () => {
    const { outcome, heard, after } = await review(() => false);
    expect(outcome).not.toBeInstanceOf(Error);
    expect(heard).toContain("positions");
    expect(heard.filter((s) => s === "retries").length).toBeGreaterThan(1); // so that one can fail while others go on
    expect(after).toBe(0);
  });

  it("reports nothing more once reading a position has failed", async () => {
    const { outcome, after } = await review(() => true);
    expect(outcome).toBeInstanceOf(EngineFailed);
    expect(after).toBe(0);
  });

  it("reports nothing more once looking for better moves has failed", async () => {
    const { outcome, heard, after } = await review((multipv) => multipv > 2);
    expect(outcome).toBeInstanceOf(EngineFailed);
    expect(heard).not.toContain("retries");
    expect(after).toBe(0);
  });
});

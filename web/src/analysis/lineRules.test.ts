import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Chess } from "chessops/chess";
import { parseFen } from "chessops/fen";
import { describe, expect, it } from "vitest";
import { lineRules } from "./lineRules";

const at = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
const cases = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../ml/tests/fixtures/line-rules.json"), "utf8")) as {
  fen: string;
  line: string[];
  rules: string[];
}[];

describe("lineRules", () => {
  it("finds what the Python rules find, on real mistakes", () => {
    expect(cases.length).toBeGreaterThan(300);
    for (const c of cases) expect([...lineRules(at(c.fen), c.line)].sort(), `${c.fen} ${c.line.join(" ")}`).toEqual(c.rules);
  });

  it("calls it a skewer only with the more valuable piece in front", () => {
    expect(lineRules(at("4r3/8/8/4k3/8/8/8/1R5K w - - 0 1"), ["b1e1", "e5d6", "e1e8"]).has("skewer")).toBe(true);
    expect(lineRules(at("4k3/8/8/4r3/8/8/8/1R5K w - - 0 1"), ["b1e1", "e5a5", "e1e8"]).has("skewer")).toBe(false);
  });
});

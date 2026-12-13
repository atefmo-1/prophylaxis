import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Overview } from "../types";
import { TAG_INFO } from "./catalog";
import { gameAccuracy, moveAccuracy, pov } from "./grading";
import { interval, overview, practicePositions, rescored, type StoredGame } from "./stats";

// The sample player's saved reviews: what ?demo and the landing page's sample show.
const sample = JSON.parse(readFileSync(new URL("../../public/sample/reviews.json", import.meta.url), "utf8")) as StoredGame[];
const METHOD: Overview["method"] = { engine: "test", nodes: 0, analysis_version: 0 };
const ov = (games: StoredGame[]) => overview(games, "sample", METHOD);
const MISTAKES = ["mistake", "miss", "blunder"];
/** Habits needs this many played games before it fills in (MIN_GAMES in pages/Habits.tsx). */
const HABITS_MIN_GAMES = 5;

describe("interval (Jeffreys)", () => {
  // Reference values: scipy.stats.beta.ppf with a = k + 0.5, b = n - k + 0.5, as src/coach/stats.py computes them.
  const cases: [k: number, n: number, lo90: number, hi90: number, lo95: number, hi95: number][] = [
    [0, 10, 0, 0.170773, 0, 0.217196],
    [3, 10, 0.117329, 0.558127, 0.092695, 0.605818],
    [10, 10, 0.829227, 1, 0.782804, 1],
    [7, 20, 0.196953, 0.533165, 0.172276, 0.567766],
    [1, 1, 0.22852, 1, 0.146746, 1],
    [35, 100, 0.275391, 0.43094, 0.261846, 0.446697],
    [5, 50, 0.046808, 0.186411, 0.039194, 0.205355],
  ];

  it("matches scipy at the 90% level", () => {
    for (const [k, n, lo, hi] of cases) {
      const iv = interval(k, n)!;
      expect(iv.k).toBe(k);
      expect(iv.n).toBe(n);
      expect(iv.rate).toBeCloseTo(k / n, 12);
      expect(iv.lo, `${k}/${n} lo`).toBeCloseTo(lo, 5);
      expect(iv.hi, `${k}/${n} hi`).toBeCloseTo(hi, 5);
    }
  });

  it("matches scipy at the 95% level, away from the ends", () => {
    for (const [k, n, , , lo, hi] of cases) {
      const iv = interval(k, n, 0.95)!;
      if (k > 0) expect(iv.lo, `${k}/${n} lo`).toBeCloseTo(lo, 5);
      if (k < n) expect(iv.hi, `${k}/${n} hi`).toBeCloseTo(hi, 5);
    }
  });

  it("pins the ends at 0 and 1 when nothing or everything happened", () => {
    expect(interval(0, 25)!.lo).toBe(0);
    expect(interval(25, 25)!.hi).toBe(1);
  });

  it("has no interval without any trials", () => {
    expect(interval(0, 0)).toBeNull();
  });

  it("contains the rate, and narrows as games add up", () => {
    let width = 1;
    for (const n of [10, 40, 160, 640]) {
      const iv = interval(Math.round(n * 0.3), n)!;
      expect(iv.lo).toBeLessThanOrEqual(iv.rate);
      expect(iv.hi).toBeGreaterThanOrEqual(iv.rate);
      expect(iv.hi - iv.lo).toBeLessThan(width);
      width = iv.hi - iv.lo;
    }
  });
});

describe("overview on the sample player", () => {
  const o = ov(sample);
  const played = sample.filter((s) => s.review.moves.length > 0);
  const myMoves = played.flatMap((s) => s.review.moves.filter((m) => m.mine).map((m) => ({ m, game: s.review.game.id })));

  it("counts the games and the player's moves", () => {
    expect(o.empty).toBeFalsy();
    expect(o.player.games).toBe(sample.length);
    expect(o.player.played).toBe(played.length);
    expect(o.player.unplayed).toBe(0);
    expect(o.player.moves).toBe(myMoves.length);
    expect(o.player.win + o.player.loss + o.player.draw).toBe(sample.length);
    expect(o.player.username).toBe("sample");
  });

  it("reports every catalogued habit with its occurrences and games", () => {
    const byTag = new Map<string, { count: number; loss: number; games: Set<string> }>();
    for (const { m, game } of myMoves) {
      for (const t of m.tags) {
        if (!TAG_INFO[t.tag]) continue;
        const e = byTag.get(t.tag) ?? { count: 0, loss: 0, games: new Set<string>() };
        e.count += 1;
        e.loss += m.win_loss;
        e.games.add(game);
        byTag.set(t.tag, e);
      }
    }
    expect(o.weaknesses.map((w) => w.tag).sort()).toEqual([...byTag.keys()].sort());
    for (const w of o.weaknesses) {
      const e = byTag.get(w.tag)!;
      expect(w.occurrences, w.tag).toBe(e.count);
      expect(w.games.k, w.tag).toBe(e.games.size);
      expect(w.games.n, w.tag).toBe(played.length);
      expect(w.per_game).toBeCloseTo(e.count / played.length, 10);
      // Cost: winning chances lost to this habit, per game played.
      expect(w.impact, w.tag).toBeCloseTo(e.loss / played.length, 8);
    }
  });

  it("ranks habits seen in two or more games first, each group costliest first", () => {
    expect(o.weaknesses.length).toBeGreaterThan(3);
    const oneOff = (w: (typeof o.weaknesses)[number]) => w.games.k < 2;
    for (let i = 1; i < o.weaknesses.length; i++) {
      const [a, b] = [o.weaknesses[i - 1], o.weaknesses[i]];
      expect(Number(oneOff(a)), b.tag).toBeLessThanOrEqual(Number(oneOff(b)));
      if (oneOff(a) === oneOff(b)) expect(b.impact).toBeLessThanOrEqual(a.impact);
    }
    // The same order from the raw reviews: games each habit showed up in, then winning chances lost to it, summed.
    const cost = new Map<string, number>();
    const seenIn = new Map<string, Set<string>>();
    for (const { m, game } of myMoves)
      for (const t of m.tags)
        if (TAG_INFO[t.tag]) {
          cost.set(t.tag, (cost.get(t.tag) ?? 0) + m.win_loss);
          seenIn.set(t.tag, (seenIn.get(t.tag) ?? new Set()).add(game));
        }
    const once = (tag: string) => Number(seenIn.get(tag)!.size < 2);
    expect(o.weaknesses.map((w) => w.tag)).toEqual([...cost.entries()].sort((a, b) => once(a[0]) - once(b[0]) || b[1] - a[1]).map(([tag]) => tag));
    // Cost, not frequency: somewhere a rarer habit outranks a more common one.
    const outranks = o.weaknesses.some((w, i) => o.weaknesses.slice(i + 1).some((later) => later.occurrences > w.occurrences));
    expect(outranks).toBe(true);
  });

  it("counts each habit in the last 10 games and the 10 before", () => {
    const ids = [...played].sort((a, b) => a.review.game.t - b.review.game.t).map((s) => s.review.game.id);
    const last = ids.slice(-10);
    const prev = ids.slice(-20, -10);
    for (const w of o.weaknesses) {
      const tagged = new Set(myMoves.filter(({ m }) => m.tags.some((t) => t.tag === w.tag)).map(({ game }) => game));
      expect(w.windows.size).toBe(10);
      expect(w.windows.last, w.tag).toBe(last.filter((id) => tagged.has(id)).length);
      expect(w.windows.prev, w.tag).toBe(prev.filter((id) => tagged.has(id)).length);
    }
  });

  it("gives at most four examples per habit, worst first", () => {
    for (const w of o.weaknesses) {
      expect(w.examples.length).toBeGreaterThan(0);
      expect(w.examples.length).toBeLessThanOrEqual(4);
      for (let i = 1; i < w.examples.length; i++) expect(w.examples[i].win_loss).toBeLessThanOrEqual(w.examples[i - 1].win_loss);
    }
  });

  it("does not depend on the order the games are stored in", () => {
    const shuffled = [...sample].reverse();
    const again = ov(shuffled);
    expect(again.weaknesses.map((w) => [w.tag, w.impact])).toEqual(o.weaknesses.map((w) => [w.tag, w.impact]));
    expect(again.player.moves).toBe(o.player.moves);
  });
});

describe("overview before Habits fills in", () => {
  const byTime = [...sample].sort((a, b) => a.review.game.t - b.review.game.t);

  it("is empty with no games", () => {
    expect(ov([]).empty).toBe(true);
  });

  it("counts played games, so Habits waits for the 5th", () => {
    for (let n = 1; n <= HABITS_MIN_GAMES + 1; n++) {
      const o = ov(byTime.slice(0, n));
      expect(o.player.played).toBe(n);
      expect(o.player.played >= HABITS_MIN_GAMES).toBe(n >= HABITS_MIN_GAMES);
    }
  });

  it("does not count a game that ended before a move toward the threshold", () => {
    const four = byTime.slice(0, 4);
    const unplayed: StoredGame = {
      ...four[3],
      review: { ...four[3].review, game: { ...four[3].review.game, id: "unplayed", t: four[3].review.game.t + 3600 }, moves: [] },
    };
    const o = ov([...four, unplayed]);
    expect(o.player.games).toBe(5);
    expect(o.player.played).toBe(4);
    expect(o.player.unplayed).toBe(1);
  });

  it("says 'of your last N' with N the games so far when there are fewer than 10", () => {
    const o = ov(byTime.slice(0, HABITS_MIN_GAMES));
    for (const w of o.weaknesses) {
      expect(w.windows.size).toBe(HABITS_MIN_GAMES);
      expect(w.windows.last).toBeLessThanOrEqual(HABITS_MIN_GAMES);
      expect(w.windows.prev).toBeNull();
    }
  });
});

describe("practicePositions on the sample player", () => {
  const positions = practicePositions(sample);
  const games = new Map(sample.map((s) => [s.review.game.id, s.review]));

  it("collects every mistake of yours that has a better move to find", () => {
    const want = sample.flatMap((s) =>
      s.review.moves.filter((m) => m.mine && MISTAKES.includes(m.class) && m.retry && !m.decided).map((m) => `${s.review.game.id}-${m.ply}`),
    );
    expect(want.length).toBeGreaterThan(0);
    expect(positions.map((p) => p.id).sort()).toEqual(want.sort());
    expect(new Set(positions.map((p) => p.id)).size).toBe(positions.length);
  });

  it("leaves out the opponent's moves, good moves and games already decided", () => {
    for (const p of positions) {
      const m = games.get(p.game)!.moves.find((x) => x.ply === p.ply)!;
      expect(m.mine).toBe(true);
      expect(MISTAKES).toContain(p.class);
      expect(m.decided).toBe(false);
      expect(p.color).toBe(games.get(p.game)!.game.color);
    }
  });

  it("starts from the position before the move, with the move played and what to find instead", () => {
    for (const p of positions) {
      const r = games.get(p.game)!;
      const i = r.moves.findIndex((x) => x.ply === p.ply);
      expect(p.fen).toBe(i === 0 ? r.start_fen : r.moves[i - 1].fen);
      expect(p.uci).toBe(r.moves[i].uci);
      expect(p.accept.length).toBeGreaterThan(0);
      expect(p.accept).not.toContain(p.uci);
      expect(p.before).toBeGreaterThan(p.after);
    }
  });

  it("lists the newest games first, and a game's positions in move order", () => {
    for (let i = 1; i < positions.length; i++) {
      const [a, b] = [positions[i - 1], positions[i]];
      expect(a.t).toBeGreaterThanOrEqual(b.t);
      if (a.game === b.game) expect(a.ply).toBeLessThan(b.ply);
    }
  });
});

describe("rescored", () => {
  it("works out each saved review's accuracies again from the winning chances it kept", () => {
    for (const s of sample.filter((x) => x.review.moves.length >= 2)) {
      const r = rescored(s).review;
      const win = [r.start_win_white, ...r.moves.map((m) => m.win_white)];
      const [white, black] = gameAccuracy(win, r.start_fen.split(" ")[1] !== "b");
      expect(r.game.accuracy).toBe(r.game.color === "white" ? white : black);
      expect(r.game.opp_accuracy).toBe(r.game.color === "white" ? black : white);
      for (const p of r.phases) {
        const accs = r.moves.flatMap((m, i) => (m.mine && m.phase === p.phase ? [moveAccuracy(pov(win[i], m.color === "white"), pov(win[i + 1], m.color === "white"))] : []));
        expect(p.accuracy).toBeCloseTo(accs.reduce((a, b) => a + b, 0) / accs.length, 10);
      }
      // Everything else stays as it was saved.
      expect(r.moves).toBe(s.review.moves);
      expect(rescored(rescored(s))).toEqual(rescored(s));
    }
  });
});

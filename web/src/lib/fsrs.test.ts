import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_DAYS, RETENTION, interval, retrievability, review, type Grade, type Memory } from "./fsrs";
import { gradeOf, loadPractice, loadPracticeLog, recordAttempt } from "./practice";

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 0, 1, 12);
const daysUntilDue = (m: Memory, now: number) => (m.due - now) / DAY;

/** Review on each due date with the same grade; the gaps in days between reviews. */
function gaps(grade: Grade, reviews: number): number[] {
  let m: Memory | null = null;
  let now = START;
  const out: number[] = [];
  for (let i = 0; i < reviews; i++) {
    m = review(m, grade, now);
    out.push(daysUntilDue(m, now));
    now = m.due;
  }
  return out;
}

describe("FSRS scheduling", () => {
  it("schedules a new position 1, 2, 3 or 16 days out by grade (FSRS-5 defaults)", () => {
    const first = ([1, 2, 3, 4] as Grade[]).map((g) => daysUntilDue(review(null, g, START), START));
    expect(first).toEqual([1, 2, 3, 16]);
  });

  it("starts a new memory with one review and no lapses", () => {
    const m = review(null, 3, START);
    expect(m.reps).toBe(1);
    expect(m.lapses).toBe(0);
    expect(m.last).toBe(START);
    expect(m.d).toBeGreaterThanOrEqual(1);
    expect(m.d).toBeLessThanOrEqual(10);
  });

  it("brings a new position that was missed back the next day", () => {
    const missed = review(null, 1, START);
    expect(daysUntilDue(missed, START)).toBe(1);
    expect(missed.lapses).toBe(0); // a lapse is forgetting something learned; a first miss isn't one
  });

  it("makes a miss come back much sooner, and count as a lapse", () => {
    let m: Memory | null = null;
    let now = START;
    for (let i = 0; i < 5; i++) {
      m = review(m, 3, now);
      now = m.due;
    }
    const known = m!;
    const missed = review(known, 1, now);
    const found = review(known, 3, now);
    expect(daysUntilDue(missed, now)).toBeLessThan(daysUntilDue(found, now) / 5);
    expect(missed.lapses).toBe(known.lapses + 1);
    expect(missed.s).toBeLessThan(known.s);
    expect(missed.d).toBeGreaterThan(known.d);
  });

  // The app promises "the next day" only for a position missed the first time. A position found a few times and then
  // missed comes back from its post-lapse stability (9 days in this history, as in the ts-fsrs reference), so the
  // copy says "soon" for those; this pins both halves of that promise.
  it("brings a new missed position back the next day, and a known one back sooner than if found", () => {
    expect(daysUntilDue(review(null, 1, START), START)).toBe(1);
    let m: Memory | null = null;
    let now = START;
    for (let i = 0; i < 5; i++) {
      m = review(m, 3, now);
      now = m.due;
    }
    const missed = daysUntilDue(review(m, 1, now), now);
    expect(missed).toBeGreaterThan(1);
    expect(missed).toBeLessThan(daysUntilDue(review(m, 3, now), now));
  });

  it("never brings a better grade back sooner than a worse one", () => {
    let m: Memory | null = null;
    let now = START;
    for (const g of [3, 2, 3, 4, 1, 3] as Grade[]) {
      const due = ([1, 2, 3, 4] as Grade[]).map((x) => review(m, x, now).due);
      for (let i = 1; i < 4; i++) expect(due[i]).toBeGreaterThan(due[i - 1]);
      m = review(m, g, now);
      now = m.due;
    }
  });

  it("grows the gap with each success on time until it reaches the cap", () => {
    const good = gaps(3, 20);
    const growing = good.slice(0, good.findIndex((d) => d >= MAX_DAYS));
    expect(growing.length).toBeGreaterThan(3);
    for (let i = 1; i < growing.length; i++) expect(growing[i]).toBeGreaterThan(growing[i - 1]);
    for (let i = 1; i < good.length; i++) expect(good[i]).toBeGreaterThanOrEqual(good[i - 1]);
  });

  it("caps the stability-based interval at MAX_DAYS", () => {
    expect(interval(MAX_DAYS * 10)).toBe(MAX_DAYS);
    expect(interval(1e9)).toBe(MAX_DAYS);
  });

  it("goes at most two days past MAX_DAYS, to keep Good a day after Hard and Easy a day after Good", () => {
    // As in the ts-fsrs reference (tests/fixtures/fsrs.json has 367-day gaps): when Hard is already at the cap, Good
    // is pushed to MAX_DAYS + 1 and Easy to MAX_DAYS + 2.
    for (const [grade, cap] of [[3, MAX_DAYS + 1], [4, MAX_DAYS + 2]] as [Grade, number][]) {
      const g = gaps(grade, 40);
      expect(Math.max(...g), `grade ${grade}`).toBe(cap);
      expect(g.at(-1), `grade ${grade}`).toBe(cap);
    }
  });

  it("schedules whole days only, and never the same day", () => {
    let m: Memory | null = null;
    let now = START + 7 * 60 * 60 * 1000; // a review at an odd hour
    for (const g of [1, 1, 2, 3, 1, 4, 2] as Grade[]) {
      m = review(m, g, now);
      const days = daysUntilDue(m, now);
      expect(Number.isInteger(days)).toBe(true);
      expect(days).toBeGreaterThanOrEqual(1);
      now = m.due;
    }
    expect(interval(0.01)).toBe(1);
  });

  it("is due when recall is expected to have fallen to 90%", () => {
    expect(RETENTION).toBe(0.9);
    for (const s of [1, 3, 10, 42, 200]) {
      expect(retrievability(0, s)).toBe(1);
      expect(retrievability(s, s)).toBeCloseTo(RETENTION, 10);
      expect(interval(s)).toBe(s);
    }
  });

  it("asks sooner for a higher target recall", () => {
    expect(interval(30, 0.95)).toBeLessThan(interval(30, 0.9));
    expect(interval(30, 0.8)).toBeGreaterThan(interval(30, 0.9));
  });
});

describe("practice queue", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("grades found first time as Good, found with help as Hard, not found as Again", () => {
    expect(gradeOf(true, true)).toBe(3);
    expect(gradeOf(true, false)).toBe(2);
    expect(gradeOf(false, true)).toBe(1);
    expect(gradeOf(false, false)).toBe(1);
  });

  it("starts empty", () => {
    expect(loadPractice()).toEqual([]);
    expect(loadPracticeLog()).toEqual([]);
  });

  it("brings a missed position back tomorrow and a found one later", () => {
    recordAttempt("g1", 12, gradeOf(false, false), START);
    recordAttempt("g1", 30, gradeOf(true, true), START);
    const [missed, found] = loadPractice();
    expect(missed).toMatchObject({ game: "g1", ply: 12, due: START + DAY });
    expect(found).toMatchObject({ game: "g1", ply: 30, due: START + 3 * DAY });
  });

  it("keeps one entry per position and moves it further out on each find", () => {
    let now = START;
    const due: number[] = [];
    for (let i = 0; i < 4; i++) {
      recordAttempt("g2", 7, 3, now);
      const items = loadPractice();
      expect(items).toHaveLength(1);
      due.push(items[0].due - now);
      now = items[0].due;
    }
    for (let i = 1; i < due.length; i++) expect(due[i]).toBeGreaterThan(due[i - 1]);
    expect(loadPractice()[0].reps).toBe(4);
  });

  it("logs each attempt with the recall the scheduler expected, none for the first", () => {
    recordAttempt("g3", 5, 3, START);
    const due = loadPractice()[0].due;
    recordAttempt("g3", 5, 1, due);
    const log = loadPracticeLog();
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ game: "g3", ply: 5, grade: 3, t: START, expected: null });
    // Reviewed on its due date: about the 90% it was scheduled for.
    expect(log[1].expected).toBeCloseTo(0.9, 1);
  });

  it("keeps a position scheduled before FSRS due when it was", () => {
    const due = START + 5 * DAY;
    store.set("coach.practice.v1", JSON.stringify([{ game: "old", ply: 9, due, streak: 2 }]));
    const [item] = loadPractice();
    expect(item).toMatchObject({ game: "old", ply: 9, due });
    expect(item.s).toBeGreaterThan(0);
    expect(item.last).toBeLessThan(due);
  });

  it("survives storage that is unreadable", () => {
    store.set("coach.practice.v1", "{not json");
    expect(loadPractice()).toEqual([]);
  });
});

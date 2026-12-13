import { describe, expect, it } from "vitest";
import { fetchHits, StatsError, summarize, type Hit } from "./goatcounter";

const ev = (path: string, count: number): Hit => ({ path, event: true, count });

describe("summarize", () => {
  const s = summarize([
    { path: "/", event: false, count: 40 },
    { path: "/habits", event: false, count: 12 },
    ev("player-added/chesscom", 7),
    ev("player-added/lichess", 2),
    ev("games-reviewed/own", 90),
    ev("games-reviewed/compare", 30),
    ev("first-review-done", 6),
    ev("visit/first/no-games", 20),
    ev("visit/2-7-days/own-games", 3),
    ev("vote/yes/allowed_fork", 8),
    ev("vote/no/allowed_fork", 2),
    ev("vote/yes/missed_fork", 3),
    ev("vote/no/allowed_pin", 4),
    ev("vote/yes/no_reason", 1),
    ev("vote/yes/some_new_kind", 1),
    ev("practice-session-done", 5),
  ]);

  it("adds up players, games and first reviews", () => {
    expect(s.players).toEqual({ chesscom: 7, lichess: 2 });
    expect(s.games).toEqual({ own: 90, compare: 30 });
    expect(s.firstReviews).toBe(6);
    expect(s.total).toBe(40 + 12 + 7 + 2 + 90 + 30 + 6 + 20 + 3 + 8 + 2 + 3 + 4 + 1 + 1 + 5);
  });

  it("reads visits by how long it had been and who was visiting", () => {
    expect(s.visits).toEqual({ first: { "no-games": 20 }, "2-7-days": { "own-games": 3 } });
  });

  it("groups the answers by tactic, most answered first, with each explanation's name", () => {
    expect(s.votes.map((g) => [g.tactic, g.yes, g.no])).toEqual([
      ["Fork", 11, 2],
      ["Pin", 0, 4],
      ["No reason given", 1, 0],
      ["Other", 1, 0],
    ]);
    expect(s.votes[0].kinds.map((k) => [k.title, k.yes, k.no])).toEqual([
      ["Walking into forks", 8, 2],
      ["Missing forks", 3, 0],
    ]);
    expect(s.votes[3].kinds[0].title).toBe("some_new_kind");
  });

  it("keeps pages and unread events apart", () => {
    expect(s.pages.map((p) => p.path)).toEqual(["/", "/habits"]);
    expect(s.other).toEqual([ev("practice-session-done", 5)]);
  });
});

describe("fetchHits", () => {
  const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

  it("follows the pages, sending the token and leaving out paths already read", async () => {
    const asked: string[] = [];
    const get = (async (url: string, init?: RequestInit) => {
      asked.push(url);
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer secret");
      return asked.length === 1
        ? reply(200, { hits: [{ path: "/", path_id: 1, event: false, count: 3 }], more: true })
        : reply(200, { hits: [{ path: "vote/yes/allowed_fork", path_id: 9, event: true, count: 2 }], more: false });
    }) as typeof fetch;
    const hits = await fetchHits("secret", new Date("2026-12-01T10:20:00Z"), new Date("2026-12-13T08:59:00Z"), get);
    expect(hits).toEqual([
      { path: "/", event: false, count: 3 },
      { path: "vote/yes/allowed_fork", event: true, count: 2 },
    ]);
    expect(asked[0]).toContain("start=2026-12-01T10%3A00%3A00Z");
    expect(asked[0]).toContain("end=2026-12-13T09%3A00%3A00Z");
    expect(asked[1]).toContain("exclude_paths=1");
  });

  it("says what to do when the token is refused", async () => {
    const get = (async () => reply(403)) as unknown as typeof fetch;
    await expect(fetchHits("t", new Date(), new Date(), get)).rejects.toThrow(StatsError);
    await expect(fetchHits("t", new Date(), new Date(), get)).rejects.toThrow(/Read statistics/);
  });
});

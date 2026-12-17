// The file someone keeps or takes to another device: what goes in comes back, and nothing else gets in.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Row } from "./store";

const db = new Map<string, unknown>();
vi.mock("./store", () => ({
  STORES: ["games", "months"],
  keysOf: async () => [...db.keys()],
  read: async (_: string, keys: string[]) => keys.map((key) => ({ key, value: db.get(key) })),
  put: async (_: string, rows: Row[]) => rows.forEach((r) => db.has(r.key) || db.set(r.key, r.value)),
}));
const { copyName, makeCopy, openCopy, readCopy } = await import("./backup");

const kept = new Map<string, string>();
vi.stubGlobal("localStorage", new Proxy({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }, { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }));

const game = (player: string, id: string, note = "") => [`${player}/${id}`, { player, id, stored: { note, review: { game: { id }, moves: [] } } }] as const;
const file = (value: unknown) => new Blob([JSON.stringify(value)]);

beforeEach(() => {
  db.clear();
  kept.clear();
});

describe("a saved copy", () => {
  it("brings reviews, practice and the player back on another device", async () => {
    for (const [k, v] of [game("ana", "g1"), game("ana", "g2"), game("sample-player", "s1")]) db.set(k, v);
    kept.set("prophylaxis.player", "ana").set("coach.practice.v1", "[]").set("prophylaxis.device", "fast").set("prophylaxis.stats.token", "secret").set("other", "x");
    const copy = await makeCopy();
    db.clear();
    kept.clear();
    expect(await openCopy(copy)).toBe(2);
    expect([...db.keys()]).toEqual(["ana/g1", "ana/g2"]); // the sample's come with the site
    expect(Object.fromEntries(kept)).toEqual({ "prophylaxis.player": "ana", "coach.practice.v1": "[]" }); // no token, no device speed
  });

  it("adds to what is here without replacing it", async () => {
    db.set(...game("ana", "g1", "theirs"));
    const copy = await makeCopy();
    db.clear();
    db.set(...game("ana", "g1", "mine"));
    await openCopy(copy);
    expect(db.get("ana/g1")).toMatchObject({ stored: { note: "mine" } });
  });

  it("refuses another file, one cut short and one from a newer version", async () => {
    const whole = new Uint8Array(await (await makeCopy()).arrayBuffer());
    await expect(readCopy(new Blob(["1. e4 e5"]))).rejects.toThrow(/isn't a Prophylaxis copy/);
    await expect(readCopy(new Blob([whole.slice(0, whole.length / 2)]))).rejects.toThrow(/incomplete/);
    await expect(readCopy(file({ games: [] }))).rejects.toThrow(/isn't a Prophylaxis copy/);
    await expect(readCopy(file({ kind: "prophylaxis-copy", version: 2, settings: [], games: [] }))).rejects.toThrow(/newer/);
  });

  it("takes only whole reviews and Prophylaxis's own settings, and reads a file the browser already unzipped", async () => {
    const [key, value] = game("ana", "g1");
    const copy = { kind: "prophylaxis-copy", version: 1, settings: [["evil", "x"], ["prophylaxis.stats.token", "x"], ["coach.theme", "dark"], 4], games: [{ key, value }, { key: "bo/g1", value }, { key: "ana/g3", value: { player: "ana", id: "g3" } }, null] };
    expect(await readCopy(file(copy))).toEqual({ settings: [["coach.theme", "dark"]], games: [{ key, value }] });
  });

  it("is named after the day", () => expect(copyName(new Date(2026, 11, 7))).toBe("prophylaxis-2026-12-07.json.gz"));
});

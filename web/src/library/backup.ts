// A copy of everything this browser keeps for a player, as one file: to keep safe, or to carry on from on another device.
// It's made and read on the device, like the rest; what both sides have is put together as when games move address (moving.ts).
import { merged, ours, savedSettings } from "./moving";
import { keysOf, put, read, type Row } from "./store";

const KIND = "prophylaxis-copy";
const BATCH = 8;
// About this browser or this device, not about the player's chess.
const LOCAL = new Set(["prophylaxis.device", "coach.analytics.lastVisit"]);
const SAMPLE = "sample-player/";

interface Copy {
  kind: typeof KIND;
  version: 1;
  settings: [string, string][];
  games: Row[];
}

export class NotACopy extends Error {}

const through = (data: Blob, via: GenericTransformStream) => new Response(data.stream().pipeThrough(via as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>));

/** Everything worth keeping, compressed. Games that can be fetched again from chess.com or Lichess aren't in it, only their reviews. */
export async function makeCopy(): Promise<Blob> {
  const keys = (await keysOf("games")).filter((k) => !k.startsWith(SAMPLE));
  const games: Row[] = [];
  for (let i = 0; i < keys.length; i += BATCH) games.push(...(await read("games", keys.slice(i, i + BATCH))));
  const copy: Copy = { kind: KIND, version: 1, settings: savedSettings().filter(([k]) => !LOCAL.has(k)), games };
  return through(new Blob([JSON.stringify(copy)]), new CompressionStream("gzip")).blob();
}

/** What a file holds, checked piece by piece: it may be any file, or one cut short. */
export async function readCopy(file: Blob): Promise<Pick<Copy, "settings" | "games">> {
  let copy: Partial<Copy>;
  try {
    const start = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    const zipped = start[0] === 0x1f && start[1] === 0x8b; // Safari unzips a download by itself
    copy = JSON.parse(zipped ? await through(file, new DecompressionStream("gzip")).text() : await file.text()) as Partial<Copy>;
  } catch {
    throw new NotACopy("That file isn't a Prophylaxis copy, or it's incomplete.");
  }
  if (copy?.kind !== KIND || !Array.isArray(copy.settings) || !Array.isArray(copy.games)) throw new NotACopy("That file isn't a Prophylaxis copy.");
  if (copy.version !== 1) throw new NotACopy("That copy was made by a newer Prophylaxis. Reload this page, then try again.");
  const settings = copy.settings.filter((e): e is [string, string] => Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "string" && ours(e[0]) && !LOCAL.has(e[0]));
  const games = copy.games.filter((r) => {
    const v = r?.value as { player?: unknown; id?: unknown; stored?: { review?: { moves?: unknown; game?: { id?: unknown } } } } | undefined;
    return !!v && typeof v.player === "string" && r.key === `${v.player}/${String(v.id)}` && Array.isArray(v.stored?.review?.moves) && v.stored?.review?.game?.id === v.id;
  });
  return { settings, games };
}

/** Adds a copy to what this browser has, deleting nothing. How many reviews it held. */
export async function openCopy(file: Blob): Promise<number> {
  const { settings, games } = await readCopy(file);
  for (let i = 0; i < games.length; i += BATCH) await put("games", games.slice(i, i + BATCH));
  for (const [key, value] of settings) localStorage.setItem(key, merged(key, localStorage.getItem(key), value));
  return games.length;
}

/** "prophylaxis-2026-12-17.json.gz" */
export const copyName = (d = new Date()) => `prophylaxis-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.json.gz`;

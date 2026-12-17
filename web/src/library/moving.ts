// Bringing a player's saved games from the old address to the new one. A browser never lets one address read what
// another saved, so the old page opens the new one in a tab and hands everything over directly, tab to tab
// (postMessage, each side checking the other's address). Nothing is uploaded. The old copy is deleted only once the new
// tab has read back every record it was given, so a move that stops half way loses nothing and can be tried again.
import { HOME, OLD_ORIGIN, OLD_HOME, atHome } from "../lib/address";
import { extensionFits } from "../lib/format";
import { mergePractice, mergePracticeLog, PRACTICE_KEY, PRACTICE_LOG_KEY } from "../lib/practice";
import { mergePuzzles, PUZZLES_KEY } from "../lib/puzzles";
import { mergeReplays, WINS_KEY } from "../lib/wins";
import { helloExtension } from "./bridge";
import { clearRecords, has, keysOf, put, read, seal, STORES, type Row, type StoreName } from "./store";

const PLAYER = "prophylaxis.player";
const SAMPLE = "sample-player"; // its reviews come with the site (Library.tsx)
/** The owner's counter password on the stats page: never handed over. */
const PRIVATE = "prophylaxis.stats.token";
export const ours = (key: string) => /^(prophylaxis|coach)\./.test(key) && key !== PRIVATE;

const CHANNEL = "prophylaxis-move";
const BATCH = 8; // reviews are about 100 KB each
const PATIENCE = 60_000; // the new tab may have to load the site first

type FromNew = { type: "ready" } | { type: "got" } | { type: "done" } | { type: "failed"; message: string };
type FromOld = { type: "settings"; entries: [string, string][] } | { type: "records"; store: StoreName; rows: Row[] } | { type: "end"; keys: [StoreName, string[]][] };

export function savedSettings(): [string, string][] {
  return Object.keys(localStorage)
    .filter(ours)
    .map((key) => [key, localStorage.getItem(key)!]);
}

const records = async (): Promise<[StoreName, string[]][]> =>
  Promise.all(STORES.map(async (store): Promise<[StoreName, string[]]> => [store, (await keysOf(store)).filter((k) => !k.startsWith(`${SAMPLE}/`))]));

/** Whether this browser holds anything here that would be missed at the new address. */
export async function anythingSaved(): Promise<boolean> {
  try {
    const player = localStorage.getItem(PLAYER);
    if (player && player !== SAMPLE) return true;
    if ([PRACTICE_KEY, PUZZLES_KEY].some((key) => localStorage.getItem(key) !== null)) return true;
    return (await records()).some(([, keys]) => keys.length > 0);
  } catch {
    return false; // storage is refused, so nothing was ever kept
  }
}

/**
 * The Chrome extension up to 0.1.2 can only talk to the old address, so people who have it stay there until it updates.
 * "talks": it can talk to the new address too.
 */
export async function extensionHere(): Promise<"none" | "old" | "talks"> {
  if (!extensionFits()) return "none";
  const hello = await helloExtension(null);
  return !hello ? "none" : hello.sites?.includes(HOME) ? "talks" : "old";
}

/** Waits for the other tab's next message of one of these types. */
function next<T extends { type: string }>(other: Window, origin: string, types: string[], ms = PATIENCE): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      clearInterval(watching);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || e.source !== other || e.data?.channel !== CHANNEL || !types.includes(e.data.type)) return;
      stop();
      resolve(e.data as T);
    };
    const fail = (why: string) => {
      stop();
      reject(new Error(why));
    };
    const timer = setTimeout(() => fail("The other tab stopped answering."), ms);
    const watching = setInterval(() => other.closed && fail("The other tab was closed."), 500);
    window.addEventListener("message", onMessage);
  });
}

// --- The old address ----------------------------------------------------------------------------------------------

/** Opens the new address in a tab. Must be called straight from a click, or the browser blocks it (null). */
export const openNewTab = () => window.open(`${HOME}/?receive${location.hash}`, "_blank");

export async function handOver(tab: Window, progress: (done: number, total: number) => void): Promise<void> {
  seal(); // a review that finishes now would be saved here, after its turn
  const reply = async () => {
    const answer = await next<FromNew>(tab, HOME, ["got", "done", "failed"]);
    if (answer.type === "failed") throw new Error(answer.message);
  };
  const send = (message: FromOld) => {
    const answered = reply();
    tab.postMessage({ channel: CHANNEL, ...message }, HOME);
    return answered;
  };
  await next<FromNew>(tab, HOME, ["ready"]);
  const keys = await records();
  const total = keys.reduce((n, [, k]) => n + k.length, 0);
  let done = 0;
  progress(done, total);
  await send({ type: "settings", entries: savedSettings() });
  for (const [store, all] of keys) {
    for (let i = 0; i < all.length; i += BATCH) {
      const rows = await read(store, all.slice(i, i + BATCH));
      await send({ type: "records", store, rows });
      progress((done += rows.length), total);
    }
  }
  await send({ type: "end", keys }); // answered once every record has been found there
  for (const [store] of keys) await clearRecords(store);
  for (const key of Object.keys(localStorage).filter(ours)) localStorage.removeItem(key);
}

// --- The new address ----------------------------------------------------------------------------------------------

export const receiving = () => atHome() && new URLSearchParams(location.search).has("receive");

const list = (value: string | null): string[] => {
  try {
    const parsed: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** What to keep when both addresses have something under the same name: both, where they can be put together. */
export function merged(key: string, mine: string | null, theirs: string): string {
  if (mine === null) return theirs;
  if (key === PRACTICE_KEY) return mergePractice(mine, theirs);
  if (key === PRACTICE_LOG_KEY) return mergePracticeLog(mine, theirs);
  if (key === PUZZLES_KEY) return mergePuzzles(mine, theirs);
  if (key === WINS_KEY) return mergeReplays(mine, theirs);
  if (key === "coach.votes.v1" || key.startsWith("prophylaxis.compared.")) return JSON.stringify([...new Set([...list(theirs), ...list(mine)])]);
  if (key === PLAYER && mine === SAMPLE) return theirs;
  return mine;
}

/** Takes everything the old tab hands over. Null when this tab wasn't opened by the old address. */
export function receive(): Promise<void> | null {
  const old = window.opener as Window | null;
  if (!old) return null;
  const say = (message: FromNew) => old.postMessage({ channel: CHANNEL, ...message }, OLD_ORIGIN);
  return (async () => {
    let waiting = next<FromOld>(old, OLD_ORIGIN, ["settings", "records", "end"]);
    say({ type: "ready" });
    for (;;) {
      const message = await waiting;
      try {
        if (message.type === "end") {
          for (const [store, keys] of message.keys) if (!(await has(store, keys))) throw new Error("Some games didn't arrive.");
          say({ type: "done" });
          return;
        }
        if (message.type === "settings") for (const [key, value] of message.entries.filter(([k]) => ours(k))) localStorage.setItem(key, merged(key, localStorage.getItem(key), value));
        else await put(message.store, message.rows);
      } catch (e) {
        say({ type: "failed", message: (e as Error).message });
        throw e;
      }
      waiting = next<FromOld>(old, OLD_ORIGIN, ["settings", "records", "end"]);
      say({ type: "got" });
    }
  })();
}

export const askOldAddress = `${OLD_HOME}?move`;

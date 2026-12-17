// The player's analysed games, kept in this browser's IndexedDB. Nothing is sent anywhere: the site has no server.
import type { ChessComGame } from "../analysis/review";
import { rescored, type StoredGame } from "../analysis/stats";

const DB = "prophylaxis";
const GAMES = "games" as const; // key `${player}/${gameId}`, value { player, id, stored }
const MONTHS = "months" as const; // key `${player}/${archiveUrl}`, value { player, url, games, fetched }

export interface MonthRecord {
  player: string;
  url: string;
  games: ChessComGame[];
  fetched: number;
  /** Fetched after the month ended, so it can't change any more (older records lack it and are fetched once more). */
  complete?: boolean;
  /** Lichess only: the most games ever asked for, so a later request for more fetches them all again. */
  asked?: number;
}

export const STORES = [GAMES, MONTHS] as const;
export type StoreName = (typeof STORES)[number];
export interface Row {
  key: string;
  value: unknown;
}

// Once the games are being handed over to the new address (moving.ts), this page saves nothing more.
let sealed = false;
export const seal = () => void (sealed = true);

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore(GAMES).createIndex("player", "player");
      db.createObjectStore(MONTHS).createIndex("player", "player");
    };
    req.onsuccess = () => {
      // Safari can drop the connection while the page is in the background: the next use opens a new one.
      req.result.onclose = () => void (opening = null);
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  opening.catch(() => void (opening = null)); // refused now, perhaps not next time
  return opening;
}

async function run<T>(store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  try {
    return await once(store, mode, work);
  } catch (e) {
    if ((e as DOMException | null)?.name !== "InvalidStateError") throw e;
    opening = null; // the connection was dropped without a word
    return once(store, mode, work);
  }
}

function once<T>(store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = work(tx.objectStore(store));
        tx.oncomplete = () => resolve(req ? req.result : (undefined as T));
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

const byPlayer = <T>(store: string, player: string) =>
  run<{ [k: string]: unknown }[]>(store, "readonly", (s) => s.index("player").getAll(player)) as Promise<T[]>;

export const loadGames = (player: string) => byPlayer<{ stored: StoredGame }>(GAMES, player).then((rows) => rows.map((r) => rescored(r.stored)));

export const saveGame = async (player: string, stored: StoredGame) =>
  sealed ? undefined : run(GAMES, "readwrite", (s) => s.put({ player, id: stored.review.game.id, stored }, `${player}/${stored.review.game.id}`));

// Months are only kept to ask for less next time, so a browser that won't keep them simply asks again.
export const loadMonths = (player: string) => byPlayer<MonthRecord>(MONTHS, player).catch(() => [] as MonthRecord[]);

export const saveMonth = async (month: MonthRecord) =>
  sealed ? undefined : run(MONTHS, "readwrite", (s) => s.put(month, `${month.player}/${month.url}`)).catch(() => undefined);

/**
 * Asks the browser not to clear the saved games when the disk runs low. Chrome and Safari decide by themselves; Firefox
 * would ask the player a question out of nowhere, so it isn't asked there.
 */
export function keepSafe() {
  if (/firefox/i.test(navigator.userAgent)) return;
  void navigator.storage?.persist?.().catch(() => undefined);
}

/** Remove everything this browser keeps about a player. */
export async function forget(player: string): Promise<void> {
  for (const store of [GAMES, MONTHS]) {
    const keys = await run<IDBValidKey[]>(store, "readonly", (s) => s.index("player").getAllKeys(player));
    await run(store, "readwrite", (s) => {
      for (const k of keys) s.delete(k);
    });
  }
}

// --- For moving between addresses (moving.ts) ----------------------------------------------------------------------

export const keysOf = (store: StoreName) => run<IDBValidKey[]>(store, "readonly", (s) => s.getAllKeys()).then((keys) => keys.map(String));

export const read = (store: StoreName, keys: string[]): Promise<Row[]> =>
  Promise.all(keys.map(async (key) => ({ key, value: await run<unknown>(store, "readonly", (s) => s.get(key)) })));

/** Adds these records; one that is already here stays as it is. */
export async function put(store: StoreName, rows: Row[]) {
  const here = new Set(await keysOf(store));
  await run(store, "readwrite", (s) => {
    for (const { key, value } of rows) if (!here.has(key)) s.put(value, key);
  });
}

export async function has(store: StoreName, keys: string[]): Promise<boolean> {
  const here = new Set(await keysOf(store));
  return keys.every((k) => here.has(k));
}

export const clearRecords = (store: StoreName) => run(store, "readwrite", (s) => void s.clear());

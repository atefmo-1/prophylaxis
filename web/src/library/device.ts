// How much analysis this device can take: how many engines to run side by side, and how long one move of a game
// takes to read with all of them. Measured once with a short search, then corrected by every game reviewed. A slow
// device reviews fewer games at the same depth, never shallower reviews.
import { Engine, EngineFailed, workerTransport } from "../analysis/engine";
import { EnginePool } from "../analysis/pool";
import { NODES } from "../analysis/review";

const KEY = "prophylaxis.device";
const MAX_AGE = 7 * 24 * 3600 * 1000;
const PROBE_NODES = 300_000;
const PROBE_FEN = "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8"; // a quiet middlegame
// Besides one search per position, a game needs a few more for its mistakes, and the last searches of a game leave
// some engines idle.
const OVERHEAD = 1.15;

export interface DeviceProfile {
  engines: number;
  ms_per_ply: number; // how long one move of a game takes to review, all engines together
  measured_at: number;
}

interface NavigatorExtras {
  deviceMemory?: number; // GB, Chrome only
  userAgentData?: { mobile?: boolean };
}

/** Engines to run side by side: one per core, keeping one for the page, at most 6; fewer on phones and small devices. */
export function engineCount(): number {
  const nav = navigator as Navigator & NavigatorExtras;
  const cores = nav.hardwareConcurrency || 2;
  const mobile = nav.userAgentData?.mobile ?? /Android|iPhone|iPad|Mobile/i.test(nav.userAgent);
  let n = Math.min(Math.max(cores - 1, 1), 6);
  if (mobile) n = Math.min(n, 2);
  if (nav.deviceMemory !== undefined) n = Math.min(n, nav.deviceMemory <= 2 ? 1 : nav.deviceMemory <= 4 ? 2 : n);
  return n;
}

const ENGINE = `${import.meta.env.BASE_URL}engine/stockfish-19-lite-single`;
const FETCH_WAITS = [0, 1000, 3000]; // before each try at the engine's data file
const STALL_MS = 15_000; // a download that brings nothing for this long is given up; a slow one that moves isn't
const START_MS = 20_000; // the data is already here, so an engine starts in well under a second

const NO_ENGINE =
  "Games are reviewed by a chess engine that runs in your browser, and it didn't load. Check your connection and try again. If that doesn't help, restart your browser.";

const pauseFor = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One try at the engine's data file (1.8 MB). */
async function download(url: string, cache: RequestCache): Promise<Blob> {
  const stop = new AbortController();
  let timer = setTimeout(() => stop.abort(), STALL_MS);
  try {
    const res = await fetch(url, { cache, signal: stop.signal });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(), STALL_MS);
    }
    const file = new Blob(parts, { type: "application/wasm" });
    // A sign-in page for the Wi-Fi, say, also arrives as a fine answer. Every WebAssembly file starts "\0asm".
    if ((await file.slice(0, 4).text()) !== "\0asm") throw new Error("not the engine's file");
    return file;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The engine's data file, downloaded by the page and then shared by every engine. An engine can fetch it itself, but when
 * that fails its worker says nothing at all, so the page would wait for ever.
 */
let data: Promise<Blob> | null = null;
function engineData(): Promise<Blob> {
  return (data ??= (async () => {
    for (const [i, wait] of FETCH_WAITS.entries()) {
      await pauseFor(wait);
      try {
        return await download(`${ENGINE}.wasm`, i ? "reload" : "default"); // a bad copy may be in the browser's cache
      } catch (e) {
        console.warn("The chess engine didn't download:", e);
      }
    }
    data = null; // so that trying again downloads again
    throw new EngineFailed(NO_ENGINE);
  })());
}

/** An engine that has answered, or EngineFailed after two tries. */
export async function startEngine(): Promise<Engine> {
  const url = URL.createObjectURL(await engineData());
  try {
    for (let i = 0; i < 2; i++) {
      // The script takes its data file's address after the "#".
      const engine = new Engine(workerTransport(new Worker(`${ENGINE}.js#${encodeURIComponent(url)}`)));
      const timer = setTimeout(() => engine.stop("it took too long to start"), START_MS);
      try {
        await engine.ready;
        return engine;
      } catch (e) {
        console.warn(e);
      } finally {
        clearTimeout(timer);
      }
    }
    throw new EngineFailed(NO_ENGINE);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** As many of the engines this device can run as will start; EngineFailed if none does. */
async function startPool(): Promise<EnginePool> {
  const tries = await Promise.allSettled(Array.from({ length: engineCount() }, startEngine));
  const engines = tries.flatMap((t) => (t.status === "fulfilled" ? [t.value] : []));
  if (!engines.length) throw (tries[0] as PromiseRejectedResult).reason;
  return new EnginePool(engines, startEngine);
}

function readProfile(): DeviceProfile | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") as DeviceProfile | null;
  } catch {
    return null;
  }
}

function writeProfile(profile: DeviceProfile) {
  try {
    localStorage.setItem(KEY, JSON.stringify(profile));
  } catch {
    // Without storage the speed check simply runs again next visit.
  }
}

/** A second or two of searching on every engine at once: how many positions a second the device reads in total. */
async function measure(pool: EnginePool): Promise<number> {
  const all = (nodes: number) => Promise.all(pool.engines.map((_, lane) => pool.analyse(PROBE_FEN, 2, nodes, lane)));
  try {
    await all(20_000); // loads the network into every engine
    for (;;) {
      const replaced = pool.replaced;
      const t0 = performance.now();
      await all(PROBE_NODES);
      if (pool.replaced === replaced) return (pool.size * PROBE_NODES) / ((performance.now() - t0) / 1000);
    }
  } catch (e) {
    console.warn(e);
    throw new EngineFailed(NO_ENGINE); // two engines in a row broke on an ordinary position: no game would go better
  }
}

export interface Device {
  pool: EnginePool;
  profile: DeviceProfile;
  /** Estimated time to review a game of this many moves (plies). */
  estimate: (plies: number) => number;
  /** What a reviewed game actually took, to sharpen the estimates. */
  learn: (plies: number, ms: number) => void;
}

let device: Promise<Device> | null = null;

/** The engines, started the first time they're needed. Rejects with EngineFailed if none starts; the next call tries again. */
export function getDevice(): Promise<Device> {
  if (device) return device;
  const starting = startDevice();
  starting.catch(() => void (device = null));
  return (device = starting);
}

async function startDevice(): Promise<Device> {
  const pool = await startPool();
  let profile = readProfile();
  if (!profile || profile.engines !== pool.size || !(profile.ms_per_ply > 0) || Date.now() - profile.measured_at > MAX_AGE) {
    const nps = await measure(pool);
    profile = { engines: pool.size, ms_per_ply: (NODES / nps) * 1000 * OVERHEAD, measured_at: Date.now() };
    writeProfile(profile);
  }
  const current = profile;
  return {
    pool,
    profile: current,
    estimate: (plies) => Math.max(plies, 1) * current.ms_per_ply,
    learn: (plies, ms) => {
      if (plies < 10) return; // too short to say much
      // A stored speed that's far off (measured while the machine was busy, say) is replaced quickly.
      const seen = ms / plies;
      const ratio = seen / current.ms_per_ply;
      const weight = ratio > 2 || ratio < 0.5 ? 0.8 : 0.4;
      current.ms_per_ply = (1 - weight) * current.ms_per_ply + weight * seen;
      writeProfile(current);
    },
  };
}

// Chrome slows down a page in a background tab, so a game reviewed while the tab was hidden says nothing about speed.
let hiddenTimes = 0;
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => void (document.hidden && hiddenTimes++));
/** Call before a game; the returned check says whether the page stayed in view all through it. */
export function inView(): () => boolean {
  const before = document.hidden ? -1 : hiddenTimes;
  return () => hiddenTimes === before;
}

/** Moves (plies) in a PGN, without reading it properly: enough for estimates. */
export function pliesOf(pgn: string): number {
  return pgn
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\{[^}]*\}/g, " ")
    .replace(/\d+\.(\.\.)?/g, " ")
    .split(/\s+/)
    .filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)).length;
}

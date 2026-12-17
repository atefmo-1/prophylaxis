// Comparing the player with another player on the same site: that player's latest games in the same time control,
// reviewed in this browser exactly like the player's own (and kept under their name, so the next comparison is
// instant), then the same statistics for both.
import { useEffect, useMemo, useRef, useState } from "react";
import { EngineFailed } from "../analysis/engine";
import { NODES, type ChessComGame } from "../analysis/review";
import { ANALYSIS_VERSION, overview as buildOverview, rescored, type StoredGame } from "../analysis/stats";
import type { Overview } from "../types";
import { fetchGames, findPlayer, gameId } from "./games";
import { nameOf, siteName, siteOf } from "../lib/player";
import { getDevice, inView, pliesOf, type Device } from "./device";
import { useLibraryStatus } from "./Library";
import { reviewGame } from "./reviewer";
import { remember } from "./compared";
import { loadGames, saveGame } from "./store";
import { countEvent, countGameReviewed } from "../lib/analytics";

/** Games compared on each side: enough for the ranges to separate real differences, about 2–3 minutes on a laptop. */
export const COMPARE_GAMES = 30;
/**
 * The made-up player the sample player compares with (scripts/make_sample.py --rival). Their games and reviews ship
 * with the site, like the sample player's, so anyone can try Compare without an account.
 */
export const SAMPLE_RIVAL = "Sam"; // the made-up rival the sample player can be compared with
const sampleFile = (name: string) => `${import.meta.env.BASE_URL}sample/${name}`;

async function rivalGames(): Promise<ChessComGame[]> {
  const res = await fetch(sampleFile("rival-games.json"));
  if (!res.ok) throw new Error("The sample rival's games are missing.");
  return ((await res.json()).games as ChessComGame[]).sort((a, b) => b.end_time - a.end_time);
}

async function rivalReviews(): Promise<StoredGame[]> {
  try {
    const res = await fetch(sampleFile("rival-reviews.json"));
    // A dev server answers a missing file with the page itself, so check it really is JSON.
    if (!res.ok || !res.headers.get("content-type")?.includes("json")) return [];
    return ((await res.json()) as StoredGame[]).map(rescored);
  } catch {
    return [];
  }
}

/** Results appear once this many of their games are reviewed. */
export const COMPARE_MIN = 10;
const MONTHS = 12;

export type CompareStatus =
  | { kind: "idle" }
  | { kind: "loading"; step: string }
  | { kind: "waiting" } // the player's own games are reviewed first
  | { kind: "reviewing"; done: number; total: number; eta: number | null } // no estimate until a game is timed
  | { kind: "ready" }
  | { kind: "error"; message: string; engine?: boolean }; // `engine`: the chess engine didn't load; retry() tries again

const method = { engine: "Stockfish 19 Lite", nodes: NODES, analysis_version: ANALYSIS_VERSION };

/** The latest `n` played games in one time control, newest first. */
export function latest(stored: StoredGame[], timeClass: string, n = COMPARE_GAMES): StoredGame[] {
  return stored
    .filter((s) => s.facts.time_class === timeClass && s.review.moves.length > 0)
    .sort((a, b) => b.review.game.t - a.review.game.t)
    .slice(0, n);
}

export function useComparison(name: string | null, timeClass: string | null, sample = false, owner: string | null = null) {
  const own = useLibraryStatus();
  const busy = own.kind === "analysing" || own.kind === "checking";
  const [status, setStatus] = useState<CompareStatus>({ kind: "idle" });
  const [player, setPlayer] = useState<string | null>(null);
  const [stored, setStored] = useState<StoredGame[]>([]);
  const [todo, setTodo] = useState<ChessComGame[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const run = useRef(0);
  const inFlight = useRef<number | null>(null); // the run whose game the engines are reviewing right now
  const busyNow = useRef(busy);
  busyNow.current = busy;
  const [attempt, setAttempt] = useState(0); // goes up when the player asks to try again
  const pace = useRef({ ms: 0, plies: 0 }); // what this comparison's games actually took, for the time left

  // Who they are, what's already reviewed, and which of their games to review.
  useEffect(() => {
    const token = ++run.current;
    const live = () => run.current === token;
    // A game still being reviewed for the previous comparison would hold up this one's: stop it, unless the
    // player's own queue is running, which shares the engines.
    if (inFlight.current !== null && !busyNow.current) void getDevice().then((d) => d.pool.cancel(), () => undefined);
    inFlight.current = null;
    setPlayer(null);
    setStored([]);
    setTodo(null);
    setChosen([]);
    pace.current = { ms: 0, plies: 0 };
    if (!name || !timeClass) return void setStatus({ kind: "idle" });
    const rival = sample && name.toLowerCase() === SAMPLE_RIVAL.toLowerCase();
    (async () => {
      setStatus({ kind: "loading", step: rival ? "Loading the sample rival…" : `Finding the player on ${siteName(owner ?? "")}…` });
      // The other player is looked for on the player's own site.
      const who = rival ? SAMPLE_RIVAL : await findPlayer(name, siteOf(owner ?? ""));
      if (!live()) return;
      setPlayer(who);
      countEvent(rival ? "sample/compare-started" : "compare-started");
      if (!rival && owner) remember(owner, who);
      const shipped = rival ? await rivalReviews() : [];
      const have = [...shipped, ...(await loadGames(who.toLowerCase()).catch(() => [] as StoredGame[]))];
      if (!live()) return;
      setStored(have);
      setStatus({ kind: "loading", step: `Loading ${nameOf(who)}'s games…` });
      const games = (rival ? await rivalGames() : await fetchGames(who, MONTHS, 300))
        .filter((g) => g.time_class === timeClass && (g as ChessComGame & { rated?: boolean }).rated !== false)
        .slice(0, COMPARE_GAMES);
      if (!live()) return;
      const done = new Set(have.filter((s) => s.version === ANALYSIS_VERSION).map((s) => s.review.game.id));
      setChosen(games.map(gameId));
      setTodo(games.filter((g) => !done.has(gameId(g))));
      if (!games.length) setStatus({ kind: "error", message: `${nameOf(who)} has no rated ${timeClass} games in the last year.` });
    })().catch((e: Error) => live() && setStatus({ kind: "error", message: e.message }));
  }, [name, timeClass, sample, owner]);

  // Review what's missing, one game per pass, once the player's own games are done. Each pass removes the game it
  // reviewed from the list, so a pass cut short (the page closed, the player's own queue started) loses nothing.
  useEffect(() => {
    if (!player || !todo) return;
    if (!todo.length) return void setStatus((s) => (s.kind === "error" ? s : { kind: "ready" }));
    if (busy) return void setStatus({ kind: "waiting" });
    const token = run.current;
    if (inFlight.current === token) return; // the game started before the player's own queue ran is still finishing
    let stopped = false;
    // The game is kept even if the player's own queue started meanwhile; only another comparison makes it moot.
    const current = () => run.current === token;
    (async () => {
      const noEngine = (e: EngineFailed) => current() && setStatus({ kind: "error", message: e.message, engine: true });
      setStatus((s) => (s.kind === "reviewing" ? s : { kind: "loading", step: "Starting the chess engine…" }));
      let dev: Device;
      try {
        dev = await getDevice();
      } catch (e) {
        return void noEngine(e as EngineFailed);
      }
      // The time left, from what this comparison's games took: the device's stored speed can be stale (measured while
      // the machine was busy), and the first game takes only seconds on a laptop.
      const { ms, plies: seen } = pace.current;
      const eta = seen ? todo.reduce((a, g) => a + Math.max(pliesOf(g.pgn), 1) * (ms / seen), 0) : null;
      setStatus({ kind: "reviewing", done: chosen.length - todo.length, total: chosen.length, eta });
      const game = todo[0];
      inFlight.current = token;
      try {
        const plies = pliesOf(game.pgn);
        const stayedInView = inView();
        const pausesBefore = dev.pool.pauses;
        const replacedBefore = dev.pool.replaced;
        const pausedBefore = dev.pool.paused;
        const started = performance.now();
        const entry = await reviewGame(game, player, dev);
        if (!current()) return;
        // Only a game that ran on its own, in view, never paused and with every engine working, says how fast this device is.
        if (!stopped && stayedInView() && !pausedBefore && dev.pool.pauses === pausesBefore && dev.pool.replaced === replacedBefore) {
          const took = performance.now() - started;
          pace.current = { ms: pace.current.ms + took, plies: pace.current.plies + plies };
          dev.learn(plies, took);
        }
        await saveGame(player.toLowerCase(), entry).catch(() => undefined); // not kept for next time, but still compared now
        setStored((s) => [...s.filter((x) => x.review.game.id !== entry.review.game.id), entry]);
        // The sample rival's games ship already reviewed; reviewing one here (a dev server without them) isn't a use.
        if (player !== SAMPLE_RIVAL) countGameReviewed("compare");
      } catch (e) {
        if (e instanceof EngineFailed) return void noEngine(e); // the game stays on the list
        // A game that can't be read is left out.
      } finally {
        if (inFlight.current === token) inFlight.current = null;
      }
      if (current()) setTodo((t) => (t ? t.filter((g) => g !== game) : t));
    })();
    return () => {
      stopped = true;
    };
  }, [player, todo, busy, chosen.length, attempt]);

  const theirs = useMemo(() => {
    const ids = new Set(chosen);
    return stored.filter((s) => ids.has(s.review.game.id) && s.version === ANALYSIS_VERSION && s.review.moves.length > 0);
  }, [stored, chosen]);
  const overview: Overview | null = useMemo(
    () => (player && theirs.length ? buildOverview(theirs, player, method) : null),
    [theirs, player],
  );
  return { status, player, theirs, overview, total: chosen.length, retry: () => setAttempt((n) => n + 1) };
}

/** The player's own side of the comparison: their latest games in the same time control. */
export function ownOverview(stored: StoredGame[], username: string, timeClass: string) {
  const mine = latest(stored, timeClass);
  return { games: mine, overview: mine.length ? buildOverview(mine, username, method) : null };
}

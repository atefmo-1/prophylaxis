// The player's library: which chess.com or Lichess player this browser follows, their analysed games, and the background work
// that finds new games and analyses them with Stockfish, newest first, on as many engines as the device can spare
// (device.ts). Every page reads from here.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NODES, type ChessComGame, type Frame } from "../analysis/review";
import { retagReview } from "../analysis/tactics";
import { ANALYSIS_VERSION, gameList, overview as buildOverview, practicePositions, rescored, type StoredGame } from "../analysis/stats";
import type { Color, GameSummary, Overview, PracticePosition } from "../types";
import { habitsToExtension, helloExtension, reviewsFromExtension } from "./bridge";
import { fetchGames, findPlayer, gameId } from "./games";
import { isPlayer, siteOf, type Site } from "../lib/player";
import { EngineFailed } from "../analysis/engine";
import { getDevice, inView, pliesOf, type Device } from "./device";
import { forgetCompared } from "./compared";
import { getHuman, getTactics, reviewGame, withHuman } from "./reviewer";
import { forget, keepSafe, loadGames, saveGame } from "./store";
import { countEvent, countGameReviewed, countPlayerAdded } from "../lib/analytics";

const PLAYER_KEY = "prophylaxis.player";
/**
 * The sample player: made-up beginner games played by weak engine settings (scripts/make_sample.py), so anyone can
 * look around without an account. Their reviews ship with the site, already done.
 */
export const SAMPLE = "sample-player";
const sampleFile = (name: string) => `${import.meta.env.BASE_URL}sample/${name}`;

async function sampleGames(): Promise<ChessComGame[]> {
  const res = await fetch(sampleFile("games.json"));
  if (!res.ok) throw new Error("The sample games are missing.");
  return ((await res.json()).games as ChessComGame[]).sort((a, b) => b.end_time - a.end_time);
}

async function sampleReviews(): Promise<StoredGame[] | null> {
  try {
    const res = await fetch(sampleFile("reviews.json"));
    // A dev server answers a missing file with the page itself, so check it really is JSON.
    if (!res.ok || !res.headers.get("content-type")?.includes("json")) return null;
    return ((await res.json()) as StoredGame[]).map(rescored);
  } catch {
    return null;
  }
}
/** The most games analysed per player; how many of them are reviewed depends on the device (BUDGET_MS). */
export const MAX_GAMES = 100;
const MONTHS = 24;
const RECHECK_MS = 2 * 60 * 1000;
// The first visit reviews as many of the newest games as this device gets through in about five minutes, and at
// least the 5 that Habits needs, however slow the device; "Review more" adds the same again. Every game is read at
// the same depth on every device.
const BUDGET_MS = 5 * 60 * 1000;
const MIN_GAMES = 5;
const LOW_BATTERY = 0.2;

const targetKey = (who: string) => `prophylaxis.target.${who.toLowerCase()}`;
const readTarget = (who: string) => {
  try {
    const n = Number(localStorage.getItem(targetKey(who)));
    return n > 0 ? n : null;
  } catch {
    return null;
  }
};
const writeTarget = (who: string, n: number | null) => {
  try {
    if (n) localStorage.setItem(targetKey(who), String(n));
    else localStorage.removeItem(targetKey(who));
  } catch {
    // Without storage, the budget is worked out again next visit.
  }
};

// Whether this player's games have loaded on the site before in this browser, so "player-added" is counted once per
// player (lib/analytics.ts: only the site is sent, never the name). The flag stays on this device and goes with
// deleting the player's reviews. A player with a review budget already saved was added before the flag existed.
const addedKey = (who: string) => `prophylaxis.added.${who.toLowerCase()}`;
/** True the first time this player's games load here; marks them as added. False when storage is unavailable. */
function firstLoad(who: string): boolean {
  try {
    const before = localStorage.getItem(addedKey(who)) !== null || localStorage.getItem(targetKey(who)) !== null;
    localStorage.setItem(addedKey(who), "1");
    return !before;
  } catch {
    return false; // without storage every visit would look like the first, so nothing is counted
  }
}

/**
 * How far from `from` one budget on this device reaches (`span`, done games are free), how many of those games still
 * need a review (`games`), and about how long that takes.
 */
function fit(games: ChessComGame[], from: number, done: Set<string>, device: Device) {
  let eta = 0;
  let todo = 0;
  let i = from;
  for (; i < games.length; i++) {
    if (done.has(gameId(games[i]))) continue;
    const ms = device.estimate(pliesOf(games[i].pgn));
    if (eta + ms > BUDGET_MS && todo >= MIN_GAMES) break;
    eta += ms;
    todo++;
  }
  return { span: i - from, games: todo, eta };
}

export interface Current {
  id: string;
  opponent: string;
  color: Color;
  plies: number;
  percent: number;
  fen: string | null;
  wins: number[]; // white's winning chances, position by position
  eta: number; // ms until this game's review is ready
}

/** Why the reviews are on hold: the player paused them, or the battery is low and not charging. */
export type Paused = null | "you" | "battery";

export type LibraryStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  // `loading`: a first Lichess visit's other games are still arriving, so `total` and `eta` cover the newest game only.
  | { kind: "analysing"; done: number; total: number; current: Current | null; eta: number; paused: Paused; loading?: boolean }
  // `engine`: the chess engine didn't load, rather than the games.
  | { kind: "error"; message: string; engine: boolean };

interface LibraryValue {
  player: string | null;
  loaded: boolean;
  stored: StoredGame[];
  overview: Overview;
  games: GameSummary[];
  practice: PracticePosition[];
  isSample: boolean;
  /** The next games that could be reviewed after these, and about how long they'd take; null when there are none. */
  more: { games: number; eta: number; span: number } | null;
  reviewMore: () => void;
  /** After an error: looks for games, and starts the engine, again. */
  retry: () => void;
  /** The browser refused to save the last review: it's only in this tab. */
  unsaved: boolean;
  /** Why reviewing is on hold (the player paused it, or the battery is low), or null. */
  paused: Paused;
  pause: () => void;
  resume: () => void;
  start: (username: string, site: Site) => Promise<void>;
  startSample: () => void;
  leave: () => void;
  forgetPlayer: () => Promise<void>;
}

// Two contexts: the data changes once per analysed game, the status many times a second while one is analysed,
// so pages that only show data don't re-render with every engine position.
const LibraryContext = createContext<LibraryValue | null>(null);
const StatusContext = createContext<LibraryStatus>({ kind: "idle" });

export function useLibrary(): LibraryValue {
  const value = useContext(LibraryContext);
  if (!value) throw new Error("useLibrary outside <LibraryProvider>");
  return value;
}

export const useLibraryStatus = () => useContext(StatusContext);


const readPlayer = () => {
  // "?demo" in the address opens straight on the sample player (the live demo embedded in the case study).
  if (new URLSearchParams(window.location.search).has("demo")) return SAMPLE;
  try {
    return localStorage.getItem(PLAYER_KEY);
  } catch {
    return null;
  }
};
const writePlayer = (player: string | null) => {
  try {
    if (player) localStorage.setItem(PLAYER_KEY, player);
    else localStorage.removeItem(PLAYER_KEY);
  } catch {
    // Private windows can refuse storage; the player is then asked again next visit.
  }
};

interface BatteryLike extends EventTarget {
  charging: boolean;
  level: number;
}

export function LibraryProvider({ children }: { children: ReactNode }) {
  const [player, setPlayer] = useState<string | null>(readPlayer);
  const [stored, setStored] = useState<StoredGame[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<LibraryStatus>({ kind: "idle" });
  const [more, setMore] = useState<LibraryValue["more"]>(null);
  const run = useRef(0); // bumps when the player changes, so a stale analysis loop stops
  const lastCheck = useRef(0);
  const device = useRef<Device | null>(null);
  const paused = useRef<Paused>(null);
  const [pausedNow, setPausedNow] = useState<Paused>(null);
  const pauses = useRef(0); // counts pauses, so a game that was paused doesn't teach the speed estimate
  const plan = useRef<{ games: ChessComGame[]; target: number } | null>(null);

  // A browser can refuse to save (a private window, a full disk): the review is still shown, and the player is told.
  const [unsaved, setUnsaved] = useState(false);
  const save = useCallback(async (who: string, entry: StoredGame) => {
    try {
      await saveGame(who.toLowerCase(), entry);
      keepSafe();
      setUnsaved(false);
    } catch (e) {
      console.warn("This review couldn't be saved:", e);
      setUnsaved(true);
    }
  }, []);

  const sync = useCallback(async (who: string, token: number, have: StoredGame[]) => {
    const live = () => run.current === token;
    lastCheck.current = Date.now();
    setStatus({ kind: "checking" });
    let todo: ChessComGame[];
    const plies: number[] = [];
    let dev: Device;
    // A first Lichess visit's other games, still arriving while the newest is reviewed (see below).
    let pending: Promise<void> | null = null;
    let loading = false;
    try {
      // Games the Chrome extension already reviewed come over as they are, instead of being analysed again.
      if (who !== SAMPLE) {
        const known = new Set(have.filter((s) => s.version === ANALYSIS_VERSION).map((s) => s.review.game.id));
        const imported = (await reviewsFromExtension(who)).map(rescored).filter((s) => s.version === ANALYSIS_VERSION && !known.has(s.review.game.id));
        for (const entry of imported) {
          if (!live()) return;
          await save(who, entry);
        }
        if (imported.length && live()) {
          const ids = new Set(imported.map((s) => s.review.game.id));
          setStored((s) => [...s.filter((x) => !ids.has(x.review.game.id)), ...imported]);
        }
        have = [...have, ...imported];
      }
      // Reviews named by an older tactic model (or none) are re-tagged from the engine lines they kept.
      const model = await getTactics();
      if (model) {
        const stale = have.filter((s) => s.version === ANALYSIS_VERSION && s.tagged !== model.version);
        const fresh = new Map<string, StoredGame>();
        for (const entry of stale) {
          if (!live()) return;
          const review = await retagReview(model, entry.review).catch(() => null);
          if (!review || model.failed) continue; // left as it was; tried again next visit
          if (!live()) return;
          const next = { ...entry, review, tagged: model.version };
          await save(who, next);
          fresh.set(next.review.game.id, next);
        }
        if (fresh.size && live()) setStored((s) => s.map((x) => fresh.get(x.review.game.id) ?? x));
        have = have.map((x) => fresh.get(x.review.game.id) ?? x);
      }
      // Reviews from before Maia (or an older Maia) get its view of their mistakes, from the positions they kept.
      const maia = await getHuman();
      if (maia) {
        const stale = have.filter((s) => s.version === ANALYSIS_VERSION && s.human !== maia.version);
        const fresh = new Map<string, StoredGame>();
        for (const entry of stale) {
          if (!live()) return;
          const next = await withHuman(maia, entry);
          if (next === entry) break; // Maia can't run here: leave the rest for next visit
          if (!live()) return;
          await save(who, next);
          fresh.set(next.review.game.id, next);
        }
        if (fresh.size && live()) setStored((s) => s.map((x) => fresh.get(x.review.game.id) ?? x));
        have = have.map((x) => fresh.get(x.review.game.id) ?? x);
      }
      const done = new Set(have.filter((s) => s.version === ANALYSIS_VERSION).map((s) => s.review.game.id));
      const ready = getDevice(); // a second's speed check the first time, while the games arrive
      ready.catch(() => undefined); // if it fails, that's reported where it's awaited below
      // Lichess sends a player's games at about 24 a second to visitors who aren't signed in, so 100 games take
      // about 4 s, but the newest arrives in under half a second. On a first visit, the newest is asked for alone and
      // reviewed while the rest load.
      const early = who !== SAMPLE && siteOf(who) === "lichess" && readTarget(who) === null;
      const all = who === SAMPLE ? await sampleGames() : await fetchGames(who, MONTHS, early ? 1 : MAX_GAMES);
      // Checked before the budget below is first saved, which would otherwise mark a new player as known.
      if (who !== SAMPLE && live() && firstLoad(who)) countPlayerAdded(siteOf(who));
      dev = device.current = await ready;
      if (paused.current) dev.pool.pause();
      if (early) {
        if (!live()) return;
        todo = all.filter((g) => !done.has(gameId(g)));
        loading = true;
        pending = fetchGames(who, MONTHS, MAX_GAMES).then(
          (more) => {
            loading = false;
            if (!live()) return;
            const games = more.slice(0, MAX_GAMES);
            const target = fit(games, 0, done, dev).span;
            writeTarget(who, target);
            plan.current = { games, target };
            const queued = new Set(todo.map(gameId));
            for (const g of games.slice(0, target)) {
              if (done.has(gameId(g)) || queued.has(gameId(g))) continue;
              todo.push(g);
              plies.push(pliesOf(g.pgn));
            }
          },
          () => void (loading = false), // the newest game is still reviewed; the rest are asked for again at the next check
        );
      } else {
        const games = all.slice(0, MAX_GAMES);
        let target = who === SAMPLE ? games.length : readTarget(who);
        if (target === null) {
          target = fit(games, 0, done, dev).span;
          writeTarget(who, target);
        }
        if (!live()) return;
        plan.current = { games, target };
        todo = games.slice(0, target).filter((g) => !done.has(gameId(g)));
      }
    } catch (e) {
      if (live()) setStatus({ kind: "error", message: (e as Error).message, engine: e instanceof EngineFailed });
      return;
    }
    plies.push(...todo.map((g) => pliesOf(g.pgn)));
    // Once a game has been timed in this run, time left comes from this run's own speed. The stored speed only moves
    // part of the way towards each game's time, so a low first guess used to keep "about 5 min left" in place while
    // the games ticked down.
    let spentMs = 0;
    let spentPlies = 0;
    const estimate = (n: number) => (spentPlies >= 10 ? Math.max(n, 1) * (spentMs / spentPlies) : dev.estimate(n));
    // What's left: the rest of this game, then every game after it.
    const etaFrom = (i: number, percent: number) =>
      estimate(plies[i]) * (1 - percent / 100) + plies.slice(i + 1).reduce((a, p) => a + estimate(p), 0);
    // A player's very first review, counted once (lib/analytics.ts; no name is sent).
    let first = who !== SAMPLE && !have.some((s) => s.version === ANALYSIS_VERSION);
    for (let i = 0; live(); i++) {
      if (i >= todo.length && pending) {
        await pending; // the rest of a first Lichess visit's games
        pending = null;
      }
      if (i >= todo.length || !live()) break;
      const game = todo[i];
      const color: Color = isPlayer(game.white.username, who) ? "white" : "black";
      const current: Current = { id: gameId(game), opponent: game[color === "white" ? "black" : "white"].username, color, plies: plies[i], percent: 0, fen: null, wins: [], eta: estimate(plies[i]) };
      const show = () => {
        current.eta = estimate(plies[i]) * (1 - current.percent / 100);
        setStatus({ kind: "analysing", done: i, total: todo.length, current: { ...current }, eta: etaFrom(i, current.percent), paused: paused.current, loading });
      };
      show();
      await (await getTactics())?.warm(); // loading the model isn't part of the game's time
      const started = performance.now();
      const pausesBefore = pauses.current;
      const pausedBefore = paused.current; // a game that starts paused waits; that wait isn't speed
      const stayedInView = inView();
      const replacedBefore = dev.pool.replaced; // nor is the wait for an engine that broke
      try {
        const entry = await reviewGame(game, who, dev, (n, total, stage, frame?: Frame) => {
          if (!live()) return;
          if (frame) {
            current.fen = frame.fen;
            current.wins = [...current.wins, frame.win];
          }
          current.plies = stage === "positions" ? total : current.plies;
          current.percent = Math.round(stage === "positions" ? (n / total) * 85 : 85 + (n / total) * 15);
          show();
        });
        if (!pausedBefore && pauses.current === pausesBefore && !paused.current && stayedInView() && dev.pool.replaced === replacedBefore) {
          const ms = performance.now() - started;
          dev.learn(plies[i], ms);
          spentMs += ms;
          spentPlies += plies[i];
        }
        if (!live()) return;
        await save(who, entry);
        setStored((s) => [...s.filter((x) => x.review.game.id !== entry.review.game.id), entry]);
        if (who !== SAMPLE) countGameReviewed("own");
        if (first) {
          countEvent("first-review-done");
          first = false;
        }
      } catch (e) {
        // Without an engine the other games would fail the same way, so stop here; a retry carries on from this one.
        if (e instanceof EngineFailed) {
          if (live()) setStatus({ kind: "error", message: e.message, engine: true });
          return;
        }
        // A game the analysis can't read (a broken PGN, a variant that slipped through) is skipped; so is one
        // stopped because the player changed.
      }
    }
    if (!live()) return;
    const p = plan.current;
    const doneNow = new Set([...have.map((s) => s.review.game.id), ...todo.map(gameId)]);
    const next = p && p.target < p.games.length ? fit(p.games, p.target, doneNow, dev) : null;
    setMore(next && next.games > 0 ? next : null);
    setStatus({ kind: "idle" });
  }, []);

  const setPaused = useCallback((reason: Paused) => {
    if (paused.current === reason) return;
    paused.current = reason;
    setPausedNow(reason);
    if (reason) pauses.current++;
    if (reason) device.current?.pool.pause();
    else device.current?.pool.resume();
    setStatus((s) => (s.kind === "analysing" ? { ...s, paused: reason } : s));
  }, []);
  const pause = useCallback(() => setPaused("you"), [setPaused]);
  const resume = useCallback(() => setPaused(null), [setPaused]);

  // A phone or laptop running low, and not charging, waits until it's charging again.
  useEffect(() => {
    let battery: BatteryLike | null = null;
    const check = () => {
      if (!battery) return;
      const low = !battery.charging && battery.level <= LOW_BATTERY;
      if (low && paused.current === null) setPaused("battery");
      else if (!low && paused.current === "battery") setPaused(null);
    };
    (navigator as Navigator & { getBattery?: () => Promise<BatteryLike> })
      .getBattery?.()
      .then((b) => {
        battery = b;
        check();
        b.addEventListener("chargingchange", check);
        b.addEventListener("levelchange", check);
      })
      .catch(() => undefined);
    return () => {
      battery?.removeEventListener("chargingchange", check);
      battery?.removeEventListener("levelchange", check);
    };
  }, [setPaused]);

  // When the library goes away (the games are moving to the new address), so does the work for it.
  useEffect(
    () => () => {
      run.current++;
      device.current?.pool.cancel();
    },
    [],
  );

  // Load the player's saved games, then look for new ones.
  useEffect(() => {
    const token = ++run.current;
    device.current?.pool.cancel(); // the last player's searches that haven't started
    if (paused.current === "you") setPaused(null);
    plan.current = null;
    setMore(null);
    setLoaded(false);
    setStored([]);
    setStatus({ kind: "idle" });
    if (!player) return;
    const fromBrowser = () =>
      loadGames(player.toLowerCase())
        .catch(() => [] as StoredGame[])
        .then((have) => {
          if (run.current !== token) return;
          setStored(have);
          setLoaded(true);
          sync(player, token, have);
        });
    if (player !== SAMPLE) {
      fromBrowser();
      return;
    }
    // The sample is already reviewed: show it at once. (Without reviews.json it is reviewed like any player, which
    // is how that file gets made.)
    sampleReviews().then((reviews) => {
      if (run.current !== token) return;
      if (!reviews) return void fromBrowser();
      setStored(reviews);
      setLoaded(true);
    });
  }, [player, sync, setPaused]);

  // Coming back to the tab after a while: look for games played since.
  const storedRef = useRef(stored);
  storedRef.current = stored;
  const statusRef = useRef(status);
  statusRef.current = status;
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !player || player === SAMPLE || !loaded) return;
      if (statusRef.current.kind === "analysing" || statusRef.current.kind === "checking") return;
      if (Date.now() - lastCheck.current < RECHECK_MS) return;
      sync(player, run.current, storedRef.current);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [player, loaded, sync]);

  const start = useCallback(async (username: string, site: Site) => {
    const name = await findPlayer(username, site);
    writePlayer(name);
    setPlayer(name);
    countEvent("player-entered");
  }, []);

  // Another budget's worth of older games, once the current ones are done.
  const reviewMore = useCallback(() => {
    const p = plan.current;
    if (!player || !p || !more || statusRef.current.kind !== "idle") return;
    writeTarget(player, p.target + more.span);
    setMore(null);
    sync(player, run.current, storedRef.current);
  }, [player, more, sync]);

  const retry = useCallback(() => {
    if (player && statusRef.current.kind === "error") sync(player, run.current, storedRef.current);
  }, [player, sync]);

  const startSample = useCallback(() => {
    writePlayer(SAMPLE);
    setPlayer(SAMPLE);
    countEvent("sample-opened");
  }, []);

  const leave = useCallback(() => {
    writePlayer(null);
    setPlayer(null);
  }, []);

  const forgetPlayer = useCallback(async () => {
    if (!player) return;
    run.current++;
    device.current?.pool.cancel();
    writeTarget(player, null);
    try {
      localStorage.removeItem(addedKey(player));
    } catch {
      // Nothing was stored, then.
    }
    await forget(player.toLowerCase());
    await forgetCompared(player);
    writePlayer(null);
    setPlayer(null);
  }, [player]);

  // `status` changes many times a second while a game is analysed; the statistics only change with `stored`.
  const derived = useMemo(() => {
    const method = { engine: "Stockfish 19 Lite", nodes: NODES, analysis_version: ANALYSIS_VERSION };
    return { overview: buildOverview(stored, player ?? "", method), games: gameList(stored), practice: practicePositions(stored) };
  }, [stored, player]);

  // Tell the extension, if it's installed, which player this is and their habits, for its own reviews. It watches
  // chess.com only, so a Lichess player isn't sent.
  const watched = !!player && player !== SAMPLE && siteOf(player) === "chesscom";
  useEffect(() => {
    if (!watched) return;
    helloExtension(player!);
  }, [player, watched]);
  useEffect(() => {
    if (!watched || derived.overview.empty || !derived.overview.weaknesses.length) return;
    habitsToExtension(player!, derived.overview.weaknesses);
  }, [player, watched, derived.overview]);

  const value = useMemo<LibraryValue>(
    () => ({ player, loaded, stored, ...derived, isSample: player === SAMPLE, more, reviewMore, retry, unsaved, paused: pausedNow, pause, resume, start, startSample, leave, forgetPlayer }),
    [player, loaded, stored, derived, more, reviewMore, retry, unsaved, pausedNow, pause, resume, start, startSample, leave, forgetPlayer],
  );

  return (
    <LibraryContext.Provider value={value}>
      <StatusContext.Provider value={status}>{children}</StatusContext.Provider>
    </LibraryContext.Provider>
  );
}

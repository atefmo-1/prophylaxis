import { Segmented } from "./components/Segmented";
import { nameOf, profileUrl, siteName } from "./lib/player";
import { useEffect, useRef, useState } from "react";
import { HoldButton } from "./components/HoldButton";
import { Mark } from "./components/Mark";
import { BackupItems } from "./components/Backup";
import { HandingOver, MovedBar } from "./components/Moving";
import { ComparePill, failure, pausedLabel, ProgressPill } from "./components/Progress";
import { useOverview } from "./data";
import { canChooseCounting, countPage, countVisit, counting, setCounting, type Visitor } from "./lib/analytics";
import { extensionFits, MAKER, REPO, STORE, timeLeft } from "./lib/format";
import { useSounds } from "./lib/sound";
import { useTheme, type ThemeChoice } from "./lib/theme";
import { ComparisonProvider, useCurrentComparison } from "./library/Comparison";
import { LibraryProvider, useLibrary, useLibraryStatus } from "./library/Library";
import { Compare } from "./pages/Compare";
import { Games } from "./pages/Games";
import { Habits } from "./pages/Habits";
import { Openings } from "./pages/Openings";
import { Practice } from "./pages/Practice";
import { Puzzles } from "./pages/Puzzles";
import { Wins } from "./pages/Wins";
import { Start } from "./pages/Start";
import { Review } from "./review/Review";
import { href, useRoute, type Route } from "./router";

const NAV: { label: string; route: Route; match: Route["name"][] }[] = [
  { label: "Review", route: { name: "latest" }, match: ["latest", "game"] },
  { label: "Habits", route: { name: "patterns" }, match: ["patterns"] },
  { label: "Practice", route: { name: "practice", tag: null }, match: ["practice", "puzzles", "win"] },
  { label: "Games", route: { name: "games" }, match: ["games"] },
  { label: "Openings", route: { name: "openings" }, match: ["openings"] },
  { label: "Compare", route: { name: "compare", player: null }, match: ["compare"] },
];

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function ThemeSwitch() {
  const [choice, setChoice] = useTheme();
  return <Segmented className="theme" label="Colour theme" value={choice} onChange={setChoice} choices={THEMES} />;
}

const ON_OFF: { value: "on" | "off"; label: string }[] = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
];

function SoundSwitch() {
  const [on, setOn] = useSounds();
  return <Segmented className="theme" label="Move sounds" value={on ? "on" : "off"} onChange={(v) => setOn(v === "on")} choices={ON_OFF} />;
}

/** Anonymous usage counts on or off for this browser (lib/analytics.ts). */
function CountingSwitch() {
  const [on, setOn] = useState(counting);
  return (
    <button
      type="button"
      onClick={() => {
        setCounting(!on);
        setOn(!on);
      }}
    >
      {on ? "Stop counting my visits" : "Count my visits again"}
      <span className="me-note">
        {on ? "Pages opened, players added, games reviewed and a few actions are counted anonymously: never your username or games." : "Nothing is counted from this browser."}
      </span>
    </button>
  );
}

/** The player this browser follows, with switching and deleting their data. */
function PlayerMenu({ player }: { player: string }) {
  const { leave, forgetPlayer, isSample, pause, resume, retry } = useLibrary();
  const status = useLibraryStatus();
  const overview = useOverview();
  const player_ = overview.status === "ready" && !overview.data.empty ? overview.data.player : null;
  const rating = player_?.rating ?? null;
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => menu.current?.removeAttribute("open");
  // A click or tap anywhere else closes the menu, as people expect of one.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = menu.current;
      if (el?.open && !el.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, []);
  return (
    <details
      className="me"
      ref={menu}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !menu.current?.open) return;
        close();
        menu.current.querySelector("summary")?.focus();
      }}
    >
      <summary>
        {isSample ? "Sample player" : nameOf(player)} {rating !== null && (
          <span className="num" title={`${player_!.rating_time_class} rating`}>
            {rating}
          </span>
        )}
      </summary>
      <div className="me-menu">
        <div className="me-theme">
          Theme <ThemeSwitch />
        </div>
        <div className="me-theme">
          Move sounds <SoundSwitch />
        </div>
        {status.kind === "error" && (
          <button type="button" onClick={retry}>
            Try again
            <span className="me-note">{failure(status.engine)}, so new games aren't being reviewed.</span>
          </button>
        )}
        {status.kind === "analysing" && (
          <button type="button" onClick={status.paused ? resume : pause}>
            {status.paused ? "Resume reviewing" : "Pause reviewing"}
            <span className="me-note">
              Game {status.done + 1}
              {status.loading ? "" : ` of ${status.total}`} · {status.paused ? pausedLabel(status.paused) : status.loading ? "loading your other games" : `${timeLeft(status.eta)} left`}
            </span>
          </button>
        )}
        {!isSample && (
          <a href={profileUrl(player)} target="_blank" rel="noreferrer" onClick={close}>
            Profile on {siteName(player)}
          </a>
        )}
        <button
          type="button"
          onClick={() => {
            close();
            leave();
          }}
        >
          {isSample ? "Leave the sample" : "Switch player"}
        </button>
        {!isSample && <BackupItems />}
        <a href={`${REPO}/issues/new`} target="_blank" rel="noreferrer" onClick={close}>
          Send feedback
          <span className="me-note">An idea, a wrong explanation, a bug: on GitHub.</span>
        </a>
        {extensionFits() && (
          <a href={STORE} target="_blank" rel="noreferrer" onClick={close}>
            Chrome extension
            <span className="me-note">Reviews each chess.com game the moment it ends, beside the board.</span>
          </a>
        )}
        {canChooseCounting() && <CountingSwitch />}
        <a href={`${import.meta.env.BASE_URL}privacy.html`} onClick={close}>
          Privacy
          <span className="me-note">Your games stay on this device. What is counted, and how to stop it.</span>
        </a>
        <a href={`${REPO}#licence`} target="_blank" rel="noreferrer" onClick={close}>
          Source code and licences
          <span className="me-note">Free software: GPL-3.0, with Maia-3 (CSSLab) under AGPL-3.0.</span>
        </a>
        <a href={MAKER.url} target="_blank" rel="noreferrer" onClick={close}>
          Made by {MAKER.name}
          <span className="me-note">What else I build, and how to reach me: {MAKER.site}.</span>
        </a>
        {!isSample && (
          <HoldButton
            className="me-danger"
            onDone={() => {
              close();
              forgetPlayer();
            }}
          >
            Hold to delete {nameOf(player)}'s reviews
            <span className="me-note">From this browser only. You can review the games again later.</span>
          </HoldButton>
        )}
      </div>
    </details>
  );
}

function TopBar({ route }: { route: Route }) {
  const { player, isSample, leave } = useLibrary();
  const { target } = useCurrentComparison();
  // When the sections scroll sideways (narrow screens), keep the current one in view.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [route.name]);
  return (
    <header className="topbar">
      <a className="brand" href={href({ name: "latest" })}>
        <Mark />
        Prophylaxis
      </a>
      {player && (
        <nav className="topnav" aria-label="Sections" ref={nav}>
          {NAV.map((item) => (
            <a key={item.label} href={href(item.route.name === "compare" ? { name: "compare", player: target } : item.route)} aria-current={item.match.includes(route.name) ? "page" : undefined}>
              {item.label}
            </a>
          ))}
        </nav>
      )}
      <div className="topbar-end">
        {isSample && (
          <button type="button" className="sample-cta" onClick={leave} title="These are made-up beginner games, played by a weak engine.">
            Review your own games
          </button>
        )}
        {player && <ProgressPill />}
        {player && route.name !== "compare" && <ComparePill />}
        {/* With a player, the theme is in their menu; before one is chosen, it's here. */}
        {!player && <ThemeSwitch />}
        {player && <PlayerMenu player={player} />}
      </div>
    </header>
  );
}

/** `offerMove`: at the old address, with saved games to bring to the new one. `nothingFound`: there were none to bring. */
export function App({ offerMove = false, nothingFound = false }: { offerMove?: boolean; nothingFound?: boolean }) {
  const [handing, setHanding] = useState<{ tab: Window } | null>(null);
  if (handing) return <HandingOver tab={handing.tab} />; // in place of the library, so nothing is being reviewed meanwhile
  return (
    <LibraryProvider>
      <ComparisonProvider>
        <Shell onMove={offerMove ? (tab) => setHanding({ tab }) : null} nothingFound={nothingFound} />
      </ComparisonProvider>
    </LibraryProvider>
  );
}

// The page names counted (lib/analytics.ts): which page, never which game or player.
const PAGE_NAMES: Record<Route["name"], string> = {
  latest: "review", game: "review", patterns: "habits", games: "games", practice: "practice", puzzles: "puzzles", win: "win",
  openings: "openings", compare: "compare",
};

function Shell({ onMove, nothingFound }: { onMove: ((tab: Window) => void) | null; nothingFound: boolean }) {
  const route = useRoute();
  const { player, isSample, unsaved } = useLibrary();

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [route.name, route.name === "game" ? route.id : null]);

  const page = !player ? "/start" : `${isSample ? "/sample" : ""}/${PAGE_NAMES[route.name]}`;
  useEffect(() => countPage(page), [page]);
  // Once per load, with who this device belongs to as the page opened (the player is read from storage at once).
  const visitor: Visitor = !player ? "no-games" : isSample ? "sample" : "own-games";
  const firstVisitor = useRef(visitor);
  useEffect(() => countVisit(firstVisitor.current), []);

  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <TopBar route={route} />
      {onMove && <MovedBar onMove={onMove} />}
      {unsaved && (
        <div className="moved" role="status">
          <p>This browser isn't letting Prophylaxis save your reviews, so they'll be gone when you close this tab. A private window or a full disk can cause that.</p>
        </div>
      )}
      <main id="main">
        {!player ? (
          <Start nothingFound={nothingFound} />
        ) : route.name === "patterns" ? (
          <Habits />
        ) : route.name === "practice" ? (
          <Practice tag={route.tag} />
        ) : route.name === "puzzles" ? (
          <Puzzles tag={route.tag} />
        ) : route.name === "win" ? (
          <Wins id={route.id} />
        ) : route.name === "games" ? (
          <Games />
        ) : route.name === "openings" ? (
          <Openings />
        ) : route.name === "compare" ? (
          <Compare player={route.player} />
        ) : (
          <Review id={route.name === "game" ? route.id : null} ply={route.name === "game" ? route.ply : null} />
        )}
      </main>
    </div>
  );
}

// Anonymous counts of how the site is used, sent to GoatCounter (goatcounter.com: open source, no cookies, no
// personal data). Nothing about a player is ever sent: no username, no game, no move, no rating. Only which page was
// opened ("/habits"), a handful of actions ("first-review-done"), how many players are added and games reviewed
// ("player-added/chesscom", "games-reviewed/own"), and the answer to "Was this explanation right?" with the kind of
// explanation it was ("vote/no/allowed_fork"). Sent as a plain request from this file, so no
// third-party script runs on the site. Off when SITE is empty, on localhost, in the Chrome extension (its panel
// reuses the review screen, and the extension promises no analytics), inside another page (the portfolio's live demo
// promises nothing leaves the browser), with Do Not Track or Global Privacy Control, or after "Stop counting my
// visits" in the player menu.
//
// Whether people come back: the day of the last visit stays on this device, and each new day's first visit sends
// only how long it has been, in rough steps ("visit/2-7-days/own-games"). No id or date leaves the browser, so
// visits can't be joined into a person's history.

import type { Site } from "./player";

/** The GoatCounter site code (https://<SITE>.goatcounter.com). Empty: nothing is counted, as in the extension's build. */
const SITE = import.meta.env.MODE === "extension" ? "" : "atefmo";
const OFF_KEY = "coach.analytics.off";
const LAST_KEY = "coach.analytics.lastVisit"; // the local day of the last visit, "2026-12-04"; never sent

function optedOut(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (nav.doNotTrack === "1" || nav.globalPrivacyControl === true) return true;
  try {
    return localStorage.getItem(OFF_KEY) === "1";
  } catch {
    return false;
  }
}

const local = () => ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) || location.hostname.endsWith(".localhost");

/** Only the website counts: not the extension's pages (chrome-extension:) or anything else that isn't a web page. */
const website = () => location.protocol === "https:" || location.protocol === "http:";

function embedded(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true; // a cross-origin parent hides itself, which also means embedded
  }
}

/** Whether anything is counted in this browser. */
export const counting = () => !!SITE && website() && !local() && !embedded() && !optedOut();

/** Whether the visitor can turn counting off (or back on) here: it's set up and the browser isn't already saying no. */
export const canChooseCounting = () => !!SITE && website() && !local() && !embedded();

export function setCounting(on: boolean) {
  try {
    if (on) localStorage.removeItem(OFF_KEY);
    else {
      localStorage.setItem(OFF_KEY, "1");
      localStorage.removeItem(LAST_KEY);
    }
  } catch {
    // Storage unavailable: the browser's own Do Not Track setting is the way to say no.
  }
}

function send(path: string, event: boolean) {
  if (!counting()) return;
  const params = new URLSearchParams({ p: path, t: path, e: String(event), s: `${screen.width},${screen.height}`, rnd: String(Math.random()) });
  // Only where a visitor came from (a site's address, never a page on it), and only on the first page.
  if (!event && document.referrer && !sent) {
    try {
      const from = new URL(document.referrer);
      if (from.host !== location.host) params.set("r", from.origin);
    } catch {
      // An unreadable referrer is simply left out.
    }
  }
  sent = true;
  if (SITE) new Image().src = `https://${SITE}.goatcounter.com/count?${params}`;
}
let sent = false;

/** A page was opened: "/habits", "/sample/review". Never an id or a name. */
export const countPage = (page: string) => send(page, false);

/** Something happened: "first-review-done", "vote/yes/hanging_piece". */
export const countEvent = (name: string) => send(name, true);

/**
 * A player's games loaded on the site for the first time in this browser: "player-added/chesscom" or
 * "player-added/lichess". Only the site is sent; the caller keeps the "already counted" flag on the device.
 */
export const countPlayerAdded = (site: Site) => countEvent(`player-added/${site}`);

/**
 * The site's own engine finished reviewing one game: one of the player's own ("own") or one of another player's for
 * Compare ("compare"). Not reviews imported from the Chrome extension, and not the sample player's.
 */
export const countGameReviewed = (whose: "own" | "compare") => countEvent(`games-reviewed/${whose}`);

/** Who is visiting, as far as this device shows: their own games are here, only the sample, or nothing yet. */
export type Visitor = "own-games" | "sample" | "no-games";

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** How long since the last visit, in the steps that are counted. Null when it's the same day. */
export function returnStep(last: string | null, today: string, visitor: Visitor): string | null {
  if (last === today) return null;
  // A device with games but no recorded visit was used before visits were counted: back, after an unknown gap.
  if (!last) return visitor === "no-games" ? "first" : "back-unknown";
  const days = Math.round((Date.parse(today) - Date.parse(last)) / 86_400_000);
  if (!(days >= 1)) return "back-unknown"; // a clock that moved backwards, or an unreadable date
  return days === 1 ? "1-day" : days <= 7 ? "2-7-days" : days <= 30 ? "8-30-days" : "31-plus-days";
}

/** Once a day per device: whether this is a first visit or a return, and roughly after how long. */
export function countVisit(visitor: Visitor) {
  if (!counting()) return;
  const today = day(new Date());
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_KEY);
    localStorage.setItem(LAST_KEY, today);
  } catch {
    return; // without storage every visit would look like a first one, so nothing is counted
  }
  const step = returnStep(last, today, visitor);
  if (step) countEvent(`visit/${step}/${visitor}`);
}

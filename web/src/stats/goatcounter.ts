// Reading the site's anonymous counts back from GoatCounter (lib/analytics.ts sends them), for stats.html. The
// owner types a GoatCounter API token that can read statistics; it is kept only in this browser and sent only to
// GoatCounter. Everything else here is pure, so it can be tested without a network.
import { TAG_INFO } from "../analysis/catalog";

export const SITE = "atefmo";
const API = `https://${SITE}.goatcounter.com/api/v0`;

/** One path and how many times GoatCounter counted it in the range. */
export interface Hit {
  path: string;
  event: boolean;
  count: number;
}

/** Why a request failed, in words the page can show. */
export class StatsError extends Error {}

const hour = (d: Date) => {
  const r = new Date(d);
  r.setUTCMinutes(0, 0, 0);
  return r.toISOString().replace(".000Z", "Z");
};

/** Every path counted between `start` and `end`, events included. */
export async function fetchHits(token: string, start: Date, end: Date, get: typeof fetch = fetch): Promise<Hit[]> {
  const out: Hit[] = [];
  const seen: number[] = [];
  for (let page = 0; page < 50; page++) {
    const params = new URLSearchParams({ start: hour(start), end: hour(new Date(end.getTime() + 3600_000)), limit: "100" });
    if (seen.length) params.set("exclude_paths", seen.join(","));
    const res = await get(`${API}/stats/hits?${params}`, { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
    if (res.status === 401) throw new StatsError("GoatCounter didn't accept that token. Check it, or make a new one.");
    if (res.status === 403) throw new StatsError("That token can't read statistics. Make one with “Read statistics” ticked.");
    if (res.status === 429) throw new StatsError("GoatCounter asked for a pause. Try again in a few seconds.");
    if (!res.ok) throw new StatsError(`GoatCounter answered ${res.status}. Try again in a minute.`);
    const body = (await res.json()) as { hits: { path: string; path_id: number; event: boolean; count: number }[]; more: boolean };
    for (const h of body.hits) {
      seen.push(h.path_id);
      out.push({ path: h.path, event: h.event, count: h.count });
    }
    if (!body.more || !body.hits.length) break;
  }
  return out;
}

/** The tactic each kind of explanation is about, so answers can be read per tactic. */
const TACTIC: Record<string, string> = {
  hanging_piece: "Hanging piece",
  missed_free_piece: "Hanging piece",
  allowed_fork: "Fork",
  missed_fork: "Fork",
  allowed_pin: "Pin",
  missed_pin: "Pin",
  allowed_skewer: "Skewer",
  missed_skewer: "Skewer",
  allowed_discovered_attack: "Discovered attack",
  missed_discovered_attack: "Discovered attack",
  trapped_piece: "Trapped piece",
  missed_trapped_piece: "Trapped piece",
  allowed_mate: "Checkmate",
  missed_mate: "Checkmate",
  back_rank_mate: "Checkmate",
  allowed_stalemate: "Stalemate",
  lost_material: "Material",
  lost_pawn: "Material",
  missed_pawn: "Material",
  missed_tactic: "Material",
  ignored_threat: "Material",
  time_pressure: "Clock",
  rushed: "Clock",
  no_reason: "No reason given",
};

export interface VoteRow {
  kind: string;
  /** The explanation's name on the site ("Walking into forks"), or the raw kind if it isn't known. */
  title: string;
  yes: number;
  no: number;
}

export interface TacticVotes {
  tactic: string;
  yes: number;
  no: number;
  kinds: VoteRow[];
}

export interface Summary {
  total: number;
  players: { chesscom: number; lichess: number };
  games: { own: number; compare: number };
  firstReviews: number;
  /** "first", "1-day", … by who was visiting ("own-games", "sample", "no-games"). */
  visits: Record<string, Record<string, number>>;
  votes: TacticVotes[];
  pages: Hit[];
  /** Events none of the sections above reads. */
  other: Hit[];
}

export const VISIT_STEPS = ["first", "1-day", "2-7-days", "8-30-days", "31-plus-days", "back-unknown"] as const;
export const VISITORS = ["own-games", "sample", "no-games"] as const;

/** GoatCounter sends paths as they were counted ("vote/no/allowed_fork"); older counts may start with a slash. */
const clean = (path: string) => path.replace(/^\/+/, "");

export function summarize(hits: Hit[]): Summary {
  const s: Summary = {
    total: 0,
    players: { chesscom: 0, lichess: 0 },
    games: { own: 0, compare: 0 },
    firstReviews: 0,
    visits: {},
    votes: [],
    pages: [],
    other: [],
  };
  const votes = new Map<string, VoteRow>();
  for (const hit of hits) {
    s.total += hit.count;
    if (!hit.event) {
      s.pages.push(hit);
      continue;
    }
    const parts = clean(hit.path).split("/");
    const [head, a, b] = parts;
    if (head === "player-added" && (a === "chesscom" || a === "lichess") && parts.length === 2) s.players[a] += hit.count;
    else if (head === "games-reviewed" && (a === "own" || a === "compare") && parts.length === 2) s.games[a] += hit.count;
    else if (head === "first-review-done" && parts.length === 1) s.firstReviews += hit.count;
    else if (head === "visit" && parts.length === 3) {
      s.visits[a] ??= {};
      s.visits[a][b] = (s.visits[a][b] ?? 0) + hit.count;
    } else if (head === "vote" && (a === "yes" || a === "no") && b && parts.length === 3) {
      const row = votes.get(b) ?? { kind: b, title: TAG_INFO[b]?.title ?? (b === "no_reason" ? "No reason given" : b), yes: 0, no: 0 };
      row[a] += hit.count;
      votes.set(b, row);
    } else s.other.push(hit);
  }
  const groups = new Map<string, TacticVotes>();
  for (const row of votes.values()) {
    const tactic = TACTIC[row.kind] ?? "Other";
    const g = groups.get(tactic) ?? { tactic, yes: 0, no: 0, kinds: [] };
    g.yes += row.yes;
    g.no += row.no;
    g.kinds.push(row);
    groups.set(tactic, g);
  }
  const answers = (r: { yes: number; no: number }) => r.yes + r.no;
  s.votes = [...groups.values()].sort((x, y) => answers(y) - answers(x) || x.tactic.localeCompare(y.tactic));
  for (const g of s.votes) g.kinds.sort((x, y) => answers(y) - answers(x) || x.title.localeCompare(y.title));
  s.pages.sort((x, y) => y.count - x.count);
  s.other.sort((x, y) => y.count - x.count);
  return s;
}

// stats.html: the site's anonymous counts and the "Was this explanation right?" answers, read back from GoatCounter
// with the owner's token. Not linked from the site, and nothing on this page is counted.
import { useCallback, useEffect, useState } from "react";
import { interval } from "../analysis/stats";
import { fetchHits, SITE, StatsError, summarize, VISIT_STEPS, VISITORS, type Hit, type Summary } from "./goatcounter";

const TOKEN_KEY = "prophylaxis.stats.token";
const RANGES = [
  { id: "7", label: "7 days", days: 7 },
  { id: "30", label: "30 days", days: 30 },
  { id: "90", label: "90 days", days: 90 },
  { id: "all", label: "Since counting began", days: null },
] as const;
const COUNTING_BEGAN = new Date("2026-11-01T00:00:00Z");

const STEP_LABEL: Record<string, string> = {
  first: "First visit",
  "1-day": "Back the next day",
  "2-7-days": "Back after 2–7 days",
  "8-30-days": "Back after 8–30 days",
  "31-plus-days": "Back after 31+ days",
  "back-unknown": "Back, gap unknown",
};
const VISITOR_LABEL: Record<string, string> = { "own-games": "Own games", sample: "Sample only", "no-games": "No games yet" };

function readToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

const n = (x: number) => x.toLocaleString("en-US");
const pct = (x: number) => `${Math.round(x * 100)}%`;

export function StatsPage() {
  const [token, setToken] = useState(readToken);
  const [range, setRange] = useState<(typeof RANGES)[number]["id"]>("30");
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; summary: Summary; at: Date }
  >({ kind: "idle" });

  const load = useCallback(async (tok: string, id: string) => {
    const r = RANGES.find((x) => x.id === id) ?? RANGES[1];
    const end = new Date();
    const start = r.days === null ? COUNTING_BEGAN : new Date(end.getTime() - r.days * 86_400_000);
    setState({ kind: "loading" });
    try {
      const hits = await fetchHits(tok, start, end);
      setState({ kind: "ready", summary: summarize(hits), at: end });
    } catch (e) {
      setState({ kind: "error", message: e instanceof StatsError ? e.message : "Couldn't reach GoatCounter. Check the connection and try again." });
    }
  }, []);

  useEffect(() => {
    if (token) void load(token, range);
  }, [token, range, load]);

  if (!token) return <TokenForm onToken={setToken} />;

  const forget = () => {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      // Nothing was kept.
    }
    setToken("");
    setState({ kind: "idle" });
  };

  return (
    <main className="st">
      <header className="st-head">
        <h1>Prophylaxis numbers</h1>
        <p className="st-lede">Anonymous counts from GoatCounter ({SITE}.goatcounter.com). No usernames, games or moves are ever sent.</p>
        <div className="st-bar">
          <div className="st-range" role="group" aria-label="Period">
            {RANGES.map((r) => (
              <button key={r.id} type="button" aria-pressed={r.id === range} onClick={() => setRange(r.id)}>
                {r.label}
              </button>
            ))}
          </div>
          <button type="button" className="st-quiet" onClick={() => void load(token, range)} disabled={state.kind === "loading"}>
            Refresh
          </button>
          <button type="button" className="st-quiet" onClick={forget}>
            Forget token
          </button>
        </div>
      </header>
      {state.kind === "loading" && <p className="st-note">Reading the counts…</p>}
      {state.kind === "error" && (
        <p className="st-error" role="alert">
          {state.message}
        </p>
      )}
      {state.kind === "ready" && <Report s={state.summary} at={state.at} />}
    </main>
  );
}

function TokenForm({ onToken }: { onToken: (t: string) => void }) {
  const [value, setValue] = useState("");
  const [keep, setKeep] = useState(true);
  return (
    <main className="st st--narrow">
      <h1>Prophylaxis numbers</h1>
      <p className="st-lede">
        The site's anonymous counts and the answers to “Was this explanation right?”, read from GoatCounter. To see
        them, paste a GoatCounter API token.
      </p>
      <ol className="st-steps">
        <li>
          Sign in at <a href={`https://${SITE}.goatcounter.com`}>{SITE}.goatcounter.com</a>, click your username in the top
          menu, then API.
        </li>
        <li>Make a new token with only “Read statistics” ticked, and copy it.</li>
        <li>Paste it here. It's kept in this browser only and sent only to GoatCounter.</li>
      </ol>
      <form
        className="st-form"
        onSubmit={(e) => {
          e.preventDefault();
          const t = value.trim();
          if (!t) return;
          if (keep) {
            try {
              localStorage.setItem(TOKEN_KEY, t);
            } catch {
              // Without storage the token lasts until the tab closes.
            }
          }
          onToken(t);
        }}
      >
        <label htmlFor="st-token">GoatCounter API token</label>
        <input id="st-token" type="password" autoComplete="off" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} />
        <label className="st-check">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Remember it on this device
        </label>
        <button type="submit" disabled={!value.trim()}>
          Show the numbers
        </button>
      </form>
    </main>
  );
}

function Report({ s, at }: { s: Summary; at: Date }) {
  const answers = s.votes.reduce((a, g) => a + g.yes + g.no, 0);
  const right = s.votes.reduce((a, g) => a + g.yes, 0);
  return (
    <>
      <section className="st-figures" aria-label="Totals">
        <Figure value={s.players.chesscom + s.players.lichess} label="Players added" detail={`${n(s.players.chesscom)} chess.com, ${n(s.players.lichess)} Lichess`} />
        <Figure value={s.games.own + s.games.compare} label="Games reviewed" detail={`${n(s.games.own)} own, ${n(s.games.compare)} for Compare`} />
        <Figure value={s.firstReviews} label="First reviews finished" detail="A player's very first game, reviewed" />
        <Figure value={answers} label="Explanation answers" detail={answers ? `${pct(right / answers)} said right` : "None yet"} />
      </section>

      <section className="st-section">
        <h2>Was this explanation right?</h2>
        <p className="st-note">
          Asked under the explanation of a mistake. Share right has a 90% interval; with few answers it is wide.
        </p>
        {s.votes.length ? <VoteTable s={s} /> : <p className="st-empty">No answers yet in this period.</p>}
      </section>

      <section className="st-section">
        <h2>Visits</h2>
        <p className="st-note">Once a day per browser: a first visit, or a return and roughly how long it had been.</p>
        <Visits s={s} />
      </section>

      <section className="st-section st-two">
        <div>
          <h2>Pages opened</h2>
          <Plain hits={s.pages} empty="No pages counted in this period." />
        </div>
        <div>
          <h2>Other actions</h2>
          <Plain hits={s.other} empty="No other actions counted in this period." />
        </div>
      </section>

      <p className="st-foot">
        Read {at.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}. GoatCounter counts a path at most
        once per browser every 8 hours unless Sessions is turned off in its settings (Settings → Data collection → Sessions), so
        with Sessions on these are closer to “browsers that did this” than to every time it happened.
      </p>
    </>
  );
}

function Figure({ value, label, detail }: { value: number; label: string; detail: string }) {
  return (
    <div className="st-figure">
      <span className="st-figure-n">{n(value)}</span>
      <span className="st-figure-label">{label}</span>
      <span className="st-figure-detail">{detail}</span>
    </div>
  );
}

function Share({ yes, no }: { yes: number; no: number }) {
  const iv = interval(yes, yes + no);
  if (!iv) return <span className="st-dim">–</span>;
  return (
    <span className="st-share">
      <span className="st-share-text">
        {pct(iv.rate)} <span className="st-dim">({pct(iv.lo)}–{pct(iv.hi)})</span>
      </span>
      <span className="st-meter" aria-hidden="true">
        <i style={{ left: `${iv.lo * 100}%`, width: `${Math.max(1, (iv.hi - iv.lo) * 100)}%` }} />
        <b style={{ left: `${iv.rate * 100}%` }} />
      </span>
    </span>
  );
}

function VoteTable({ s }: { s: Summary }) {
  return (
    <div className="st-scroll">
      <table className="st-table">
        <thead>
          <tr>
            <th scope="col">Tactic and explanation</th>
            <th scope="col" className="num">
              Right
            </th>
            <th scope="col" className="num">
              Wrong
            </th>
            <th scope="col">Share right</th>
          </tr>
        </thead>
        {s.votes.map((g) => (
          <tbody key={g.tactic}>
            <tr className="st-group">
              <th scope="row">{g.tactic}</th>
              <td className="num">{n(g.yes)}</td>
              <td className="num">{n(g.no)}</td>
              <td>
                <Share yes={g.yes} no={g.no} />
              </td>
            </tr>
            {g.kinds.length > 1 &&
              g.kinds.map((k) => (
                <tr key={k.kind} className="st-kind">
                  <th scope="row">{k.title}</th>
                  <td className="num">{n(k.yes)}</td>
                  <td className="num">{n(k.no)}</td>
                  <td>
                    <Share yes={k.yes} no={k.no} />
                  </td>
                </tr>
              ))}
            {g.kinds.length === 1 && g.kinds[0].title !== g.tactic && (
              <tr className="st-kind">
                <th scope="row" colSpan={4}>
                  {g.kinds[0].title}
                </th>
              </tr>
            )}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function Visits({ s }: { s: Summary }) {
  const steps = [...VISIT_STEPS, ...Object.keys(s.visits).filter((k) => !(VISIT_STEPS as readonly string[]).includes(k))];
  const rows = steps.filter((step) => s.visits[step]);
  if (!rows.length) return <p className="st-empty">No visits counted in this period.</p>;
  return (
    <div className="st-scroll">
      <table className="st-table st-visits">
        <thead>
          <tr>
            <th scope="col">Visit</th>
            {VISITORS.map((v) => (
              <th key={v} scope="col" className="num">
                {VISITOR_LABEL[v]}
              </th>
            ))}
            <th scope="col" className="num">
              All
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((step) => {
            const row = s.visits[step];
            const all = Object.values(row).reduce((a, b) => a + b, 0);
            return (
              <tr key={step}>
                <th scope="row">{STEP_LABEL[step] ?? step}</th>
                {VISITORS.map((v) => (
                  <td key={v} className="num">
                    {row[v] ? n(row[v]) : <span className="st-dim">0</span>}
                  </td>
                ))}
                <td className="num">{n(all)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Plain({ hits, empty }: { hits: Hit[]; empty: string }) {
  if (!hits.length) return <p className="st-empty">{empty}</p>;
  return (
    <div className="st-scroll">
      <table className="st-table">
        <tbody>
          {hits.map((h) => (
            <tr key={h.path}>
              <th scope="row" className="st-path">
                {h.path}
              </th>
              <td className="num">{n(h.count)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

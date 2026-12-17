// Habits: the one thing to work on first, then skill areas, every habit, trends and where mistakes happen.
import { Move as Figurine } from "../components/Notation";
import type { ReactNode } from "react";
import { Board, type Arrow } from "../components/Board";
import { GameChart, Legend, RateRows } from "../components/charts";
import { useOverview } from "../data";
import { useLibrary } from "../library/Library";
import { RESULT_META, day } from "../lib/format";
import { hasPuzzles } from "../lib/puzzles";
import { href } from "../router";
import type { Overview, Skill, Weakness } from "../types";
import "./pages.css";
import { NotEnough } from "../components/Progress";
import { SKILL_RECENT } from "../analysis/stats";
import { LoadError } from "../components/LoadError";
import { Week } from "./Week";

const MIN_GAMES = 5;

function windowLine(w: Weakness) {
  const { last, prev, size } = w.windows;
  return `${last} of your last ${size} games${prev !== null ? ` (${prev} of the ${size} before)` : ""}`;
}

function Direction({ now, was, better }: { now: number; was: number | null; better: "higher" | "lower" }) {
  if (was === null) return null;
  const diff = now - was;
  if (Math.abs(diff) < Math.max(0.05 * Math.abs(was), 0.1)) return <span className="trend trend--flat">about the same</span>;
  const improving = better === "higher" ? diff > 0 : diff < 0;
  return (
    <span className={`trend ${improving ? "trend--good" : "trend--bad"}`}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d={diff > 0 ? "M2 8l4-4 4 4" : "M2 4l4 4 4-4"} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {improving ? "better" : "worse"}
    </span>
  );
}

const SKILL_UNIT: Record<string, string> = {
  opening: "accuracy",
  safety: "of games",
  tactics: "missed per game",
  endgame: "accuracy",
  converting: "converted",
  time: "of games lost on time",
};

const formatSkill = (s: Skill, v: number | null) =>
  v === null ? "–" : s.key === "tactics" ? v.toFixed(1) : s.unit === "accuracy" ? v.toFixed(0) : `${Math.round(v)}%`;

function Focus({ w }: { w: Weakness }) {
  // A session takes up to five of this habit's positions; say how many there really are.
  const positions = useLibrary().practice.filter((p) => p.tags.some((t) => t.tag === w.tag)).length;
  const ex = w.latest ?? w.examples[0];
  const arrows: Arrow[] = ex ? [{ uci: ex.played_uci, brush: "played" }] : [];
  if (ex?.best_uci && ex.best_uci !== ex.played_uci) arrows.push({ uci: ex.best_uci, brush: "best" });
  return (
    <section className="focus" aria-labelledby="focus-title">
      {ex && (
        <a className="focus-board" href={href({ name: "game", id: ex.game_id, ply: ex.ply })} aria-label="Open this position in the game review">
          <Board fen={ex.fen} orientation={ex.color} arrows={arrows} label={`You played ${ex.played}; ${ex.best} was better`} />
        </a>
      )}
      <div className="focus-text">
        <h2 id="focus-title">Your #1 habit: {w.title.toLowerCase()}</h2>
        <p className="focus-rate">
          It showed up in <b>{windowLine(w)}</b>.
        </p>
        <p>{w.what}</p>
        <p className="focus-fix">
          <b>What to do:</b> {w.fix}
        </p>
        <div className="focus-actions">
          {positions > 0 && (
            <a className="pbtn pbtn--primary" href={href({ name: "practice", tag: w.tag })}>
              {positions >= 5 ? "Practice 5 of these" : positions === 1 ? "Practice this one" : `Practice these ${positions}`}
            </a>
          )}
          {hasPuzzles(w.tag) && (
            <a className="pbtn" href={href({ name: "puzzles", tag: w.tag })}>
              Puzzles like these
            </a>
          )}
        </div>
        {ex && (
          <p className="focus-caption">
            Move {ex.move_number} against {ex.opponent}, {day(ex.date)}: you played{" "}
            <b>
              <Figurine san={ex.played} />
            </b>
            , <b>{ex.best && <Figurine san={ex.best} />}</b> was better.{" "}
            <a href={href({ name: "game", id: ex.game_id, ply: ex.ply })}>Open in review</a>
          </p>
        )}
      </div>
    </section>
  );
}

function Skills({ skills, played }: { skills: Skill[]; played: number }) {
  const games = skills[0]?.games ?? 0;
  return (
    <section className="block" aria-labelledby="skills-title">
      <h2 id="skills-title">Skill areas</h2>
      <p className="block-lede">
        {played > games
          ? `Your last ${games} games against the ${played - games} before.`
          : `Your ${games} games so far. Once you have more than ${SKILL_RECENT}, each area compares your last ${SKILL_RECENT} with the ones before.`}
      </p>
      <div className="table-scroll">
        <table className="ptable skills-table">
          <thead>
            <tr>
              <th scope="col">Area</th>
              <th scope="col" className="num">{played > games ? `Last ${games}` : "Now"}</th>
              <th scope="col" className="num">Before</th>
              <th scope="col">Change</th>
            </tr>
          </thead>
          <tbody>
            {skills.map((s) => (
              <tr key={s.key}>
                <th scope="row">
                  {s.title}
                  <small>
                    {s.question}
                    {s.key === "converting" && s.recent !== null && s.recent < 100 && (
                      <>
                        {" "}
                        <a href={href({ name: "win", id: null })}>Win the ones you didn't</a>
                      </>
                    )}
                  </small>
                </th>
                <td className="num">
                  <b>{formatSkill(s, s.recent)}</b>
                  <small>{SKILL_UNIT[s.key] ?? s.unit}</small>
                </td>
                <td className="num">{s.before !== null ? formatSkill(s, s.before) : "–"}</td>
                <td>{s.recent !== null && <Direction now={s.recent} was={s.before} better={s.better} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function AllHabits({ list }: { list: Weakness[] }) {
  return (
    <section className="block" aria-labelledby="habits-title">
      <h2 id="habits-title">All habits</h2>
      <p className="block-lede">Ranked by the winning chances each one costs you in an average game. One seen in a single game comes last.</p>
      <ol className="habit-list">
        {list.map((w, i) => (
          <li key={w.tag}>
            <span className="habit-rank num">{i + 1}</span>
            <div className="habit-main">
              <b>{w.title}</b>
              <span>{w.what}</span>
            </div>
            <div className="habit-rate">
              <b className="num">
                {w.windows.last} of {w.windows.size}
              </b>
              <span>recent games</span>
            </div>
            <div className="habit-cost">
              <b className="num">{w.impact < 1 ? "under 1%" : `−${Math.round(w.impact)}%`}</b>
              <span>a game</span>
            </div>
            <a className="pbtn" href={href({ name: hasPuzzles(w.tag) ? "puzzles" : "practice", tag: w.tag })}>
              {hasPuzzles(w.tag) ? "Puzzles" : "Practice"}
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Card({ title, takeaway, children, wide }: { title: string; takeaway?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <figure className={`card${wide ? " card--wide" : ""}`}>
      <figcaption>
        <h3>{title}</h3>
        {takeaway && <p>{takeaway}</p>}
      </figcaption>
      {children}
    </figure>
  );
}

const pct0 = (v: number) => `${Math.round(v)}`;

function Trends({ data }: { data: Overview }) {
  const p = data.player;
  // Ratings only make sense within one time control: the one played most.
  const rated = data.series.filter((s) => s.time_class === p.rating_time_class);
  const ratings = rated.map((s) => s.rating);
  const kind = p.rating_time_class.charAt(0).toUpperCase() + p.rating_time_class.slice(1);
  const lo = Math.max(0, Math.floor((Math.min(...ratings) - 10) / 100) * 100);
  const hi = Math.ceil((Math.max(...ratings) + 10) / 100) * 100;
  const mid = Math.round((lo + hi) / 2 / 50) * 50;
  const recent = data.series.slice(-10).map((s) => s.accuracy).filter((a): a is number => a !== null);
  const recentAvg = recent.reduce((a, b) => a + b, 0) / Math.max(1, recent.length);
  // The accuracy axis starts a little below the lowest game, so the trend isn't squashed into the top of the chart.
  const accs = data.series.map((s) => s.accuracy).filter((a): a is number => a !== null);
  const accLow = Math.max(0, Math.floor((Math.min(100, ...accs) - 5) / 10) * 10);
  return (
    <section className="block" aria-labelledby="trends-title">
      <h2 id="trends-title">Trends</h2>
      <div className="cards">
        <Card title={`${kind} rating`} takeaway={`From ${p.start_rating} to ${p.rating}, with a peak of ${p.peak}.`}>
          <GameChart
            label={`${kind} rating after each ${p.rating_time_class} game`}
            series={[{ key: "rating", kind: "line", values: ratings }]}
            domain={[lo, hi]}
            ticks={[lo, mid, hi]}
            format={(v) => String(v)}
            tip={(i) => {
              const s = rated[i];
              return (
                <>
                  <b className="num">{s.rating}</b> {RESULT_META[s.result].label.toLowerCase()} vs {s.opp_rating}, {day(s.t)}
                </>
              );
            }}
          />
        </Card>
        <Card
          title="Accuracy"
          takeaway={`${recentAvg.toFixed(1)} over your last 10 games, ${p.accuracy?.toFixed(1)} overall.`}
        >
          <Legend
            items={[
              { key: "game", label: "Each game", kind: "dot" },
              { key: "avg", label: "Average of the last 10", kind: "line" },
            ]}
          />
          <GameChart
            label="Accuracy per game with a 10-game average"
            series={[
              { key: "game", kind: "dots", values: data.series.map((s) => s.accuracy) },
              { key: "avg", kind: "line", values: data.series.map((s) => s.accuracy_avg10) },
            ]}
            domain={[accLow, 100]}
            ticks={[accLow, Math.round((accLow + 100) / 2), 100]}
            format={pct0}
            tip={(i) => {
              const s = data.series[i];
              return (
                <>
                  <b className="num">{s.accuracy?.toFixed(1) ?? "–"}</b> this game · <span className="num">{s.accuracy_avg10?.toFixed(1)}</span> avg
                </>
              );
            }}
          />
        </Card>
      </div>
    </section>
  );
}

function Mistakes({ data }: { data: Overview }) {
  const speed = data.clock.speed.filter((b) => b.mistake_rate);
  const worstSpeed = speed.filter((b) => b.mistake_rate).sort((a, b) => b.mistake_rate!.rate - a.mistake_rate!.rate)[0];
  const worstPhase = [...data.phases].sort((a, b) => (b.mistake_rate?.rate ?? 0) - (a.mistake_rate?.rate ?? 0))[0];
  return (
    <section className="block" aria-labelledby="where-title">
      <h2 id="where-title">Where and when mistakes happen</h2>
      <p className="block-lede">
        Share of your moves that were a mistake, miss or blunder. The band is the likely range.
      </p>
      <div className="cards">
        <Card
          title="By game phase"
          takeaway={
            <>
              {worstPhase && <>The {worstPhase.phase} is your weakest phase. </>}
              {data.first_mistake_move !== null && <>In half your games with a mistake, the first comes by move {data.first_mistake_move}.</>}
            </>
          }
        >
          <RateRows rows={data.phases.map((ph) => ({ label: ph.phase[0].toUpperCase() + ph.phase.slice(1), sub: `${ph.moves} moves`, ci: ph.mistake_rate }))} />
        </Card>
        <Card
          title="By time spent on the move"
          takeaway={
            worstSpeed
              ? worstSpeed === speed[speed.length - 1] && speed.length > 1
                ? `Moves that took ${worstSpeed.label.toLowerCase()} go wrong most: hard positions take longer, so long thinks mark the hard positions.`
                : `Moves made in ${worstSpeed.label.toLowerCase()} go wrong most.`
              : undefined
          }
        >
          <RateRows rows={data.clock.speed.map((b) => ({ label: b.label, sub: `${b.moves} moves`, ci: b.mistake_rate }))} />
        </Card>
      </div>
    </section>
  );
}

export function Habits() {
  const overview = useOverview();
  if (overview.status === "error") return <LoadError what="your stats" detail={overview.error} />;
  if (overview.status === "loading") return <div className="page" aria-busy="true" />;
  const data = overview.data;
  if (data.empty || data.player.played < MIN_GAMES) return <NotEnough title="Habits need a few games" when={`This page fills in once ${MIN_GAMES} are done.`} />;
  if (data.weaknesses.length === 0) return <p className="pstate">No habits yet: none of your reviewed games has a mistake the coach recognises.</p>;
  return (
    <div className="page">
      <header className="page-top">
        <h1>Habits</h1>
        <p>
          From your {data.player.played} played games.
        </p>
      </header>
      <Week habit={data.weaknesses[0]} />
      <Focus w={data.weaknesses[0]} />
      <Skills skills={data.skills} played={data.player.played} />
      <AllHabits list={data.weaknesses} />
      <Trends data={data} />
      <Mistakes data={data} />
    </div>
  );
}

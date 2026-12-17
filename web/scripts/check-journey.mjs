// A whole visit, start to finish, on the built site (dist/) in a real Chrome: an unknown username, a known one, the
// first review being read live, its key moments retried, a move of your own tried, a copy saved and opened elsewhere, the other games, Habits, Practice, a won game played out, a puzzle, Games, Openings, a phone,
// coming back after a new game, deleting everything, moving from the old address to the new one, a Lichess player's first visit, the chess engine's files failing to
// arrive, and engines that break in the middle of a game.
//
// chess.com and Lichess are played by this script: Chrome is told that every address outside this machine is a small
// server here, which answers their public APIs with a few of the sample player's made-up games (public/sample/). So no
// real player's games are used, and the result doesn't depend on either site being up. Everything else is real:
// Stockfish, the tactic model and Maia run as they do for a visitor. Any request to another address fails the test,
// because the site promises games never leave the browser.
//
// (Answering through Puppeteer's request interception instead looks simpler, but on GitHub's machines it left an
// engine waiting for ever for its file in 19 of 60 tries; without it, or in plain Chrome, 0 of 60.)
//
//   npm run build && npm run test:journey            # or: node scripts/check-journey.mjs [folder for a screenshot on failure]
// Chrome is found in its usual place; set CHROME_PATH to use another.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { Chess } from "chessops/chess";
import { parseFen } from "chessops/fen";
import { makeSquare, parseUci } from "chessops/util";
import puppeteer from "puppeteer-core";
import { isDeepStrictEqual } from "node:util";
import { gameAccuracy } from "../src/analysis/grading.ts";

const out = process.argv[2] ?? ".";
const web = resolve(import.meta.dirname, "..");
const dist = join(web, "dist");
const PLAYER = "JourneyPlayer";
// A game's positions are shared out between the engines a device runs, and each engine remembers what it has read, so the
// number of engines moves the evaluations a little. The sample was reviewed with six: use as many here on any machine,
// so that the same games must give the same reviews.
const CORES = 7; // the site keeps one for the page (src/library/device.ts)
const ACCURACY_TOLERANCE = 0.5; // points from the accuracy of the sample's own review of the same game
const REVIEW_MS = 6 * 60 * 1000; // a slow machine reads a game in well under a minute; this only catches a hang

if (!existsSync(join(dist, "index.html"))) throw new Error("Build the site first: npm run build");
const chrome = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((p) => p && existsSync(p));
if (!chrome) throw new Error("No Chrome found: set CHROME_PATH");

// --- The games ---------------------------------------------------------------------------------------------------

const sample = (file) => JSON.parse(readFileSync(join(web, "public/sample", file), "utf8"));
const renamed = JSON.parse(JSON.stringify(sample("games.json").games).replaceAll("sample-player", PLAYER));
const byId = new Map(renamed.map((g) => [g.url.split("/").pop(), g]));
const reviewed = new Map(sample("reviews.json").map((s) => [s.review.game.id, s.review]));
// Those reviews keep the accuracy of the day they were made; the site works it out again from the winning chances.
for (const r of reviewed.values()) {
  const [white, black] = gameAccuracy([r.start_win_white, ...r.moves.map((m) => m.win_white)]);
  [r.game.accuracy, r.game.opp_accuracy] = r.game.color === "white" ? [white, black] : [black, white];
}
const take = (ids) => ids.map((id) => byId.get(id) ?? assert.fail(`the sample has no game ${id}`));
// Short games with mistakes to find, oldest first. The simple rules name most mistakes themselves; s20 has one that only
// the tactic model names, so without it the model would load but never be asked. s31 is "played" between the two visits.
const FIRST = ["s02", "s05", "s12", "s20", "s29"];
const NAMED_BY_MODEL = "s20";
const LATER = "s31";
const NEWEST = reviewed.get(FIRST.at(-1));
const FORKS = JSON.parse(readFileSync(join(web, "public/puzzles/fork.json"), "utf8")).map(([, fen, moves]) => ({ fen, moves: moves.split(" ") }));

/** What the stand-in chess.com lists right now; the test adds a game to it later. */
let onChessCom = take(FIRST);
const monthOf = (g) => new Date(g.end_time * 1000).toISOString().slice(0, 7).replace("-", "/");
const CHESSCOM = "https://api.chess.com/pub/player";
const user = PLAYER.toLowerCase();

function chesscom(url) {
  const path = url.slice(CHESSCOM.length + 1);
  if (path === user) return { username: PLAYER };
  if (path === `${user}/games/archives`) return { archives: [...new Set(onChessCom.map(monthOf))].sort().map((m) => `${CHESSCOM}/${user}/games/${m}`) };
  const month = path.match(new RegExp(`^${user}/games/(\\d{4}/\\d{2})$`))?.[1];
  if (!month) return null;
  // A variant the coach doesn't review, as a real archive would have: it must not show up anywhere.
  const variant = { ...onChessCom[0], url: "https://www.chess.com/game/live/1", rules: "chess960" };
  return { games: [...onChessCom.filter((g) => monthOf(g) === month), variant] };
}

const STATUS = { checkmated: "mate", resigned: "resign", timeout: "outoftime" };
/** The same kind of game as Lichess sends it. Dated from today, since Lichess is asked for the last two years only. */
function asLichess(g, daysAgo) {
  const winner = ["white", "black"].find((c) => g[c].result === "win");
  const loser = winner === "white" ? "black" : "white";
  const ended = Date.now() - daysAgo * 24 * 3600 * 1000;
  const side = (c) => ({ user: { name: g[c].username }, rating: g[c].rating });
  return {
    id: g.url.split("/").pop(), rated: true, variant: "standard", speed: g.time_class, createdAt: ended - 600_000, lastMoveAt: ended,
    status: STATUS[g[loser].result] ?? assert.fail(`no Lichess ending for ${g[loser].result}`), winner,
    players: { white: side("white"), black: side("black") }, clock: { initial: Number(g.time_control), increment: 0 }, pgn: g.pgn,
  };
}
const LICHESS_GAMES = take(["s21", "s19"]).map((g, i) => asLichess(g, i + 1)); // newest first, as Lichess sends them
const LICHESS = "https://lichess.org/api";

function lichess(url) {
  const { pathname, searchParams } = new URL(url);
  if (pathname.toLowerCase() === `/api/user/${user}`) return JSON.stringify({ username: PLAYER });
  if (pathname.toLowerCase() !== `/api/games/user/${user}`) return null;
  return LICHESS_GAMES.slice(0, Number(searchParams.get("max"))).map((g) => JSON.stringify(g)).join("\n");
}

// --- The site, served the way GitHub Pages does: from /prophylaxis/, a missing file is a 404 ------------------------

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
/**
 * How the engine's files fail, when a step wants them to: given "script" or "data" and how many times it has been asked
 * for, an HTTP status, "cut" for a download that breaks off half way, "crash" or "hang" for a script whose engine does that
 * in the middle of a game, or nothing to answer normally.
 */
let sabotage = null;
let requests = { script: 0, data: 0 };
const breakEngine = (how) => ((sabotage = how), (requests = { script: 0, data: 0 }));

/**
 * Put before the engine's own script: some way into its fifth search (two are the speed check, so the third of the game)
 * the engine's memory is overwritten, which crashes it as a real fault would, or it loops for ever.
 */
const broken = (how) => `{
  const post = self.postMessage.bind(self);
  const start = WebAssembly.instantiateStreaming;
  let searches = 0;
  let memory;
  WebAssembly.instantiateStreaming = async (...given) => {
    const started = await start(...given);
    memory = Object.values(started.instance.exports).find((x) => x instanceof WebAssembly.Memory);
    return started;
  };
  self.postMessage = (line) => {
    if (String(line).startsWith("bestmove")) searches++;
    if (searches === 4 && / depth [5-9] .* pv /.test(line)) { ${how === "crash" ? "new Uint8Array(memory.buffer).fill(255);" : "for (;;);"} }
    post(line);
  };
}
`;

const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  let file = path.startsWith("/prophylaxis/") ? normalize(join(dist, path.slice("/prophylaxis/".length))) : "";
  if (file && existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!file.startsWith(dist) || !existsSync(file)) return void res.writeHead(404).end();
  const type = TYPES[extname(file)] ?? "application/octet-stream";
  if (sabotage && path.includes("/engine/")) {
    const kind = path.endsWith(".wasm") ? "data" : "script";
    const fault = sabotage(kind, ++requests[kind]);
    if (fault === "cut") {
      const whole = readFileSync(file);
      res.writeHead(200, { "content-type": type, "content-length": whole.length }).write(whole.subarray(0, whole.length / 2));
      return void setTimeout(() => res.destroy(), 100);
    }
    if (fault === "crash" || fault === "hang") return void res.writeHead(200, { "content-type": type }).end(broken(fault) + readFileSync(file, "utf8"));
    if (fault) return void res.writeHead(fault).end();
  }
  res.writeHead(200, { "content-type": type }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "localhost", r));
const origin = `http://localhost:${server.address().port}`;
const site = `${origin}/prophylaxis/`;

// --- Every other address ---------------------------------------------------------------------------------------------

const problems = []; // page errors, failed files, requests to anywhere else: each one fails the test
const asked = []; // what the site asked chess.com and Lichess for

const keys = mkdtempSync(join(tmpdir(), "journey-"));
const [key, cert] = [join(keys, "key.pem"), join(keys, "cert.pem")];
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=journey", "-keyout", key, "-out", cert], { stdio: "ignore" });
// The site's own two addresses, for moving from one to the other. Both serve the built files, as they really do.
const HOME = "https://prophylaxis.atefmohamed.com";
const OLD = "https://atefmo-1.github.io";
const outside = createSecureServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  const url = `https://${req.headers.host}${req.url}`;
  const { origin: address, pathname } = new URL(url);
  const own = address === HOME ? pathname : address === OLD && pathname.startsWith("/prophylaxis/") ? pathname.slice("/prophylaxis".length) : null;
  if (own) {
    const file = normalize(join(dist, own.endsWith("/") ? `${own}index.html` : own));
    if (!file.startsWith(dist) || !existsSync(file)) {
      if (own !== "/favicon.ico") problems.push(`404 ${url}`);
      return void res.writeHead(404).end();
    }
    return void res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  }
  const api = url.startsWith(`${CHESSCOM}/`) ? chesscom : url.startsWith(`${LICHESS}/`) ? lichess : null;
  if (!api || req.method !== "GET") {
    // Chrome's own traffic (updates and the like) comes from no page, and says so or doesn't say.
    if ((req.headers["sec-fetch-site"] ?? "none") !== "none") problems.push(`the site contacted ${req.method} ${url}`);
    return void res.writeHead(404).end();
  }
  asked.push(url);
  const body = api(url);
  res.writeHead(body === null ? 404 : 200, { "access-control-allow-origin": "*", "content-type": "application/json", "cache-control": "no-cache" });
  res.end(body === null ? "{}" : typeof body === "string" ? body : JSON.stringify(body));
});
await new Promise((r) => outside.listen(0, "localhost", r));

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  defaultViewport: { width: 1280, height: 860 },
  // The server above isn't really chess.com, so its certificate has to be let through: for the whole browser, since
  // Puppeteer's acceptInsecureCerts leaves out workers, and what a worker sent elsewhere would go unseen.
  args: [`--host-resolver-rules=MAP * localhost:${outside.address().port} , EXCLUDE localhost`, "--ignore-certificate-errors"],
});
let page;

async function newVisitor() {
  const context = await browser.createBrowserContext();
  await watch(await context.newPage());
}

/** Makes this the page the steps read and use, and has anything that goes wrong on it fail the test. */
async function watch(opened) {
  page = opened;
  await page.evaluateOnNewDocument((cores) => {
    Object.defineProperty(Navigator.prototype, "hardwareConcurrency", { get: () => cores });
    Object.defineProperty(Navigator.prototype, "deviceMemory", { get: () => 8 });
    delete Navigator.prototype.getBattery; // the site waits while a laptop's battery is low
    // Which sounds were played, told apart by their lengths (src/lib/sound.ts).
    window.heard = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...given) {
      const names = { 515: "move", 640: "capture", 710: "castle", 810: "check", 1485: "promote", 2120: "mate", 1300: "draw", 970: "wrong", 1200: "solved" };
      window.heard.push(names[Math.round(this.buffer.duration * 1000)] ?? this.buffer.duration);
      return start.apply(this, given);
    };
  }, CORES);
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  const expected = (url) => sabotage !== null && !!url?.includes("/engine/"); // failing because this test makes it fail
  // A player the sites don't know is a 404, which Chrome also logs.
  page.on("console", (m) => m.type() === "error" && !/status of 404/.test(m.text()) && !expected(m.location().url) && problems.push(`console: ${m.text()}`));
  page.on("response", (r) => r.url().startsWith(origin) && r.status() >= 400 && !expected(r.url()) && problems.push(`${r.status()} ${r.url()}`));
}

// --- Reading and using the page --------------------------------------------------------------------------------------

const text = (sel) => page.$eval(sel, (el) => el.innerText.replace(/\s+/g, " ").trim()).catch(() => "");
const until = async (what, check, ms = 20_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) assert.fail(`waited ${Math.round(ms / 1000)} s for ${what}. The page says: ${(await text("body")).slice(0, 400)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};
const sees = (sel, ms) => until(sel, () => page.$(sel), ms);
const button = (label) => until(`a "${label}" button`, async () => (await page.$$(`xpath/.//button[contains(normalize-space(.), "${label}")]`)).at(0));
const press = async (label) => (await button(label)).click();
/** The sounds played since this was last asked. */
const heard = () => page.evaluate(() => window.heard.splice(0));
const open = (route) => page.evaluate((r) => void (location.hash = r), route);

async function enter(name, where = "chess.com") {
  if (where === "Lichess") await page.evaluate(() => [...document.querySelectorAll(".site-switch button")].find((b) => b.textContent.trim() === "Lichess").click());
  await page.click("#username", { clickCount: 3 });
  await page.type("#username", name);
  await page.click(".start-form .start-go");
}

/** Everything saved in this browser's database, by store. */
const saved = () =>
  page.evaluate(
    () =>
      new Promise((res, rej) => {
        const req = indexedDB.open("prophylaxis");
        req.onerror = () => rej(req.error);
        req.onsuccess = () => {
          const tx = req.result.transaction(["games", "months"]);
          const games = tx.objectStore("games").getAll();
          const months = tx.objectStore("months").getAll();
          tx.oncomplete = () => (req.result.close(), res({ games: games.result.map((r) => r.stored), months: months.result }));
        };
      }),
  );

/** Everything saved in this browser exactly as it is stored: the database's records and the small settings. */
const everything = () =>
  page.evaluate(
    () =>
      new Promise((res, rej) => {
        const req = indexedDB.open("prophylaxis");
        req.onerror = () => rej(req.error);
        req.onsuccess = () => {
          const tx = req.result.transaction(["games", "months"]);
          const read = (name) => [tx.objectStore(name).getAllKeys(), tx.objectStore(name).getAll()];
          const all = { games: read("games"), months: read("months") };
          const rows = ([keys, values]) => Object.fromEntries(keys.result.map((k, i) => [k, values.result[i]]));
          tx.oncomplete = () => (req.result.close(), res({ games: rows(all.games), months: rows(all.months), settings: { ...localStorage } }));
        };
      }),
  );

/** Play a move on the board by clicking its two squares. */
async function play(uci) {
  for (const square of [uci.slice(0, 2), uci.slice(2, 4)]) {
    const at = await page.$eval(
      ".rv cg-board",
      (board, sq) => {
        const r = board.getBoundingClientRect();
        const flipped = board.closest(".cg-wrap").classList.contains("orientation-black");
        const file = sq.charCodeAt(0) - 97;
        const rank = Number(sq[1]) - 1;
        return { x: r.left + ((flipped ? 7 - file : file) + 0.5) * (r.width / 8), y: r.top + ((flipped ? rank : 7 - rank) + 0.5) * (r.height / 8) };
      },
      square,
    );
    await page.mouse.click(at.x, at.y);
  }
}

/**
 * The reviews of these games are all saved, complete, and agree with the sample's own reviews of them. With an engine
 * `replaced` half way, some positions are read by one that hasn't seen the game so far: grades may shift to a neighbour.
 */
async function checkReviews(ids, { replaced = false } = {}) {
  const tolerance = replaced ? 3 : ACCURACY_TOLERANCE;
  const { games } = await saved();
  assert.deepEqual(games.map((s) => s.review.game.id).sort(), [...ids].sort(), "the reviewed games");
  let worst = 0;
  for (const s of games) {
    const { game, moves } = s.review;
    const want = reviewed.get(game.id);
    assert.equal(moves.length, want.moves.length, `${game.id}: every move is reviewed`);
    assert.equal(game.result, want.game.result, `${game.id}: the result`);
    assert.ok(s.tagged, `${game.id}: the tactic model read it`);
    assert.ok(s.human, `${game.id}: Maia read it`);
    const named = (r) => r.moves.map((m) => `${m.ply} ${m.class} ${m.tags.map((t) => t.tag + (t.detail.source ? ` (${t.detail.source})` : "")).sort()}`);
    if (!replaced) assert.deepEqual(named(s.review), named(want), `${game.id}: each move's grade and what its mistake is called`);
    if (game.id === NAMED_BY_MODEL) assert.ok(named(want).some((m) => m.includes("(model)")), `${game.id} no longer has a mistake the model names: pick another game`);
    for (const side of ["accuracy", "opp_accuracy"]) {
      const off = Math.abs(game[side] - want.game[side]);
      worst = Math.max(worst, off);
      assert.ok(off <= tolerance, `${game.id}: ${side} is ${game[side].toFixed(1)}, the sample's review has ${want.game[side].toFixed(1)}`);
    }
  }
  return `${replaced ? "" : "every grade and mistake name as in the sample, "}accuracy within ${worst.toFixed(1)} points`;
}

async function fitsPhone(route) {
  await open(route);
  await new Promise((r) => setTimeout(r, 400));
  // A phone widens its layout to fit what overflows, so compare with the screen's width, not the window's.
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - 390);
  assert.ok(extra <= 0, `${route} is ${extra}px wider than a phone`);
}

const began = Date.now();
async function step(what, work) {
  const t = Date.now();
  const note = await work();
  assert.deepEqual(problems, [], "nothing went wrong behind the scenes");
  console.log(`ok  ${what}${note ? ` (${note})` : ""}  ${((Date.now() - t) / 1000).toFixed(1)}s`);
}

// --- The visit ------------------------------------------------------------------------------------------------------

try {
  await newVisitor();

  await step("the landing page opens", async () => {
    await page.goto(site, { waitUntil: "networkidle0" });
    assert.match(await text("h1"), /Find the move that lost the game/);
    assert.deepEqual(asked, [], "nothing is looked up before a username is given");
  });

  await step("an unknown username is explained, and can be corrected", async () => {
    await enter("nobody-by-this-name");
    await sees(".start-error");
    assert.match(await text(".start-error"), /no chess\.com player called "nobody-by-this-name"/);
  });

  await step("the first review is read live on the board", async () => {
    await enter(user);
    const live = async () => /Position ([2-9]|\d\d) of/.test(await text(".steps"));
    await until("the live review", async () => (await live()) || (await page.$(".summary")), REVIEW_MS);
    assert.ok(!(await page.$(".summary")), "the review opened before it could be watched: the engine can't have read the game properly");
    assert.equal(await text(".first h1"), `Reviewing your game vs ${NEWEST.game.opponent}`, "the newest game comes first");
    assert.match(await text(".steps"), /Loaded 5 games from chess\.com/, "the variant isn't counted");
  });

  await step("the review opens on its summary", async () => {
    await sees(".summary", REVIEW_MS);
    assert.equal(await text(".summary h2"), NEWEST.game.ending);
    const [mine, theirs] = await page.$$eval(".summary-acc td .visually-hidden", (cells) => cells.map((c) => Number(c.textContent)));
    assert.ok(Math.abs(mine - NEWEST.game.accuracy) <= ACCURACY_TOLERANCE, `your accuracy, ${mine}`);
    assert.ok(Math.abs(theirs - NEWEST.game.opp_accuracy) <= ACCURACY_TOLERANCE, `their accuracy, ${theirs}`);
    assert.match(await text(".turn"), /The game turned on/);
    return `accuracy ${mine}, theirs ${theirs}`;
  });

  await step("a key moment: a wrong try, the right move, and why", async () => {
    const review = (await saved()).games.find((s) => s.review.game.id === NEWEST.game.id).review;
    const move = review.moves[review.key_moments[0] - 1];
    assert.deepEqual(await heard(), [], "the board that follows the engine is silent");
    await press("key moment");
    await until("the question", async () => /Find a better move/.test(await text(".coach h2")));
    const wrong = Object.entries(move.retry.wins).filter(([uci]) => !move.retry.accept.includes(uci)).sort((a, b) => a[1] - b[1])[0][0];
    await heard();
    await play(wrong);
    await sees(".coach-feedback--no");
    assert.deepEqual(await heard(), ["wrong"], "the sound of a wrong try");
    assert.match(await text(".coach-feedback--no"), /Not quite: .+ leaves your chances at \d+%/);
    await sees(".coach-why", 60_000); // once an engine has looked at it
    const why = await text(".coach-why");
    await play(move.retry.accept[0]);
    await sees(".coach-feedback--yes");
    assert.match(await text(".coach-feedback--yes"), /Good move/);
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(await heard(), ["solved"], "the sound of the right move: once, as the piece lands");
    assert.match(await text(".coach-verdict"), /your chances went from \d+% to \d+%/);
    assert.ok(move.tags.length, "the mistake is named");
    return `why the try fails: "${why}"`;
  });

  await step("trying a move: the game's own gets the review's verdict, then the answer to it, and back", async () => {
    const review = (await saved()).games.find((s) => s.review.game.id === NEWEST.game.id).review;
    const move = review.moves[review.key_moments[0] - 1];
    const board = () => page.$$eval(".rv cg-board piece", (all) => all.map((p) => `${p.cgKey} ${p.className}`).sort().join());
    const shown = await board();
    await press("Try another move here");
    await until("the invitation", async () => /Play any move/.test(await text(".coach h2")));
    await play(move.uci);
    await until("the engine's verdict and its reasons", async () => /What if/.test(await text(".coach h2")) && (await page.$(".coach-class")) && !/Working out why/.test(await text(".coach")), 60_000);
    assert.equal((await text(".coach-class")).toLowerCase(), move.class, "the same grade as in the review");
    assert.match(await text(".coach"), /That's what you played in the game\./);
    const answer = move.reply_line[0].replace(/^[KQRBN]/, "");
    await (await until("the opponent's answer", async () => (await page.$$('xpath/.//div[@class="coach-actions"]/button[starts-with(normalize-space(.), "Play")]')).at(0))).click();
    await until("the answer on the board", async () => (await text(".coach h2")).includes(answer));
    await press("Undo");
    await press("Undo");
    await until("the first position again", async () => /Play any move/.test(await text(".coach h2")));
    await press("Back to the game");
    await until("the key moment again", async () => /your chances went from/.test(await text(".coach-verdict")));
    assert.equal(await board(), shown, "the board as it was");
    assert.deepEqual((await saved()).games.find((s) => s.review.game.id === NEWEST.game.id).review, review, "the saved review is untouched");
  });

  await step("pieces sound like what they do, and can be silenced", async () => {
    const { moves } = NEWEST;
    const kind = ({ san }) => (san.endsWith("#") ? "mate" : san.includes("=") ? "promote" : san.endsWith("+") ? "check" : san.startsWith("O-O") ? "castle" : san.includes("x") ? "capture" : "move");
    const key = async (name) => (await page.keyboard.press(name), await new Promise((r) => setTimeout(r, 90)));
    await page.evaluate(() => document.activeElement?.blur());
    await key("Home");
    await heard();
    for (let i = 0; i < moves.length; i++) await key("ArrowRight");
    const through = await heard();
    assert.deepEqual(through, moves.map(kind), "the game, move by move");
    const sounds = async (choice) => {
      await page.click(".me summary");
      await page.evaluate((c) => [...document.querySelectorAll('[aria-label="Move sounds"] button')].find((b) => b.textContent === c).click(), choice);
      await page.keyboard.press("Escape");
      await page.evaluate(() => document.activeElement?.blur());
    };
    await sounds("Off");
    await key("ArrowLeft");
    assert.deepEqual(await heard(), [], "sounds while they're off");
    await sounds("On");
    await new Promise((r) => setTimeout(r, 90)); // sounds closer together than this are dropped, for a held-down key
    await key("ArrowLeft");
    assert.equal((await heard()).length, 2, "one for turning them on, one for the move");
    return Object.entries(Object.groupBy(through, (k) => k)).map(([k, all]) => `${all.length} ${k}`).join(", ");
  });

  await step("the other games are reviewed in the background", async () => {
    await until("all five reviews", async () => !(await page.$(".pill")) && (await saved()).games.length === FIRST.length, FIRST.length * REVIEW_MS);
    return checkReviews(FIRST);
  });

  await step("Habits ranks what keeps happening", async () => {
    await open("#/patterns");
    await sees(".focus");
    assert.match(await text(".focus h2"), /^Your #1 habit: .+/);
    assert.match(await text(".focus-rate"), /\d of your last \d games/);
    const habits = (await page.$$(".habit-list > li")).length;
    assert.ok(habits >= 2, `only ${habits} habits`);
    return `${(await text(".focus h2")).toLowerCase()}; ${habits} in all`;
  });

  await step("Practice asks for a move, accepts the right one and schedules it", async () => {
    await open("#/practice");
    await sees(".coach-ask");
    const opponent = (await text(".strip-name")).replace("From your game vs ", "");
    const [, number, dots] = (await text(".coach-context")).match(/you played (\d+)(\.|…)/);
    const ply = 2 * Number(number) - (dots === "." ? 1 : 0);
    const review = (await saved()).games.find((s) => s.review.game.opponent === opponent).review;
    await heard();
    await play(review.moves[ply - 1].retry.accept[0]);
    await sees(".coach-feedback--yes");
    assert.deepEqual(await heard(), ["solved"], "the sound of a position solved");
    while (!(await page.$(".session-recap"))) {
      const next = (await page.$$('xpath/.//button[contains(., "Next position") or contains(., "Finish") or normalize-space(.)="Skip"]')).at(0);
      await next?.click();
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.match(await text("h1"), /^Session done: 1 of \d found$/);
    assert.match(await text(".session-recap li"), /back (tomorrow|in)/);
  });

  await step("a game you were winning is played out against the bot: a slip is caught and taken back", async () => {
    await open("#/win");
    await until("the list", async () => (await text("h1")) === "Win your won games");
    // The newest game that was won at some point and not won, from the last point it was (lib/wins.ts).
    const won = (await saved()).games
      .map(({ review: r }) => {
        if (r.game.result === "win") return null;
        const fens = [r.start_fen, ...r.moves.map((m) => m.fen)];
        const wins = [r.start_win_white, ...r.moves.map((m) => m.win_white)].map((w) => (r.game.color === "white" ? w : 100 - w));
        for (let i = fens.length - 1; i >= 10; i--) if (fens[i].split(" ")[1] === r.game.color[0] && wins[i] >= 80 && wins[i - 2] >= 80) return { r, i };
        return null;
      })
      .filter(Boolean)
      .sort((a, b) => b.r.game.t - a.r.game.t)[0];
    if (!won) {
      assert.match(await text(".page-top p"), /None of your reviewed games got away/);
      return "none of these games was won and then not won";
    }
    await (await until("the link to play it", async () => (await page.$$('xpath/.//a[normalize-space(.)="Play the latest"]')).at(0))).click();
    await until("the start", async () => /^You were winning here: \d+%/.test(await text(".coach h2")));
    // The worst legal move by the review's own reading of the position, if the review has one; else any move.
    const move = won.r.moves[won.i];
    const worst = move?.retry ? Object.entries(move.retry.wins).sort((a, b) => a[1] - b[1])[0]?.[0] : null;
    await play(worst ?? move.uci);
    await until("the bot's answer or a slip", async () => /lets the win slip|^Your move\. They played/.test(await text(".coach h2")), 30_000);
    let slip = "";
    if (/lets the win slip/.test(await text(".coach h2"))) {
      slip = await text(".coach h2");
      await press("Take it back");
      await until("the start again", async () => /^You were winning here/.test(await text(".coach h2")));
      await play(move.best_uci ?? move.uci);
      await until("the bot's answer", async () => /^Your move\. They played/.test(await text(".coach h2")), 30_000);
    }
    assert.match(await text(".coach p"), /Your winning chances after your last move: \d+%/);
    await press("Start again");
    await until("the start again", async () => /^You were winning here/.test(await text(".coach h2")));
    return slip ? `caught: "${slip}"` : "the first move kept the win; the bot answered";
  });

  await step("a puzzle: a wrong try, then solved, each with its sound", async () => {
    await open("#/puzzles/allowed_fork");
    const solving = async () => {
      await until("your turn", async () => /Find the best move/.test(await text(".coach h2")));
      await new Promise((r) => setTimeout(r, 100)); // the opponent's move has only just sounded
    };
    await solving();
    // Which puzzle it is: the one whose pieces, after the opponent's first move, are the ones on the board.
    const pieces = await page.$$eval(".rv cg-board piece:not(.ghost)", (all) => all.map((p) => `${p.cgKey} ${p.cgPiece}`).sort());
    const after = (fen, uci) => {
      const pos = Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
      pos.play(parseUci(uci));
      return pos;
    };
    const onBoard = (pos) => [...pos.board].map(([square, p]) => `${makeSquare(square)} ${p.color} ${p.role}`).sort();
    const puzzle = FORKS.find((p) => isDeepStrictEqual(onBoard(after(p.fen, p.moves[0])), pieces));
    assert.ok(puzzle, "the puzzle on the board is one of the site's");
    const pos = after(puzzle.fen, puzzle.moves[0]);
    const [from, dests] = [...pos.allDests()].find(([square, to]) => to.nonEmpty() && makeSquare(square) !== puzzle.moves[1].slice(0, 2));
    await heard();
    await play(makeSquare(from) + makeSquare(dests.first()));
    await sees(".coach-feedback--no");
    assert.deepEqual(await heard(), ["wrong"], "the sound of a wrong try");
    for (let i = 1; i < puzzle.moves.length; i += 2) {
      await solving();
      await play(puzzle.moves[i]);
      if (i < puzzle.moves.length - 1) await until("the reply", async () => (await page.evaluate(() => window.heard.length)) >= i + 1);
    }
    await until("the puzzle to be solved", async () => /^Solved, after a wrong try/.test(await text(".coach-feedback")));
    const sounds = await heard();
    assert.equal(sounds.length, puzzle.moves.length - 1, `one sound for each move: ${sounds}`);
    assert.equal(sounds.at(-1), "solved");
    return sounds.join(", ");
  });

  await step("Games and Openings list them", async () => {
    await open("#/games");
    await sees("table.games");
    assert.equal((await page.$$("table.games tbody tr")).length, FIRST.length);
    await open("#/openings");
    await until("the openings", async () => (await text("h1")) === "Openings");
    assert.ok((await text("main")).length > 100, "the openings page has something on it");
  });

  await step("every page fits a phone", async () => {
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    for (const route of ["#/", "#/patterns", "#/practice", "#/games", "#/openings"]) await fitsPhone(route);
    await page.setViewport({ width: 1280, height: 860 });
  });

  await step("coming back: reviews are still there, and only the new game is read", async () => {
    onChessCom = take([...FIRST, LATER]);
    await page.goto(site, { waitUntil: "load" });
    await page.reload({ waitUntil: "load" });
    await sees(".summary"); // at once, from this browser, not after another review
    // The same game read twice gives the same review, so count what is read rather than compare the results.
    const total = await until("the new game to be read", async () => (await text(".pill")).match(/Reviewing game \d+ of (\d+)/)?.[1], REVIEW_MS);
    assert.equal(total, "1", "games being read");
    await until("the new game's review", async () => !(await page.$(".pill")) && (await saved()).games.length === FIRST.length + 1, REVIEW_MS);
    await open("#/games");
    await until("the new game at the top", async () => (await text("table.games tbody tr")).includes(reviewed.get(LATER).game.opponent));
    assert.equal((await page.$$("table.games tbody tr")).length, FIRST.length + 1, "games listed after coming back");
    return checkReviews([...FIRST, LATER]);
  });

  const before = await everything(); // what this visitor takes along when they move, below

  const downloads = mkdtempSync(join(tmpdir(), "prophylaxis-copy-"));
  await step("a copy of everything can be saved as a file", async () => {
    const cdp = await page.createCDPSession();
    await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads, browserContextId: page.browserContext().id });
    await page.click(".me summary");
    await press("Save a copy of my games");
    const file = await until("the file", () => readdirSync(downloads).find((f) => /^prophylaxis-\d{4}-\d\d-\d\d\.json\.gz$/.test(f)));
    await page.keyboard.press("Escape");
    return `${(statSync(join(downloads, file)).size / 1000).toFixed(0)} kB for ${Object.keys(before.games).length} reviews`;
  });

  await step("deleting the player leaves nothing behind", async () => {
    await page.click(".me summary");
    const hold = await (await button("Hold to delete")).boundingBox();
    await page.mouse.move(hold.x + 20, hold.y + 10);
    await page.mouse.down();
    await sees("#username");
    await page.mouse.up();
    const left = await saved();
    assert.deepEqual([left.games.length, left.months.length], [0, 0], "games and downloads are gone");
    const named = await page.evaluate((name) => Object.entries(localStorage).filter(([k, v]) => `${k} ${v}`.toLowerCase().includes(name)), user);
    assert.deepEqual(named, [], "the name is gone");
  });

  await step("only the player's public games were ever asked for", () => {
    const allowed = new RegExp(`^${CHESSCOM}/(nobody-by-this-name|${user}(/games/(archives|\\d{4}/\\d{2}))?)$`);
    assert.deepEqual(asked.filter((url) => !allowed.test(url)), []);
    return `${asked.length} requests`;
  });

  await newVisitor();
  await step("another device opens the saved copy and carries on from there", async () => {
    await page.goto(site, { waitUntil: "networkidle0" });
    const input = await page.$('input[type="file"]');
    const notACopy = join(downloads, "game.pgn");
    writeFileSync(notACopy, "1. e4 e5");
    await input.uploadFile(notACopy);
    await until("why that file won't do", async () => /isn't a Prophylaxis copy/.test(await text(".start")));
    await input.uploadFile(join(downloads, readdirSync(downloads).find((f) => f.endsWith(".gz"))));
    await sees(".summary");
    const now = await everything();
    assert.deepEqual(now.games, before.games, "every review");
    assert.equal(now.settings["coach.practice.v1"], before.settings["coach.practice.v1"], "their practice");
    assert.equal(now.settings["prophylaxis.player"], before.settings["prophylaxis.player"], "who they are");
    rmSync(downloads, { recursive: true });
  });

  onChessCom = take([FIRST[0]]);
  await newVisitor();
  await step("a browser that won't save still shows the review, and says it won't be kept", async () => {
    await page.evaluateOnNewDocument(() => {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException("No room", "QuotaExceededError");
      };
    });
    await page.goto(site, { waitUntil: "networkidle0" });
    await enter(user);
    await sees(".summary", REVIEW_MS);
    await until("the warning", async () => /isn't letting Prophylaxis save your reviews/.test(await text("body")));
  });
  onChessCom = take([...FIRST, LATER]);

  // --- The old address, and moving to the new one ---
  // On the real addresses the site counts visits; these visitors have said no to that, so any count sent fails the test.
  const uncounted = () => page.evaluate(() => localStorage.setItem("coach.analytics.off", "1"));

  await newVisitor();
  await step("the old address sends a new visitor on, to the same page and still uncounted", async () => {
    await page.goto(`${OLD}/prophylaxis/privacy.html`);
    await uncounted();
    await page.goto(`${OLD}/prophylaxis/?u=${user}&site=lichess#/patterns`);
    await until("the new address", () => page.url() === `${HOME}/?u=${user}&site=lichess#/patterns`);
    await sees("#username");
    assert.equal(await page.$eval("#username", (el) => el.value), user, "the link's username");
    assert.equal(await page.evaluate(() => localStorage.getItem("coach.analytics.off")), "1");
    assert.match(await text(".start-copy"), /Used Prophylaxis at atefmo-1\.github\.io\/prophylaxis\? Bring your games here/);
  });

  await step("someone with nothing at the old address is told so", async () => {
    await page.$$eval(".start-ext a", (links) => links.find((a) => a.textContent === "Bring your games here").click());
    await until("the answer", async () => /There were no saved games at the old address/.test(await text(".start-copy")));
    assert.equal(page.url(), `${HOME}/`);
  });

  await newVisitor();
  const COPIES = 40; // of each review, for as many games as a real player may have
  await step("saved games and practice move to the new address, and only then leave the old one", async () => {
    const old = page;
    await page.goto(`${OLD}/prophylaxis/privacy.html`);
    await uncounted();
    const put = { ...before, settings: { ...before.settings, "coach.analytics.off": "1", "coach.theme": "dark", "prophylaxis.stats.token": "private" } };
    await page.evaluate(
      ({ games, months, settings }, copies) =>
        new Promise((res, rej) => {
          for (const [k, v] of Object.entries(settings)) localStorage.setItem(k, v);
          const req = indexedDB.open("prophylaxis", 1);
          req.onupgradeneeded = () => ["games", "months"].forEach((s) => req.result.createObjectStore(s).createIndex("player", "player"));
          req.onerror = () => rej(req.error);
          req.onsuccess = () => {
            const tx = req.result.transaction(["games", "months"], "readwrite");
            for (const [k, v] of Object.entries(months)) tx.objectStore("months").put(v, k);
            for (const [k, v] of Object.entries(games)) {
              tx.objectStore("games").put(v, k);
              // Someone they compared themselves with, so that these don't count as their own games.
              for (let i = 0; i < copies; i++) tx.objectStore("games").put({ ...v, player: "rival" }, `rival/${v.id}-${i}`);
            }
            tx.oncomplete = () => (req.result.close(), res());
            tx.onerror = () => rej(tx.error);
          };
        }),
      put,
      COPIES,
    );
    const was = await everything();
    await page.goto(`${OLD}/prophylaxis/#/patterns`);
    await sees(".focus"); // still usable here until they choose to move
    assert.match(await text(".moved"), /new address: prophylaxis\.atefmohamed\.com/);
    const opened = new Promise((r) => old.once("popup", r));
    await press("Move my games");
    const t = Date.now();
    await watch(await opened);
    await until("the new address, with the games", async () => page.url() === `${HOME}/#/patterns` && (await page.$(".focus")), 60_000);
    const seconds = (Date.now() - t) / 1000;
    const now = await everything();
    assert.deepEqual(Object.keys(now.games).sort(), Object.keys(was.games).sort(), "every review");
    assert.deepEqual(now.games, was.games, "each review as it was");
    assert.deepEqual(Object.keys(now.months), Object.keys(was.months), "the months already downloaded");
    const { "prophylaxis.stats.token": secret, ...settings } = was.settings;
    assert.deepEqual(now.settings, settings, "practice, puzzles and settings, but not the owner's password for the counts");
    assert.equal(secret, "private");
    const left = await old.evaluate(() => document.querySelector("h1").textContent);
    assert.equal(left, "Your games have moved");
    const home = page;
    page = old;
    const behind = await everything();
    assert.deepEqual([Object.keys(behind.games), Object.keys(behind.months), Object.keys(behind.settings)], [[], [], ["prophylaxis.stats.token"]], "left at the old address");
    await page.goto(`${OLD}/prophylaxis/`);
    await until("the old address to send them on", () => page.url().startsWith(HOME));
    await page.close();
    page = home;
    return `${Object.keys(was.games).length} reviews in ${seconds.toFixed(1)} s`;
  });

  await newVisitor();
  await step("a move that breaks off loses nothing, and works the second time", async () => {
    const old = page;
    await page.goto(`${OLD}/prophylaxis/privacy.html`);
    await uncounted();
    await page.evaluate((settings) => Object.entries(settings).forEach(([k, v]) => localStorage.setItem(k, v)), before.settings);
    await page.evaluate(() => localStorage.setItem("coach.analytics.off", "1"));
    const kept = await page.evaluate(() => ({ ...localStorage }));
    await page.goto(`${OLD}/prophylaxis/`);
    await sees(".moved");
    const closed = new Promise((r) => old.once("popup", r));
    await press("Move my games");
    await (await closed).close(); // before anything has gone over
    await until("the old tab to give up", async () => /weren't moved/.test(await text("h1")));
    assert.match(await text(".moving"), /The other tab was closed\. Everything is still saved here/);
    assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), kept, "nothing was deleted");
    await Promise.all([page.waitForNavigation(), press("Back to my games")]);
    await sees(".moved");
    const opened = new Promise((r) => old.once("popup", r));
    await press("Move my games");
    await watch(await opened);
    await until("the new address", () => page.url() === `${HOME}/`, 60_000);
    assert.deepEqual(await page.evaluate(() => localStorage.getItem("coach.practice.v1")), kept["coach.practice.v1"], "their practice");
  });

  await newVisitor();
  await step("a Lichess player's first visit", async () => {
    await page.goto(site, { waitUntil: "networkidle0" });
    await enter(PLAYER, "Lichess");
    await sees(".summary", REVIEW_MS);
    assert.equal(await text(".summary h2"), reviewed.get("s21").game.ending);
    await until("both reviews", async () => !(await page.$(".pill")) && (await saved()).games.length === 2, 2 * REVIEW_MS);
    return checkReviews(["s21", "s19"]);
  });

  // The engine is a small script for each worker and one large data file. A worker whose data file fails says nothing
  // at all, which used to leave "Loading your games…" on the screen for ever.
  const engines = () => page.evaluate(() => JSON.parse(localStorage.getItem("prophylaxis.device"))?.engines);
  const ENGINE_MS = 60_000; // for the site to notice and say so

  onChessCom = take([FIRST[0]]);
  await newVisitor();
  await step("engine files that fail at first are fetched again, without a word", async () => {
    breakEngine((kind, n) => (kind === "data" ? ["cut", 503][n - 1] : n === 1 && 503));
    await page.goto(site, { waitUntil: "networkidle0" });
    await enter(user);
    await sees(".summary", REVIEW_MS);
    assert.equal(requests.data, 3, "the data file was asked for again after each failure, and then shared by every engine");
    assert.equal(await engines(), CORES - 1, "engines running");
    return checkReviews([FIRST[0]]);
  });

  await newVisitor();
  await step("with no engine at all, the page says so, and trying again works", async () => {
    breakEngine((kind) => kind === "data" && 503);
    await page.goto(site, { waitUntil: "networkidle0" });
    await enter(user);
    await until("the explanation", async () => /chess engine didn't load/.test(await text(".first h1")), ENGINE_MS);
    assert.match(await text(".first-line"), /Check your connection/);
    breakEngine(null);
    await press("Try again");
    await sees(".summary", REVIEW_MS);
    return checkReviews([FIRST[0]]);
  });

  await step("coming back without an engine keeps the reviews; some engines are enough to carry on", async () => {
    onChessCom = take([FIRST[0], LATER]);
    breakEngine((kind) => kind === "data" && 503);
    await page.reload({ waitUntil: "load" });
    await sees(".summary");
    await until("the notice", async () => /chess engine didn't load/.test(await text(".pill")), ENGINE_MS);
    breakEngine((kind, n) => kind === "script" && n > 4 && 503);
    await press("Try again");
    await until("the new game's review", async () => !(await page.$(".pill")) && (await saved()).games.length === 2, REVIEW_MS);
    assert.equal(await engines(), 4, "engines running");
    breakEngine(null);
  });

  // A crash is reported to the page; an engine that is stuck says nothing, and is given up on after 30 s.
  onChessCom = take([FIRST[0]]);
  const speed = () => page.evaluate(() => localStorage.getItem("prophylaxis.device"));
  const took = {}; // seconds
  for (const how of ["crash", "hang"]) {
    await newVisitor();
    await step(`an engine that ${how}${how === "crash" ? "es" : "s"} in the middle of a game is replaced, and the review still opens`, async () => {
      breakEngine((kind, n) => kind === "script" && n === 2 && how);
      await page.goto(site, { waitUntil: "networkidle0" });
      await enter(user);
      const before = await until("the speed check", speed, REVIEW_MS);
      const t = Date.now();
      await sees(".summary", REVIEW_MS);
      took[how] = (Date.now() - t) / 1000;
      assert.equal(requests.script, CORES, "engines started: one was replaced");
      if (how === "hang") assert.ok(took.hang > took.crash + 15, `only a stuck engine is waited for: ${took.hang} s, and ${took.crash} s after a crash`);
      assert.equal(await speed(), before, "the wait isn't taken for a slow device");
      return checkReviews([FIRST[0]], { replaced: true });
    });
  }

  await newVisitor();
  await step("an engine that breaks and can't be replaced is explained, and trying again finishes the game", async () => {
    breakEngine((kind, n) => kind === "script" && (n === 2 ? "crash" : n > CORES - 1 && 503));
    await page.goto(site, { waitUntil: "networkidle0" });
    await enter(user);
    await until("the explanation", async () => /chess engine didn't load/.test(await text(".first h1")), REVIEW_MS);
    // The other engines finish what they were reading; that mustn't put "Reviewing…" back.
    await new Promise((r) => setTimeout(r, 3000));
    assert.match(await text(".first h1"), /chess engine didn't load/, "the explanation stays");
    breakEngine(null);
    await press("Try again");
    await sees(".summary", REVIEW_MS);
    return checkReviews([FIRST[0]], { replaced: true });
  });

  console.log(`\nThe whole visit works: ${Math.round((Date.now() - began) / 1000)} s`);
} catch (e) {
  console.error(`\nFAILED: ${e.message}`);
  if (problems.length) console.error("Behind the scenes:", problems);
  await page?.screenshot({ path: join(out, "journey-failed.png") }).catch(() => undefined);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
  outside.close();
}

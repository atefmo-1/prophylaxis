// The Chrome extension at the site's two addresses. Up to 0.1.2 it can only talk to the old one, so people who have it
// must be left there; from 0.1.3 it talks to both, and they are offered the move. Needs a fresh build of the site and of
// the extension. Both addresses are played by a server here, so nothing is sent anywhere.
// Usage: node scripts/check-addresses.mjs <extension folder> <old | talks>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import puppeteer from "puppeteer-core";

const [folder, kind] = process.argv.slice(2);
if (!folder || !["old", "talks"].includes(kind)) throw new Error("Give the extension's folder, and \"old\" or \"talks\"");
const web = resolve(import.meta.dirname, "..");
const dist = join(web, "dist");
const HOME = "https://prophylaxis.atefmohamed.com";
const OLD = "https://atefmo-1.github.io";
const STORE_ID = "bgodmljmfmalkipeaobgmeefpmimneom";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

let id = STORE_ID; // an extension loaded from a folder gets another id than the store's: the page is given that one
const dir = mkdtempSync(join(tmpdir(), "addresses-"));
const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=addresses", "-keyout", key, "-out", cert], { stdio: "ignore" });
const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  const { origin, pathname } = new URL(`https://${req.headers.host}${req.url}`);
  const path = origin === HOME ? pathname : origin === OLD && pathname.startsWith("/prophylaxis/") ? pathname.slice("/prophylaxis".length) : "";
  const file = normalize(join(dist, path.endsWith("/") ? `${path}index.html` : path));
  if (!path || !file.startsWith(dist) || !existsSync(file)) return void res.writeHead(404).end();
  const body = readFileSync(file);
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(extname(file) === ".js" ? body.toString().replaceAll(STORE_ID, id) : body);
});
await new Promise((r) => server.listen(0, "localhost", r));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  pipe: true,
  enableExtensions: [resolve(folder)],
  args: [`--host-resolver-rules=MAP * localhost:${server.address().port} , EXCLUDE localhost`, "--ignore-certificate-errors"],
});
try {
  const target = await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().endsWith("background.js"));
  id = new URL(target.url()).host;
  const worker = await target.worker();

  // The extension knows its player and has one review of theirs: a sample game, made theirs.
  const sample = JSON.parse(readFileSync(join(web, "public/sample/reviews.json"), "utf8"))[0];
  const game = sample.review.game.id;
  await worker.evaluate(
    async (id, { review, facts, version }) => {
      await chrome.storage.sync.set({ username: "Beginner", siteUrl: "https://atefmo-1.github.io/prophylaxis/" }); // as 0.1.2's Settings saved it
      await chrome.storage.local.set({ recent: [id], [`review:${id}`]: review, [`facts:${id}`]: { player: "Beginner", facts, version } });
    },
    game,
    sample,
  );

  const visit = async (url) => {
    const page = await browser.newPage();
    await page.goto(url);
    return page;
  };
  const text = (page, sel) => page.$eval(sel, (el) => el.innerText).catch(() => "");
  const stored = (page) =>
    page.evaluate(
      () =>
        new Promise((res) => {
          const req = indexedDB.open("prophylaxis");
          req.onsuccess = () => {
            if (!req.result.objectStoreNames.length) return res([]);
            const all = req.result.transaction("games").objectStore("games").getAllKeys();
            all.onsuccess = () => (req.result.close(), res(all.result));
          };
        }),
    );
  const prepare = async (origin, path) => {
    const page = await visit(`${origin}${path}privacy.html`);
    await page.evaluate(() => (localStorage.setItem("coach.analytics.off", "1"), localStorage.setItem("prophylaxis.player", "Beginner")));
    await page.close();
  };

  // A first visit at the old address
  const first = await visit(`${OLD}/prophylaxis/`);
  await first.waitForSelector("h1");
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(new URL(first.url()).origin, kind === "old" ? OLD : HOME, "where a first visit ends up");
  if (kind === "old") assert.match(await text(first, ".start-known"), /knows you as Beginner/);
  console.log(`ok  a first visit at the old address ${kind === "old" ? "stays there, and knows the player" : "goes to the new one"}`);

  // Someone with saved games at the old address
  await prepare(OLD, "/prophylaxis/");
  const back = await visit(`${OLD}/prophylaxis/`);
  await back.waitForSelector(".topbar");
  await back.waitForFunction(async () => document.querySelector("main").innerText.length > 0);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(!!(await back.$(".moved")), kind === "talks", "whether the move is offered");
  assert.deepEqual(await stored(back), [`beginner/${game}`], "the extension's review at the old address");
  console.log(`ok  with saved games, the old address ${kind === "old" ? "doesn't offer the move yet" : "offers the move"}, and takes the extension's review`);

  if (kind === "talks") {
    const start = await visit(`${HOME}/`);
    await start.waitForSelector(".start-known");
    assert.match(await text(start, ".start-known"), /knows you as Beginner/);
    await prepare(HOME, "/");
    const home = await visit(`${HOME}/`);
    for (let i = 0; i < 50 && !(await stored(home)).length; i++) await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(await stored(home), [`beginner/${game}`], "the extension's review at the new address");
    console.log("ok  the new address knows the player, and takes the extension's review");

    const panel = await visit(`chrome-extension://${id}/panel.html`);
    await panel.waitForSelector(".xp-top");
    const settings = await panel.waitForSelector("xpath/.//button[normalize-space(.)='Settings']");
    await settings.click();
    assert.equal(await panel.$eval('input[type="url"]', (el) => el.value), `${HOME}/`, "the panel's links, though the old address was saved");
    console.log("ok  the panel opens the new address, even where Settings had saved the old one");

    // Only the site may ask: another page gets nothing.
    const other = await visit(`${OLD}/prophylaxis/privacy.html`);
    const answer = await other.evaluate((id) => (globalThis.chrome?.runtime?.sendMessage ? chrome.runtime.sendMessage(id, { type: "site:hello", player: null }).catch(() => "refused") : "no way to ask"), id);
    assert.match(String(answer), /refused|no way to ask/);
    console.log(`ok  other addresses can't ask the extension directly (${answer})`);
  }
} finally {
  await browser.close();
  server.close();
}

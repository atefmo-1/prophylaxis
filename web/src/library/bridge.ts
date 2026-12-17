// Talking to the Prophylaxis Chrome extension, when it's installed. At prophylaxis.atefmohamed.com Chrome passes the
// messages itself, to this extension only (its manifest's externally_connectable, since 0.1.3). At the old address, and
// when developing, its bridge script on this page does (extension/public/site-bridge.js). Without the extension, every
// question quietly answers null, and the site works as before.
import { atHome } from "../lib/address";
import type { StoredGame } from "../analysis/stats";
import type { Weakness } from "../types";

const SITE = "prophylaxis-site";
const EXTENSION = "prophylaxis-extension";
const EXTENSION_ID = "bgodmljmfmalkipeaobgmeefpmimneom"; // in the Chrome Web Store
let counter = 0;

type Runtime = { sendMessage?: (id: string, message: object) => Promise<unknown> };
/** Chrome gives a page this only when an extension it has lets the page talk to it. */
const runtime = () => (globalThis as { chrome?: { runtime?: Runtime } }).chrome?.runtime;

async function askDirectly<T>(type: string, payload: object, timeout: number): Promise<T | null> {
  const chromeRuntime = runtime();
  if (!chromeRuntime?.sendMessage) return null;
  const late = new Promise<null>((r) => setTimeout(() => r(null), timeout));
  return Promise.race([chromeRuntime.sendMessage(EXTENSION_ID, { type: `site:${type}`, ...payload }).catch(() => null) as Promise<T | null>, late]).then((v) => v ?? null);
}

function ask<T>(type: string, payload: object, timeout: number): Promise<T | null> {
  if (atHome()) return askDirectly<T>(type, payload, timeout);
  return new Promise((resolve) => {
    const id = `${Date.now()}-${counter++}`;
    const finish = (value: T | null) => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(value);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source === window && e.data?.source === EXTENSION && e.data.id === id) finish((e.data.reply ?? null) as T | null);
    };
    const timer = setTimeout(() => finish(null), timeout);
    window.addEventListener("message", onMessage);
    window.postMessage({ source: SITE, id, type, payload }, window.location.origin);
  });
}

export interface Hello {
  username: string | null;
  version: number;
  /** Other addresses of this site it can talk to (since 0.1.3). */
  sites?: string[];
}

/** Whether the extension is here, and who it knows; tells it which player the site shows. */
export const helloExtension = (player: string | null) => ask<Hello>("hello", { player }, 800);

/** Reviews the extension made for this player, in the site's format. */
export async function reviewsFromExtension(player: string): Promise<StoredGame[]> {
  if (!(await helloExtension(player))) return [];
  return (await ask<StoredGame[]>("reviews", { player }, 5000)) ?? [];
}

/** The player's habits, so the extension's reviews can say which habit a mistake belongs to. */
export const habitsToExtension = (player: string, weaknesses: Weakness[]) =>
  ask("habits", { player, habits: weaknesses.map((w) => ({ tag: w.tag, windows: w.windows })) }, 1500);

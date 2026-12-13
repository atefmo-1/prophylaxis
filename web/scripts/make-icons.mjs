// The extension's icons (16, 32, 48 and 128 px) from the site's pawn logo (public/favicon.svg), drawn by Chrome.
// The 128 px one is also the Web Store's store icon, so it follows the store's rule: 96 px of artwork inside 16 px of
// transparent padding. The small ones fill their square, so the toolbar icon stays legible.
// Usage: node scripts/make-icons.mjs   (writes extension/public/icons/*.png and docs/web-store/store-icon.png)
import { copyFileSync } from "node:fs";
import { resolve } from "node:path";
import puppeteer from "puppeteer-core";

const PAWN = `<g fill="#ffffff" transform="translate(16 16.2) scale(1.18) translate(-16 -16.2)"><circle cx="16" cy="10.6" r="4"/><rect x="11.6" y="14.6" width="8.8" height="2.2" rx="1.1"/><path d="M13.4 16.6h5.2c0 2.7 1 4.7 2.9 6.6H10.5c1.9-1.9 2.9-3.9 2.9-6.6z"/><rect x="9.6" y="23" width="12.8" height="2.8" rx="1.4"/></g>`;
const svg = (size, pad) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${-pad} ${-pad} ${32 + 2 * pad} ${32 + 2 * pad}"><rect width="32" height="32" rx="8" fill="#1d2a3f"/>${PAWN}</svg>`;

const out = resolve(import.meta.dirname, "../extension/public/icons");
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  const pad = size === 128 ? (32 * 16) / 96 : 0; // 16 px of 128 around 96 px of artwork
  await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size, pad)}</body></html>`);
  await page.screenshot({ path: `${out}/${size}.png`, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
await browser.close();
copyFileSync(`${out}/128.png`, resolve(import.meta.dirname, "../../docs/web-store/store-icon.png"));
console.log("Wrote 16, 32, 48 and 128 px icons, and the store icon");

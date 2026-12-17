// Where Prophylaxis lives. It moved from GitHub Pages to its own address in December 2026. Both serve the same files:
// the old one sends new visitors on, and offers people with saved games to bring them along (library/moving.ts),
// because a browser keeps what a site saves apart for each address.
export const HOME = "https://prophylaxis.atefmohamed.com";
export const HOME_NAME = "prophylaxis.atefmohamed.com";
export const OLD_ORIGIN = "https://atefmo-1.github.io";
export const OLD_HOME = `${OLD_ORIGIN}/prophylaxis/`;

export const atHome = () => location.origin === HOME;
export const atOldAddress = () => location.origin === OLD_ORIGIN;

const THEME = "coach.theme";
const SOUNDS = "coach.sounds";
const UNCOUNTED = "coach.analytics.off";
const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** The same page at the new address, with the choices made here that aren't worth a question: above all, not being counted. */
export function homeLink(extra?: string): string {
  const url = new URL(location.search + location.hash, HOME);
  url.searchParams.delete("move");
  const keep = [read(UNCOUNTED) === "1" && "uncounted", read(THEME), read(SOUNDS) === "off" && "silent", extra].filter(Boolean);
  if (keep.length) url.searchParams.set("from-old", keep.join("."));
  return url.href;
}

/** At the new address: take over what homeLink() sent, and tidy the address. Says whether a search there found no games. */
export function arrive(): { nothingFound: boolean } {
  const url = new URL(location.href);
  const keep = (url.searchParams.get("from-old") ?? "").split(".");
  if (!url.searchParams.has("from-old")) return { nothingFound: false };
  try {
    const set = (key: string, value: string) => localStorage.getItem(key) ?? localStorage.setItem(key, value);
    if (keep.includes("uncounted")) set(UNCOUNTED, "1");
    if (keep.includes("silent")) set(SOUNDS, "off");
    const theme = keep.find((k) => k === "light" || k === "dark");
    if (theme) {
      set(THEME, theme);
      document.documentElement.dataset.theme = localStorage.getItem(THEME)!;
    }
  } catch {
    // Without storage there is nothing to take over.
  }
  url.searchParams.delete("from-old");
  history.replaceState(null, "", url);
  return { nothingFound: keep.includes("nothing") };
}

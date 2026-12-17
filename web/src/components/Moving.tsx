// What people see of the move to prophylaxis.atefmohamed.com: an offer at the old address to bring saved games along,
// the old tab while they go over, and the new tab while they arrive (library/moving.ts).
import { useEffect, useState } from "react";
import { HOME, HOME_NAME, OLD_HOME } from "../lib/address";
import { askOldAddress, handOver, openNewTab, receive } from "../library/moving";
import "./moving.css";

/** Under the top bar, at the old address only. */
export function MovedBar({ onMove }: { onMove: (tab: Window) => void }) {
  const [blocked, setBlocked] = useState(false);
  return (
    <div className="moved" role="region" aria-label="New address">
      <p>
        {blocked
          ? "Your browser blocked the new tab. Allow pop-ups for this page, then try again."
          : `Prophylaxis has a new address: ${HOME_NAME}. Bring your saved games and practice with you.`}
      </p>
      <button
        type="button"
        onClick={() => {
          const tab = openNewTab();
          if (tab) onMove(tab);
          else setBlocked(true);
        }}
      >
        Move my games
      </button>
    </div>
  );
}

/** The old tab, from the click until everything has arrived. */
export function HandingOver({ tab }: { tab: Window }) {
  const [at, setAt] = useState<{ done: number; total: number } | "moved" | Error | null>(null);
  useEffect(() => {
    handOver(tab, (done, total) => setAt({ done, total })).then(() => setAt("moved"), setAt);
  }, [tab]);
  if (at === "moved")
    return (
      <main className="moving">
        <h1>Your games have moved</h1>
        <p>They're open in the new tab. You can close this one.</p>
        <a href={HOME}>Go to {HOME_NAME}</a>
      </main>
    );
  if (at instanceof Error)
    return (
      <main className="moving" role="alert">
        <h1>Your games weren't moved</h1>
        <p>{at.message} Everything is still saved here, so you can try again.</p>
        <button type="button" onClick={() => location.reload()}>
          Back to my games
        </button>
      </main>
    );
  return (
    <main className="moving">
      <h1>Moving your games…</h1>
      <p>Keep both tabs open until this finishes.</p>
      {at && at.total > 0 && <progress value={at.done} max={at.total} aria-label="Games moved" />}
    </main>
  );
}

let arriving: Promise<void> | null | undefined; // once per page, however often React mounts this

/** The new tab, until everything is here. */
export function Arriving() {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    arriving = arriving === undefined ? receive() : arriving;
    if (!arriving) return setError("Open the old address in this browser and choose “Move my games” there.");
    arriving.then(
      () => location.replace(`/${location.hash}`),
      (e: Error) => setError(`${e.message} Everything is still saved at the old address, so you can try again from there.`),
    );
  }, []);
  if (error)
    return (
      <main className="moving" role="alert">
        <h1>Your games aren't here yet</h1>
        <p>{error}</p>
        <a href={askOldAddress}>Go to the old address</a>
      </main>
    );
  return (
    <main className="moving">
      <h1>Bringing your games over…</h1>
      <p>Keep both tabs open until this finishes. Nothing is uploaded: they go from one tab to the other.</p>
    </main>
  );
}

/** On the first screen of the new address, for people who used the old one. */
export function UsedBefore({ nothingFound }: { nothingFound: boolean }) {
  return (
    <p className="start-ext">
      {nothingFound ? (
        "There were no saved games at the old address in this browser."
      ) : (
        <>
          Used Prophylaxis at {OLD_HOME.slice("https://".length, -1)}? <a href={askOldAddress}>Bring your games here</a>.
        </>
      )}
    </p>
  );
}

import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/hanken-grotesk";
import "./app.css";
import { App } from "./App";
import { Arriving } from "./components/Moving";
import { arrive, atHome, atOldAddress, homeLink } from "./lib/address";
import { anythingSaved, extensionHere, receiving } from "./library/moving";

const root = createRoot(document.getElementById("root")!);
const show = (page: ReactNode) => root.render(<StrictMode>{page}</StrictMode>);

/** At the old address: on to the new one, unless there is something here to bring along or the extension needs this one. */
async function oldAddress() {
  const asked = new URLSearchParams(location.search).has("move");
  const [saved, extension] = await Promise.all([anythingSaved(), extensionHere()]);
  if (!saved && (asked || extension !== "old")) return location.replace(homeLink(asked ? "nothing" : undefined));
  show(<App offerMove={saved && (asked || extension !== "old")} />);
}

if (receiving()) show(<Arriving />);
else if (atOldAddress()) oldAddress();
else show(<App nothingFound={atHome() && arrive().nothingFound} />);

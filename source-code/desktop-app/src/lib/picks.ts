/* Which look each part of the computer app draws.

   The browser preview of the sidebar frame (`?shell=side`) runs the design rounds: the switcher main.tsx loads
   writes what is picked on <html> (data-vs-pick-<part>), and the styles and the components follow it there.
   The installed app has no switcher. It draws SHIPPED, written on <html> the same way before the first frame
   (applyShipped, main.tsx), so one letter here ships a pick and no style needs a second rule. */

import { useSyncExternalStore } from "react";
import { isMobile, isTauri } from "./tauri";

/** The parts with more than one look. `first`: the Dashboard with nothing saved yet; `under`: what is under its top;
    `conn`: the connection card on top of the sidebar; the others name their page. The colours are settled: in the sidebar frame black with the website's one blue, or
    pure white (styles/globals.css, html[data-shell="side"]). */
export type Part = "first" | "under" | "proxies" | "settings" | "checker" | "conn" | "ai" | "profiles" | "help" | "signin";

/** What the installed app draws. "A" is the look each part had before its round. */
export const SHIPPED: Readonly<Record<Part, string>> = {
  first: "L",
  under: "R",
  proxies: "H",
  settings: "G",
  checker: "L",
  conn: "C",
  ai: "C",
  profiles: "B",
  help: "A",
  signin: "B",
};

/** Picked and locked (2026-12-26): the preview
    draws these letters whatever a link says, and the switcher no longer offers their other looks. At the release they
    become SHIPPED, with the frame. */
export const LOCKED: Readonly<Partial<Record<Part, string>>> = { profiles: "B", conn: "C", proxies: "H", settings: "G", ai: "C", signin: "B" };

/** Whether the switcher still offers a part's looks (its marker is drawn). */
export const offered = (part: Part): boolean => !LOCKED[part];

/** How a computer's pages are framed in the installed app: "tabs" along the top, or the "side" bar. A phone has
    its own frame (phone/PhoneShell.tsx). */
export const SHIPPED_FRAME = "side" as "tabs" | "side";

/** The design rounds run: the browser preview of the sidebar frame, never the installed app. */
export const ROUND = typeof window !== "undefined" && !isTauri() && new URLSearchParams(window.location.search).get("shell") === "side";

/** The pages stand in the sidebar frame. */
export const SIDE = typeof window !== "undefined" && !isMobile() && (isTauri() ? SHIPPED_FRAME === "side" : ROUND);

const attr = (part: Part) => `data-vs-pick-${part}`;

/** A part switched off in the preview: the page without it. For `first`, the Dashboard of someone who has proxies. */
export const OFF = "off";

/** How proxies are added in a look of the first start: the same screen as its first start. Someone who has proxies
    already (the preview's Off) adds them the way picked, look L (2026-12-29): in the list on the Proxies page. */
export const addLookOf = (first: string): string => (first === OFF ? "L" : first);

/** K and L add in the list itself, on the Proxies page (connect/AddInList.tsx). */
export const addsInList = (look: string): boolean => look === "K" || look === "L";

/** The letters a plain preview link opens with: no sample library means someone's first start. */
const OPENS_WITH: Partial<Record<Part, string>> = { first: "L" };

/** The preview, before the first frame: the address holds a letter for every part, and <html> shows it. The switcher
    takes a part's mark away when its page closes; it is put back at once, so a page opened again is drawn in its look
    from its first frame. */
export function keepPicks(root: HTMLElement = document.documentElement): void {
  if (!ROUND) return;
  const picked = () => new URLSearchParams(window.location.search);
  const q = picked();
  const samples = q.get("demo") === "connect";
  // A link from before the first start had a row of its own carries A or B beside the samples, where it showed nothing.
  // B to E were earlier looks of a first start: a link with one of them opens what A became.
  if (!q.get("first") || (samples && /^[AB]$/.test(q.get("first") ?? "")) || /^[B-E]$/.test(q.get("first") ?? "")) {
    q.set("first", samples ? OFF : (OPENS_WITH.first ?? "A"));
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${q.toString()}${window.location.hash}`);
  }
  const put = () => {
    const now = picked();
    for (const part of Object.keys(SHIPPED) as Part[]) {
      const locked = LOCKED[part];
      if (locked) {
        if (root.getAttribute(attr(part)) !== locked) root.setAttribute(attr(part), locked);
      } else if (!root.hasAttribute(attr(part))) root.setAttribute(attr(part), now.get(part) ?? "A");
    }
  };
  put();
  new MutationObserver(put).observe(root, { attributes: true, attributeFilter: (Object.keys(SHIPPED) as Part[]).map(attr) });
}

/** The installed app's looks, on <html> before the first frame. A phone keeps its own screens. */
export function applyShipped(root: HTMLElement = document.documentElement): void {
  if (!isTauri() || isMobile()) return;
  for (const part of Object.keys(SHIPPED) as Part[]) root.setAttribute(attr(part), SHIPPED[part]);
}

/** The look a part draws at this moment, outside a component (a component follows it with usePick). */
export const pickNow = (part: Part): string => pickOf(part);

function pickOf(part: Part): string {
  if (typeof document === "undefined" || isMobile()) return "A";
  return document.documentElement.getAttribute(attr(part)) ?? (ROUND ? "A" : SHIPPED[part]);
}

function watch(part: Part, changed: () => void): () => void {
  if (!ROUND) return () => {};
  const o = new MutationObserver(changed);
  o.observe(document.documentElement, { attributes: true, attributeFilter: [attr(part)] });
  return () => o.disconnect();
}

/** The look a part draws now; in the preview it follows the switcher. */
export function usePick(part: Part): string {
  return useSyncExternalStore(
    (changed) => watch(part, changed),
    () => pickOf(part),
    () => "A",
  );
}

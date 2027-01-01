/* BROWSER PREVIEW ONLY. Who is looking at the app: someone with proxies (the samples, connected), or someone on their
   first start (nothing saved, nothing connected). In the design round the switcher's row "First start" says which: a
   letter is the first start in that look, Off is the Dashboard with the samples. Each keeps its own pretend library and
   connection, so a proxy added on the first start behaves as it would in the app. */

import { OFF, pickNow, ROUND } from "./picks";

export type Who = "samples" | "fresh";

let now: Who = ROUND && pickNow("first") !== OFF ? "fresh" : "samples";

export const who = (): Who => now;

/** Someone else looks from now on: who it was and who it is; the same one twice means a first start begun again. */
type Heard = (before: Who, after: Who) => void;
const hearing = new Set<Heard>();
export function onWho(heard: Heard): void {
  hearing.add(heard);
}

if (ROUND) {
  const change = (after: Who) => {
    const before = now;
    now = after;
    for (const heard of hearing) heard(before, after);
  };
  document.addEventListener("vs:change", (e) => {
    const { section, variant } = (e as CustomEvent<{ section: string | null; variant: string | null }>).detail;
    // A look of the Dashboard, picked while a first start shows: to the Dashboard, in that look.
    if (section === "under" && now === "fresh") document.querySelector<HTMLButtonElement>('.vs-panel [data-vs-key="first"][data-vs-letter="off"]')?.click();
    if (section !== "first") return;
    const after: Who = variant === OFF ? "samples" : "fresh";
    if (after !== now) change(after);
  });
  // The letter that is on, pressed again: the first start from its beginning.
  document.addEventListener(
    "click",
    (e) => {
      const button = e.target instanceof Element ? e.target.closest('.vs-panel [data-vs-key="first"][aria-pressed="true"]') : null;
      if (button && now === "fresh") change("fresh");
    },
    true,
  );
}

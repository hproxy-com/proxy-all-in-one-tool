import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { proxyTitle, spacedN } from "../../lib/connect";
import type { ProxyView } from "../../lib/places";
import { Address } from "../ui";
import type { DestinationsProps } from "./Destinations";

/* Taking out the proxies that don't answer, the careful way (the sidebar frame, since 2026-12-22). A proxy that missed
   one test may only be down for a few minutes, and a removed one takes its login with it: the window never holds the
   password, so nobody gets it back from here. How other proxy tools do it: they mark a failed proxy and keep it
   (red in the list), take one out at a time, or let you tick several and delete them, and their guides add to check a
   failure again before deleting anything. So here: nothing goes on one test. "Remove…" asks first, naming how many
   and which; a yes tests them once more and takes out only the ones that still don't answer; Restore stays for five
   seconds after, as with any remove. Keeping them is the button in blue, as with the kill switch. */

let answer: ((yes: boolean) => void) | null = null;
let asked: ProxyView[] = [];
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** Ask about these; settles with true for a yes. A second ask while one is open answers the first with no. */
export function askRemoveDead(dead: ProxyView[]): Promise<boolean> {
  answer?.(false);
  return new Promise((settle) => {
    asked = dead;
    answer = (yes) => {
      answer = null;
      asked = [];
      changed();
      settle(yes);
    };
    changed();
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

const proxies = (n: number) => `${spacedN(n)} ${n === 1 ? "proxy" : "proxies"}`;
/** The ones named in the question; the rest are counted. */
const NAMED = 3;

export default function RemoveDeadAsk() {
  const open = useSyncExternalStore(subscribe, () => answer !== null);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    keep.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      answer?.(false);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [open]);
  if (!open) return null;
  const n = asked.length;
  return (
    <>
      <div className="ux-dialog-scrim" data-scrim="true" onClick={() => answer?.(false)} />
      <div className="ux-dialog ks-ask rd-ask rise-in" role="alertdialog" aria-modal="true" aria-labelledby="rd-ask-title" aria-describedby="rd-ask-words">
        <b id="rd-ask-title">{n === 1 ? "Remove the proxy that doesn't answer?" : `Remove ${proxies(n)} that don't answer?`}</b>
        <p id="rd-ask-words">
          {n === 1
            ? "A proxy can be down for a few minutes. It is tested once more, and removed only if it still doesn't answer."
            : "A proxy can be down for a few minutes. They are tested once more, and only the ones that still don't answer are removed."}
        </p>
        <ul className="rd-ask-list">
          {asked.slice(0, NAMED).map((x) => (
            <li key={x.id}>
              <Address text={proxyTitle(x)} />
            </li>
          ))}
          {n > NAMED && <li className="rd-ask-more">and {spacedN(n - NAMED)} more</li>}
        </ul>
        <div className="ks-ask-do">
          <button type="button" className="ks-ask-off" onClick={() => answer?.(true)}>
            Test and remove
          </button>
          <button ref={keep} type="button" className="ks-ask-keep" onClick={() => answer?.(false)}>
            {n === 1 ? "Keep it" : "Keep them"}
          </button>
        </div>
      </div>
    </>
  );
}

/** A test of some of the list that is watched to its end: with `remove`, the ones still without an answer go. */
type Run = { ids: string[]; at: number; remove: boolean };

/** The careful way, for every place that offers to take out the dead ones: `again` tests them once more, `remove`
    asks first and then tests them once more and takes out the ones that still fail. `checking`: how many are being
    tested again; `said`: how it ended, for a few seconds. */
export function useCarefulRemove(p: DestinationsProps) {
  const [run, setRun] = useState<Run | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const sawTest = useRef(false);
  // A test that never comes back still ends: after a minute, what has answered by then counts.
  const [lateAt, setLateAt] = useState(0);
  useEffect(() => {
    if (!run) return;
    const t = window.setTimeout(() => setLateAt(run.at), 60_000);
    return () => window.clearTimeout(t);
  }, [run]);
  useEffect(() => {
    if (!run) return;
    if (p.testing) sawTest.current = true;
    const mine = p.proxies.filter((x) => run.ids.includes(x.id));
    const answered = mine.every((x) => x.last && x.last.at >= run.at);
    if (!answered && !(sawTest.current && !p.testing) && lateAt !== run.at) return;
    const still = mine.filter((x) => !x.last?.ok);
    const back = mine.length - still.length;
    if (run.remove && still.length) p.onRemoveMany(still.map((x) => x.id));
    setSaid(
      run.remove
        ? still.length
          ? back
            ? `${proxies(still.length)} removed · ${spacedN(back)} answered again and stay`
            : `${proxies(still.length)} removed`
          : "They all answered again: nothing removed"
        : back
          ? `${spacedN(back)} answer again`
          : "Still no answer",
    );
    sawTest.current = false;
    setRun(null);
  }, [run, p, lateAt]);
  useEffect(() => {
    if (!said) return;
    const t = window.setTimeout(() => setSaid(null), 6000);
    return () => window.clearTimeout(t);
  }, [said]);
  const start = (ids: string[], remove: boolean) => {
    if (!ids.length) return;
    setSaid(null);
    sawTest.current = false;
    setRun({ ids, at: Date.now(), remove });
    p.onTestSome(ids);
  };
  return {
    checking: run ? run.ids.length : 0,
    said,
    again: (dead: ProxyView[]) => start(dead.map((x) => x.id), false),
    remove: async (dead: ProxyView[]) => {
      if (!dead.length || !(await askRemoveDead(dead))) return;
      start(
        dead.map((x) => x.id),
        true,
      );
    },
  };
}

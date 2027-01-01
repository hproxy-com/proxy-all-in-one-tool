import { useRef, useState } from "react";
import { placesStore } from "../../lib/placesStore";
import type { ProxyView } from "../../lib/places";

/** How many saved proxies are tested at once (4 until 2026-12-20, when a pasted thousand began to be tested in the
    list instead of before it; a pasted list's review has tested this many at once since 2026-10-22). */
const AT_ONCE = 24;
/** How often the answers of many are shown, in milliseconds: often enough to see them come, seldom enough that the
    lists behind them draw seven times a second and not once per proxy. */
const LAND_MS = 140;

/* Saved proxies checked again: one row's "Check again", Test all, or a list added just now. The line never comes
   here: the app checks a proxy by its id and keeps what it finds, and the row reads it from the places.

   There is one queue. What is asked for last is tested first, so a list pasted while another is still being tested
   does not wait for it. */
export function useSavedChecks(proxies: ProxyView[]) {
  const [testing, setTesting] = useState<{ done: number; total: number } | null>(null);
  // The ones being checked right now, by id, so their rows can say so.
  const [checkingIds, setCheckingIds] = useState<ReadonlySet<string>>(() => new Set());
  const run = useRef({ waiting: [] as string[], under: new Set<string>(), done: 0, total: 0, workers: 0, timer: 0 });

  const show = () => {
    const r = run.current;
    window.clearTimeout(r.timer);
    r.timer = 0;
    placesStore.land();
    setCheckingIds(new Set(r.under));
    setTesting(r.workers ? { done: r.done, total: r.total } : null);
  };
  const showSoon = () => {
    const r = run.current;
    if (!r.timer) r.timer = window.setTimeout(show, LAND_MS);
  };

  const checkSaved = async (id: string) => {
    const r = run.current;
    r.under.add(id);
    setCheckingIds(new Set(r.under));
    try {
      await placesStore.check(id);
    } catch {
      /* one that is gone, or cannot be read, keeps its last word */
    } finally {
      r.under.delete(id);
      setCheckingIds(new Set(r.under));
    }
  };

  /* Every saved proxy, or the ones of `only` (a paste's own Test, a list added just now), each row's verdict updated
     as its answer lands. */
  const testAll = async (only?: string[]) => {
    const r = run.current;
    const known = new Set([...r.waiting, ...r.under]);
    const ids = [...new Set(only ?? proxies.map((p) => p.id))].filter((id) => !known.has(id));
    if (!ids.length) return;
    r.waiting.unshift(...ids);
    r.total += ids.length;
    const work = async () => {
      while (r.waiting.length) {
        const id = r.waiting.shift()!;
        r.under.add(id);
        showSoon();
        try {
          await placesStore.check(id, true);
        } catch {
          /* as above */
        }
        r.under.delete(id);
        r.done += 1;
        showSoon();
      }
      r.workers -= 1;
      if (r.workers) return;
      r.done = 0;
      r.total = 0;
      show();
    };
    const more = Math.min(AT_ONCE - r.workers, ids.length);
    r.workers += more;
    show();
    await Promise.all(Array.from({ length: more }, work));
  };

  /** Start no more: the ones under way still land. */
  const stopTesting = () => {
    const r = run.current;
    r.total -= r.waiting.length;
    r.waiting = [];
    showSoon();
  };

  return { testing, checkingIds, checkSaved, testAll, stopTesting };
}

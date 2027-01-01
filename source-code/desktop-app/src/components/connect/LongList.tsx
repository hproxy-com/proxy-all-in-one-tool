import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/* The rows of a long list, drawn only near the window: ten thousand proxies then cost what forty do, also while a test
   brings an answer for one after another (until 2026-12-20 every row was drawn again with each of them). Where the
   others stand is a gap as tall as they are, so the scrollbar says how long the list is and nothing moves. */

/** A shorter list is drawn whole. */
const SHORT = 60;
/** How far over and under the window rows are drawn, in pixels, and how many come or go at a time. */
const AHEAD = 600;
const STEP = 10;

export default function LongList<T>({
  items,
  row,
  label,
  hold = -1,
}: {
  items: readonly T[];
  row: (item: T) => ReactNode;
  label: string;
  /** The place of one that stays drawn wherever the list stands: someone is typing in it. */
  hold?: number;
}) {
  const list = useRef<HTMLDivElement>(null);
  const n = items.length;
  const long = n > SHORT;
  const [near, setNear] = useState({ from: 0, to: SHORT, tall: 54, gap: 2 });

  useLayoutEffect(() => {
    const el = list.current;
    if (!long || !el) return;
    const look = () => {
      // Behind another page it has no place: it stays as it was.
      if (!el.getClientRects().length) return;
      const rows = Array.from(el.children).filter((x): x is HTMLElement => x.classList.contains("ux-place"));
      // As tall as the lowest one drawn: a row whose name is being edited is taller for a while.
      const tall = rows.reduce((least, x) => Math.min(least, x.getBoundingClientRect().height || least), Infinity);
      const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
      setNear((was) => {
        const each = Number.isFinite(tall) ? tall : was.tall;
        const top = el.getBoundingClientRect().top;
        const at = (y: number) => Math.floor((y - top) / (each + gap) / STEP) * STEP;
        const to = Math.max(0, Math.min(n, at(window.innerHeight + AHEAD) + STEP));
        const from = Math.max(0, Math.min(to, at(-AHEAD)));
        return was.from === from && was.to === to && Math.abs(was.tall - each) < 0.01 && was.gap === gap ? was : { from, to, tall: each, gap };
      });
    };
    look();
    // Whatever scrolls it, and whatever changes its size or the window's.
    window.addEventListener("scroll", look, { capture: true, passive: true });
    window.addEventListener("resize", look);
    const sized = new ResizeObserver(look);
    sized.observe(el);
    return () => {
      window.removeEventListener("scroll", look, { capture: true });
      window.removeEventListener("resize", look);
      sized.disconnect();
    };
  }, [long, n]);

  const from = long ? Math.min(near.from, hold < 0 ? near.from : hold) : 0;
  const to = long ? Math.max(Math.min(near.to, n), hold + 1) : n;
  const space = (rows: number) => rows > 0 && <div aria-hidden="true" style={{ flex: "none", height: rows * (near.tall + near.gap) - near.gap }} />;
  return (
    <div ref={list} className="ux-places" data-long={long || undefined} role="list" aria-label={label}>
      {space(from)}
      {items.slice(from, to).map(row)}
      {space(n - to)}
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { smoothLine, type Point } from "../../lib/smoothLine";
import type { ConnectionCardProps } from "./ConnectionParts";

/* The last minute of speed, shared by every Dashboard look (DashDesign.tsx, DashNext.tsx): the chart, and the samples it
   draws, one each time the page redraws while connected (about once a second, lib/liveRelay.ts). */

/** How many samples the chart holds: about a minute. */
export const SAMPLES = 48;

/** The last minute of speed: down as a line with its glow under it, up as a thinner line. Lines only, solid colours,
    no grid. */
export function SpeedChart({ down, up }: { down: number[]; up: number[] }) {
  const w = 600;
  const h = 150;
  const top = Math.max(1, ...down, ...up) * 1.2;
  const path = (s: number[]) => smoothLine(s.map((v, i): Point => [(i / (s.length - 1)) * w, h - 6 - (v / top) * (h - 16)]));
  const d = path(down);
  return (
    <svg className="dash-chart" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="Speed over the last minute">
      <path className="glow" d={d} vectorEffect="non-scaling-stroke" />
      <path className="up" d={path(up)} vectorEffect="non-scaling-stroke" />
      <path className="down" d={d} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** The samples for the chart: a new one at most once in 0.9 seconds while connected, all zero when not. */
export function useSpeedHistory(card: ConnectionCardProps, live: boolean) {
  const [hist, setHist] = useState(() => ({ down: Array<number>(SAMPLES).fill(0), up: Array<number>(SAMPLES).fill(0) }));
  const last = useRef(0);
  useEffect(() => {
    if (!live) {
      setHist((h) => (h.down.some((x) => x > 0) ? { down: Array<number>(SAMPLES).fill(0), up: Array<number>(SAMPLES).fill(0) } : h));
      return;
    }
    if (card.now - last.current < 900) return;
    last.current = card.now;
    setHist((h) => ({ down: [...h.down.slice(1), card.rate?.down ?? 0], up: [...h.up.slice(1), card.rate?.up ?? 0] }));
  }, [card.now, card.rate, live]);
  return hist;
}

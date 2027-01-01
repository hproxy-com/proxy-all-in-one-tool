/* How a computer's window frames its pages, by the room it has (html[data-frame], styles/sidenav.css):
     wide   the whole sidebar, its cards two by two
     rail   the same cards in one narrow column
     phone  the pages along the bottom, the state and Help in the strip on top
   Each page then lays itself out by the width that is left for it (styles/fit.css, container queries).

   A change of frame glides: every part marked data-glide starts where it stood and moves to its new place, on the
   graphics card alone, so it stays smooth while the window's edge is being dragged. */

import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { isTauri } from "./tauri";

export type Frame = "wide" | "rail" | "phone";

/** The smallest the window goes in this frame. The app's own file keeps the tabs' larger one (tauri.conf.json), so
    the two frames never share a size only one of them fits in. */
const SMALLEST = { width: 380, height: 560 };

/** The widths a frame starts at. */
export const WIDE_FROM = 1020;
export const RAIL_FROM = 640;
/** A frame is left only this far past its edge, so a window dragged along the edge does not flicker. */
const SLACK = 12;

/** The frame for a window this wide; `now` is the one on screen. */
export function frameFor(width: number, now?: Frame): Frame {
  const wide = WIDE_FROM - (now === "wide" ? SLACK : 0);
  const rail = RAIL_FROM - (now === "wide" || now === "rail" ? SLACK : 0);
  return width >= wide ? "wide" : width >= rail ? "rail" : "phone";
}

const GLIDE = "cubic-bezier(0.2, 0.9, 0.1, 1)";
const GLIDE_MS = 420;

/** Makes a change of layout, and moves every marked part from where it was to where it is. */
function glide(change: () => void): void {
  const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const parts = calm ? [] : Array.from(document.querySelectorAll<HTMLElement>("[data-glide]"));
  const before = parts.map((el) => el.getBoundingClientRect());
  change();
  parts.forEach((el, i) => {
    if (typeof el.animate !== "function") return;
    const from = before[i];
    const to = el.getBoundingClientRect();
    if (!to.width) return;
    if (!from.width) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: GLIDE_MS / 2, easing: "ease-out" });
      return;
    }
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: GLIDE_MS, easing: GLIDE });
  });
}

/** Keeps html[data-frame] in step with the window, from before the first frame on. */
export function followFrame(root: HTMLElement = document.documentElement): void {
  if (isTauri()) void getCurrentWindow().setMinSize(new LogicalSize(SMALLEST.width, SMALLEST.height)).catch(() => {});
  let now = frameFor(window.innerWidth);
  root.dataset.frame = now;
  window.addEventListener("resize", () => {
    const next = frameFor(window.innerWidth, now);
    if (next === now) return;
    now = next;
    glide(() => {
      root.dataset.frame = next;
    });
  });
}

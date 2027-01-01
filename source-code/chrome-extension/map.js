/* The dot map's drawing, shared by the popup (popup.js) and the welcome tab
   (welcome.js) since 1.0.7. world.js (GENERATED from the computer app's map)
   holds the cells; this turns them into one SVG path of dots, a dot being a
   line of no length with round ends, at the popup's pitch: the world is 384
   wide, the popup's width. */
import { GRID } from "./world.js";

export const PITCH = 384 / GRID.cols;

/** Cells written in base 36 ("1ti,1gb,..."), as one path of dots. */
export function dots(cells) {
  let path = "";
  for (const cell of cells.split(",")) {
    const n = parseInt(cell, 36);
    const row = Math.floor(n / GRID.cols);
    path += `M${(((n % GRID.cols) + 0.5) * PITCH).toFixed(1)} ${((row + 0.5) * PITCH).toFixed(1)}h0`;
  }
  return path;
}

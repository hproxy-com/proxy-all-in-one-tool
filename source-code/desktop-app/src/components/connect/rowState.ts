/* What a place's row says about the connection, read the same way wherever a place is listed: the Proxies page
   (Destinations.tsx, PlaceDetail.tsx) and the Dashboard (DashDesign.tsx). */

import { capitalized } from "../../lib/connect";
import { samePlace, type Place } from "../../lib/places";
import type { DestinationsProps } from "./Destinations";
import type { RowState } from "./PlaceRow";

/** A place's row state: connected through it, connecting to it, or neither. */
export function rowState(place: Place, p: Pick<DestinationsProps, "running" | "connected" | "goingTo">): RowState {
  if (p.running && samePlace(place, p.connected)) return "connected";
  if (samePlace(place, p.goingTo)) return "connecting";
  return "idle";
}

/** Connected through this place, and it stopped answering: still the one in use, and its row says so. */
export function rowStopped(place: Place, p: Pick<DestinationsProps, "running" | "connected" | "goingTo" | "failing">): boolean {
  return p.failing && rowState(place, p) === "connected";
}

/** Why the last connect through this place failed, if it was this place. */
export function rowProblem(place: Place, p: Pick<DestinationsProps, "problem">): string | null {
  return p.problem && samePlace(p.problem.place, place) ? capitalized(p.problem.words.replace(/^Error:\s*/, "")) : null;
}

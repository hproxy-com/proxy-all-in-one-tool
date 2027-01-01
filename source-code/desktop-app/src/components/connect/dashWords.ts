import { groupWords, proxyTitle } from "../../lib/connect";
import { errorParts } from "../../lib/connectionView";
import { changePlaces, type ChangePlace, type Place } from "../../lib/places";
import type { ConnectionCardProps } from "./ConnectionParts";
import { useConnection } from "./connection";

/* The Dashboard's words and its list of places, shared by every look: A to G (DashDesign.tsx) and the whole pages H, I
   and J (DashNext.tsx). */

/** The state, in a word. */
export const PHASE_WORD: Record<string, string> = {
  on: "Connected",
  connecting: "Connecting",
  rotating: "New IP",
  switching: "Switching",
  leaving: "Disconnecting",
  off: "Not connected",
};

/** What a press of the one big button does now. A connect under way can be called off. */
export function goWord(phase: string): string {
  if (phase === "off") return "Connect";
  if (phase === "connecting") return "Cancel";
  if (phase === "on") return "Disconnect";
  return PHASE_WORD[phase] ?? "Disconnect";
}

/** A proxy that stopped: what that means for this computer right now. */
export function stoppedWords(card: ConnectionCardProps): string {
  if (card.status?.on_own_address) return "You are on your own address until it answers";
  if (card.status?.system_proxy && card.killSwitch) return "Kill switch on: nothing goes out on your own address";
  const why = card.status?.health?.error;
  return why ? errorParts(why).detail : "The proxy did not answer";
}

/** Whether a place matches what was typed: its address, name, login, session, note and where it came out. */
export function matches(c: ChangePlace, q: string): boolean {
  if (!q) return true;
  const said =
    c.kind === "group"
      ? [c.group.name, c.group.note ?? ""]
      : [c.proxy.address, c.proxy.name ?? "", c.proxy.user ?? "", c.proxy.last?.place ?? "", c.proxy.scheme ?? "", c.proxy.about?.session ?? "", c.proxy.note ?? ""];
  return said.some((s) => s.toLowerCase().includes(q));
}

/** F and G: a row by its name, the way the person gave it (else its session, else its address), and under it where it
    comes out, how it speaks and, under a name, its address. */
export function rowWords(c: ChangePlace): { title: string; sub: string; cc?: string } {
  if (c.kind === "group") return { title: c.group.name, sub: groupWords(c.group) };
  const s = c.proxy;
  const scheme = s.scheme ? s.scheme.toUpperCase().replace("SOCKS5H", "SOCKS5") : s.last?.way ? s.last.way.toUpperCase() : undefined;
  const named = !!(s.name || s.about?.session);
  const where = s.last?.place ?? (s.last ? undefined : "Not tested yet");
  return {
    title: proxyTitle(s),
    sub: [where, scheme, named ? s.address : s.user ? `login ${s.user}` : undefined].filter(Boolean).join(" · "),
    cc: s.last?.cc ?? s.about?.country?.toLowerCase(),
  };
}

/** Every place of yours in Quick change's order: the one in use first, then the working ones
    fastest first, then the unchecked ones and the groups; a proxy whose last check failed comes
    last, still one click away. */
export function useYourPlaces() {
  const { destinations: d, chosen } = useConnection();
  const current: Place | null = d.goingTo ?? (d.running ? d.connected : null) ?? chosen;
  const ordered = changePlaces(d.proxies, d.groups, current, Number.POSITIVE_INFINITY).places;
  const failing: ChangePlace[] = d.proxies
    .filter((p) => p.last && !p.last.ok && !ordered.some((c) => c.kind === "proxy" && c.proxy.id === p.id))
    .map((proxy) => ({ kind: "proxy", proxy }));
  return { d, current, places: [...ordered, ...failing] };
}

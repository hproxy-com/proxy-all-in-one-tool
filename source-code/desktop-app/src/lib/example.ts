/* The Dashboard someone new sees behind the first step, blurred (look J of a first start, components/connect/DashDesign.tsx):
   five places as the app shows its own, with addresses from the ranges kept for documentation (RFC 5737), connected
   through the first of them. It is never read as words: it only shows that a Dashboard waits behind the first paste.
   Nothing here connects anything or leaves the computer. */

import type { ConnectionCardProps } from "../components/connect/ConnectionParts";
import type { ProxyView } from "./places";

export const EXAMPLES = [
  { id: "example-frankfurt", name: "Frankfurt home", address: "203.0.113.50:1080", scheme: "socks5", cc: "de", city: "Frankfurt", country: "Germany", at: [50.11, 8.68], ms: 48 },
  { id: "example-new-york", name: "New York", address: "192.0.2.140:3128", scheme: "http", cc: "us", city: "New York", country: "United States", at: [40.71, -74.01], ms: 131 },
  { id: "example-tokyo", name: "Tokyo shop", address: "198.51.100.200:8080", scheme: "http", cc: "jp", city: "Tokyo", country: "Japan", at: [35.68, 139.69], ms: 268 },
  { id: "example-london", name: "London", address: "198.51.100.61:8080", scheme: "socks5", cc: "gb", city: "London", country: "United Kingdom", at: [51.51, -0.13], ms: 92 },
  { id: "example-sao-paulo", name: "São Paulo", address: "203.0.113.91:8000", scheme: "http", cc: "br", city: "São Paulo", country: "Brazil", at: [-23.55, -46.63], ms: 214 },
] as const;

/** How many points the Dashboard's chart holds (DashDesign.tsx, SAMPLES). */
const POINTS = 48;

/** Bytes a second at a moment, down: smooth, never zero, like browsing. */
const rate = (seconds: number) => 2.1e6 * (1 + 0.42 * Math.sin(seconds / 3.1) + 0.24 * Math.sin(seconds / 1.15 + 1));

/** The last minute, as the chart draws it. */
export function exampleHistory(): { down: number[]; up: number[] } {
  const down = Array.from({ length: POINTS }, (_, i) => rate(i - POINTS));
  return { down, up: down.map((v, i) => (v / 9) * (1 + 0.3 * Math.sin(i / 2.2))) };
}

/** The example's places as the app's own list has them. */
export function examplePlaces(now: number): ProxyView[] {
  return EXAMPLES.map((e, i) => ({
    id: e.id,
    name: e.name,
    address: e.address,
    scheme: e.scheme,
    addedAt: now - (i + 1) * 86_400_000,
    lastUsedAt: now - (i + 1) * 3_600_000,
    uses: 3,
    last: { ok: true, latencyMs: e.ms, cc: e.cc, place: `${e.city}, ${e.country}`, at: now - 600_000 },
  }));
}

/** What the Dashboard's top and cards read, connected through the first example; everything else stays the real one's
    and nothing on it answers a press. */
export function exampleCard(real: ConnectionCardProps, now: number): ConnectionCardProps {
  const e = EXAMPLES[0];
  return {
    ...real,
    phase: "on",
    failing: false,
    busy: false,
    error: null,
    ended: null,
    leaks: null,
    fraud: null,
    canConnect: true,
    now,
    rate: { down: rate(0), up: rate(0) / 9 },
    view: { kind: "proxy", name: e.name, cc: e.cc },
    status: {
      running: true,
      listen: "127.0.0.1:8080",
      system_proxy: true,
      support: real.status?.support ?? { kind: "automatic", how: "" },
      started_at_ms: now - 754_000,
      stats: { connections: 212, active: 4, failures: 0, rotations: 0, bytes_down: 1_460_000_000, bytes_up: 171_000_000 },
      health: {
        ok: true,
        failures_in_a_row: 0,
        checked_at_ms: now,
        target: "hproxy.com",
        reflects_exit: true,
        latency_ms: e.ms,
        exit_ip: e.address.replace(/:\d+$/, ""),
        country_code: e.cc.toUpperCase(),
        country: e.country,
        city: e.city,
        latitude: e.at[0],
        longitude: e.at[1],
      },
    },
    onToggle: () => {},
    onProbe: () => {},
    onRotate: () => {},
    onBack: undefined,
    onNext: undefined,
  };
}

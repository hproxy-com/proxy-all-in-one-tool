/* BROWSER PREVIEW ONLY. A pretend relay, so the Connect screen can be looked
   at (and screenshotted) in every state without the desktop app. Loaded only
   when the window is not Tauri; `?demo=connect` opens already connected.
   Nothing in here may be imported by production code paths. */

import { countryName, type CheckResult } from "./checker";
import type { Place } from "./places";
import { hashSeed, mulberry32 } from "./preview";
import { ROUND } from "./picks";
import { onWho, who, type Who } from "./previewWho";
import { demoCreditUsage, demoFoundAt, demoNotAnswering, demoPlaceForRelay, demoPlaceName, demoProxyLine, demoSampleGroup } from "./previewPlaces";
import { DEFAULT_PROBE_URL } from "./settings";
import {
  isMobile,
  type DnsLeak,
  type ConnectStatus,
  type RelayHealth,
  type SourceInfo,
  type SystemProxySupport,
  type ZoneStatus,
} from "./tauri";

/* tz: the place's time zone; dns: the country of the resolver the pretend DNS
   leak test reports for it (the Netherlands one looks names up in Germany, so
   the preview shows the warning too). */
type Exit = { ip: string; cc: string; country: string; city: string; asn_org: string; ms: number; tz: string; dns?: string };

/** Where the pretend cities are, for the map's dot (latitude, longitude). */
const CITY_AT: Record<string, readonly [number, number]> = {
  Ashburn: [39.04, -77.49],
  Dallas: [32.78, -96.8],
  "Los Angeles": [34.05, -118.24],
  "New York": [40.71, -74.01],
  London: [51.51, -0.13],
  Manchester: [53.48, -2.24],
  Frankfurt: [50.11, 8.68],
  Berlin: [52.52, 13.4],
  Nuremberg: [49.45, 11.08],
  Paris: [48.86, 2.35],
  Roubaix: [50.69, 3.18],
  Amsterdam: [52.37, 4.9],
  Rotterdam: [51.92, 4.48],
  Toronto: [43.65, -79.38],
  Montreal: [45.5, -73.57],
  Tokyo: [35.68, 139.69],
  Osaka: [34.69, 135.5],
  Singapore: [1.35, 103.82],
  "São Paulo": [-23.55, -46.63],
  "Rio de Janeiro": [-22.91, -43.17],
  Mumbai: [19.08, 72.88],
  Bangalore: [12.97, 77.59],
  Sydney: [-33.87, 151.21],
  Melbourne: [-37.81, 144.96],
  Madrid: [40.42, -3.7],
};

// The first exit is the one ?demo=connect lands on, so the store screenshots
// show it: an address whose pretend fraud score is low (lib/fraud.ts).
const EXITS: Exit[] = [
  { ip: "203.0.113.24", cc: "DE", country: "Germany", city: "Frankfurt", asn_org: "Hetzner Online", ms: 143, tz: "Europe/Berlin" },
  { ip: "198.51.100.24", cc: "NL", country: "Netherlands", city: "Amsterdam", asn_org: "DigitalOcean", ms: 97, tz: "Europe/Amsterdam", dns: "DE" },
  { ip: "192.0.2.77", cc: "US", country: "United States", city: "Ashburn", asn_org: "Amazon AWS", ms: 188, tz: "America/New_York" },
  { ip: "203.0.113.130", cc: "GB", country: "United Kingdom", city: "London", asn_org: "Akamai Linode", ms: 121, tz: "Europe/London" },
];

type Demo = {
  startedAt: number;
  place: Place;
  source: SourceInfo;
  systemProxy: boolean;
  exit: number;
  health: RelayHealth;
  rotations: number;
  probes: number;
  probeUrl: string;
  /** A group's members, without passwords, and the one in use. */
  lines: string[];
  member: number;
};

let demo: Demo | null = null;
let autoStarted = false;
/* Whoever is not looking keeps their connection (previewWho.ts); a first start begins with none. */
const away: Record<Who, Demo | null> = { samples: null, fresh: null };
onWho((before, after) => {
  away[before] = demo;
  demo = after === "fresh" ? null : away[after];
  tellRelayChanged(!!demo);
});

/* The pretend relay says it started or stopped the way the app does (its
   "relay-changed" event), so the window reads its places again after a
   connect here exactly as it does there. */
const relayListeners = new Set<(connected: boolean) => void>();
export function onDemoRelayChanged(cb: (connected: boolean) => void): () => void {
  relayListeners.add(cb);
  return () => void relayListeners.delete(cb);
}
function tellRelayChanged(connected: boolean) {
  for (const cb of relayListeners) cb(connected);
}

/** How long the pretend relay takes to start or stop (lib/tauri.ts waits on it). */
export const pretendWait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/* What the system proxy allows, as the real app is told it: switched for you on
   a computer; on a phone never, the address goes into the Wi-Fi settings by
   hand. The phone's words are a copy of proxy-engine/hproxy-system/src/lib.rs, so
   the preview (and the store screenshots made from it) shows what a phone does. */
function support(): SystemProxySupport {
  if (!isMobile()) return { kind: "automatic", how: "browser preview, nothing is really set" };
  return {
    kind: "manual",
    why: "this operating system's proxy setting cannot be switched from here",
    steps:
      "On a phone: open the Wi-Fi settings, edit the network you are on, set the proxy to Manual with host 127.0.0.1 and the port shown here, no username or password. Apps that follow the Wi-Fi proxy then go through the relay while this app is open. When you disconnect, set the proxy back to None, or pages stop loading.",
  };
}

function idle(): ConnectStatus {
  return { running: false, system_proxy: false, support: support() };
}

function wantsAutoConnect(): boolean {
  if (typeof window === "undefined" || who() === "fresh") return false;
  return ROUND || new URLSearchParams(window.location.search).get("demo") === "connect";
}

/** `?demo=connect&stopped`: connected, and the proxy stopped answering, so that state can be looked at too. */
function wantsStopped(): boolean {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).has("stopped");
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** What the pretend probe can tell, by target: like the app, only our judge and
    a Cloudflare trace page name the exit. */
function healthFor(exit: Exit, now: number, jitter: number, probeUrl: string): RelayHealth {
  const reflects = probeUrl === DEFAULT_PROBE_URL || /\/cdn-cgi\/trace\/?$/.test(probeUrl);
  const base = { ok: true, latency_ms: exit.ms + jitter, checked_at_ms: now, failures_in_a_row: 0, target: hostOf(probeUrl), reflects_exit: reflects };
  if (!reflects) return base;
  const at = CITY_AT[exit.city];
  return {
    ...base,
    exit_ip: exit.ip,
    country_code: exit.cc,
    country: exit.country,
    city: exit.city,
    asn_org: exit.asn_org,
    timezone: exit.tz,
    latitude: at?.[0] ?? null,
    longitude: at?.[1] ?? null,
  };
}

function describeRotation(r: { rule: string; n?: number }): string {
  switch (r.rule) {
    case "every_n":
      return `a different proxy every ${r.n ?? 10} connections`;
    case "every_minutes":
      return (r.n ?? 10) === 1 ? "a different proxy every minute" : `a different proxy every ${r.n ?? 10} minutes`;
    case "random":
      return "a random proxy for every connection";
    case "on_failure":
      return "the same proxy until it stops answering";
    default:
      return "a different proxy for every connection";
  }
}

/* The pretend DNS leak test: a public resolver in the exit's country, or, for
   the exit that carries `dns`, in another one. Example addresses (RFC 5737). */
export async function demoLeakDns(): Promise<DnsLeak> {
  await pretendWait(1600);
  if (!demo) throw new Error("not connected");
  const exit = EXITS[demo.exit];
  const cc = exit.dns ?? exit.cc;
  return {
    state: "seen",
    resolvers: [
      {
        ip: `198.51.100.${53 + (hashSeed(exit.ip) % 40)}`,
        country_code: cc,
        country: countryName(cc) ?? cc,
        city: null,
        asn_org: "Google LLC",
        client_subnet: null,
      },
    ],
  };
}

/** What the pretend relay says it goes through, from the pretend library's
    lines for the place (already without passwords). */
function sourceInfo(place: Place, dialled: { lines: string[]; rule?: string; n?: number }, member: number): SourceInfo {
  if (place.kind === "proxy") return { kind: "fixed", size: 1, in_use: `http://${dialled.lines[0]}`, can_rotate: false };
  return {
    kind: "list",
    size: dialled.lines.length,
    rotation: describeRotation({ rule: dialled.rule ?? "on_failure", n: dialled.n }),
    in_use: `http://${dialled.lines[member] ?? ""}`,
    can_rotate: true,
    member,
  };
}

export function demoConnectStatus(): ConnectStatus {
  if (!demo && !autoStarted && wantsAutoConnect()) {
    autoStarted = true;
    return demoConnectStart(demoSampleGroup(), true);
  }
  if (!demo) return idle();
  const now = Date.now();
  if (wantsStopped())
    demo.health = {
      ok: false,
      error: "timed out: the proxy did not answer",
      failures_in_a_row: 3,
      checked_at_ms: now,
      target: hostOf(demo.probeUrl),
      reflects_exit: true,
    };
  const elapsed = now - demo.startedAt;
  // Pretend traffic that breathes like browsing: about 41 KB/s down and a ninth of it up, each
  // rising and falling on its own, so the Dashboard's chart has a real shape. The bytes are the
  // sum of the rate B(1 + a sin(t/p) + b sin(t/q + f)), worked out, so they only ever grow.
  // Through a proxy that stopped nothing more goes: the sum stays where the first seconds left it.
  const t = wantsStopped() ? 6 : elapsed / 1000;
  const base = 41.3 * 1024;
  const down = Math.floor(base * (t + 0.5 * 2.4 * (1 - Math.cos(t / 2.4)) + 0.25 * 0.85 * (Math.cos(1) - Math.cos(t / 0.85 + 1))));
  const up = Math.floor((base / 9) * (t + 0.7 * 1.6 * (Math.cos(2) - Math.cos(t / 1.6 + 2))));
  return {
    running: true,
    listen: "127.0.0.1:8080",
    upstream: demo.source.in_use,
    // Asked for, and possible here: a phone never gets one (the engine's rule).
    system_proxy: demo.systemProxy && support().kind === "automatic",
    support: support(),
    source: demo.source,
    started_at_ms: demo.startedAt,
    stats: {
      connections: 3 + Math.floor(elapsed / 1700),
      active: 1 + (Math.floor(elapsed / 900) % 3),
      failures: 0,
      rotations: demo.rotations,
      bytes_up: up,
      bytes_down: down,
    },
    health: demo.health,
    place: demo.place,
  };
}

/** "Use for the whole computer", at once, as the real one. */
export function demoConnectSetWhole(on: boolean): ConnectStatus {
  if (demo) demo.systemProxy = on;
  return demoConnectStatus();
}

export function demoConnectStart(place: Place, systemProxy: boolean, probeUrl?: string, member?: number): ConnectStatus {
  const now = Date.now();
  const url = probeUrl?.trim() || DEFAULT_PROBE_URL;
  // Read before anything changes, like the real one: a place that is gone,
  // or a member it does not have, must not cost the connection there is.
  const dialled = demoPlaceForRelay(place);
  if (!dialled) throw new Error(place.kind === "group" ? "that group is not here any more" : "that proxy is not saved here any more");
  creditNow();
  // As the engine does: a place is tested before anything changes, and one that does not answer connects nothing.
  if (place.kind === "proxy" && demoNotAnswering(place.id)) throw new Error("timed out: the proxy did not answer");
  const first = member ?? 0;
  if (place.kind === "group" && !(first >= 0 && first < dialled.lines.length)) throw new Error(noMember(first));
  const source = sourceInfo(place, dialled, first);
  // A saved proxy comes out where the pretend check placed it: a row that says Amsterdam connects to Amsterdam.
  const line = place.kind === "proxy" ? demoProxyLine(place.id) : null;
  const exit = line ? checkedExit(line) : 0;
  demo = {
    startedAt: now,
    place,
    source,
    systemProxy,
    exit,
    health: healthFor(EXITS[exit], now, 0, url),
    rotations: 0,
    probes: 0,
    probeUrl: url,
    lines: place.kind === "group" ? dialled.lines : [],
    member: first,
  };
  if (place.kind === "group") demo.health = healthFor(EXITS[first % EXITS.length], now, 0, url);
  // One whose place is known from its last check comes out exactly there: its row, the map and the top agree.
  const found = place.kind === "proxy" ? demoFoundAt(place.id) : null;
  if (found) {
    const [city, country] = found.place.split(", ");
    demo.health = healthFor({ ...EXITS[exit], ip: found.ip, cc: found.cc.toUpperCase(), country: country ?? city, city, ms: found.ms }, now, 0, url);
  }
  tellRelayChanged(true);
  return demoConnectStatus();
}

const noMember = (i: number) => `proxy ${i + 1} of the group is not in use: it could not be read when connecting`;

/** A group's member `i` in use from now, as the real relay does it. */
function onMember(i: number): ConnectStatus {
  if (!demo || demo.source.kind !== "list") throw new Error("only a group has proxies to pick from");
  if (!(i >= 0 && i < demo.lines.length)) throw new Error(noMember(i));
  demo.member = i;
  demo.exit = i % EXITS.length;
  demo.rotations += 1;
  demo.health = healthFor(EXITS[demo.exit], Date.now(), 0, demo.probeUrl);
  demo.source = { ...demo.source, in_use: `http://${demo.lines[i]}`, member: i };
  tellRelayChanged(true);
  return demoConnectStatus();
}

export function demoConnectBack(): ConnectStatus {
  if (!demo) throw new Error("not connected");
  if (demo.source.kind === "fixed") throw new Error("this is your own proxy, there is nothing to switch to");
  return onMember((demo.member - 1 + demo.lines.length) % demo.lines.length);
}

export function demoConnectMember(i: number): ConnectStatus {
  if (!demo) throw new Error("not connected");
  return onMember(i);
}

/* For the preview's tests (tools/app-preview/flow.mjs): the name of the place the pretend relay goes through. */
if (typeof window !== "undefined") (window as unknown as { __connected?: () => string | null }).__connected = () => (demo ? demoPlaceName(demo.place) : null);

/** What went through the place connected now goes to it, as the app counts it at a stop or a move (connect.rs). Each
    start here begins its counters at zero, so the whole of them is what this connection carried. */
function creditNow(): void {
  if (!demo) return;
  const stats = demoConnectStatus().stats;
  if (stats) demoCreditUsage(demo.place, stats.bytes_up, stats.bytes_down);
}

export function demoConnectStop(): ConnectStatus {
  creditNow();
  demo = null;
  tellRelayChanged(false);
  return idle();
}

export function demoConnectRotate(): ConnectStatus {
  if (!demo) throw new Error("not connected");
  if (demo.source.kind === "list") return onMember((demo.member + 1) % demo.lines.length);
  // A single proxy has one address, as the engine says (hproxy-relay/src/source.rs).
  throw new Error("this is your own proxy, there is nothing to switch to");
}

export function demoConnectProbe(): ConnectStatus {
  if (!demo) throw new Error("not connected");
  demo.probes += 1;
  demo.health = healthFor(EXITS[demo.exit], Date.now(), ((demo.probes * 7) % 23) - 11, demo.probeUrl);
  return demoConnectStatus();
}

export function demoConnectSetProbe(url: string): ConnectStatus {
  if (!demo) throw new Error("not connected");
  demo.probeUrl = url.trim() || DEFAULT_PROBE_URL;
  return demoConnectProbe();
}

/** The pretend exit demoCheckLine places `line` at (the same draws of the same
    seed); the first one for a line it finds dead. */
function checkedExit(line: string): number {
  const rng = mulberry32(hashSeed(line));
  if (rng() < 0.25) return 0;
  return Math.floor(rng() * EXITS.length);
}

export async function demoCheckLine(line: string): Promise<CheckResult> {
  await new Promise((r) => setTimeout(r, 900));
  const rng = mulberry32(hashSeed(line));
  const host = line.match(/(\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9.-]+\.[a-z]{2,})/i)?.[1] ?? line;
  if (rng() < 0.25) {
    return { input: line, alive: false, ip: host, error: "connection refused: nothing is listening on that port" };
  }
  const e = EXITS[Math.floor(rng() * EXITS.length)];
  return {
    input: line,
    alive: true,
    ip: host,
    protocols: rng() < 0.5 ? ["http", "https"] : ["socks5"],
    latency_ms: Math.round(e.ms * (0.7 + rng() * 0.8)),
    anonymity: ["elite", "anonymous", "transparent"][Math.floor(rng() * 3)],
    country_code: e.cc,
    country: e.country,
    city: e.city,
    asn_org: e.asn_org,
    exit_ip: rng() < 0.3 ? e.ip : host,
  };
}

/* The pretend time zone match. The preview changes no clock: it plays the
   answers of src-tauri/src/timezone.rs and says which zone its pretend clock
   shows, so the leak check's time zone line can be seen matched. */
let demoMatching = false;

export function demoZoneStatus(): ZoneStatus {
  const exitZone = demo?.health?.ok ? (demo.health.timezone ?? null) : null;
  // Like the real one: a clock already on the exit's zone is left as it is,
  // so there is nothing matched to say.
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const matched = demoMatching && !!exitZone && exitZone !== local;
  return {
    supported: !isMobile(),
    matching: demoMatching,
    matched: matched ? "Pretend Standard Time" : null,
    matched_at_ms: matched ? (demo?.startedAt ?? null) : null,
    automatic: true,
    problem: null,
    preview_clock: matched ? exitZone : null,
  };
}

export async function demoZoneSetMatching(on: boolean): Promise<ZoneStatus> {
  await pretendWait(300);
  demoMatching = on;
  return demoZoneStatus();
}

export async function demoZoneMatchAgain(): Promise<ZoneStatus> {
  await pretendWait(300);
  return demoZoneStatus();
}

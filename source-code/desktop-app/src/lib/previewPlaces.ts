/* BROWSER PREVIEW ONLY. A pretend library, so the places can be looked at (and
   screenshotted) without the desktop app: the same commands as
   src-tauri/src/places.rs, kept in memory for the page's life. Loaded only
   when the window is not Tauri (lib/tauri.ts). It reads no targeting out of
   a line (the Rust reader does that in the app), and never pretends to keep
   anything on disk. */

import { lineId as idOf } from "./adding";
import type { CheckResult, Row } from "./checker";
import { lineParts, maskLine } from "./connect";
import { cleanDate, MAX_NOTE, type Details, type GroupInput, type LibraryView, type MemberView, type Place, type PlacesStart, type ProxyView, type Rule, type Usage, type Verdict } from "./places";
import { onWho, who, type Who } from "./previewWho";
import type { WindowStorage } from "./windowStorage";

type Kept = { id: string; line: string; name?: string; addedAt: number; lastUsedAt: number; uses: number; last?: Verdict; expires?: string; note?: string; usage?: Usage };
type KeptGroup = { id: string; name: string; lines: string[]; rule: Rule; n?: number; addedAt: number; lastUsedAt: number; uses: number; expires?: string; note?: string; usage?: Usage };

type Lib = { proxies: Kept[]; groups: KeptGroup[]; picked: Place | null; moved: boolean };
const none = (): Lib => ({ proxies: [], groups: [], picked: null, moved: false });
/* One library for someone with the samples, one for someone on their first start (previewWho.ts). */
const libs: Record<Who, Lib> = { samples: none(), fresh: none() };
onWho((_, after) => {
  if (after === "fresh") libs.fresh = none();
});
/** The library of whoever is looking. */
const lib: Lib = {
  get proxies() {
    return libs[who()].proxies;
  },
  set proxies(v) {
    libs[who()].proxies = v;
  },
  get groups() {
    return libs[who()].groups;
  },
  set groups(v) {
    libs[who()].groups = v;
  },
  get picked() {
    return libs[who()].picked;
  },
  set picked(v) {
    libs[who()].picked = v;
  },
  get moved() {
    return libs[who()].moved;
  },
  set moved(v) {
    libs[who()].moved = v;
  },
};
let groupSeq = 0;
/** What the paste field's checks found, kept a while like the app keeps them
    (src-tauri/src/places.rs, `checked`), so a line saved right after shows it. */
const checked = new Map<string, Verdict>();

function verdictOf(r: CheckResult, at: number): Verdict {
  return {
    ok: r.alive,
    latencyMs: r.latency_ms ?? undefined,
    cc: r.country_code?.toLowerCase(),
    place: [r.city, r.country].filter(Boolean).join(", ") || undefined,
    exitIp: r.exit_ip ?? undefined,
    anonymity: r.anonymity ?? undefined,
    at,
  };
}

export function demoChecked(line: string, r: CheckResult): void {
  checked.set(line.trim(), verdictOf(r, Date.now()));
}

/** A pretend Checker run's row, kept the same way (the app: check.rs, remember_row). */
export function demoCheckedRow(r: Row): void {
  checked.set(r.raw.trim(), {
    ok: r.status === "working",
    latencyMs: r.latency ?? undefined,
    cc: r.cc?.toLowerCase(),
    place: [r.city, r.country].filter(Boolean).join(", ") || undefined,
    exitIp: r.exitIp,
    anonymity: r.anonymity?.toLowerCase(),
    at: Date.now(),
  });
}

const readable = (line: string) => /^(?:\w+:\/\/)?(?:[^@\s]+@)?[^:\s@]+:\d{1,5}(?::[^:\s]+:.+)?$/.test(line.trim());
const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, 60).trim();

/** One saved proxy as a screen sees it. */
function shownProxy(p: (typeof lib.proxies)[number]): ProxyView {
  // As the library shows a line it cannot read: a row that can be removed.
  const parts = readable(p.line) ? lineParts(p.line) : { address: "a line that cannot be read", user: undefined, scheme: undefined };
  return {
    id: p.id,
    name: p.name,
    address: parts.address,
    user: parts.user,
    scheme: parts.scheme,
    addedAt: p.addedAt,
    lastUsedAt: p.lastUsedAt,
    uses: p.uses,
    last: p.last,
    expires: p.expires,
    note: p.note,
    usage: p.usage,
  };
}

function view(): LibraryView {
  return {
    proxies: lib.proxies.map(shownProxy),
    groups: lib.groups.map((g) => ({
      id: g.id,
      name: g.name,
      size: g.lines.length,
      rule: g.rule,
      n: g.n,
      addedAt: g.addedAt,
      lastUsedAt: g.lastUsedAt,
      uses: g.uses,
      summary: { shared: {}, sessions: 0 },
      expires: g.expires,
      note: g.note,
      usage: g.usage,
    })),
    picked: lib.picked,
  };
}

export function demoPlacesGet(): PlacesStart {
  return { view: view(), movedFromWindow: lib.moved };
}

const RULES: readonly Rule[] = ["on_failure", "every_minutes", "every_connection", "every_n", "random"];

/** The window's old storage, once: roughly what the library does, enough to look at. */
export function demoPlacesMove(old: WindowStorage): LibraryView {
  if (lib.moved) return view();
  lib.moved = true;
  for (const p of old.saved as Kept[]) {
    const line = p.line.trim();
    if (!lib.proxies.some((q) => q.line === line)) lib.proxies.push({ ...p, id: idOf(line), line });
  }
  for (const l of old.lists as (Omit<KeptGroup, "rule" | "lines"> & { rule: string; lines: unknown[] })[]) {
    const lines = l.lines.filter((x): x is string => typeof x === "string" && x.trim() !== "");
    const rule = RULES.find((r) => r === l.rule) ?? "on_failure";
    if (lines.length) lib.groups.push({ ...l, name: l.name || "My group", lines, rule });
  }
  const t = old.target as { kind: string; line?: string; id?: string } | null;
  if (t?.kind === "fixed" && t.line) lib.picked = { kind: "proxy", id: demoPlacesAdd([t.line]).ids[0] };
  else if (t?.kind === "list" && t.id) lib.picked = { kind: "group", id: t.id };
  return view();
}

export function demoPlacesAdd(lines: string[]): { view: LibraryView; ids: string[] } {
  const now = Date.now();
  const ids: string[] = [];
  const fresh: Kept[] = [];
  const known = new Set(lib.proxies.map((p) => p.id));
  for (const raw of [...new Set(lines.map((l) => l.trim()).filter(Boolean))]) {
    if (!readable(raw)) continue;
    const id = idOf(raw);
    if (!known.has(id)) {
      known.add(id);
      fresh.push({ id, line: raw, addedAt: now, lastUsedAt: 0, uses: 0, last: checked.get(raw) });
    }
    ids.push(id);
  }
  lib.proxies.unshift(...fresh);
  return { view: view(), ids };
}

export function demoPlacesRename(id: string, name: string): LibraryView {
  const p = lib.proxies.find((x) => x.id === id);
  if (p) p.name = cleanName(name) || undefined;
  return view();
}

export function demoPlacesNameEach(ids: string[], names: string[]): LibraryView {
  ids.forEach((id, i) => {
    const p = lib.proxies.find((x) => x.id === id);
    if (p) p.name = cleanName(names[i] ?? "") || undefined;
  });
  return view();
}

/* Name, last day and note, as the library says them (library.rs, describe_proxies): a field left
   out stays, an empty one goes, a date that is not a day changes nothing and says why. */
function described(details: Details): { name?: string | null; expires?: string | null; note?: string | null } {
  const field = <T,>(v: string | undefined, clean: (s: string) => T | null) => (v === undefined ? undefined : v.trim() === "" ? null : clean(v));
  const expires = field(details.expires, (s) => {
    const day = cleanDate(s);
    if (!day) throw new Error(`"${s.trim()}" is not a day: write it like 2026-11-14`);
    return day;
  });
  return {
    name: field(details.name, (s) => cleanName(s) || null),
    expires,
    note: field(details.note, (s) => s.replace(/\r\n?/g, "\n").trim().slice(0, MAX_NOTE).trimEnd() || null),
  };
}

export function demoPlacesDescribe(ids: string[], details: Details): LibraryView {
  const d = described(details);
  for (const p of lib.proxies.filter((x) => ids.includes(x.id))) {
    if (d.name !== undefined) p.name = d.name ?? undefined;
    if (d.expires !== undefined) p.expires = d.expires ?? undefined;
    if (d.note !== undefined) p.note = d.note ?? undefined;
  }
  return view();
}

export function demoPlacesGroupDescribe(id: string, details: Details): LibraryView {
  const d = described(details);
  const g = lib.groups.find((x) => x.id === id);
  if (g) {
    if (d.name) g.name = d.name;
    if (d.expires !== undefined) g.expires = d.expires ?? undefined;
    if (d.note !== undefined) g.note = d.note ?? undefined;
  }
  return view();
}

export function demoPlacesForget(id: string): LibraryView {
  lib.proxies = lib.proxies.filter((p) => p.id !== id);
  if (lib.picked?.kind === "proxy" && lib.picked.id === id) lib.picked = null;
  return view();
}

/** A list as a provider hands it out, for someone trying how adding goes ("#copied=1000", lib/tauri.ts). */
export const demoCopied = (n: number): string =>
  Array.from({ length: Math.min(n, 10_000) }, (_, i) => `gate.example.com:${10000 + i}:user${i + 1}:pass${i + 1}`).join("\n");

export function demoPlacesForgetMany(ids: string[]): LibraryView {
  const going = new Set(ids);
  lib.proxies = lib.proxies.filter((p) => !going.has(p.id));
  if (lib.picked?.kind === "proxy" && going.has(lib.picked.id)) lib.picked = null;
  return view();
}

export function demoPlacesPick(place: Place | null): LibraryView {
  lib.picked = place;
  return view();
}

export function demoPlacesGroupSave(input: GroupInput): { view: LibraryView; ids: string[] } {
  const lines = [...new Set(input.lines.map((l) => l.trim()).filter(Boolean))].filter(readable);
  // No lines at all is a group to fill later; lines of which none can be read are refused (library.rs save_group).
  if (!lines.length && input.lines.some((l) => l.trim())) throw new Error("none of the lines can be read as a proxy");
  const n = input.rule === "every_minutes" || input.rule === "every_n" ? Math.max(1, input.n ?? 10) : undefined;
  const existing = input.id ? lib.groups.find((g) => g.id === input.id) : undefined;
  if (existing) {
    Object.assign(existing, { name: cleanName(input.name) || existing.name, lines, rule: input.rule, n });
    return { view: view(), ids: [existing.id] };
  }
  const id = `g${Date.now().toString(36)}${(groupSeq++).toString(36)}`;
  lib.groups.unshift({ id, name: cleanName(input.name) || "My group", lines, rule: input.rule, n, addedAt: Date.now(), lastUsedAt: 0, uses: 0 });
  return { view: view(), ids: [id] };
}

export function demoPlacesGroupForget(id: string): LibraryView {
  lib.groups = lib.groups.filter((g) => g.id !== id);
  if (lib.picked?.kind === "group" && lib.picked.id === id) lib.picked = null;
  return view();
}

export function demoPlacesGroupLines(id: string): string[] {
  const g = lib.groups.find((x) => x.id === id);
  if (!g) throw new Error("that group is not here any more");
  return [...g.lines];
}

export function demoPlacesGroupMembers(id: string, from: number, count: number): MemberView[] {
  return demoPlacesGroupLines(id)
    .slice(from, from + count)
    .map((line, i) => ({ index: from + i, ...lineParts(line) }));
}

export function demoPlacesProxyLine(id: string): string {
  const p = lib.proxies.find((x) => x.id === id);
  if (!p) throw new Error("that proxy is not saved here any more");
  return p.line;
}

export async function demoPlacesCheck(id: string): Promise<ProxyView> {
  const { demoCheckLine } = await import("./previewConnect");
  const p = lib.proxies.find((x) => x.id === id);
  if (!p) throw new Error("that proxy is not saved here any more");
  p.last = verdictOf(await demoCheckLine(p.line), Date.now());
  return shownProxy(p);
}

/** A saved proxy's line as it was saved, for the pretend relay to come out where
    the pretend check placed it (previewConnect.ts); never shown. */
export function demoProxyLine(id: string): string | null {
  return lib.proxies.find((x) => x.id === id)?.line ?? null;
}

/** Where a saved proxy's last pretend check found it, for the pretend relay to come out there too. */
export function demoFoundAt(id: string): { ip: string; cc: string; place: string; ms: number } | null {
  const p = lib.proxies.find((x) => x.id === id);
  if (!p?.last?.ok || !p.last.cc || !p.last.place) return null;
  return { ip: p.last.exitIp ?? lineParts(p.line).address.replace(/:\d+$/, ""), cc: p.last.cc, place: p.last.place, ms: p.last.latencyMs ?? 90 };
}

/** Whether a saved proxy's last pretend check got no answer: connecting through it fails too (previewConnect.ts). */
export function demoNotAnswering(id: string): boolean {
  return lib.proxies.find((x) => x.id === id)?.last?.ok === false;
}

/** The pretend relay's side: what a place dials, masked, and a use counted. */
export function demoPlaceForRelay(place: Place): { lines: string[]; rule?: Rule; n?: number } | null {
  const now = Date.now();
  if (place.kind === "proxy") {
    const p = lib.proxies.find((x) => x.id === place.id);
    if (!p) return null;
    p.uses += 1;
    p.lastUsedAt = now;
    lib.picked = place;
    return { lines: [maskLine(p.line)] };
  }
  if (place.kind === "group") {
    const g = lib.groups.find((x) => x.id === place.id);
    if (!g) return null;
    g.uses += 1;
    g.lastUsedAt = now;
    lib.picked = place;
    return { lines: g.lines.map(maskLine), rule: g.rule, n: g.n };
  }
  lib.picked = place;
  return { lines: [] };
}

/* `?demo=connect`'s single proxies (2026-11-30): six with a last check each, so the Dashboard's
   cards and its switcher show a list like a real one. RFC 5737 addresses, nothing real. */
const SAMPLE_PROXIES: { line: string; name: string; cc: string; place: string; ms: number | null; uses: number; mb: number }[] = [
  { line: "user:pass@203.0.113.50:1080", name: "Frankfurt home", cc: "de", place: "Frankfurt, Germany", ms: 48, uses: 6, mb: 1_870 },
  { line: "user:pass@198.51.100.61:8080", name: "London", cc: "gb", place: "London, United Kingdom", ms: 92, uses: 3, mb: 642 },
  { line: "user:pass@203.0.113.91:8000", name: "Paris shop", cc: "fr", place: "Paris, France", ms: 64, uses: 2, mb: 318 },
  { line: "user:pass@192.0.2.140:3128", name: "New York", cc: "us", place: "New York, United States", ms: 131, uses: 1, mb: 46 },
  { line: "user:pass@198.51.100.200:8080", name: "Tokyo", cc: "jp", place: "Tokyo, Japan", ms: 268, uses: 0, mb: 0 },
  { line: "user:pass@192.0.2.33:8080", name: "Old Madrid", cc: "es", place: "Madrid, Spain", ms: null, uses: 0, mb: 0 },
];

/** A sample's data used: `mb` down and about a ninth of it up, as browsing goes. */
const sampleUsage = (mb: number): Usage | undefined =>
  mb ? { up: Math.round((mb * 1_048_576) / 9), down: Math.round(mb * 1_048_576) } : undefined;

/** More proxies for a group, as the app adds them (library.rs add_to_group): readable ones only, none it has. */
export function demoPlacesGroupAdd(id: string, lines: string[], ids: string[]): { view: LibraryView; added: number } {
  const g = lib.groups.find((x) => x.id === id);
  if (!g) throw new Error("that group is not here any more");
  const more = [...lines, ...ids.map((p) => lib.proxies.find((x) => x.id === p)?.line).filter((l): l is string => !!l)];
  const fresh = [...new Set(more.map((l) => l.trim()).filter(Boolean))].filter(readable);
  if (!fresh.length) throw new Error(more.some((l) => l.trim()) ? "none of the lines can be read as a proxy" : "there was nothing to add");
  const had = new Set(g.lines);
  const added = fresh.filter((l) => !had.has(l));
  g.lines.push(...added);
  return { view: view(), added: added.length };
}

/** A new group out of saved proxies, as the app makes it (src-tauri/src/places.rs places_group_from). */
export function demoPlacesGroupFrom(ids: string[], name: string): { view: LibraryView; ids: string[] } {
  const lines = ids.map((id) => lib.proxies.find((p) => p.id === id)?.line).filter((l): l is string => !!l);
  if (!lines.length) throw new Error("none of those proxies is saved any more");
  return demoPlacesGroupSave({ name, lines, rule: "on_failure" });
}

/** A place's name as the window shows it: a proxy's name or its address, a group's name (the preview's tests). */
export function demoPlaceName(place: Place): string | null {
  if (place.kind === "group") return lib.groups.find((g) => g.id === place.id)?.name ?? null;
  const p = lib.proxies.find((x) => x.id === place.id);
  return p ? (p.name ?? lineParts(p.line).address) : null;
}

/** What went through a place while connected, as the app counts it (src-tauri/src/connect.rs, credit_usage). */
export function demoCreditUsage(place: Place, up: number, down: number): void {
  if (up <= 0 && down <= 0) return;
  const kept = place.kind === "proxy" ? lib.proxies.find((p) => p.id === place.id) : lib.groups.find((g) => g.id === place.id);
  if (!kept) return;
  kept.usage = { up: (kept.usage?.up ?? 0) + up, down: (kept.usage?.down ?? 0) + down };
}

function demoSampleProxies(): void {
  const now = Date.now();
  SAMPLE_PROXIES.forEach((s, i) => {
    const id = idOf(s.line);
    if (lib.proxies.some((p) => p.id === id)) return;
    const last: Verdict =
      s.ms === null
        ? { ok: false, cc: s.cc, place: s.place, says: "Not answering", tone: "bad", at: now - 600_000 }
        : { ok: true, latencyMs: s.ms, cc: s.cc, place: s.place, at: now - 600_000, way: s.line.endsWith(":1080") ? "socks5" : "http" };
    lib.proxies.push({
      id,
      line: s.line,
      name: s.name,
      addedAt: now - (i + 1) * 86_400_000,
      lastUsedAt: s.uses ? now - (i + 1) * 3_600_000 : 0,
      uses: s.uses,
      last,
      usage: sampleUsage(s.mb),
    });
  });
}

/** `?demo=connect`'s group, made once: three example proxies (RFC 5737), with the single ones above. */
export function demoSampleGroup(): Place {
  const found = lib.groups.find((g) => g.name === "Streaming");
  if (found) return { kind: "group", id: found.id };
  demoSampleProxies();
  const { ids } = demoPlacesGroupSave({
    name: "Streaming",
    lines: ["user:pass@203.0.113.24:8080", "user:pass@198.51.100.24:8080", "user:pass@192.0.2.77:8080"],
    rule: "on_failure",
  });
  const made = lib.groups.find((g) => g.id === ids[0]);
  if (made) made.usage = sampleUsage(2_460);
  return { kind: "group", id: ids[0] };
}

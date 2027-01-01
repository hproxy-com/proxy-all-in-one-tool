/* Adding proxies, one or ten thousand (components/connect/AddScreen.tsx): what is in the box, then how the test of what
   was kept goes, in numbers and words. Plain functions, so the words can be tested without a window.

   Three steps, and one big button that always does the next one: paste, add, connect. Nothing is asked on the way:
   what a list is called, until when it lasts and which of it does not work are said in the list afterwards. */

import { readList } from "./checker";
import { spacedN } from "./connect";
import { lastCheckWords, MAX_PROXIES, type ProxyView, type Verdict } from "./places";

/** A saved proxy's id, as the library gives it to a line (hproxy-places, `proxy_id`): FNV-1a over the trimmed line's
    UTF-16 units, in base 36. So the box can say which lines are in the list already. */
export function lineId(line: string): string {
  let h = 2166136261;
  const t = line.trim();
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export type Box = {
  /** The proxies in it, once each, as they were pasted. */
  lines: string[];
  /** How many of them are not in the list yet. */
  fresh: number;
  logins: number;
  /** Lines that repeat one above them. */
  twice: number;
  /** Lines that are no proxy, with the reason. */
  unread: { line: string; reason: string }[];
};

/** The text read last: one paste asks for the same text several times, and ten thousand lines take a moment. */
let read: { text: string; ids: string[]; box: Omit<Box, "fresh"> } | null = null;

function readText(text: string): NonNullable<typeof read> {
  if (read?.text === text) return read;
  const list = readList(text);
  const lines: string[] = [];
  const ids = new Set<string>();
  let logins = 0;
  for (const r of list.rows) {
    const id = lineId(r.raw);
    if (ids.has(id)) continue;
    ids.add(id);
    lines.push(r.raw);
    if (r.auth) logins += 1;
  }
  read = { text, ids: [...ids], box: { lines, logins, twice: list.rows.length - lines.length, unread: list.unread } };
  return read;
}

/** What is in the box. `saved`: the ids in the list already. */
export function readBox(text: string, saved: ReadonlySet<string> = new Set()): Box {
  const { ids, box } = readText(text);
  return { ...box, fresh: ids.reduce((n, id) => (saved.has(id) ? n : n + 1), 0) };
}

const proxies = (n: number) => `${spacedN(n)} ${n === 1 ? "proxy" : "proxies"}`;

/** The list holds all it can, and what is in the box is new: something has to go first. */
export const isFull = (box: Box, room: number) => box.fresh > 0 && room <= 0;

/** The big button over a box: the next thing to do with what is in it. `room`: how many more the list holds. */
export function boxButton(box: Box, room: number): string {
  const n = box.lines.length;
  if (!n) return "Paste what I copied";
  if (isFull(box, room)) return "Make room in my list";
  if (n === 1) return "Connect";
  if (!box.fresh) return `Test all ${spacedN(n)} again`;
  return `Add ${proxies(Math.min(box.fresh, room))}`;
}

/** What else there is to say about a box, each a few words. */
export function boxFacts(box: Box, room: number): string[] {
  const n = box.lines.length;
  const have = n - box.fresh;
  const facts: string[] = [];
  if (n > 1 && box.logins) facts.push(box.logins === n ? "All with a login" : `${spacedN(box.logins)} with a login`);
  if (n === 1) facts.push(box.logins ? "With a login" : "No login");
  if (box.twice) facts.push(`${spacedN(box.twice)} pasted twice, kept once`);
  if (have) facts.push(have === n ? (n === 1 ? "In your list already" : "All in your list already") : `${spacedN(have)} in your list already`);
  if (box.fresh > room) facts.push(room > 0 ? `Room for ${spacedN(room)} more` : `Your list is full: ${spacedN(MAX_PROXIES)}`);
  return facts;
}

/** The lines an add takes: all of them, the new ones only as far as there is room. */
export function linesToKeep(box: Box, saved: ReadonlySet<string>, room: number): string[] {
  let left = room;
  return box.lines.filter((l) => saved.has(lineId(l)) || left-- > 0);
}

/** A list kept just now: which ones, and since when their test runs. */
export type Batch = { ids: string[]; at: number };

export type BatchCount = {
  n: number;
  works: number;
  fails: number;
  /** The ids of the ones that fail. */
  dead: string[];
  /** The ids of the ones without an answer yet, and how many. */
  waiting: string[];
  left: number;
  done: boolean;
  /** The test is under way: else the ones left wait for someone to go on with it. */
  going: boolean;
  /** The fastest that works so far. */
  fastest: ProxyView | null;
  /** Where they come out, the country with the most first. */
  countries: { cc: string; n: number }[];
  /** Why the others fail, the most common reason first. */
  reasons: { why: string; n: number }[];
};

/** Its answer since the batch went in, when it has one. */
const answer = (p: ProxyView, since: number): Verdict | undefined => (p.last && p.last.at >= since ? p.last : undefined);
/** A connection through it carries: what its row will say. */
const carries = (v: Verdict) => v.ok && v.tone !== "bad";

const most = <K extends string>(counts: Map<string, number>, key: K) =>
  [...counts.entries()].map(([k, n]) => ({ [key]: k, n }) as { [P in K]: string } & { n: number }).sort((a, b) => b.n - a.n);

/** How the test of a batch stands; `testing`: one is running. One taken out of the list meanwhile no longer counts. */
export function countBatch(batch: Batch, list: readonly ProxyView[], testing = true): BatchCount {
  const ids = new Set(batch.ids);
  let n = 0;
  let works = 0;
  const dead: string[] = [];
  const waiting: string[] = [];
  let fastest: ProxyView | null = null;
  const countries = new Map<string, number>();
  const reasons = new Map<string, number>();
  for (const p of list) {
    if (!ids.has(p.id)) continue;
    n += 1;
    const v = answer(p, batch.at);
    if (!v) {
      waiting.push(p.id);
      continue;
    }
    if (carries(v)) {
      works += 1;
      if (v.cc) countries.set(v.cc, (countries.get(v.cc) ?? 0) + 1);
      if (!fastest || (v.latencyMs ?? Infinity) < (fastest.last?.latencyMs ?? Infinity)) fastest = p;
    } else {
      dead.push(p.id);
      const why = lastCheckWords(v)?.text ?? "Not answering";
      reasons.set(why, (reasons.get(why) ?? 0) + 1);
    }
  }
  const left = waiting.length;
  return { n, works, fails: dead.length, dead, waiting, left, done: left === 0, going: testing && left > 0, fastest, countries: most(countries, "cc"), reasons: most(reasons, "why") };
}

/** The batch as its list shows it: the newest answers on top, so the progress is in sight, then the ones that wait. */
export function batchRows(batch: Batch, list: readonly ProxyView[], max: number): { p: ProxyView; waits: boolean }[] {
  const ids = new Set(batch.ids);
  const answered: ProxyView[] = [];
  const waiting: ProxyView[] = [];
  for (const p of list) if (ids.has(p.id)) (answer(p, batch.at) ? answered : waiting).push(p);
  answered.sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0));
  return [...answered.slice(0, max).map((p) => ({ p, waits: false })), ...waiting.slice(0, Math.max(0, max - answered.length)).map((p) => ({ p, waits: true }))];
}

/** Over the test: how many work. */
export function batchTitle(c: BatchCount): string {
  if (!c.works && !c.done) return `${proxies(c.n)} added`;
  if (!c.works) return c.n === 1 ? "It doesn't work right now" : "None of them works right now";
  if (c.done && !c.fails) return c.n === 1 ? "It works" : `All ${spacedN(c.n)} work`;
  return `${spacedN(c.works)} ${c.works === 1 ? "works" : "work"}`;
}

/** Under it: what did not answer, what is still to come, where they come out. */
export function batchWords(c: BatchCount): string {
  if (!c.works && !c.fails) return !c.going ? "Not tested yet" : c.n === 1 ? "Testing it now" : "Testing them now";
  const parts: string[] = [];
  if (c.fails) parts.push(`${spacedN(c.fails)} ${c.fails === 1 ? "doesn't" : "don't"}`);
  if (c.left) parts.push(`${spacedN(c.left)} ${c.going ? "to go" : "not tested"}`);
  if (c.countries.length) parts.push(c.countries.length === 1 ? "in 1 country" : `in ${c.countries.length} countries`);
  return parts.join(" · ");
}

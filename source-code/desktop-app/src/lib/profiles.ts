import { ROUND } from "./picks";
import type { Settings } from "./settings";

/* Profiles (since 2026-12-22, a part of the design round, lib/picks.ts "profiles"): your proxies and what happens while
   you are connected, kept apart for different uses, a hobby and a business say. One is in use at a time. Every saved
   proxy and group belongs to one profile; one that no profile names belongs to the first. A profile keeps its own
   "While connected" (which apps, the connection check, the kill switch, the time zone) and which sites use the proxy;
   the rest of Settings is the same in all of them. Removing a profile moves its proxies to another one: nothing is
   lost by it.

   Kept on this computer beside the window's other conveniences (localStorage); the browser preview keeps them per tab
   (sessionStorage), so each look of a first start begins with none. */

export type Profile = {
  id: string;
  name: string;
  /** Its own part of Settings (PROFILE_KEYS), put in place when it is chosen. */
  settings: Partial<Settings>;
  /** The place connected through last while it was in use, by its key (`p-<id>`, `g-<id>`). */
  last?: string;
};
export type Profiles = {
  list: Profile[];
  /** The one in use. */
  active: string;
  /** Which profile each place belongs to, by the place's key; a place not named here belongs to the first. */
  home: Record<string, string>;
  /** The preview has put its example profile in (connection.tsx). */
  seeded?: boolean;
};

/** What a profile keeps of its own. */
export const PROFILE_KEYS = ["wholeComputer", "connectProbeUrl", "killSwitch", "matchTimeZone", "routeMode", "routeSites"] as const satisfies readonly (keyof Settings)[];

/** A profile's own part of these settings. */
export const ownPart = (s: Settings): Partial<Settings> => Object.fromEntries(PROFILE_KEYS.map((k) => [k, s[k]])) as Partial<Settings>;

const KEY = "hproxy-profiles";
const FIRST: Profile = { id: "main", name: "Main", settings: {} };
const fresh = (): Profiles => ({ list: [FIRST], active: FIRST.id, home: {} });

function shelf(): Storage | null {
  try {
    return ROUND ? sessionStorage : localStorage;
  } catch {
    return null;
  }
}

function load(): Profiles {
  try {
    const v = JSON.parse(shelf()?.getItem(KEY) ?? "null") as Partial<Profiles> | null;
    if (!v || !Array.isArray(v.list) || !v.list.length) return fresh();
    const list = v.list.filter((p): p is Profile => !!p && typeof p.id === "string" && typeof p.name === "string").map((p) => ({ ...p, settings: p.settings ?? {} }));
    if (!list.length) return fresh();
    const active = list.some((p) => p.id === v.active) ? (v.active as string) : list[0].id;
    return { list, active, home: v.home && typeof v.home === "object" ? v.home : {}, seeded: !!v.seeded };
  } catch {
    return fresh();
  }
}

let state: Profiles = typeof window === "undefined" ? fresh() : load();
const listeners = new Set<() => void>();
function set(next: Profiles) {
  state = next;
  try {
    shelf()?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* a full or private storage: it stays for this run */
  }
  listeners.forEach((l) => l());
}

/** A name no other profile has: "New profile", "New profile 2" … */
function freeName(name: string, list: Profile[], except?: string): string {
  const base = name.trim().slice(0, 40) || "New profile";
  const taken = new Set(list.filter((p) => p.id !== except).map((p) => p.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const profiles = {
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  snapshot: (): Profiles => state,
  /** The profile a place belongs to. */
  of: (key: string, s: Profiles = state): string => s.home[key] ?? s.list[0].id,
  /** Put this profile in use. */
  use(id: string) {
    if (state.active !== id && state.list.some((p) => p.id === id)) set({ ...state, active: id });
  },
  /** A new profile, with these settings of its own, put in use at once unless `use` is false (Settings' list adds
      one beside the others). Its id. */
  create(name: string, settings: Partial<Settings>, use = true): string {
    const id = newId();
    set({ ...state, list: [...state.list, { id, name: freeName(name, state.list), settings }], active: use ? id : state.active });
    return id;
  },
  rename(id: string, name: string) {
    if (!name.trim()) return;
    set({ ...state, list: state.list.map((p) => (p.id === id ? { ...p, name: freeName(name, state.list, id) } : p)) });
  },
  /** Away with a profile; its places go to the first of the others, which a place that names no profile belongs to
      anyway. The last profile stays. */
  remove(id: string) {
    const left = state.list.filter((p) => p.id !== id);
    if (!left.length || left.length === state.list.length) return;
    const heir = left[0];
    const home: Record<string, string> = {};
    for (const [k, v] of Object.entries(state.home)) home[k] = v === id ? heir.id : v;
    set({ list: left, active: state.active === id ? heir.id : state.active, home, seeded: state.seeded });
  },
  /** These places belong to this profile from now on. */
  place(keys: string[], id: string) {
    if (!keys.length) return;
    set({ ...state, home: { ...state.home, ...Object.fromEntries(keys.map((k) => [k, id])) } });
  },
  /** A profile's own settings, as they are now (written only when they changed). */
  keep(id: string, settings: Partial<Settings>) {
    const p = state.list.find((x) => x.id === id);
    if (!p || JSON.stringify(p.settings) === JSON.stringify(settings)) return;
    set({ ...state, list: state.list.map((x) => (x.id === id ? { ...x, settings } : x)) });
  },
  /** The place last connected through in this profile. */
  remember(id: string, key: string) {
    const p = state.list.find((x) => x.id === id);
    if (!p || p.last === key) return;
    set({ ...state, list: state.list.map((x) => (x.id === id ? { ...x, last: key } : x)) });
  },
  /** The preview's example: a first profile named for the person and a second one for a business, with what is said. */
  seed(firstName: string, second: { name: string; settings: Partial<Settings>; places: string[] }) {
    if (state.seeded) return;
    const id = newId();
    const list = [{ ...state.list[0], name: firstName }, ...state.list.slice(1), { id, name: second.name, settings: second.settings }];
    set({ list, active: state.active, home: { ...state.home, ...Object.fromEntries(second.places.map((k) => [k, id])) }, seeded: true });
  },
  /** The account's copy (lib/profileSync.ts): its profiles, names and settings, in its order. What only this computer
      knows stays: which places belong where, the place last used, the profile in use (unless it is gone). A profile no
      longer in the copy goes here too, its places to the first one. */
  adopt(remote: { id: string; name: string; settings: Partial<Settings> }[]) {
    if (!remote.length) return;
    const byId = new Map(state.list.map((p) => [p.id, p]));
    const list: Profile[] = remote.map((r) => ({ ...byId.get(r.id), id: r.id, name: r.name, settings: r.settings }));
    const ids = new Set(list.map((p) => p.id));
    const heir = list[0].id;
    const home = Object.fromEntries(Object.entries(state.home).map(([k, v]) => [k, ids.has(v) ? v : heir]));
    set({ list, active: ids.has(state.active) ? state.active : heir, home, seeded: state.seeded });
  },
  /** Back to one profile (the preview's tests). */
  reset() {
    set(fresh());
  },
};

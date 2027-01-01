import { account } from "./account";
import { PROFILE_KEYS, profiles, type Profiles } from "./profiles";
import { DEFAULT_SETTINGS, type Settings } from "./settings";
import { accountProfilesGet, accountProfilesPut, type RemoteProfile } from "./tauri";

/* The profiles kept in the hproxy.com account too (2026-12-26), so they can be made and changed on the site
   (hproxy.com/dashboard/app). Signed in, the app reads the account's copy at start, when its window comes back and
   every few minutes, and writes its own a moment after a change; the last write wins. The first read after signing
   in keeps both sides: the account's profiles, and the ones of this computer it does not have. What travels is each
   profile's id, name and its own settings (PROFILE_KEYS); which proxy belongs to which profile stays here, and no
   proxy ever leaves. A change made on the site to the profile in use takes effect at once (`apply`). */

const READ_EVERY_MS = 3 * 60_000;
const WRITE_AFTER_MS = 1200;
/** The most profiles the account keeps. */
export const MOST = 20;

export type Travelling = { id: string; name: string; settings: Partial<Settings> };

/** What travels of a profile's settings: the app's own keys, in their order, nothing empty. */
export function travels(s: Partial<Settings> | Record<string, unknown> | undefined): Partial<Settings> {
  const out: Record<string, unknown> = {};
  for (const k of PROFILE_KEYS) {
    const v = (s as Record<string, unknown> | undefined)?.[k];
    if (v === undefined || v === null || v === "") continue;
    out[k] = v;
  }
  return out as Partial<Settings>;
}

/** A profile's settings whole: what the copy leaves out is the app's default (an emptied list of sites, say). */
export function whole(s: Partial<Settings>): Partial<Settings> {
  return Object.fromEntries(PROFILE_KEYS.map((k) => [k, s[k] ?? DEFAULT_SETTINGS[k]])) as Partial<Settings>;
}

export const travelling = (s: Profiles): Travelling[] => s.list.map((p) => ({ id: p.id, name: p.name, settings: travels(p.settings) }));
const fromRemote = (r: RemoteProfile[]): Travelling[] => r.map((p) => ({ id: p.id, name: p.name, settings: travels(p.settings) }));
const keyOf = (list: Travelling[]) => JSON.stringify(list);

/** The first read after signing in: the account's profiles, then this computer's that it does not have (by id, or by
    a name it has already), up to the most it keeps. */
export function merged(theirs: Travelling[], mine: Travelling[]): Travelling[] {
  const ids = new Set(theirs.map((p) => p.id));
  const names = new Set(theirs.map((p) => p.name.toLowerCase()));
  return [...theirs, ...mine.filter((p) => !ids.has(p.id) && !names.has(p.name.toLowerCase()))].slice(0, MOST);
}

/** The account's list as last read or written ("" until the first read since signing in): what decides whether a
    read brings anything new. */
let seen = "";
/** This app's list and profile in use as last written or taken: what decides whether there is anything to write. */
let sent = "";
let writing: ReturnType<typeof setTimeout> | null = null;
let reading = false;
const stateKey = (s: Profiles) => JSON.stringify({ p: travelling(s), a: s.active });

async function write(): Promise<void> {
  writing = null;
  const s = profiles.snapshot();
  const k = stateKey(s);
  if (k === sent) return;
  try {
    await accountProfilesPut({ profiles: travelling(s), active: s.active });
    sent = k;
    seen = keyOf(travelling(s));
  } catch {
    /* Offline or refused: the next change or the next read tries again. */
  }
}

async function read(apply: (s: Partial<Settings>) => void): Promise<void> {
  // A change of ours on its way wins over what the account had before it.
  if (writing || reading) return;
  reading = true;
  try {
    const remote = await accountProfilesGet();
    if (!remote) return;
    const first = !seen;
    const theirsAsKept = fromRemote(remote.profiles ?? []);
    if (!theirsAsKept.length) {
      sent = "";
      await write();
      return;
    }
    if (!first && keyOf(theirsAsKept) === seen) return;
    const mine = travelling(profiles.snapshot());
    const theirs = first ? merged(theirsAsKept, mine) : theirsAsKept;
    seen = keyOf(theirsAsKept);
    if (keyOf(theirs) !== keyOf(mine)) {
      const before = profiles.snapshot();
      const was = before.list.find((p) => p.id === before.active);
      profiles.adopt(theirs.map((p) => ({ ...p, settings: whole(p.settings) })));
      const now = profiles.snapshot();
      const inUse = now.list.find((p) => p.id === now.active);
      if (inUse && (inUse.id !== was?.id || JSON.stringify(inUse.settings) !== JSON.stringify(was?.settings))) apply(inUse.settings);
    }
    // Taken: nothing to write back, but what the first read joined from this computer goes to the account too.
    sent = first && keyOf(theirs) !== seen ? "" : stateKey(profiles.snapshot());
    if (!sent) await write();
  } catch {
    /* Offline: the next read. */
  } finally {
    reading = false;
  }
}

/** Keep the profiles and the account's copy alike while someone is signed in; returns the stop. */
export function startProfileSync(apply: (s: Partial<Settings>) => void): () => void {
  const signedIn = () => account.snapshot().signedIn;
  const stopProfiles = profiles.subscribe(() => {
    if (!signedIn() || reading) return;
    if (stateKey(profiles.snapshot()) === sent) return;
    if (writing) clearTimeout(writing);
    writing = setTimeout(() => void write(), WRITE_AFTER_MS);
  });
  let wasIn = signedIn();
  const stopAccount = account.subscribe(() => {
    const isIn = signedIn();
    if (isIn && !wasIn) {
      seen = "";
      sent = "";
      void read(apply);
    }
    wasIn = isIn;
  });
  if (wasIn) void read(apply);
  const tick = setInterval(() => signedIn() && void read(apply), READ_EVERY_MS);
  const back = () => document.visibilityState === "visible" && signedIn() && void read(apply);
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  return () => {
    stopProfiles();
    stopAccount();
    clearInterval(tick);
    document.removeEventListener("visibilitychange", back);
    window.removeEventListener("focus", back);
  };
}

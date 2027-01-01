/* The window's copy of the places: the view the app hands over (the shapes in
   lib/places.ts; src-tauri/src/places.rs keeps the places themselves), kept
   fresh, and changed only by asking the app. Every change answers with the
   view after it, so the window never works out a change on its own.

   No React in here: a screen reads the store with useSyncExternalStore
   (components/connect/connection.tsx, usePlaces). Tests make their own store
   over a pretend app (placesStore.test.ts). */

import { EMPTY_LIBRARY, type Details, type GroupInput, type LibraryView, type Place, type ProxyView, type Verdict } from "./places";
import {
  placesAdd,
  placesCheck,
  placesDescribe,
  placesForget,
  placesForgetMany,
  placesGet,
  placesGroupDescribe,
  placesGroupForget,
  placesGroupSave,
  placesGroupFrom,
  placesGroupAdd,
  placesMoveFromWindow,
  placesNameEach,
  placesPick,
  placesRename,
} from "./tauri";
import { readWindowStorage, type WindowStorage } from "./windowStorage";

export type PlacesSnapshot = {
  view: LibraryView;
  /** The app has answered at least once: an empty view is really empty. */
  ready: boolean;
  /** What the app had to say about the library (read from the copy before
      the last save, set aside, not saved), in its words. */
  notice: string | null;
};

/** What the store asks of the app: lib/tauri.ts in the app, a pretend one in tests. */
export type PlacesBridge = {
  get: typeof placesGet;
  move: typeof placesMoveFromWindow;
  add: typeof placesAdd;
  rename: typeof placesRename;
  nameEach: typeof placesNameEach;
  describe: typeof placesDescribe;
  describeGroup: typeof placesGroupDescribe;
  forget: typeof placesForget;
  forgetMany: typeof placesForgetMany;
  pick: typeof placesPick;
  saveGroup: typeof placesGroupSave;
  groupFrom: typeof placesGroupFrom;
  groupAdd: typeof placesGroupAdd;
  forgetGroup: typeof placesGroupForget;
  check: typeof placesCheck;
};

export type PlacesStore = ReturnType<typeof createPlacesStore>;

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function createPlacesStore(app: PlacesBridge, readOld: () => WindowStorage) {
  let snap: PlacesSnapshot = { view: EMPTY_LIBRARY, ready: false, notice: null };
  const listeners = new Set<() => void>();
  let starting: Promise<void> | null = null;
  /* Every view carries the number of the question it answers. Questions are
     answered in the order they were asked, but should one come back late,
     a view older than the one on screen is never shown over it. */
  let asked = 0;
  let shown = 0;

  const set = (next: Partial<PlacesSnapshot>) => {
    snap = { ...snap, ...next };
    for (const fn of listeners) fn();
  };

  /** Ask the app, and show the view its answer carries. */
  async function ask<T>(question: Promise<T>, viewOf: (answer: T) => LibraryView): Promise<T> {
    const n = ++asked;
    const answer = await question;
    if (n > shown) {
      shown = n;
      set({ view: viewOf(answer), ready: true });
    }
    return answer;
  }
  const same = (v: LibraryView) => v;

  /** What checks found and the view does not show yet, by proxy. */
  const landing = new Map<string, Verdict | undefined>();
  /** Show what the checks found since the last time, all in one change. */
  const land = () => {
    if (!landing.size) return;
    const found = new Map(landing);
    landing.clear();
    const proxies = snap.view.proxies.map((p) => (found.has(p.id) ? { ...p, last: found.get(p.id) } : p));
    set({ view: { ...snap.view, proxies } });
  };

  return {
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    snapshot(): PlacesSnapshot {
      return snap;
    },

    /** Read the places, once. The first start with the library moves the
        window's old storage in; should that fail, the next start tries again
        (the app marks it moved only when it was). */
    start(): Promise<void> {
      starting ??= (async () => {
        try {
          const first = await ask(app.get(), (s) => s.view);
          set({ notice: first.notice ?? null });
          if (!first.movedFromWindow) await ask(app.move(readOld()), same);
        } catch (e) {
          starting = null;
          set({ ready: true, notice: `Your places could not be read: ${words(e)}` });
        }
      })();
      return starting;
    },

    /** Read the places again: after the tray connected, or a probe changed a row. */
    async refresh(): Promise<void> {
      await ask(app.get(), (s) => s.view);
    },

    /** Save lines as proxies; the ids of the ones saved now, in the order given. */
    async add(lines: string[]): Promise<string[]> {
      return (await ask(app.add(lines), (a) => a.view)).ids;
    },
    async rename(id: string, name: string): Promise<void> {
      await ask(app.rename(id, name), same);
    },
    /** Each its own name, `names[i]` for `ids[i]`, in one change. */
    async nameEach(ids: string[], names: string[]): Promise<void> {
      if (ids.length) await ask(app.nameEach(ids, names), same);
    },
    /** Name, last day and note of saved proxies, one or many. Rejects a date that is not a day. */
    async describe(ids: string[], details: Details): Promise<void> {
      await ask(app.describe(ids, details), same);
    },
    async describeGroup(id: string, details: Details): Promise<void> {
      await ask(app.describeGroup(id, details), same);
    },
    async forget(id: string): Promise<void> {
      await ask(app.forget(id), same);
    },
    /** Several at once, in one change. */
    async forgetMany(ids: string[]): Promise<void> {
      if (ids.length) await ask(app.forgetMany(ids), same);
    },
    /** The place the switch connects to. Rejects for one that is gone. */
    async pick(place: Place | null): Promise<void> {
      await ask(app.pick(place), same);
    },
    /** Save a group; its id. Rejects when none of its lines can be read. */
    async saveGroup(group: GroupInput): Promise<string> {
      return (await ask(app.saveGroup(group), (a) => a.view)).ids[0];
    },
    /** A new group out of saved proxies; its id. */
    async groupFrom(ids: string[], name: string): Promise<string> {
      return (await ask(app.groupFrom(ids, name), (a) => a.view)).ids[0];
    },
    /** More proxies for a group (lines, and saved proxies by id); how many came in. */
    async groupAdd(id: string, lines: string[], ids: string[]): Promise<number> {
      return (await ask(app.groupAdd(id, lines, ids), (a) => a.view)).added;
    },
    async forgetGroup(id: string): Promise<void> {
      await ask(app.forgetGroup(id), same);
    },

    /** Check a saved proxy again. Only what the check found is taken from the
        answer: a rename made while it ran stays. `later`: one of many, whose
        answer waits for `land`, so a thousand of them do not draw every list a
        thousand times. */
    async check(id: string, later = false): Promise<ProxyView> {
      const checked = await app.check(id);
      landing.set(id, checked.last);
      if (!later) land();
      return checked;
    },
    land,
  };
}

/** The app's places, for the window. */
export const placesStore = createPlacesStore(
  {
    get: placesGet,
    move: placesMoveFromWindow,
    add: placesAdd,
    rename: placesRename,
    nameEach: placesNameEach,
    describe: placesDescribe,
    describeGroup: placesGroupDescribe,
    forget: placesForget,
    forgetMany: placesForgetMany,
    pick: placesPick,
    saveGroup: placesGroupSave,
    groupFrom: placesGroupFrom,
    groupAdd: placesGroupAdd,
    forgetGroup: placesGroupForget,
    check: placesCheck,
  },
  readWindowStorage,
);

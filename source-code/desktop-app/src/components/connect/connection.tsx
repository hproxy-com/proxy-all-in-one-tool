import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode, type RefObject } from "react";
import {
  CALLED_OFF,
  connectBack,
  connectCancel,
  connectMember,
  connectProbe,
  connectRotate,
  connectSetKillSwitch,
  connectSetRouting,
  connectSetShare,
  connectSetProbe,
  connectSetWholeComputer,
  connectStart,
  connectStop,
  copyText,
  isMobile,
  openExternal,
  placesGroupLines,
  zoneMatchAgain,
  type ConnectStatus,
} from "../../lib/tauri";
import type { Settings } from "../../lib/settings";
import { DEFAULT_ROTATION, listLines, spacedN } from "../../lib/connect";
import { phaseOf, placeView, STOPPED_AFTER, type Busy } from "../../lib/connectionView";
import {
  dayWords,
  daysLeft,
  firstPlace,
  firstWorking,
  freeGroupName,
  knownPlace,
  MAX_PROXIES,
  nextWorking,
  samePlace,
  tabOf,
  todayHere,
  type Details,
  type GroupInput,
  type GroupView,
  type Place,
  type ProxyView,
} from "../../lib/places";
import { OFF, ROUND, SIDE, usePick, addLookOf, addsInList } from "../../lib/picks";
import { ownPart, profiles, type Profile } from "../../lib/profiles";
import { startProfileSync } from "../../lib/profileSync";
import { openSettingsSection } from "../../lib/settingsNav";
import { placesStore } from "../../lib/placesStore";
import { numberedNames } from "../../lib/review";
import { pendingRemoves, type PendingRemove } from "../../lib/undoRemove";
import {
  DATE_TIME_SETTINGS,
  dnsRow,
  EXTENSION_PAGE,
  languageRow,
  localTimeZone,
  timezoneRow,
  webrtcRow,
  type LeakAction,
  type LeakRow,
} from "../../lib/leaks";
import type { View } from "../TitleBar";
import type { ConnectionCardProps } from "./ConnectionParts";
import type { DestinationsProps, DestTab, Incoming } from "./Destinations";
import { askKillSwitchOff } from "./KillSwitchAsk";
import { addOnArrival, useAdding, type Adding } from "./useAdding";
import { useExitChecks } from "./useExitChecks";
import { useLineCheck } from "./useLineCheck";
import { usePasteAnywhere } from "./usePasteAnywhere";
import { useRelayStatus } from "./useRelayStatus";
import { useSavedChecks } from "./useSavedChecks";

/* The connection, for the whole app: one page for Connect, one page for the
   proxy list with the checker inside it, and the connection above both.
   Everything the Connect screen used to hold lives here, above the pages, so
   Connect (ConnectPanel.tsx) and Proxies (ProxiesPage.tsx) show the same
   connection, and moving between them, or to Settings, never loses a pasted
   line, a test that is running, or the relay's status.

   It works like a VPN app, connects through proxies, keeps saved places, and
   stays as smooth as possible. Under it, as before, a password-free proxy on
   this computer that forwards to the real one with the login attached, so
   every program can use it, and the system proxy set and put back exactly as
   found. Switching places while connected is one click and happens inside the
   running relay (src-tauri/src/connect.rs, switch_in_place): the port and the
   system proxy stay, the open connections move to the new place.

   The places themselves (saved proxies, groups, the pick) are the app's
   (src-tauri/src/places.rs), kept by lib/placesStore.ts for the window: this
   screen names a place by its id and never holds a password. A connect counts
   the use and remembers the pick on the Rust side, whether it came from here
   or from the tray.

   This file wires the pieces together; each lives in its own file:
   useRelayStatus (the relay's status, speed and time zone), useLineCheck (the
   paste field's line, read and probed), useExitChecks (fraud scores and the
   DNS leak test), useSavedChecks (Test all and one row's Check again),
   usePasteAnywhere (Ctrl+V on the page), and lib/connectionView.ts (what the
   card says). */

/** The Proxies page's tabs: the three kinds of place. The checker is a page of its own since
    2026-10-12 (CheckerPage.tsx). */
export type ProxiesPane = DestTab;

/** The looks of a first start that open on the big add screen (lib/picks.ts, "first"). */
export const BIG_STARTS: ReadonlySet<string> = new Set(["F", "G", "H", "I", "J", "K", "L"]);

/** The day, for a new group's name: "3 Oct". */
const today = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** What to say when lines did not fit among the saved proxies. */
const noRoom = (left: number) =>
  `${spacedN(left)} ${left === 1 ? "proxy was" : "proxies were"} not saved: ${spacedN(MAX_PROXIES)} is the most. Remove some, or keep them as a group.`;

/** Whether the view holds the proxy or group the relay names. */
function knows(place: Place, proxies: ProxyView[], groups: GroupView[]): boolean {
  if (place.kind === "proxy") return proxies.some((p) => p.id === place.id);
  if (place.kind === "group") return groups.some((g) => g.id === place.id);
  return false;
}

export type Connection = {
  /** The connection card's props, for whichever design lays out Connect. */
  card: ConnectionCardProps;
  /** The places, for the Proxies page. */
  destinations: DestinationsProps;
  pane: ProxiesPane;
  setPane: (p: ProxiesPane) => void;
  /** The Proxies page, on one of its tabs. */
  open: (p: ProxiesPane) => void;
  /** A proxy or a list dropped on a page. */
  drag: {
    active: boolean;
    onDragOver: (e: DragEvent) => void;
    onDragLeave: (e: DragEvent) => void;
    onDrop: (e: DragEvent) => void;
  };
  checkSeed: { text: string; at: number } | null;
  /** What the switch connects to: the pick, else the first of yours (lib/places.ts firstPlace);
      null with none of yours. */
  chosen: Place | null;
  /** Connect's own paste field (Quick connect). */
  quickRef: RefObject<HTMLInputElement | null>;
  /** When something last asked for Connect's paste field (a proxy pasted on Connect, the
      switch pressed with nothing picked): Connect opens its places for it and the field
      takes the keyboard. 0 until then. */
  quickAsk: number;
  askQuick: () => void;
  /** Text pasted or dropped: one proxy fills a field, a list opens the review on Proxies. */
  takePasted: (text: string) => void;
  /** Why the sites or the first hop in Settings were refused, or why the network could not be let in. */
  routingProblem: string | null;
  shareProblem: string | null;
  /** The Checker's "Connect through this": save the line, then connect through it on Connect. */
  connectThrough: (raw: string) => void;
  /** The Checker's "Save the working ones as a group". */
  saveAsGroup: (lines: string[]) => void;
  /** The Checker's working ones kept in My proxies, each its own; settles once they are in. */
  keepLines: (lines: string[]) => Promise<void>;
  checkLines: (lines: string[]) => void;
  /** Adding proxies with the one big screen (AddScreen.tsx); `bigAdd`: this window adds that way, else with the older
      box and its review (AddProxies.tsx, PasteReview.tsx). */
  adding: Adding;
  bigAdd: boolean;
  /** Add proxies, pressed outside the two pages that show it: there, with what is copied. */
  addProxies: () => void;
  /** Start no more tests of saved proxies. */
  stopTesting: () => void;
  /** The bytes that went through every saved proxy and group of every profile, each since it was saved (the
      Dashboard's Data used, look K). */
  usedEverywhere: number;
  /** Settings, opened at one of its sections, a row of it shown (the sidebar's kill switch opens its row). */
  openSettings: (section: string, focus?: string) => void;
  /** Profiles (lib/profiles.ts): `on` while the look shows them; the places above are the ones of the profile in use. */
  profiles: {
    on: boolean;
    list: Profile[];
    active: string;
    /** How many proxies and groups each profile holds, by its id. */
    counts: Record<string, number>;
    /** Put another profile in use: its settings come into place, and a connection moves to its place (or stops). */
    use: (id: string) => void;
    /** A new profile with today's settings, put in use at once. */
    create: (name: string) => void;
    /** A new profile beside the others (Settings' list); the one in use stays. Its id. */
    add: (name: string) => string;
    /** Settings' list of profiles; with `add`, its New profile form open. */
    edit: (add?: boolean) => void;
    rename: (id: string, name: string) => void;
    /** Its proxies and groups go to the first of the others. */
    remove: (id: string) => void;
  };
};

const ConnectionContext = createContext<Connection | null>(null);

export function useConnection(): Connection {
  const c = useContext(ConnectionContext);
  if (!c) throw new Error("useConnection outside ConnectionProvider");
  return c;
}

/** A page that stays alive behind the others stands still there: it sees the connection as it was when it was last
    shown, and is not drawn again with every answer of a test nobody sees on it. */
export function WhileShown({ active, children }: { active: boolean; children: ReactNode }) {
  const now = useConnection();
  const kept = useRef(now);
  if (active) kept.current = now;
  return <ConnectionContext.Provider value={kept.current}>{children}</ConnectionContext.Provider>;
}

/** Another connection for what is inside: the example Dashboard behind a first start's first step (DashDesign.tsx,
    look J). */
export function ConnectionStandIn({ value, children }: { value: Connection; children: ReactNode }) {
  return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
}

/** A place from its key in lib/profiles.ts (`p-<id>`, `g-<id>`). */
const keyPlace = (key?: string): Place | null => (!key ? null : key.startsWith("g-") ? { kind: "group", id: key.slice(2) } : key.startsWith("p-") ? { kind: "proxy", id: key.slice(2) } : null);

export function ConnectionProvider({
  settings,
  onSettings,
  active,
  onConnectPage,
  view: pageNow,
  setView,
  children,
}: {
  settings: Settings;
  /** Change a setting from here (the leak check's "Match it while connected"). */
  onSettings: (patch: Partial<Settings>) => void;
  /** Connect or Proxies is on screen: a paste anywhere is taken as a proxy. */
  active: boolean;
  /** Connect is the page on screen: one proxy pasted there stays there. */
  onConnectPage: boolean;
  /** The page on screen. */
  view: View;
  setView: (v: View) => void;
  children: ReactNode;
}) {
  // The places, as the app keeps them: read at start (moving the window's old
  // storage in the first time), then again after every change, every connect
  // (the tray's too) and every probe through a saved proxy.
  const places = useSyncExternalStore(placesStore.subscribe, placesStore.snapshot);
  useEffect(() => void placesStore.start(), []);
  /* Profiles (lib/profiles.ts, the round's part "profiles"): everything below sees the places of the profile in use;
     the library itself holds them all. */
  const profLook = usePick("profiles");
  const profilesOn = SIDE && profLook !== "A" && profLook !== OFF;
  const prof = useSyncExternalStore(profiles.subscribe, profiles.snapshot);
  const { proxies: everyProxy, groups: everyGroup } = places.view;
  const proxies = useMemo(
    () => (profilesOn ? everyProxy.filter((p) => profiles.of(`p-${p.id}`, prof) === prof.active) : everyProxy),
    [everyProxy, profilesOn, prof],
  );
  const groups = useMemo(
    () => (profilesOn ? everyGroup.filter((g) => profiles.of(`g-${g.id}`, prof) === prof.active) : everyGroup),
    [everyGroup, profilesOn, prof],
  );
  // Data used, all profiles together: what went through every saved place, as the app counts it (connect.rs).
  const usedEverywhere = useMemo(
    () => [...everyProxy, ...everyGroup].reduce((n, x) => n + (x.usage ? x.usage.up + x.usage.down : 0), 0),
    [everyProxy, everyGroup],
  );
  // A pick saved by an older version (a free proxy, before 2026-11-30) reads as none.
  const picked = knownPlace(places.view.picked);
  /* A problem with the last change to the places (no room, a group none of
     whose lines can be read), shown on the Proxies page until the next change
     goes through. */
  const [placesProblem, setPlacesProblem] = useState<string | null>(null);

  /* Remove the ones that don't answer, then Restore for 5 seconds (since 2026-10-18: a proxy that
     failed one test may only be down a while, so a remove can be taken back). They leave the list at once and are
     forgotten when the time is up (lib/undoRemove.ts); a page change in between keeps the clock
     running, a closed app forgets nothing. Everything below reads `listed`, so Test all and the
     counts never see the ones waiting to go. */
  const [removing, setRemoving] = useState<PendingRemove | null>(null);
  const removes = useRef<ReturnType<typeof pendingRemoves> | null>(null);
  if (!removes.current)
    removes.current = pendingRemoves(
      (ids) =>
        placesStore.forgetMany(ids).then(
          () => setPlacesProblem(null),
          (e: unknown) => setPlacesProblem(String(e)),
        ),
      setRemoving,
    );
  const leaving = new Set(removing?.ids ?? []);
  const listed = leaving.size ? proxies.filter((x) => !leaving.has(x.id)) : proxies;
  /* What the switch connects to: the place connected last (a connect makes its place the pick;
     adding proxies leaves the pick alone), unless it is gone; else the place used last, else the
     one added last. The card names it, so a press never surprises. With none of yours, nothing
     (since 2026-10-17; the place connected last since 2026-10-18). The tray's Connect follows the
     same rule (hproxy-places, `switch_place`). */
  const pickStays = picked && knows(picked, listed, groups) ? picked : null;
  // With profiles, the place connected last in this one comes next.
  const lastHere = profilesOn ? keyPlace(prof.list.find((p) => p.id === prof.active)?.last) : null;
  const chosen: Place | null = pickStays ?? (lastHere && knows(lastHere, listed, groups) ? lastHere : null) ?? firstPlace(listed, groups);

  /* The list opens on My proxies, whatever was picked last: the app is for people connecting
     proxies of their own. The place picked last stays remembered for the switch, and "Change" on
     the card opens its tab. */
  const [pane, setPane] = useState<ProxiesPane>("proxies");
  const tab: DestTab = pane;

  const [line, setLine] = useState("");
  const lineCheck = useLineCheck(line);
  const { testing, checkingIds, checkSaved, testAll, stopTesting } = useSavedChecks(listed);
  /* The place the last connect failed on, and why: the Proxies page shows it
     on that place's row, since a click there connects without leaving the
     page (the card on Connect says it too). */
  const [failed, setFailed] = useState<{ place: Place; words: string } | null>(null);

  // Both kept (Settings): someone who points one program at a port wants that port again tomorrow.
  const useSystem = settings.wholeComputer;
  const listen = settings.listen;
  const [advanced, setAdvanced] = useState(() => !!settings.listen);
  const { status, setStatus, running, connected, zone, setZone, now } = useRelayStatus();
  // The app holds both too: the tray connects with the window closed, and a proxy stops with it closed.
  useEffect(() => {
    void connectSetWholeComputer(useSystem)
      .then(setStatus)
      .catch(() => {});
  }, [useSystem, setStatus]);
  useEffect(() => {
    void connectSetKillSwitch(settings.killSwitch).catch(() => {});
  }, [settings.killSwitch]);
  // Advanced (Settings): the app holds these too, for a connection the tray starts.
  const [routingProblem, setRoutingProblem] = useState<string | null>(null);
  useEffect(() => {
    void connectSetRouting(settings.routeMode, settings.routeSites, settings.firstHop).then(
      () => setRoutingProblem(null),
      (e: unknown) => setRoutingProblem(String(e)),
    );
  }, [settings.routeMode, settings.routeSites, settings.firstHop]);
  const [shareProblem, setShareProblem] = useState<string | null>(null);
  useEffect(() => {
    void connectSetShare(settings.shareOn, settings.sharePort, settings.sharePassword).then(
      (s) => {
        setShareProblem(null);
        if (s) setStatus(s);
      },
      (e: unknown) => setShareProblem(String(e)),
    );
  }, [settings.shareOn, settings.sharePort, settings.sharePassword, setStatus]);
  /** The place a connect is under way to, while it is. */
  const [goingTo, setGoingTo] = useState<Place | null>(null);
  /** The member of a group being moved to, while that is under way. */
  const [goingToMember, setGoingToMember] = useState<number | null>(null);
  const [busy, setBusy] = useState<Busy>("");
  const [error, setError] = useState<string | null>(null);
  // Connected to a place past the day it expires: said until the next connect or stop.
  const [ended, setEnded] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const lineRef = useRef<HTMLInputElement>(null);
  const quickRef = useRef<HTMLInputElement>(null);
  const [quickAsk, setQuickAsk] = useState(0);
  const askQuick = () => setQuickAsk(Date.now());
  /* The switch pressed with none of yours (since 2026-10-18): Proxies says "Add your proxies first
     to start connecting!", popping in on each press (`addAsked`, the time of the last press), and
     once they are in, the first that works
     connects (`thenConnect`). Both end when you leave the Proxies page. */
  const [addAsked, setAddAsked] = useState(0);
  const thenConnect = useRef(false);
  /* The sidebar frame's Proxies page adds with one big screen (AddScreen.tsx), and so does its Dashboard; a first
     start in today's look keeps its one field. */
  // The big way of adding belongs to the Proxies page's G and to H, which keeps G's box above its table (H is locked
  // since 2026-12-26; tied to G alone, every first start from F to L fell back to the plain Dashboard under H).
  const proxiesLook = usePick("proxies");
  const bigAdd = SIDE && (proxiesLook === "G" || proxiesLook === "H");
  const firstLook = usePick("first");
  const nothingSaved = places.ready && proxies.length === 0 && groups.length === 0;
  const oneField = nothingSaved && onConnectPage && !BIG_STARTS.has(addLookOf(firstLook));
  const onProxiesPage = active && !onConnectPage;
  useEffect(() => {
    if (onProxiesPage) return;
    thenConnect.current = false;
    setAddAsked(0);
  }, [onProxiesPage]);
  const takeText = (text: string, how: Incoming["how"] = "paste") => {
    if (!text.trim()) return;
    // The big screen takes it on the page it was pasted on; on Groups a paste still starts a group.
    if (bigAdd && !oneField && !(onProxiesPage && pane === "groups")) {
      // K adds in the list: a paste anywhere goes to the Proxies page and in (AddInList.tsx).
      if (addsInList(addLookOf(firstLook))) {
        setPane("proxies");
        setView("proxies");
        addOnArrival();
        return adding.take(text, "proxies");
      }
      return adding.take(text, onConnectPage ? "connect" : "proxies");
    }
    // One proxy pasted or dropped on Connect goes into Connect's own field, checked at once,
    // and you stay where the switch is: its Connect, or Enter, connects through it. (It
    // used to send you to the Proxies page, where Add only saved it.)
    if ((onConnectPage || quickRef.current) && listLines(text).length < 2) {
      setLine(text.trim());
      askQuick();
      return;
    }
    // On Groups a paste starts a group there; anywhere else it goes to My proxies.
    setPane((cur) => (cur === "groups" ? "groups" : "proxies"));
    setIncoming({ text, at: Date.now(), how });
    // The field and the review are on the Proxies page.
    setView("proxies");
  };
  usePasteAnywhere(active, takeText);

  // The probe follows the "Connect check" setting while connected.
  const probeUrl = settings.connectProbeUrl;
  const appliedProbe = useRef(probeUrl);
  useEffect(() => {
    if (!running || appliedProbe.current === probeUrl) return;
    appliedProbe.current = probeUrl;
    void connectSetProbe(probeUrl)
      .then(setStatus)
      .catch((e: unknown) => setError(String(e)));
  }, [probeUrl, running]);

  // A probe through a saved place is the freshest word on it: the app keeps what it found with a proxy, and with a
  // proxy or a group what went through it since the last one (src-tauri/src/connect.rs, took_probe and
  // credit_usage); the rows read both again here. A connection that ended credited its last bytes: read once more.
  const lastHealthAt = useRef<number>(0);
  const connectedKind = connected?.kind;
  useEffect(() => {
    const h = status?.health;
    if (!running || !h || !connectedKind || h.checked_at_ms === lastHealthAt.current) return;
    lastHealthAt.current = h.checked_at_ms;
    void placesStore.refresh().catch(() => {});
  }, [status, running, connectedKind]);
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running) void placesStore.refresh().catch(() => {});
    wasRunning.current = running;
  }, [running]);

  // The relay names a place this window has not seen (made a moment ago in
  // another door, or the browser preview's sample): read the places again.
  const strange = !!connected && places.ready && !knows(connected, proxies, groups);
  useEffect(() => {
    if (strange) void placesStore.refresh().catch(() => {});
  }, [strange]);

  /** Connect to a place, or move there while connected; a group starts on
      `member` when one is given. The app counts the use and makes it the
      pick; a place that failed stays the pick, so the switch tries it again. */
  const start = async (place: Place, member?: number) => {
    // Connecting through one that waits to be removed (the card still shows it): it stays.
    if (place.kind === "proxy" && leaving.has(place.id)) removes.current?.restore();
    setBusy(running ? "switching" : "connecting");
    setGoingTo(place);
    setGoingToMember(member ?? null);
    setError(null);
    setFailed(null);
    // A day typed by the person, past: it is said, and the connect goes ahead (plans get extended).
    const expires =
      place.kind === "proxy" ? proxies.find((x) => x.id === place.id)?.expires : place.kind === "group" ? groups.find((x) => x.id === place.id)?.expires : undefined;
    const today = todayHere();
    setEnded(expires && (daysLeft(expires, today) ?? 0) < 0 ? `Its plan ended on ${dayWords(expires, today)}. Connecting anyway.` : null);
    try {
      appliedProbe.current = probeUrl;
      lastHealthAt.current = 0;
      setStatus(await connectStart(place, useSystem, listen.trim() || undefined, probeUrl, member));
    } catch (e) {
      const words = String(e);
      // Called off by a press of the switch: nothing went wrong.
      if (words !== CALLED_OFF) {
        setError(words);
        setFailed({ place, words });
        if (!samePlace(place, picked)) void placesStore.pick(place).catch(() => {});
      }
    } finally {
      setBusy("");
      setGoingTo(null);
      setGoingToMember(null);
    }
  };

  const stop = async () => {
    setBusy("stopping");
    setError(null);
    setEnded(null);
    try {
      setStatus(await connectStop());
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  };

  /* ---------- Profiles ---------- */
  // Another profile: its own settings come into place now, and a connection follows below.
  const useProfile = (id: string) => {
    const to = prof.list.find((p) => p.id === id);
    if (!to || id === prof.active) return;
    // What was being added or watched belongs to the profile left.
    adding.close();
    profiles.use(id);
    if (Object.keys(to.settings).length) onSettings(to.settings);
  };
  // Connected while the profile changes: through the new one's place, or not at all when it has none.
  const usedProfile = useRef(prof.active);
  useEffect(() => {
    if (usedProfile.current === prof.active) return;
    usedProfile.current = prof.active;
    if (!profilesOn || !running) return;
    if (chosen) void start(chosen);
    else void stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prof.active]);
  // What the profile in use keeps of its own follows Settings; the moment it changes hands nothing is written.
  const keptFor = useRef(prof.active);
  useEffect(() => {
    if (!profilesOn) return;
    if (keptFor.current !== prof.active) {
      keptFor.current = prof.active;
      return;
    }
    profiles.keep(prof.active, ownPart(settings));
  }, [settings, prof.active, profilesOn]);
  // The profiles kept in the hproxy.com account too (lib/profileSync.ts): a change made on the site to the profile in
  // use takes effect here at once.
  const applyRef = useRef(onSettings);
  useEffect(() => {
    applyRef.current = onSettings;
  });
  useEffect(() => {
    if (!profilesOn) return;
    return startProfileSync((s) => applyRef.current(s));
  }, [profilesOn]);
  // The place it connected through last.
  useEffect(() => {
    if (!profilesOn || !running || !connected) return;
    const key = connected.kind === "group" ? `g-${connected.id}` : `p-${connected.id}`;
    // Only a place of the profile in use: right after a change of profile the old one may still be connected.
    const now = profiles.snapshot();
    if (profiles.of(key, now) === now.active) profiles.remember(now.active, key);
  }, [profilesOn, running, connected]);
  // The preview's example, once: the sample proxies of a shop in a profile of their own, with only its sites through it.
  useEffect(() => {
    if (!ROUND || !profilesOn || prof.seeded || !places.ready) return;
    const shop = everyProxy.filter((p) => /^(Paris shop|Old Madrid)$/.test(p.name ?? ""));
    if (!shop.length) return;
    profiles.seed("Personal", {
      name: "Business",
      settings: { ...ownPart(settings), killSwitch: true, routeMode: "only", routeSites: "my-shop.com\nmail.my-shop.com" },
      places: shop.map((p) => `p-${p.id}`),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profilesOn, prof.seeded, places.ready, everyProxy]);
  const profileCounts = useMemo(() => {
    const n: Record<string, number> = {};
    for (const p of prof.list) n[p.id] = 0;
    for (const p of everyProxy) n[profiles.of(`p-${p.id}`, prof)] = (n[profiles.of(`p-${p.id}`, prof)] ?? 0) + 1;
    for (const g of everyGroup) n[profiles.of(`g-${g.id}`, prof)] = (n[profiles.of(`g-${g.id}`, prof)] ?? 0) + 1;
    return n;
  }, [everyProxy, everyGroup, prof]);

  /** A move within the place connected through: New IP, Back, a member
      picked. The connection stays up; only the exit behind it changes. */
  const moveWithin = async (move: () => Promise<ConnectStatus>) => {
    setBusy("rotating");
    setError(null);
    try {
      lastHealthAt.current = 0;
      setStatus(await move());
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
      setGoingToMember(null);
    }
  };

  /** A member of a group, picked from its list: within the connection when
      it runs through that group, else a connect that starts on it. */
  const connectToMember = (groupId: string, member: number) => {
    const place: Place = { kind: "group", id: groupId };
    if (running && samePlace(connected, place)) {
      setGoingToMember(member);
      return void moveWithin(() => connectMember(member));
    }
    void start(place, member);
  };

  const probe = async () => {
    setBusy("probing");
    setError(null);
    try {
      setStatus(await connectProbe());
      retestDns();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  };

  const copy = async () => {
    if (!status?.listen) return;
    setCopied(await copyText(status.listen));
    setTimeout(() => setCopied(false), 1200);
  };

  const connectTo = (place: Place) => void start(place);

  /* The switch: testing a place → called off; on → disconnect; off → the place chosen (the pick,
     else the first of yours); none of yours → Proxies, which says "Add your proxies first to start
     connecting!", and the first of them that works connects once they are in. */
  const toggle = () => {
    if (busy === "connecting") return void connectCancel().catch(() => {});
    if (running) return void stop();
    if (chosen) return void start(chosen);
    if (bigAdd) return addProxies();
    thenConnect.current = true;
    setAddAsked(Date.now());
    setPane("proxies");
    setView("proxies");
    setTimeout(() => lineRef.current?.focus(), 60);
  };

  /** Proxies saved after the switch asked for them: the first that answered its check connects
      (else the first; its connect says what went wrong). Once. */
  const connectAsked = (ids: string[]) => {
    if (!thenConnect.current || !ids.length) return;
    thenConnect.current = false;
    const id = firstWorking(ids, placesStore.snapshot().view.proxies);
    if (id) void start({ kind: "proxy", id });
  };

  /** Save lines as proxies; says so when some did not fit. `details` (a last day, a
      note) go on every one of them; `name`, numbered, on the ones new to the list (a
      proxy you had keeps its name). The pick is left alone: the switch stays on the
      place connected last (2026-10-18). The ids saved now, in the order given. */
  const saveProxies = async (lines: string[], details?: Details, name?: string): Promise<string[]> => {
    // A remove that waits is done first, so the room counted is the room there is.
    await removes.current?.flush();
    try {
      const had = new Set(placesStore.snapshot().view.proxies.map((p) => p.id));
      const ids = await placesStore.add(lines);
      // Added in a profile, they belong to it (one pasted again in another profile moves there).
      if (profilesOn) profiles.place(ids.map((id) => `p-${id}`), profiles.snapshot().active);
      const left = new Set(lines.map((l) => l.trim()).filter(Boolean)).size - ids.length;
      setPlacesProblem(left > 0 ? noRoom(left) : null);
      if (details && ids.length) await placesStore.describe(ids, details);
      const fresh = ids.filter((id) => !had.has(id));
      if (name?.trim() && fresh.length) await placesStore.nameEach(fresh, numberedNames(name, fresh.length));
      return ids;
    } catch (e) {
      setPlacesProblem(String(e));
      return [];
    }
  };

  /** Name, last day and note of saved proxies (one, or many at once), or of a
      group. The words of why not (a date that is not a day), or null. */
  const describeProxies = async (ids: string[], details: Details): Promise<string | null> => {
    try {
      await placesStore.describe(ids, details);
      setPlacesProblem(null);
      return null;
    } catch (e) {
      return String(e).replace(/^Error:\s*/, "");
    }
  };
  const describeGroup = async (id: string, details: Details): Promise<string | null> => {
    try {
      await placesStore.describeGroup(id, details);
      setPlacesProblem(null);
      return null;
    } catch (e) {
      return String(e).replace(/^Error:\s*/, "");
    }
  };

  /** The paste field's Add: save the line (and connect it, when the switch asked). */
  const addLine = async () => {
    const t = line.trim();
    if (!lineCheck.parsed || !t) return;
    const ids = await saveProxies([t]);
    if (!ids.length) return;
    setLine("");
    connectAsked(ids);
  };

  /** Connect's paste field: save the line and connect through it at once (moving there
      while connected). The line is kept in My proxies like any other. */
  const addAndConnect = async () => {
    const t = line.trim();
    if (!lineCheck.parsed || !t) return;
    const [id] = await saveProxies([t]);
    if (!id) return;
    setLine("");
    void start({ kind: "proxy", id });
  };

  /** Lines kept as one new group, named after `base` and the day. */
  const makeGroup = async (base: string, lines: string[], details?: Details): Promise<boolean> => {
    try {
      const id = await placesStore.saveGroup({ name: freeGroupName(groups, `${base} ${today()}`), lines, rule: DEFAULT_ROTATION });
      if (profilesOn) profiles.place([`g-${id}`], profiles.snapshot().active);
      if (details) await placesStore.describeGroup(id, details);
      setPlacesProblem(null);
      // Made after the switch asked for proxies: the group connects, as a list of proxies would.
      if (thenConnect.current) {
        thenConnect.current = false;
        void start({ kind: "group", id });
      }
      return true;
    } catch (e) {
      setPlacesProblem(String(e));
      return false;
    }
  };

  /** A group saved from its editor; with `connect`, connected through at once.
      Rejects with the app's words, which the editor shows. */
  const saveGroup = async (input: GroupInput, connect = false) => {
    const id = await placesStore.saveGroup(input);
    if (profilesOn) profiles.place([`g-${id}`], profiles.snapshot().active);
    setPlacesProblem(null);
    if (connect) void start({ kind: "group", id });
  };
  // A group's page adds to it (2026-12-27): pasted lines, a file's, or saved proxies by id. How many came in.
  const groupAdd = async (id: string, lines: string[], ids: string[]): Promise<number> => {
    const added = await placesStore.groupAdd(id, lines, ids);
    setPlacesProblem(null);
    return added;
  };
  // The Proxies page's Make a group (2026-12-26): a group of proxies already saved, in the profile in use. Its id.
  const groupFrom = async (ids: string[], name: string): Promise<string> => {
    const id = await placesStore.groupFrom(ids, name);
    if (profilesOn) profiles.place([`g-${id}`], profiles.snapshot().active);
    setPlacesProblem(null);
    return id;
  };


  const changed = (p: Promise<unknown>) =>
    void p.then(
      () => setPlacesProblem(null),
      (e: unknown) => setPlacesProblem(String(e)),
    );
  const forgetProxy = (p: ProxyView) => changed(placesStore.forget(p.id));

  const adding = useAdding({
    proxies: listed,
    room: MAX_PROXIES - listed.length,
    waiting: bigAdd && nothingSaved && active && !oneField,
    page: pageNow,
    keep: saveProxies,
    test: (ids) => void testAll(ids),
    connect: (id) => void start({ kind: "proxy", id }),
  });
  const addProxies = () => {
    if (!bigAdd || (nothingSaved && !BIG_STARTS.has(addLookOf(firstLook)))) {
      setView("connect");
      return askQuick();
    }
    // K adds in the list on the Proxies page; there Add opens the box, and what is copied waits for one press.
    const inList = addsInList(addLookOf(firstLook));
    const where: View = inList ? "proxies" : active ? pageNow : "connect";
    if (!active || inList) setView(where);
    if (where === "proxies") setPane("proxies");
    adding.open(where);
    if (!inList) adding.paste();
  };

  /** Saved proxies whose last check got no answer; never the one connected through. */
  const dead = listed.filter((x) => x.last && !x.last.ok && !(running && connected?.kind === "proxy" && connected.id === x.id));
  const renameProxy = (p: ProxyView, name: string) => changed(placesStore.rename(p.id, name));
  const forgetGroup = (g: GroupView) => changed(placesStore.forgetGroup(g.id));

  // "Change" on the card: the Proxies page, on the tab of the place picked.
  const changePlace = () => {
    setPane(tabOf(shown));
    setView("proxies");
  };

  /* The checker's hand-overs (Proxies, Checker): one proxy to connect
     through (saved, then connected on Connect, where the map shows it; it
     used to stop at picking it, under a button that says Connect), the
     working ones kept as a group, or lines to check. */
  const connectThrough = (raw: string) =>
    void saveProxies([raw.trim()]).then(([id]) => {
      if (!id) return;
      setView("connect");
      void start({ kind: "proxy", id });
    });
  // The new group on Groups, one click from connecting (the switch stays on the place connected last).
  const saveAsGroup = (lines: string[]) =>
    void makeGroup("Working", lines).then((made) => {
      if (made) open("groups");
    });
  const keepLines = async (lines: string[]) => void (await saveProxies(lines));
  const [checkSeed, setCheckSeed] = useState<{ text: string; at: number } | null>(null);
  const checkLines = (lines: string[]) => {
    setCheckSeed({ text: lines.join("\n"), at: Date.now() });
    setView("checker");
  };
  /** A group's members in the Checker: its lines are read from the app for that. */
  const checkGroup = (g: GroupView) =>
    void placesGroupLines(g.id)
      .then(checkLines)
      .catch((e: unknown) => setPlacesProblem(String(e)));

  /* What the card says about the place: the one a connect is under way to,
     else the one the relay goes through, else the one the switch connects to. */
  const shown: Place | null = goingTo ?? connected ?? chosen;
  const view = placeView(shown, { proxies, groups, status, connected });

  const failing = running && (status?.health?.failures_in_a_row ?? 0) >= STOPPED_AFTER;
  const phase = phaseOf(busy, running);
  const support = status?.support;
  /* After a failed connect, or with a proxy that stopped: the next of yours that answered, one press away. */
  const next = nextWorking(listed, failed?.place ?? connected);
  /* Advanced: a proxy that stops moves on by itself, each of yours once, until one passes its test
     (the working one is never given up before the next one passed). */
  const movedTo = useRef(new Set<string>());
  const nextId = next?.kind === "proxy" ? next.id : "";
  useEffect(() => {
    if (!failing) {
      movedTo.current.clear();
      return;
    }
    if (!settings.moveOn || !next || !nextId || busy !== "" || movedTo.current.has(nextId)) return;
    movedTo.current.add(nextId);
    connectTo(next);
  }, [failing, settings.moveOn, nextId, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  // The address you appear as, while on and the last probe answered.
  const exitIp = phase === "on" && status?.health?.ok ? (status.health.exit_ip ?? null) : null;
  const { exitFraud, dnsLeak, retestDns } = useExitChecks(exitIp, settings);

  // The leak check's lines, while connected and the last check answered. The
  // clock is the window's, once a minute, so the line follows the zone as the
  // browsers see it.
  const health = status?.health;
  const leaks: LeakRow[] | null =
    phase === "on" && health?.ok
      ? [
          dnsRow(dnsLeak, health.country_code),
          webrtcRow(isMobile()),
          timezoneRow(zone?.preview_clock ?? localTimeZone(), health.timezone, new Date(now), zone),
          languageRow(navigator.languages?.length ? navigator.languages : [navigator.language], health.country_code),
        ]
      : null;

  const onLeakAction = (a: LeakAction) => {
    if (a === "extension") return void openExternal(EXTENSION_PAGE);
    if (a === "date_time_settings") return void openExternal(DATE_TIME_SETTINGS);
    // The setting, as in Settings: App.tsx hands it to the Rust side, which
    // matches at once.
    if (a === "match_zone") return onSettings({ matchTimeZone: true });
    void zoneMatchAgain()
      .then(setZone)
      .catch((e: unknown) => setError(String(e)));
  };

  // The connection's props and the list of places, for whichever design
  // lays out the page (Settings, "Connect page"; lib/look.ts CONNECT_DESIGNS).
  const card: ConnectionCardProps = {
    phase,
    fraud: exitFraud,
    leaks,
    onLeakAction,
    failing,
    // The traffic, its speed and the second-by-second clock are added by the Connect page
    // itself (ConnectPanel.tsx, lib/liveRelay.ts), the one page that shows them.
    status,
    view,
    now,
    busy: busy !== "",
    onToggle: toggle,
    onNext: next ? () => connectTo(next) : undefined,
    canConnect: !!chosen,
    onChangeTarget: changePlace,
    onRotate: () => void moveWithin(connectRotate),
    onBack: running && status?.source?.kind === "list" && (status.source.size ?? 0) > 1 ? () => void moveWithin(connectBack) : undefined,
    onProbe: () => void probe(),
    onCopy: () => void copy(),
    copied,
    error,
    ended,
    useSystem,
    setUseSystem: (wholeComputer) => onSettings({ wholeComputer }),
    killSwitch: settings.killSwitch,
    // Off is asked first (KillSwitchAsk.tsx); on needs no question.
    setKillSwitch: (killSwitch) =>
      killSwitch ? onSettings({ killSwitch }) : void askKillSwitchOff().then((off) => off && onSettings({ killSwitch: false })),
    canAutomate: support?.kind === "automatic",
    manualWhy: support?.kind === "manual" ? support.why : undefined,
    manualSteps: support?.kind === "manual" ? support.steps : undefined,
    advanced,
    setAdvanced,
    listen,
    setListen: (v) => onSettings({ listen: v }),
  };
  const destinations: DestinationsProps = {
    tab,
    setTab: setPane,
    picked,
    connected,
    running,
    failing,
    busy: busy !== "",
    goingTo,
    goingToMember,
    memberInUse: running && connected?.kind === "group" ? (status?.source?.member ?? null) : null,
    onConnectMember: connectToMember,
    problem: failed,
    now,
    onConnect: connectTo,
    lineRef,
    ready: places.ready,
    note: placesProblem ?? places.notice,
    proxies: listed,
    dead,
    onRemoveDead: () => removes.current?.remove(dead.map((x) => x.id)),
    onRemoveMany: (ids) => removes.current?.remove(ids),
    onNameMany: (ids, names) => changed(placesStore.nameEach(ids, names)),
    removing,
    onRestore: () => removes.current?.restore(),
    line,
    setLine,
    lineState: { parsed: lineCheck.parsed, parseError: lineCheck.parseError, checking: lineCheck.checking, verdict: lineCheck.verdict },
    asked: addAsked,
    onAdd: () => void addLine(),
    onAddAndConnect: () => void addAndConnect(),
    onAddMany: (lines, details, name) => void saveProxies(lines, details, name).then(connectAsked),
    onRecheck: lineCheck.recheck,
    onForget: forgetProxy,
    onRename: renameProxy,
    onDescribe: describeProxies,
    onDescribeGroup: describeGroup,
    checkingIds,
    onCheckOne: (p) => void checkSaved(p.id),
    testing,
    onTestAll: () => void testAll(),
    onTestSome: (ids) => void testAll(ids),
    groups,
    onSaveGroup: saveGroup,
    onGroupFrom: groupFrom,
    onGroupAdd: groupAdd,
    onForgetGroup: forgetGroup,
    onCheckGroup: checkGroup,
    onCheckLines: checkLines,
    incoming,
  };
  const drag: Connection["drag"] = {
    active: dragActive,
    onDragOver: (e) => {
      e.preventDefault();
      if (!dragActive) setDragActive(true);
    },
    onDragLeave: (e) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setDragActive(false);
    },
    // Whatever is dropped joins what is in Add's box (2026-10-22), a file or dragged text alike.
    onDrop: (e) => {
      e.preventDefault();
      setDragActive(false);
      const file = e.dataTransfer.files?.[0];
      if (file) void file.text().then((t) => takeText(t, "file"));
      else takeText(e.dataTransfer.getData("text"), "file");
    },
  };

  const open = (p: ProxiesPane) => {
    setPane(p);
    setView("proxies");
  };

  const value: Connection = {
    card,
    destinations,
    pane,
    setPane,
    open,
    drag,
    checkSeed,
    chosen,
    quickRef,
    quickAsk,
    askQuick,
    takePasted: takeText,
    routingProblem,
    shareProblem,
    connectThrough,
    saveAsGroup,
    keepLines,
    checkLines,
    adding,
    bigAdd,
    addProxies,
    stopTesting,
    usedEverywhere,
    openSettings: (section, focus) => {
      openSettingsSection({ id: section, focus });
      setView("settings");
    },
    profiles: {
      on: profilesOn,
      list: prof.list,
      active: prof.active,
      counts: profileCounts,
      use: useProfile,
      create: (name) => {
        adding.close();
        profiles.create(name, ownPart(settings));
      },
      // Settings' list: a new one beside the others, the one in use stays. Its id.
      add: (name) => profiles.create(name, ownPart(settings), false),
      // The list of profiles in Settings; with `add` its New profile form open, the name ready to type.
      edit: (add = false) => {
        openSettingsSection({ id: "profiles", focus: add ? "new" : undefined });
        setView("settings");
      },
      rename: profiles.rename,
      // Removing the one in use puts the next in use, with its settings.
      remove: (id) => {
        const heir = prof.list.find((p) => p.id !== id);
        const inUse = id === prof.active;
        profiles.remove(id);
        if (inUse && heir && Object.keys(heir.settings).length) onSettings(heir.settings);
      },
    },
  };
  return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import ResultsTable from "./ResultsTable";
import {
  SAMPLE,
  STATUS_RANK,
  applyCheck,
  exitsElsewhere,
  parseLines,
  readList,
  withGeo,
  type Row,
  type CheckResult,
} from "../../lib/checker";
import { hashSeed, mulberry32, simulateRow } from "../../lib/preview";
import {
  isTauri,
  startChecks,
  cancelChecks,
  onResult,
  onGeo,
  onDone,
  type GeoLabel,
  importProxyFile,
  exportTextFile,
  isMobile,
} from "../../lib/tauri";
import { ROUND, SIDE, usePick } from "../../lib/picks";
import { useCopied } from "../../lib/useCopied";
import PasteHint from "../connect/PasteHint";
import { addRun, loadRuns } from "../../lib/history";
import { pasteCopied, type Nothing, onMac } from "../../lib/pasteCopied";
import { PASTE_LIST_HERE } from "../../lib/proxyExamples";
import { toCsv, toHostPort, toJson, toList, toWithProtocol } from "../../lib/export";
import { JudgesPanel, YourIp } from "./CheckerTabs";
import { setCheckRunning } from "../../lib/runState";
import { fraudScoresAll, fraudService, scoredIp, withAnswer, type FraudSet } from "../../lib/fraud";
import { MAX_CONCURRENCY, MAX_WAIT_SECONDS, geoApiUrl, protocolList, whatLeaves, whereChecked, type Protocols, type Settings } from "../../lib/settings";
import { countFeature } from "../../lib/usage";
import { Button, Card, Check, Dropdown, DropZone, Icon, InfoTip, Input, Range, Roll, TextArea, cx, useCrossbar } from "../ui";

/* The empty screen has more than one look (lib/picks.ts, "checker"): A the list beside a file, Check under them;
   B to D the settings closer by; E to G and I A made clearer, the Check in another place each; H one box with
   everything in it: what to do where the first line will stand, and along its foot what was found, Clear, Choose a
   file and the Check, always blue (a press with nothing pasted yet puts the cursor in the box). All but H are drawn
   by styles alone (styles/pages.css), in the browser preview. */

/** A list in a random order, in place (Fisher and Yates): K's Shuffle. */
function shuffled<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const PROTO_NAMES: readonly (readonly [keyof Protocols, string])[] = [
  ["http", "HTTP"],
  ["https", "HTTPS"],
  ["socks4", "SOCKS4"],
  ["socks5", "SOCKS5"],
];
import { ANONS, ActiveFilters, EMPTY_FILTERS, FilterButton, LATENCY_MAX, PROTOS, activeFilterCount, type Filters, type Status } from "./FilterBar";

/* The Checker screen, in look D (chosen 2026-09-23); results first since
   2026-10-10.

   Idle (2026-09-24): one panel, one box, one button. The list is pasted or
   typed into the box, or a file dropped on it (or anywhere on the tab); the
   blue button says how many proxies it found. Under it, in plain words, the
   lines that are not proxies and why, read by the engine's own parser, so the
   count is the count the engine will check. The welcome page with four ways
   in and a paragraph of text is gone: people did not know which to press.

   Results, top to bottom (2026-10-12: no grey boxes, less text, more
   compact):
   - Which proxies show, as words on a hairline with the H's crossbar under
     the current one, like Proxies' parts: Working 4, Not working 6, All 10
     (their digits roll while a check runs); at the right how far a run is
     and how long is left, then the average. It replaced three lines that
     said the same: the counts with the protocol tallies, "Showing X of Y",
     and "The other 6 are dead and hidden. Show them".
   - Pinned while the list scrolls: a thin bar that fills as the proxies are
     checked, then one row: the search, one Filters button (FilterBar.tsx),
     and the actions as plain words, Copy working last and blue. What the
     filters narrow shows under it as chips, only while any is on.
   - The table: no box, no grey tags; its header pins under the row above.
   The page scrolls as one, so a small window still reaches everything. */

const spaced = (n: number) => n.toLocaleString("en-US").replace(/,/g, " ");

const append = (prev: string, more: string) => (prev.trim() ? prev.replace(/\s*$/, "") + "\n" + more : more);

/* The empty box: what to do, then one line of each format (lib/proxyExamples.ts,
   documentation addresses only). Two lines in the morning of 2026-10-12, five since
   that afternoon: a placeholder that shows every format reads better than one that
   explains them. */
const PASTE_HERE = PASTE_LIST_HERE;

/* Why a line is not a proxy, as the parser said it. The parser writes its
   reasons to follow a line number ("line 3: could not read ..."), so the first
   word gets its capital here. A reason quotes the line, or the part of it at
   fault, in backticks, and that part is set in the monospace face; a reason
   that quotes nothing gets the line in front. The first and the last backtick
   bound the quote, so a backtick inside the pasted line cannot split it. */
function Unreadable({ line, reason }: { line: string; reason: string }) {
  const clip = (s: string) => (s.length > 64 ? `${s.slice(0, 61)}...` : s);
  const open = reason.indexOf("`");
  const close = reason.lastIndexOf("`");
  const quotes = open >= 0 && close > open;
  const before = quotes ? reason.slice(0, open) : reason;
  return (
    <li className="text-[12.5px] font-medium leading-snug text-ink-mute">
      {!quotes && <span className="num mr-1.5 font-semibold text-ink">{clip(line)}</span>}
      {before.charAt(0).toUpperCase() + before.slice(1)}
      {quotes && (
        <>
          <span className="num font-semibold text-ink">{clip(reason.slice(open + 1, close))}</span>
          {reason.slice(close + 1)}
        </>
      )}
    </li>
  );
}

/** G: beside the box, what a check tells; once something is in the box, what is in it, in the same places, so
    nothing on the page moves while a list goes in. Under it a file, and Clear. */
/** The line someone is typing in the box right now. It is judged once it is finished: a new line after it, a paste, a
    file, or the box left. Until then a half-typed address is no "line that is not a proxy", and the notice on top does
    not come and go with every key. */
function useLineBeingTyped(box: RefObject<HTMLTextAreaElement | null>, text: string): string | null {
  // A ref, set by the box's own input event before React reads the new text: a state set there, ahead of React's
  // change event, made the box lose what was typed. Leaving the box draws again, so the finished line is judged.
  const typing = useRef(false);
  const [, drawAgain] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onInput = (e: Event) => {
      const kind = (e as InputEvent).inputType ?? "";
      typing.current = kind === "insertText" || kind === "insertCompositionText" || kind.startsWith("delete");
    };
    const onLeave = () => {
      if (!typing.current) return;
      typing.current = false;
      drawAgain((n) => n + 1);
    };
    el.addEventListener("input", onInput);
    el.addEventListener("blur", onLeave);
    return () => {
      el.removeEventListener("input", onInput);
      el.removeEventListener("blur", onLeave);
    };
  });
  const el = box.current;
  if (!typing.current || !el || document.activeElement !== el) return null;
  const at = el.selectionStart ?? text.length;
  const end = text.indexOf("\n", at);
  return text.slice(text.lastIndexOf("\n", at - 1) + 1, end < 0 ? text.length : end).trim() || null;
}

function WhatYouGet({ text, read, nothing, onUpload, onClear }: { text: string; read: ReturnType<typeof readList>; nothing: Nothing | null; onUpload: () => void; onClear: () => void }) {
  const many = (n: number, one: string, more: string) => `${spaced(n)} ${n === 1 ? one : more}`;
  const logins = read.rows.filter((r) => r.auth).length;
  const some = text.trim() !== "";
  return (
    <div className="ckr-get" data-some={some || undefined}>
      <b>{some ? "In your list" : "What you get"}</b>
      {some ? (
        <ul key="list">
          {/* The box is not empty, so why a paste brought nothing is said here. */}
          {nothing && (
            <li key={nothing.at} className="is-warn">
              {nothing.title}
            </li>
          )}
          <li className="is-main">{many(read.rows.length, "proxy", "proxies")}</li>
          {logins > 0 && <li>{logins > 1 && logins === read.rows.length ? "All" : spaced(logins)} with a login</li>}
          {read.duplicates > 0 && <li>{spaced(read.duplicates)} pasted twice</li>}
          {read.unread.length > 0 && <li className="is-warn">{many(read.unread.length, "line left out", "lines left out")}</li>}
        </ul>
      ) : (
        <ul key="get">
          <li>Which ones work</li>
          <li>How fast each answers</li>
          <li>Where each comes out</li>
          <li>How well each hides you</li>
        </ul>
      )}
      <div className="ckr-get-do">
        <button type="button" onClick={onUpload}>
          <Icon.file />
          Choose a file
        </button>
        {some && (
          <button type="button" className="is-quiet" onClick={onClear}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
}

/** After a check, the working ones shown, one press from your proxy list (since 2026-10-17). Once
    they are in it says so, with the way there. A new set of rows asks again. */
function KeepLine({ lines, onKeep, onOpenList }: { lines: string[]; onKeep: (lines: string[]) => Promise<void>; onOpenList?: () => void }) {
  const key = lines.join("\n");
  const [kept, setKept] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const n = lines.length;
  if (kept === key) {
    return (
      <div className="ux-keepline" role="status">
        <span>
          <Icon.check className="h-4 w-4" />
          {n === 1 ? "It is in your proxy list." : `All ${spaced(n)} are in your proxy list.`}
        </span>
        {onOpenList && (
          <button type="button" className="ux-keepline-btn" onClick={onOpenList}>
            Open it
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="ux-keepline">
      <span>{n === 1 ? "You can add it to your proxy list." : `You can add all ${spaced(n)} to your proxy list.`}</span>
      <button
        type="button"
        className="ux-keepline-btn"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void onKeep(lines)
            .then(() => setKept(key))
            .finally(() => setBusy(false));
        }}
      >
        <Icon.plus className="h-4 w-4" />
        {n === 1 ? "Add it" : `Add ${spaced(n)}`}
      </button>
    </div>
  );
}

export default function CheckerConsole({
  settings,
  onSettings,
  onOpenSettings,
  onConnect,
  onSaveGroup,
  onKeep,
  onOpenList,
  seed,
  active = true,
  onHistory,
  names,
}: {
  settings: Settings;
  /** Changes the settings from here (the design round of 2026-12-15). */
  onSettings?: (patch: Partial<Settings>) => void;
  /** Opens the Settings page (the round's "Change"). */
  onOpenSettings?: () => void;
  /** Names given in My proxies, by `host:port`: a checked proxy you named shows its name first. */
  names?: Map<string, string>;
  onConnect?: (raw: string) => void;
  /** Keep the working rows as a group (Proxies, Groups). */
  onSaveGroup?: (lines: string[]) => void;
  /** Keep the working rows in My proxies, each its own; settles once they are in. */
  onKeep?: (lines: string[]) => Promise<void>;
  /** My proxies, where kept rows are. */
  onOpenList?: () => void;
  /** Lines handed over from Connect ("Check this list"), checked on arrival. */
  seed?: { text: string; at: number } | null;
  /** False while another tab is showing: the screen stays alive behind it
      (a run keeps going), but its keyboard shortcuts stand down. */
  active?: boolean;
  /** Open the past runs (History lives inside the Checker since 2026-10-02). */
  onHistory?: () => void;
}) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [checking, setChecking] = useState(false);
  const copied = useCopied();
  const look = usePick("checker");
  /** Why the last press of Paste brought nothing. */
  const [nothing, setNothing] = useState<Nothing | null>(null);
  useEffect(() => setNothing(null), [text]);
  const oneBox = look === "H";
  const beside = look === "G";
  // K (2026-12-26): I's steps and J's settings, and along the top Check, Judges, Your IP and History, the way online
  // checkers sort their parts; ours inside each.
  const tabbed = look === "K";
  const [ckTab, setCkTab] = useState<"check" | "judges" | "ip">("check");
  useEffect(() => setCkTab("check"), [look]);
  // L (2026-12-27): its bar along the top is the page's (CheckerPage.tsx: Check, Settings, History), so the box stands
  // alone: no steps over it, no line under it saying where it checks (Settings says it), no History of its own.
  const barAbove = look === "L" && !isMobile();
  const [dragActive, setDragActive] = useState(false);

  /* Fraud scores, by address, once asked for (the toolbar's "Fraud scores",
     or "Look it up" in a row's sheet). A new list starts without them; the
     session keeps what it asked (lib/fraud.ts), so asking again is free. */
  const [fraud, setFraud] = useState<Map<string, FraudSet>>(() => new Map());
  const [scoring, setScoring] = useState<{ done: number; total: number } | null>(null);
  useEffect(() => {
    if (rows.length === 0) setFraud(new Map());
  }, [rows.length]);
  const scoreFraud = (ips: string[]) => {
    const list = [...new Set(ips)];
    const services = settings.fraudServices;
    if (list.length === 0 || scoring) return;
    // Counted in addresses: one is done once every service turned on answered.
    let answers = 0;
    setScoring({ done: 0, total: list.length });
    void fraudScoresAll(list, services, settings.fraudKeys, (service, found) => {
      answers += found.length;
      setFraud((prev) => {
        const next = new Map(prev);
        for (const r of found) next.set(r.ip, withAnswer(next.get(r.ip), service, r));
        return next;
      });
      setScoring({ done: Math.min(list.length, Math.floor(answers / services.length)), total: list.length });
    }).finally(() => setScoring(null));
  };

  /* One object rather than six pieces of state, which is what lets Reset be
     `setFilters(EMPTY_FILTERS)` instead of six setters that will disagree. */
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);

  /* Publish "a run is in flight" so the updater can refuse to relaunch out from
     under it. Restarting mid-check silently discards every result the user has
     been waiting on, which for a large list can be an hour of work. */
  useEffect(() => {
    setCheckRunning(checking);
    return () => setCheckRunning(false);
  }, [checking]);
  /* Wall-clock start of the current run, and a slow tick that keeps the
     throughput readout moving while the run waits on slow timeouts. */
  const [runStart, setRunStart] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!checking) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 500);
    return () => clearInterval(id);
  }, [checking]);

  const liveRef = useRef<Row[]>([]);
  const dirtyRef = useRef(false);
  const flushTimerRef = useRef<number | null>(null);
  const unlistenRef = useRef<Array<() => void>>([]);
  const cancelledRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  /* The search row pins to the top of the page; the table's header pins under
     it. Its height changes with the window (the row wraps) and with a run (the
     progress line), so it is measured, and handed to the header as --stick. */
  const stickRef = useRef<HTMLDivElement>(null);
  const hasRows = rows.length > 0;
  /* The status line's crossbar (ui/crossbar.ts). Keyed to the rows appearing
     too: the line only exists once there are results. */
  const statusRow = useRef<HTMLElement>(null);
  const statusBar = useRef<HTMLElement>(null);
  useCrossbar(statusRow, statusBar, `${filters.status}:${hasRows}`);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const stick = stickRef.current;
    if (!scroller || !stick) return;
    // Not pinned on a phone (globals.css), so the header pins to the very top there.
    const measure = () =>
      scroller.style.setProperty("--stick", getComputedStyle(stick).position === "sticky" ? `${stick.offsetHeight}px` : "0px");
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(stick);
    return () => ro.disconnect();
  }, [hasRows]);

  const textRef = useRef<HTMLTextAreaElement>(null);
  const readNow = useMemo(() => readList(text), [text]);
  const typed = useLineBeingTyped(textRef, text);
  const listRead = useMemo(() => (typed ? { ...readNow, unread: readNow.unread.filter((u) => !typed.includes(u.line)) } : readNow), [readNow, typed]);
  const parsedCount = listRead.rows.length;

  const cleanup = () => {
    if (flushTimerRef.current !== null) {
      clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    unlistenRef.current.forEach((fn) => fn());
    unlistenRef.current = [];
  };
  useEffect(() => cleanup, []);

  /** Check the text area, or `listOverride` when lines arrive from elsewhere. */
  const run = async (listOverride?: string) => {
    if (checking) return;
    cleanup();
    const base = listOverride ?? text;
    // The sample is the browser preview's demo list, which the simulation "checks". The app
    // itself checks only what the person gave it: never addresses they did not enter.
    const demo = !isTauri() && !base.trim();
    const listText = demo ? SAMPLE : base;
    if (demo) setText(SAMPLE);
    const parsed = parseLines(listText);
    if (parsed.length === 0) return;
    // K's Shuffle: the list in a random order, so the lines of one provider are not asked one after the other.
    if (settings.shuffle) shuffled(parsed);

    setRows(parsed);
    setChecking(true);
    cancelledRef.current = false;
    dirtyRef.current = false;

    const live: Row[] = parsed.map((r) => ({ ...r }));
    liveRef.current = live;
    const startedAt = Date.now();
    setRunStart(startedAt);

    const index = new Map<string, number[]>();
    live.forEach((r, i) => {
      for (const k of new Set([r.raw, `${r.host}:${r.port}`])) {
        const a = index.get(k);
        if (a) a.push(i);
        else index.set(k, [i]);
      }
    });

    flushTimerRef.current = window.setInterval(() => {
      if (dirtyRef.current) {
        dirtyRef.current = false;
        setRows(live.slice());
      }
    }, 80);

    /* Working rows whose traffic leaves somewhere other than the address that
       was dialled (a rotating gateway), by exit. Filled as results arrive. */
    const byExit = new Map<string, number[]>();

    const applyResult = (o: CheckResult) => {
      /* Match on BOTH keys and take the union, not the first that hits.
         The engine deduplicates before checking, so one result may be the only
         answer several pasted rows will ever get, including rows written in a
         different spelling of the same endpoint (`1.2.3.4:80` vs
         `http://1.2.3.4:80`). Falling back to the endpoint key only when the
         raw key missed would leave those rows pending forever, and they would
         then be marked dead at the end of the run: a working proxy shown as
         dead purely because the user pasted it twice. */
      const byRaw = index.get(o.input);
      const byEndpoint = o.ip && o.port != null ? index.get(`${o.ip}:${o.port}`) : undefined;
      if (!byRaw && !byEndpoint) return;
      const hits = byRaw && byEndpoint ? Array.from(new Set([...byRaw, ...byEndpoint])) : (byRaw ?? byEndpoint)!;
      for (const i of hits) {
        if (live[i].status === "pending") {
          live[i] = applyCheck(live[i], o, settings.protocols.https || settings.protocols.socks5);
          dirtyRef.current = true;
          if (exitsElsewhere(live[i])) {
            const exit = live[i].exitIp!;
            const a = byExit.get(exit);
            if (a) a.push(i);
            else byExit.set(exit, [i]);
          }
        }
      }
    };

    const finish = (_cancelled: boolean) => {
      cleanup();
      for (let i = 0; i < live.length; i++) {
        if (live[i].status === "pending") live[i] = { ...live[i], status: "dead" };
      }
      setRows(live.slice());
      setChecking(false);
      const alive = live.filter((r) => r.status === "working").length;
      addRun({ ts: startedAt, total: live.length, alive, durationMs: Date.now() - startedAt });
    };

    /* Locations are looked up beside the check and arrive in waves. A row that
       settled before its wave gets its flag here; a row that settles after
       already carries it in its result. A label is a fact about one address:
       a working row that exits elsewhere takes only its exit's label, every
       other row takes the label of the address that was dialled. */
    const byHost = new Map<string, number[]>();
    live.forEach((r, i) => {
      const a = byHost.get(r.host);
      if (a) a.push(i);
      else byHost.set(r.host, [i]);
    });
    const applyGeo = (labels: GeoLabel[]) => {
      for (const g of labels) {
        for (const i of byExit.get(g.ip) ?? []) {
          live[i] = withGeo(live[i], g);
          dirtyRef.current = true;
        }
        for (const i of byHost.get(g.ip) ?? []) {
          if (exitsElsewhere(live[i])) continue;
          live[i] = withGeo(live[i], g);
          dirtyRef.current = true;
        }
      }
    };

    if (isTauri()) {
      try {
        unlistenRef.current.push(await onResult(applyResult));
        unlistenRef.current.push(await onGeo(applyGeo));
        unlistenRef.current.push(await onDone((d) => finish(d.cancelled)));
        await startChecks({
          proxies: parsed.map((r) => r.raw),
          concurrency: settings.concurrency,
          timeoutMs: settings.timeoutMs,
          retries: settings.retries,
          protocols: protocolList(settings.protocols),
          // Someone's own judge, when one is set (look J's "How it checks"); else HProxy's ladder.
          judgeHttpUrl: settings.judgeUrl.trim() || undefined,
          geoApiUrl: geoApiUrl(settings),
          source: settings.source,
          measureUdp: settings.measureUdp,
          measureSpeed: settings.measureSpeed,
        });
      } catch {
        finish(false);
      }
      return;
    }

    /* Browser preview: seeded simulation through the same pipeline. Seeded from
       the list AND the run number, so the first run on a fresh profile is
       always identical while re-running gives different results. */
    const rng = mulberry32(hashSeed(`${parsed.map((r) => r.raw).join("|")}#${loadRuns().length}`));
    for (let i = 0; i < live.length; i++) {
      if (cancelledRef.current) break;
      await new Promise((r) => setTimeout(r, 12 + Math.floor(rng() * 55)));
      if (live[i].status === "pending") {
        live[i] = simulateRow(live[i], rng);
        // Remembered as the app remembers a run's rows (check.rs, remember_row).
        void import("../../lib/previewPlaces").then((p) => p.demoCheckedRow(live[i]));
        dirtyRef.current = true;
      }
    }
    finish(cancelledRef.current);
  };

  // Preview/screenshot helper: ?demo auto-runs the sample once.
  const demoRan = useRef(false);
  useEffect(() => {
    if (demoRan.current) return;
    const demo = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("demo") : null;
    if (demo !== null && demo !== "connect") {
      demoRan.current = true;
      void run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [pendingSeed, setPendingSeed] = useState<string | null>(null);
  useEffect(() => {
    if (seed?.text) setPendingSeed(seed.text);
  }, [seed]);
  useEffect(() => {
    if (pendingSeed === null || checking) return;
    setText(pendingSeed);
    setPendingSeed(null);
    void run(pendingSeed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSeed, checking]);

  const cancel = async () => {
    if (!checking) return;
    cancelledRef.current = true;
    if (isTauri()) await cancelChecks();
  };

  const working = rows.filter((r) => r.status === "working");
  const dead = rows.filter((r) => r.status === "dead");
  const timeouts = rows.filter((r) => r.status === "timeout");
  const checkedCount = rows.filter((r) => r.status !== "pending").length;
  const avgLatency = working.length
    ? Math.round(working.reduce((a, r) => a + (r.latency ?? 0), 0) / working.length)
    : 0;

  /* How many working rows carry each protocol and each grade: the numbers
     beside the ticks, as in unfx, and the live tallies during a run. */
  const counts = useMemo(() => {
    const proto: Record<string, number> = { http: 0, https: 0, socks4: 0, socks5: 0 };
    const anon: Record<string, number> = { Elite: 0, Anonymous: 0, Transparent: 0 };
    for (const r of rows) {
      if (r.status !== "working") continue;
      const ps = r.protocols?.length ? r.protocols : r.protocol ? [r.protocol.toLowerCase()] : [];
      for (const p of ps) if (p.toLowerCase() in proto) proto[p.toLowerCase()]++;
      if (r.anonymity) anon[r.anonymity]++;
    }
    return { proto, anon };
  }, [rows]);

  /* Throughput + ETA. `tick` is in the dependency list on purpose: it is what
     makes these advance while the run is waiting on slow timeouts. */
  const { rate, etaLabel } = useMemo(() => {
    void tick;
    if (!runStart || !checking || checkedCount === 0) return { rate: 0, etaLabel: null as string | null };
    const elapsedSec = (Date.now() - runStart) / 1000;
    if (elapsedSec < 0.75) return { rate: 0, etaLabel: null };
    const perSec = checkedCount / elapsedSec;
    const left = Math.max(0, rows.length - checkedCount);
    const secs = perSec > 0 ? Math.ceil(left / perSec) : 0;
    const label =
      left === 0 ? null : secs >= 90 ? `about ${Math.ceil(secs / 60)} min left` : `about ${Math.max(1, secs)} s left`;
    return { rate: perSec, etaLabel: label };
  }, [tick, runStart, checking, checkedCount, rows.length]);

  /* Parsed once per render rather than per row. */
  const portRule = useMemo(() => {
    const list = filters.ports
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    return list.length ? { list, allow: filters.portsAllow } : null;
  }, [filters.ports, filters.portsAllow]);

  /* The rows the filters let through, of the status picked in the status line
     (working, not working, or all). */
  const visible = useMemo(() => {
    const allProto = PROTOS.every((p) => filters.proto[p]);
    const allAnon = ANONS.every((a) => filters.anon[a]);
    const q = filters.search.trim().toLowerCase();

    /* Every filter but the status. */
    const match = (r: Row) => {
      if (filters.onlyKeepAlive && !r.keepAlive) return false;
      if (filters.onlyRotating && !r.rotating) return false;
      if (!allProto) {
        const ps = r.protocols ?? (r.protocol ? [r.protocol.toLowerCase()] : []);
        if (!ps.some((p) => filters.proto[p.toLowerCase()])) return false;
      }
      if (!allAnon && (!r.anonymity || !filters.anon[r.anonymity])) return false;
      if (filters.maxLatency < LATENCY_MAX && r.latency != null && r.latency > filters.maxLatency) return false;
      if (filters.countries.length && (!r.cc || !filters.countries.includes(r.cc))) return false;
      if (portRule) {
        const inList = portRule.list.includes(Number(r.port));
        if (portRule.allow !== inList) return false;
      }
      if (q) {
        const hay =
          `${r.host} ${r.port} ${r.cc ?? ""} ${r.country ?? ""} ${r.city ?? ""} ${r.isp ?? ""} ${r.asn ?? ""} ${r.server ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const kept: Row[] = [];
    for (const r of rows) {
      // A row still being checked always shows: hiding it would make the list
      // jump as results land, and it has no attributes to filter on yet.
      if (r.status === "pending") kept.push(r);
      else if (!match(r)) continue;
      else if (filters.status === "all" || (filters.status === "working") === (r.status === "working")) kept.push(r);
    }
    // While it runs rows stay where they landed, so nothing jumps under the pointer; done, the
    // fastest come first.
    kept.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || (checking ? 0 : (a.latency ?? Infinity) - (b.latency ?? Infinity)));
    return kept;
  }, [rows, filters, portRule, checking]);

  /* Country facet, ordered by how many rows each has: every country on the
     list (the Country button's panel has room for all of them, and a search). */
  const countryFacet = useMemo(() => {
    const c = new Map<string, { count: number; name?: string }>();
    for (const r of rows) {
      if (!r.cc) continue;
      const e = c.get(r.cc);
      if (e) e.count++;
      else c.set(r.cc, { count: 1, name: r.country });
    }
    return [...c.entries()].map(([cc, e]) => ({ cc, ...e })).sort((a, b) => b.count - a.count);
  }, [rows]);

  const filteredWorking = visible.filter((r) => r.status === "working");
  const settled = visible.filter((r) => r.status !== "pending");

  // Keyed by what is in it, so a list that changed since says Copy again.
  const listKey = `${filteredWorking.length}:${filteredWorking[0]?.raw ?? ""}:${filteredWorking[filteredWorking.length - 1]?.raw ?? ""}`;
  const copyWorking = () => copied.copy(listKey, toList(filteredWorking));
  const downloadTxt = () => exportTextFile("working-proxies.txt", toList(filteredWorking));
  const downloadWithProtocol = () => exportTextFile("working-proxies-with-protocol.txt", toWithProtocol(filteredWorking));
  const downloadHostPort = () => exportTextFile("working-proxies-host-port.txt", toHostPort(filteredWorking));
  /* Exports live in lib/export.ts, with tests. */
  const downloadCsv = () => exportTextFile("proxy-check-results.csv", toCsv(visible), "text/csv");
  const downloadJson = () => exportTextFile("proxy-check-results.json", toJson(visible), "application/json");

  const goRef = useRef<HTMLButtonElement>(null);
  /* Typing in by hand opens the list before there is anything in it. */

  /* Ctrl+V anywhere on the tab pastes into the list, unless a field has the
     keyboard (the search, the ports). The paste event carries the text, so
     this needs no clipboard permission. */
  useEffect(() => {
    if (!active) return;
    const onPasteAnywhere = (e: ClipboardEvent) => {
      if (rows.length > 0) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, [contenteditable]") || t.isContentEditable)) return;
      const pasted = e.clipboardData?.getData("text") ?? "";
      if (!pasted.trim()) return;
      e.preventDefault();
      setText((prev) => append(prev, pasted));
    };
    document.addEventListener("paste", onPasteAnywhere);
    return () => document.removeEventListener("paste", onPasteAnywhere);
  }, [active, rows.length]);
  const onUpload = async () => {
    const t = await importProxyFile();
    if (t) setText((prev) => append(prev, t));
  };
  const dragOn = (e: DragEvent) => {
    e.preventDefault();
    if (!dragActive) setDragActive(true);
  };
  const dragOff = (e: DragEvent) => {
    // Leaving for a child of the page is not leaving the page.
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragActive(false);
  };
  const onDropFiles = (e: DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      file.text().then((t) => setText((prev) => append(prev, t)));
      return;
    }
    const t = e.dataTransfer.getData("text");
    if (t) setText((prev) => append(prev, t));
  };

  /* Keyboard control. Ctrl+Enter deliberately works from inside the text area
     (that is where you are when you want to run), and Escape only intercepts
     while a check is actually in flight. */
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key === "Enter") {
        e.preventDefault();
        // L asks about lines that are no proxy first, as its Check does.
        if (look === "L" && rows.length === 0) checkKey.current();
        else void run();
      } else if (e.key === "Escape" && checking) {
        e.preventDefault();
        void cancel();
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === "f" && rows.length > 0) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "c" && filteredWorking.length > 0) {
        e.preventDefault();
        copyWorking();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, checking, rows.length, filteredWorking.length, text, settings]);

  // The round's pieces on the empty screen.
  const seconds = Math.round(settings.timeoutMs / 1000);
  // J: an own judge is being set (its address may still be empty while it is typed).
  const [ownJudge, setOwnJudge] = useState(() => !!settings.judgeUrl.trim());
  const protoButtons = (
    <div className="ckr-protos-row" role="group" aria-label="Protocols to check">
      {PROTO_NAMES.map(([k, name]) => (
        <button
          key={k}
          type="button"
          aria-pressed={settings.protocols[k]}
          data-on={settings.protocols[k] || undefined}
          onClick={() => onSettings?.({ protocols: { ...settings.protocols, [k]: !settings.protocols[k] } })}
        >
          {name}
        </button>
      ))}
    </div>
  );
  // K: every protocol (the default), or the ones chosen, with the four buttons under it.
  const everyProtocol = PROTO_NAMES.every(([k]) => settings.protocols[k]);
  const [choosing, setChoosing] = useState(() => !everyProtocol);
  const protoChoice = (
    <>
      <div className="ckr-pick2" role="radiogroup" aria-label="Protocols">
        <button
          type="button"
          role="radio"
          aria-checked={!choosing}
          onClick={() => {
            setChoosing(false);
            onSettings?.({ protocols: { http: true, https: true, socks4: true, socks5: true } });
          }}
        >
          All protocols
        </button>
        <button type="button" role="radio" aria-checked={choosing} onClick={() => setChoosing(true)}>
          Choose
        </button>
      </div>
      {choosing && protoButtons}
    </>
  );
  const pasteClipboard = () => {
    void navigator.clipboard
      ?.readText()
      .then((t) => t && setText((now) => (now.trim() ? `${now.trimEnd()}\n${t}` : t)))
      .catch(() => textRef.current?.focus());
  };

  // G's one big button always does the next thing: with nothing in the box it brings what was copied, then it checks.
  const pasteOrCheck = () => {
    if (parsedCount > 0) return void run();
    textRef.current?.focus({ preventScroll: true });
    void pasteCopied().then((copied) => {
      if (typeof copied !== "string") return setNothing(copied);
      setText((now) => append(now, copied));
      goRef.current?.focus({ preventScroll: true });
    });
  };
  // L's paste button: what was copied goes into the box; nothing copied, or no proxies in it, its half says so.
  const pasteInto = () => {
    textRef.current?.focus({ preventScroll: true });
    void pasteCopied().then((copied) => {
      if (typeof copied !== "string") return setNothing(copied);
      setText((now) => append(now, copied));
    });
  };
  // L (2026-12-31): lines that are no proxy are asked about first, then taken out of the list and the rest checked.
  const [cleanAsk, setCleanAsk] = useState(false);
  const cleanAndCheck = () => {
    const kept = readNow.rows.map((r) => r.raw).join("\n");
    setCleanAsk(false);
    setText(kept);
    void run(kept);
  };
  // The other versions' Check stays blue: with nothing in the box yet, a press puts the cursor there.
  const checkOrAsk = () => {
    if (parsedCount > 0) {
      if (look === "L" && readNow.unread.length > 0) return setCleanAsk(true);
      return void run();
    }
    textRef.current?.focus();
  };
  const checkKey = useRef(checkOrAsk);
  checkKey.current = checkOrAsk;
  const checkWords = parsedCount > 0 ? `Check ${spaced(parsedCount)} ${parsedCount === 1 ? "proxy" : "proxies"}` : "Check";

  if (rows.length === 0) {
    return (
      <div className="relative h-full overflow-y-auto" onDragOver={dragOn} onDragLeave={dragOff} onDrop={onDropFiles}>
        <div className="ux-page mx-auto flex min-h-full max-w-[1600px] flex-col gap-3 px-6 pb-6 pt-1.5 max-sm:px-3">
          <Card tone="flat" fill pad="roomy">
            <div className={cx("ckr-head flex items-center gap-3", SIDE ? "justify-end" : "justify-between")}>
              {/* In the sidebar frame the sidebar names the page: no title takes the room. */}
              {!SIDE && <h1 className="ux-pagetitle text-[24px] font-extrabold tracking-[-0.02em] text-ink">Check your proxies</h1>}
              {onHistory && !tabbed && !barAbove && (
                <Button variant="text" onClick={onHistory}>
                  <Icon.clock className="h-4 w-4" />
                  History
                </Button>
              )}
              {ROUND && (
                <button type="button" className="ckr-btn ckr-top-check" onClick={checkOrAsk} title="Ctrl+Enter">
                  {checkWords}
                </button>
              )}
            </div>
            {tabbed && (
              <div className="ckr-tabs" role="tablist" aria-label="The Checker">
                {(
                  [
                    ["check", "Check"],
                    ["judges", "Judges"],
                    ["ip", "Your IP"],
                  ] as const
                ).map(([k, name]) => (
                  <button key={k} type="button" role="tab" aria-selected={ckTab === k} onClick={() => setCkTab(k)}>
                    {name}
                  </button>
                ))}
                {onHistory && (
                  <button type="button" role="tab" aria-selected={false} onClick={onHistory}>
                    History
                  </button>
                )}
              </div>
            )}
            {/* K: the tab's own part in place of the list; display: contents, so the other looks lay out as before. */}
            <div className="ckr-body" data-tab={tabbed ? ckTab : undefined}>
            {tabbed && ckTab === "judges" && <JudgesPanel settings={settings} onSettings={onSettings} />}
            {tabbed && ckTab === "ip" && <YourIp />}
            {/* Lines that are no proxy are said first, on top, where nobody overlooks them. */}
            {listRead.unread.length > 0 && (
              <div className="ckr-unread" role="status">
                <p>
                  <Icon.warning />
                  {listRead.unread.length === 1
                    ? "1 line is not a proxy and is left out"
                    : `${spaced(listRead.unread.length)} lines are not proxies and are left out`}
                </p>
                <ul>
                  {listRead.unread.slice(0, 3).map((u, i) => (
                    <Unreadable key={i} line={u.line} reason={u.reason} />
                  ))}
                  {listRead.unread.length > 3 && <li className="text-ink-soft">and {spaced(listRead.unread.length - 3)} more</li>}
                </ul>
              </div>
            )}
            {ROUND && <p className="ckr-what">Each one is tested: does it work, how fast, where it comes out, and how well it hides you.</p>}
            {ROUND && (
              <p className="ckr-steps">
                Paste or drop your list <Icon.arrowRight /> we detect every proxy in it <Icon.arrowRight /> you see which work
              </p>
            )}
            {/* The list on the left, a file on the right, a hairline between (since 2026-10-22: the
                file's side is a big half of the box, no small button). A click on the right half opens
                a file, so it is the way in without dragging. */}
            {ROUND && active && (
              <div data-vs-section="checker" data-vs-label="Checker" data-vs-quiet>
                <span data-vs-variant="A" data-vs-name="Today" data-vs-shown />
                {/* L is the look that ships (2026-12-31); B to K left the row. */}
                <span data-vs-variant="L" data-vs-name="One bar on top (Check, Settings, History), the box in two halves a line apart" />
              </div>
            )}
            {ROUND && (
              <div className="ckr-tools">
                <button type="button" onClick={pasteClipboard}>
                  <Icon.clipboard />
                  Paste what I copied
                </button>
                <button type="button" onClick={() => void onUpload()}>
                  <Icon.file />
                  Choose a file
                </button>
              </div>
            )}
            {oneBox ? (
              <div className="ux-listbox ckr-one mt-3" data-dragging={dragActive ? "" : undefined}>
                <div className="relative min-h-[200px] min-w-0 flex-1">
                  <TextArea value={text} onChange={setText} placeholder="" label="Proxy list" inputRef={textRef} />
                  {!text && <PasteHint file />}
                </div>
                <div className="ckr-foot">
                  {text.trim() && (
                    <span className="say num">
                      <b>{spaced(parsedCount)}</b> {parsedCount === 1 ? "proxy" : "proxies"}
                      {listRead.rows.some((r) => r.auth) && <>, {spaced(listRead.rows.filter((r) => r.auth).length)} with a login</>}
                      {listRead.duplicates > 0 && <>, {spaced(listRead.duplicates)} pasted twice</>}
                    </span>
                  )}
                  {text.trim() && (
                    <button type="button" className="px-word" onClick={() => setText("")}>
                      Clear
                    </button>
                  )}
                  <button type="button" className="px-word is-strong file" onClick={() => void onUpload()}>
                    <Icon.file />
                    Choose a file
                  </button>
                  <button type="button" className="px-add" onClick={checkOrAsk} title="Ctrl+Enter">
                    {checkWords}
                  </button>
                </div>
              </div>
            ) : beside ? (
              <>
                <div className="ux-listbox ckr-two mt-3" data-dragging={dragActive ? "" : undefined}>
                  <div className="ckr-in">
                    <TextArea value={text} onChange={setText} placeholder="" label="Proxy list" inputRef={textRef} />
                    {!text && (
                      <div className="ckr-hint" aria-hidden="true">
                        {/* A press that brought nothing says why, coming up again with each one. */}
                        <b key={nothing?.at ?? "paste"} data-asked={nothing ? "" : undefined}>
                          {nothing?.title ?? "Paste your proxies here."}
                        </b>
                        <span>{nothing?.words ?? "We detect them automatically, in any format, one per line."}</span>
                        <code>
                          <span>198.51.100.7:8080</span> <span>user:pass@203.0.113.24:3128</span> <span>socks5://192.0.2.44:1080</span>
                        </code>
                      </div>
                    )}
                  </div>
                  <WhatYouGet text={text} read={listRead} nothing={nothing} onUpload={() => void onUpload()} onClear={() => setText("")} />
                </div>
                <button ref={goRef} type="button" className="ckr-btn ckr-wide" onClick={pasteOrCheck} title={parsedCount > 0 ? "Ctrl+Enter" : "Takes what is on your clipboard"}>
                  {parsedCount > 0 ? checkWords : "Paste what I copied"}
                </button>
              </>
            ) : (
            <div className="ux-listbox mt-4 min-h-[260px] flex-1">
              <div className="relative min-h-[200px] min-w-0 flex-1">
                <TextArea value={text} onChange={setText} placeholder={PASTE_HERE} label="Proxy list" inputRef={textRef} />
                {!text.trim() && barAbove && (
                  // L (2026-12-31): the box's left half said the way its right half says (DropZone): a mark, what goes
                  // here, "or", a button the same as Choose a file, and the shortcut. It gives way to the first line.
                  <div className="ckr-hint" data-call="">
                    <Icon.clipboard className="mark" />
                    {/* A press that brought nothing says why, coming up again with each one. */}
                    <b key={nothing?.at ?? "paste"} data-asked={nothing ? "" : undefined}>
                      {nothing?.title ?? "Paste your proxies here"}
                    </b>
                    <span className="or">or</span>
                    <button type="button" className="ckr-hint-paste" onClick={pasteInto}>
                      Paste what I copied
                    </button>
                    <span className="kinds">{nothing?.words ?? `${onMac() ? "⌘V" : "Ctrl+V"} works too`}</span>
                  </div>
                )}
                {ROUND && !text.trim() && !barAbove && (
                  <div className="ckr-hint" aria-hidden="true">
                    <b>Paste your proxies here.</b>
                    <span>We detect them automatically, in any format, one per line.</span>
                    <code>198.51.100.7:8080 · user:pass@203.0.113.24:3128 · socks5://192.0.2.44:1080</code>
                    <span className="ckr-hint-file">Or drop a file here.</span>
                  </div>
                )}
              </div>
              <DropZone dragging={dragActive} onChoose={() => void onUpload()} />
              {ROUND && (
                <div className="ckr-side">
                  <div className="ckr-set">
                    <b>Protocols</b>
                    {tabbed ? protoChoice : protoButtons}
                  </div>
                  <div className="ckr-set">
                    <b>
                      Wait per proxy <span className="num">{seconds} s</span>
                    </b>
                    <Range value={seconds} onChange={(v) => onSettings?.({ timeoutMs: Math.max(1000, v * 1000) })} min={1} max={MAX_WAIT_SECONDS} label="Wait per proxy" />
                  </div>
                  <div className="ckr-set">
                    <b>
                      Checks at once <span className="num">{settings.concurrency}</span>
                    </b>
                    <Range value={settings.concurrency} onChange={(v) => onSettings?.({ concurrency: v })} min={1} max={MAX_CONCURRENCY} label="Checks at once" />
                  </div>
                  {/* J (2026-12-26): the judge, the tries and where it runs, beside the list; K keeps the judge in its tab. */}
                  {!tabbed && (
                  <div className="ckr-set ckr-set-j">
                    <b>Judge</b>
                    <div className="ckr-pick2" role="radiogroup" aria-label="Judge">
                      {(
                        [
                          ["ours", "HProxy"],
                          ["own", "My own"],
                        ] as const
                      ).map(([k, name]) => (
                        <button
                          key={k}
                          type="button"
                          role="radio"
                          aria-checked={k === "own" ? ownJudge : !ownJudge}
                          onClick={() => {
                            setOwnJudge(k === "own");
                            if (k === "ours") onSettings?.({ judgeUrl: "" });
                          }}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                    {ownJudge && (
                      <input
                        className="ckr-judge"
                        value={settings.judgeUrl}
                        onChange={(e) => onSettings?.({ judgeUrl: e.target.value })}
                        placeholder="http://judge.example.com/echo"
                        aria-label="Your judge's address"
                        spellCheck={false}
                      />
                    )}
                  </div>
                  )}
                  <div className="ckr-set ckr-set-j">
                    <b>Tries per proxy</b>
                    <div className="ckr-pick2" role="radiogroup" aria-label="Tries per proxy">
                      {[1, 2, 3].map((n) => (
                        <button key={n} type="button" role="radio" aria-checked={settings.retries + 1 === n} onClick={() => onSettings?.({ retries: n - 1 })}>
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="ckr-set ckr-set-j">
                    <b>Checked from</b>
                    <div className="ckr-pick2" role="radiogroup" aria-label="Checked from">
                      {(
                        [
                          ["local", "This computer"],
                          ["api", "HProxy's servers"],
                        ] as const
                      ).map(([k, name]) => (
                        <button key={k} type="button" role="radio" aria-checked={settings.source === k} onClick={() => onSettings?.({ source: k })}>
                          {name}
                        </button>
                      ))}
                    </div>
                    {settings.source !== "local" && <small>Your list, logins too, goes to HProxy's servers for the check.</small>}
                  </div>
                  {tabbed && (
                    <div className="ckr-set ckr-set-j">
                      <Check on={settings.shuffle} onChange={(v) => onSettings?.({ shuffle: v })} label="Shuffle the order" />
                    </div>
                  )}
                </div>
              )}
            </div>
            )}
            {ROUND && !oneBox && !beside && <div className="ckr-protos">{protoButtons}</div>}
            {cleanAsk && <CleanAsk bad={readNow.unread} good={readNow.rows.length} onYes={cleanAndCheck} onNo={() => setCleanAsk(false)} />}
            {/* The count and Check under the box; L, the look that ships, draws it in the installed app too (2026-12-31). */}
            {(ROUND || look === "L") && !oneBox && !beside && (
              <div className="ckr-row">
                {text.trim() && (
                  <button type="button" className="px-word" onClick={() => setText("")}>
                    Clear
                  </button>
                )}
                {parsedCount > 0 && (
                  <span className="ckr-count">
                    <b>{spaced(parsedCount)}</b> {parsedCount === 1 ? "proxy found" : "proxies found"}
                    {listRead.duplicates > 0 && <>, {spaced(listRead.duplicates)} twice</>}
                  </span>
                )}
                <button type="button" className="ckr-btn" onClick={checkOrAsk} title="Ctrl+Enter">
                  {checkWords}
                </button>
              </div>
            )}

            {!oneBox && !beside && (
            <div className="ckr-a-row mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button variant="solid" size="lg" onClick={() => void run()} title="Ctrl+Enter" disabled={parsedCount === 0}>
                <Icon.listCheck className="h-[18px] w-[18px]" />
                {parsedCount > 0 ? `Check ${spaced(parsedCount)}` : "Check"}
              </Button>
              {/* What the box holds, and Clear beside it: one group, so on a
                  phone it moves under the buttons as one line. The count may
                  wrap there: a long list's numbers do not fit on one line. */}
              {text.trim() && (
                <div className="ml-auto flex items-center gap-x-3 max-sm:w-full max-sm:justify-between">
                  <span className="num text-[13px] font-semibold text-ink-mute">
                    <b className="text-ink">{spaced(parsedCount)}</b> {parsedCount === 1 ? "proxy" : "proxies"}
                    {listRead.rows.some((r) => r.auth) && <>, {spaced(listRead.rows.filter((r) => r.auth).length)} with a login</>}
                    {listRead.duplicates > 0 && <>, {spaced(listRead.duplicates)} pasted twice</>}
                  </span>
                  <Button variant="text" onClick={() => setText("")}>
                    Clear
                  </Button>
                </div>
              )}
            </div>
            )}


            {ROUND && (
              <p className="ckr-sum">
                <b className="ckr-sum-protos">
                  {PROTO_NAMES.filter(([k]) => settings.protocols[k])
                    .map(([, n]) => n)
                    .join(", ") || "No protocol"}
                </b>
                <span className="ckr-sum-protos" aria-hidden="true">
                  ·
                </span>
                {seconds} s per proxy
                <span aria-hidden="true">·</span>
                {spaced(settings.concurrency)} at once
                <button type="button" onClick={() => onOpenSettings?.()}>
                  Change
                </button>
              </p>
            )}

            {/* Where the list goes, in three words; the whole sentence behind the "i". L: its Settings tab says it. */}
            {!barAbove && (
              <p className="mt-4 flex items-center gap-1.5 text-[13px] font-semibold text-ink-soft">
                <Icon.shield className="h-3.5 w-3.5" />
                {whereChecked(settings)}
                <InfoTip label="where your list goes">{whatLeaves(settings)}</InfoTip>
              </p>
            )}
            </div>
          </Card>

          {/* The "What you have learned so far" panel was removed 2026-10-04 (off the screen
              since 2026-09-24: it read as noise); it is in git history. */}

        </div>
        {/* A file held over the page: the box's right half says where it goes (ui/DropZone.tsx);
            a drop anywhere on the page still loads it. */}
      </div>
    );
  }

  const pct = rows.length ? Math.round((checkedCount / rows.length) * 100) : 0;
  const failed = dead.length + timeouts.length;
  const showStatus = (s: Status) => setFilters((f) => ({ ...f, status: s }));
  /* Another list: back to the empty box with the cursor in it; this run stays in History. */
  const newCheck = () => {
    setRows([]);
    setText("");
    setFilters(EMPTY_FILTERS);
    window.setTimeout(() => textRef.current?.focus(), 0);
  };
  /* The same list again, every row from the start. */
  const checkAgain = () => void run(rows.map((r) => r.raw).join("\n"));
  const STATUSES: readonly (readonly [Status, string, number])[] = [
    ["working", "Working", working.length],
    ["failed", "Not working", failed],
    ["all", "All", rows.length],
  ];

  /* The table's last line, only when nothing shows: why, and the way back. The
     status line says how many there are of each, so a full list needs no line
     under it; while a run is in flight the rows being checked are on it. */
  const end =
    checking || visible.length > 0 ? null : activeFilterCount(filters) > 0 || filters.search.trim() ? (
      <>
        Nothing here matches these filters.
        <button type="button" className="ux-link" onClick={() => setFilters((f) => ({ ...EMPTY_FILTERS, status: f.status }))}>
          Reset them <Icon.arrowRight className="h-3.5 w-3.5" />
        </button>
      </>
    ) : filters.status === "working" ? (
      <>
        None of them works.
        <button type="button" className="ux-link" onClick={() => showStatus("failed")}>
          See why <Icon.arrowRight className="h-3.5 w-3.5" />
        </button>
      </>
    ) : filters.status === "failed" ? (
      "Every one of them works."
    ) : null;

  return (
    <div ref={scrollRef} className="h-full overflow-y-auto">
      <div className="ux-page mx-auto flex max-w-[1600px] flex-col gap-3 px-6 pb-6 pt-1.5 max-sm:px-3">
        {/* Which proxies show: words on a hairline, the current one with the H's crossbar
            under it (ui/crossbar.ts), like Proxies' parts. At the right, while it checks,
            how far, how fast, how long is left; then the average. */}
        <div className="ux-statusline">
        <nav ref={statusRow} className="ux-pagetabs is-small" aria-label="Which proxies show">
          {STATUSES.map(([id, name, n]) => (
            <button
              key={id}
              type="button"
              aria-current={filters.status === id ? "page" : undefined}
              onClick={() => showStatus(id)}
              title={id === "working" && working.length > 0 ? `${spaced(avgLatency)} ms on average` : undefined}
            >
              {name}
              <span className="count num">
                <Roll value={spaced(n)} />
              </span>
            </button>
          ))}
          <i ref={statusBar} className="ux-pagetabs-bar" aria-hidden="true" />
        </nav>
          {/* At the right, the page's own actions (2026-10-12, so a new check is one press
              away): while a run goes, how far it is and
              Stop; then Check again, New check and History. */}
          <div className="aside">
            {checking ? (
              <>
                <span className="num">
                  <b>{spaced(checkedCount)}</b> of <b>{spaced(rows.length)}</b>
                  {rate > 0 ? ` · ${rate >= 10 ? Math.round(rate) : rate.toFixed(1)} per second` : ""}
                  {etaLabel ? ` · ${etaLabel}` : ""}
                </span>
                <Button variant="danger" size="sm" onClick={() => void cancel()} title="Esc">
                  <Icon.power className="h-4 w-4" />
                  Stop
                </Button>
              </>
            ) : (
              <>
                <Button variant="text" size="sm" onClick={checkAgain} title="Check the same list again">
                  <Icon.refresh className="h-4 w-4" />
                  Check again
                </Button>
                <Button variant="text" size="sm" onClick={newCheck} title="Check another list (this one stays in History)">
                  <Icon.plus className="h-4 w-4" />
                  New check
                </Button>
                {onHistory && !barAbove && (
                  <Button variant="text" size="sm" onClick={onHistory}>
                    <Icon.clock className="h-4 w-4" />
                    History
                  </Button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Pinned while the list scrolls: the search, the filters and the actions in one row,
            what the filters narrow under it; along its top edge, while a check runs, a thin
            bar fills up. */}
        <div ref={stickRef} className="ux-stick -my-1.5 flex flex-col gap-2 pb-3 pt-2">
          <div className="ux-runbar" data-shown={checking || undefined} aria-hidden="true">
            <i style={{ transform: `scaleX(${checking ? pct / 100 : 1})` }} />
          </div>
          <div className="ux-tools">
            <span className="search">
              <Input
                icon="search"
                value={filters.search}
                onChange={(v) => {
                  setFilters((f) => ({ ...f, search: v }));
                  if (v.trim()) countFeature("search");
                }}
                placeholder="Search address or country"
                label="Search the results (address, country, city, network)"
                inputRef={searchRef}
              />
            </span>
            <FilterButton filters={filters} setFilters={setFilters} counts={counts} countries={countryFacet} />
            <span className="actions">
            <Button
              variant="text"
              onClick={() => scoreFraud(filteredWorking.map((r) => scoredIp(r)).filter((ip): ip is string => !!ip))}
              disabled={!!scoring || filteredWorking.length === 0}
              title={`Fraud score of every working proxy shown, from ${settings.fraudServices.map((id) => fraudService(id).name).join(" and ")}`}
            >
              <Icon.shield className="h-4 w-4" />
              {scoring ? (
                `${spaced(scoring.done)} of ${spaced(scoring.total)}`
              ) : (
                <span>
                  Fraud<span className="max-[480px]:hidden"> scores</span>
                </span>
              )}
            </Button>
            <Dropdown
              label="Export"
              variant="text"
              icon={<Icon.download className="h-4 w-4" />}
              disabled={settled.length === 0}
              items={[
                { label: "Working list as .txt", note: "as you gave them, with the logins, one per line", onClick: downloadTxt },
                { label: "Working list with the protocol", note: "socks5://host:port, logins kept: how other tools read a list", onClick: downloadWithProtocol },
                { label: "Working list as host:port", note: "no logins, the way public lists are shared", onClick: downloadHostPort },
                { label: "Every row shown as .csv", note: "every column", onClick: downloadCsv },
                { label: "Every row shown as .json", note: "every column, with the timings", onClick: downloadJson },
                ...(onSaveGroup && filteredWorking.length > 0
                  ? [
                      {
                        label: "Save the working ones as a group",
                        note: "then connect through them in one click",
                        onClick: () => onSaveGroup(filteredWorking.map((r) => r.raw)),
                      },
                    ]
                  : []),
              ]}
            />
            <Button variant="solid" onClick={copyWorking} disabled={filteredWorking.length === 0} title="Ctrl+Shift+C">
              {copied.did(listKey) === "yes" ? <Icon.check className="h-4 w-4" /> : <Icon.copy className="h-4 w-4" />}
              {copied.did(listKey) ? (
                copied.did(listKey) === "yes" ? `Copied ${spaced(filteredWorking.length)}` : "Not copied"
              ) : (
                <span>
                  Copy {spaced(filteredWorking.length)}
                  {/* A phone keeps the number; the word would wrap the row. */}
                  <span className="max-[480px]:hidden"> working</span>
                </span>
              )}
            </Button>
            </span>
          </div>
          <ActiveFilters filters={filters} setFilters={setFilters} shown={visible.length} />
          {onKeep && !checking && filteredWorking.length > 0 && (
            <KeepLine lines={filteredWorking.filter((r) => r.carries !== false).map((r) => r.raw)} onKeep={onKeep} onOpenList={onOpenList} />
          )}
        </div>

        <ResultsTable
          rows={rows}
          visible={visible}
          checking={checking}
          scrollRef={scrollRef}
          end={end}
          onConnectRow={onConnect ? (r) => onConnect(r.raw) : undefined}
          fraud={fraud}
          onFraud={scoreFraud}
          names={names}
        />
      </div>
    </div>
  );
}

/** Before L checks a list with lines that are no proxy (2026-12-31): how many, the first of them, and that they are
    taken out of the list before the rest is checked. Going on in our blue; Escape and a press beside it keep the list as
    it is. Over the whole window (a portal: the page area holds its own fixed boxes). */
function CleanAsk({ bad, good, onYes, onNo }: { bad: { line: string }[]; good: number; onYes: () => void; onNo: () => void }) {
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    yes.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onNo();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onNo]);
  const n = bad.length;
  return createPortal(
    <>
      <div className="ux-dialog-scrim" data-scrim="true" onClick={onNo} />
      <div className="ux-dialog ux-ask ckr-clean rise-in" role="alertdialog" aria-modal="true" aria-labelledby="ckr-clean-title" aria-describedby="ckr-clean-words">
        <b id="ckr-clean-title">{n === 1 ? "1 line is not a proxy we can use" : `${spaced(n)} lines are not proxies we can use`}</b>
        <ul className="ckr-clean-lines">
          {bad.slice(0, 3).map((u, i) => (
            <li key={i}>{u.line}</li>
          ))}
          {n > 3 && <li className="more">and {spaced(n - 3)} more</li>}
        </ul>
        <p id="ckr-clean-words">
          We take {n === 1 ? "it" : "them"} out of your list and check the other {spaced(good)}.
        </p>
        <div className="ux-ask-do">
          <button type="button" className="ux-ask-no" onClick={onNo}>
            Keep editing
          </button>
          <button ref={yes} type="button" className="ux-ask-yes" onClick={onYes}>
            Clean up and check
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

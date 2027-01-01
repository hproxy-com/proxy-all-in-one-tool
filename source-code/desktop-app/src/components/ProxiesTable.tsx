import { useEffect, useMemo, useRef, useState } from "react";
import { formatAgo, formatBytes, spacedN } from "../lib/connect";
import { dayWords, lastCheckWords, todayHere, type Place, type ProxyView, nextGroupName } from "../lib/places";
import { useConnection } from "./connect/connection";
import { Speed } from "./connect/PlaceRow";
import { rowProblem, rowState, rowStopped } from "./connect/rowState";
import { Flag, Icon } from "./ui";

/* The Proxies page's look H (lib/picks.ts "proxies", since 2026-12-26): your proxies as one table (since 2026-12-27 the
   only way: the cards and their switch went); the table's columns are yours to pick (the protocol, where it comes out,
   its speed, the data it carried, when it was used last and more), and a press on a column's name sorts by it. A
   narrow window keeps the table, with the columns that fit. A press on a row's button connects through it. The page's head says which kind you look at (Proxies or Groups, ProxiesPage.tsx). The box to
   add and the careful way to take out the dead ones stand above it (Destinations.tsx). Styles: styles/pages.css,
   "Proxies, H". */

type Col = "protocol" | "where" | "speed" | "data" | "last" | "uses" | "login" | "note" | "expires";
type SortKey = "name" | "speed" | "data" | "last" | "uses";

/** `least`: the narrowest a column may get, for fitting the chosen ones into the width there is. */
const COLS: readonly { id: Col; name: string; width: string; least: number; sort?: SortKey }[] = [
  { id: "protocol", name: "Protocol", width: "90px", least: 90 },
  { id: "where", name: "Comes out in", width: "minmax(0, 1.4fr)", least: 150 },
  { id: "speed", name: "Speed", width: "110px", least: 110, sort: "speed" },
  { id: "data", name: "Data used", width: "110px", least: 110, sort: "data" },
  { id: "last", name: "Last used", width: "120px", least: 120, sort: "last" },
  { id: "uses", name: "Times used", width: "100px", least: 100, sort: "uses" },
  { id: "login", name: "Login", width: "minmax(0, 1fr)", least: 120 },
  { id: "note", name: "Note", width: "minmax(0, 1.2fr)", least: 140 },
  { id: "expires", name: "Last day", width: "120px", least: 120 },
];
/** Which chosen columns give way first when the window is too narrow for all of them; the name, where it comes out
    and its speed stay longest. */
const GIVES_WAY: readonly Col[] = ["note", "login", "expires", "uses", "protocol", "last", "data", "where", "speed"];
/** The tick's column, the proxy's own column at its narrowest, the button's, the row's gaps and padding. */
const TICK = 40;
const NAME_LEAST = 210;
const BUTTON = 130;
const GAP = 16;
const PAD = 24;
/** Narrower than this, the table draws tighter: a smaller tick column, a button as wide as its word, no column picker. */
const TIGHT_BELOW = 620;

/** The chosen columns that fit `width` (all of them while it is unknown). */
export function fitting(chosen: readonly Col[], width: number): Col[] {
  if (!width) return [...chosen];
  const keep = [...chosen];
  const need = () => PAD + TICK + NAME_LEAST + BUTTON + GAP * (keep.length + 2) + keep.reduce((n, c) => n + (COLS.find((x) => x.id === c)?.least ?? 0), 0);
  for (const c of GIVES_WAY) {
    if (need() <= width) break;
    const at = keep.indexOf(c);
    if (at >= 0) keep.splice(at, 1);
  }
  return keep;
}
const FIRST_COLS: readonly Col[] = ["protocol", "where", "speed", "data", "last"];
const COLS_KEY = "hproxy-proxies-columns";

function kept<T>(key: string, fallback: T, ok: (v: unknown) => v is T): T {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return ok(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
const keep = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* a private window: for this run */
  }
};

const protoOf = (s: ProxyView): string => (s.scheme ? s.scheme.toUpperCase().replace("SOCKS5H", "SOCKS5") : s.last?.way ? s.last.way.toUpperCase() : "");
const usedOf = (s: ProxyView): number | null => (s.usage ? s.usage.up + s.usage.down : null);
const matches = (s: ProxyView, q: string): boolean => !q || [s.address, s.name ?? "", s.user ?? "", s.last?.place ?? "", s.note ?? ""].some((w) => w.toLowerCase().includes(q));

export default function ProxiesTable({ onGroupMade }: { onGroupMade?: (id: string) => void }) {
  const { destinations: d } = useConnection();
  // Ticked rows, for Make a group (2026-12-26): a group out of proxies already saved. The name is asked in the bar.
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [naming, setNaming] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [madeProblem, setMadeProblem] = useState<string | null>(null);
  const tick = (id: string) =>
    setTicked((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const [cols, setColsState] = useState<Col[]>(() =>
    kept<Col[]>(COLS_KEY, [...FIRST_COLS], (v): v is Col[] => Array.isArray(v) && v.every((c) => COLS.some((x) => x.id === c))),
  );
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const [picking, setPicking] = useState(false);
  // The width the table has, for the columns that fit it (ResizeObserver: the window, the side bar, a split).
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // Drawn only once there are proxies (the return below): measured from then on.
  const drawn = d.proxies.length > 0;
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const seen = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    seen.observe(el);
    return () => seen.disconnect();
  }, [drawn]);
  const pick = useRef<HTMLDivElement>(null);
  const flip = (c: Col) => {
    const next = cols.includes(c) ? cols.filter((x) => x !== c) : COLS.filter((x) => cols.includes(x.id) || x.id === c).map((x) => x.id);
    setColsState(next);
    keep(COLS_KEY, next);
  };
  // The column menu closes on a press beside it or Escape.
  useEffect(() => {
    if (!picking) return;
    const away = (e: MouseEvent) => {
      if (!pick.current?.contains(e.target as Node)) setPicking(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPicking(false);
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", key);
    };
  }, [picking]);

  const list = useMemo(() => {
    const found = d.proxies.filter((s) => matches(s, q.trim().toLowerCase()));
    if (!sort) return found;
    const val = (s: ProxyView): number | string => {
      switch (sort.key) {
        case "name":
          return (s.name || s.address).toLowerCase();
        case "speed":
          return s.last?.ok && s.last.latencyMs != null ? s.last.latencyMs : Number.POSITIVE_INFINITY;
        case "data":
          return usedOf(s) ?? -1;
        case "last":
          return s.lastUsedAt || 0;
        case "uses":
          return s.uses || 0;
      }
    };
    return [...found].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [d.proxies, q, sort]);
  const sortBy = (key: SortKey) =>
    setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: key === "name" || key === "speed" ? 1 : -1 }));

  /** Everything a view needs about one proxy, worked out once. */
  const about = (s: ProxyView) => {
    const place: Place = { kind: "proxy", id: s.id };
    const state = rowState(place, d);
    const stopped = rowStopped(place, d);
    const problem = rowProblem(place, d);
    const failed = !!s.last && !s.last.ok;
    const used = usedOf(s);
    return {
      place,
      state,
      checking: d.checkingIds.has(s.id),
      bad: problem ?? (failed ? (lastCheckWords(s.last)?.text ?? "Not answering") : null),
      ms: s.last?.ok && !stopped ? (s.last.latencyMs ?? null) : null,
      cc: s.last?.cc ?? s.about?.country?.toLowerCase(),
      title: s.name || s.address,
      sub: s.name ? s.address : "",
      cells: {
        protocol: protoOf(s),
        where: s.last?.place ?? "",
        data: used != null ? formatBytes(used) : "None yet",
        last: s.lastUsedAt ? formatAgo(Date.now() - s.lastUsedAt) : "Never",
        uses: spacedN(s.uses || 0),
        login: s.user ?? "",
        note: s.note ?? "",
        expires: s.expires ? dayWords(s.expires, todayHere()) : "",
      } as Record<Exclude<Col, "speed">, string>,
      go: stopped ? "Not answering" : state === "connected" ? "Connected" : state === "connecting" ? "Connecting…" : d.running ? "Switch here" : "Connect",
    };
  };
  const connect = (place: Place, state: string) => {
    if (state !== "connected") d.onConnect(place);
  };
  const flagOf = (cc: string | undefined) => (cc ? <Flag cc={cc} /> : <Icon.globe />);
  // The columns that fit this width (the choice stays for a wider one).
  const fit = fitting(cols, width);
  const shownCols = COLS.filter((c) => fit.includes(c.id));
  const tight = width > 0 && width < TIGHT_BELOW;
  const grid = { gridTemplateColumns: [tight ? "28px" : `${TICK}px`, "minmax(0, 2.2fr)", ...shownCols.map((c) => c.width), tight ? "auto" : "130px"].join(" ") };
  // What is ticked and still saved; the head's tick takes every row shown.
  const tickedNow = d.proxies.filter((p) => ticked.has(p.id)).map((p) => p.id);
  const allShown = list.length > 0 && list.every((s) => ticked.has(s.id));
  const makeGroup = async (name: string) => {
    setMaking(true);
    setMadeProblem(null);
    try {
      const id = await d.onGroupFrom(tickedNow, name);
      setTicked(new Set());
      setNaming(null);
      onGroupMade?.(id);
    } catch (e) {
      setMadeProblem(String(e).replace(/^Error:\s*/, ""));
    } finally {
      setMaking(false);
    }
  };
  const speedCell = (a: ReturnType<typeof about>) =>
    a.checking ? <span className="pt-checking">Checking…</span> : a.ms != null ? <Speed ms={a.ms} /> : a.bad ? <b className="pl-bad">{a.bad}</b> : "";

  if (!d.proxies.length) return null;
  return (
    <div ref={root} className="pt" data-tight={tight || undefined}>
      <div className="pt-bar">
        <label className="pt-search">
          <Icon.search />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${spacedN(d.proxies.length)} proxies`} aria-label="Search your proxies" />
        </label>
        <button type="button" className="pt-quiet" onClick={d.onTestAll} disabled={!!d.testing} title="Test every proxy again">
          <Icon.refresh />
          {d.testing ? `Testing ${spacedN(d.testing.done)} of ${spacedN(d.testing.total)}` : "Test all"}
        </button>
        {!tight && (
          <div ref={pick} className="pt-pick">
            <button type="button" className="pt-quiet" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>
              Columns
              <Icon.chevronDown />
            </button>
            {picking && (
              <div className="pt-cols" role="menu" aria-label="Columns">
                {COLS.map((c) => (
                  <label key={c.id} className="pt-col">
                    <input type="checkbox" checked={cols.includes(c.id)} onChange={() => flip(c.id)} />
                    <span>{c.name}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {list.length === 0 && <p className="pt-none">None of your proxies matches &ldquo;{q.trim()}&rdquo;.</p>}

      {tickedNow.length > 0 && (
        <div className="pt-picked" role="region" aria-label="Ticked proxies">
          {naming === null ? (
            <>
              <b className="num">{tickedNow.length === 1 ? "1 proxy ticked" : `${spacedN(tickedNow.length)} proxies ticked`}</b>
              <button
                type="button"
                className="pt-pickbtn is-main"
                onClick={() => setNaming(nextGroupName(d.groups))}
              >
                <Icon.layers />
                Make a group
              </button>
              <button type="button" className="pt-pickbtn" onClick={() => setTicked(new Set())}>
                Clear
              </button>
            </>
          ) : (
            <form
              className="pt-pickform"
              onSubmit={(e) => {
                e.preventDefault();
                if (naming.trim() && !making) void makeGroup(naming.trim());
              }}
            >
              <label htmlFor="pt-groupname">A name for the group</label>
              <input id="pt-groupname" value={naming} maxLength={60} autoFocus onChange={(e) => setNaming(e.target.value)} />
              <button type="submit" className="pt-pickbtn is-main" disabled={!naming.trim() || making}>
                {making ? "Making it…" : `Make the group of ${spacedN(tickedNow.length)}`}
              </button>
              <button type="button" className="pt-pickbtn" onClick={() => setNaming(null)}>
                Cancel
              </button>
            </form>
          )}
          {madeProblem && <span className="pt-picked-bad">{madeProblem}</span>}
        </div>
      )}

      <div className="pt-table" role="table" aria-label="Your proxies">
        <div className="pt-tr pt-th" role="row" style={grid}>
          <span role="columnheader" className="pt-tickcell">
            <input
              type="checkbox"
              className="pt-tick"
              checked={allShown}
              onChange={() => setTicked((now) => (allShown ? new Set([...now].filter((id) => !list.some((s) => s.id === id))) : new Set([...now, ...list.map((s) => s.id)])))}
              aria-label="Tick every proxy shown"
            />
          </span>
          <button type="button" role="columnheader" className="pt-sort" data-dir={sort?.key === "name" ? sort.dir : undefined} onClick={() => sortBy("name")}>
            Proxy
          </button>
          {shownCols.map((c) =>
            c.sort ? (
              <button key={c.id} type="button" role="columnheader" className="pt-sort" data-dir={sort?.key === c.sort ? sort.dir : undefined} onClick={() => sortBy(c.sort!)}>
                {c.name}
              </button>
            ) : (
              <span key={c.id} role="columnheader">
                {c.name}
              </span>
            ),
          )}
          <span role="columnheader" />
        </div>
        {list.map((s) => {
          const a = about(s);
          return (
            <div key={s.id} className="pt-tr" role="row" style={grid} data-state={a.state} data-bad={a.bad ? "" : undefined} data-ticked={ticked.has(s.id) || undefined}>
              <span role="cell" className="pt-tickcell">
                <input type="checkbox" className="pt-tick" checked={ticked.has(s.id)} onChange={() => tick(s.id)} aria-label={`Tick ${a.title}`} />
              </span>
              <span className="pt-proxy" role="cell">
                {flagOf(a.cc)}
                <span>
                  <b data-mono={s.name ? undefined : ""}>{a.title}</b>
                  {a.sub && <small className="num">{a.sub}</small>}
                </span>
              </span>
              {shownCols.map((c) => (
                <span key={c.id} role="cell" className="num" data-col={c.id}>
                  {c.id === "speed" ? speedCell(a) : a.cells[c.id]}
                </span>
              ))}
              <span role="cell">
                <button type="button" className="pl-go" onClick={() => connect(a.place, a.state)} disabled={a.state === "connected" || d.busy}>
                  {a.go}
                </button>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { capitalized, formatBytes, formatDuration, formatRate, listLines, spacedN } from "../../lib/connect";
import { errorParts } from "../../lib/connectionView";
import { ROUND, usePick, addLookOf, addsInList } from "../../lib/picks";
import { lastCheckWords, placeOfChange, samePlace, type ChangePlace } from "../../lib/places";
import { askProxies } from "../../lib/proxiesAsk";
import { SAMPLES, SpeedChart } from "./SpeedChart";
import { useCopied } from "../../lib/useCopied";
import { KillSwitchRow } from "../shell/SideNav";
import { Address, Flag, Icon } from "../ui";
import { GroupDetail, ProxyDetail } from "./PlaceDetail";
import { Speed } from "./PlaceRow";
import { EXAMPLES, exampleCard, exampleHistory, examplePlaces } from "../../lib/example";
import AddHero from "./AddHero";
import FirstStep from "./FirstStep";
import ProfileSwitch from "../shell/ProfileSwitch";
import AddScreen, { AddTop } from "./AddScreen";
import { ConnMessages, type ConnectionCardProps } from "./ConnectionParts";
import { ConnectionStandIn, useConnection, type Connection } from "./connection";
import { LineField } from "./Destinations";
import DotMap from "./DotMap";
import { rowProblem, rowState, rowStopped } from "./rowState";
import { goWord, matches, PHASE_WORD, rowWords, stoppedWords, useYourPlaces } from "./dashWords";
import DashNext, { NEXT_LOOKS, UsageFigures, type NextLook } from "./DashNext";
import DashInfo, { DASH_HOME, INFO_LOOKS, InfoDetail, type InfoLook, type InfoView } from "./DashInfo";

/* The Dashboard, the app's home on a computer.

   The top: the map is the picture, one solid blue, the state above, where you appear and the one big button at
   its foot. It says what is true: a proxy that stopped reads "Not answering", with what that means for this
   computer and the next of yours one press away, and a connect that failed says why. The address copies at a
   press, the round trip tests again.
   Under it, cards cut like the sidebar's: your proxies as they are (the address, its protocol and login, its
   speed; a click moves the connection without dropping it), the live speed as a chart, what this session moved
   (proxies are paid by the gigabyte, so this one matters) and the local address for apps set by hand.
   Styles: styles/dash.css, frame.css. */


/* ---------- Your proxies ---------- */

const placeKey = (c: ChangePlace): string => (c.kind === "group" ? `g-${c.group.id}` : `p-${c.proxy.id}`);

/** A place as it is: a proxy's address with what it speaks and its login or name; a group's name
    and how many proxies it holds. Never its country: people look for the proxy itself. */
function placeWords(c: ChangePlace): { main: string; sub: string; mono: boolean; kind: string; who: string } {
  if (c.kind === "group") {
    const count = `${c.group.size} ${c.group.size === 1 ? "proxy" : "proxies"}`;
    return { main: c.group.name, sub: count, mono: false, kind: count, who: "" };
  }
  const s = c.proxy;
  const scheme = s.scheme ? s.scheme.toUpperCase().replace("SOCKS5H", "SOCKS5") : s.last?.way ? s.last.way.toUpperCase() : undefined;
  const who = s.name || (s.about?.session ? `session ${s.about.session}` : s.user ? `login ${s.user}` : undefined);
  return { main: s.address, sub: [scheme, who].filter(Boolean).join(" · "), mono: true, kind: scheme ?? "", who: who ?? "" };
}

/** The proxies someone pinned, kept on this computer beside the window's other conveniences. */
const PINS_KEY = "hproxy-dash-pins";
function usePins(): [Set<string>, (key: string) => void] {
  const [pins, setPins] = useState<Set<string>>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(PINS_KEY) ?? "[]");
      return new Set(Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);
    } catch {
      return new Set();
    }
  });
  const flip = (key: string) =>
    setPins((now) => {
      const next = new Set(now);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        localStorage.setItem(PINS_KEY, JSON.stringify([...next]));
      } catch {
        /* a full or closed storage keeps the pins for this window only */
      }
      return next;
    });
  return [pins, flip];
}

/** How many rows the Dashboard draws at most: a library holds up to 10 000 proxies, and this list is for picking
    one. The search looks through all of them, and the Proxies page shows every one. */
const ROWS_AT_MOST = 100;

/** Your proxies: search, then one row each; a click connects there, or moves the connection
    there without dropping it. Arrows and Enter work from the search. `pins`: a star on each row keeps a proxy on
    top, a failing row says why in the engine's own words, and "/" anywhere on the page jumps to the search.
    Drawn on its own (memo): the page around it is drawn again every second while connected. */
const YourProxies = memo(function YourProxies({
  searchRef,
  pins: withPins = false,
  look,
  picked,
  onPick,
  newIp = false,
  noAdd = false,
}: {
  searchRef: RefObject<HTMLInputElement | null>;
  pins?: boolean;
  /** L (2026-12-27): New IP stands on the row of the group in use, where the top no longer holds it. */
  newIp?: boolean;
  /** O (2026-12-27): no Add in the list's head once there are proxies; adding has the Proxies page. */
  noAdd?: boolean;
  /** F and G: rows by their names with their flags, and a larger search. */
  look?: "F" | "G";
  /** G: the place shown beside the list, by its key, and a click that shows another (a double click connects). */
  picked?: string | null;
  onPick?: (key: string) => void;
}) {
  const big = look === "F" || look === "G";
  const { d, places } = useYourPlaces();
  const { open, quickRef, takePasted, adding, bigAdd, addProxies, card } = useConnection();
  // K adds in the list on the Proxies page (AddInList.tsx).
  const inList = addsInList(addLookOf(usePick("first")));
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(-1);
  const [pins, flipPin] = usePins();
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const found = places.filter((c) => matches(c, q.trim().toLowerCase()));
  const all = withPins ? [...found.filter((c) => pins.has(placeKey(c))), ...found.filter((c) => !pins.has(placeKey(c)))] : found;
  const shown = all.slice(0, ROWS_AT_MOST);
  const more = all.length - shown.length;
  const empty = d.proxies.length === 0 && d.groups.length === 0;

  // Block bodies on purpose: an effect may return only its cleanup (scrollIntoView returns a
  // promise in newer browsers).
  useEffect(() => {
    setHi(q ? 0 : -1);
  }, [q]);
  useEffect(() => {
    if (hi >= 0) rows.current[hi]?.scrollIntoView({ block: "nearest" });
  }, [hi]);
  // "/" from anywhere on the page, unless someone is typing: the search of this list, when it shows.
  useEffect(() => {
    if (!withPins) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const at = document.activeElement;
      if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement || (at instanceof HTMLElement && at.isContentEditable)) return;
      const field = searchRef.current;
      if (!field || field.offsetParent === null) return;
      e.preventDefault();
      field.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [withPins, searchRef]);

  const take = (c: ChangePlace) => {
    const place = placeOfChange(c);
    if (!(d.running && samePlace(place, d.connected))) d.onConnect(place);
  };
  const takeList = (text: string): boolean => {
    if (listLines(text).length < 2) return false;
    takePasted(text);
    return true;
  };

  // Add: the Proxies page with its box open (it listens once the page has switched to My proxies).
  const add = () => {
    open("proxies");
    setTimeout(() => askProxies("add"), 60);
  };

  return (
    <section className="dash-card dash-list" data-big={big || undefined} aria-label="Your proxies">
      <div className="dash-card-head">
        <b>Your proxies</b>
        {!empty && <span className="dash-count">{d.testing ? `testing ${spacedN(d.testing.done)} of ${spacedN(d.testing.total)}` : spacedN(places.length)}</span>}
        {noAdd && !empty ? null : bigAdd && !empty ? (
          <button type="button" className="dash-add" onClick={() => (inList ? addProxies() : adding.open("connect"))} title="One or a thousand: paste them, type them or drop a file">
            Add proxies
          </button>
        ) : (
          <button type="button" className="dash-link" onClick={add} title="Add proxies: paste, type or drop a file">
            <Icon.plus />
            Add
          </button>
        )}
      </div>

      {empty ? (
        <div className="dash-list-empty">
          <p>Paste your proxy. It connects and stays here.</p>
          <LineField p={d} inputRef={quickRef} solid={false} connect placeholder="host:port or a link" onMany={takeList} />
        </div>
      ) : (
        <>
          <label className="dash-search" data-big={big || undefined}>
            <Icon.search />
            <input
              ref={searchRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={big ? "Search by name, country or address" : "Search address, login or name"}
              aria-label="Search your proxies"
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHi((h) => Math.min(h + 1, shown.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHi((h) => Math.max(h - 1, 0));
                } else if (e.key === "Enter" && shown[Math.max(hi, 0)]) {
                  e.preventDefault();
                  take(shown[Math.max(hi, 0)]);
                } else if (e.key === "Escape") {
                  setQ("");
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
            {big && q && <span className="dash-found num">{found.length ? `${spacedN(found.length)} found` : "None"}</span>}
            {big && q && (
              <button type="button" className="dash-clear" onClick={() => setQ("")} aria-label="Clear the search" title="Clear (Escape)">
                <Icon.cross />
              </button>
            )}
            {withPins && !q && (
              <kbd className="dash-key" aria-hidden="true">
                /
              </kbd>
            )}
          </label>
          <div className="dash-rows" role="listbox" aria-label="Your proxies" data-pins={withPins ? "" : undefined}>
            {shown.map((c, i) => {
              const place = placeOfChange(c);
              const state = rowState(place, d);
              const problem = rowProblem(place, d);
              const failed = c.kind === "proxy" && !!c.proxy.last && !c.proxy.last.ok;
              const ms = c.kind === "proxy" && c.proxy.last?.ok ? (c.proxy.last.latencyMs ?? null) : null;
              const { main, sub, mono } = placeWords(c);
              // With pins, a failing row says why in the engine's words ("Can't open https sites").
              // A row has room for the error's name; what it means is at the top and in the tooltip.
              const why = withPins ? (problem ? errorParts(problem).name || problem : c.kind === "proxy" ? (lastCheckWords(c.proxy.last)?.text ?? null) : null) : null;
              const stopped = rowStopped(place, d);
              const end = stopped ? "Not answering" : state === "connected" ? "Live" : state === "connecting" ? "…" : problem || failed ? (why ?? "No answer") : ms !== null ? `${ms} ms` : "";
              const key = placeKey(c);
              const pinned = withPins && pins.has(key);
              const pin = withPins && (
                <span
                  role="button"
                  tabIndex={-1}
                  className="dash-pin"
                  data-on={pinned ? "" : undefined}
                  aria-label={pinned ? "Unpin" : "Pin to the top"}
                  title={pinned ? "Unpin" : "Pin to the top"}
                  onClick={(e) => {
                    e.stopPropagation();
                    flipPin(key);
                  }}
                >
                  <Icon.star />
                </span>
              );
              if (big) {
                const w = rowWords(c);
                const lit = look === "G" && picked === key;
                const speed = !stopped && state !== "connected" && state !== "connecting" && !(problem || failed) && ms !== null;
                return (
                  <button
                    key={key}
                    ref={(el) => {
                      rows.current[i] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={look === "G" ? lit : state === "connected"}
                    className="dash-row is-big"
                    data-state={state}
                    data-picked={lit || undefined}
                    data-hi={i === hi ? "" : undefined}
                    data-off={(problem || failed) && state !== "connected" ? "" : undefined}
                    disabled={look !== "G" && d.busy && state !== "connected"}
                    onMouseMove={() => setHi(i)}
                    onClick={() => (look === "G" && onPick ? onPick(key) : take(c))}
                    onDoubleClick={() => look === "G" && take(c)}
                    title={look === "G" ? "Everything about it beside the list; a double click connects" : (problem ?? (stopped ? "Still the one in use, and it stopped answering" : state === "connected" ? "Connected through this one" : "Connect through this one"))}
                  >
                    <span className="dash-row-lead" aria-hidden="true">
                      {c.kind === "group" ? <Icon.layers /> : w.cc ? <Flag cc={w.cc} /> : <Icon.globe />}
                    </span>
                    <span className="dash-row-words">
                      <b>
                        <Address text={w.title} />
                      </b>
                      <small>{w.sub}</small>
                    </span>
                    <span className="dash-row-end" data-live={state === "connected" ? "" : undefined}>
                      {newIp && c.kind === "group" && state === "connected" && !stopped ? (
                        <span
                          role="button"
                          tabIndex={0}
                          className="dash-newip"
                          title="Move to the next proxy of this group now"
                          onClick={(e) => {
                            e.stopPropagation();
                            card.onRotate();
                          }}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter" && e.key !== " ") return;
                            e.preventDefault();
                            e.stopPropagation();
                            card.onRotate();
                          }}
                        >
                          New IP
                        </span>
                      ) : speed ? (
                        <Speed ms={ms} />
                      ) : (
                        end
                      )}
                    </span>
                    {pin}
                  </button>
                );
              }
              return (
                <button
                  key={placeKey(c)}
                  ref={(el) => {
                    rows.current[i] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={state === "connected"}
                  className="dash-row"
                  data-state={state}
                  data-hi={i === hi ? "" : undefined}
                  data-off={(problem || failed) && state !== "connected" ? "" : undefined}
                  data-health={c.kind === "proxy" ? (c.proxy.last ? (c.proxy.last.ok ? "ok" : "bad") : "none") : undefined}
                  disabled={d.busy && state !== "connected"}
                  onMouseMove={() => setHi(i)}
                  onClick={() => take(c)}
                  title={problem ?? (stopped ? "Still the one in use, and it stopped answering" : state === "connected" ? "Connected through this one" : "Connect through this one")}
                >
                  <span className="dash-row-lead" aria-hidden="true">
                    {c.kind === "group" ? <Icon.layers /> : <i />}
                  </span>
                  <span className="dash-row-words">
                    <b data-mono={mono ? "" : undefined}>
                      <Address text={main} />
                    </b>
                    {sub && <small>{sub}</small>}
                  </span>
                  <span className="dash-row-end">
                    {newIp && c.kind === "group" && state === "connected" && !stopped ? (
                      <span
                        role="button"
                        tabIndex={0}
                        className="dash-newip"
                        title="Move to the next proxy of this group now"
                        onClick={(e) => {
                          e.stopPropagation();
                          card.onRotate();
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== "Enter" && e.key !== " ") return;
                          e.preventDefault();
                          e.stopPropagation();
                          card.onRotate();
                        }}
                      >
                        New IP
                      </span>
                    ) : (
                      end
                    )}
                  </span>
                  {pin}
                </button>
              );
            })}
            {shown.length === 0 && <p className="dash-rows-none">Nothing matches “{q.trim()}”</p>}
            {more > 0 && <p className="dash-rows-none">and {spacedN(more)} more: search, or open all of them</p>}
          </div>
          <button type="button" className="dash-link dash-list-all" onClick={() => open("proxies")}>
            All proxies <Icon.arrowRight />
          </button>
        </>
      )}
    </section>
  );
});

/* ---------- The looks ----------
   Under the top there is more than one look (lib/picks.ts, "under"): A the cards as they were, B your proxies first
   and wider, C speed and session in one card, D pins on top and the reason a proxy fails, E all of B and D, and
   the whole Dashboard in the window without scrolling. With nothing saved yet ("first"): A the same cards with the
   paste field in the list, B the field on the map and nothing else. */

/** Everything the looks read, worked out once. */
type Dash = {
  card: ConnectionCardProps;
  live: boolean;
  /** Connected, and the proxy stopped answering. */
  failing: boolean;
  health: NonNullable<ConnectionCardProps["status"]>["health"] | undefined;
  started: number | null | undefined;
  cc: string | undefined;
  title: string;
  empty: boolean;
  group: boolean;
  latency: string;
  off: boolean;
  /** Off, and the last connect did not go through: why, in the engine's words. */
  failed: string | null;
  /** Still connected, and the place picked next did not go through. */
  refused: string | null;
  needsPick: boolean;
  pickProxy: () => void;
};

/** The one big button, the same in every look. */
function GoButton({ v }: { v: Dash }) {
  const { card, off, needsPick } = v;
  const word = goWord(card.phase);
  return (
    <button
      type="button"
      className="dash-go"
      data-phase={card.phase}
      onClick={needsPick ? v.pickProxy : card.onToggle}
      disabled={card.phase === "leaving"}
      aria-label={word}
      title={needsPick ? "Pick one of your proxies first" : off ? "Connect" : word}
    >
      <Icon.power />
      <b>{word}</b>
    </button>
  );
}

/** The state, and the time connected. */
function StateLine({ v }: { v: Dash }) {
  const { card, live, started, failing, failed } = v;
  return (
    <p className="dash-state">
      <i aria-hidden="true" />
      {failing ? "Not answering" : failed ? "Didn't work" : (PHASE_WORD[card.phase] ?? "Connected")}
      {live && started ? <em>{formatDuration(card.now - started)}</em> : null}
    </p>
  );
}

/** Where you appear, its flag first. */
function Where({ v }: { v: Dash }) {
  const { card, live, failing, cc, title } = v;
  const flag = live && !failing ? cc : card.view?.cc;
  return (
    <h1 className="dash-where" key={title}>
      {flag && <Flag cc={flag} />}
      <span>{title}</span>
    </h1>
  );
}

/** One quiet line under the place. Connected: the address sites see (a press copies it), the round trip (a press
    tests again), the speed right now, and a group's New IP. Stopped or refused: what happened, and the next of
    yours that works. */
function QuietLine({ v, quiet }: { v: Dash; quiet?: Quiet }) {
  const { card, live, health, empty, failing, failed } = v;
  const copied = useCopied();
  const next = card.onNext && (
    <button type="button" className="dv-word" onClick={card.onNext} title="The fastest of your other proxies that answered">
      Try the next one that works
    </button>
  );
  if (failing)
    return (
      <p className="dv-line">
        <span>{stoppedWords(card)}</span>
        {next}
      </p>
    );
  if (failed)
    return (
      <p className="dv-line" role="alert">
        <span>{failed}</span>
        {next}
      </p>
    );
  if (live && health?.exit_ip) {
    const ip = health.exit_ip;
    // M: the address and its round trip have a box of their own under the top.
    if (quiet === "bare") return null;
    return (
      <p className="dv-line">
        <button type="button" className="dash-ip" data-copied={copied.did(ip)} onClick={() => copied.copy(ip, ip)} title="Copy it">
          {ip}
          {copied.did(ip) && (
            <small>
              {copied.did(ip) === "yes" && <Icon.check />}
              {copied.word(ip, "")}
            </small>
          )}
        </button>
        <button type="button" className="dv-soft" onClick={card.onProbe} disabled={card.busy} title="The round trip through your proxy. Press to test it again">
          {v.latency}
        </button>
        {!quiet && <span>↓ {formatRate(card.rate?.down ?? 0)}</span>}
        {v.group && !quiet && (
          <button type="button" className="dv-word" onClick={card.onRotate} title="Move to the next proxy of this group now">
            New IP
          </button>
        )}
      </p>
    );
  }
  const words =
    card.phase === "connecting" || card.phase === "switching"
      ? "Checking it works"
      : live
        ? "Finding out which address sites see"
        : card.view
          ? (card.view.sub ?? "Ready")
          : empty
            ? "Paste one under Your proxies"
            : "Pick one under Your proxies";
  return (
    <p className="dv-line">
      <span>{words}</span>
    </p>
  );
}

/** Under it, only when there is something to know: the place picked next that did not go through, else what a site
    could still learn about you, with its fix. One plain line, no icon. */
function AsideLine({ v, quiet }: { v: Dash; quiet?: Quiet }) {
  if (v.refused)
    return (
      <p className="dv-leak" role="alert">
        That one did not work. {v.refused}
      </p>
    );
  // A quiet top keeps a browser's leak for a box of its own (N) or for Settings (L, M).
  const leak = v.live && !v.failing && !quiet ? v.card.leaks?.find((r) => r.tone === "warn") : undefined;
  if (!leak) return null;
  const act = leak.actions?.[0];
  return (
    <p className="dv-leak">
      {leak.headline}
      {act && (
        <button type="button" onClick={() => v.card.onLeakAction(act.id)}>
          {act.label}
        </button>
      )}
    </p>
  );
}

/** The top: the map is the picture; the state above, the place and the button at its foot. `quiet` (L to N): the
    place, its address and the button, nothing more ("bare": the place and the button). */
function TopMap({ v, quiet }: { v: Dash; quiet?: Quiet }) {
  const { card, live, health, cc, failing } = v;
  return (
    <section
      className="dash-hero dv-hero dv-hero-map"
      data-phase={card.phase}
      data-failing={failing ? "" : undefined}
      data-failed={v.failed ? "" : undefined}
    >
      <div className="dash-hero-art" aria-hidden="true">
        {/* A proxy that stopped lights nothing: the map goes dark with it. */}
        <DotMap cc={cc} phase={failing ? "off" : card.phase} zoom={live && !failing} lat={health?.latitude} lon={health?.longitude} />
      </div>
      <StateLine v={v} />
      <div className="dv-map-foot">
        <div className="dash-hero-text">
          <Where v={v} />
          <QuietLine v={v} quiet={quiet} />
          <AsideLine v={v} quiet={quiet} />
        </div>
        <GoButton v={v} />
      </div>
    </section>
  );
}

/** The design round's looks of what is under the top, as its panel names them. */
export const UNDER_LOOKS = {
  A: "Today",
  B: "Your proxies first and wider",
  C: "Speed and this session in one card",
  E: "Your proxies first, all in the window",
  F: "E, the names large with their flags, a larger search",
  G: "F, a click shows all about it beside the list",
  H: "New: one big button, the place under it",
  I: "New: your list is the page, one switch on top",
  J: "New: a map with one card, recent ones under it",
  K: "New: J's map and card over F's list, with data used",
  O: "C at F's size: Live turns to Total, a calmer list, no address for apps",
  P: "Quick switch: your recent proxies large, Live opens Bandwidth",
  R: "O's top, under it the bandwidth beside the speed and this session; a press on one opens its page",
  L: "A, a quiet top, black boxes with one thing each",
  M: "L, only the place on top, your IP in a box",
  N: "L, speed and this session in one box",
} as const;

/** A's quieter tops (L to N, 2026-12-27): "ip" keeps the address and its round trip under the place, "bare" only the
    place. Never the speed, New IP or a browser's leak there. */
type Quiet = "ip" | "bare";
const quietOf = (under: string): Quiet | undefined =>
  under === "M" ? "bare" : under === "L" || under === "N" || under === "O" || INFO_LOOKS.has(under) ? "ip" : undefined;

/** What the Dashboard's row offers: today's and R, the look that ships (2026-12-31). The other looks stay in the code
    until a release takes them out. */
const OFFERED_UNDER: readonly (keyof typeof UNDER_LOOKS)[] = ["A", "R"];

/** The design round's row for the Dashboard, as a marker: where a page draws no look of its own in place (a first
    start, adding, the whole pages H to J), the switcher still offers every letter and marks the one shown. */
export const UnderMarker = memo(function UnderMarker() {
  const on = usePick("under");
  return (
    <div className="dash-marks" aria-hidden="true">
      <div data-vs-section="under" data-vs-label="Dashboard">
        {OFFERED_UNDER.map((letter) => (
          <span key={letter} data-vs-variant={letter} data-vs-name={UNDER_LOOKS[letter]} data-vs-shown={letter === on ? "" : undefined} />
        ))}
      </div>
    </div>
  );
});

/** When the blue step over the Dashboard (look J) went away: the Dashboard that comes next sharpens. Set as the step
    leaves the page, before the Dashboard in its place draws (a layout effect's cleanup runs first). */
let unveiledAt = -Infinity;
function Unveils() {
  useLayoutEffect(
    () => () => {
      unveiledAt = performance.now();
    },
    [],
  );
  return null;
}

/** The picture behind the step keeps the size it had when the window last stood still, as a page of its own: a window
    being dragged costs it nothing, and once the window rests it takes the new size. */
function Still({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const room = box.current?.parentElement;
    if (!room) return;
    let t = 0;
    const settle = () => {
      const w = room.clientWidth;
      const h = room.clientHeight;
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    settle();
    const watch = new ResizeObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(settle, 240);
    });
    watch.observe(room);
    return () => {
      watch.disconnect();
      window.clearTimeout(t);
    };
  }, []);
  return (
    <div ref={box} className="veil-still" style={size ? { width: size.w, height: size.h } : undefined}>
      {size && children}
    </div>
  );
}

/** The Dashboard behind a first start's first step: drawn from the example (lib/example.ts), connected through its first
    place, a minute of speed in its chart; never read as words, it lies blurred under the step. */
function ExampleDash() {
  const real = useConnection();
  const now = useMemo(() => Date.now(), []);
  const card = exampleCard(real.card, now);
  const history = useMemo(() => exampleHistory(), []);
  // Nothing in the example reaches the real list: every handler of it does nothing.
  const still = Object.fromEntries(Object.entries(real.destinations).map(([k, v]) => [k, typeof v === "function" ? () => undefined : v])) as unknown as Connection["destinations"];
  const value: Connection = {
    ...real,
    card,
    bigAdd: false,
    destinations: {
      ...still,
      ready: true,
      proxies: examplePlaces(now),
      groups: [],
      dead: [],
      running: true,
      failing: false,
      busy: false,
      testing: null,
      connected: { kind: "proxy", id: EXAMPLES[0].id },
      goingTo: null,
      problem: null,
    },
  };
  return (
    <ConnectionStandIn value={value}>
      <DashDesign card={card} note={null} history={history} />
    </ConnectionStandIn>
  );
}

/** `add`: proxies are being added (AddScreen.tsx), across the page in the cards' place, or beside the cards in the
    list's; `hero`: as one blue screen in the page's place (AddHero.tsx); `veil`: as the blue step over the Dashboard it
    unlocks, blurred: an example one before the first proxy, your own after. `history`: the speed chart's last minute
    when it opens. */
export default function DashDesign({
  card,
  note,
  add,
  history,
}: {
  card: ConnectionCardProps;
  note: ReactNode;
  add?: "across" | "beside" | "hero" | "veil";
  history?: { down: number[]; up: number[] };
}) {
  const under = usePick("under");
  // K's and L's first step is one card (FirstStep.tsx); J's is the blue screen as a card.
  const firstLook = addLookOf(usePick("first"));
  const oneStep = addsInList(firstLook);
  const live = card.phase !== "off" && card.phase !== "connecting" && card.phase !== "leaving";
  const failing = card.phase === "on" && card.failing;
  const health = card.status?.health;
  const stats = card.status?.stats;
  const started = card.status?.started_at_ms;
  const { destinations: d, quickRef, quickAsk, open } = useConnection();
  // G: the place shown beside the list, by its key, and whether its name and note are being written.
  const [picked, setPicked] = useState<string | null>(null);
  // O: the live card's two faces, the speed now or the total of everything that went through your proxies.
  const [liveFace, setLiveFace] = useState<"live" | "total">("live");
  const [editing, setEditing] = useState(false);
  const aboutRef = useRef<HTMLDivElement>(null);
  // A narrow window puts what is shown under the list: a click brings it into sight.
  const pick = (key: string) => {
    setPicked(key);
    setEditing(false);
    requestAnimationFrame(() => {
      const about = aboutRef.current;
      const list = about?.previousElementSibling;
      if (about && list && about.getBoundingClientRect().top >= list.getBoundingClientRect().bottom - 4) about.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  };
  const searchRef = useRef<HTMLInputElement>(null);
  const fitSearchRef = useRef<HTMLInputElement>(null);
  const quietSearchRef = useRef<HTMLInputElement>(null);
  const copied = useCopied();
  // Coming out from under the blue step (look J), the Dashboard sharpens, as if it were unlocked.
  const unveil = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!add && performance.now() - unveiledAt < 900) unveil.current?.animate([{ filter: "blur(16px)" }, { filter: "blur(0px)" }], { duration: 620, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
  }, [add]);

  // Something asked for the paste field (a proxy pasted on this page, Connect pressed with nothing
  // saved): it takes the keyboard. An ask from an earlier visit is not one.
  useEffect(() => {
    if (quickAsk && Date.now() - quickAsk < 1500) quickRef.current?.focus();
  }, [quickAsk, quickRef]);

  // The last minute of speed: one sample each time the page redraws (once a second while
  // connected, lib/liveRelay.ts), kept here so the chart moves.
  const [hist, setHist] = useState(() => history ?? { down: Array<number>(SAMPLES).fill(0), up: Array<number>(SAMPLES).fill(0) });
  // R: the page one of its boxes opened (DashInfo.tsx), until its way back or the sidebar's Dashboard.
  const [infoView, setInfoView] = useState<InfoView | null>(null);
  useEffect(() => {
    const home = () => setInfoView(null);
    window.addEventListener(DASH_HOME, home);
    return () => window.removeEventListener(DASH_HOME, home);
  }, []);
  const last = useRef(0);
  useEffect(() => {
    if (!live) {
      setHist((h) => (h.down.some((x) => x > 0) ? { down: Array<number>(SAMPLES).fill(0), up: Array<number>(SAMPLES).fill(0) } : h));
      return;
    }
    if (card.now - last.current < 900) return;
    last.current = card.now;
    setHist((h) => ({ down: [...h.down.slice(1), card.rate?.down ?? 0], up: [...h.up.slice(1), card.rate?.up ?? 0] }));
  }, [card.now, card.rate, live]);

  const cc = health?.country_code ?? card.view?.cc ?? undefined;
  const where =
    live && !failing && health?.city ? `${health.city}, ${health.country ?? ""}`.replace(/, $/, "") : live && !failing && health?.country ? health.country : null;
  const empty = d.ready && d.proxies.length === 0 && d.groups.length === 0;
  const said = card.error ? capitalized(card.error.replace(/^Error:\s*/, "")) : null;
  const off = card.phase === "off";
  // The search over your proxies that is on screen (each look has its own), or with none yet the
  // field to paste the first one in.
  const pickProxy = () => {
    const shownNow = (el: HTMLElement | null): el is HTMLElement => !!el && el.offsetParent !== null;
    const fields = Array.from(document.querySelectorAll<HTMLInputElement>(".dash-search input"));
    const field = fields.find(shownNow) ?? quickRef.current;
    field?.focus();
    field?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const v: Dash = {
    card,
    live,
    failing,
    health,
    started,
    cc,
    title: where ?? (card.view ? card.view.name : empty ? "Add your first proxy" : "Pick a proxy"),
    empty,
    group: card.view?.kind === "group",
    latency: typeof health?.latency_ms === "number" ? `${health.latency_ms} ms` : "Test now",
    off,
    failed: off ? said : null,
    refused: live && !failing ? said : null,
    needsPick: off && !card.canConnect,
    pickProxy,
  };
  // The top says why a connect failed, so under it only the notices are left.
  const messages = <ConnMessages p={{ ...card, error: null }} />;
  // A window as narrow as a phone has no sidebar, so its kill switch stands here (sidenav.css).
  const switches = (
    <div className="dash-switches">
      <KillSwitchRow />
    </div>
  );

  const down = stats?.bytes_down ?? 0;
  const up = stats?.bytes_up ?? 0;
  const total = down + up;
  const listen = card.status?.listen || card.listen || "127.0.0.1:8080";
  const quiet = quietOf(under);

  // The cards, as parts: every look of what is under the top is cut from them.
  const split = (
    <div className="dash-split" role="img" aria-label={`${formatBytes(down)} down, ${formatBytes(up)} up`}>
      {total ? (
        <>
          <i className="d" style={{ flexGrow: down }} />
          <i className="u" style={{ flexGrow: up }} />
        </>
      ) : (
        <i className="none" style={{ flexGrow: 1 }} />
      )}
    </div>
  );
  const rates = (
    <div className="dash-rates">
      <span>
        <i className="d" aria-hidden="true" />
        <b>{formatRate(live && card.rate ? card.rate.down : 0)}</b>
        <small>down</small>
      </span>
      <span>
        <i className="u" aria-hidden="true" />
        <b>{formatRate(live && card.rate ? card.rate.up : 0)}</b>
        <small>up</small>
      </span>
    </div>
  );
  const copyListen = (
    <button type="button" className="dash-copy" data-copied={copied.did("listen")} onClick={() => copied.copy("listen", listen)}>
      {copied.did("listen") === "yes" ? <Icon.check /> : <Icon.copy />}
      {copied.word("listen", "Copy")}
    </button>
  );
  const speedCard = (
    <section className="dash-card dash-speed">
      <div className="dash-card-head">
        <b>Speed</b>
        <span className="dash-hint">last minute</span>
      </div>
      {rates}
      <SpeedChart down={hist.down} up={hist.up} />
    </section>
  );
  const sessionCard = (
    <section className="dash-card dash-session">
      <div className="dash-card-head">
        <b>This session</b>
        {live && started ? <span className="dash-hint">{formatDuration(card.now - started)}</span> : null}
      </div>
      <p className="dash-big">{formatBytes(total)}</p>
      {split}
      <p className="dash-split-words">
        <span>↓ {formatBytes(down)}</span>
        <span>↑ {formatBytes(up)}</span>
      </p>
    </section>
  );
  // Where the address goes: the whole computer follows it, or one app's own settings, or (a desktop whose
  // setting no program can switch) by hand, with the steps at a point.
  const appsWords = card.status?.system_proxy
    ? "The whole computer goes through it."
    : card.manualSteps
      ? "Set it by hand in your desktop's network settings."
      : "Set it in an app's proxy settings.";
  const appsCard = (
    <section className="dash-card dash-apps">
      <div className="dash-card-head">
        <b>For your apps</b>
      </div>
      <p className="dash-apps-addr">{listen}</p>
      <p className="dash-apps-words" title={card.status?.system_proxy ? undefined : card.manualSteps}>
        {appsWords}
      </p>
      {copyListen}
    </section>
  );
  const pair = (
    <div className="dash-pair">
      {sessionCard}
      {appsCard}
    </div>
  );

  // L, M and N (2026-12-27: "a lot of text inside the box"): each box says one thing, in black boxes as K's card.
  const speedLite = (
    <section className="dash-card dash-speed dash-lite">
      <b className="dash-lite-name">Speed</b>
      <p className="dash-lite-big">
        ↓ {formatRate(live && card.rate ? card.rate.down : 0)}
        <small>↑ {formatRate(live && card.rate ? card.rate.up : 0)}</small>
      </p>
      <SpeedChart down={hist.down} up={hist.up} />
    </section>
  );
  const sessionLite = (
    <section className="dash-card dash-lite">
      <b className="dash-lite-name">This session</b>
      <p className="dash-lite-big">{formatBytes(total)}</p>
    </section>
  );
  const appsLite = (
    <section className="dash-card dash-lite">
      <b className="dash-lite-name">For your apps</b>
      <p className="dash-lite-big dash-lite-mono">{listen}</p>
      {copyListen}
    </section>
  );
  const ipNow = live && !failing ? (health?.exit_ip ?? null) : null;
  const ipLite = (
    <section className="dash-card dash-lite">
      <b className="dash-lite-name">Your IP</b>
      {ipNow ? (
        <button type="button" className="dash-lite-big dash-lite-mono dash-lite-ip" data-copied={copied.did("ip")} onClick={() => copied.copy("ip", ipNow)} title="Copy it">
          {copied.did("ip") ? copied.word("ip", ipNow) : ipNow}
        </button>
      ) : (
        <p className="dash-lite-big dash-lite-none">{live ? "Finding out" : "Not connected"}</p>
      )}
      {ipNow && (
        <div className="dash-lite-do">
          <button type="button" className="dash-lite-btn" onClick={card.onProbe} disabled={card.busy} title="The round trip through your proxy. Press to test it again">
            {v.latency}
          </button>
          {v.group && (
            <button type="button" className="dash-lite-btn" onClick={card.onRotate} title="Move to the next proxy of this group now">
              New IP
            </button>
          )}
        </div>
      )}
    </section>
  );
  const liveLite = (
    <section className="dash-card dash-speed dash-lite">
      <div className="dash-lite-head">
        <b className="dash-lite-name">Live</b>
        {ipNow && v.group && (
          <button type="button" className="dash-lite-btn" onClick={card.onRotate} title="Move to the next proxy of this group now">
            New IP
          </button>
        )}
      </div>
      <p className="dash-lite-big">
        ↓ {formatRate(live && card.rate ? card.rate.down : 0)}
        <small>{formatBytes(total)} this session</small>
      </p>
      <SpeedChart down={hist.down} up={hist.up} />
    </section>
  );
  const leakNow = live && !failing ? card.leaks?.find((r) => r.tone === "warn") : undefined;
  const leakAct = leakNow?.actions?.[0];
  const browserLite = leakNow ? (
    <section className="dash-card dash-lite">
      <b className="dash-lite-name">Your browser</b>
      <p className="dash-lite-say">{leakNow.headline}</p>
      {leakAct && (
        <button type="button" className="dash-lite-btn" onClick={() => card.onLeakAction(leakAct.id)}>
          {leakAct.label}
        </button>
      )}
    </section>
  ) : null;

  const quietL = (
    <div className="dash-body">
      <div className="dash-stats">
        {speedLite}
        <div className="dash-pair">
          {sessionLite}
          {appsLite}
        </div>
      </div>
      <YourProxies searchRef={quietSearchRef} newIp />
    </div>
  );
  const quietM = (
    <div className="dash-body">
      <div className="dash-stats">
        <div className="dash-pair">
          {ipLite}
          {sessionLite}
        </div>
        {speedLite}
        {appsLite}
      </div>
      <YourProxies searchRef={quietSearchRef} />
    </div>
  );
  const quietN = (
    <div className="dash-body">
      <div className="dash-stats">
        {liveLite}
        {browserLite ? (
          <div className="dash-pair">
            {appsLite}
            {browserLite}
          </div>
        ) : (
          appsLite
        )}
      </div>
      <YourProxies searchRef={quietSearchRef} />
    </div>
  );
  const quietBody = under === "L" ? quietL : under === "M" ? quietM : under === "N" ? quietN : null;

  // O (2026-12-27, C at F's size): the list large on the left with its search and no Add in the middle;
  // on the right one card for the speed and this session, whose head turns it to the total of everything that went
  // through your proxies; no local address for apps (Settings, Advanced holds it).
  const liveTotal = (
    <section className="dash-card dash-live dash-lt" data-face={liveFace}>
      <div className="dash-lt-head">
        <div className="dash-lt-faces" role="tablist" aria-label="The speed now, or all the data used">
          <button type="button" role="tab" aria-selected={liveFace === "live"} onClick={() => setLiveFace("live")}>
            Live
          </button>
          <button type="button" role="tab" aria-selected={liveFace === "total"} onClick={() => setLiveFace("total")}>
            Total
          </button>
        </div>
        {liveFace === "live" && live && started ? <span className="dash-hint">{formatDuration(card.now - started)}</span> : null}
        {liveFace === "total" ? <span className="dash-hint">since you saved them</span> : null}
      </div>
      {liveFace === "live" ? (
        <>
          {rates}
          <SpeedChart down={hist.down} up={hist.up} />
          <div className="dash-live-foot">
            <b>{formatBytes(total)}</b>
            <span>this session</span>
          </div>
        </>
      ) : (
        <UsageFigures />
      )}
    </section>
  );
  // The top stays quiet (the place, its address, the button): New IP is on the live group's row, a browser's leak a box
  // under the live card.
  const refined = (
    <div className="dash-body" data-look="fit">
      <YourProxies searchRef={fitSearchRef} pins look="F" noAdd newIp />
      <div className="dash-stats">
        {liveTotal}
        {browserLite}
      </div>
    </div>
  );

  const today = (
    <div className="dash-body">
      <div className="dash-stats">
        {speedCard}
        {pair}
      </div>
      <YourProxies searchRef={searchRef} />
    </div>
  );
  // F and G: E with rows by their names, flags and speeds, and a larger search. G shows the one clicked beside the list,
  // with everything that can be done with it, in the speed's and this session's place (the address for apps is in
  // Settings).
  const named = (
    <div className="dash-body" data-look="fit">
      <YourProxies searchRef={fitSearchRef} pins look="F" />
      <div className="dash-stats">
        {speedCard}
        {pair}
      </div>
    </div>
  );
  const inUse = d.goingTo ?? (d.running ? d.connected : null);
  const shownKey = picked ?? (inUse ? (inUse.kind === "group" ? `g-${inUse.id}` : `p-${inUse.id}`) : null);
  const shownProxy = shownKey?.startsWith("p-") ? d.proxies.find((x) => `p-${x.id}` === shownKey) : undefined;
  const shownGroup = shownKey?.startsWith("g-") ? d.groups.find((x) => `g-${x.id}` === shownKey) : undefined;
  const firstProxy = !shownProxy && !shownGroup ? d.proxies[0] : undefined;
  const beside = (
    <div className="dash-body" data-look="fit" data-beside="">
      <YourProxies searchRef={fitSearchRef} pins look="G" picked={shownKey ?? (firstProxy ? `p-${firstProxy.id}` : null)} onPick={pick} />
      <div ref={aboutRef} className="dash-stats dash-about">
        {shownGroup ? (
          <GroupDetail g={shownGroup} p={d} onEdit={() => open("proxies")} editing={editing} setEditing={setEditing} onRemoved={() => setPicked(null)} />
        ) : shownProxy || firstProxy ? (
          <ProxyDetail s={(shownProxy ?? firstProxy)!} p={d} editing={editing} setEditing={setEditing} onRemoved={() => setPicked(null)} />
        ) : null}
      </div>
    </div>
  );
  // E: your proxies first and wider, pins and reasons on their rows, and the whole page in the window.
  const fit = (
    <div className="dash-body" data-look="fit">
      <YourProxies searchRef={fitSearchRef} pins />
      <div className="dash-stats">
        {speedCard}
        {pair}
      </div>
    </div>
  );

  if (add === "veil") {
    return (
      <div className="dash" data-adding="veil">
        <div className="veil-behind" aria-hidden="true" inert>
          <Still>{empty ? <ExampleDash /> : <DashDesign card={card} note={null} />}</Still>
        </div>
        <Unveils />
        <div className="veil-front">
          <ProfileSwitch where="page" />
          {messages}
          {oneStep ? <FirstStep rich={firstLook === "L"} /> : <AddHero page="connect" first={empty} veil />}
        </div>
      </div>
    );
  }
  if (add === "hero") {
    return (
      <div className="dash" data-adding="hero">
        {messages}
        <AddHero page="connect" first={empty} />
      </div>
    );
  }
  if (add) {
    // Connected, the top stays the connection; else it says how the adding goes.
    const top = card.phase === "off" && !v.failed;
    const screen = <AddScreen page="connect" top={top} first={empty} />;
    return (
      <div className="dash" data-adding={add}>
        {top ? <AddTop /> : <TopMap v={v} quiet={quiet} />}
        {messages}
        {add === "across" ? (
          screen
        ) : (
          <div className="dash-body" data-look="fit">
            {screen}
            <div className="dash-stats">
              {speedCard}
              {pair}
            </div>
          </div>
        )}
      </div>
    );
  }

  // R's bandwidth and speed open pages of their own (DashInfo.tsx): one open stands in the Dashboard's place.
  if (infoView && INFO_LOOKS.has(under))
    return (
      <>
        {ROUND && <UnderMarker />}
        <InfoDetail view={infoView} onBack={() => setInfoView(null)} card={card} hist={hist} live={live} failing={failing} />
      </>
    );

  // H, I and J are whole pages of their own (DashNext.tsx); in the design round the switcher's row stays as a marker.
  if (NEXT_LOOKS.has(under))
    return (
      <>
        {ROUND && <UnderMarker />}
        <DashNext look={under as NextLook} card={card} note={note} list={under === "K" ? <YourProxies searchRef={fitSearchRef} pins look="F" /> : null} />
      </>
    );

  // The installed app draws the one look chosen; the design round draws every look of what is under the top.
  if (!ROUND) {
    return (
      <div ref={unveil} className="dash" data-boxes={quiet && !INFO_LOOKS.has(under) ? "black" : undefined}>
        <ProfileSwitch where="page" />
        <TopMap v={v} quiet={quiet} />
        {switches}
        {messages}
        {INFO_LOOKS.has(under) ? (
          <DashInfo look={under as InfoLook} card={card} hist={hist} live={live} failing={failing} onOpen={setInfoView} />
        ) : under === "O" ? (
          refined
        ) : under === "E" ? (
          fit
        ) : under === "F" ? (
          named
        ) : under === "G" ? (
          beside
        ) : (
          (quietBody ?? today)
        )}
        {note}
      </div>
    );
  }

  return (
    <div ref={unveil} className="dash" data-boxes={quiet && !INFO_LOOKS.has(under) ? "black" : undefined}>
      <ProfileSwitch where="page" />
      <TopMap v={v} quiet={quiet} />
      {switches}
      {messages}
      <section data-vs-section="under" data-vs-label="Dashboard">
        <div data-vs-variant="A" data-vs-name={UNDER_LOOKS.A} data-vs-shown>
          {today}
        </div>
        {/* R (2026-12-31, the information look that ships): O's top, and under it what tells, nothing to switch. */}
        <div data-vs-variant="R" data-vs-name={UNDER_LOOKS.R}>
          {under === "R" && <DashInfo look="R" card={card} hist={hist} live={live} failing={failing} onOpen={setInfoView} />}
        </div>
      </section>
      {note}
    </div>
  );
}

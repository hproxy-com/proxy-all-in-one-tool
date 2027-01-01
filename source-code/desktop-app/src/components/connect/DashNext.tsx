import { useState, type ReactNode } from "react";
import { capitalized, formatBytes, formatDuration, formatRate, spacedN } from "../../lib/connect";
import { placeOfChange, quickPlaces, samePlace, type ChangePlace, type Place } from "../../lib/places";
import { useCopied } from "../../lib/useCopied";
import ProfileSwitch from "../shell/ProfileSwitch";
import { KillSwitchRow } from "../shell/SideNav";
import { Flag, Icon } from "../ui";
import { ConnMessages, type ConnectionCardProps } from "./ConnectionParts";
import { useConnection } from "./connection";
import { goWord, matches, PHASE_WORD, rowWords, stoppedWords, useYourPlaces } from "./dashWords";
import DotMap from "./DotMap";
import { Speed } from "./PlaceRow";
import { SpeedChart, useSpeedHistory } from "./SpeedChart";

/* The Dashboard's whole new pages (2026-12-26, round 3: the Dashboard rebuilt from the ground up), each cut from what the
   best-loved apps of the kind do:
   H  one big button, the place under it, a few of yours to switch to: the largest VPN apps.
   I  your list is the page: one switch on top, a row for each proxy with its speed, Test all: the proxy clients.
   J  a map with one card for the place, a search on top, a few of yours under it: the map apps.
   K  J's map and card on top, F's list of yours under it (DashDesign.tsx hands it in), and beside the list what went
      through your proxies: all of it as one number, then each, the largest first.
   Every look says the same things in the same words (dashWords.ts). Styles: styles/dashnext.css. */

export type NextLook = "H" | "I" | "J" | "K" | "P";
export const NEXT_LOOKS: ReadonlySet<string> = new Set<NextLook>(["H", "I", "J", "K", "P"]);

/** How many of yours Data used names one by one; the rest are one line. */
const USAGE_ROWS = 6;

/** How many rows the list draws at most (look I): a library holds up to 10 000 proxies; the search looks through all. */
const ROWS_AT_MOST = 100;

/** What every look says, worked out once. */
type Now = {
  card: ConnectionCardProps;
  live: boolean;
  failing: boolean;
  off: boolean;
  empty: boolean;
  /** The state in a word, and how long it has been connected. */
  state: string;
  time: string | null;
  /** Where you appear (connected), else the place the button connects to. */
  title: string;
  flag: string | undefined;
  /** The place is a group: with no country to show, its mark stands where a flag would. */
  group: boolean;
  /** Off, and the last connect did not go through: why. */
  failed: string | null;
  /** Still connected, and the place picked next did not go through: why. */
  refused: string | null;
  /** The one button: its word and its press. */
  word: string;
  go: () => void;
};

function useNow(card: ConnectionCardProps): Now {
  const { destinations: d, addProxies } = useConnection();
  const { places } = useYourPlaces();
  const live = card.phase !== "off" && card.phase !== "connecting" && card.phase !== "leaving";
  const failing = card.phase === "on" && card.failing;
  const off = card.phase === "off";
  const health = card.status?.health;
  const started = card.status?.started_at_ms;
  const empty = d.ready && d.proxies.length === 0 && d.groups.length === 0;
  const said = card.error ? capitalized(card.error.replace(/^Error:\s*/, "")) : null;
  const failed = off ? said : null;
  const where =
    live && !failing && health?.city ? `${health.city}, ${health.country ?? ""}`.replace(/, $/, "") : live && !failing && health?.country ? health.country : null;
  const best = places[0];
  // Nothing picked yet: the one button takes the best of yours (the list's first: it answered, the fastest).
  const go = empty ? addProxies : off && !card.canConnect && best ? () => d.onConnect(placeOfChange(best)) : card.onToggle;
  return {
    card,
    live,
    failing,
    off,
    empty,
    state: failing ? "Not answering" : failed ? "Didn't work" : (PHASE_WORD[card.phase] ?? "Connected"),
    time: live && started ? formatDuration(card.now - started) : null,
    title: where ?? (card.view ? card.view.name : empty ? "No proxies yet" : "Pick a proxy"),
    flag: (live && !failing ? (health?.country_code ?? undefined) : undefined) ?? card.view?.cc,
    group: card.view?.kind === "group",
    failed,
    refused: live && !failing ? said : null,
    word: empty ? "Add proxies" : goWord(card.phase),
    go,
  };
}

/** The place's mark: its flag; a group with no country yet, the group's mark; else nothing (never an empty box). */
function Mark({ n }: { n: Now }) {
  if (n.empty) return null;
  if (n.flag) return <Flag cc={n.flag} />;
  return n.group ? <Icon.layers className="nx-mark" /> : null;
}

/** The state, with the time connected. */
function State({ n }: { n: Now }) {
  return (
    <p className="nx-state">
      <i aria-hidden="true" />
      {n.state}
      {n.time && <em className="num">{n.time}</em>}
    </p>
  );
}

/** One line under the place. Connected: the address sites see (a press copies it), the round trip (a press tests again),
    a group's New IP. Stopped or refused: what happened, and the next of yours that works. */
function Facts({ n }: { n: Now }) {
  const { card, live, failing, failed, empty } = n;
  const copied = useCopied();
  const health = card.status?.health;
  const next = card.onNext && (
    <button type="button" className="nx-btn is-small" onClick={card.onNext} title="The fastest of your other proxies that answered">
      Try the next one that works
    </button>
  );
  if (failing)
    return (
      <p className="nx-facts" data-bad="">
        <span>{stoppedWords(card)}</span>
        {next}
      </p>
    );
  if (failed)
    return (
      <p className="nx-facts" data-bad="" role="alert">
        <span>{failed}</span>
        {next}
      </p>
    );
  if (n.refused)
    return (
      <p className="nx-facts" data-bad="" role="alert">
        <span>That one did not work. {n.refused}</span>
      </p>
    );
  if (live && health?.exit_ip) {
    const ip = health.exit_ip;
    return (
      <p className="nx-facts">
        <button type="button" className="nx-fact num" data-copied={copied.did(ip)} onClick={() => copied.copy(ip, ip)} title="The address sites see. Press to copy it">
          {copied.did(ip) ? copied.word(ip, ip) : ip}
        </button>
        <button type="button" className="nx-fact num" onClick={card.onProbe} disabled={card.busy} title="The round trip through your proxy. Press to test it again">
          {typeof health.latency_ms === "number" ? `${health.latency_ms} ms` : "Test now"}
        </button>
        {card.view?.kind === "group" && (
          <button type="button" className="nx-btn is-small" onClick={card.onRotate} title="Move to the next proxy of this group now">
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
        : empty
          ? "Add one, and connect with one press"
          : card.view
            ? (card.view.sub ?? "Ready")
            : "Pick one of yours";
  return (
    <p className="nx-facts">
      <span>{words}</span>
    </p>
  );
}

/** A place as a button: its flag (a group: its mark), its name, and its speed or why it does not answer. */
function PlaceButton({ c, onPick, inUse }: { c: ChangePlace; onPick: () => void; inUse?: boolean }) {
  const w = rowWords(c);
  const last = c.kind === "proxy" ? c.proxy.last : undefined;
  const bad = !!last && !last.ok;
  const said = c.kind === "group" ? w.sub : bad ? "Not answering" : typeof last?.latencyMs === "number" ? `${last.latencyMs} ms` : "Not tested yet";
  return (
    <button type="button" className="nx-place" onClick={onPick} data-bad={bad || undefined} aria-current={inUse || undefined} title={w.sub || undefined}>
      {c.kind === "group" ? <Icon.layers /> : <Flag cc={w.cc} />}
      <span className="nx-place-words">
        <b>{w.title}</b>
        <small className="num">{inUse ? "In use" : said}</small>
      </span>
    </button>
  );
}

/** A few of yours, one press away: the ones used last, then the newest saved (lib/places.ts quickPlaces), never the one
    in use, and the way to all of them. */
function Recent({ max }: { max: number }) {
  const { destinations: d, open } = useConnection();
  const { current } = useYourPlaces();
  const places = quickPlaces(d.proxies, d.groups, max + 1)
    .filter((c) => !samePlace(placeOfChange(c), current))
    .slice(0, max);
  if (!places.length) return null;
  const used = places.every((c) => (c.kind === "proxy" ? c.proxy.uses : c.group.uses) > 0);
  return (
    <section className="nx-recent" aria-label={used ? "Recent" : "Your proxies"}>
      <div className="nx-recent-head">
        <h2>{used ? "Recent" : "Your proxies"}</h2>
        <button type="button" className="nx-btn" onClick={() => open("proxies")}>
          All proxies
          <Icon.arrowRight />
        </button>
      </div>
      <div className="nx-recent-list">
        {places.map((c) => (
          <PlaceButton key={c.kind === "proxy" ? `p-${c.proxy.id}` : `g-${c.group.id}`} c={c} onPick={() => d.onConnect(placeOfChange(c))} />
        ))}
      </div>
    </section>
  );
}

/** H: one big button in the middle, the state over it, the place under it with Change, a few of yours below. */
function LookH({ n }: { n: Now }) {
  const { card } = n;
  return (
    <>
      <section className="nxh-stage" data-phase={card.phase} data-failing={n.failing || undefined} data-failed={n.failed ? "" : undefined}>
        <State n={n} />
        <button
          type="button"
          className="nxh-go"
          data-phase={card.phase}
          data-empty={n.empty || undefined}
          onClick={n.go}
          disabled={card.phase === "leaving"}
          aria-label={n.word}
        >
          {n.word}
        </button>
        <div className="nxh-place">
          <Mark n={n} />
          <div className="nxh-place-words">
            <b>{n.title}</b>
            <Facts n={n} />
          </div>
          {!n.empty && (
            <button type="button" className="nx-btn" onClick={card.onChangeTarget}>
              Change
            </button>
          )}
        </div>
      </section>
      <Recent max={4} />
    </>
  );
}

/** I: your list is the page. On top one bar: the state, the place, one switch. Under it every place of yours, groups
    first, in the order you saved them: a press connects there (or moves the connection there), the dot marks the one
    the switch uses, and each row says its speed. */
function LookI({ n }: { n: Now }) {
  const { card } = n;
  const { destinations: d, chosen, addProxies } = useConnection();
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const inUse: Place | null = d.goingTo ?? (d.running ? d.connected : null) ?? chosen;
  const all: ChangePlace[] = [
    ...d.groups.map((group): ChangePlace => ({ kind: "group", group })),
    ...d.proxies.map((proxy): ChangePlace => ({ kind: "proxy", proxy })),
  ];
  const found = query ? all.filter((c) => matches(c, query)) : all;
  const shown = found.slice(0, ROWS_AT_MOST);
  const groups = shown.filter((c) => c.kind === "group");
  const proxies = shown.filter((c) => c.kind === "proxy");
  const rows = (list: ChangePlace[]) => (
    <div className="nxi-rows" role="radiogroup" aria-label="Connect through">
      {list.map((c) => {
        const place = placeOfChange(c);
        const on = samePlace(place, inUse);
        const w = rowWords(c);
        const last = c.kind === "proxy" ? c.proxy.last : undefined;
        const bad = !!last && !last.ok;
        const checking = c.kind === "proxy" && d.checkingIds.has(c.proxy.id);
        return (
          <button
            key={c.kind === "proxy" ? `p-${c.proxy.id}` : `g-${c.group.id}`}
            type="button"
            role="radio"
            aria-checked={on}
            className="nxi-row"
            data-in-use={on || undefined}
            data-bad={bad || undefined}
            onClick={() => {
              if (!(d.running && samePlace(place, d.connected))) d.onConnect(place);
            }}
          >
            <i className="nxi-dot" aria-hidden="true" />
            {c.kind === "group" ? <Icon.layers /> : <Flag cc={w.cc} />}
            <span className="nxi-words">
              <b>{w.title}</b>
              <small>{w.sub}</small>
            </span>
            <span className="nxi-end num">
              {checking ? (
                "Testing…"
              ) : c.kind === "group" ? null : bad ? (
                "Not answering"
              ) : typeof last?.latencyMs === "number" ? (
                <Speed ms={last.latencyMs} />
              ) : (
                "Not tested yet"
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
  const total = d.proxies.length + d.groups.length;
  return (
    <>
      <section className="nxi-bar" data-phase={card.phase} data-failing={n.failing || undefined} data-failed={n.failed ? "" : undefined}>
        <div className="nxi-now">
          <State n={n} />
          <b className="nxi-place">
            <Mark n={n} />
            <span>{n.title}</span>
          </b>
          <Facts n={n} />
        </div>
        {n.empty ? (
          <button type="button" className="nx-btn is-main" onClick={addProxies}>
            Add proxies
          </button>
        ) : (
          <button
            type="button"
            role="switch"
            aria-checked={!n.off}
            aria-label={n.off ? "Connect" : n.word}
            title={n.off ? "Connect" : n.word}
            className="nxi-switch"
            data-phase={card.phase}
            onClick={n.go}
            disabled={card.phase === "leaving"}
          >
            <i />
          </button>
        )}
      </section>
      {!n.empty && (
        <section className="nxi-list" aria-label="Your proxies">
          <div className="nxi-head">
            <h2>
              Your proxies <span className="num">{spacedN(total)}</span>
            </h2>
            <label className="nx-search">
              <Icon.search />
              <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} placeholder="Search" aria-label="Search your proxies" />
            </label>
            <button type="button" className="nx-btn" onClick={d.onTestAll} disabled={!!d.testing || d.proxies.length === 0}>
              <Icon.refresh />
              {d.testing ? `Testing ${spacedN(d.testing.done)} of ${spacedN(d.testing.total)}` : "Test all"}
            </button>
            <button type="button" className="nx-btn is-main" onClick={addProxies}>
              <Icon.plus />
              Add proxies
            </button>
          </div>
          {found.length === 0 && <p className="nxi-none">None of yours matches &ldquo;{q.trim()}&rdquo;.</p>}
          {groups.length > 0 && (
            <>
              <h3 className="nxi-kind">Groups</h3>
              {rows(groups)}
            </>
          )}
          {proxies.length > 0 && (
            <>
              {groups.length > 0 && <h3 className="nxi-kind">Proxies</h3>}
              {rows(proxies)}
            </>
          )}
          {found.length > shown.length && (
            <p className="nxi-none">
              The first {spacedN(ROWS_AT_MOST)} of {spacedN(found.length)}: the search finds the rest, the Proxies page shows them all.
            </p>
          )}
        </section>
      )}
    </>
  );
}

/** The map with one card for the place on it (J, and K's top): the state, where you appear, the facts, the one button. */
function MapCard({ n }: { n: Now }) {
  const { card } = n;
  const health = card.status?.health;
  return (
    <section className="nxj-map" data-phase={card.phase} data-failing={n.failing || undefined} data-failed={n.failed ? "" : undefined}>
      <div className="nxj-art" aria-hidden="true">
        {/* A proxy that stopped lights nothing: the map goes dark with it. */}
        <DotMap cc={n.flag} phase={n.failing ? "off" : card.phase} zoom={n.live && !n.failing} lat={health?.latitude} lon={health?.longitude} />
      </div>
      <div className="nxj-card">
        <State n={n} />
        <h1 className="nxj-where">
          <Mark n={n} />
          <span>{n.title}</span>
        </h1>
        <Facts n={n} />
        <button type="button" className="nx-go" data-phase={card.phase} onClick={n.go} disabled={card.phase === "leaving"}>
          {n.word}
        </button>
      </div>
    </section>
  );
}

/** Data used (K): what went through your proxies and groups since you saved them, as the app counts it while connected
    (connect.rs): all of it as one number, down and up, then each place, the largest first, as a bar. With more than
    one profile, all of them together under it. */
function UsageCard() {
  return (
    <section className="dash-card nx-usage" aria-label="Data used">
      <div className="dash-card-head">
        <b>Data used</b>
        <span className="dash-hint">since you saved them</span>
      </div>
      <UsageFigures />
    </section>
  );
}

/** Data used's figures without a card: K's card holds them, and O's live card under Total (2026-12-27). */
export function UsageFigures() {
  const { destinations: d, profiles: pf, usedEverywhere } = useConnection();
  const rows = [
    ...d.groups.map((group): ChangePlace => ({ kind: "group", group })),
    ...d.proxies.map((proxy): ChangePlace => ({ kind: "proxy", proxy })),
  ]
    .map((c) => {
      const u = c.kind === "group" ? c.group.usage : c.proxy.usage;
      return { c, up: u?.up ?? 0, down: u?.down ?? 0, bytes: (u?.up ?? 0) + (u?.down ?? 0) };
    })
    .filter((r) => r.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes);
  const total = rows.reduce((s, r) => s + r.bytes, 0);
  const down = rows.reduce((s, r) => s + r.down, 0);
  const up = rows.reduce((s, r) => s + r.up, 0);
  const top = rows[0]?.bytes ?? 0;
  const shown = rows.slice(0, USAGE_ROWS);
  const rest = rows.slice(USAGE_ROWS);
  const share = (b: number) => (total ? Math.round((b / total) * 100) : 0);
  return (
    <div className="nx-usage">
      {total === 0 ? (
        <p className="nx-usage-none">Nothing yet. What goes through your proxies is counted here.</p>
      ) : (
        <>
          <p className="nx-usage-total">{formatBytes(total)}</p>
          <p className="nx-usage-split">
            ↓ {formatBytes(down)} down · ↑ {formatBytes(up)} up
          </p>
          <ul className="nx-usage-list">
            {shown.map((r) => {
              const w = rowWords(r.c);
              return (
                <li
                  key={r.c.kind === "proxy" ? `p-${r.c.proxy.id}` : `g-${r.c.group.id}`}
                  title={`${w.title}: ${formatBytes(r.bytes)}, ${share(r.bytes)}% of it all (${formatBytes(r.down)} down, ${formatBytes(r.up)} up)`}
                >
                  <span className="nx-usage-name">
                    {r.c.kind === "group" ? <Icon.layers /> : <Flag cc={w.cc} />}
                    <span>{w.title}</span>
                  </span>
                  <span className="nx-usage-bar" aria-hidden="true">
                    <i style={{ width: `${Math.max(1.5, (r.bytes / top) * 100)}%` }} />
                  </span>
                  <b className="nx-usage-n">{formatBytes(r.bytes)}</b>
                </li>
              );
            })}
          </ul>
          {rest.length > 0 && (
            <p className="nx-usage-more">
              And {spacedN(rest.length)} more: {formatBytes(rest.reduce((s, r) => s + r.bytes, 0))}
            </p>
          )}
        </>
      )}
      {pf.on && pf.list.length > 1 && (
        <p className="nx-usage-all">
          All profiles together <b>{formatBytes(usedEverywhere)}</b>
        </p>
      )}
    </div>
  );
}

/** K: J's map with its card on top, F's list of yours under it (handed in by DashDesign.tsx), and beside the list
    what went through your proxies. */
function LookK({ n, list }: { n: Now; list: ReactNode }) {
  return (
    <>
      <MapCard n={n} />
      <div className="dash-body" data-look="fit">
        {list}
        <div className="dash-stats">
          <UsageCard />
        </div>
      </div>
    </>
  );
}

/** One of yours as a large tile (P): its flag (a group, its mark), its name, its speed; the one in use in our blue with
    the words In use, and a group in use with New IP. A press moves the connection there. */
function Tile({ c, inUse }: { c: ChangePlace; inUse: boolean }) {
  const { destinations: d, card } = useConnection();
  const w = rowWords(c);
  const last = c.kind === "proxy" ? c.proxy.last : undefined;
  const bad = !!last && !last.ok;
  const ms = !bad && typeof last?.latencyMs === "number" ? last.latencyMs : null;
  const place = placeOfChange(c);
  return (
    <button
      type="button"
      className="nxp-tile"
      data-in-use={inUse || undefined}
      data-bad={bad || undefined}
      aria-pressed={inUse}
      onClick={() => {
        if (!(d.running && samePlace(place, d.connected))) d.onConnect(place);
      }}
      title={w.sub || undefined}
    >
      <span className="nxp-tile-top">
        {c.kind === "group" ? <Icon.layers /> : <Flag cc={w.cc} />}
        {inUse ? <span className="nxp-tile-on">In use</span> : ms != null ? <Speed ms={ms} /> : bad ? <span className="nxp-tile-bad">Not answering</span> : null}
      </span>
      <b>{w.title}</b>
      {inUse && c.kind === "group" && (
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
      )}
    </button>
  );
}

/** P (2026-12-29): the Dashboard as a quick switch. Your recent proxies as large tiles, a press moves the connection
    there; under them one live card for the speed, and a press on it opens Bandwidth, everything that went through your
    proxies. A window as narrow as a phone, whose sidebar holds no connection card, gets the connection on top. */
function LookP({ n }: { n: Now }) {
  const { card } = n;
  const { destinations: d, open, addProxies } = useConnection();
  const [face, setFace] = useState<"switch" | "bandwidth">("switch");
  const hist = useSpeedHistory(card, n.live);
  const inUse: Place | null = d.goingTo ?? (d.running ? d.connected : null);
  const recent = quickPlaces(d.proxies, d.groups, 8);
  const stats = card.status?.stats;
  const session = stats ? stats.bytes_down + stats.bytes_up : 0;
  if (face === "bandwidth")
    return (
      <section className="nxp-bw" aria-label="Bandwidth">
        <div className="nxp-bw-head">
          <button type="button" className="nx-btn" onClick={() => setFace("switch")}>
            <Icon.arrowRight className="nxp-back" />
            Dashboard
          </button>
          <h2>Bandwidth</h2>
          <span className="nxp-bw-hint">since you saved them</span>
        </div>
        <div className="dash-card nxp-bw-card">
          <UsageFigures />
        </div>
      </section>
    );
  return (
    <>
      <div className="nxp-now" data-phase={card.phase} data-failing={n.failing || undefined}>
        <div className="nxp-now-words">
          <State n={n} />
          <b>
            <Mark n={n} />
            <span>{n.title}</span>
          </b>
        </div>
        <button type="button" className="nx-go" data-phase={card.phase} onClick={n.go} disabled={card.phase === "leaving"}>
          {n.word}
        </button>
      </div>
      <section className="nxp-recent" aria-label="Recent proxies">
        <div className="nxp-head">
          <h2>Recent</h2>
          <button type="button" className="nx-btn" onClick={() => open("proxies")}>
            All proxies
            <Icon.arrowRight />
          </button>
        </div>
        {recent.length ? (
          <div className="nxp-tiles">
            {recent.map((c) => (
              <Tile key={c.kind === "proxy" ? `p-${c.proxy.id}` : `g-${c.group.id}`} c={c} inUse={samePlace(placeOfChange(c), inUse)} />
            ))}
          </div>
        ) : (
          <div className="nxp-none">
            <p>No proxies yet.</p>
            <button type="button" className="nx-btn is-main" onClick={addProxies}>
              Add proxies
            </button>
          </div>
        )}
      </section>
      <button type="button" className="dash-card nxp-live" onClick={() => setFace("bandwidth")} aria-label="Live speed. Opens Bandwidth">
        <span className="nxp-live-head">
          <b>Live</b>
          <span className="nxp-live-go">
            Bandwidth
            <Icon.arrowRight />
          </span>
        </span>
        <span className="nxp-live-rates">
          <b className="num">↓ {formatRate(n.live && card.rate ? card.rate.down : 0)}</b>
          <small className="num">↑ {formatRate(n.live && card.rate ? card.rate.up : 0)}</small>
          <small className="num">{formatBytes(session)} this session</small>
        </span>
        <SpeedChart down={hist.down} up={hist.up} />
      </button>
    </>
  );
}

/** J: a search over yours on top, the map with one card for the place on it, a few of yours under it. */
function LookJ({ n }: { n: Now }) {
  const { d, places } = useYourPlaces();
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const found = query ? places.filter((c) => matches(c, query)).slice(0, 6) : [];
  const take = (c: ChangePlace) => {
    const place = placeOfChange(c);
    if (!(d.running && samePlace(place, d.connected))) d.onConnect(place);
    setQ("");
  };
  return (
    <>
      {!n.empty && (
        <div className="nxj-find">
          <label className="nx-search">
            <Icon.search />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setQ("");
                if (e.key === "Enter" && found[0]) take(found[0]);
              }}
              placeholder="Search your proxies"
              aria-label="Search your proxies"
            />
          </label>
          {query && (
            <div className="nxj-found">
              {found.length ? (
                found.map((c) => <PlaceButton key={c.kind === "proxy" ? `p-${c.proxy.id}` : `g-${c.group.id}`} c={c} onPick={() => take(c)} />)
              ) : (
                <p className="nxi-none">None of yours matches &ldquo;{q.trim()}&rdquo;.</p>
              )}
            </div>
          )}
        </div>
      )}
      <MapCard n={n} />
      <Recent max={5} />
    </>
  );
}

/** One of the new looks as the whole Dashboard. The profile, the kill switch of a narrow window and the notices stand on
    top as on every look. */
export default function DashNext({ look, card, note, list }: { look: NextLook; card: ConnectionCardProps; note: ReactNode; list?: ReactNode }) {
  const n = useNow(card);
  return (
    <div className="dash nx" data-look={look}>
      <ProfileSwitch where="page" />
      <div className="dash-switches">
        <KillSwitchRow />
      </div>
      <ConnMessages p={{ ...card, error: null }} />
      {look === "H" ? <LookH n={n} /> : look === "I" ? <LookI n={n} /> : look === "J" ? <LookJ n={n} /> : look === "P" ? <LookP n={n} /> : <LookK n={n} list={list} />}
      {note}
    </div>
  );
}

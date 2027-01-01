import type { ReactNode } from "react";
import { formatBytes, formatDuration, formatRate, spacedN } from "../../lib/connect";
import type { ChangePlace } from "../../lib/places";
import { Flag, Icon } from "../ui";
import { useConnection } from "./connection";
import type { ConnectionCardProps } from "./ConnectionParts";
import { rowWords } from "./dashWords";
import { SpeedChart } from "./SpeedChart";

/* What is under O's blue top in the Dashboard's information look R (2026-12-31: the Dashboard tells, it does not
   switch; R ships). The bandwidth of every proxy on the left, a line each with a bar under it; on the right the
   speed, wide and as tall as the room left, and this session in four figures. The blue top already says where you are
   and your address, so no box says it again, and nothing asks for anything (the privacy box left). A
   press on the bandwidth or the speed opens its own page with all of it (InfoDetail). Styles: styles/dash.css, "The
   information look R". */

export type InfoLook = "R";
export const INFO_LOOKS: ReadonlySet<string> = new Set<InfoLook>(["R"]);
export type InfoView = "bandwidth" | "speed";
/** Fired by the sidebar's Dashboard: the Dashboard itself, not one of its pages. */
export const DASH_HOME = "hproxy-dashboard-home";

type Info = { card: ConnectionCardProps; hist: { down: number[]; up: number[] }; live: boolean; failing: boolean };

/** A box; one that opens a page says so in its top line, and a press anywhere on it opens that page (the button's
    edge is stretched over the box). */
function Box({ name, hint, area, onOpen, children }: { name: string; hint?: string; area: string; onOpen?: () => void; children: ReactNode }) {
  return (
    <section className="dash-card di-box" data-area={area} data-opens={onOpen ? "" : undefined} aria-label={name}>
      <div className="di-head">
        <b>{name}</b>
        {hint && <span>{hint}</span>}
        {onOpen && (
          <button type="button" className="di-open" onClick={onOpen} aria-label={`${name}: everything`}>
            Details
            <Icon.arrowRight />
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

/** The speed now, down large and up under it, beside the last minute as a line. */
function Speed({ card, hist, live, onOpen }: Info & { onOpen: () => void }) {
  return (
    <Box name="Speed" hint="last minute" area="speed" onOpen={onOpen}>
      <div className="di-speed">
        <p className="di-big num">
          ↓ {formatRate(live && card.rate ? card.rate.down : 0)}
          <small>↑ {formatRate(live && card.rate ? card.rate.up : 0)}</small>
        </p>
        <SpeedChart down={hist.down} up={hist.up} />
      </div>
    </Box>
  );
}

/** This connection in four figures: what it carried (each way under it), how long, how fast on average, how many
    connections went through it. */
function Session({ card, live }: Info) {
  const s = card.status?.stats;
  const started = card.status?.started_at_ms;
  const bytes = s ? s.bytes_down + s.bytes_up : 0;
  const secs = started ? (card.now - started) / 1000 : 0;
  return (
    <Box name="This session" area="session">
      {live && s ? (
        <div className="di-stats">
          <div>
            <span>Data used</span>
            <b className="num">{formatBytes(bytes)}</b>
            <small className="num">
              ↓ {formatBytes(s.bytes_down)} · ↑ {formatBytes(s.bytes_up)}
            </small>
          </div>
          <div>
            <span>Connected for</span>
            <b className="num">{started ? formatDuration(card.now - started) : "Just now"}</b>
          </div>
          <div>
            <span>Average speed</span>
            <b className="num">{formatRate(secs >= 1 ? bytes / secs : 0)}</b>
          </div>
          <div>
            <span>Connections</span>
            <b className="num">{spacedN(s.connections)}</b>
          </div>
        </div>
      ) : (
        <p className="di-none">Not connected</p>
      )}
    </Box>
  );
}

/** Every proxy and group that carried anything, most first, with what each carried each way. */
function useUsage() {
  const { destinations: d, profiles: pf, usedEverywhere } = useConnection();
  const all: ChangePlace[] = [...d.groups.map((group): ChangePlace => ({ kind: "group", group })), ...d.proxies.map((proxy): ChangePlace => ({ kind: "proxy", proxy }))];
  const rows = all
    .map((c) => {
      const u = c.kind === "group" ? c.group.usage : c.proxy.usage;
      return { c, up: u?.up ?? 0, down: u?.down ?? 0, bytes: (u?.up ?? 0) + (u?.down ?? 0) };
    })
    .filter((r) => r.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes);
  return {
    rows,
    total: rows.reduce((n, r) => n + r.bytes, 0),
    down: rows.reduce((n, r) => n + r.down, 0),
    up: rows.reduce((n, r) => n + r.up, 0),
    top: rows[0]?.bytes ?? 0,
    unused: all.length - rows.length,
    everywhere: pf.on && pf.list.length > 1 ? usedEverywhere : null,
  };
}

const placeKey = (c: ChangePlace) => (c.kind === "proxy" ? `p-${c.proxy.id}` : `g-${c.group.id}`);

/** The bandwidth on the Dashboard: the total with each way beside it, then a line per proxy (its name, what it
    carried) with its share as a bar under it, as many whole lines as the box has room for; every profile's total at
    its foot. */
function BandwidthBox({ onOpen }: { onOpen: () => void }) {
  const u = useUsage();
  return (
    <Box name="Bandwidth" hint="all time" area="bandwidth" onOpen={onOpen}>
      {u.total === 0 ? (
        <p className="di-none">Nothing yet. What goes through your proxies is counted here.</p>
      ) : (
        <>
          <div className="di-total">
            <p className="di-big num">{formatBytes(u.total)}</p>
            <p className="di-ways num">
              <span>↓ {formatBytes(u.down)} down</span>
              <span>↑ {formatBytes(u.up)} up</span>
            </p>
          </div>
          <ul className="di-bw">
            {u.rows.map((r) => {
              const w = rowWords(r.c);
              return (
                <li key={placeKey(r.c)}>
                  <span className="di-bw-line">
                    <span className="di-name">
                      {r.c.kind === "group" ? <Icon.layers /> : <Flag cc={w.cc} />}
                      <span>{w.title}</span>
                    </span>
                    <b className="num">{formatBytes(r.bytes)}</b>
                  </span>
                  <span className="di-bar" aria-hidden="true">
                    <i style={{ width: `${Math.max(1.5, (r.bytes / u.top) * 100)}%` }} />
                  </span>
                </li>
              );
            })}
          </ul>
          {u.everywhere != null && (
            <p className="di-all">
              <span>All profiles together</span>
              <b className="num">{formatBytes(u.everywhere)}</b>
            </p>
          )}
        </>
      )}
    </Box>
  );
}

/** R: the bandwidth on the left, beside a column of the speed and this session. */
export default function DashInfo({ onOpen, ...info }: Info & { look: InfoLook; onOpen: (v: InfoView) => void }) {
  return (
    <div className="dash-body di" data-look="fit" data-info="R">
      <BandwidthBox onOpen={() => onOpen("bandwidth")} />
      <div className="di-side">
        <Speed {...info} onOpen={() => onOpen("speed")} />
        <Session {...info} />
      </div>
    </div>
  );
}

/* ---------- The two pages a box opens ---------- */

/** Every proxy and group that carried anything, most first, each way and in all, with its share as a bar. */
function BandwidthAll() {
  const { rows, total, down, up, top, unused, everywhere } = useUsage();
  return (
    <>
      <section className="dash-card di-sum" aria-label="In all">
        <div>
          <span>In all</span>
          <b className="num">{formatBytes(total)}</b>
        </div>
        <div>
          <span>Down</span>
          <b className="num">{formatBytes(down)}</b>
        </div>
        <div>
          <span>Up</span>
          <b className="num">{formatBytes(up)}</b>
        </div>
        {everywhere != null && (
          <div>
            <span>All profiles together</span>
            <b className="num">{formatBytes(everywhere)}</b>
          </div>
        )}
      </section>
      <section className="dash-card di-table">
        {total === 0 ? (
          <p className="di-none">Nothing yet. What goes through your proxies is counted here.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th scope="col">Proxy</th>
                <th scope="col" className="di-way">
                  Down
                </th>
                <th scope="col" className="di-way">
                  Up
                </th>
                <th scope="col">In all</th>
                <th scope="col" className="di-share">
                  <span className="sr-only">Share</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const w = rowWords(r.c);
                return (
                  <tr key={placeKey(r.c)}>
                    <th scope="row">
                      <span className="di-name">
                        {r.c.kind === "group" ? <Icon.layers /> : <Flag cc={w.cc} />}
                        <span>{w.title}</span>
                      </span>
                    </th>
                    <td className="di-way num">{formatBytes(r.down)}</td>
                    <td className="di-way num">{formatBytes(r.up)}</td>
                    <td className="num">
                      <b>{formatBytes(r.bytes)}</b>
                    </td>
                    <td className="di-share" aria-label={`${total ? Math.round((r.bytes / total) * 100) : 0}% of it all`}>
                      <span className="di-bar">
                        <i style={{ width: `${Math.max(1.5, (r.bytes / top) * 100)}%` }} />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {unused > 0 && total > 0 && (
          <p className="di-more">
            {spacedN(unused)} more {unused === 1 ? "has" : "have"} carried nothing yet
          </p>
        )}
      </section>
    </>
  );
}

/** The speed now and at its fastest, the ping, the last minute large, and what this connection did. */
function SpeedAll({ card, hist, live }: Info) {
  const s = card.status?.stats;
  const started = card.status?.started_at_ms;
  const ms = card.status?.health?.latency_ms;
  return (
    <>
      <section className="dash-card di-sum" aria-label="Now">
        <div>
          <span>Down now</span>
          <b className="num">{formatRate(live && card.rate ? card.rate.down : 0)}</b>
        </div>
        <div>
          <span>Up now</span>
          <b className="num">{formatRate(live && card.rate ? card.rate.up : 0)}</b>
        </div>
        <div>
          <span>Fastest this minute</span>
          <b className="num">{formatRate(live ? Math.max(0, ...hist.down) : 0)}</b>
        </div>
        <div>
          <span>Ping</span>
          <b className="num">{live && typeof ms === "number" ? `${ms} ms` : "None yet"}</b>
        </div>
      </section>
      <section className="dash-card di-chart">
        <div className="di-head">
          <b>Last minute</b>
          <span className="di-keys">
            <span>
              <i data-key="down" />
              Down
            </span>
            <span>
              <i data-key="up" />
              Up
            </span>
          </span>
        </div>
        <SpeedChart down={hist.down} up={hist.up} />
      </section>
      <section className="dash-card di-sum" aria-label="This session">
        <div>
          <span>This session</span>
          <b className="num">{live && s ? formatBytes(s.bytes_down + s.bytes_up) : "Not connected"}</b>
        </div>
        <div>
          <span>Connected for</span>
          <b className="num">{live && started ? formatDuration(card.now - started) : "None yet"}</b>
        </div>
        <div>
          <span>Connections</span>
          <b className="num">{live && s ? spacedN(s.connections) : "None yet"}</b>
        </div>
      </section>
    </>
  );
}

/** A box's own page in the Dashboard's place, with the way back on top. */
export function InfoDetail({ view, onBack, ...info }: Info & { view: InfoView; onBack: () => void }) {
  return (
    <div className="dash di-page" data-view={view}>
      <div className="di-page-head">
        <button type="button" className="di-back" onClick={onBack}>
          <Icon.arrowLeft />
          Dashboard
        </button>
        <h2>{view === "bandwidth" ? "Bandwidth" : "Speed"}</h2>
      </div>
      {view === "bandwidth" ? <BandwidthAll /> : <SpeedAll {...info} />}
    </div>
  );
}

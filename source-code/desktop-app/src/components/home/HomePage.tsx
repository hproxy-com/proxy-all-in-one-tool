import Rank, { type RankLevel } from "../shell/Rank";
import type { ShellMode } from "../shell/Sidebar";

/* Home: the live picture of the connection. Where you appear, what it goes through
   and what that proxy can carry (its rank), how fast it runs, what is going through
   right now, and the fastest places one click away. Direction "a"
   shows the exit as big type; "b" draws the connection as a route.
   Styles: styles/shell.css. */

export type HomeExit = { cc: string; city: string; country: string; ip: string; network: string; ms: number };
export type HomeThrough = { name: string; detail: string };
export type HomeFlow = { name: string; bytes: number };
export type HomePlace = { id: string; cc: string; name: string; ms: number; rank: RankLevel; now?: boolean };

export type HomeProps = {
  dir: "a" | "b";
  mode: ShellMode;
  connected: boolean;
  exit: HomeExit;
  through: HomeThrough;
  rank: RankLevel;
  /** Where the person is without a proxy (shown while not connected). */
  own: { cc: string; city: string; country: string; ip: string };
  downSeries: number[];
  upSeries: number[];
  down: string;
  up: string;
  usedToday: string;
  usedSession: string;
  flows: HomeFlow[];
  places: HomePlace[];
  onPlace?: (id: string) => void;
  onNewIp?: () => void;
};

/** Bytes as a person reads them. */
export function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`;
  return `${n} B`;
}

/** What goes through with this rank, in one sentence that follows the rank's word. */
export function coverText(rank: RankLevel): string {
  switch (rank) {
    case 4:
      return "Games and calls too, encrypted all the way to the proxy.";
    case 3:
      return "Games and calls too. The way to the proxy isn't encrypted.";
    case 2:
      return "Games and calls can't use this proxy, so they're blocked to keep your IP hidden.";
    case 1:
      return "Only web traffic. Other apps are blocked to keep your IP hidden.";
    default:
      return "It passes your real IP along. Pick another one for privacy.";
  }
}

/** Three bars, as connector apps show speed: under 200 ms three, under 500 two, else one. */
function Signal({ ms }: { ms: number }) {
  const lit = ms < 200 ? 3 : ms < 500 ? 2 : 1;
  return (
    <span className="hm-signal" aria-hidden>
      {[1, 2, 3].map((n) => (
        <span key={n} data-on={n <= lit || undefined} />
      ))}
    </span>
  );
}

function Flag({ cc }: { cc: string }) {
  return <span className={`fi fi-${cc.toLowerCase()}`} aria-hidden />;
}

/** A smooth curve through the points (Catmull-Rom as cubic Béziers): one sample a
    second is jagged as drawn straight, and the curve still passes every sample. */
function smoothPath(pts: [number, number][]): string {
  if (pts.length === 0) return "";
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

/** The live speed: download and upload as two lines over hairlines, newest on the right. */
function SpeedGraph({ down, up }: { down: number[]; up: number[] }) {
  const w = 600;
  const h = 150;
  const top = Math.max(1, ...down, ...up) * 1.15;
  const line = (s: number[]) =>
    smoothPath(s.map((v, i) => [(i / Math.max(1, s.length - 1)) * w, h - (v / top) * h] as [number, number]));
  return (
    <svg className="hm-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="Live speed, the last minute">
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} className="grid" x1="0" x2={w} y1={h * f} y2={h * f} vectorEffect="non-scaling-stroke" />
      ))}
      <path className="up" d={line(up)} vectorEffect="non-scaling-stroke" />
      <path className="down" d={line(down)} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function GraphBlock({ downSeries, upSeries, down, up }: Pick<HomeProps, "downSeries" | "upSeries" | "down" | "up">) {
  return (
    <section className="hm-graph">
      <div className="hm-graph-head">
        <span className="hm-cap">Live speed</span>
        <div className="hm-legend">
          <span>
            <i style={{ background: "var(--digi)" }} />
            Down <b>{down}</b>
          </span>
          <span>
            <i style={{ background: "var(--aqua)" }} />
            Up <b>{up}</b>
          </span>
        </div>
      </div>
      <SpeedGraph down={downSeries} up={upSeries} />
    </section>
  );
}

function Flows({ mode, flows }: Pick<HomeProps, "mode" | "flows">) {
  const most = Math.max(1, ...flows.map((f) => f.bytes));
  return (
    <section>
      <span className="hm-cap">{mode === "vpn" ? "Apps going through now" : "Sites going through now"}</span>
      {flows.map((f) => (
        <div key={f.name} className="hm-flow">
          <span className="hm-flow-name">
            {f.name}
            <span className="hm-flow-kind">{mode === "vpn" ? "app" : "site"}</span>
          </span>
          <span className="hm-bar" aria-hidden>
            <i style={{ width: `${Math.max(4, (f.bytes / most) * 100)}%` }} />
          </span>
          <span className="hm-flow-bytes">{formatBytes(f.bytes)}</span>
        </div>
      ))}
    </section>
  );
}

function Places({ places, onPlace, title = "Fastest places" }: Pick<HomeProps, "places" | "onPlace"> & { title?: string }) {
  return (
    <section className="hm-places">
      <span className="hm-cap">{title}</span>
      {places.map((p) => (
        <button key={p.id} type="button" className="hm-place" onClick={() => onPlace?.(p.id)}>
          <Flag cc={p.cc} />
          <span className="hm-place-name">{p.name}</span>
          {p.now ? <span className="hm-place-now">Connected</span> : <Rank level={p.rank} />}
          <span className="hm-place-ms">{p.ms} ms</span>
        </button>
      ))}
    </section>
  );
}

function Disconnected(p: HomeProps) {
  return (
    <>
      <section className="hm-readout">
        <span className="hm-cap">You are not connected</span>
        <div className="hm-where" data-off>
          <Flag cc={p.own.cc} />
          {p.own.city}, {p.own.country}
        </div>
        <div className="hm-addr">
          <span className="hm-ip">{p.own.ip}</span>
          <span>Sites see your own address. Connect, or pick a place below.</span>
        </div>
      </section>
      <Places places={p.places} onPlace={p.onPlace} title="Connect to" />
    </>
  );
}

function HomeA(p: HomeProps) {
  if (!p.connected) return <Disconnected {...p} />;
  return (
    <>
      <section className="hm-readout">
        <span className="hm-cap">Where you appear</span>
        <div className="hm-where">
          <Flag cc={p.exit.cc} />
          {p.exit.city}, {p.exit.country}
        </div>
        <div className="hm-addr">
          <span className="hm-ip">{p.exit.ip}</span>
          <span>{p.exit.network}</span>
          <span className="hm-ms">
            <Signal ms={p.exit.ms} />
            {p.exit.ms} ms
          </span>
        </div>
        <div className="hm-through">
          <span className="hm-through-label">Through</span>
          <span className="hm-through-name">{p.through.name}</span>
          <span className="hm-through-detail">{p.through.detail}</span>
          <span className="hm-actions">
            <button type="button" className="hm-btn" onClick={p.onNewIp}>
              New IP
            </button>
            <button type="button" className="hm-btn" data-plain>
              Switch
            </button>
          </span>
        </div>
        <div className="hm-cover" data-level={p.rank}>
          <Rank level={p.rank} />
          <span className="hm-cover-text">{coverText(p.rank)}</span>
          {(p.rank === 1 || p.rank === 2) && (
            <button type="button" className="hm-link">
              Let them go direct
            </button>
          )}
        </div>
      </section>
      <GraphBlock {...p} />
      <div className="hm-cols">
        <Flows mode={p.mode} flows={p.flows} />
        <section className="hm-used">
          <div>
            <span className="hm-cap">Used today</span>
            <div className="hm-num">
              {p.usedToday}
              <small>across every place you used</small>
            </div>
          </div>
          <div>
            <span className="hm-cap">This connection</span>
            <div className="hm-num">
              {p.usedSession}
              <small>since you connected</small>
            </div>
          </div>
        </section>
      </div>
      <Places places={p.places} onPlace={p.onPlace} />
    </>
  );
}

function HomeB(p: HomeProps) {
  return (
    <>
      <section className="hm-route">
        <span className="hm-cap">Your connection</span>
        <div className="hm-stations">
          <div className="hm-line" aria-hidden>
            <i />
            <i />
            <i />
          </div>
          <div className="hm-st">
            <div className="hm-st-label">From</div>
            <div className="hm-st-value">This computer</div>
            <div className="hm-st-sub">{p.mode === "vpn" ? "every app" : "apps that use proxy settings"}</div>
          </div>
          <div className="hm-st">
            <div className="hm-st-label">Through</div>
            <div className="hm-st-value">{p.through.name}</div>
            <div className="hm-st-sub">{p.through.detail}</div>
          </div>
          <div className="hm-st">
            <div className="hm-st-label">You appear in</div>
            <div className="hm-st-value">
              <Flag cc={p.exit.cc} />
              {p.exit.city}, {p.exit.country}
            </div>
            <div className="hm-st-sub">
              <span className="hm-ip">{p.exit.ip}</span> · {p.exit.network}
            </div>
          </div>
        </div>
        <div className="hm-route-actions">
          <button type="button" className="hm-btn" onClick={p.onNewIp}>
            New IP
          </button>
          <button type="button" className="hm-btn" data-plain>
            Switch
          </button>
        </div>
      </section>
      <div className="hm-numbers">
        <div>
          <span className="hm-cap">Latency</span>
          <div className="hm-num">{p.exit.ms} ms</div>
        </div>
        <div>
          <span className="hm-cap">Down</span>
          <div className="hm-num">{p.down}</div>
        </div>
        <div>
          <span className="hm-cap">Up</span>
          <div className="hm-num">{p.up}</div>
        </div>
        <div>
          <span className="hm-cap">Used today</span>
          <div className="hm-num">{p.usedToday}</div>
        </div>
      </div>
      <GraphBlock {...p} />
      <div className="hm-cols">
        <Flows mode={p.mode} flows={p.flows} />
        <Places places={p.places} onPlace={p.onPlace} />
      </div>
    </>
  );
}

export default function HomePage(props: HomeProps) {
  return props.dir === "b" ? <HomeB {...props} /> : <HomeA {...props} />;
}

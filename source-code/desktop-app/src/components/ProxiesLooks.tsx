import { useEffect, useState } from "react";
import { askProxies } from "../lib/proxiesAsk";
import { lastCheckWords, type Place, type ProxyView } from "../lib/places";
import type { Detected } from "../lib/previewDetect";
import { thisDevice } from "../lib/tauri";
import { useConnection } from "./connect/connection";
import { Speed } from "./connect/PlaceRow";
import { rowProblem, rowState, rowStopped } from "./connect/rowState";
import { Flag, Icon } from "./ui";

/* The Proxies page's looks E and F, browser preview only (ProxiesPage.tsx renders this in the round): your proxies
   as cards cut like the sidebar's, and as a table with the columns people compare. Every press goes to the real
   places, and Add and Paste what I copied open the page's own box (lib/proxiesAsk.ts), so nothing is added twice.
   What a proxy "is" (its kind and network) comes from the preview's sample words until detection is built
   (lib/previewDetect.ts). Styles: styles/pages.css, "Proxies, E and F". */

function useDetected(): ((address: string) => Detected | null) | null {
  const [fn, setFn] = useState<((address: string) => Detected | null) | null>(null);
  useEffect(() => {
    void import("../lib/previewDetect").then((m) => setFn(() => m.detectedOf));
  }, []);
  return fn;
}

const protoOf = (s: ProxyView): string =>
  s.scheme ? s.scheme.toUpperCase().replace("SOCKS5H", "SOCKS5") : s.last?.way ? s.last.way.toUpperCase() : "";

const matches = (s: ProxyView, q: string): boolean =>
  !q || [s.address, s.name ?? "", s.user ?? "", s.last?.place ?? ""].some((w) => w.toLowerCase().includes(q));

export default function ProxiesLooks() {
  const { destinations: d } = useConnection();
  const detect = useDetected();
  const [q, setQ] = useState("");
  const list = d.proxies.filter((s) => matches(s, q.trim().toLowerCase()));

  /** Everything a view needs about one proxy, worked out once. */
  const about = (s: ProxyView) => {
    const place: Place = { kind: "proxy", id: s.id };
    const state = rowState(place, d);
    const stopped = rowStopped(place, d);
    const problem = rowProblem(place, d);
    const failed = !!s.last && !s.last.ok;
    const det = detect ? detect(s.address) : null;
    return {
      place,
      state,
      bad: problem ?? (failed ? (lastCheckWords(s.last)?.text ?? "Not answering") : null),
      ms: s.last?.ok && !stopped ? (s.last.latencyMs ?? null) : null,
      cc: s.last?.cc ?? s.about?.country?.toLowerCase(),
      title: s.name || s.address,
      sub: s.name ? s.address : "",
      what: [protoOf(s) || det?.proto, det?.kind, det?.network].filter(Boolean).join(" · "),
      proto: protoOf(s) || det?.proto || "",
      where: s.last?.place ?? "",
      go: stopped ? "Not answering" : state === "connected" ? "Connected" : state === "connecting" ? "Connecting…" : d.running ? "Switch here" : "Connect",
    };
  };
  const connect = (s: ProxyView) => {
    const a = about(s);
    if (a.state !== "connected") d.onConnect(a.place);
  };
  const flagOf = (cc: string | undefined) => (cc ? <Flag cc={cc} /> : <Icon.globe />);

  return (
    <div className="pl">
      <div className="pl-head">
        <label className="pl-search">
          <Icon.search />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your proxies" aria-label="Search your proxies" />
        </label>
        <button type="button" className="pl-paste" onClick={() => askProxies("paste")}>
          <Icon.clipboard />
          Paste what I copied
        </button>
        <button type="button" className="pl-add" onClick={() => askProxies("add")}>
          Add proxies
        </button>
      </div>

      {/* E: cards, cut like the sidebar's; a press connects, the connected one solid blue. */}
      <div className="pl-look pl-cards">
        {list.map((s) => {
          const a = about(s);
          return (
            <button key={s.id} type="button" className="pl-card" data-state={a.state} data-bad={a.bad ? "" : undefined} onClick={() => connect(s)} disabled={d.busy && a.state !== "connected"}>
              <span className="pl-card-top">
                {flagOf(a.cc)}
                {a.ms != null ? <Speed ms={a.ms} /> : a.bad ? <b className="pl-bad">{a.bad}</b> : null}
              </span>
              <span className="pl-card-name" data-mono={s.name ? undefined : ""}>
                {a.title}
              </span>
              {a.sub && <span className="pl-card-sub num">{a.sub}</span>}
              <span className="pl-card-what">{a.what || a.where || "Not checked yet"}</span>
              <span className="pl-card-go">{a.go}</span>
            </button>
          );
        })}
      </div>

      {/* F: a table, one line each, the columns people compare. */}
      <div className="pl-look pl-table">
        <div className="pl-tr pl-th" aria-hidden="true">
          <span>Proxy</span>
          <span>Protocol</span>
          <span>What it is</span>
          <span>Comes out in</span>
          <span>Speed</span>
          <span />
        </div>
        {list.map((s) => {
          const a = about(s);
          const det = detect ? detect(s.address) : null;
          return (
            <div key={s.id} className="pl-tr" data-state={a.state} data-bad={a.bad ? "" : undefined}>
              <span className="pl-td-proxy">
                {flagOf(a.cc)}
                <span>
                  <b data-mono={s.name ? undefined : ""}>{a.title}</b>
                  {a.sub && <small className="num">{a.sub}</small>}
                </span>
              </span>
              <span>{a.proto}</span>
              <span>{det ? `${det.kind} · ${det.network}` : ""}</span>
              <span>{a.where}</span>
              <span>{a.ms != null ? <Speed ms={a.ms} /> : a.bad ? <b className="pl-bad">{a.bad}</b> : ""}</span>
              <span>
                <button type="button" className="pl-go" onClick={() => connect(s)} disabled={a.state === "connected" || d.busy}>
                  {a.go}
                </button>
              </span>
            </div>
          );
        })}
      </div>

      <p className="pl-kept">Kept on {thisDevice()} only.</p>
    </div>
  );
}

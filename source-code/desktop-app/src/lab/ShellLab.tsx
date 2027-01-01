import { useEffect, useMemo, useRef, useState } from "react";
import Sidebar, { type ShellPage } from "../components/shell/Sidebar";
import HomePage, { formatBytes, type HomeFlow, type HomePlace } from "../components/home/HomePage";
import { Icon } from "../components/ui/Icon";
import LabProxies, { type LabProxy } from "./LabProxies";
import LabSettings from "./LabSettings";
import "../styles/shell.css";

/* The design lab for the computer app's new frame: the sidebar, Home, Proxies and
   Settings with demo data that moves like the real thing (the speed every second, one
   click connects, New IP, Disconnect). Opened only in the browser preview
   (`?lab=shell`, see main.tsx), never in the installed app.
   Address: ?lab=shell&d=a|b&theme=light|midnight&page=home|proxies|settings.
   Addresses are documentation ranges (RFC 5737), the network a documentation one
   (RFC 5398), hosts example ones. */

const PROXIES: LabProxy[] = [
  { id: "fra", cc: "DE", name: "Frankfurt sessions", kind: "HProxy residential, group of 20", host: "example.hproxy.com:8000", rank: 2, ms: 38, city: "Frankfurt", country: "Germany", exitIp: "203.0.113.9", network: "AS64500 Example Broadband" },
  { id: "home", cc: "NL", name: "Home server", kind: "WireGuard", host: "wg.example.net:51820", rank: 4, ms: 22, city: "Amsterdam", country: "Netherlands", exitIp: "198.51.100.14", network: "AS64501 Example Fiber" },
  { id: "tokyo", cc: "JP", name: "Tokyo node", kind: "Shadowsocks", host: "203.0.113.40:8388", rank: 4, ms: 142, city: "Tokyo", country: "Japan", exitIp: "203.0.113.40", network: "AS64502 Example Cloud" },
  { id: "game", cc: "GB", name: "Game proxy", kind: "SOCKS5 with UDP", host: "198.51.100.23:1080", rank: 3, ms: 31, city: "London", country: "United Kingdom", exitIp: "198.51.100.23", network: "AS64503 Example Hosting" },
  { id: "office", cc: "US", name: "Office proxy", kind: "HTTPS proxy", host: "proxy.example.org:443", rank: 2, ms: 92, city: "New York", country: "United States", exitIp: "192.0.2.77", network: "AS64504 Example Business" },
  { id: "free-br", cc: "BR", name: "Free list, Brazil", kind: "HTTP", host: "198.51.100.77:8080", rank: 1, ms: 340, city: "São Paulo", country: "Brazil", exitIp: "198.51.100.77", network: "AS64505 Example Telecom" },
  { id: "free-x", cc: "US", name: "Free list, unknown", kind: "HTTP, transparent", host: "203.0.113.200:3128", rank: 0, ms: 510, city: "Dallas", country: "United States", exitIp: "203.0.113.200", network: "AS64506 Example Hosting" },
];

const APPS: HomeFlow[] = [
  { name: "Chrome", bytes: 412e6 },
  { name: "Steam", bytes: 1.21e9 },
  { name: "Discord", bytes: 88e6 },
  { name: "Telegram", bytes: 41e6 },
  { name: "Spotify", bytes: 23e6 },
];

const SAMPLES = 60;

/** One step of a random walk that stays near `base`, like real traffic. */
function next(v: number, base: number, swing: number): number {
  const w = Math.max(0.05, v + (Math.random() - 0.5) * swing);
  return w * 0.86 + base * 0.14;
}

function startSeries(base: number, swing: number): number[] {
  const out = [base];
  while (out.length < SAMPLES) out.push(next(out[out.length - 1], base, swing));
  return out;
}

function speed(mb: number): string {
  return `${mb.toFixed(1)} MB/s`;
}

function clock(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function ShellLab() {
  const q = new URLSearchParams(window.location.search);
  const dir = q.get("d") === "b" ? "b" : "a";
  const startPage = (["home", "proxies", "settings"] as const).find((p) => p === q.get("page")) ?? "home";

  const [page, setPage] = useState<ShellPage>(startPage);
  const [currentId, setCurrentId] = useState<string>("fra");
  const [connected, setConnected] = useState(true);
  const [seconds, setSeconds] = useState(6130);
  const [down, setDown] = useState(() => startSeries(6, 2.4));
  const [up, setUp] = useState(() => startSeries(0.6, 0.5));
  const [session, setSession] = useState(212e6);
  const [exitIp, setExitIp] = useState<string | null>(null);
  const tick = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (q.get("theme") === "midnight") document.documentElement.setAttribute("data-theme", "midnight");
    else document.documentElement.removeAttribute("data-theme");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live: a new speed sample every second while connected, the clock and the bytes with it.
  useEffect(() => {
    window.clearInterval(tick.current);
    if (!connected) return;
    tick.current = window.setInterval(() => {
      setDown((s) => [...s.slice(1), next(s[s.length - 1], 6, 2.4)]);
      setUp((s) => [...s.slice(1), next(s[s.length - 1], 0.6, 0.5)]);
      setSeconds((t) => t + 1);
      setSession((b) => b + 6.4e6);
    }, 1000);
    return () => window.clearInterval(tick.current);
  }, [connected]);

  const current = PROXIES.find((p) => p.id === currentId) ?? PROXIES[0];
  const flat = useMemo(() => Array.from({ length: SAMPLES }, () => 0), []);
  const downNow = connected ? down[down.length - 1] : 0;
  const upNow = connected ? up[up.length - 1] : 0;

  const places: HomePlace[] = PROXIES.filter((p) => p.rank > 0)
    .sort((a, b) => a.ms - b.ms)
    .slice(0, 4)
    .map((p) => ({ id: p.id, cc: p.cc, name: p.name, ms: p.ms, rank: p.rank, now: connected && p.id === currentId }));

  const connectTo = (id: string) => {
    setCurrentId(id);
    setExitIp(null);
    setConnected(true);
    setSeconds(0);
    setSession(0);
    setPage("home");
  };

  const newIp = () => {
    const parts = (exitIp ?? current.exitIp).split(".");
    parts[3] = String(10 + Math.floor(Math.random() * 240));
    setExitIp(parts.join("."));
  };

  return (
    <div className="sh-app" data-dir={dir}>
      <div className="sh-title">
        <span>HProxy</span>
        <span className="sh-title-buttons" aria-hidden>
          <span>
            <svg width="10" height="10" viewBox="0 0 10 10">
              <path d="M0 5h10" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          </span>
          <span>
            <svg width="10" height="10" viewBox="0 0 10 10">
              <rect x="0.6" y="0.6" width="8.8" height="8.8" fill="none" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          </span>
          <span>
            <Icon.cross className="h-3 w-3" />
          </span>
        </span>
      </div>
      <div className="sh-body">
        <Sidebar
          page={page}
          onPage={setPage}
          connected={connected}
          since={clock(seconds)}
          onConnect={() => setConnected((c) => !c)}
          through={current.name}
          rank={current.rank}
          down={speed(downNow)}
          up={speed(upNow)}
          dark={dir === "b"}
        />
        <main className="sh-main">
          <div key={page} className="sh-page">
            {page === "home" && (
              <HomePage
                dir={dir}
                mode="vpn"
                connected={connected}
                exit={{ cc: current.cc, city: current.city, country: current.country, ip: exitIp ?? current.exitIp, network: current.network, ms: current.ms }}
                through={{ name: current.name, detail: current.kind }}
                rank={current.rank}
                own={{ cc: "DE", city: "Berlin", country: "Germany", ip: "192.0.2.10" }}
                downSeries={connected ? down : flat}
                upSeries={connected ? up : flat}
                down={speed(downNow)}
                up={speed(upNow)}
                usedToday={formatBytes(1.2e9 + session)}
                usedSession={formatBytes(session)}
                flows={APPS}
                places={places}
                onPlace={connectTo}
                onNewIp={newIp}
              />
            )}
            {page === "proxies" && <LabProxies proxies={PROXIES} currentId={connected ? currentId : null} onConnect={connectTo} />}
            {page === "settings" && <LabSettings />}
            {(page === "checker" || page === "ai" || page === "help") && (
              <div className="px">
                <span className="hm-cap">{page === "checker" ? "Checker" : page === "ai" ? "Use with AI" : "Help"}</span>
                <h1 className="px-title">{page === "checker" ? "Checker" : page === "ai" ? "Use with AI" : "Help"}</h1>
                <p className="px-note">This page keeps what it has today and moves into the new frame in the next step.</p>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

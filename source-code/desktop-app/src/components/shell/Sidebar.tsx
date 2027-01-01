import HLetter from "../HLetter";
import Wordmark from "../Wordmark";
import { Icon } from "../ui/Icon";
import Rank, { type RankLevel } from "./Rank";

/* The computer app's rail: it never moves. What a person does constantly (connect,
   see that traffic flows, see what goes through) lives here; the pages change beside
   it. No mode switch: Connect always takes every app, the VPN way, and what a proxy can carry is its rank
   (Rank.tsx), shown on the proxy itself. "Only apps with proxy settings" lives in the
   advanced settings and is the quiet fallback when the computer refuses permission.
   Styles: styles/shell.css. */

export type ShellPage = "home" | "proxies" | "checker" | "ai" | "settings" | "help";
/** How traffic is taken: every app (the virtual network card) or only apps that
    follow the proxy setting (advanced, and the fallback without permission). */
export type ShellMode = "vpn" | "proxy";

const PAGES: { id: ShellPage; label: string; icon: keyof typeof Icon }[] = [
  { id: "home", label: "Home", icon: "pulse" },
  { id: "proxies", label: "Proxies", icon: "layers" },
  { id: "checker", label: "Checker", icon: "listCheck" },
  { id: "ai", label: "Use with AI", icon: "spark" },
  { id: "settings", label: "Settings", icon: "settings" },
  { id: "help", label: "Help", icon: "chat" },
];

type Props = {
  page: ShellPage;
  onPage: (page: ShellPage) => void;
  connected: boolean;
  /** How long it has been connected, as a person reads it ("1:42:10"). */
  since?: string;
  onConnect: () => void;
  /** The proxy in use, by its name, and what it can carry. */
  through?: string;
  rank?: RankLevel;
  up: string;
  down: string;
  /** On an ink rail the wordmark takes light letters. */
  dark?: boolean;
};

export default function Sidebar({ page, onPage, connected, since, onConnect, through, rank, up, down, dark }: Props) {
  return (
    <aside className="sh-side">
      <div className="sh-brand">
        <HLetter className="sh-h" fill={dark ? "current" : "blue"} gid="sh-h" />
        <Wordmark className="sh-word" light={dark} />
      </div>

      <button type="button" className="sh-connect" data-on={connected || undefined} onClick={onConnect}>
        <Icon.power className="sh-connect-ico" />
        <span>{connected ? "Disconnect" : "Connect"}</span>
      </button>
      {connected ? (
        <>
          <p className="sh-state">
            <i className="sh-state-mark" />
            Connected{since ? ` ${since}` : ""}
          </p>
          {through && (
            <div className="sh-through">
              <span className="sh-through-name">{through}</span>
              {rank !== undefined && <Rank level={rank} />}
            </div>
          )}
        </>
      ) : (
        <p className="sh-cover">Every app on this computer will go through.</p>
      )}

      <nav className="sh-nav" aria-label="Pages">
        {PAGES.map((p) => {
          const Glyph = Icon[p.icon];
          return (
            <button key={p.id} type="button" data-on={page === p.id || undefined} aria-current={page === p.id ? "page" : undefined} onClick={() => onPage(p.id)}>
              <Glyph className="sh-nav-ico" />
              <span>{p.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="sh-foot" aria-label="Live speed">
        <div>
          <span className="sh-cap">Down</span>
          <b>{down}</b>
        </div>
        <div>
          <span className="sh-cap">Up</span>
          <b>{up}</b>
        </div>
      </div>
    </aside>
  );
}

import Rank, { RANK_LINE, type RankLevel } from "../components/shell/Rank";
import { Icon } from "../components/ui/Icon";

/* The Proxies page as the new frame shows it, for the design lab only (the real page
   is components/ProxiesPage.tsx, moved onto this look in step D2). Every proxy shows its
   rank from the checker, and a whole row connects (the September study: one click). */

export type LabProxy = {
  id: string;
  cc: string;
  name: string;
  kind: string;
  host: string;
  rank: RankLevel;
  ms: number;
  city: string;
  country: string;
  exitIp: string;
  network: string;
};

type Props = {
  proxies: LabProxy[];
  currentId: string | null;
  onConnect: (id: string) => void;
};

export default function LabProxies({ proxies, currentId, onConnect }: Props) {
  return (
    <div className="px">
      <div className="px-head">
        <div>
          <span className="hm-cap">Your proxies</span>
          <h1 className="px-title">Proxies</h1>
        </div>
        <div className="px-tools">
          <label className="px-search">
            <Icon.search className="px-search-ico" />
            <input placeholder="Search names, places, kinds" aria-label="Search proxies" />
          </label>
          <button type="button" className="hm-btn" data-plain>
            Check all
          </button>
          <button type="button" className="hm-btn">
            Add or import
          </button>
        </div>
      </div>
      <p className="px-note">Paste any proxy line, a link like ss:// or vless://, a Clash or sing-box file, or a whole list. The checker gives each one its rank.</p>

      <div className="px-list" role="list">
        {proxies.map((p) => {
          const now = p.id === currentId;
          return (
            <button key={p.id} type="button" role="listitem" className="px-row" data-now={now || undefined} onClick={() => onConnect(p.id)}>
              <span className={`fi fi-${p.cc.toLowerCase()}`} aria-hidden />
              <span className="px-name">
                <b>{p.name}</b>
                <small>
                  {p.kind} · {p.host}
                </small>
              </span>
              <span className="px-rank">
                <Rank level={p.rank} />
                <small>{RANK_LINE[p.rank]}</small>
              </span>
              <span className="px-ms">{p.ms} ms</span>
              <span className="px-act">{now ? "Connected" : "Connect"}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

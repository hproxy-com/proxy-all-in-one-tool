import { useEffect, useState } from "react";
import type { Settings } from "../../lib/settings";
import { checkerJudges, type JudgesSeen } from "../../lib/tauri";
import { Flag, Icon } from "../ui";

/* The Checker's look K (2026-12-26, round 2): beside Check, the two things a checker of others shows in tabs of their
   own. Judges: the addresses each proxy is asked to open, which tell how well it hides you, as this computer reaches
   them now, and the choice of an own judge. Your IP: the address this computer shows, which the grade compares each
   exit against. Both read src-tauri/src/check.rs checker_judges. Styles: styles/pages.css, "The Checker's K". */

function useJudges(own: string) {
  const [seen, setSeen] = useState<JudgesSeen | null>(null);
  const [asking, setAsking] = useState(true);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let gone = false;
    checkerJudges(own)
      .then((s) => !gone && setSeen(s))
      .catch(() => !gone && setSeen({ judges: [], ip: null, about: null }))
      .finally(() => !gone && setAsking(false));
    return () => {
      gone = true;
    };
    // The own judge is asked when the list is asked again, not on every letter typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn]);
  const again = () => {
    setAsking(true);
    setTurn((n) => n + 1);
  };
  return { seen, asking, again };
}

export function JudgesPanel({ settings, onSettings }: { settings: Settings; onSettings?: (patch: Partial<Settings>) => void }) {
  const { seen, asking, again } = useJudges(settings.judgeUrl);
  const [own, setOwn] = useState(() => !!settings.judgeUrl.trim());
  return (
    <div className="ckr-panel">
      <div className="ckr-panel-head">
        <p>
          A judge is the address each proxy is asked to open. It sees what the proxy passes on, and that tells how well
          the proxy hides you.
        </p>
        <button type="button" className="ckr-panel-again" onClick={again} disabled={asking}>
          <Icon.refresh />
          {asking ? "Asking…" : "Ping again"}
        </button>
      </div>
      <div className="ckr-pick2 ckr-panel-pick" role="radiogroup" aria-label="Which judges">
        <button
          type="button"
          role="radio"
          aria-checked={!own}
          onClick={() => {
            setOwn(false);
            onSettings?.({ judgeUrl: "" });
          }}
        >
          HProxy's judges
        </button>
        <button type="button" role="radio" aria-checked={own} onClick={() => setOwn(true)}>
          My own
        </button>
      </div>
      {own && (
        <input
          className="ckr-judge"
          value={settings.judgeUrl}
          onChange={(e) => onSettings?.({ judgeUrl: e.target.value })}
          onBlur={again}
          placeholder="http://judge.example.com/echo"
          aria-label="Your judge's address"
          spellCheck={false}
        />
      )}
      <ul className="ckr-judges">
        {(seen?.judges ?? []).map((j) => (
          <li key={j.url}>
            <span>
              <b>{j.name}</b>
              <code>{j.url}</code>
            </span>
            {j.ms != null ? <span className="ckr-ms num">{j.ms} ms</span> : <span className="ckr-ms is-bad">No answer</span>}
          </li>
        ))}
        {!seen && <li className="ckr-judges-wait">Asking every judge from this computer…</li>}
      </ul>
      {!own && <p className="ckr-panel-note">Each proxy is asked the first judge that suits its protocol, and the next one when that one does not answer.</p>}
    </div>
  );
}

export function YourIp() {
  const { seen, asking, again } = useJudges("");
  const a = seen?.about ?? null;
  const cc = a?.country?.toLowerCase();
  return (
    <div className="ckr-panel">
      <div className="ckr-panel-head">
        <p>
          The address this computer shows. A proxy that passes it on to the sites you open is transparent: they see you.
        </p>
        <button type="button" className="ckr-panel-again" onClick={again} disabled={asking}>
          <Icon.refresh />
          {asking ? "Asking…" : "Look again"}
        </button>
      </div>
      {seen?.ip ? (
        <div className="ckr-you">
          <code className="ckr-you-ip">{seen.ip}</code>
          <p className="ckr-you-where">
            {cc ? <Flag cc={cc} /> : <Icon.globe />}
            {[a?.city, a?.country_name ?? a?.country].filter(Boolean).join(", ") || "Somewhere unknown"}
          </p>
          {a?.asn_org && (
            <p className="ckr-you-net num">
              {a.asn_org}
              {a.asn ? ` · AS${a.asn}` : ""}
              {a.is_datacenter != null && <span>{a.is_datacenter ? " · a data center" : " · a home or mobile line"}</span>}
            </p>
          )}
        </div>
      ) : (
        <p className="ckr-panel-note">{asking ? "Asking a judge from this computer…" : "No judge answered: this computer may be offline."}</p>
      )}
    </div>
  );
}

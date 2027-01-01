import { memo } from "react";
import { formatDuration, spacedN } from "../../lib/connect";
import { useLive } from "../../lib/liveRelay";
import { ROUND, offered, usePick } from "../../lib/picks";
import DotMap from "../connect/DotMap";
import ProfileSwitch from "./ProfileSwitch";
import { useConnection } from "../connect/connection";
import { Address, Icon } from "../ui";

/* The connection, on top of the sidebar: what it goes through and the one press that connects or disconnects.

     A  the card of 2026-12-19: the state, the name, the word for the press
     B  a control: the state and the time, the place large with its flag, the address you appear as and its round
        trip, and one button as wide as the card
     C  B on the world, as the Dashboard's top: the country it goes through lit; navy while nothing goes through
     D  C in our blue at all times, a deeper blue while nothing goes through
     E  C on black while nothing goes through, the world grey and its country lit in our blue
     F  C as the website's product cards while nothing goes through: navy, our blue rising from the foot

   Styles: styles/sidenav.css, "The connection card". */

const PHASE_WORD: Record<string, string> = {
  on: "Connected",
  connecting: "Connecting",
  rotating: "New IP",
  switching: "Switching",
  leaving: "Disconnecting",
  off: "Not connected",
};

/** The round's marker: the card is in the sidebar on every page, so its row is in the panel on every page. */
const ConnMarker = memo(function ConnMarker() {
  return (
    <div data-vs-section="conn" data-vs-label="Connection card" data-vs-quiet>
      <span data-vs-variant="A" data-vs-name="Today" data-vs-shown />
      <span data-vs-variant="B" data-vs-name="The place large, one big button" />
      <span data-vs-variant="C" data-vs-name="B on the world map" />
      <span data-vs-variant="D" data-vs-name="C, our blue at all times" />
      <span data-vs-variant="E" data-vs-name="C, black with the country lit" />
      <span data-vs-variant="F" data-vs-name="C, navy rising into our blue" />
    </div>
  );
});

export default function ConnCard() {
  const look = usePick("conn");
  return (
    <>
      {ROUND && offered("conn") && <ConnMarker />}
      {look === "A" ? <Today /> : <Control map={look !== "B"} tone={look} />}
    </>
  );
}

/** A: the card as it was on 2026-12-19, the whole card one press. */
function Today() {
  const { card, addProxies, destinations } = useConnection();
  const on = card.phase !== "off";
  const target = card.view;
  const failing = card.phase === "on" && card.failing;
  // Until the saved proxies are read, a blink at the start, the card keeps its words to itself.
  const name = !destinations.ready ? "\u00a0" : (target?.name ?? "Pick a proxy");
  const act =
    card.phase === "connecting" ? "Cancel" : on ? "Disconnect" : !destinations.ready ? "\u00a0" : card.canConnect ? "Connect" : "Add proxies";
  return (
    <button
      type="button"
      className="sn-card sn-conn"
      data-glide=""
      data-phase={card.phase}
      data-failing={failing || undefined}
      // None of yours yet: the press adds them, with what is copied.
      onClick={on || card.canConnect ? card.onToggle : addProxies}
      disabled={card.phase === "leaving"}
      title={act}
    >
      <span className="sn-conn-state">
        <i className="sn-mark" aria-hidden="true" />
        <span className="say">{failing ? "Not answering" : (PHASE_WORD[card.phase] ?? "Connected")}</span>
      </span>
      <span className="sn-conn-name">
        {target?.cc && <span className={`fi fi-${target.cc.toLowerCase()}`} aria-hidden="true" />}
        <span>
          <Address text={name} />
        </span>
      </span>
      <span className="sn-conn-act">
        <Icon.power className="sn-conn-ico" />
        <span>{act}</span>
      </span>
    </button>
  );
}

/** B and C: the state with the time, the place large, a line of facts, and one button as wide as the card. */
function Control({ map, tone }: { map: boolean; tone: string }) {
  const { card, addProxies, destinations: d, chosen } = useConnection();
  const live = useLive();
  const on = card.phase !== "off";
  const failing = card.phase === "on" && card.failing;
  const health = card.status?.health;
  const started = card.status?.started_at_ms;
  const ready = d.ready || on;
  // The proxy the press connects, while nothing goes through: what its last test found.
  const next = !on && chosen?.kind === "proxy" ? d.proxies.find((p) => p.id === chosen.id) : undefined;
  const cc = (on && health?.ok ? health.country_code?.toLowerCase() : undefined) ?? card.view?.cc?.toLowerCase();
  // Connected and answering: the city it comes out in, the flag says the country; else the name of what it goes through.
  const place = on && !failing && health?.ok && (health.city || health.country) ? (health.city ?? health.country) : card.view?.name;
  const facts = on
    ? failing
      ? "It stopped answering"
      : health?.ok && health.exit_ip
        ? [health.exit_ip, health.latency_ms != null ? `${spacedN(health.latency_ms)} ms` : ""].filter(Boolean).join(" · ")
        : card.phase === "connecting"
          ? "Testing it first…"
          : "Connected"
    : chosen?.kind === "group"
      ? (card.view?.sub?.split(" · ")[0] ?? "")
      : next?.last
        ? next.last.ok
          ? [next.last.latencyMs != null ? `${spacedN(next.last.latencyMs)} ms` : "", next.last.place].filter(Boolean).join(" · ")
          : "Did not answer last time"
        : chosen
          ? "Not tested yet"
          : "";
  const word = card.phase === "connecting" ? "Cancel" : on ? "Disconnect" : card.canConnect ? "Connect" : "Add proxies";
  const time = on && started ? formatDuration(Math.max(0, live.now - started)) : null;
  return (
    <div className="sn-card sn-ctl" data-glide="" data-phase={card.phase} data-failing={failing || undefined} data-map={map || undefined} data-tone={tone}>
      {map && (
        <div className="sn-ctl-art" aria-hidden="true">
          {/* Connected (2026-12-31): the world comes a little closer to the country you appear in, and back out. */}
          <DotMap cc={cc} phase={failing ? "off" : card.phase} zoom="slight" />
        </div>
      )}
      {usePick("profiles") === "C" && <ProfileSwitch where="card" />}
      {/* Connected and answering (2026-12-27): no word over the world, a green dot by the time at the top right; the
          other states keep theirs (connecting, switching, a new IP, not answering). */}
      {card.phase === "on" && !failing && time ? (
        <span className="sn-ctl-state" data-quiet="">
          <span className="sr-only">Connected</span>
          <em className="num">
            <i className="sn-mark" aria-hidden="true" />
            {time}
          </em>
        </span>
      ) : (
        <span className="sn-ctl-state">
          <i className="sn-mark" aria-hidden="true" />
          {failing ? "Not answering" : (PHASE_WORD[card.phase] ?? "Connected")}
          {time && <em className="num">{time}</em>}
        </span>
      )}
      <span className="sn-ctl-place">
        {cc && <span className={`fi fi-${cc}`} aria-hidden="true" />}
        <b>{!ready ? "\u00a0" : place ? <Address text={place} /> : "No proxies yet"}</b>
      </span>
      <span className="sn-ctl-facts num">{ready ? facts || "\u00a0" : "\u00a0"}</span>
      <button
        type="button"
        className="sn-ctl-go"
        onClick={on || card.canConnect ? card.onToggle : addProxies}
        disabled={card.phase === "leaving" || !ready}
      >
        {ready ? word : "\u00a0"}
      </button>
    </div>
  );
}

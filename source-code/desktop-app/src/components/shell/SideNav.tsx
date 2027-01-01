import { useSyncExternalStore } from "react";
import { formatRate } from "../../lib/connect";
import { useLive } from "../../lib/liveRelay";
import { supportChat } from "../../lib/supportChat";
import { useConnection } from "../connect/connection";
import { NAV, type View } from "../TitleBar";
import Wordmark from "../Wordmark";
import { ROUND, offered, usePick } from "../../lib/picks";
import ProfileSwitch, { ProfileMarker } from "./ProfileSwitch";
import ConnCard from "./ConnCard";
import { Flag, Icon, cx } from "../ui";
import { DASH_HOME } from "../connect/DashInfo";

/** The address you appear as, in plain words at the sidebar's foot: a small square for the state, the flag, the
    address and the city; pressing it opens the Dashboard. */
function SideIp({ onOpen }: { onOpen: () => void }) {
  const { card } = useConnection();
  const h = card.status?.health;
  const { phase, failing } = card;
  const tone = phase === "on" && !failing && h?.ok ? "ok" : phase === "off" ? "off" : "warn";
  const words =
    phase === "connecting"
      ? "Connecting…"
      : phase === "rotating"
        ? "Changing the exit…"
        : phase === "leaving"
          ? "Disconnecting…"
          : phase === "off"
            ? "Not connected"
            : failing
              ? "Not answering"
              : h?.ok && h.exit_ip
                ? null
                : "Connected";
  return (
    <button type="button" className="sn-ip" data-tone={tone} onClick={onOpen} title={words ?? `You appear as ${h?.exit_ip}${h?.city ? `, ${h.city}` : ""}`}>
      <i className="sn-ip-mark" aria-hidden="true" />
      {words ?? (
        <>
          {h?.country_code && <Flag cc={h.country_code.toLowerCase()} />}
          <span className="sn-ip-addr">{h?.exit_ip}</span>
          {h?.city && <span className="sn-ip-city">{h.city}</span>}
        </>
      )}
    </button>
  );
}

/** The kill switch: the last thing in the sidebar, a quiet line that says whether it is on (2026-12-31: the switch
    took the whole foot). A press opens it in Settings, where it is switched (off is asked first there too,
    connect/KillSwitchAsk.tsx) and which apps go through is chosen. On the Dashboard of a window as narrow as a phone,
    which has no sidebar, the same line stands on the page (styles/sidenav.css). */
export function KillSwitchRow() {
  const { card, openSettings } = useConnection();
  const on = card.killSwitch;
  return (
    <button
      type="button"
      className="sn-kill"
      data-glide=""
      data-on={on || undefined}
      onClick={() => openSettings("connect", "kill-switch")}
      title={on ? "If your proxy stops, nothing goes out on your own address. Change it in Settings." : "If your proxy stops, your apps go out on your own address. Change it in Settings."}
    >
      <Icon.shield className="sn-ico" />
      <b>Kill switch</b>
      <span className="sn-kill-state">{on ? "On" : "Off"}</span>
      <Icon.chevronRight className="sn-kill-go" />
    </button>
  );
}

/** The window's strip of a phone-sized window, in the sidebar's place: the name, where you appear, and Help, which
    has no room among the pages along the foot. */
export function StripHead({ view, setView }: { view: View; setView: (v: View) => void }) {
  const unseen = useSyncExternalStore(supportChat.subscribe, () => supportChat.snapshot().unseen);
  return (
    <div className="sn-strip" data-tauri-drag-region>
      <Wordmark />
      <SideIp onOpen={() => setView("connect")} />
      <button type="button" className="sn-strip-help" aria-current={view === "help" ? "page" : undefined} onClick={() => setView("help")} title="Help" aria-label="Help">
        <Icon.chat />
        {unseen > 0 && <i className="sn-new" title="A new answer from support" />}
      </button>
    </div>
  );
}

/* The app's pages in a sidebar made of cards: the connection as a card on top (Connect or Disconnect, the place,
   its line), the pages as cards two by two (the chosen one solid blue), the address and the live speed at the foot,
   and the kill switch last of all. In a narrower window
   the same cards stand in one column, and in one as narrow as a phone the pages go along its foot (lib/frame.ts).
   Whether the installed app wears it is one line (lib/picks.ts, SHIPPED_FRAME). Styles: sidenav.css, frame.css. */

export default function SideNav({ view, setView }: { view: View; setView: (v: View) => void }) {
  const { card } = useConnection();
  // Profiles (ProfileSwitch.tsx): B above the card, C inside it; the card of today has no room, so above it then.
  const profileLook = usePick("profiles");
  const connLook = usePick("conn");
  // The speed as it moves (lib/liveRelay.ts), the same feed the Connect page reads.
  const live = useLive();
  // Support answered while Help was not showing: a dot on its card, as on the tab.
  const unseen = useSyncExternalStore(supportChat.subscribe, () => supportChat.snapshot().unseen);
  const on = card.phase !== "off";
  const down = on && live.rate ? live.rate.down : 0;
  const up = on && live.rate ? live.rate.up : 0;

  return (
    <aside className="sn">
      <div className="sn-brand" data-tauri-drag-region data-glide="">
        <Wordmark />
      </div>

      {ROUND && offered("profiles") && <ProfileMarker />}
      {(profileLook === "B" || (profileLook === "C" && connLook === "A")) && <ProfileSwitch where="top" />}
      <ConnCard />

      <nav className="sn-grid" aria-label="Screens">
        {NAV.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              // The Dashboard itself, also from one of its own pages (Bandwidth, Speed).
              if (t.id === "connect") window.dispatchEvent(new Event(DASH_HOME));
              setView(t.id);
            }}
            aria-current={view === t.id ? "page" : undefined}
            className={cx("sn-card sn-page", view === t.id && "is-active")}
            data-page={t.id}
            data-glide=""
          >
            <span className="sn-top">
              <t.icon className="sn-ico" />
              {t.id === "help" && unseen > 0 && <i className="sn-new" title="A new answer from support" />}
            </span>
            {/* Along a narrow window's foot the short word. */}
            <b>
              <span className="long">{t.title}</span>
              <span className="short">{t.label}</span>
            </b>
          </button>
        ))}
      </nav>

      {/* The foot, two quiet lines (2026-11-30: no grey box, no pill, no graph): where you appear, and the speed while
          connected. Only beside today's card (2026-12-29): the cards B and C say both at the top already, and the same
          address twice in one sidebar read as a mistake. */}
      {connLook !== "B" && connLook !== "C" && (
        <div className="sn-stats">
          <SideIp onOpen={() => setView("connect")} />
          {on && (
            <span className="sn-speed" aria-label="Live speed">
              ↓ {formatRate(down)}
              <span aria-hidden="true">·</span>↑ {formatRate(up)}
            </span>
          )}
        </div>
      )}
      <KillSwitchRow />
    </aside>
  );
}

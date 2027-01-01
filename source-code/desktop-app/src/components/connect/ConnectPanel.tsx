import { memo, useEffect, useRef, type ReactNode } from "react";
import { useLive } from "../../lib/liveRelay";
import { addLookOf, ROUND, usePick } from "../../lib/picks";
import { isMobile, isTauri } from "../../lib/tauri";
import { Icon } from "../ui";
import type { ConnectionCardProps } from "./ConnectionParts";
import DashDesign, { UnderMarker } from "./DashDesign";
import MixConnect from "./mix/MixConnect";
import RecentPlaces from "./RecentPlaces";
import { BIG_STARTS, useConnection } from "./connection";

/* Connect, the Dashboard: the connection and your proxies on a page of its own, like a VPN
   app's main screen. A computer shows the Dashboard (DashDesign.tsx); a phone keeps its own
   page (mix/MixConnect.tsx, its quick connect in the sheet). The connection itself lives above
   every page (connection.tsx), so leaving this page never touches it. */

/** A computer's Dashboard. */
function Dashboard({ card, note }: { card: ConnectionCardProps; note: ReactNode }) {
  const { destinations: d, adding, bigAdd } = useConnection();
  const first = usePick("first");
  const look = addLookOf(first);
  // The design round's "New user" pressed: someone else looks from now on, with nothing half added.
  const before = useRef(first);
  useEffect(() => {
    if (before.current === first) return;
    before.current = first;
    adding.close();
  });
  // Until the saved proxies are read, a blink at the start, nothing: never the page of someone else for a moment.
  if (!d.ready) {
    return ROUND ? (
      <>
        <FirstMarker />
        <UnderMarker />
      </>
    ) : null;
  }
  const fresh = d.proxies.length === 0 && d.groups.length === 0 && card.phase === "off";
  // Adding has the page: a first start in a look that opens on it, Add proxies pressed, or a list being tested here.
  // An empty list starts the way its look adds (the preview's Off and an empty profile: K).
  const add = bigAdd && ((fresh && BIG_STARTS.has(look)) || adding.on === "connect" || adding.batch?.on === "connect");
  if (add) {
    return (
      <>
        {ROUND && <FirstMarker />}
        {ROUND && <UnderMarker />}
        <DashDesign card={card} note={note} add={look === "F" ? "beside" : look === "H" ? "hero" : look === "J" || look === "K" || look === "L" ? "veil" : "across"} />
      </>
    );
  }
  return (
    <>
      {ROUND && <FirstMarker />}
      <DashDesign card={card} note={note} />
    </>
  );
}

/** The design round's section for the first start: a letter shows the app as someone new sees it, in that look; Off
    is the Dashboard of someone with proxies (lib/previewWho.ts). It holds nothing to see. */
const FirstMarker = memo(function FirstMarker() {
  return (
    <div className="dash-marks" aria-hidden="true">
      <div data-vs-section="first" data-vs-label="New user">
        {/* Since L became the first start's look (2026-12-29): today's and L; Off is the Dashboard of someone with proxies. */}
        <span data-vs-variant="A" data-vs-name="Today" data-vs-shown />
        <span data-vs-variant="L" data-vs-name="One card: Add your first proxies, to the Proxies list" />
      </div>
    </div>
  );
});

export default function ConnectPanel() {
  const { card: still, drag, adding } = useConnection();
  // The add screen's own box says where a file goes.
  const shownAdding = adding.on === "connect";
  // The traffic, its speed and the clock as they move (lib/liveRelay.ts): this page alone reads
  // them, so it alone is drawn again once a second while connected.
  const live = useLive();
  const card = {
    ...still,
    now: Math.max(still.now, live.now),
    rate: live.rate,
    status: still.status && live.stats ? { ...still.status, stats: live.stats } : still.status,
  };
  const note = !isTauri() && <p className="px-1 text-[12.5px] font-medium text-ink-soft">Browser preview: the relay is pretend here.</p>;

  return (
    // overflow-x-hidden: nothing on this page may make it scroll sideways.
    <div className="relative h-full overflow-y-auto overflow-x-hidden" onDragOver={drag.onDragOver} onDragLeave={drag.onDragLeave} onDrop={drag.onDrop}>
      {isMobile() ? <MixConnect card={card} side={<RecentPlaces />} note={note} /> : <Dashboard card={card} note={note} />}
      {drag.active && !shownAdding && (
        <div className="drop-veil" aria-hidden="true">
          <span>
            <Icon.drop className="h-7 w-7" />
            Drop your proxies
          </span>
        </div>
      )}
    </div>
  );
}

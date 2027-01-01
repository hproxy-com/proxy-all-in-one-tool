import { aboutWords, groupWords, proxyTitle, spacedN } from "../../lib/connect";
import { changePlaces, lastCheckWords, placeOfChange, samePlace, tabOf, type ChangePlace } from "../../lib/places";
import { Flag, Icon } from "../ui";
import { useConnection } from "./connection";
import { rowProblem, rowState, rowStopped } from "./rowState";
import PlaceRow from "./PlaceRow";

/* Quick change (since 2026-10-18): Change on Connect opens the places to switch to without leaving
   the page. The one in use comes first, whatever its speed, so it is always in sight and marked; then
   your proxies that answered their last check, the fastest first; then the rest Quick connect
   would show (lib/places.ts changePlaces). A click connects there, or moves there while
   connected, as every row in the app does. "View the full list" is the Proxies page, on the tab
   of the place in use. The Mix look shows it in its sheet (mix/MixConnect.tsx), the other
   looks under their Change (ConnectionCard.tsx, TargetRow). */

/** How many places it offers. */
const SHOWN = 5;

/** The places Change offers and the words above them. */
export function useChangeList() {
  const { destinations: d, chosen } = useConnection();
  // The one in use: a connect under way, else the one the relay goes through, else the one the
  // switch connects to.
  const current = d.goingTo ?? (d.running ? d.connected : null) ?? chosen;
  const { places, working } = changePlaces(d.proxies, d.groups, current, SHOWN);
  const line = working
    ? `${working === 1 ? "1 works" : `${spacedN(working)} work`}, the fastest first`
    : d.proxies.length
      ? "None checked yet: Test all is on the full list"
      : "";
  // The full list's count: the tab it opens on.
  const tab = tabOf(current);
  const total = tab === "groups" ? d.groups.length : tab === "proxies" ? d.proxies.length : 0;
  return { current, places, line, total };
}

/** The rows and the way to the full list. `onDone`: a row or the full list was taken. */
export function ChangeRows({ list, onDone }: { list: ReturnType<typeof useChangeList>; onDone: () => void }) {
  const { destinations: d, card } = useConnection();
  const row = (c: ChangePlace) => {
    const place = placeOfChange(c);
    const marked = !d.running && !d.goingTo && samePlace(place, list.current);
    const common = {
      state: rowState(place, d),
      stopped: rowStopped(place, d),
      running: d.running,
      busy: d.busy,
      problem: rowProblem(place, d),
      chosen: marked,
      onConnect: () => {
        d.onConnect(place);
        onDone();
      },
    };
    if (c.kind === "group") {
      return <PlaceRow key={`g-${c.group.id}`} lead={<Icon.layers />} name={c.group.name} sub={groupWords(c.group)} {...common} />;
    }
    const s = c.proxy;
    // As Quick connect says it: what the line is, else under a name its address; then its place.
    const said = lastCheckWords(s.last);
    const sub = [aboutWords(s.about) || (s.name ? s.address : undefined), said ? said.text : s.last?.place].filter(Boolean).join(" · ");
    const cc = s.last?.cc ?? s.about?.country?.toLowerCase();
    return (
      <PlaceRow
        key={s.id}
        lead={cc ? <Flag cc={cc} /> : <Icon.globe />}
        name={proxyTitle(s)}
        mono={!s.name}
        sub={sub || undefined}
        ms={s.last?.ok ? (s.last.latencyMs ?? null) : null}
        {...common}
      />
    );
  };
  return (
    <>
      <div className="ux-places" role="list" aria-label="Quick change">
        {list.places.map(row)}
      </div>
      <button
        type="button"
        className="ux-qc-full"
        onClick={() => {
          card.onChangeTarget();
          onDone();
        }}
      >
        View the full list{list.total ? ` (${spacedN(list.total)})` : ""}
      </button>
    </>
  );
}


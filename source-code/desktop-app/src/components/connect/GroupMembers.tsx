import { useEffect, useState } from "react";
import { aboutWords, capitalized, proxyTitle, spacedN } from "../../lib/connect";
import { samePlace, type GroupView, type MemberView, type Place } from "../../lib/places";
import { placesGroupMembers } from "../../lib/tauri";
import { Flag, Icon } from "../ui";
import type { DestinationsProps } from "./Destinations";
import PlaceRow from "./PlaceRow";

/** How many members a group shows at a time. */
const MEMBERS_AT_ONCE = 100;

/* A group's members, opened from its row: a provider hands out residential
   sessions a hundred at a time, and this is where a person moves between
   them. They are read a hundred at a time, from the app, without passwords.
   A click makes one the proxy in use: within the connection when it runs
   through this group, else the group connects starting on it. A session
   shows as its session, the way My proxies shows one. */
export default function GroupMembers({ g, p }: { g: GroupView; p: DestinationsProps }) {
  const [members, setMembers] = useState<MemberView[]>([]);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const read = (from: number) => {
    setReading(true);
    void placesGroupMembers(g.id, from, MEMBERS_AT_ONCE)
      .then((more) => setMembers((had) => [...had.slice(0, from), ...more]))
      .catch((e: unknown) => setProblem(capitalized(String(e))))
      .finally(() => setReading(false));
  };
  // Read when opened (an edit closes the list, so it opens fresh after one),
  // and again should the group change size while open.
  useEffect(() => {
    setMembers([]);
    setProblem(null);
    read(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g.id, g.size]);
  const place: Place = { kind: "group", id: g.id };
  const through = p.running && samePlace(p.connected, place);
  const going = samePlace(p.goingTo, place) || through;
  return (
    <div className="flex flex-col gap-2">
      {problem && <p className="px-1 text-[13px] font-semibold text-danger">{problem}</p>}
      <div className="ux-places" role="list" aria-label={`The proxies of ${g.name}`}>
        {members.map((m) => {
          const cc = m.about?.country?.toLowerCase();
          return (
            <PlaceRow
              key={m.index}
              lead={cc ? <Flag cc={cc} /> : <Icon.globe />}
              name={proxyTitle(m)}
              mono={!m.about?.session}
              sub={[`#${spacedN(m.index + 1)}`, aboutWords(m.about) || (m.user ? `login ${m.user}` : "no login")].join(" · ")}
              state={through && p.memberInUse === m.index ? "connected" : going && p.goingToMember === m.index ? "connecting" : "idle"}
              stopped={p.failing && through && p.memberInUse === m.index}
              running={p.running}
              busy={p.busy}
              onConnect={() => p.onConnectMember(g.id, m.index)}
            />
          );
        })}
      </div>
      {members.length < g.size && (
        <button type="button" className="ux-link self-start" disabled={reading} onClick={() => read(members.length)}>
          {reading ? "Reading…" : `Show ${spacedN(Math.min(MEMBERS_AT_ONCE, g.size - members.length))} more of ${spacedN(g.size)}`}
        </button>
      )}
    </div>
  );
}

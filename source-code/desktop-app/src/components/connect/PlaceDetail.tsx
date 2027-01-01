import { useState, type ReactNode } from "react";
import { aboutWords, capitalized, formatAgo, groupWords, proxyTitle } from "../../lib/connect";
import { dayWords, expiryOf, lastCheckWords, todayHere, type GroupView, type Place, type ProxyView } from "../../lib/places";
import { useCopied } from "../../lib/useCopied";
import { Flag, Icon } from "../ui";
import { useConnection } from "./connection";
import type { DestinationsProps } from "./Destinations";
import DetailsEditor from "./DetailsEditor";
import DotMap from "./DotMap";
import GroupMembers from "./GroupMembers";
import { Speed, type RowState } from "./PlaceRow";
import { rowProblem, rowState, rowStopped } from "./rowState";

/* Everything about one place, beside the list on the Proxies page (lib/picks.ts, "proxies" G): the place on the
   Dashboard's own map, navy until you are connected through it and then our blue (and navy again once it stops
   answering), its address to copy, what its
   last check found, and everything that can be done with it. Only what the app knows is said here: nothing about a
   proxy is guessed. Styles: styles/pages.css, "One place". */

/** The part both kinds of place share: the map with the name on it, and what is under it. */
function Detail({ name, flag, sub, cc, on, at, label, children }: { name: string; flag: ReactNode; sub: ReactNode; cc?: string; on: boolean; at?: { lat?: number | null; lon?: number | null }; label: string; children: ReactNode }) {
  return (
    <section className="pd" data-on={on ? "" : undefined} aria-label={label}>
      <div className="pd-map">
        {/* Its own picture per state: the map reads its colours when it starts. */}
        <div className="pd-map-art" aria-hidden="true">
          <DotMap key={on ? "on" : "off"} cc={cc} phase={cc ? "on" : "off"} zoom={!!cc} lat={at?.lat} lon={at?.lon} />
        </div>
        <div className="pd-map-words">
          <h2>
            {flag}
            <span>{name}</span>
          </h2>
          {sub}
        </div>
      </div>
      <div className="pd-body">{children}</div>
    </section>
  );
}

/** The one blue button: what a press does with this place now. */
function Go({ state, p, onConnect }: { state: RowState; p: DestinationsProps; onConnect: () => void }) {
  const { card } = useConnection();
  if (state === "connected")
    return (
      <button type="button" className="px-add is-quiet" onClick={card.onToggle} disabled={card.phase === "leaving"}>
        Disconnect
      </button>
    );
  return (
    <button type="button" className="px-add" onClick={onConnect} disabled={p.busy}>
      {state === "connecting" ? "Connecting…" : p.running ? "Switch here" : "Connect"}
    </button>
  );
}

/** "last day 24 Dec, 5 days left": the date a person typed, and how it stands. */
function LastDay({ expires }: { expires?: string }) {
  const left = expiryOf(expires);
  if (!left || !expires) return null;
  return (
    <span data-tone={left.tone}>
      Last day {dayWords(expires, todayHere())}, {left.words.toLowerCase()}
    </span>
  );
}

export const usedWords = (uses: number, lastUsedAt: number, now: number): string =>
  uses ? `Used ${uses === 1 ? "once" : `${uses} times`}, last ${formatAgo(now - lastUsedAt)}` : "Not used yet";

/** `onRemoved`: it is gone, so a window that shows one at a time goes back to the list. */
export function ProxyDetail({ s, p, editing, setEditing, onRemoved }: { s: ProxyView; p: DestinationsProps; editing: boolean; setEditing: (on: boolean) => void; onRemoved: () => void }) {
  const { card } = useConnection();
  const copied = useCopied();
  const place: Place = { kind: "proxy", id: s.id };
  const state = rowState(place, p);
  const on = state === "connected";
  const health = on ? card.status?.health : undefined;
  const cc = (health?.ok ? health.country_code?.toLowerCase() : undefined) ?? s.last?.cc ?? s.about?.country?.toLowerCase();
  const name = proxyTitle(s);
  const speaks = s.scheme ? s.scheme.toUpperCase().replace("SOCKS5H", "SOCKS5") : s.last?.way?.toUpperCase();
  const checking = p.checkingIds.has(s.id);
  const stopped = rowStopped(place, p);
  const problem = stopped ? "Not answering right now" : (rowProblem(place, p) ?? lastCheckWords(s.last)?.text ?? null);
  const did = copied.did(s.id);
  return (
    <Detail
      label={`About ${name}`}
      name={name}
      flag={cc ? <Flag cc={cc} /> : <Icon.globe />}
      cc={cc}
      on={on && !stopped}
      at={health?.ok ? { lat: health.latitude, lon: health.longitude } : undefined}
      sub={
        <button type="button" className="pd-addr" data-copied={did} onClick={() => copied.copy(s.id, s.address)} title="Copy the address">
          {s.address}
          <span>
            {did === "yes" ? <Icon.check /> : <Icon.copy />}
            {copied.word(s.id, "")}
          </span>
        </button>
      }
    >
      <p className="pd-facts">
        {checking ? <b>Checking…</b> : s.last?.ok && s.last.latencyMs != null && !stopped ? <Speed ms={s.last.latencyMs} /> : null}
        {speaks && <b>{speaks}</b>}
        <b>{s.last?.place ?? (s.last ? null : "Not checked yet")}</b>
      </p>
      {problem && !checking && (
        <p className="pd-bad" role="status">
          {problem}
        </p>
      )}
      <p className="pd-quiet">
        <span>{usedWords(s.uses, s.lastUsedAt, p.now)}</span>
        {s.about?.session && <span>{aboutWords(s.about)}</span>}
        <span>{s.user ? `Login: ${s.user}` : "No login"}</span>
        <LastDay expires={s.expires} />
      </p>
      {s.note && !editing && <p className="pd-note">{s.note}</p>}
      {editing ? (
        <DetailsEditor
          key={s.id}
          name={s.name ?? ""}
          expires={s.expires}
          note={s.note}
          nameHint={`A name for ${proxyTitle({ address: s.address, about: s.about })}, like "Netflix US"`}
          onSave={(d) => p.onDescribe([s.id], d)}
          onDone={() => setEditing(false)}
        />
      ) : (
        <div className="pd-do">
          <Go state={state} p={p} onConnect={() => p.onConnect(place)} />
          <button type="button" className="px-word" onClick={() => p.onCheckOne(s)} disabled={checking}>
            Check again
          </button>
          <button type="button" className="px-word" onClick={() => setEditing(true)} title="Its name, its last day and a note">
            Edit
          </button>
          <button
            type="button"
            className="px-word is-danger"
            onClick={() => {
              p.onRemoveMany([s.id]);
              onRemoved();
            }}
            title="Restore stays for 5 seconds after"
          >
            Remove
          </button>
        </div>
      )}
    </Detail>
  );
}

export function GroupDetail({
  g,
  p,
  onEdit,
  editing,
  setEditing,
  onRemoved,
}: {
  g: GroupView;
  p: DestinationsProps;
  onEdit: () => void;
  editing: boolean;
  setEditing: (on: boolean) => void;
  onRemoved: () => void;
}) {
  const { card } = useConnection();
  const [asking, setAsking] = useState(false);
  const place: Place = { kind: "group", id: g.id };
  const state = rowState(place, p);
  const on = state === "connected";
  const health = on ? card.status?.health : undefined;
  const cc = (health?.ok ? health.country_code?.toLowerCase() : undefined) ?? g.summary.shared.country?.toLowerCase();
  const stopped = rowStopped(place, p);
  const problem = stopped ? "Not answering right now" : rowProblem(place, p);
  return (
    <Detail
      label={`About ${g.name}`}
      name={g.name}
      flag={<Icon.layers />}
      cc={cc}
      on={on && !stopped}
      at={health?.ok ? { lat: health.latitude, lon: health.longitude } : undefined}
      sub={<p className="pd-sub">{capitalized(groupWords(g))}</p>}
    >
      {problem && (
        <p className="pd-bad" role="status">
          {problem}
        </p>
      )}
      <p className="pd-quiet">
        <span>{usedWords(g.uses, g.lastUsedAt, p.now)}</span>
        <LastDay expires={g.expires} />
      </p>
      {g.note && !editing && <p className="pd-note">{g.note}</p>}
      {editing ? (
        <DetailsEditor key={g.id} name={g.name} expires={g.expires} note={g.note} nameHint={g.name} keepsName onSave={(d) => p.onDescribeGroup(g.id, d)} onDone={() => setEditing(false)} />
      ) : asking ? (
        <div className="pd-do" role="alert">
          <b>Remove this group?</b>
          <button
            type="button"
            className="px-word is-danger is-on"
            onClick={() => {
              p.onForgetGroup(g);
              onRemoved();
            }}
          >
            Remove it
          </button>
          <button type="button" className="px-word" onClick={() => setAsking(false)}>
            Keep it
          </button>
        </div>
      ) : (
        <div className="pd-do">
          <Go state={state} p={p} onConnect={() => p.onConnect(place)} />
          <button type="button" className="px-word" onClick={() => p.onCheckGroup(g)} title="Every proxy of it, in the Checker">
            Check all
          </button>
          <button type="button" className="px-word" onClick={onEdit} title="Its proxies, and how it moves through them">
            Edit
          </button>
          <button type="button" className="px-word" onClick={() => setEditing(true)} title="Its name, its last day and a note">
            Note
          </button>
          <button type="button" className="px-word is-danger" onClick={() => setAsking(true)}>
            Remove
          </button>
        </div>
      )}
      <div className="pd-members">
        <GroupMembers g={g} p={p} />
      </div>
    </Detail>
  );
}

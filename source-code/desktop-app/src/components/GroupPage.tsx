import { useEffect, useState } from "react";
import { aboutWords, capitalized, groupWords, listLines, proxyTitle, spacedN } from "../lib/connect";
import { samePlace, type GroupView, type MemberView, type Place, nextGroupName } from "../lib/places";
import { importProxyFile, placesGroupMembers } from "../lib/tauri";
import { useConnection } from "./connect/connection";
import DetailsEditor from "./connect/DetailsEditor";
import { usedWords } from "./connect/PlaceDetail";
import { rowProblem, rowState, rowStopped } from "./connect/rowState";
import { Flag, Icon } from "./ui";

/* A group on the Proxies page (2026-12-27), on its own tab and laid out as My proxies is: on top its name, what it holds
   and how it moves, with real buttons; under it its proxies as the table's rows, a press on one making it the proxy in
   use. A group with none yet shows one big place to add them: what was copied, a file, or proxies already saved. A new
   group needs only its name, its proxies can come later. Styles: styles/pages.css, "A group's page". */

/** How many of a group's proxies are read at a time (the app reads them, never with a password). */
const MEMBERS_AT_ONCE = 100;
/** How many saved proxies Pick from My proxies lists; the search of My proxies finds the rest. */
const PICK_AT_MOST = 500;

const words = (e: unknown) => capitalized(String(e).replace(/^Error:\s*/, ""));

/** New group: a name, and Create group. Its proxies can come now or later (its page asks for them). */
export function NewGroup({ onCancel, onCreate }: { onCancel: () => void; onCreate: (name: string) => Promise<void> }) {
  const { destinations: d } = useConnection();
  const [name, setName] = useState(() => nextGroupName(d.groups));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      className="gp-new"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || busy) return;
        setBusy(true);
        setProblem(null);
        onCreate(name.trim())
          .catch((err: unknown) => setProblem(words(err)))
          .finally(() => setBusy(false));
      }}
    >
      <h2>New group</h2>
      <p>Give it a name. Its proxies can come now or later.</p>
      <input
        className="gp-field"
        value={name}
        maxLength={60}
        autoFocus
        aria-label="Group name"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
        }}
      />
      <div className="gp-do">
        <button type="submit" className="gp-btn is-main" disabled={!name.trim() || busy}>
          {busy ? "Creating…" : "Create group"}
        </button>
        <button type="button" className="gp-btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {problem && <p className="gp-bad">{problem}</p>}
    </form>
  );
}

/** A group's page: its head, then its proxies, or with none yet the big place to add them. `onEdit`: its proxies and
    how it moves through them, in the editor. */
export default function GroupPage({ g, onEdit, onGone }: { g: GroupView; onEdit: () => void; onGone: () => void }) {
  const { destinations: d } = useConnection();
  const place: Place = { kind: "group", id: g.id };
  const state = rowState(place, d);
  const stopped = rowStopped(place, d);
  const problem = stopped ? "Not answering right now" : rowProblem(place, d);
  const [asking, setAsking] = useState(false);
  const [noting, setNoting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const empty = g.size === 0;
  const go = stopped ? "Not answering" : state === "connected" ? "Connected" : state === "connecting" ? "Connecting…" : d.running ? "Switch here" : "Connect";
  const added = (n: number) => {
    setSaid(n ? `${spacedN(n)} ${n === 1 ? "proxy" : "proxies"} added` : "Those are in it already");
    if (n) setAdding(false);
  };
  return (
    <div className="gp">
      <div className="gp-head">
        <div className="gp-title">
          <h2>{g.name}</h2>
          <p>
            {capitalized(groupWords(g))}
            {empty ? "" : ` · ${usedWords(g.uses, g.lastUsedAt, d.now)}`}
          </p>
        </div>
        <div className="gp-do">
          {/* A group with no proxies yet has nothing to connect through or to edit: its page asks for them below. */}
          {!empty && (
            <>
              <button type="button" className="gp-btn is-main" onClick={() => d.onConnect(place)} disabled={state === "connected" || d.busy}>
                {go}
              </button>
              <button type="button" className="gp-btn" onClick={onEdit} title="Its proxies, and how it moves through them">
                Edit
              </button>
            </>
          )}
          <button type="button" className="gp-btn" onClick={() => setNoting((v) => !v)} aria-expanded={noting} title="Its name, its last day and a note">
            Details
          </button>
          <button type="button" className="gp-btn is-quiet-danger" onClick={() => setAsking(true)}>
            Remove
          </button>
        </div>
      </div>
      {problem && (
        <p className="gp-bad" role="status">
          {problem}
        </p>
      )}
      {g.note && !noting && <p className="gp-note">{g.note}</p>}
      {noting && (
        <DetailsEditor
          key={g.id}
          name={g.name}
          expires={g.expires}
          note={g.note}
          nameHint={g.name}
          keepsName
          onSave={(x) => d.onDescribeGroup(g.id, x)}
          onDone={() => setNoting(false)}
        />
      )}
      {asking && (
        <div className="gp-ask" role="alert">
          <p>
            <b>Remove {g.name}?</b> Your proxies in My proxies stay.
          </p>
          <span className="gp-do">
            <button type="button" className="gp-btn is-main" onClick={() => setAsking(false)}>
              Keep it
            </button>
            <button
              type="button"
              className="gp-btn is-danger"
              onClick={() => {
                d.onForgetGroup(g);
                onGone();
              }}
            >
              Remove
            </button>
          </span>
        </div>
      )}
      {said && (
        <p className="gp-said" role="status">
          {said}
        </p>
      )}
      {empty ? (
        <AddWays g={g} big onAdded={added} />
      ) : (
        <>
          <div className="gp-bar">
            <h3>
              Its proxies <span className="num">{spacedN(g.size)}</span>
            </h3>
            <button type="button" className="gp-btn" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
              <Icon.plus />
              Add proxies
            </button>
            <button type="button" className="gp-btn" onClick={() => d.onCheckGroup(g)} title="Every proxy of it, in the Checker">
              <Icon.refresh />
              Check all
            </button>
          </div>
          {adding && <AddWays g={g} onAdded={added} />}
          <GroupRows g={g} />
        </>
      )}
    </div>
  );
}

/** The ways in for a group's proxies, as big buttons: what was copied, a file, or proxies already saved, ticked in a list
    of yours. `big`: a group with none yet, where this is the page's one thing to do. */
function AddWays({ g, big, onAdded }: { g: GroupView; big?: boolean; onAdded: (n: number) => void }) {
  const { destinations: d } = useConnection();
  const [problem, setProblem] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const take = (lines: string[], ids: string[]) =>
    void d.onGroupAdd(g.id, lines, ids).then(
      (n) => {
        setProblem(null);
        onAdded(n);
      },
      (e: unknown) => setProblem(words(e)),
    );
  const paste = () =>
    void navigator.clipboard.readText().then(
      (t) => {
        const lines = listLines(t);
        if (lines.length) take(lines, []);
        else setProblem("Nothing is copied yet. Copy your proxies, then press it again.");
      },
      () => setProblem("The clipboard could not be read."),
    );
  const load = () => void importProxyFile().then((t) => t && take(listLines(t), []));
  if (picking)
    return (
      <PickMine
        g={g}
        onCancel={() => setPicking(false)}
        onPick={(ids) => {
          setPicking(false);
          take([], ids);
        }}
      />
    );
  return (
    <section className="gp-add" data-big={big || undefined} aria-label={`Add proxies to ${g.name}`}>
      {big && (
        <>
          <b>No proxies in {g.name} yet</b>
          <p>Add them now, or come back later.</p>
        </>
      )}
      <div className="gp-ways">
        <button type="button" className="gp-way is-main" onClick={paste}>
          <Icon.clipboard />
          Paste what I copied
        </button>
        <button type="button" className="gp-way" onClick={load}>
          <Icon.file />
          Load a file
        </button>
        {d.proxies.length > 0 && (
          <button type="button" className="gp-way" onClick={() => setPicking(true)}>
            <Icon.key />
            Pick from My proxies
          </button>
        )}
      </div>
      {problem && <p className="gp-bad">{problem}</p>}
    </section>
  );
}

/** Proxies already saved, ticked into a group: their lines go in from the app, never through the window. */
function PickMine({ g, onCancel, onPick }: { g: GroupView; onCancel: () => void; onPick: (ids: string[]) => void }) {
  const { destinations: d } = useConnection();
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const shown = d.proxies.slice(0, PICK_AT_MOST);
  const all = shown.length > 0 && shown.every((p) => ticked.has(p.id));
  const flip = (id: string) =>
    setTicked((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <section className="gp-pick" aria-label={`Pick proxies for ${g.name}`}>
      <div className="gp-bar">
        <h3>Pick from My proxies</h3>
        <button type="button" className="gp-btn is-main" disabled={!ticked.size} onClick={() => onPick([...ticked])}>
          {ticked.size ? `Add ${spacedN(ticked.size)} to ${g.name}` : "Tick the ones to add"}
        </button>
        <button type="button" className="gp-btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <div className="pt-table gp-picks" role="table" aria-label="My proxies">
        <div className="pt-tr pt-th" role="row">
          <span role="columnheader" className="pt-tickcell">
            <input
              type="checkbox"
              className="pt-tick"
              checked={all}
              onChange={() => setTicked(all ? new Set() : new Set(shown.map((p) => p.id)))}
              aria-label="Tick them all"
            />
          </span>
          <span role="columnheader">Proxy</span>
          <span role="columnheader" data-col="where">
            Comes out in
          </span>
        </div>
        {shown.map((p) => {
          const cc = p.last?.cc ?? p.about?.country?.toLowerCase();
          return (
            <label key={p.id} className="pt-tr" role="row" data-ticked={ticked.has(p.id) || undefined}>
              <span role="cell" className="pt-tickcell">
                <input type="checkbox" className="pt-tick" checked={ticked.has(p.id)} onChange={() => flip(p.id)} aria-label={`Tick ${p.name || p.address}`} />
              </span>
              <span role="cell" className="pt-proxy">
                {cc ? <Flag cc={cc} /> : <Icon.globe />}
                <span>
                  <b data-mono={p.name ? undefined : ""}>{p.name || p.address}</b>
                  {p.name && <small className="num">{p.address}</small>}
                </span>
              </span>
              <span role="cell" data-col="where">
                {p.last?.place ?? ""}
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}

/** A group's proxies as the table's rows, a hundred at a time from the app (never a password): its place in the group,
    the proxy, its login or session, and a press making it the one in use (within the connection when it runs through
    this group, else the group connects starting on it). */
function GroupRows({ g }: { g: GroupView }) {
  const { destinations: d } = useConnection();
  const [members, setMembers] = useState<MemberView[]>([]);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const read = (from: number) => {
    setReading(true);
    void placesGroupMembers(g.id, from, MEMBERS_AT_ONCE)
      .then((more) => setMembers((had) => [...had.slice(0, from), ...more]))
      .catch((e: unknown) => setProblem(words(e)))
      .finally(() => setReading(false));
  };
  // Read when shown, and again when the group changes size (proxies added).
  useEffect(() => {
    setMembers([]);
    setProblem(null);
    read(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g.id, g.size]);
  const place: Place = { kind: "group", id: g.id };
  const through = d.running && samePlace(d.connected, place);
  const going = samePlace(d.goingTo, place) || through;
  return (
    <>
      {problem && <p className="gp-bad">{problem}</p>}
      <div className="pt-table gp-rows" role="table" aria-label={`The proxies of ${g.name}`}>
        <div className="pt-tr pt-th" role="row">
          <span role="columnheader">#</span>
          <span role="columnheader">Proxy</span>
          <span role="columnheader" data-col="login">
            Login
          </span>
          <span role="columnheader" />
        </div>
        {members.map((m) => {
          const inUse = through && d.memberInUse === m.index;
          const goingTo = going && d.goingToMember === m.index;
          const cc = m.about?.country?.toLowerCase();
          return (
            <div key={m.index} className="pt-tr" role="row" data-state={inUse ? "connected" : goingTo ? "connecting" : "idle"}>
              <span role="cell" className="num gp-n">
                {spacedN(m.index + 1)}
              </span>
              <span role="cell" className="pt-proxy">
                {cc ? <Flag cc={cc} /> : <Icon.globe />}
                <span>
                  <b data-mono={m.about?.session ? undefined : ""}>{proxyTitle(m)}</b>
                </span>
              </span>
              <span role="cell" className="num" data-col="login">
                {aboutWords(m.about) || m.user || "No login"}
              </span>
              <span role="cell">
                <button type="button" className="pl-go" onClick={() => d.onConnectMember(g.id, m.index)} disabled={inUse || d.busy}>
                  {inUse && d.failing ? "Not answering" : inUse ? "In use" : goingTo ? "Connecting…" : through ? "Use this one" : "Connect"}
                </button>
              </span>
            </div>
          );
        })}
      </div>
      {members.length < g.size && (
        <button type="button" className="gp-btn gp-more" disabled={reading} onClick={() => read(members.length)}>
          {reading ? "Reading…" : `Show ${spacedN(Math.min(MEMBERS_AT_ONCE, g.size - members.length))} more of ${spacedN(g.size)}`}
        </button>
      )}
    </>
  );
}

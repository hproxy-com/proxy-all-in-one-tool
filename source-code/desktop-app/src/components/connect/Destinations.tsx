import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  DEFAULT_ROTATION,
  ROTATION_HINT,
  aboutWords,
  capitalized,
  ROTATION_RULES,
  SAVED_SORTS,
  formatAgo,
  groupWords,
  isSavedSort,
  listLines,
  matchSaved,
  mergeLines,
  proxyTitle,
  sortSaved,
  spacedN,
  takesN,
  withoutLines,
  type SavedSort,
  type Verdict,
} from "../../lib/connect";
import {
  dayWords,
  expiryOf,
  freeGroupName,
  lastCheckWords,
  MAX_GROUP_LINES,
  MAX_PROXIES,
  todayHere,
  type Details,
  type GroupInput,
  type GroupView,
  type Place,
  type ProxyView,
  type Rule,
} from "../../lib/places";
import {
  importProxyFile,
  isMobile,
  placesGroupLines,
  thisDevice,
  type ParsedLine,
} from "../../lib/tauri";
import { useBack } from "../../lib/back";
import { slideIn } from "../../lib/motion";
import { addLookOf, addsInList, ROUND, SIDE, usePick } from "../../lib/picks";
import { useCopied } from "../../lib/useCopied";
import { AddProxies } from "./AddProxies";
import AddHero from "./AddHero";
import AddInList from "./AddInList";
import { useCarefulRemove } from "./RemoveDeadAsk";
import AddScreen from "./AddScreen";
import { useConnection } from "./connection";
import DetailsEditor from "./DetailsEditor";
import GroupMembers from "./GroupMembers";
import LongList from "./LongList";
import { UNDO_MS, type PendingRemove } from "../../lib/undoRemove";
import { useReadable } from "./lineReading";
import PasteReview from "./PasteReview";
import { BlockTitle, Button, ButtonGroup, Dropdown, Flag, Icon, InfoTip, Input, Tag, TextArea, cx } from "../ui";
import { GroupDetail, ProxyDetail } from "./PlaceDetail";
import PlaceRow, { RowMenu, type RowMenuItem } from "./PlaceRow";
import { rowProblem, rowState, rowStopped } from "./rowState";
import { ONE_AT_A_TIME, pastedWhen, pastesOf, pasteTitle, type Paste } from "../../lib/pastes";
import { PROXIES_ASK, type ProxiesAsk } from "../../lib/proxiesAsk";
import { numberedNames } from "../../lib/review";
import { countFeature } from "../../lib/usage";
import type { Detected } from "../../lib/previewDetect";

/** The round's sample of what detecting a proxy would show (lib/previewDetect.ts, preview only). */
function useDetect(): ((address: string) => Detected | null) | null {
  const [fn, setFn] = useState<((address: string) => Detected | null) | null>(null);
  useEffect(() => {
    if (!ROUND) return;
    void import("../../lib/previewDetect").then((m) => setFn(() => m.detectedOf));
  }, []);
  return fn;
}

/* WHERE TO, read like a VPN's location list (the Proxies page since
   2026-09-30; ProxiesPage.tsx draws the tabs).

   Two kinds of place, one tab each:
     My proxies  the lines you bought, saved on this computer; paste one and
                 it is read and checked the moment it is complete.
     Groups      named groups of proxies the relay rotates through by a rule
                 you pick: connecting to one is one click.

   The proxies and groups are the app's (src-tauri/src/places.rs): every row
   here is drawn from a view without passwords and names its place by id.

   Every row is a PlaceRow: a click connects, or moves you there while
   connected, the way proxy connectors and VPN apps work. The rest of a
   row's actions are behind its ⋯.

   With `split` the list stands beside everything about one place
   (PlaceDetail.tsx): a click shows a place there, and its actions are
   there instead of behind a ⋯. */

export type DestTab = "proxies" | "groups";

/** What a group is, for the "i" on Groups. */
const GROUPS_INFO = (
  <>
    <p>A group is several proxies behind one click. HProxy moves through them by the rule you pick and skips one that stops answering.</p>
    <p>Copy your proxies and press Ctrl+V here, or drop the file on this page. The working ones of a check can be saved as a group from the Checker&rsquo;s Export menu.</p>
  </>
);

/** Text from outside Add's box: pasted anywhere on the page, or dropped on it (a file, or text
    dragged in). */
export type Incoming = { text: string; at: number; how: "paste" | "file" };

export type LineState = {
  parsed: ParsedLine | null;
  parseError: string | null;
  checking: boolean;
  verdict: Verdict | null;
};

export type DestinationsProps = {
  /** The Proxies page draws its own tabs above the list (ProxiesPage.tsx). */
  hideHeader?: boolean;
  /** The list on the left, everything about the one picked on the right (PlaceDetail.tsx). */
  split?: boolean;
  tab: DestTab;
  setTab: (t: DestTab) => void;
  /** The place the switch connects to. */
  picked: Place | null;
  /** What the relay goes through now, whoever started it. */
  connected: Place | null;
  running: boolean;
  /** Connected, and the place stopped answering. */
  failing: boolean;
  busy: boolean;
  /** The place a connect is under way to, while it is. */
  goingTo: Place | null;
  /** The member of a group being moved to, while that is under way. */
  goingToMember: number | null;
  /** Connected through a group: the member in use (its place in the group). */
  memberInUse: number | null;
  /** A member of a group, clicked: in use from now (or the group connected, starting there). */
  onConnectMember: (groupId: string, member: number) => void;
  /** The place the last connect failed on, and why. */
  problem: { place: Place; words: string } | null;
  now: number;
  /** A row's click: connect there, or move there while connected. */
  onConnect: (p: Place) => void;
  lineRef: RefObject<HTMLInputElement | null>;
  /** The places were read: an empty list is really empty. */
  ready: boolean;
  /** Something to say about the places: the last change did not go through,
      or the app read them from its copy. */
  note: string | null;

  proxies: ProxyView[];
  /** Saved proxies whose last check got no answer (never the one connected through): Remove
      takes them out, Restore brings them back for 5 seconds (2026-10-18). */
  dead: ProxyView[];
  onRemoveDead: () => void;
  /** Saved proxies taken out, Restore for 5 seconds after: a paste's Delete all, Select's Delete
      (2026-10-22). */
  onRemoveMany: (ids: string[]) => void;
  /** A name for each of several saved proxies at once (a paste's name, numbered; "" takes it away). */
  onNameMany: (ids: string[], names: string[]) => void;
  /** These saved proxies checked again, four at a time (a paste's Test them). */
  onTestSome: (ids: string[]) => void;
  /** A Remove waiting to happen: which ones, and since when. */
  removing: PendingRemove | null;
  onRestore: () => void;
  line: string;
  setLine: (v: string) => void;
  lineState: LineState;
  /** When the switch was last pressed with none of yours (0: not since you came here): the
      empty list says "Add your proxies first to start connecting!", popping in on each press,
      and the first that works connects once they are in. */
  asked: number;
  onAdd: () => void;
  /** A pasted list, accepted: every line kept becomes a saved proxy, with `details` (a last
      day, a note) on each of them and, with `name`, that name numbered on the new ones. */
  onAddMany: (lines: string[], details?: Details, name?: string) => void;
  /** Connect's paste field: save the line and connect through it at once. */
  onAddAndConnect: () => void;
  onRecheck: () => void;
  onForget: (p: ProxyView) => void;
  /** Name a saved proxy; an empty name takes the name away. */
  onRename: (p: ProxyView, name: string) => void;
  /** Name, last day and note of saved proxies; the words of why not, or null. */
  onDescribe: (ids: string[], details: Details) => Promise<string | null>;
  /** The same for a group (it keeps its name). */
  onDescribeGroup: (id: string, details: Details) => Promise<string | null>;
  /** Saved proxies being checked right now, by id. */
  checkingIds: ReadonlySet<string>;
  /** Check one saved proxy again. */
  onCheckOne: (p: ProxyView) => void;
  testing: { done: number; total: number } | null;
  onTestAll: () => void;

  groups: GroupView[];
  /** Save a group (and pick it); with `connect`, connect through it at once.
      Rejects with the words to show, and the editor stays open. */
  onSaveGroup: (g: GroupInput, connect?: boolean) => Promise<void>;
  /** A new group out of saved proxies (the Proxies page's Make a group); its id. */
  onGroupFrom: (ids: string[], name: string) => Promise<string>;
  /** More proxies for a group: lines, and saved proxies by id (a group's page). How many came in. */
  onGroupAdd: (id: string, lines: string[], ids: string[]) => Promise<number>;
  onForgetGroup: (g: GroupView) => void;
  /** Every member of a group in the Checker. */
  onCheckGroup: (g: GroupView) => void;
  /** Lines in the Checker (the group editor's "Check them first"). */
  onCheckLines: (lines: string[]) => void;

  /** Text pasted or dropped anywhere on the page: a drop joins what is in Add's box (2026-10-22);
      a pasted list opens its test, one pasted proxy goes into the box. */
  incoming: Incoming | null;
  /** A file is held over the Proxies page (2026-10-22): My proxies opens Add, whose right half says
      where it goes. */
  dragging?: boolean;
};

export default function Destinations(p: DestinationsProps) {
  const tabs = [
    ["proxies", `My proxies${p.proxies.length ? ` ${p.proxies.length}` : ""}`],
    ["groups", `Groups${p.groups.length ? ` ${p.groups.length}` : ""}`],
  ] as const;
  return (
    // On the Proxies page (its own parts above it) the list stands on the page itself: less boxy (2026-10-12).
    <div className={p.hideHeader ? "ux-flat flex flex-col gap-4" : "ux-panel flex flex-col gap-4 p-5 max-sm:p-4"}>
      {!p.hideHeader && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <BlockTitle name="Where to" />
          <ButtonGroup options={tabs} value={p.tab} onChange={p.setTab} />
        </div>
      )}
      {p.tab === "proxies" && <ProxiesPane {...p} />}
      {p.tab === "groups" && <GroupsPane {...p} />}
    </div>
  );
}

/** Until the places are read, and whatever there is to say about them. */
function PlacesNote({ p, what }: { p: DestinationsProps; what: string }) {
  if (!p.ready) return <p className="px-1 text-[13.5px] font-medium text-ink-mute">Reading your {what}…</p>;
  return p.note ? <p className="px-1 text-[13px] font-semibold text-warn">{capitalized(p.note)}</p> : null;
}

/* ── My proxies ─────────────────────────────────────────────────────────── */

/** The order My proxies was last shown in: a convenience of this computer. */
const SORT_KEY = "hproxy-saved-sort";
function loadSort(): SavedSort {
  try {
    const v = localStorage.getItem(SORT_KEY);
    return isSavedSort(v) ? v : "recent";
  } catch {
    return "recent";
  }
}
function keepSort(s: SavedSort) {
  try {
    localStorage.setItem(SORT_KEY, s);
  } catch {
    /* the order is a convenience; it is back to Recently used next time */
  }
}

/* Your own proxies (rebuilt 2026-09-30 on how proxy connectors build their
   lists): a bar on top (search, order, Test all, Select), then one row per
   proxy. A click connects; ⋯ holds Rename, Check again, Copy address and
   Remove. Add's box waits behind the page's Add (top right, with Paste what I
   copied, since 2026-10-22) once the list has something in it; while the list
   is empty it is the first thing on the page. A paste anywhere: one proxy goes
   into the box, a whole list straight to its test (PasteReview.tsx), where
   every line is read by the engine and accepted in one click. A file, dropped
   or chosen, joins what is in the box. */
function ProxiesPane(p: DestinationsProps) {
  const { adding: screen, bigAdd, stopTesting } = useConnection();
  const addLook = addLookOf(usePick("first"));
  const [pasted, setPasted] = useState<string[] | null>(null);
  // The saved proxy whose name, expiry and note are open, by id.
  const [describing, setDescribing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // What is typed or pasted into Add's box (2026-10-22), and why the last way in found nothing.
  const [boxText, setBoxText] = useState("");
  const boxRef = useRef<HTMLTextAreaElement>(null);
  /* The lines the box sent to the review: they leave the box only once they are kept, so Cancel
     gives back everything typed, a line with a typo to fix too ("don't just make the whole system
     break"). Null when the review came from a paste. */
  const sentFromBox = useRef<string[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [sort, setSortState] = useState<SavedSort>(loadSort);
  const setSort = (s: SavedSort) => {
    setSortState(s);
    keepSort(s);
  };
  /* Select (since 2026-10-22, for deleting many added proxies at once): tick rows, or a whole paste
     at its title, then Delete; Restore stays for 5 seconds. */
  const [selecting, setSelecting] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const tick = (ids: string[], on: boolean) =>
    setTicked((was) => {
      const next = new Set(was);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setTicked(new Set());
  };
  useEffect(() => {
    if (!selecting) return;
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) stopSelecting();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selecting]);
  // A paste folded away, by its key; the paste whose name, expiry and note are open.
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const [describingPaste, setDescribingPaste] = useState<string | null>(null);
  // The proxy shown beside the list, by its id: the one connected through until another is picked.
  const [pickedId, setPickedId] = useState<string | null>(null);
  const step = useStep();
  // Which row's address was copied last, and whether it reached the clipboard.
  const copied = useCopied();
  const empty = p.ready && p.proxies.length === 0;
  const takePaste = (text: string): boolean => {
    const lines = [...new Set(listLines(text))];
    if (lines.length < 2) return false;
    sentFromBox.current = null;
    setPasted(lines);
    return true;
  };
  /** Text that came in (a file, or one pasted proxy) joins what is in the box, without the lines it
      holds already, to be looked at and added (since 2026-10-22). */
  const intoBox = (text: string) => {
    setBoxText((had) => mergeLines(had, text));
    setProblem(null);
    setTimeout(() => boxRef.current?.focus(), 30);
  };
  // Dropped anywhere on the page: into the box. Pasted: a list opens its test, one proxy goes into the box.
  useEffect(() => {
    if (!p.incoming) return;
    setAdding(true);
    if (p.incoming.how === "file" || !takePaste(p.incoming.text)) intoBox(p.incoming.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.incoming]);
  // A file held over the list opens Add, so its right half can show where the file goes.
  useEffect(() => {
    if (p.dragging) setAdding(true);
  }, [p.dragging]);
  // The page's top-right Add and Paste what I copied (ProxiesPage.tsx, lib/proxiesAsk.ts).
  const asks = useRef({ paste: () => {}, add: () => {} });
  const big = useRef({ on: bigAdd, screen });
  big.current = { on: bigAdd, screen };
  useEffect(() => {
    const hear = (e: Event) => {
      const what = (e as CustomEvent<ProxiesAsk>).detail;
      if (big.current.on && (what === "paste" || what === "add")) {
        big.current.screen.open("proxies");
        if (what === "paste") big.current.screen.paste();
        return;
      }
      if (what === "paste") asks.current.paste();
      else if (what === "add") asks.current.add();
    };
    window.addEventListener(PROXIES_ASK, hear);
    return () => window.removeEventListener(PROXIES_ASK, hear);
  }, []);

  // Paste what I copied: a list opens the review, one proxy goes into the box; a clipboard the
  // window may not read leaves the box waiting, where Ctrl+V works.
  const pasteList = () =>
    void navigator.clipboard
      .readText()
      .then((t) => {
        if (!t.trim()) return setProblem("Nothing is copied yet: copy your proxies, then press Paste.");
        setProblem(null);
        if (!takePaste(t)) intoBox(t);
      })
      .catch(() => {
        setProblem("Press Ctrl+V in the box.");
        boxRef.current?.focus();
      });
  // A file of proxies, chosen: into the box with the rest, as a dropped one goes.
  const uploadList = () =>
    void importProxyFile()
      .then((t) => {
        if (t?.trim()) intoBox(t);
      })
      .catch(() => {});
  // Add: whatever is in the box, one proxy or many, tested before it is kept; the box keeps its
  // text until they are.
  const addFromBox = () => {
    const lines = [...new Set(listLines(boxText))];
    if (!lines.length) return;
    sentFromBox.current = lines;
    setPasted(lines);
  };
  const openAdd = () => {
    setAdding(true);
    setProblem(null);
    setTimeout(() => boxRef.current?.focus(), 30);
  };
  asks.current = {
    paste: () => {
      setAdding(true);
      pasteList();
    },
    add: openAdd,
  };

  // K adds in the list itself (AddInList.tsx), above the rows: opened here, watching a list added here, or with
  // nothing saved yet.
  const inList = bigAdd && addsInList(addLook);
  const adder = inList && screen.page === "proxies" && (empty || screen.on === "proxies" || screen.batch?.on === "proxies") ? <AddInList first={empty} /> : null;
  // The one big screen (AddScreen.tsx): opened here, watching a list added here, or with nothing saved yet.
  if (bigAdd && !inList && (empty || screen.on === "proxies" || screen.batch?.on === "proxies")) {
    if (screen.page !== "proxies") return null;
    return addLook === "H" || addLook === "J" ? <AddHero page="proxies" first={empty} /> : <AddScreen page="proxies" first={empty} />;
  }

  if (pasted) {
    // Once they are kept, what the box sent leaves it, and Add closes, unless something was
    // dropped into its box meanwhile.
    const done = () => {
      const sent = sentFromBox.current;
      sentFromBox.current = null;
      const left = sent ? withoutLines(boxText, sent) : boxText;
      if (sent) setBoxText(left);
      setPasted(null);
      setAdding(!!left.trim());
    };
    return (
      <PasteReview
        lines={pasted}
        room={MAX_PROXIES - p.proxies.length}
        onCancel={() => {
          sentFromBox.current = null;
          setPasted(null);
        }}
        onAdd={(kept, details, name) => {
          p.onAddMany(kept, details, name);
          done();
        }}
      />
    );
  }

  const shown = matchSaved(sortSaved(p.proxies, sort), typed);
  const sortName = SAVED_SORTS.find(([s]) => s === sort)?.[1] ?? "Recently used";
  const some = p.proxies.length > 0;
  // Adding is a clean page of its own: the saved list steps aside meanwhile (since 2026-10-22; the
  // old rows beside the box only got in the way).
  const listShown = some && !adding;
  // Every paste its own group; with no paste among them, the list as it always was.
  const pastes = pastesOf(shown);
  const sectioned = pastes.some((x) => x.key !== ONE_AT_A_TIME);
  const tickedShown = shown.filter((s) => ticked.has(s.id));
  const allTicked = shown.length > 0 && tickedShown.length === shown.length;
  const deleteTicked = () => {
    p.onRemoveMany(tickedShown.map((s) => s.id));
    stopSelecting();
  };
  const inUse = p.running && p.connected?.kind === "proxy" ? p.connected.id : null;
  const beside = p.split ? (shown.find((s) => s.id === (pickedId ?? inUse)) ?? shown[0] ?? null) : null;
  const rowOf = (s: ProxyView) => (
    <ProxyRow
      key={s.id}
      s={s}
      p={p}
      describing={!p.split && describing === s.id}
      setDescribing={setDescribing}
      copied={copied}
      pick={
        p.split
          ? {
              on: beside?.id === s.id,
              onPick: () => {
                setPickedId(s.id);
                setDescribing(null);
                step.enter();
              },
            }
          : undefined
      }
      select={selecting ? { on: ticked.has(s.id), onToggle: () => tick([s.id], !ticked.has(s.id)) } : undefined}
    />
  );

  const bar = selecting ? (
    <div className="ux-listbar is-selecting" role="toolbar" aria-label="Selected proxies">
      <span className="grow ux-selectcount">
        {tickedShown.length ? `${spacedN(tickedShown.length)} selected` : "Tick the ones to delete, or a whole paste at its name"}
      </span>
      <Button variant="text" onClick={() => tick(shown.map((s) => s.id), !allTicked)}>
        {allTicked ? "Untick all" : "Select all"}
      </Button>
      <Button variant="danger" disabled={!tickedShown.length} onClick={deleteTicked} title="Restore stays for 5 seconds after">
        <Icon.trash className="h-4 w-4" />
        {tickedShown.length ? `Delete ${spacedN(tickedShown.length)}` : "Delete"}
      </Button>
      <Button variant="text" onClick={stopSelecting} title="Done (Escape)">
        Cancel
      </Button>
    </div>
  ) : (
    <div className="ux-listbar" data-split={p.split ? "" : undefined}>
      <span className="grow">
        <Input
          icon="search"
          value={typed}
          onChange={(v) => {
            setTyped(v);
            if (v.trim()) countFeature("search");
          }}
          placeholder="Search by name, address or place"
          label="Search your proxies"
        />
      </span>
      <Dropdown label={sortName} items={SAVED_SORTS.map(([s, name]) => ({ label: name, onClick: () => setSort(s) }))} />
      <Button variant="text" disabled={!!p.testing} onClick={p.onTestAll} title="Check every saved proxy again">
        <Icon.refresh className="h-4 w-4" />
        {p.testing ? `Testing ${spacedN(p.testing.done)} of ${spacedN(p.testing.total)}` : "Test all"}
      </Button>
      {p.testing ? (
        <Button variant="text" onClick={stopTesting} title="The ones already tested keep their answers">
          Stop
        </Button>
      ) : (
        <Button variant="text" onClick={() => setSelecting(true)} title="Tick several and delete them at once">
          <Icon.check className="h-4 w-4" />
          Select
        </Button>
      )}
    </div>
  );
  /* Adding: the box to type or paste into, a file beside it (AddProxies.tsx), the whole page
     for it; the page's top right opens it and pastes (ProxiesPage.tsx). */
  const box = !inList && (adding || empty) && (
    <AddProxies
      asked={empty ? p.asked : 0}
      problem={problem}
      text={boxText}
      setText={setBoxText}
      boxRef={boxRef}
      onUpload={uploadList}
      onAdd={addFromBox}
      onClose={empty ? undefined : () => setAdding(false)}
      dragging={!!p.dragging}
    />
  );
  // The one whose name is being typed on its row stays drawn (LongList.tsx).
  const holdIn = (list: ProxyView[]) => (describing && !p.split ? list.findIndex((s) => s.id === describing) : -1);
  const rows = !listShown ? null : shown.length === 0 ? (
    <p className="px-1 text-[13.5px] font-medium text-ink-mute">None of your proxies matches &ldquo;{typed.trim()}&rdquo;.</p>
  ) : !sectioned ? (
    <LongList label="Your proxies" items={shown} row={rowOf} hold={holdIn(shown)} />
  ) : (
    <div className="ux-pastes">
      {pastes.map((paste) => {
        const ids = paste.proxies.map((x) => x.id);
        // A search opens every paste: what it found is never folded away.
        const open = !folded.has(paste.key) || !!typed.trim();
        const toggleFold = () =>
          setFolded((was) => {
            const next = new Set(was);
            if (next.has(paste.key)) next.delete(paste.key);
            else next.add(paste.key);
            return next;
          });
        const all = ids.every((id) => ticked.has(id));
        return (
          <section key={paste.key} className="ux-paste" aria-label={pasteTitle(paste, p.now)}>
            <PasteHead
              paste={paste}
              p={p}
              open={open}
              onFold={toggleFold}
              select={selecting ? { on: all, onToggle: () => tick(ids, !all) } : undefined}
              onDescribe={() => setDescribingPaste(paste.key)}
            />
            {describingPaste === paste.key && (
              <DetailsEditor
                name={paste.name}
                expires={sameOf(paste.proxies.map((x) => x.expires))}
                note={sameOf(paste.proxies.map((x) => x.note))}
                nameHint={`One name for all ${spacedN(ids.length)}, numbered, like "Shop account"`}
                onSave={async (d) => {
                  const name = (d.name ?? "").trim();
                  if (name !== paste.name) p.onNameMany(ids, name ? numberedNames(name, ids.length) : ids.map(() => ""));
                  return p.onDescribe(ids, { expires: d.expires, note: d.note });
                }}
                onDone={() => setDescribingPaste(null)}
              />
            )}
            {open && <LongList label={pasteTitle(paste, p.now)} items={paste.proxies} row={rowOf} hold={holdIn(paste.proxies)} />}
          </section>
        );
      })}
    </div>
  );
  const kept = listShown && <p className="ux-keptnote px-1 text-[12.5px] font-medium text-ink-mute">Kept on {thisDevice()} only.</p>;

  if (p.split && listShown) {
    return (
      <>
        <PlacesNote p={p} what="proxies" />
        {adder}
        <div className="px-split" ref={step.ref} data-open={step.open || undefined}>
          <StepBack step={step} to="My proxies" />
          <div className="px-list">
            {bar}
            <DeadLine p={p} />
            {rows}
            {kept}
          </div>
          {beside && (
            <ProxyDetail s={beside} p={p} editing={describing === beside.id} setEditing={(on) => setDescribing(on ? beside.id : null)} onRemoved={step.leave} />
          )}
        </div>
        <RestoreBar p={p} />
      </>
    );
  }
  return (
    <>
      <PlacesNote p={p} what="proxies" />
      {listShown && bar}
      {listShown && <DeadLine p={p} />}
      {adder}
      {box}
      {rows}
      {kept}
      <RestoreBar p={p} />
    </>
  );
}

/** In a window too narrow for the list and the one picked beside it, the one is a step deeper: a press goes in, the
    arrow or Escape comes back (styles/fit.css shows one of the two). With room for both it changes nothing. */
function useStep() {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  /** One column: the two follow each other. Off screen (another page shows) it is neither. */
  const narrow = () => {
    const el = ref.current;
    return !!el && el.offsetParent !== null && getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length === 1;
  };
  const move = (to: boolean) => {
    const moves = narrow();
    setOpen(to);
    if (moves) requestAnimationFrame(() => slideIn(ref.current, to ? "right" : "left"));
  };
  useEffect(() => {
    if (!open) return;
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && narrow()) move(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open]);
  return { ref, open, enter: () => move(true), leave: () => move(false) };
}

function StepBack({ step, to }: { step: ReturnType<typeof useStep>; to: string }) {
  if (!step.open) return null;
  return (
    <button type="button" className="pd-back" onClick={step.leave}>
      <Icon.arrowLeft />
      {to}
    </button>
  );
}

/** The value every one of them has, or nothing when they differ. */
const sameOf = (values: (string | undefined)[]): string | undefined => (values.every((v) => v === values[0]) ? values[0] : undefined);

/** A paste's title (2026-10-22): its name, or when it came in, and how many; a click folds it away.
    ⋯ holds Name them (numbered), expiry and note; Test; Delete all with Restore. While selecting, a
    tick that takes all of it. */
function PasteHead({
  paste,
  p,
  open,
  onFold,
  select,
  onDescribe,
}: {
  paste: Paste;
  p: DestinationsProps;
  open: boolean;
  onFold: () => void;
  select?: { on: boolean; onToggle: () => void };
  onDescribe: () => void;
}) {
  const ids = paste.proxies.map((x) => x.id);
  const n = ids.length;
  const one = paste.key === ONE_AT_A_TIME;
  const title = pasteTitle(paste, p.now);
  const count = `${spacedN(n)} ${n === 1 ? "proxy" : "proxies"}`;
  const meta = !one && paste.name ? `${count} · pasted ${pastedWhen(paste.addedAt, p.now)}` : count;
  const menu: RowMenuItem[] = [
    ...(one ? [] : [{ label: "Name them, expiry and note", onClick: onDescribe }]),
    { label: n === 1 ? "Test it" : `Test all ${spacedN(n)}`, onClick: () => p.onTestSome(ids) },
    { label: n === 1 ? "Delete it" : `Delete all ${spacedN(n)}`, onClick: () => p.onRemoveMany(ids), danger: true },
  ];
  return (
    <div className="ux-pastehead">
      {select && (
        <button type="button" className={cx("tick", select.on && "is-on")} onClick={select.onToggle} aria-pressed={select.on} aria-label={`Select all of ${title}`}>
          <Icon.check />
        </button>
      )}
      <button type="button" className="fold" aria-expanded={open} onClick={onFold} title={open ? "Fold them away" : "Show them"}>
        <Icon.chevronRight className="chev" />
        <span className="title">{title}</span>
        <span className="meta num">{meta}</span>
      </button>
      {!select && <RowMenu items={menu} title={title} />}
    </div>
  );
}

/** The ones whose last check got no answer, and one press to take them out; Restore follows
    (2026-10-18). Hidden while Test all runs: the answers are still coming. The sidebar frame takes them out the careful
    way (since 2026-12-22, RemoveDeadAsk.tsx): Test again, or Remove… which asks first and takes out only the ones that
    still don't answer on one more test. */
function DeadLine({ p }: { p: DestinationsProps }) {
  const careful = useCarefulRemove(p);
  const n = p.dead.length;
  if (SIDE) {
    if (careful.checking)
      return (
        <div className="ux-deadline" role="status">
          <span>
            <i className="ux-spin" aria-hidden="true" />
            {careful.checking === 1 ? "Testing it again…" : `Testing ${spacedN(careful.checking)} again…`}
          </span>
        </div>
      );
    if ((!n || p.testing) && !careful.said) return null;
    return (
      <div className="ux-deadline" role="status">
        <span>{careful.said ?? (n === 1 ? "1 doesn't answer right now" : `${spacedN(n)} don't answer right now`)}</span>
        {n > 0 && !p.testing && (
          <>
            <button type="button" className="ux-deadline-again" onClick={() => careful.again(p.dead)}>
              Test again
            </button>
            <button type="button" className="ux-deadline-remove" onClick={() => void careful.remove(p.dead)}>
              Remove…
            </button>
          </>
        )}
      </div>
    );
  }
  if (!n || p.testing) return null;
  return (
    <div className="ux-deadline" role="status">
      <span>{n === 1 ? "1 doesn't work right now" : `${spacedN(n)} don't work right now`}</span>
      <button type="button" className="ux-deadline-remove" onClick={p.onRemoveDead}>
        {n === 1 ? "Remove it" : "Remove them"}
      </button>
    </div>
  );
}

/** After a Remove: how many went, and Restore, for 5 seconds, at the window's foot; a line runs
    out meanwhile (since 2026-10-18). */
function RestoreBar({ p }: { p: DestinationsProps }) {
  const r = p.removing;
  if (!r) return null;
  return (
    <div key={r.at} className="ux-restore" role="status">
      <span>{r.ids.length === 1 ? "1 proxy removed" : `${spacedN(r.ids.length)} proxies removed`}</span>
      <button type="button" className="ux-restore-btn" onClick={p.onRestore}>
        Restore
      </button>
      <i className="ux-restore-time" style={{ animationDuration: `${UNDO_MS}ms` }} aria-hidden="true" />
    </div>
  );
}

/** The paste field, on My proxies and on Connect while you have no places yet:
    a proxy is read as it is typed and checked for real a moment later, the
    answer under it; Add (or Enter) saves it and picks it. A pasted list goes to
    `onMany`, which returns true when it took it. */
export function LineField({
  p,
  inputRef,
  solid,
  placeholder,
  onMany,
  onEscape,
  after,
  connect = false,
}: {
  p: DestinationsProps;
  inputRef: RefObject<HTMLInputElement | null>;
  /** The page's one blue button (the field is the first thing to do there). */
  solid: boolean;
  placeholder: string;
  onMany: (text: string) => boolean;
  onEscape?: () => void;
  /** More buttons on the field's line. */
  after?: ReactNode;
  /** Connect's field: its button connects through the line (and keeps it in My proxies),
      where the Proxies page's only adds it. */
  connect?: boolean;
}) {
  const { parsed, parseError, checking, verdict } = p.lineState;
  const go = connect ? p.onAddAndConnect : p.onAdd;
  return (
    <>
      {/* On a phone the field takes the whole width, its buttons under it:
          beside them it was cut to "Paste a proxy, c". */}
      <div className="flex items-center gap-2 max-sm:flex-wrap">
        <span className="min-w-0 flex-1 max-sm:basis-full">
          <Input
            inputRef={inputRef}
            value={p.line}
            onChange={p.setLine}
            onKeyDown={(e) => {
              if (e.key === "Enter" && parsed) go();
              if (e.key === "Escape") onEscape?.();
            }}
            onPaste={(e) => {
              if (onMany(e.clipboardData.getData("text"))) e.preventDefault();
            }}
            placeholder={placeholder}
            label="Proxy line"
            mono
            invalid={!!parseError}
          />
        </span>
        <Button variant={solid ? "solid" : "soft"} disabled={!parsed} onClick={go} title={connect ? "Connect through it, and keep it in My proxies (Enter)" : "Save it (Enter)"}>
          {connect ? <Icon.connect className="h-4 w-4" /> : <Icon.plus className="h-4 w-4" />}
          {connect ? "Connect" : "Add"}
        </Button>
        {after}
      </div>
      <div className="flex min-h-[22px] flex-wrap items-center gap-2 px-1 text-[13px] font-medium text-ink-mute">
        {parseError ? (
          <span className="font-semibold text-danger">{parseError}</span>
        ) : checking ? (
          <Tag>Checking it now</Tag>
        ) : verdict ? (
          <>
            {verdict.cc && <Flag cc={verdict.cc} />}
            <Tag tone={verdict.tone}>{verdict.headline}</Tag>
            {verdict.details.slice(0, 3).map((d) => (
              <span key={d}>{d}</span>
            ))}
            <button type="button" className="ux-link" onClick={p.onRecheck}>
              Check again
            </button>
          </>
        ) : parsed ? (
          <span>
            {parsed.scheme ? `${parsed.scheme.toUpperCase()} · ` : ""}
            {parsed.host}, port {parsed.port}, {parsed.auth ? "with login" : "no login"}
          </span>
        ) : null}
      </div>
    </>
  );
}

/** One of your proxies: its flag and name, the address under a name, how it
    did when last checked, its note, how many days it has left, and ⋯. The
    login, its last day and how often it was used are in the row's tooltip. */
function ProxyRow({
  s,
  p,
  describing,
  setDescribing,
  copied,
  pick,
  select,
}: {
  s: ProxyView;
  p: DestinationsProps;
  describing: boolean;
  setDescribing: (id: string | null) => void;
  /** Whether this row's address was the one copied last: the row says so. */
  copied: ReturnType<typeof useCopied>;
  /** Shown beside the list: whether this is the one, and a click that makes it so. */
  pick?: { on: boolean; onPick: () => void };
  /** Select is on: its tick, and a click ticks it. */
  select?: { on: boolean; onToggle: () => void };
}) {
  const place: Place = { kind: "proxy", id: s.id };
  const title = proxyTitle(s);
  const said = lastCheckWords(s.last);
  const detect = useDetect();
  const [open, setOpen] = useState(false);
  const det = detect ? detect(s.address) : null;
  const scheme = s.scheme ? s.scheme.toUpperCase().replace("SOCKS5H", "SOCKS5") : s.last?.way ? s.last.way.toUpperCase() : null;
  const what = ROUND ? [scheme, det?.kind, det?.network].filter(Boolean).join(" · ") : "";
  const status = !s.last ? (
    "Not checked yet"
  ) : said ? (
    <span className={`font-semibold ${said.tone === "danger" ? "text-danger" : "text-warn"}`}>{said.text}</span>
  ) : (
    s.last.place
  );
  // What the line is (a session in California); else, under a name, its address.
  const about = aboutWords(s.about);
  const shown = about || (s.name ? s.address : "");
  const note = firstLine(s.note);
  const sub = (
    <>
      {shown && <span className={about ? undefined : "num"}>{shown}</span>}
      {shown && status && " · "}
      {status}
      {note && ` · ${note}`}
      {what && <span className="pr-what">{what}</span>}
    </>
  );
  const cc = s.last?.cc ?? s.about?.country?.toLowerCase();
  const tooltip = [
    s.address,
    s.user ? `login ${s.user}` : "no login",
    s.expires ? `last day ${dayWords(s.expires, todayHere())}` : "",
    s.uses ? `used ${s.uses === 1 ? "once" : `${s.uses} times`}, last ${formatAgo(p.now - s.lastUsedAt)}` : "not used yet",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <PlaceRow
      lead={cc ? <Flag cc={cc} /> : <Icon.globe />}
      name={title}
      mono={!s.name}
      sub={sub}
      ms={s.last?.ok ? (s.last.latencyMs ?? null) : null}
      checking={p.checkingIds.has(s.id)}
      tag={pick ? soonTag(s.expires) : expiryTag(s.expires)}
      state={rowState(place, p)}
      stopped={rowStopped(place, p)}
      running={p.running}
      busy={p.busy}
      problem={rowProblem(place, p)}
      tooltip={s.note ? `${tooltip}\n${s.note}` : tooltip}
      onConnect={() => p.onConnect(place)}
      select={select}
      pick={select ? undefined : pick}
      rowKind="proxy"
      aside={copied.did(s.id) === "yes" ? "Address copied" : copied.did(s.id) === "no" ? "Not copied" : undefined}
      expand={ROUND && !select && !pick ? { open, onToggle: () => setOpen((o) => !o), label: "Everything about it" } : undefined}
      below={
        describing ? (
          <DetailsEditor
            name={s.name ?? ""}
            expires={s.expires}
            note={s.note}
            nameHint={`A name for ${proxyTitle({ address: s.address, about: s.about })}, like "Netflix US"`}
            onSave={(d) => p.onDescribe([s.id], d)}
            onDone={() => setDescribing(null)}
          />
        ) : undefined
      }
      menu={
        pick
          ? undefined
          : [
              { label: "Name, expiry and note", onClick: () => setDescribing(s.id) },
              { label: "Check again", onClick: () => p.onCheckOne(s) },
              { label: "Copy address", onClick: () => copied.copy(s.id, s.address) },
              { label: `Remove from ${thisDevice()}`, onClick: () => p.onForget(s), danger: true },
            ]
      }
    >
      {ROUND && (
        <div className="pr-open">
          <p className="pr-open-what">
            {[scheme, det?.kind, det?.network, s.last?.place ? `comes out in ${s.last.place}` : null, s.uses ? `used ${s.uses === 1 ? "once" : `${s.uses} times`}` : "not used yet"]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="pr-open-do">
            <button type="button" className="is-main" onClick={() => p.onConnect(place)}>
              {p.running ? "Switch here" : "Connect"}
            </button>
            <button type="button" onClick={() => copied.copy(s.id, s.address)}>
              {copied.word(s.id, "Copy address")}
            </button>
            <button type="button" onClick={() => p.onCheckOne(s)}>
              Check again
            </button>
            <button type="button" onClick={() => setDescribing(s.id)}>
              Name and note
            </button>
            <button type="button" className="is-danger" onClick={() => p.onForget(s)}>
              Remove
            </button>
          </div>
        </div>
      )}
    </PlaceRow>
  );
}

/** A note's first line, for a row; the whole note is in the row's tooltip. */
const firstLine = (note: string | undefined) => (note ? note.split("\n")[0].trim() : "");

/** How many days a place has left, as a chip: plain while there is time,
    amber in its last three days, red once past. Nothing without a last day. */
function expiryTag(expires: string | undefined): ReactNode {
  const e = expiryOf(expires);
  if (!e || !expires) return undefined;
  return (
    <Tag tone={e.tone === "quiet" ? undefined : e.tone} title={`Last day: ${dayWords(expires, todayHere())}`}>
      {e.words}
    </Tag>
  );
}

/** The same beside the detail, which says every last day: a row only warns, in the last three days and after. */
const soonTag = (expires: string | undefined): ReactNode => (expiryOf(expires)?.tone === "quiet" ? undefined : expiryTag(expires));

/* ── Groups ─────────────────────────────────────────────────────────────── */

/* Named groups of proxies the relay moves through by a rule: the same rows as
   My proxies (a click connects), ⋯ holds Edit, Check every proxy and Remove.
   Removing asks first, in the row itself. A row says what its group is from
   the app's summary (how many, sessions, where they all are), never from its
   lines, which stay with the app. */
function GroupsPane(p: DestinationsProps) {
  const [editing, setEditing] = useState<GroupView | "new" | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  // The group whose name, expiry and note are open, by id.
  const [describing, setDescribing] = useState<string | null>(null);
  // The group whose members are open, by id.
  const [opened, setOpened] = useState<string | null>(null);
  /* Text pasted or dropped anywhere on the page while the groups show: a new
     group starts with it, or the group being made gets it. */
  const [draft, setDraft] = useState<{ text: string; at: number } | null>(null);
  useEffect(() => {
    if (!p.incoming) return;
    setEditing((e) => e ?? "new");
    setDraft(p.incoming);
  }, [p.incoming]);
  const day = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const pasteNew = () =>
    void navigator.clipboard
      .readText()
      .then((t) => {
        setEditing("new");
        if (t.trim()) setDraft({ text: t, at: Date.now() });
      })
      .catch(() => setEditing("new"));
  // The group shown beside the list, by id: the one connected through until another is picked.
  const [pickedId, setPickedId] = useState<string | null>(null);
  const step = useStep();
  // The page's top-right New group and Paste what I copied (ProxiesPage.tsx, lib/proxiesAsk.ts).
  const asks = useRef({ group: () => {}, paste: () => {} });
  asks.current = { group: () => setEditing("new"), paste: pasteNew };
  useEffect(() => {
    const hear = (e: Event) => {
      const what = (e as CustomEvent<ProxiesAsk>).detail;
      if (what === "group") asks.current.group();
      else if (what === "paste-group") asks.current.paste();
    };
    window.addEventListener(PROXIES_ASK, hear);
    return () => window.removeEventListener(PROXIES_ASK, hear);
  }, []);

  if (editing) {
    const close = () => {
      setEditing(null);
      setDraft(null);
    };
    return (
      <GroupEditor
        group={editing === "new" ? null : editing}
        draft={draft}
        defaultName={freeGroupName(p.groups, `Group ${day}`)}
        onCancel={close}
        onSave={async (g, connect) => {
          await p.onSaveGroup(g, connect);
          close();
        }}
        onCheck={p.onCheckLines}
      />
    );
  }

  if (p.split && p.groups.length > 0) {
    const inUse = p.running && p.connected?.kind === "group" ? p.connected.id : null;
    const beside = p.groups.find((g) => g.id === (pickedId ?? inUse)) ?? p.groups[0];
    return (
      <>
        <PlacesNote p={p} what="groups" />
        <div className="px-split" ref={step.ref} data-open={step.open || undefined}>
          <StepBack step={step} to="Groups" />
          <div className="px-list">
            <div className="ux-places" role="list" aria-label="Your groups">
              {p.groups.map((g) => {
                const place: Place = { kind: "group", id: g.id };
                return (
                  <PlaceRow
                    key={g.id}
                    lead={<Icon.layers />}
                    name={g.name}
                    sub={groupWords(g)}
                    tag={soonTag(g.expires)}
                    tooltip={g.note || undefined}
                    state={rowState(place, p)}
                    stopped={rowStopped(place, p)}
                    running={p.running}
                    busy={p.busy}
                    problem={rowProblem(place, p)}
                    onConnect={() => p.onConnect(place)}
                    pick={{
                      on: beside.id === g.id,
                      onPick: () => {
                        setPickedId(g.id);
                        setDescribing(null);
                        step.enter();
                      },
                    }}
                  />
                );
              })}
            </div>
            <p className="px-aside">
              What a group is
              <InfoTip label="groups">{GROUPS_INFO}</InfoTip>
            </p>
          </div>
          <GroupDetail
            key={beside.id}
            g={beside}
            p={p}
            onEdit={() => setEditing(beside)}
            editing={describing === beside.id}
            setEditing={(on) => setDescribing(on ? beside.id : null)}
            onRemoved={step.leave}
          />
        </div>
      </>
    );
  }

  return (
    <>
      <PlacesNote p={p} what="groups" />
      {/* With groups: how many, and New group. Without, the box below says it all (the
          bar alone showed a lone "i" over it, and two blue buttons for one thing). */}
      {p.groups.length > 0 && (
        <div className="ux-listbar">
          <p className="grow flex items-center gap-1.5 text-[13.5px] font-semibold text-ink-mute">
            {`${spacedN(p.groups.length)} ${p.groups.length === 1 ? "group" : "groups"}`}
            <InfoTip label="groups">{GROUPS_INFO}</InfoTip>
          </p>
          <Button variant="solid" onClick={() => setEditing("new")} title="Or press Ctrl+V anywhere here: a new group starts with what you copied">
            <Icon.plus className="h-4 w-4" />
            New group
          </Button>
        </div>
      )}

      {!p.ready ? null : p.groups.length === 0 ? (
        <div className="ux-addbox items-start">
          <p className="flex items-center gap-1.5 px-1 text-[15px] font-bold text-ink">
            No groups yet
            <InfoTip label="groups">{GROUPS_INFO}</InfoTip>
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="solid" onClick={pasteNew} title="Ctrl+V anywhere here works too, and so does dropping a file">
              <Icon.copy className="h-4 w-4" />
              Paste proxies
            </Button>
            <Button onClick={() => setEditing("new")} title="An empty group: name it, then add its proxies">
              <Icon.plus className="h-4 w-4" />
              New group
            </Button>
            {/* A phone has nothing to drop a file from. */}
            {!isMobile() && <span className="text-[13px] font-semibold text-ink-soft">or drop a file here</span>}
          </div>
        </div>
      ) : (
        <div className="ux-places" role="list" aria-label="Your groups">
          {p.groups.map((g) => {
            if (confirming === g.id) {
              return (
                <div key={g.id} role="listitem" className="ux-place is-confirm">
                  <div className="line">
                    <div className="main">
                      <span className="lead">
                        <Icon.trash />
                      </span>
                      <span className="text">
                        <span className="name">Remove &ldquo;{g.name}&rdquo;?</span>
                        <span className="sub">
                          {spacedN(g.size)} {g.size === 1 ? "proxy" : "proxies"}, removed from {thisDevice()} only
                        </span>
                      </span>
                    </div>
                    <Button size="sm" variant="text" onClick={() => setConfirming(null)}>
                      Keep it
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setConfirming(null);
                        p.onForgetGroup(g);
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              );
            }
            const place: Place = { kind: "group", id: g.id };
            return (
              <PlaceRow
                key={g.id}
                lead={<Icon.layers />}
                name={g.name}
                sub={`${groupWords(g)}${g.uses > 0 ? ` · used ${formatAgo(p.now - g.lastUsedAt)}` : ""}${g.note ? ` · ${firstLine(g.note)}` : ""}`}
                tag={expiryTag(g.expires)}
                tooltip={g.note || undefined}
                below={
                  describing === g.id ? (
                    <DetailsEditor
                      name={g.name}
                      expires={g.expires}
                      note={g.note}
                      nameHint={g.name}
                      keepsName
                      onSave={(d) => p.onDescribeGroup(g.id, d)}
                      onDone={() => setDescribing(null)}
                    />
                  ) : undefined
                }
                state={rowState(place, p)}
                stopped={rowStopped(place, p)}
                running={p.running}
                busy={p.busy}
                problem={rowProblem(place, p)}
                onConnect={() => p.onConnect(place)}
                expand={{
                  open: opened === g.id,
                  onToggle: () => setOpened((o) => (o === g.id ? null : g.id)),
                  label: opened === g.id ? "Hide its proxies" : `Pick one of its ${spacedN(g.size)} proxies`,
                }}
                menu={[
                  { label: "Edit", onClick: () => setEditing(g) },
                  { label: "Name, expiry and note", onClick: () => setDescribing(g.id) },
                  { label: "Check every proxy", onClick: () => p.onCheckGroup(g) },
                  { label: `Remove from ${thisDevice()}`, onClick: () => setConfirming(g.id), danger: true },
                ]}
              >
                <GroupMembers g={g} p={p} />
              </PlaceRow>
            );
          })}
        </div>
      )}
    </>
  );
}

export function GroupEditor({
  group,
  draft,
  defaultName,
  onCancel,
  onSave,
  onCheck,
}: {
  /** The group being edited; null for a new one. */
  group: GroupView | null;
  /** Text pasted or dropped on the page: added to the group's lines. */
  draft: { text: string; at: number } | null;
  /** The name a group saved without one gets. */
  defaultName: string;
  onCancel: () => void;
  /** Rejects with the words to show; the editor stays open then. */
  onSave: (g: GroupInput, connect: boolean) => Promise<void>;
  onCheck: (lines: string[]) => void;
}) {
  // A phone's Back leaves the editor, as Cancel does.
  useBack(true, onCancel);
  const [name, setName] = useState(group?.name ?? "");
  const [text, setText] = useState("");
  /* A group's lines come from the app when its editor opens: the window
     keeps none, and this is the person asking to see them. Anything pasted
     meanwhile goes after them. Until they are in, nothing can be saved, so a
     group is never saved without the lines it had. */
  const groupId = group?.id;
  const [loaded, setLoaded] = useState(!groupId);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!groupId) return;
    let live = true;
    void placesGroupLines(groupId)
      .then((kept) => {
        if (!live) return;
        const had = kept.join("\n");
        setText((typed) => (typed.trim() ? `${had}\n${typed}` : had));
        setLoaded(true);
      })
      .catch((e: unknown) => {
        if (live) setProblem(`Its proxies could not be read: ${String(e)}`);
      });
    return () => {
      live = false;
    };
  }, [groupId]);
  // Each paste is added once, even when React runs this effect twice.
  const takenAt = useRef<number | null>(null);
  useEffect(() => {
    if (!draft || takenAt.current === draft.at) return;
    takenAt.current = draft.at;
    const more = draft.text.trim();
    if (more) setText((prev) => (prev.trim() ? `${prev.replace(/\s*$/, "")}\n${more}` : more));
  }, [draft]);
  const [rule, setRule] = useState<Rule>(group?.rule ?? DEFAULT_ROTATION);
  const [everyN, setEveryN] = useState(String(group?.n ?? 10));
  const [saving, setSaving] = useState(false);
  const lines = listLines(text);
  const tooMany = lines.length > MAX_GROUP_LINES;
  // Read by the engine's parser up to a size where that stays instant; past it
  // the app reads them when saving and leaves out what it cannot read.
  const validate = lines.length <= 5000;
  const { read, done } = useReadable(lines, validate);
  const badAt = validate ? lines.flatMap((l, i) => (typeof read.get(l) === "string" ? [i + 1] : [])) : [];
  const good = validate && done ? lines.filter((l) => read.get(l) === true) : lines;
  const canSave = loaded && !saving && good.length > 0 && !(validate && !done);

  const build = (): GroupInput => ({
    id: groupId,
    name: name.trim() || (group?.name ?? defaultName),
    lines: good,
    rule,
    n: takesN(rule) ? Math.max(1, parseInt(everyN, 10) || 10) : undefined,
  });
  const save = async (connect: boolean) => {
    setSaving(true);
    setProblem(null);
    try {
      await onSave(build(), connect);
    } catch (e) {
      setProblem(capitalized(String(e)));
    } finally {
      setSaving(false);
    }
  };
  const add = (more: string) => setText((prev) => (prev.trim() ? `${prev.replace(/\s*$/, "")}\n${more}` : more));
  const pasteClipboard = () =>
    void navigator.clipboard
      .readText()
      .then((t) => t.trim() && add(t))
      .catch(() => {});
  const loadFile = () => void importProxyFile().then((t) => t && add(t));
  const empty = loaded && !text.trim();

  return (
    <div className="ux-groupedit flex flex-col gap-4">
      <BlockTitle
        name={group ? `Edit "${group.name}"` : "New group"}
        value={
          !loaded
            ? "reading its proxies"
            : empty
              ? undefined
              : !validate || done
                ? `${spacedN(good.length)} ${good.length === 1 ? "proxy" : "proxies"}${badAt.length ? ` · ${spacedN(badAt.length)} unreadable` : ""}`
                : `reading ${spacedN(lines.length)} lines`
        }
      />
      {/* Empty, the box is where the proxies come in: the two ways as buttons,
          and the words for the rest. Typing works too: a click on the box
          goes to it. */}
      <div className="relative min-h-[200px]">
        <TextArea value={text} onChange={setText} placeholder={empty ? "" : "One proxy per line"} label="Proxies in the group" />
        {empty && (
          <div className="ux-listpaste">
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="solid" onClick={pasteClipboard}>
                <Icon.copy className="h-4 w-4" />
                Paste from clipboard
              </Button>
              <Button onClick={loadFile}>
                <Icon.file className="h-4 w-4" />
                Load a file
              </Button>
            </div>
            <p>One proxy per line, any format</p>
          </div>
        )}
      </div>
      {!empty && (
        <Input value={name} onChange={setName} placeholder={`Name it, or it is "${group?.name ?? defaultName}"`} label="Group name" />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!empty && (
          <>
            <Button size="sm" onClick={pasteClipboard}>
              <Icon.copy className="h-4 w-4" />
              Paste more
            </Button>
            <Button size="sm" onClick={loadFile}>
              <Icon.file className="h-4 w-4" />
              Load a file
            </Button>
          </>
        )}
        {badAt.length > 0 && (
          <span className="text-[13px] font-semibold text-warn">
            {badAt.length === 1 ? `Line ${badAt[0]} is not a proxy` : `Lines ${badAt.slice(0, 4).join(", ")}${badAt.length > 4 ? " …" : ""} are not proxies`}: left out when you save.
          </span>
        )}
        {tooMany && (
          <span className="text-[13px] font-semibold text-warn">
            Only the first {spacedN(MAX_GROUP_LINES)} are kept on {thisDevice()}.
          </span>
        )}
      </div>
      {/* How to move through it: asked once there is something to move
          through, with the usual answer already picked. */}
      {!empty && (
        <div className="flex flex-col gap-2">
          <BlockTitle
            name="Switch proxies"
            info={
              <>
                <dl>
                  {ROTATION_RULES.map(([r, ruleName]) => (
                    <div key={r} className="contents">
                      <dt>{ruleName}</dt>
                      <dd>{ROTATION_HINT[r]}</dd>
                    </div>
                  ))}
                </dl>
                <p>A proxy that stops answering is skipped for a while.</p>
              </>
            }
          />
          <div className="flex flex-wrap items-center gap-3">
            <ButtonGroup size="sm" options={ROTATION_RULES} value={rule} onChange={setRule} />
            {rule === "every_n" && <Input value={everyN} onChange={setEveryN} type="number" min={1} max={100000} width="short" mono label="Connections per proxy" />}
            {rule === "every_minutes" && <Input value={everyN} onChange={setEveryN} type="number" min={1} max={10080} width="short" mono label="Minutes per proxy" />}
          </div>
        </div>
      )}
      {problem && <p className="px-1 text-[13px] font-semibold text-danger">{problem}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {/* With nothing in the box there is nothing to save or check: the ways in are the buttons. */}
        {!empty && (
          <>
            <Button variant="solid" disabled={!canSave} onClick={() => void save(true)} title="Save the group and connect through it now">
              <Icon.connect className="h-4 w-4" />
              Save and connect
            </Button>
            <Button disabled={!canSave} onClick={() => void save(false)}>
              {group ? "Save changes" : "Save"}
            </Button>
          </>
        )}
        <Button variant="text" onClick={onCancel}>
          Cancel
        </Button>
        {!empty && (
          <span className="ml-auto">
            <Button variant="text" size="sm" disabled={good.length === 0} onClick={() => onCheck(good)} title="Check every proxy in the Checker first">
              <Icon.listCheck className="h-4 w-4" />
              Check them first
            </Button>
          </span>
        )}
      </div>
    </div>
  );
}

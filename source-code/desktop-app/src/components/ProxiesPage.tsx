import { useEffect, useLayoutEffect, useRef, useState, type JSX } from "react";
import { DEFAULT_ROTATION, spacedN } from "../lib/connect";
import { type GroupView, nextGroupName } from "../lib/places";
import { askProxies } from "../lib/proxiesAsk";
import { slideIn } from "../lib/motion";
import { ROUND, offered, usePick } from "../lib/picks";
import { isMobile } from "../lib/tauri";
import Destinations, { GroupEditor } from "./connect/Destinations";
import ProxiesLooks from "./ProxiesLooks";
import ProxiesTable from "./ProxiesTable";
import GroupPage, { NewGroup } from "./GroupPage";
import { useConnection, WhileShown, type ProxiesPane } from "./connect/connection";
import { Icon } from "./ui";

/* Proxies: every place to connect through, in two parts: My proxies and Groups. The places are the same list the
   Dashboard shows (Destinations.tsx), fed by the connection above both pages (connect/connection.tsx). App.tsx
   keeps this page alive behind the others, where it stands still (WhileShown). The checker is a page of its own
   (CheckerPage.tsx).

   Its looks (lib/picks.ts, "proxies"): A to D the two parts as cards at the page's head over one list; E and F the
   same proxies as cards and as a table (ProxiesLooks.tsx, preview only); G the parts as the page's own title, and
   the list beside everything about the one picked (Destinations.tsx `split`, PlaceDetail.tsx). A new part comes in
   from its side (lib/motion.ts). */

const PANES: readonly { id: ProxiesPane; name: string; icon: (p: { className?: string }) => JSX.Element }[] = [
  { id: "proxies", name: "My proxies", icon: Icon.key },
  { id: "groups", name: "Groups", icon: Icon.layers },
];

/** The head's right on My proxies: Add opens the box, Paste what I copied takes the clipboard
    straight to its test (Destinations.tsx listens, lib/proxiesAsk.ts). */
function PageActions() {
  return (
    <div className={ROUND ? "ux-pageactions ux-pageactions-today" : "ux-pageactions"}>
      <button type="button" className="ux-add-way" onClick={() => askProxies("add")} title="Type or paste them, or drop a file">
        <Icon.plus />
        Add
      </button>
      <button type="button" className="ux-add-way is-main" onClick={() => askProxies("paste")} title="What you copied: one proxy or a whole list">
        <Icon.clipboard />
        Paste what I copied
      </button>
    </div>
  );
}

/** G: the parts are the page's title, large words with how many each holds; on the right what adds to the part
    shown, the paste first and the one blue button last. */
function SplitHead({ pane, setPane, count }: { pane: ProxiesPane; setPane: (p: ProxiesPane) => void; count: (p: ProxiesPane) => number }) {
  const groups = pane === "groups";
  return (
    <div className="px-head">
      <nav className="px-tabs" aria-label="Proxies">
        {PANES.map((p) => (
          <button key={p.id} type="button" aria-current={pane === p.id ? "page" : undefined} onClick={() => setPane(p.id)}>
            {p.name}
            {count(p.id) > 0 && <span className="num">{spacedN(count(p.id))}</span>}
          </button>
        ))}
      </nav>
      <div className="px-acts">
        <button type="button" className="px-word is-strong" onClick={() => askProxies(groups ? "paste-group" : "paste")} title="What you copied: one proxy or a whole list">
          <Icon.clipboard />
          Paste what I copied
        </button>
        <button type="button" className="px-add" onClick={() => askProxies(groups ? "group" : "add")} title={groups ? "Several proxies behind one click" : "Type or paste them, or drop a file"}>
          {groups ? "New group" : "Add proxies"}
        </button>
      </div>
    </div>
  );
}

/** B, C and D: Paste what I copied first, then the one big blue button, words only. */
function PageActionsNew() {
  return (
    <div className="ux-pageactions ux-pageactions-new">
      <button type="button" className="ux-add-way" onClick={() => askProxies("paste")} title="What you copied: one proxy or a whole list">
        <Icon.clipboard />
        Paste what I copied
      </button>
      <button type="button" className="ux-add-big" onClick={() => askProxies("add")} title="Type or paste them, or drop a file">
        Add proxies
      </button>
    </div>
  );
}

export default function ProxiesPage({ active }: { active: boolean }) {
  return (
    <WhileShown active={active}>
      <Page active={active} />
    </WhileShown>
  );
}

/** H's group tab (every group a tab of its own along the top, 2026-12-26): the group's page as My proxies is laid out
    (GroupPage.tsx, 2026-12-27), and its editor (its proxies and how it moves through them) in place on Edit. */
function GroupTab({ g, onGone }: { g: GroupView; onGone: () => void }) {
  const { destinations: d } = useConnection();
  const [editing, setEditing] = useState(false);
  if (editing)
    return (
      <GroupEditor
        group={g}
        draft={null}
        defaultName={g.name}
        onCancel={() => setEditing(false)}
        onSave={async (input, connect) => {
          await d.onSaveGroup(input, connect);
          setEditing(false);
        }}
        onCheck={d.onCheckLines}
      />
    );
  return (
    <div className="pt-group">
      <GroupPage g={g} onEdit={() => setEditing(true)} onGone={onGone} />
    </div>
  );
}

function Page({ active }: { active: boolean }) {
  const { destinations, pane, setPane, drag } = useConnection();
  const phone = isMobile();
  const look = usePick("proxies");
  const split = look === "G";
  // H: E's cards and F's table in one (ProxiesTable.tsx); along the top My proxies and every group as a tab of its own.
  const hub = look === "H";
  const groups = destinations.groups;
  const [tab, setTab] = useState<string>(pane === "groups" ? (groups[0]?.id ?? "new") : "all");
  const pick = (t: string) => {
    setTab(t);
    setPane(t === "all" ? "proxies" : "groups");
  };
  // The tab and the connection's part agree: a flow that opens My proxies (adding) or Groups (a group just made) moves it.
  useEffect(() => {
    if (!hub) return;
    if (pane === "proxies" && tab !== "all") setTab("all");
    if (pane === "groups" && tab === "all") setTab(groups[0]?.id ?? "new");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hub, pane]);
  // A group made here opens as its tab; a group removed leaves for My proxies.
  const waitingNew = useRef<number | null>(null);
  useEffect(() => {
    if (!hub) return;
    if (waitingNew.current !== null && groups.length > waitingNew.current) {
      waitingNew.current = null;
      setTab(groups[0].id);
      return;
    }
    if (tab !== "all" && tab !== "new" && !groups.some((g) => g.id === tab)) pick("all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hub, groups, tab]);
  // Lines dropped on the page as a group: the new group's editor, with them in it.
  const [draft, setDraft] = useState<{ text: string; at: number } | null>(null);
  useEffect(() => {
    if (!hub || !destinations.incoming) return;
    setDraft(destinations.incoming);
    pick("new");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hub, destinations.incoming]);
  const shownGroup = groups.find((g) => g.id === tab);
  const actions = pane === "proxies";
  const count = (id: ProxiesPane) => (id === "groups" ? destinations.groups.length : destinations.proxies.length);
  /** What a card says it holds. */
  const holds = (id: ProxiesPane) => (count(id) ? `${spacedN(count(id))} saved` : "None yet");

  // A computer: a new part comes in from its card's side, while this page is showing.
  const body = useRef<HTMLDivElement>(null);
  const shown = useRef({ pane, active });
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { pane, active };
    if (phone || before.pane === pane || !before.active || !active) return;
    const at = (id: ProxiesPane) => PANES.findIndex((p) => p.id === id);
    slideIn(body.current, at(pane) > at(before.pane) ? "right" : "left");
  }, [pane, active, phone]);

  return (
    <div className="ux-proxiespage relative flex h-full flex-col" data-pane={pane} onDragOver={drag.onDragOver} onDragLeave={drag.onDragLeave} onDrop={drag.onDrop}>
      <div className="ux-page ux-page--head mx-auto w-full max-w-[1180px] px-6 pt-4 max-sm:px-3">
        {hub ? (
          <div className="pt-head">
            <div className="pt-tabs" role="tablist" aria-label="Your proxies and your groups">
              {/* How many each holds beside its name (2026-12-30), set apart in a hairline box so it never reads as part of
                  the name, as a bare number did. */}
              <button type="button" role="tab" aria-selected={tab === "all"} onClick={() => pick("all")}>
                My proxies
                <span className="pt-tab-n num" aria-label={`${destinations.proxies.length} proxies`}>
                  {spacedN(destinations.proxies.length)}
                </span>
              </button>
              {groups.map((g) => (
                <button key={g.id} type="button" role="tab" aria-selected={tab === g.id} onClick={() => pick(g.id)} title={g.name}>
                  <span className="pt-tab-name">{g.name}</span>
                  <span className="pt-tab-n num" aria-label={`${g.size} proxies`}>
                    {spacedN(g.size)}
                  </span>
                </button>
              ))}
              <button type="button" role="tab" aria-selected={tab === "new"} className="pt-tab-new" onClick={() => pick("new")} aria-label="New group" title="New group">
                <Icon.plus className="pt-tab-mark" />
                New group
              </button>
            </div>
            <PageActionsNew />
          </div>
        ) : split ? (
          <SplitHead pane={pane} setPane={setPane} count={count} />
        ) : (
          <div className="ux-pagehead">
            <nav className="ux-panecards" aria-label="Proxies">
              {PANES.map((p) => (
                <button key={p.id} type="button" aria-current={pane === p.id ? "page" : undefined} onClick={() => setPane(p.id)}>
                  <p.icon className="icon" />
                  <span className="words">
                    <b>{p.name}</b>
                    <span className="num">{holds(p.id)}</span>
                  </span>
                </button>
              ))}
            </nav>
            {actions && <PageActions />}
            {actions && ROUND && <PageActionsNew />}
          </div>
        )}
        {ROUND && active && offered("proxies") && (
          <div data-vs-section="proxies" data-vs-label="Proxies page" data-vs-quiet>
            {/* B, C and D changed under one percent of the page (the order of two buttons, a line per row), so they left
                the panel on 2026-12-19; what is left of them goes with the round. */}
            <span data-vs-variant="A" data-vs-name="Today" data-vs-shown />
            <span data-vs-variant="E" data-vs-name="Your proxies as cards" />
            <span data-vs-variant="F" data-vs-name="A table" />
            <span data-vs-variant="G" data-vs-name="A list, and all about one" />
            <span data-vs-variant="H" data-vs-name="E and F in one: table or cards, your columns" />
          </div>
        )}
      </div>

      <div ref={body} className="min-h-0 flex-1">
        <div className="h-full overflow-y-auto overflow-x-hidden">
          <div className="ux-page ux-page--body mx-auto max-w-[1180px] px-6 pb-8 pt-5 max-sm:px-3">
            {hub && tab === "new" && draft ? (
              // Lines dropped on the page as a group: the editor, with them in it.
              <GroupEditor
                group={null}
                draft={draft}
                defaultName={nextGroupName(groups)}
                onCancel={() => {
                  setDraft(null);
                  pick(groups[0]?.id ?? "all");
                }}
                onSave={async (input, connect) => {
                  waitingNew.current = groups.length;
                  await destinations.onSaveGroup(input, connect);
                  setDraft(null);
                }}
                onCheck={destinations.onCheckLines}
              />
            ) : hub && tab === "new" ? (
              // New group (2026-12-27): a name is all it needs; its proxies come on its page, now or later.
              <NewGroup
                onCancel={() => pick(groups[0]?.id ?? "all")}
                onCreate={async (name) => {
                  waitingNew.current = groups.length;
                  await destinations.onSaveGroup({ name, lines: [], rule: DEFAULT_ROTATION });
                }}
              />
            ) : hub && shownGroup ? (
              <GroupTab key={shownGroup.id} g={shownGroup} onGone={() => pick("all")} />
            ) : (
              <>
                <Destinations {...destinations} hideHeader split={split} dragging={drag.active} />
                {ROUND && pane === "proxies" && (look === "E" || look === "F") && <ProxiesLooks />}
                {hub && pane === "proxies" && <ProxiesTable onGroupMade={(id) => pick(id)} />}
              </>
            )}
          </div>
        </div>
      </div>

      {/* My proxies opens Add and its file side shows where the file goes (2026-10-22); the
          other parts keep the page's own word for it. */}
      {drag.active && pane !== "proxies" && (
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

import { useEffect, useMemo, useState, type JSX } from "react";
import { usePick } from "../lib/picks";
import type { Settings } from "../lib/settings";
import { isMobile } from "../lib/tauri";
import CheckerConsole from "./checker/CheckerConsole";
import { useConnection } from "./connect/connection";
import History from "./History";
import { pushPage, usePhoneSub } from "./phone/PhoneShell";
import { CHECKING_PARTS, CheckingRows, type CheckingPart } from "./Settings";
import { Icon, cx } from "./ui";

/* The Checker: a page of its own again since 2026-10-12, beside Proxies in the
   title bar: the proxies and the checker are two pages. From 2026-09-30
   it was the fourth part of the Proxies page. Its History is inside it (the
   button beside the box). App.tsx keeps this page alive behind the others, so a
   run goes on while you look at your proxies, and "Check them" anywhere in the
   app (a group, a pasted list) lands here with the lines in the box
   (connection.tsx checkLines). On a phone it is a tab along the bottom and its
   History a step deeper, with the way back in the top bar. */

type CheckerTab = "check" | "settings" | "history";

/** Each part of the Checker's settings, by its mark in the list on the left. */
const PART_MARK: Record<CheckingPart, (p: { className?: string }) => JSX.Element> = {
  speed: Icon.clock,
  protocols: Icon.route,
  where: Icon.shield,
  extra: Icon.plus,
};

/** L's one bar along the top (2026-12-27), as Use with AI's: each a mark over its word, the one shown underlined in our
    blue, a hairline under them all. */
function CheckerNav({ tab, onTab }: { tab: CheckerTab; onTab: (t: CheckerTab) => void }) {
  const items = [
    ["check", "Check", Icon.listCheck],
    ["settings", "Settings", Icon.settings],
    ["history", "History", Icon.clock],
  ] as const;
  return (
    <nav className="ckr-nav" role="tablist" aria-label="The Checker">
      {items.map(([id, name, Mark]) => (
        <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => onTab(id)}>
          <Mark />
          <span>{name}</span>
        </button>
      ))}
    </nav>
  );
}

export default function CheckerPage({
  settings,
  onSettings,
  onOpenSettings,
  active,
}: {
  settings: Settings;
  /** Changes the settings from the Checker itself (the design round of 2026-12-15, CheckerConsole.tsx). */
  onSettings?: (patch: Partial<Settings>) => void;
  /** Opens the Settings page (the round's "Change", CheckerConsole.tsx). */
  onOpenSettings?: () => void;
  active: boolean;
}) {
  const { checkSeed, connectThrough, saveAsGroup, keepLines, open, destinations } = useConnection();
  // The names given in My proxies, by host:port: a checked proxy you named shows its name first.
  const names = useMemo(
    () => new Map(destinations.proxies.filter((p) => p.name).map((p) => [p.address, p.name as string])),
    [destinations.proxies],
  );
  const [history, setHistory] = useState(false);
  const phone = isMobile();
  // L (2026-12-27): one bar along the top as Use with AI's, Check, Settings and History; the box keeps running behind
  // the other two. Settings holds the rows of Settings, Checking (one setting, two places).
  const barred = !phone && usePick("checker") === "L";
  const [tab, setTab] = useState<CheckerTab>("check");
  // Its Settings in parts, one shown at a time from a list on the left (2026-12-27: no scrolling through them all).
  const [part, setPart] = useState<CheckingPart>("speed");
  // Coming back to the Checker opens the box, as its tab always did.
  useEffect(() => {
    if (!active) return;
    setHistory(false);
    setTab("check");
  }, [active]);
  const showHistory = barred ? tab === "history" : history;
  const showSettings = barred && tab === "settings";
  usePhoneSub(active && history ? { title: "History", back: () => setHistory(false) } : null);

  return (
    // The room above it matches Proxies': the title bar's tabs hang into the page's top.
    <div className={cx("ux-checkerpage relative flex h-full flex-col", !phone && "pt-4")}>
      {barred && (
        <div className="ux-page mx-auto w-full max-w-[1180px] px-6 max-sm:px-3">
          <CheckerNav tab={tab} onTab={setTab} />
        </div>
      )}
      {/* Alive behind History and the other pages: a check keeps running. */}
      <div className={cx(showHistory || showSettings ? "hidden" : "min-h-0 flex-1")}>
        <CheckerConsole
          active={active && !showHistory && !showSettings}
          settings={settings}
          onSettings={onSettings}
          onOpenSettings={onOpenSettings}
          onConnect={connectThrough}
          onSaveGroup={saveAsGroup}
          onKeep={keepLines}
          onOpenList={() => open("proxies")}
          seed={checkSeed}
          onHistory={() => (barred ? setTab("history") : phone ? pushPage(() => setHistory(true)) : setHistory(true))}
          names={names}
        />
      </div>
      {/* On a phone the way back is the top bar's arrow and Back. */}
      {showSettings && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="ux-page mx-auto max-w-[1180px] px-6 pb-8 pt-2 max-sm:px-3">
            <div className="ux-settings ckr-setgrid">
              <nav className="ux-setnav ckr-setnav" aria-label="How it checks">
                {CHECKING_PARTS.map((p) => {
                  const Mark = PART_MARK[p.id];
                  return (
                    <button key={p.id} type="button" aria-current={part === p.id ? "page" : undefined} onClick={() => setPart(p.id)}>
                      <Mark />
                      {p.name}
                    </button>
                  );
                })}
              </nav>
              <section className="ckr-settings ux-setpane" aria-label={CHECKING_PARTS.find((p) => p.id === part)?.name}>
                <CheckingRows part={part} settings={settings} update={(patch) => onSettings?.(patch)} />
                <p className="ckr-settings-also">The same as in Settings, under Checking.</p>
              </section>
            </div>
          </div>
        </div>
      )}
      {showHistory && (
        <div className="min-h-0 flex-1">
          <History onBack={phone || barred ? undefined : () => setHistory(false)} />
        </div>
      )}
    </div>
  );
}

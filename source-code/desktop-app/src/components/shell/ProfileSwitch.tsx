import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { spacedN } from "../../lib/connect";
import { useConnection } from "../connect/connection";
import { Icon } from "../ui";

/* The profile in use and a press to change it (lib/profiles.ts; the round's part "profiles", since 2026-12-22):

     B  above the connection card, on its own row
     C  inside the connection card, its top line
        and in a phone-wide window at the top of the Dashboard, where the sidebar is a bar along the foot

   The menu lists every profile with how many proxies it holds; a press puts one in use. Under it, New profile and Edit
   profiles, both into the list in Settings, where each profile has its own name, Use and Remove (2026-12-26, round 2:
   a Rename in the menu worked only on the profile in use, and read as broken). Styles: styles/sidenav.css,
   "Profiles". */

/** The round's marker: the switch is in the sidebar on every page, so its row is in the panel on every page. */
export const ProfileMarker = memo(function ProfileMarker() {
  return (
    <div data-vs-section="profiles" data-vs-label="Profiles" data-vs-quiet>
      <span data-vs-variant="A" data-vs-name="None, as today" data-vs-shown />
      <span data-vs-variant="B" data-vs-name="Above the connection card" />
      <span data-vs-variant="C" data-vs-name="In the connection card" />
    </div>
  );
});

const proxiesWord = (n: number) => (n === 1 ? "1 proxy" : `${spacedN(n)} proxies`);

/** What a switch of profile does to a connection that runs (2026-12-27: never a disconnect without a word first): the
    connection moves to the new profile's own proxy, or stops when it has none. The menu and Settings' list ask with it. */
export const switchWords = (name: string, holds: number): string =>
  holds > 0 ? `You stay connected, through ${name}'s own proxies.` : `${name} has no proxies yet, so you will be disconnected.`;
/** The menu's width, and how far it stays from the window's edge. */
const WIDE = 280;
const EDGE = 10;

export default function ProfileSwitch({ where }: { where: "top" | "card" | "page" }) {
  const { profiles: pf, card } = useConnection();
  const [open, setOpen] = useState(false);
  // Connected, a press on another profile asks first (the profile's id while it asks).
  const [asking, setAsking] = useState<string | null>(null);
  const connected = card.phase !== "off";
  const [at, setAt] = useState<{ top: number; left: number; width: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const active = pf.list.find((p) => p.id === pf.active) ?? pf.list[0];

  const close = () => {
    setOpen(false);
    setAsking(null);
  };
  // The menu hangs under the button, inside the window: the sidebar is too narrow to hold it.
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const width = Math.max(WIDE, r.width);
    setAt({ top: r.bottom + 6, left: Math.max(EDGE, Math.min(r.left, window.innerWidth - width - EDGE)), width });
  }, [open]);
  // A press beside it or Escape closes it; Escape stops there.
  const closeNow = useRef(close);
  closeNow.current = close;
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!root.current?.contains(t) && !menu.current?.contains(t)) closeNow.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      closeNow.current();
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);

  if (!pf.on) return null;
  const count = (id: string) => pf.counts[id] ?? 0;

  return (
    <div ref={root} className="pf" data-where={where} data-open={open || undefined}>
      <button
        ref={button}
        type="button"
        className="pf-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        title="Your profiles: each has its own proxies and its own While connected"
      >
        <span className="pf-word">Profile</span>
        <b>{active.name}</b>
        <Icon.chevronDown />
      </button>
      {/* The menu is put over everything (document.body): a card it hangs from must never cut it or cover it. */}
      {open &&
        at &&
        createPortal(
        <div ref={menu} className="pf-menu rise-in" role="menu" aria-label="Profiles" style={{ top: at.top, left: at.left, width: at.width }}>
          {asking && (
            <div className="pf-ask" role="alertdialog" aria-label="Switch profile">
              <b>Switch to {pf.list.find((p) => p.id === asking)?.name}?</b>
              <p>{switchWords(pf.list.find((p) => p.id === asking)?.name ?? "It", count(asking))}</p>
              <span className="pf-ask-do">
                <button
                  type="button"
                  className="pf-ask-btn is-main"
                  onClick={() => {
                    pf.use(asking);
                    close();
                  }}
                >
                  Switch
                </button>
                <button type="button" className="pf-ask-btn" onClick={() => setAsking(null)}>
                  Cancel
                </button>
              </span>
            </div>
          )}
          {!asking && pf.list.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitemradio"
              aria-checked={p.id === active.id}
              className="pf-item"
              onClick={() => {
                if (p.id === active.id) return close();
                if (connected) return setAsking(p.id);
                pf.use(p.id);
                close();
              }}
            >
              <b>{p.name}</b>
              <span className="num">{proxiesWord(count(p.id))}</span>
              {p.id === active.id && <Icon.check />}
            </button>
          ))}
          {!asking && <div className="pf-do">
            <button
              type="button"
              className="pf-new"
              onClick={() => {
                close();
                pf.edit(true);
              }}
            >
              <Icon.plus />
              New profile
            </button>
            <button
              type="button"
              className="pf-quiet"
              onClick={() => {
                close();
                pf.edit();
              }}
            >
              Edit profiles
            </button>
          </div>}
        </div>,
          document.body,
        )}
    </div>
  );
}

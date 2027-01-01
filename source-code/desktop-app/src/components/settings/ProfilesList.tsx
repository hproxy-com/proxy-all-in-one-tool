import { useEffect, useRef, useState } from "react";
import { switchWords } from "../shell/ProfileSwitch";
import { useAccount } from "../../lib/account";
import { spacedN } from "../../lib/connect";
import type { Profile } from "../../lib/profiles";
import { useConnection } from "../connect/connection";
import { Icon } from "../ui";

/* Settings, Profiles (2026-12-26; rebuilt the same night to read as a product): one card per profile with its name,
   how many proxies it holds and what its own While connected does, in words; Use, Rename and Remove as real buttons;
   New profile a small form of its own, Create profile or Cancel, and the profile in use stays in use. The profile
   menu's New profile and Edit profiles lead here (shell/ProfileSwitch.tsx, lib/settingsNav.ts: `focus` "new" opens
   the form). Styles: styles/settings.css, "Profiles". */

const proxiesWord = (n: number) => (n === 1 ? "1 proxy" : `${spacedN(n)} proxies`);

/** What a profile's own part of the settings does, in a few words each. */
function whatItDoes(p: Profile): string[] {
  const s = p.settings;
  const sites = (s.routeSites ?? "").split(/\s+/).filter(Boolean).length;
  return [
    s.killSwitch === false ? "Kill switch off" : "Kill switch on",
    s.wholeComputer === false ? "Only apps you set" : "Every app",
    s.routeMode === "only" ? `Only ${sites === 1 ? "1 site" : `${sites} sites`}` : s.routeMode === "except" ? `All but ${sites === 1 ? "1 site" : `${sites} sites`}` : "All sites",
    ...(s.matchTimeZone ? ["Time zone matched"] : []),
  ];
}

/** A name typed for a profile: kept on Enter, dropped on Escape. */
function NameForm({ start, action, onDone, onCancel }: { start: string; action: string; onDone: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(start);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const ok = name.trim().length > 0;
  return (
    <form
      className="pfc-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onDone(name.trim());
      }}
    >
      <input
        ref={field}
        className="pfc-field"
        value={name}
        maxLength={40}
        placeholder="Business"
        aria-label="Profile name"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      <span className="pfc-do">
        <button type="submit" className="pfc-btn is-main" disabled={!ok}>
          {action}
        </button>
        <button type="button" className="pfc-btn" onClick={onCancel}>
          Cancel
        </button>
      </span>
    </form>
  );
}

export default function ProfilesList({ focus }: { focus: string | null }) {
  const { profiles: pf, card } = useConnection();
  // Connected, Use asks first: the connection moves to that profile's proxies, or stops (2026-12-27).
  const [switching, setSwitching] = useState<string | null>(null);
  const signedIn = useAccount().signedIn;
  const [making, setMaking] = useState(focus === "new");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  useEffect(() => {
    if (focus === "new") setMaking(true);
  }, [focus]);
  const count = (id: string) => pf.counts[id] ?? 0;
  const full = pf.list.length >= 20;

  return (
    <div className="pfc">
      {making ? (
        <div className="pfc-new">
          <b>Name the new profile</b>
          <p>It starts with no proxies and with today&rsquo;s While connected. The one in use stays in use.</p>
          <NameForm
            start=""
            action="Create profile"
            onDone={(name) => {
              pf.add(name);
              setMaking(false);
            }}
            onCancel={() => setMaking(false)}
          />
        </div>
      ) : (
        <button type="button" className="pfc-btn is-main pfc-make" onClick={() => setMaking(true)} disabled={full}>
          <Icon.plus />
          New profile
        </button>
      )}

      <ul className="pfc-list">
        {pf.list.map((p) => {
          const inUse = p.id === pf.active;
          const heir = pf.list.find((x) => x.id !== p.id);
          return (
            <li key={p.id} className="pfc-card" data-in-use={inUse || undefined}>
              <div className="pfc-top">
                {renaming === p.id ? (
                  <NameForm
                    start={p.name}
                    action="Save"
                    onDone={(name) => {
                      pf.rename(p.id, name);
                      setRenaming(null);
                    }}
                    onCancel={() => setRenaming(null)}
                  />
                ) : (
                  <>
                    <b className="pfc-name">{p.name}</b>
                    {inUse && (
                      <span className="pfc-on">
                        <Icon.check />
                        In use
                      </span>
                    )}
                  </>
                )}
              </div>
              <p className="pfc-count num">{proxiesWord(count(p.id))}</p>
              <ul className="pfc-what">
                {whatItDoes(p).map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
              {switching === p.id ? (
                <div className="pfc-ask">
                  <p>
                    <b>Use {p.name}?</b> {switchWords(p.name, count(p.id))}
                  </p>
                  <span className="pfc-do">
                    <button
                      type="button"
                      className="pfc-btn is-main"
                      onClick={() => {
                        pf.use(p.id);
                        setSwitching(null);
                      }}
                    >
                      Use it
                    </button>
                    <button type="button" className="pfc-btn" onClick={() => setSwitching(null)}>
                      Cancel
                    </button>
                  </span>
                </div>
              ) : removing === p.id && heir ? (
                <div className="pfc-ask">
                  <p>
                    <b>Remove {p.name}?</b> {count(p.id) ? `Its ${proxiesWord(count(p.id))} move to ${heir.name}.` : "It holds no proxies."}
                  </p>
                  <span className="pfc-do">
                    <button type="button" className="pfc-btn is-main" onClick={() => setRemoving(null)}>
                      Keep it
                    </button>
                    <button
                      type="button"
                      className="pfc-btn is-danger"
                      onClick={() => {
                        pf.remove(p.id);
                        setRemoving(null);
                      }}
                    >
                      Remove
                    </button>
                  </span>
                </div>
              ) : (
                renaming !== p.id && (
                  <span className="pfc-do">
                    {!inUse && (
                      <button type="button" className="pfc-btn is-main" onClick={() => (card.phase !== "off" ? setSwitching(p.id) : pf.use(p.id))}>
                        Use
                      </button>
                    )}
                    <button type="button" className="pfc-btn" onClick={() => setRenaming(p.id)}>
                      Rename
                    </button>
                    {pf.list.length > 1 && (
                      <button type="button" className="pfc-btn is-quiet-danger" onClick={() => setRemoving(p.id)}>
                        Remove
                      </button>
                    )}
                  </span>
                )
              )}
            </li>
          );
        })}
      </ul>
      {signedIn && <p className="ux-setsay pfc-note">Kept in your hproxy.com account too: change them there under HProxy app.</p>}
    </div>
  );
}

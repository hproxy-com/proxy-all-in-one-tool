import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { batchRows, batchTitle, batchWords, boxButton, boxFacts, countBatch, isFull, type BatchCount } from "../../lib/adding";
import { countryName } from "../../lib/checker";
import { aboutWords, proxyTitle, spacedN } from "../../lib/connect";
import { growFrom } from "../../lib/motion";
import { addLookOf, usePick } from "../../lib/picks";
import { lastCheckWords, type ProxyView } from "../../lib/places";
import { openExternal } from "../../lib/tauri";
import type { View } from "../TitleBar";
import { Address, Flag, Icon, Roll, TextArea } from "../ui";
import { GET_PROXIES } from "./AddProxies";
import { useCarefulRemove } from "./RemoveDeadAsk";
import { useConnection } from "./connection";
import DotMap from "./DotMap";
import { Speed } from "./PlaceRow";
import { useLineCheck } from "./useLineCheck";

/* Adding proxies on a computer, one or ten thousand: one big box and one big button under it that always does the
   next thing. The same on the Dashboard (a first start, or Add proxies over its list) and on the Proxies page.

     nothing in it   Paste what I copied      one press takes the clipboard; typing, Ctrl+V and a file work too
     a list in it    Add 1 000 proxies        beside it what is in it: logins, repeats, lines that are none
     one in it       Connect                  it is tested as it stands there
     added           Connect to the fastest   they are in the list already; the test runs in front of your eyes, the
                                              newest answer on top, and goes on behind every other page

   Nothing is asked on the way. The name, the last day and a note of a list are in its ⋯ in the list, and what does not
   work is taken out with one press, here or there. The numbers and words: lib/adding.ts. Styles: styles/add.css, and
   the Checker's own box (styles/pages.css, "G"). */

/** The rows drawn while a list is tested: what a window shows, and a little more. */
const ROWS = 40;

/** How the batch being watched stands; null with none. */
export function useBatch(): BatchCount | null {
  const { adding, destinations: d } = useConnection();
  const { batch } = adding;
  const testing = !!d.testing;
  return useMemo(() => (batch ? countBatch(batch, d.proxies, testing) : null), [batch, d.proxies, testing]);
}

/** A number that turns over as it grows. */
const Count = ({ n }: { n: number }) => <Roll value={spacedN(n)} />;

/** The Dashboard's top while proxies are added and nothing is connected: what is going on in large words, and the
    world, where every country your proxies come out in lights up as its first answer comes. */
export function AddTop() {
  const { adding: a } = useConnection();
  const c = useBatch();
  const n = a.box.lines.length;
  const title: ReactNode = c ? (
    c.works && !(c.done && !c.fails) ? (
      <>
        <Count n={c.works} /> {c.works === 1 ? "works" : "work"}
      </>
    ) : (
      batchTitle(c)
    )
  ) : n ? (
    <>
      <Count n={n} /> {n === 1 ? "proxy" : "proxies"} found
    </>
  ) : a.text.trim() ? (
    "No proxy in it yet"
  ) : (
    "Add your proxies"
  );
  const words = c
    ? batchWords(c)
    : n
      ? `${a.found ? (n === 1 ? "You copied it. " : "You copied them. ") : ""}${n === 1 ? "One press and you are through it." : "One press and they are in."}`
      : a.text.trim()
        ? "One looks like 198.51.100.7:8080"
        : "Copy them, then press the blue button.";
  return (
    <section className="dash-hero dv-hero dv-hero-map ad-top" data-phase="off" data-empty={!c && !a.text.trim() ? "" : undefined}>
      <div className="dash-hero-art" aria-hidden="true">
        <DotMap phase="off" lit={c ? c.countries.map((x) => x.cc).join(" ") : ""} />
      </div>
      <p className="dash-state">
        <i aria-hidden="true" />
        Not connected
      </p>
      <div className="dash-hero-text" role="status">
        <h1 className="dash-where">
          <span>{title}</span>
        </h1>
        <p className="dv-line num">{words}</p>
      </div>
    </section>
  );
}

/** What happens, for someone who sees it for the first time. */
function WhatHappens() {
  return (
    <>
      <b>What happens</b>
      <ul>
        <li>We find every proxy in it</li>
        <li>We test them for you</li>
        <li>They stay on this computer</li>
      </ul>
    </>
  );
}

/** The one line in the box, tested as it stands there. */
function TheOne({ line }: { line: string }) {
  const { parsed, checking, verdict } = useLineCheck(line);
  return (
    <ul className="ad-one">
      {parsed && (
        <li className="num">
          {parsed.host}
          <small>port {parsed.port}</small>
        </li>
      )}
      <li data-tone={verdict?.tone}>
        {checking || !verdict ? (
          "Testing it now"
        ) : (
          <>
            {verdict.cc && <Flag cc={verdict.cc} />}
            {verdict.headline}
            <small>{verdict.tone === "ok" ? verdict.place : verdict.details[0]}</small>
          </>
        )}
      </li>
    </ul>
  );
}

/** Beside the box: what happens, then what is in it. `top`: how many there are stands large above it already. */
function InTheBox({ top }: { top: boolean }) {
  const { adding: a } = useConnection();
  const { box } = a;
  const n = box.lines.length;
  const some = a.text.trim() !== "";
  return (
    <div className="ckr-get ad-side">
      {!some ? (
        <WhatHappens />
      ) : (
        <>
          {top ? (
            <b>What's in it</b>
          ) : (
            <p className="ad-count">
              <Count n={n} />
              <small>{a.found ? (n === 1 ? "proxy you copied" : "proxies you copied") : n === 1 ? "proxy" : "proxies"}</small>
            </p>
          )}
          {/* One that was found on the clipboard is asked nothing before a press. */}
          {n === 1 && !a.found && <TheOne key={box.lines[0]} line={box.lines[0]} />}
          <ul key={n ? "facts" : "none"} data-facts="">
            {/* The box is not empty, so why a paste brought nothing is said here. */}
            {a.nothing && <li className="is-warn">{a.nothing.title}</li>}
            {top && n > 1 && <li>{spacedN(n)} proxies</li>}
            {boxFacts(box, a.room).map((f) => (
              <li key={f}>{f}</li>
            ))}
            {box.unread.length > 0 && (
              <li className="is-warn">
                {box.unread.length === 1 ? "1 line is not a proxy" : `${spacedN(box.unread.length)} lines are not proxies`}
                <ul className="why">
                  {box.unread.slice(0, 2).map((u, i) => (
                    <li key={i}>
                      <span className="num">{u.line.length > 34 ? `${u.line.slice(0, 32)}…` : u.line}</span>
                    </li>
                  ))}
                </ul>
              </li>
            )}
          </ul>
        </>
      )}
      <div className="ckr-get-do">
        <button type="button" onClick={a.upload}>
          <Icon.file />
          Choose a file
        </button>
        {some && (
          <button type="button" className="is-quiet" onClick={a.clear}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
}

/** One proxy of the list being tested; `waits`: it has no answer yet, "stopped" when none is on its way. */
function TestRow({ p, waits }: { p: ProxyView; waits: boolean | "stopped" }) {
  const said = lastCheckWords(p.last);
  const ok = !waits && p.last?.ok && said?.tone !== "danger";
  const who = aboutWords(p.about) || (p.user ? `login ${p.user}` : "no login");
  return (
    <div className="ad-row" role="listitem" data-state={waits ? "waits" : ok ? "ok" : "bad"}>
      <span className="lead">{waits ? waits === true && <i className="ux-spin" /> : ok ? p.last?.cc ? <Flag cc={p.last.cc} /> : <Icon.check /> : <Icon.cross />}</span>
      <span className="words">
        <b className="num">
          <Address text={proxyTitle(p)} />
        </b>
        <small>{waits ? who : ok ? [p.last?.place, who].filter(Boolean).join(" · ") : (said?.text ?? "Not answering")}</small>
      </span>
      {ok && p.last?.latencyMs != null && <Speed ms={p.last.latencyMs} />}
    </div>
  );
}

/** Beside the test: how many work where nothing above says it, the countries they come out in, why the others fail. */
function WhereTheyAre({ c, counts }: { c: BatchCount; counts: boolean }) {
  const top = c.countries.slice(0, counts ? 4 : 6);
  const most = top[0]?.n ?? 1;
  return (
    <div className="ckr-get ad-side">
      {counts && (
        <div role="status">
          <p className="ad-count">
            <Count n={c.works} />
            <small>{c.works === 1 ? "works" : "work"}</small>
          </p>
          <p className="ad-left num">{batchWords({ ...c, countries: [] }) || "All of them"}</p>
        </div>
      )}
      <b>Where they come out</b>
      {top.length ? (
        <ul className="ad-places">
          {top.map((x) => (
            <li key={x.cc}>
              <Flag cc={x.cc} />
              <span>{countryName(x.cc) ?? x.cc.toUpperCase()}</span>
              <em className="num">{spacedN(x.n)}</em>
              <i style={{ transform: `scaleX(${x.n / most})` }} aria-hidden="true" />
            </li>
          ))}
          {c.countries.length > top.length && <li className="more">and {c.countries.length - top.length} more</li>}
        </ul>
      ) : (
        <p className="ad-soon">{c.done ? "None of them answered." : c.going ? "The first answers come in a moment." : "Not tested yet."}</p>
      )}
      {/* Beside its own count the failing ones are said already; why, only when it is more than silence. */}
      {c.reasons.length > 0 && !(counts && c.reasons[0].why === "Not answering") && (
        <ul className="ad-why">
          {c.reasons.slice(0, 2).map((r) => (
            <li key={r.why}>
              {r.why}
              <em className="num">{spacedN(r.n)}</em>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** `page`: where it stands. `top`: the Dashboard's top already says how many work. `first`: nothing is saved yet, so
    there is no way out of it and no list to go to, and it says where to get proxies. */
export default function AddScreen({ page, top = false, first = false }: { page: View; top?: boolean; first?: boolean }) {
  const { adding: a, card, destinations: p, drag, open: openProxies, stopTesting } = useConnection();
  const c = useBatch();
  const box = useRef<HTMLTextAreaElement>(null);
  const go = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLElement>(null);
  const connected = card.phase !== "off";
  // Look I of a first start: the empty box says one thing, and nothing stands beside it.
  const clean = addLookOf(usePick("first")) === "I";

  // It grows out of the button that opened it.
  useLayoutEffect(() => {
    if (!first) growFrom(root.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The button is ready for Enter at every step: after a paste, and when the first one works.
  const n = a.box.lines.length;
  const step = `${n > 1}${!!c?.fastest}`;
  const had = useRef(step);
  useEffect(() => {
    if (had.current === step) return;
    had.current = step;
    const at = document.activeElement;
    if ((n > 1 || c?.fastest) && at !== box.current && !(at instanceof HTMLElement && at.closest(".sn, .ad-under"))) go.current?.focus({ preventScroll: true });
  }, [step, n, c]);

  const toList = () => {
    a.close();
    openProxies("proxies");
  };
  // Escape leaves what was opened; a first start has nothing behind it.
  const close = useRef(a.close);
  close.current = a.close;
  const canLeave = !first || !!a.batch;
  useEffect(() => {
    if (!canLeave) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) close.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [canLeave]);

  const next = () => {
    if (!n) {
      box.current?.focus({ preventScroll: true });
      return a.paste();
    }
    if (isFull(a.box, a.room)) return toList();
    a.add(page, n === 1);
  };

  // The ones that do not work, taken out the careful way (RemoveDeadAsk.tsx): asked first, then tested once more, and
  // only the ones that still fail go. Nothing is left to watch when that was all of them.
  const careful = useCarefulRemove(p);
  const removeDead = (ids: string[]) => void careful.remove(p.proxies.filter((x) => ids.includes(x.id)));
  const gone = !!a.batch && c?.n === 0;
  useEffect(() => {
    if (gone) a.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);
  // For five seconds after, in the same row.
  const restore = p.removing && (
    <span className="ad-gone" role="status">
      {spacedN(p.removing.ids.length)} removed
      <button type="button" className="px-word is-strong" onClick={p.onRestore}>
        Restore
      </button>
    </span>
  );

  if (a.batch && c) {
    const rows = batchRows(a.batch, p.proxies, ROWS);
    const fastest = c.fastest;
    const through = p.running && p.connected?.kind === "proxy" && p.connected.id === fastest?.id;
    const connect = () => {
      if (!fastest) return;
      p.onConnect({ kind: "proxy", id: fastest.id });
      a.close();
    };
    const where = fastest?.last?.place?.split(",")[0];
    // Connected and well, there is nothing left to do here; through one that stopped, the fastest is the way on.
    const well = connected && (!card.failing || through);
    const others = c.n === 1 ? "Test it" : c.left < c.n ? `Test the other ${spacedN(c.left)}` : `Test all ${spacedN(c.n)}`;
    const goOn = () => a.again(c.waiting);
    const press = well ? a.close : fastest ? connect : c.going ? undefined : c.left ? goOn : () => a.again();
    return (
      <section ref={root} className="ad" data-step="test" aria-label="Your proxies are being tested">
        <div className="ux-listbox ckr-two ad-box">
          <div className="ckr-in ad-rows" role="list" aria-label="The newest answers first">
            {rows.map((r) => (
              <TestRow key={`${r.p.id}${r.waits ? "" : " answered"}`} p={r.p} waits={r.waits && (c.going || "stopped")} />
            ))}
          </div>
          <WhereTheyAre c={c} counts={!top} />
        </div>
        {/* While none has worked yet the button fills with the test; then it takes you through the fastest. */}
        <button key="go" ref={go} type="button" className="ckr-btn ckr-wide ad-go" aria-disabled={!press} onClick={press}>
          {!press && <i className="fill" style={{ transform: `scaleX(${c.n ? (c.works + c.fails) / c.n : 0})` }} aria-hidden="true" />}
          {well ? (
            <span key="done">Done</span>
          ) : fastest ? (
            <>
              <span key="fastest">{connected ? "Switch to the fastest" : "Connect to the fastest"}</span>
              <small className="num">
                {fastest.last?.cc && <Flag cc={fastest.last.cc} />}
                {[where, fastest.last?.latencyMs != null ? `${spacedN(fastest.last.latencyMs)} ms` : ""].filter(Boolean).join(", ")}
              </small>
            </>
          ) : c.going ? (
            <span key="wait">{c.n === 1 ? "Testing it…" : "Finding the fastest…"}</span>
          ) : c.left ? (
            <span key="others">{others}</span>
          ) : (
            <span key="again">{c.n === 1 ? "Test it again" : "Test them again"}</span>
          )}
        </button>
        <p className="ad-under">
          <button type="button" className="px-word is-strong" onClick={toList}>
            See all in my list
          </button>
          {well && fastest && !through && (
            <button type="button" className="px-word" onClick={connect}>
              Switch to the fastest
            </button>
          )}
          {c.going ? (
            <button type="button" className="px-word" onClick={stopTesting}>
              Stop testing
            </button>
          ) : (
            c.left > 0 &&
            (well || fastest) && (
              <button type="button" className="px-word" onClick={goOn}>
                {others}
              </button>
            )
          )}
          {restore ||
            (c.done && c.dead.length > 0 && (
              <button type="button" className="px-word is-danger" disabled={!!careful.checking} onClick={() => removeDead(c.dead)} title="Asks first, then tests them once more">
                {careful.checking
                  ? `Testing ${spacedN(careful.checking)} again…`
                  : c.dead.length === 1
                    ? "Remove the one that doesn't work…"
                    : `Remove the ${spacedN(c.dead.length)} that don't work…`}
              </button>
            ))}
        </p>
      </section>
    );
  }

  const words = boxButton(a.box, a.room);
  return (
    <section ref={root} className="ad" data-step={n ? "found" : "empty"} aria-label="Add your proxies">
      {p.note && <p className="ad-note">{p.note}</p>}
      <div className="ux-listbox ckr-two ad-box" data-dragging={drag.active ? "" : undefined}>
        <div className="ckr-in">
          <TextArea
            value={a.text}
            onChange={a.setText}
            placeholder=""
            label="Your proxies"
            inputRef={box}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || !n) return;
              e.preventDefault();
              next();
            }}
          />
          {!a.text && clean ? (
            <div className="ckr-hint ad-clean" aria-hidden="true">
              <Icon.clipboard />
              <b key={a.nothing?.at ?? "paste"} data-asked={a.nothing ? "" : undefined}>
                {a.nothing?.title ?? "Paste or drop your list here"}
              </b>
              {a.nothing && <span>{a.nothing.words}</span>}
            </div>
          ) : (
            !a.text && (
            <div className="ckr-hint" aria-hidden="true">
              {/* A press of Paste that found nothing says so here, in the box's own words. */}
              <b key={a.nothing?.at ?? "paste"} data-asked={a.nothing ? "" : undefined}>
                {a.nothing?.title ?? "Paste your proxies here."}
              </b>
              <span>{a.nothing?.words ?? "One or a thousand, in any format. Or drop a file."}</span>
              <code>
                <span>198.51.100.7:8080</span> <span>user:pass@203.0.113.24:3128</span> <span>socks5://192.0.2.44:1080</span>
              </code>
            </div>
            )
          )}
          <span className="sr-only" role="status">
            {a.nothing && `${a.nothing.title} ${a.nothing.words}`}
          </span>
        </div>
        {!(clean && !a.text) && <InTheBox top={top} />}
      </div>
      <button key="go" ref={go} type="button" className="ckr-btn ckr-wide ad-go" onClick={next} title={n ? "Ctrl+Enter" : "Takes what is on your clipboard"}>
        <span key={n ? "add" : "paste"}>{words}</span>
      </button>
      <p className="ad-under">
        {n === 1 && a.box.fresh > 0 && (
          <button type="button" className="px-word is-strong" onClick={() => a.add(page)}>
            Only add it
          </button>
        )}
        {clean && !a.text && (
          <button type="button" className="px-word is-strong" onClick={a.upload}>
            Choose a file
          </button>
        )}
        {!first ? (
          <button type="button" className="px-word" onClick={a.close}>
            Cancel
          </button>
        ) : (
          !n && (
            <>
              <span>No proxies yet?</span>
              <button type="button" className="px-word is-strong" onClick={() => void openExternal(GET_PROXIES)}>
                Get some on hproxy.com
              </button>
            </>
          )
        )}
        {restore}
      </p>
    </section>
  );
}

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { batchRows, batchTitle, batchWords, boxButton, boxFacts, isFull } from "../../lib/adding";
import { maskLine, proxyTitle, spacedN } from "../../lib/connect";
import { growFrom } from "../../lib/motion";
import { lastCheckWords, type ProxyView } from "../../lib/places";
import { openExternal } from "../../lib/tauri";
import type { View } from "../TitleBar";
import { Address, Flag, Icon, Roll, TextArea } from "../ui";
import { useBatch } from "./AddScreen";
import { GET_PROXIES } from "./AddProxies";
import { useConnection } from "./connection";
import { useCarefulRemove } from "./RemoveDeadAsk";
import DotMap from "./DotMap";
import { useLineCheck } from "./useLineCheck";

/* Adding proxies as one blue screen (look H of a first start, lib/picks.ts "first"): the website's own hero, our blue
   from edge to edge, the world on it, one sentence in large type and one white button that always does the next thing.

     nothing in it   Add your proxies           Paste what I copied
     a list in it    1 000 proxies              Add 1 000 proxies        the list itself beside it, passwords hidden
     one in it       1 proxy                    Connect                  tested as it stands
     added           76 work                    Connect to the fastest   the newest answers beside it, their countries
                                                                         lighting up on the map

   The state lives above the pages (useAdding.ts): the same box and the same test as the other looks
   (AddScreen.tsx). Styles: styles/add.css, "The blue screen". */

/** The answers shown beside the count: what fits, newest first. */
const ROWS = 7;
/** The lines of a list shown beside it before it is added. */
const LINES = 7;

const Count = ({ n }: { n: number }) => <Roll value={spacedN(n)} />;

/** One answer of the test, on the white card. */
function Answer({ p, waits }: { p: ProxyView; waits: boolean }) {
  const said = lastCheckWords(p.last);
  const ok = !waits && p.last?.ok && said?.tone !== "danger";
  return (
    <li data-state={waits ? "waits" : ok ? "ok" : "bad"}>
      <span className="lead">{waits ? <i className="ux-spin" /> : ok && p.last?.cc ? <Flag cc={p.last.cc} /> : ok ? <Icon.check /> : <Icon.cross />}</span>
      <b className="num">
        <Address text={proxyTitle(p)} />
      </b>
      <span className="end num">{waits ? "" : ok ? `${spacedN(p.last?.latencyMs ?? 0)} ms` : (said?.text ?? "Not answering")}</span>
    </li>
  );
}

/** The one proxy in the box, tested where it stands: its words take the place of the line under the title. */
function OneSaid({ line }: { line: string }) {
  const { checking, verdict, parseError } = useLineCheck(line);
  if (parseError) return <>{parseError}</>;
  if (checking || !verdict) return <>Testing it now…</>;
  return (
    <span className="hero-one" data-tone={verdict.tone}>
      {verdict.cc && <Flag cc={verdict.cc} />}
      {verdict.headline}
      {verdict.tone === "ok" && verdict.place ? <small>{verdict.place}</small> : null}
    </span>
  );
}

/** `page`: where it stands. `first`: nothing is saved yet: no way out of it, and the way to get proxies under it.
    `veil`: a card over the Dashboard it unlocks (look J), the Dashboard blurred around it. */
export default function AddHero({ page, first = false, veil = false }: { page: View; first?: boolean; veil?: boolean }) {
  const { adding: a, card, destinations: p, drag, open: openProxies, stopTesting } = useConnection();
  const c = useBatch();
  const root = useRef<HTMLElement>(null);
  const go = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [typing, setTyping] = useState(false);
  const connected = card.phase !== "off";
  const n = a.box.lines.length;
  const some = a.text.trim() !== "";
  // The ones that do not work, taken out the careful way (RemoveDeadAsk.tsx); nothing is left to watch when that was
  // all of them.
  const careful = useCarefulRemove(p);
  const gone = !!a.batch && c?.n === 0;
  useEffect(() => {
    if (gone) a.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);

  // Opened by a press, it grows out of what was pressed; a first start simply stands there.
  useLayoutEffect(() => {
    if (!first) growFrom(root.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Typing opens the box beside the words, with the cursor in it.
  useEffect(() => {
    if (typing) box.current?.focus({ preventScroll: true });
  }, [typing]);
  // A list in, and the first one that works: the white button is ready for Enter.
  const step = `${n > 1}${!!c?.fastest}`;
  const had = useRef(step);
  useEffect(() => {
    if (had.current === step) return;
    had.current = step;
    if ((n > 1 || c?.fastest) && document.activeElement !== box.current) go.current?.focus({ preventScroll: true });
  }, [step, n, c]);
  // Escape leaves what was opened; a first start has nothing behind it.
  const close = useRef(a.close);
  close.current = () => {
    setTyping(false);
    a.close();
  };
  const canLeave = !first || !!a.batch;
  useEffect(() => {
    if (!canLeave) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) close.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [canLeave]);

  const toList = () => {
    a.close();
    openProxies("proxies");
  };
  const restore = p.removing && (
    <span className="hero-gone" role="status">
      {spacedN(p.removing.ids.length)} removed
      <button type="button" onClick={p.onRestore}>
        Restore
      </button>
    </span>
  );

  /* ---------- Added: the test, as it goes ---------- */
  if (a.batch && c) {
    const fastest = c.fastest;
    const through = p.running && p.connected?.kind === "proxy" && p.connected.id === fastest?.id;
    const connect = () => {
      if (!fastest) return;
      p.onConnect({ kind: "proxy", id: fastest.id });
      a.close();
    };
    const well = connected && (!card.failing || through);
    const others = c.n === 1 ? "Test it" : c.left < c.n ? `Test the other ${spacedN(c.left)}` : `Test all ${spacedN(c.n)}`;
    const goOn = () => a.again(c.waiting);
    const press = well ? a.close : fastest ? connect : c.going ? undefined : c.left ? goOn : () => a.again();
    const where = fastest?.last?.place?.split(",")[0];
    const rows = batchRows(a.batch, p.proxies, ROWS);
    const title: ReactNode =
      c.works && !(c.done && !c.fails) ? (
        <>
          <Count n={c.works} /> {c.works === 1 ? "works" : "work"}
        </>
      ) : (
        batchTitle(c)
      );
    const removeDead = () => void careful.remove(p.proxies.filter((x) => c.dead.includes(x.id)));
    return (
      <section ref={root} className="hero" data-step="test" data-veil={veil || undefined} aria-label="Your proxies are being tested">
        <div className="hero-art" aria-hidden="true">
          <DotMap phase="off" lit={c.countries.map((x) => x.cc).join(" ")} />
        </div>
        <div className="hero-body">
          <h1 className="hero-title" role="status">
            {title}
          </h1>
          <p className="hero-sub num">{batchWords(c)}</p>
          <button ref={go} type="button" className="hero-go" aria-disabled={!press} onClick={press}>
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
              <span key="wait">
                <i className="ux-spin" aria-hidden="true" />
                {c.n === 1 ? "Testing it…" : "Finding the fastest…"}
              </span>
            ) : c.left ? (
              <span key="others">{others}</span>
            ) : (
              <span key="again">{c.n === 1 ? "Test it again" : "Test them again"}</span>
            )}
          </button>
          <p className="hero-under">
            <button type="button" onClick={toList}>
              See all in my list
            </button>
            {c.going ? (
              <button type="button" onClick={stopTesting}>
                Stop testing
              </button>
            ) : (
              c.left > 0 &&
              (well || fastest) && (
                <button type="button" onClick={goOn}>
                  {others}
                </button>
              )
            )}
            {restore ||
              (c.done && c.dead.length > 0 && (
                <button type="button" disabled={!!careful.checking} onClick={removeDead} title="Asks first, then tests them once more">
                  {careful.checking
                    ? `Testing ${spacedN(careful.checking)} again…`
                    : c.dead.length === 1
                      ? "Remove the one that doesn't work…"
                      : `Remove the ${spacedN(c.dead.length)} that don't work…`}
                </button>
              ))}
          </p>
        </div>
        <ul className="hero-card hero-answers" aria-label="The newest answers first">
          {rows.map((r) => (
            <Answer key={`${r.p.id}${r.waits ? "" : " answered"}`} p={r.p} waits={r.waits && c.going} />
          ))}
        </ul>
        {/* How far the test is, along the foot of the blue. */}
        <i className="hero-progress" style={{ transform: `scaleX(${c.n ? (c.works + c.fails) / c.n : 0})` }} data-done={c.done || undefined} aria-hidden="true" />
      </section>
    );
  }

  /* ---------- Before it is added: the box ---------- */
  const full = isFull(a.box, a.room);
  const next = () => {
    if (!n) {
      if (typing) return box.current?.focus();
      return a.paste();
    }
    if (full) return toList();
    a.add(page, n === 1);
  };
  const facts = boxFacts(a.box, a.room);
  const title: ReactNode = n ? (
    <>
      <Count n={n} /> {n === 1 ? "proxy" : "proxies"}
    </>
  ) : some ? (
    "No proxy in it yet"
  ) : (
    "Add your proxies"
  );
  const sub: ReactNode = a.nothing ? (
    <span className="hero-said" key={a.nothing.at}>
      <b>{a.nothing.title}</b> {a.nothing.words}
    </span>
  ) : n === 1 && !a.found ? (
    <OneSaid key={a.box.lines[0]} line={a.box.lines[0]} />
  ) : n ? (
    [a.found ? (n === 1 ? "You copied it" : "You copied them") : "", ...facts].filter(Boolean).join(" · ") || "Ready to add"
  ) : some ? (
    "One looks like 198.51.100.7:8080"
  ) : (
    "Copy your list, then press the button."
  );
  // Beside the words: the list itself, or the box being typed into.
  const showBox = typing || (some && !n);
  const shown = a.box.lines.slice(0, LINES);
  const more = n - shown.length;
  return (
    <section
      ref={root}
      className="hero"
      data-step={n ? "found" : "empty"}
      data-veil={veil || undefined}
      data-dragging={drag.active ? "" : undefined}
      aria-label="Add your proxies"
    >
      <div className="hero-art" aria-hidden="true">
        <DotMap phase="off" />
      </div>
      <div className="hero-body">
        {p.note && <p className="hero-note">{p.note}</p>}
        <h1 className="hero-title">{title}</h1>
        <p className="hero-sub num">{sub}</p>
        <button ref={go} type="button" className="hero-go" onClick={next} title={n ? "Ctrl+Enter" : "Takes what is on your clipboard"}>
          <span key={n ? "add" : "paste"}>{boxButton(a.box, a.room)}</span>
        </button>
        <p className="hero-under">
          {n === 1 && a.box.fresh > 0 && (
            <button type="button" onClick={() => a.add(page)}>
              Only add it
            </button>
          )}
          {some ? (
            <button
              type="button"
              onClick={() => {
                a.clear();
                setTyping(false);
              }}
            >
              Clear
            </button>
          ) : (
            !typing && (
              <button type="button" onClick={() => setTyping(true)}>
                Type them in
              </button>
            )
          )}
          <button type="button" onClick={a.upload}>
            Choose a file
          </button>
          {!first && (
            <button type="button" onClick={close.current}>
              Cancel
            </button>
          )}
          {restore}
        </p>
      </div>
      {showBox ? (
        <div className="hero-card hero-type">
          <TextArea
            value={a.text}
            onChange={a.setText}
            placeholder={"One per line, in any format\n198.51.100.7:8080\nuser:pass@203.0.113.24:3128"}
            label="Your proxies"
            inputRef={box}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || !n) return;
              e.preventDefault();
              next();
            }}
          />
        </div>
      ) : n > 1 ? (
        <div className="hero-card hero-lines">
          <ol className="num">
            {shown.map((l, i) => (
              <li key={i}>{maskLine(l)}</li>
            ))}
          </ol>
          {more > 0 && <p className="num">and {spacedN(more)} more</p>}
        </div>
      ) : null}
      {first && !some && (
        <p className="hero-foot">
          No proxies yet?
          <button type="button" onClick={() => void openExternal(GET_PROXIES)}>
            Get them on hproxy.com
          </button>
        </p>
      )}
      {drag.active && <p className="hero-drop">Drop it anywhere here</p>}
    </section>
  );
}

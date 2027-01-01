import { useEffect, useRef } from "react";
import { boxFacts, isFull } from "../../lib/adding";
import { maskLine, spacedN } from "../../lib/connect";
import { Flag, Icon, TextArea } from "../ui";
import { useBatch } from "./AddScreen";
import { useConnection } from "./connection";
import { addOnArrival, arrived, arrivesNow } from "./useAdding";

/* Adding proxies in the list itself (look K of lib/picks.ts "first", since 2026-12-22): on the Proxies page, above
   the list, one box and one button. A list pasted, dropped, chosen as a file or brought by "Paste your proxies" goes
   into the list at once and is tested there, row by row (PlaceRow.tsx, "Checking…"); what was typed, or seen on the
   clipboard without a press, waits for one press, and so does a list with a line in it that is no proxy (said on top).
   While the test runs, how far it is; then how many work and the way through the fastest. The ones that don't answer
   are handled in the list, the careful way (Destinations.tsx, DeadLine; RemoveDeadAsk.tsx). Styles: styles/add.css,
   "K". */

/** A change this large at once is a paste or a drop: typing brings a character at a time. */
const PASTED = 8;
/** The lines that are no proxy, named on top; the rest are counted. */
const NAMED = 3;

const proxies = (n: number) => `${spacedN(n)} ${n === 1 ? "proxy" : "proxies"}`;

export default function AddInList({ first }: { first: boolean }) {
  const { adding: a, destinations: d, stopTesting } = useConnection();
  const c = useBatch();
  const field = useRef<HTMLTextAreaElement>(null);
  const before = useRef<string | null>(null);
  const n = a.box.lines.length;
  const full = isFull(a.box, a.room);
  const ready = n > 0 && a.box.fresh > 0 && a.box.unread.length === 0 && !full;

  // What arrives by a press, a paste or a drop goes in; typing and what was only seen wait for the button.
  useEffect(() => {
    const was = before.current;
    before.current = a.text;
    if (a.nothing) arrived();
    if (!ready || a.found) return;
    const pasted = was !== null && a.text.length - was.length >= PASTED;
    if (!arrivesNow() && !pasted) return;
    arrived();
    a.add("proxies");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.text, a.found, a.nothing, ready]);

  // Nothing of the list added is left to watch (taken out, or another profile in use): the box is back.
  const gone = !!a.batch && c?.n === 0;
  useEffect(() => {
    if (gone) a.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);

  // The box takes the keyboard when it opens; Escape puts it away, unless it is all there is.
  const testing = !!a.batch;
  useEffect(() => {
    if (!testing) field.current?.focus({ preventScroll: true });
  }, [testing]);
  const close = useRef(a.close);
  close.current = a.close;
  useEffect(() => {
    if (first && !testing) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) close.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [first, testing]);

  /* ---------- Added: the test as it goes, then how it ended ---------- */
  if (a.batch && c && c.n > 0) {
    const fastest = c.fastest;
    const through = d.running && d.connected?.kind === "proxy" && d.connected.id === fastest?.id;
    const tested = c.works + c.fails;
    const place = fastest?.last?.place?.split(",")[0];
    return (
      <section className="kin" data-step="test" aria-label="Your new proxies are being tested">
        <div className="kin-test">
          <div className="kin-words" role="status">
            <b className="num">{c.done ? `${spacedN(c.works)} of ${proxies(c.n)} work` : `Checking ${spacedN(tested)} of ${spacedN(c.n)}`}</b>
            <span className="num">
              {c.done
                ? c.fails
                  ? `${spacedN(c.fails)} ${c.fails === 1 ? "doesn't" : "don't"} answer, marked in the list`
                  : "Every one answered"
                : `${spacedN(c.works)} work so far`}
            </span>
          </div>
          <div className="kin-do">
            {fastest && !through && (
              <button type="button" className="kin-go" onClick={() => d.onConnect({ kind: "proxy", id: fastest.id })}>
                Connect to the fastest
                <small className="num">
                  {fastest.last?.cc && <Flag cc={fastest.last.cc} />}
                  {[place, fastest.last?.latencyMs != null ? `${spacedN(fastest.last.latencyMs)} ms` : ""].filter(Boolean).join(", ")}
                </small>
              </button>
            )}
            {c.going ? (
              <button type="button" className="kin-quiet" onClick={stopTesting}>
                Stop
              </button>
            ) : (
              <button type="button" className="kin-quiet" onClick={a.close}>
                Done
              </button>
            )}
          </div>
        </div>
        <i className="kin-bar" style={{ transform: `scaleX(${c.n ? tested / c.n : 0})` }} data-done={c.done || undefined} aria-hidden="true" />
      </section>
    );
  }

  /* ---------- The box ---------- */
  const typed = !!a.text.trim();
  const u = a.box.unread.length;
  const facts = [a.found ? "From what you copied" : "", ...boxFacts(a.box, a.room)].filter(Boolean);
  return (
    <section className="kin" data-step={typed ? "box" : "empty"} data-first={first || undefined} data-dragging={d.dragging ? "" : undefined} aria-label="Add proxies">
      {u > 0 && (
        <div className="kin-unread" role="status">
          <p>
            <Icon.warning />
            {u === 1 ? "1 line is not a proxy and is left out" : `${spacedN(u)} lines are not proxies and are left out`}
          </p>
          <ul>
            {a.box.unread.slice(0, NAMED).map((x, i) => (
              <li key={i}>
                <code>{maskLine(x.line)}</code> {x.reason}
              </li>
            ))}
            {u > NAMED && <li>and {spacedN(u - NAMED)} more</li>}
          </ul>
        </div>
      )}
      <div className="kin-field">
        <TextArea value={a.text} onChange={a.setText} placeholder="Paste your proxies here, one per line" label="Your proxies" inputRef={field} />
      </div>
      <div className="kin-row">
        {typed ? (
          <>
            <button type="button" className="kin-go" disabled={!n || full || !a.box.fresh} onClick={() => a.add("proxies")}>
              {full ? "Your list is full" : !n ? "No proxy in it yet" : !a.box.fresh ? "In your list already" : `Add ${proxies(Math.min(a.box.fresh, a.room))}`}
            </button>
            {facts.length > 0 && <span className="kin-facts num">{facts.join(" · ")}</span>}
            <button type="button" className="kin-quiet" onClick={a.clear}>
              Clear
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="kin-go"
              onClick={() => {
                addOnArrival();
                a.paste();
              }}
            >
              Paste what I copied
            </button>
            <button
              type="button"
              className="kin-quiet"
              onClick={() => {
                addOnArrival();
                a.upload();
              }}
            >
              <Icon.file />
              Choose a file
            </button>
          </>
        )}
        {!first && (
          <button type="button" className="kin-quiet kin-close" onClick={a.close}>
            Cancel
          </button>
        )}
      </div>
      {a.nothing && (
        <p className="kin-said" key={a.nothing.at} role="status">
          <b>{a.nothing.title}</b> {a.nothing.words}
        </p>
      )}
    </section>
  );
}

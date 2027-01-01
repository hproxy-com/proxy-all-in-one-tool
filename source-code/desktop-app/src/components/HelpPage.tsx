import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { ACCOUNT_LIVE, useAccount } from "../lib/account";
import { HELLO, STARTERS, bareStarter, supportChat, supportWords, type Msg } from "../lib/supportChat";
import { isMobile } from "../lib/tauri";
import { ROUND, SIDE, offered, usePick } from "../lib/picks";
import { HelpSignIn } from "./account/SignIn";
import HLetter from "./HLetter";
import { Icon, cx } from "./ui";

/* Help: talking to HProxy support, right here (2026-10-18, as the phone app's Help tab since
   2026-10-11; the paste lab's round 12 drew it for the computer). The chat of chat.hproxy.com,
   the same people who answer on the website; the app holds the socket (src-tauri/src/support.rs)
   and lib/supportChat.ts keeps the thread. Support sees which app wrote, where it came from and
   its version, nothing else. It says "HProxy support" and nothing else about who runs it.

   The chat opens the first time Help shows and stays open while the app runs, so an answer that
   comes while you are on another page puts a dot on Help's tab (TitleBar.tsx). Enter sends,
   Shift+Enter starts a new line.

   Since 2026-12-26 the chat needs the person's hproxy.com account (lib/account.ts): signed out, support's hello shows
   and the bar to write becomes "Sign in to chat with us", so support knows who writes and nobody floods the chat
   anonymously from the app. */

const hhmm = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export default function HelpPage({ active }: { active: boolean }) {
  const chat = useSyncExternalStore(supportChat.subscribe, supportChat.snapshot);
  const account = useAccount();
  // The chat is open to everyone while the app offers no account (lib/account.ts ACCOUNT_LIVE), as before it.
  const signedIn = account.signedIn;
  const open = !ACCOUNT_LIVE || signedIn;
  // The head's look (2026-12-26, a part of the round: which top looks the most trusted).
  const look = usePick("help");
  const [draft, setDraft] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void supportChat.show(active && open);
  }, [active, open]);

  // The newest at the bottom, in sight; what support wrote is read once it shows.
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
    if (active && chat.messages.some((m) => !m.mine)) supportChat.read();
  }, [chat.messages.length, chat.typing, active]);

  // The box grows with what is written, up to five lines.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
    // A bar only once the text is longer than the box.
    el.style.overflowY = el.scrollHeight > 132 ? "auto" : "hidden";
  }, [draft]);

  const send = () => {
    if (supportChat.send(draft)) setDraft("");
    box.current?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };
  const start = (words: string) => {
    setDraft(words);
    setTimeout(() => {
      const el = box.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(words.length, words.length);
    }, 0);
  };
  const hello = chat.intro?.welcome || chat.intro?.greeting || HELLO;

  return (
    <div className="ux-help">
      {/* Only while Help is shown: the page stays in the window behind the others (App.tsx), and a row in the switcher
          for a page out of sight would change nothing one can see. */}
      {ROUND && offered("help") && active && (
        <div data-vs-section="help" data-vs-label="Help" data-vs-quiet>
          <span data-vs-variant="A" data-vs-name="Today" data-vs-shown />
          <span data-vs-variant="B" data-vs-name="Our mark and who answers, large" />
          <span data-vs-variant="C" data-vs-name="Our blue band: a real person, the answer time" />
          <span data-vs-variant="D" data-vs-name="Who answers, and your account beside it" />
        </div>
      )}
      {look === "B" || look === "C" || look === "D" ? (
        <div className="ux-help-head">
          <HelpHead look={look} online={open && chat.online} status={open ? supportWords(chat) : "here to help"} replyTime={chat.intro?.replyTime?.trim() || null} email={ACCOUNT_LIVE && signedIn ? (account.email ?? "your account") : null} />
        </div>
      ) : (
      <div className="ux-help-head">
        {!SIDE && <h1>Help</h1>}
        <p className="ux-help-who">
          <HLetter className="h-4 w-4" gid="help-h" />
          {/* Always these words: never a person's name, never who runs the chat. */}
          {/* Signed out the chat never opens: no "connecting" that would not end. */}
          {open ? `HProxy support · ${supportWords(chat)}` : "HProxy support"}
        </p>
      </div>
      )}
      <div ref={list} className="ux-help-thread" aria-live="polite">
        <Bubble m={{ id: "hello", mine: false, body: hello, at: 0, sent: "delivered" }} hideTime />
        {chat.messages.map((m) => (
          <Bubble key={m.id} m={m} onRetry={() => supportChat.retry(m)} />
        ))}
        {chat.typing && <p className="ux-help-typing">Support is typing</p>}
      </div>
      {/* The quick starts are the phone's: one asks for a country of its free list, which the computer does not
          have, and the website's chat has none either. */}
      {isMobile() && (
        <div className="ux-help-starters">
          {STARTERS.map(([word, words]) => (
            <button key={word} type="button" className="ux-help-starter" onClick={() => start(words)}>
              {word}
            </button>
          ))}
        </div>
      )}
      {!open ? (
        <HelpSignIn />
      ) : (
        <div className="ux-help-bar">
          <textarea
            ref={box}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            placeholder="Write a message"
            aria-label="Write a message to HProxy support"
            className="ux-help-box"
          />
          <button type="button" className={cx("ux-help-send", draft.trim() && !bareStarter(draft) && "is-ready")} onClick={send} aria-label="Send" title="Send (Enter)">
            {SIDE ? <Icon.sendUp /> : <Icon.send />}
          </button>
        </div>
      )}
    </div>
  );
}

/** The head's other looks (2026-12-26): B our mark and who answers, large; C our blue band with a real person and the
    usual answer time; D who answers beside your account. Always "HProxy support": never a person's name, never who runs
    the chat. Styles: styles/pages.css, "Help's head". */
function HelpHead({ look, online, status, replyTime, email }: { look: "B" | "C" | "D"; online: boolean; status: string; replyTime: string | null; email: string | null }) {
  const state = (
    <span className="hh-state" data-on={online || undefined}>
      <i aria-hidden="true" />
      {status}
    </span>
  );
  if (look === "C")
    return (
      <div className="hh hh-c">
        <div className="hh-words">
          <b>Talk to a real person</b>
          <span>HProxy support</span>
        </div>
        {/* The chat's own answer time when it names one; else that someone is there now. Never a number made up. */}
        {replyTime ? (
          <div className="hh-time">
            <b>{replyTime}</b>
            <span>usual answer</span>
          </div>
        ) : online ? (
          <div className="hh-time">
            <b>Online now</b>
            <span>someone is here</span>
          </div>
        ) : null}
      </div>
    );
  if (look === "D")
    return (
      <div className="hh hh-d">
        <div className="hh-who">
          <HLetter className="hh-mark" gid="help-hd" />
          <div className="hh-words">
            <b>HProxy support</b>
            {state}
          </div>
        </div>
        <div className="hh-you">
          <b>{email ?? "Not signed in"}</b>
          <span>{email ? "Support sees your account, no need to explain it." : "Sign in, and support sees your account."}</span>
        </div>
      </div>
    );
  return (
    <div className="hh hh-b">
      <HLetter className="hh-mark" gid="help-hb" />
      <div className="hh-words">
        <b>HProxy support</b>
        {state}
      </div>
      <span className="hh-side">Real people read every message</span>
    </div>
  );
}

/** One message: yours on the right in our blue, support's on the left. The foot says when, and
    for yours whether it went: Sending, Read, or "Not sent · click to send again". */
function Bubble({ m, hideTime = false, onRetry }: { m: Msg; hideTime?: boolean; onRetry?: () => void }) {
  const foot =
    m.sent === "sending"
      ? "Sending"
      : m.sent === "failed"
        ? "Not sent · click to send again"
        : hideTime
          ? null
          : m.sent === "read"
            ? `${hhmm(m.at)} · Read`
            : hhmm(m.at);
  const body = (
    <>
      {m.by && !m.mine && <span className="ux-bubble-by">{m.by}</span>}
      <span className="ux-bubble-text">{m.body}</span>
      {foot && <span className="ux-bubble-foot">{foot}</span>}
    </>
  );
  return (
    <div className={cx("ux-bubble-row", m.mine && "is-mine")}>
      {m.sent === "failed" ? (
        <button type="button" className="ux-bubble is-mine is-failed" onClick={onRetry}>
          {body}
        </button>
      ) : (
        <div className={cx("ux-bubble", m.mine && "is-mine")}>{body}</div>
      )}
    </div>
  );
}

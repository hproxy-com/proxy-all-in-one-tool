import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { account } from "../../lib/account";

/* Before the browser opens for a sign-in (2026-12-31): where it happens and what the account keeps. Signing in happens
   on hproxy.com in the browser (src-tauri/src/account.rs); the app waits for it there. Every Sign in asks this first:
   the sign-in bar's, Help's and the one in Settings. Two answers, going on in our blue; Escape and a press beside the
   box are Not now. Styles: styles/pages.css, "A question before something happens". */

let shown = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const close = () => {
  shown = false;
  changed();
};

/** A press on Sign in: first where it happens and what the account keeps, then the browser. */
export function askSignIn(): void {
  shown = true;
  changed();
}

export default function SignInAsk() {
  const open = useSyncExternalStore(subscribe, () => shown);
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    go.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [open]);
  if (!open) return null;
  return createPortal(
    <>
      <div className="ux-dialog-scrim" data-scrim="true" onClick={close} />
      <div className="ux-dialog ux-ask si-ask rise-in" role="dialog" aria-modal="true" aria-labelledby="si-ask-title" aria-describedby="si-ask-words">
        <b id="si-ask-title">Sign in on hproxy.com</b>
        <p id="si-ask-words">Your browser opens hproxy.com. Sign in there and come back.</p>
        <p>Your profiles and their settings are then kept in your account, so you never lose them. They stay on this computer too.</p>
        <div className="ux-ask-do">
          <button type="button" className="ux-ask-no" onClick={close}>
            Not now
          </button>
          <button
            ref={go}
            type="button"
            className="ux-ask-yes"
            onClick={() => {
              close();
              void account.signIn();
            }}
          >
            Open hproxy.com
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

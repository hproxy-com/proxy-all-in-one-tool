import { ACCOUNT_LIVE, account, useAccount } from "../../lib/account";
import { askSignIn } from "./SignInAsk";
import { ROUND, offered, usePick } from "../../lib/picks";
import { cx } from "../ui";

/* The hproxy.com account where the person meets it (2026-12-26, lib/account.ts): while signed out a big blue bar over
   every page that keeps asking (since the evening of that day, in place of a small line in the side bar), and Help's bar, where the chat needs the account. Signing in opens the browser; until it
   comes back both say so and offer Cancel. Styles: styles/account.css. */

/** The one button: Sign in, or Cancel while the browser is open. */
function SignInPress({ className }: { className?: string }) {
  const a = useAccount();
  return a.waiting ? (
    <button type="button" className={cx("acct-btn is-quiet", className)} onClick={() => account.cancel()}>
      Cancel
    </button>
  ) : (
    <button type="button" className={cx("acct-btn", className)} onClick={askSignIn}>
      Sign in
    </button>
  );
}

/** Over every page while signed out: what an account brings, and Sign in. Nothing once signed in. */
export function SignInBar() {
  const a = useAccount();
  // Its looks (2026-12-27): A the blue card in the page; B (picked 2026-12-29) orange, hung from the top (square above,
  // round below), one big line and the button, as much room above it as below; C a blue strip.
  const look = usePick("signin");
  const big = look === "B";
  if (!ACCOUNT_LIVE || !a.ready || a.signedIn) return null;
  return (
    <div className="acct-bar" role="region" aria-label="Your HProxy account" data-look={look === "B" || look === "C" ? look : undefined}>
      {/* The round's marker holds no room in the bar (styles/dash.css .dash-marks). */}
      {ROUND && offered("signin") && (
        <div className="dash-marks" aria-hidden="true">
          <div data-vs-section="signin" data-vs-label="Sign-in bar" data-vs-quiet>
            <span data-vs-variant="A" data-vs-name="Today: a blue card" data-vs-shown />
            <span data-vs-variant="B" data-vs-name="Orange, hung from the top, one big line" />
            <span data-vs-variant="C" data-vs-name="A strip from edge to edge, our blue" />
          </div>
        </div>
      )}
      <p className="acct-bar-words">
        <b>{a.waiting ? "Finish signing in on hproxy.com" : big && a.error ? a.error : "Sign in to unlock more"}</b>
        {!big && <span>{a.error ?? "Chat with support and keep your profiles in your account. It's free."}</span>}
      </p>
      <SignInPress className="acct-btn--bar" />
    </div>
  );
}

/** Help's bar while signed out: the chat needs an account. */
export function HelpSignIn() {
  const a = useAccount();
  return (
    <div className="ux-help-bar acct-help">
      <p className="acct-help-words">
        {a.waiting ? "Finish signing in on hproxy.com." : "Sign in to chat with us. It's free."}
        {a.error && <span className="acct-error">{a.error}</span>}
      </p>
      <SignInPress />
    </div>
  );
}

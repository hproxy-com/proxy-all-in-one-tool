/* BROWSER PREVIEW ONLY. A stand-in for the hproxy.com account (src-tauri/src/account.rs), so Help's sign-in, the side
   bar's line and Settings can be looked at without the app: Sign in "opens the browser" and comes back signed in as an
   example address a moment later; Cancel stops it. `?account=in` starts signed in. Nothing in here may be imported by
   production code paths. */

import type { AccountView, RemoteProfiles } from "./tauri";

const EXAMPLE = "you@example.com";
const startsIn = typeof location !== "undefined" && new URLSearchParams(location.search).get("account") === "in";
let view: AccountView = startsIn ? { signedIn: true, email: EXAMPLE } : { signedIn: false };
let stop: (() => void) | null = null;

const listeners = new Set<(v: AccountView) => void>();
const tell = () => {
  for (const cb of listeners) cb(view);
};

export function onDemoAccount(cb: (v: AccountView) => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

export function demoAccountStatus(): AccountView {
  return view;
}

/** As the app: waits for "the browser", here a few seconds, then signed in. */
export function demoAccountSignIn(): Promise<AccountView> {
  stop?.();
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      stop = null;
      view = { signedIn: true, email: EXAMPLE };
      tell();
      resolve(view);
    }, 2600);
    stop = () => {
      clearTimeout(t);
      stop = null;
      reject("stopped");
    };
  });
}

export function demoAccountSignInCancel(): void {
  stop?.();
}

/* The account's copy of the profiles, as hproxy.com would keep it, for this tab. */
let kept: RemoteProfiles = { profiles: [], updatedAt: null };

/* For the preview's tests: the copy read, and changed as the site's page would change it. */
if (typeof window !== "undefined")
  (window as unknown as { __accountCopy?: object }).__accountCopy = {
    get: () => kept,
    set: (doc: RemoteProfiles) => {
      kept = { ...doc, updatedAt: Date.now() };
    },
  };

export function demoProfilesGet(): RemoteProfiles | null {
  return view.signedIn ? kept : null;
}

export function demoProfilesPut(doc: RemoteProfiles): RemoteProfiles {
  if (!view.signedIn) throw "signed out";
  kept = { profiles: doc.profiles, active: doc.active, updatedAt: Date.now() };
  return kept;
}

export function demoAccountSignOut(): AccountView {
  view = { signedIn: false };
  tell();
  return view;
}

import { useSyncExternalStore } from "react";
import { supportChat } from "./supportChat";
import { accountSignIn, accountSignInCancel, accountSignOut, accountStatus, onAccountChanged, type AccountView } from "./tauri";

/* The person's hproxy.com account in the window (2026-12-26; the app's half: src-tauri/src/account.rs). Signing in
   happens in the browser: the app waits for it, the window shows "Finish in your browser" with a Cancel. Help's chat
   needs the account; everything else works without one. Signing out forgets the chat's thread on this computer too. */

export { ACCOUNT_LIVE } from "./accountOffer";

export type AccountState = {
  /** The app answered whether someone is signed in. */
  ready: boolean;
  signedIn: boolean;
  email?: string;
  /** A sign-in waits for the browser. */
  waiting: boolean;
  /** Why the last sign-in or sign-out did not work, in words. */
  error: string | null;
};

const START: AccountState = { ready: false, signedIn: false, waiting: false, error: null };

/** A refusal from the app, in words: Tauri hands the Rust error over as the string itself. */
const words = (e: unknown): string => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e));

function createAccount() {
  let state = START;
  let started = false;
  const listeners = new Set<() => void>();
  const set = (next: AccountState) => {
    state = next;
    for (const fn of listeners) fn();
  };
  /** What the app says now. A person who was signed in and is not any more: the chat forgets their thread. */
  const take = (v: AccountView) => {
    const was = state.signedIn;
    set({ ready: true, signedIn: v.signedIn, email: v.email, waiting: false, error: null });
    if (was && !v.signedIn) supportChat.forget();
  };
  const start = () => {
    if (started) return;
    started = true;
    void onAccountChanged(take);
    void accountStatus()
      .then(take)
      .catch(() => set({ ...state, ready: true }));
  };

  return {
    subscribe(fn: () => void): () => void {
      start();
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    snapshot(): AccountState {
      return state;
    },
    /** Sign in in the browser; the window shows the wait until it comes back or is called off. */
    async signIn(): Promise<void> {
      if (state.waiting) return;
      set({ ...state, waiting: true, error: null });
      try {
        take(await accountSignIn());
      } catch (e) {
        const why = words(e);
        set({ ...state, waiting: false, error: why === "stopped" ? null : why });
      }
    },
    /** Stop waiting for the browser. */
    cancel(): void {
      void accountSignInCancel();
    },
    async signOut(): Promise<void> {
      try {
        take(await accountSignOut());
      } catch (e) {
        set({ ...state, error: words(e) });
      }
    },
  };
}

export const account = createAccount();

export function useAccount(): AccountState {
  return useSyncExternalStore(account.subscribe, account.snapshot);
}

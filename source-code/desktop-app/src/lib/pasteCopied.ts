/* "Paste what I copied": the big button over an empty box, on the add screen (components/connect/useAdding.ts) and in
   the Checker. One press brings the list that was copied; when there is none it says why, in the box's own words. */

import { readBox } from "./adding";
import { readCopied } from "./tauri";

/** Why a press brought nothing; `at` is the moment, so the same words come up anew with each press. */
export type Nothing = { title: string; words: string; at: number };

/** A Mac may ask its owner when a program reads the clipboard by itself (since 15.4), so there a press alone reads it. */
export const onMac = (): boolean => /Macintosh/.test(navigator.userAgent);

export async function pasteCopied(): Promise<string | Nothing> {
  const nothing = (title: string, words: string): Nothing => ({ title, words, at: Date.now() });
  let copied: string;
  try {
    copied = await readCopied();
  } catch {
    return nothing(`Press ${onMac() ? "⌘V" : "Ctrl+V"} to paste.`, "The clipboard could not be read from here.");
  }
  if (!copied.trim()) return nothing("Nothing is copied yet.", "Copy the list where you got it, then come back here.");
  if (!readBox(copied).lines.length) return nothing("That isn't a proxy list.", "What you copied holds no proxy. One looks like 198.51.100.7:8080.");
  return copied;
}

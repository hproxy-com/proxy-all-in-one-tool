/* A copy that says it copied, and only when it did. copyText (lib/tauri.ts) says whether the words reached the
   clipboard; this keeps the answer on the button that was pressed until the next copy, so nobody has to catch a
   word that fades. */

import { useCallback, useState } from "react";
import { copyText } from "./tauri";

export type Copied = { key: string; ok: boolean } | null;

export function useCopied() {
  const [said, setSaid] = useState<Copied>(null);
  const copy = useCallback((key: string, text: string) => {
    void copyText(text).then((ok) => setSaid({ key, ok }));
  }, []);
  /** What the button `key` says: `idle` until it is pressed, then whether it worked. */
  const word = (key: string, idle: string): string => (said?.key !== key ? idle : said.ok ? "Copied" : "Not copied");
  /** "yes" once it reached the clipboard, "no" when it did not: for the mark and the colour. */
  const did = (key: string): "yes" | "no" | undefined => (said?.key !== key ? undefined : said.ok ? "yes" : "no");
  const clear = useCallback(() => setSaid(null), []);
  return { copy, word, did, clear };
}

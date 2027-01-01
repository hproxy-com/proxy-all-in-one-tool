import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lineId, linesToKeep, readBox, type Batch, type Box } from "../../lib/adding";
import { mergeLines } from "../../lib/connect";
import { onMac, pasteCopied, type Nothing } from "../../lib/pasteCopied";
import type { ProxyView } from "../../lib/places";
import { importProxyFile, isTauri, readCopied } from "../../lib/tauri";
import type { View } from "../TitleBar";

/* Adding proxies (AddScreen.tsx), above the pages: the Dashboard and the Proxies page show the same box and the same
   test, and neither is lost by a look at another page.

   What was copied is the fastest way in. The big button takes it, and while the app waits for proxies (a first start,
   or the add screen open and empty) it looks at the clipboard when you come back to the window: a list copied there is
   in the box already, one press from being added. It is read on this computer only, nothing of it is kept unless you
   add it, and nothing is sent to a proxy in it before you press (PRIVACY.md, "What never leaves"). */

/** A press that brings a list in look K (Paste your proxies, a file, a paste on another page): the list goes into the
    list as soon as it is there (AddInList.tsx). Typing, and what was only seen on the clipboard, wait for a press. */
let addNext = 0;
export const addOnArrival = () => {
  addNext = Date.now();
};
export const arrivesNow = (): boolean => Date.now() - addNext < 4_000;
export const arrived = () => {
  addNext = 0;
};

/** A longer text than this is no list of proxies someone copied, and is not looked through by itself. */
const LOOK_MOST = 2_000_000;

export type Adding = {
  /** The page on screen: the add screen is drawn there alone, though the Proxies page stays alive behind others. */
  page: View;
  /** The page it was opened on, when it was (a first start shows it without a press). */
  on: View | null;
  text: string;
  setText: (v: string) => void;
  box: Box;
  /** The box holds what was found on the clipboard, without a press. */
  found: boolean;
  /** Why the last press of Paste put nothing in it. */
  nothing: Nothing | null;
  /** The list added last, while its test is watched, and the page it is watched on. */
  batch: (Batch & { on: View }) | null;
  /** How many more the list holds. */
  room: number;
  /** Open it on this page, with what is copied when that is proxies. */
  open: (page: View) => void;
  /** The big button over an empty box. */
  paste: () => void;
  /** Text pasted anywhere on the page, or dropped: into the box. */
  take: (text: string, page: View) => void;
  upload: () => void;
  /** Keep what is in the box and test it; `connect`: the only one, connected through at once. */
  add: (page: View, connect?: boolean) => void;
  /** The list added last, tested once more; `only`: the ones of it that have no answer yet. */
  again: (only?: string[]) => void;
  clear: () => void;
  /** Away with it: the list, or the Dashboard, is back. */
  close: () => void;
};

/** Whether the clipboard may be looked at without a press: in the app it may (src-tauri/src/lib.rs gives the window
    that right), in a browser only once it was allowed, never by a question out of nowhere. */
async function mayLook(): Promise<boolean> {
  if (onMac()) return false;
  if (isTauri()) return true;
  try {
    const p = await navigator.permissions.query({ name: "clipboard-read" as PermissionName });
    return p.state === "granted";
  } catch {
    return false;
  }
}

/** The ids in the list: a new set only when the list holds others, not with every answer of a test. */
function useIds(proxies: ProxyView[]): ReadonlySet<string> {
  const kept = useRef<{ list: ProxyView[]; ids: ReadonlySet<string> }>({ list: [], ids: new Set() });
  const was = kept.current;
  if (was.list !== proxies) {
    const same = was.list.length === proxies.length && was.list.every((p, i) => p.id === proxies[i].id);
    kept.current = { list: proxies, ids: same ? was.ids : new Set(proxies.map((p) => p.id)) };
  }
  return kept.current.ids;
}

export function useAdding({
  proxies,
  room,
  waiting,
  page,
  keep,
  test,
  connect,
}: {
  proxies: ProxyView[];
  room: number;
  /** Nothing is saved yet and the add screen stands open by itself. */
  waiting: boolean;
  page: View;
  /** Save lines; the ids of the ones saved now. */
  keep: (lines: string[]) => Promise<string[]>;
  test: (ids: string[]) => void;
  connect: (id: string) => void;
}): Adding {
  const [on, setOn] = useState<View | null>(null);
  const [text, setTextState] = useState("");
  const [found, setFound] = useState(false);
  const [nothing, setNothing] = useState<Nothing | null>(null);
  const [batch, setBatch] = useState<Adding["batch"]>(null);

  const saved = useIds(proxies);
  const box = useMemo(() => readBox(text, saved), [text, saved]);

  const setText = (v: string) => {
    setTextState(v);
    setFound(false);
    setNothing(null);
  };

  /* The clipboard, looked at without a press. What was offered is not offered again: cleared or added, it was seen.
     Only a mark of it is kept, for it holds logins. Nothing is ever put over something in the box. */
  const offered = useRef("");
  const seen = (what: string) => {
    if (what) offered.current = lineId(what);
  };
  const inBox = useRef(text);
  inBox.current = text;
  const look = useCallback(async () => {
    if (!(await mayLook())) return;
    const copied = await readCopied().catch(() => "");
    if (!copied.trim() || copied.length > LOOK_MOST || lineId(copied) === offered.current || !readBox(copied, saved).fresh) return;
    if (inBox.current.trim()) return;
    seen(copied);
    setTextState(copied);
    setFound(true);
    setNothing(null);
  }, [saved]);
  const empty = !text.trim() && !batch;
  const looking = empty && (waiting || on === page);
  useEffect(() => {
    if (!looking) return;
    if (document.hasFocus()) void look();
    const back = () => void look();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [looking, look]);

  const paste = () =>
    void pasteCopied().then((copied) => {
      if (typeof copied !== "string") return setNothing(copied);
      seen(copied);
      setText(mergeLines(text, copied));
    });

  const take = (more: string, where: View) => {
    if (!more.trim()) return;
    setBatch(null);
    setOn(where);
    setText(mergeLines(text, more));
  };

  const add = async (where: View, now = false) => {
    const lines = linesToKeep(box, saved, room);
    if (!lines.length) return;
    seen(text);
    const at = Date.now();
    // It stands open on its page from now on: a first start is none any more the moment the first one is kept.
    if (!now) setOn(where);
    const ids = await keep(lines);
    // Not kept (the app says why above the list): the box still has them.
    if (!ids.length) return;
    setTextState("");
    setFound(false);
    setNothing(null);
    if (now) {
      setOn(null);
      connect(ids[0]);
      return;
    }
    setBatch({ ids, at, on: where });
    test(ids);
  };

  const close = () => {
    setOn(null);
    setBatch(null);
    setNothing(null);
    seen(text);
    setTextState("");
    setFound(false);
  };

  // Another page: what was open or watched on this one is done with; a text half put together stays.
  useEffect(() => {
    setOn((o) => (o === page ? o : null));
    setBatch((b) => (b && b.on !== page ? null : b));
  }, [page]);

  return {
    page,
    on,
    text,
    setText,
    box,
    found,
    nothing,
    batch,
    room,
    open: (where) => {
      setBatch(null);
      setNothing(null);
      setOn(where);
    },
    paste,
    take,
    upload: () =>
      void importProxyFile()
        .then((t) => {
          if (t?.trim()) setText(mergeLines(text, t));
        })
        .catch(() => {}),
    add: (where, now) => void add(where, now),
    again: (only) => {
      if (!batch) return;
      if (!only) setBatch({ ...batch, at: Date.now() });
      test(only ?? batch.ids);
    },
    clear: () => {
      seen(text);
      setText("");
    },
    close,
  };
}

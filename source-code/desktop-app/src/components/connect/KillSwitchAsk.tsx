import { useEffect, useRef, useSyncExternalStore } from "react";

/* Turning the kill switch off is asked first, wherever it is switched (the sidebar's foot, Settings, the Connect
   card): with it off, a proxy that stops answering sends the browser and the apps back out on the computer's own
   address, which is exactly what someone with the switch on wanted never to happen. One question, two big answers,
   keeping it on is the one in blue; Escape and a press beside the box keep it on too. */

let answer: ((off: boolean) => void) | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** Ask, and settle with true when it is to go off. A second ask while one is open answers the first with no. */
export function askKillSwitchOff(): Promise<boolean> {
  answer?.(false);
  return new Promise((settle) => {
    answer = (off) => {
      answer = null;
      changed();
      settle(off);
    };
    changed();
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export default function KillSwitchAsk() {
  const open = useSyncExternalStore(subscribe, () => answer !== null);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    keep.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      answer?.(false);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [open]);
  if (!open) return null;
  return (
    <>
      <div className="ux-dialog-scrim" data-scrim="true" onClick={() => answer?.(false)} />
      <div className="ux-dialog ks-ask rise-in" role="alertdialog" aria-modal="true" aria-labelledby="ks-ask-title" aria-describedby="ks-ask-words">
        <b id="ks-ask-title">Turn off the kill switch?</b>
        <p id="ks-ask-words">If your proxy stops answering, your browser and apps go out on your own IP address until it is back.</p>
        <div className="ks-ask-do">
          <button type="button" className="ks-ask-off" onClick={() => answer?.(true)}>
            Turn it off
          </button>
          <button ref={keep} type="button" className="ks-ask-keep" onClick={() => answer?.(false)}>
            Keep it on
          </button>
        </div>
      </div>
    </>
  );
}

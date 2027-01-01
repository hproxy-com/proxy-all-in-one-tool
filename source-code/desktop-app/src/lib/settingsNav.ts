/* Opening Settings at one of its sections from elsewhere (2026-12-26: the profile menu's "Edit profiles" opens the
   list of profiles). The section is kept where Settings reads it when it opens, and a Settings already open hears it.
   `focus`: an id the section puts the cursor in (a profile just added, its name). */

const KEY = "hproxy-settings-section";
const EVENT = "hproxy-settings-section";

export type SectionAsk = { id: string; focus?: string };

let pending: SectionAsk | null = null;

export function openSettingsSection(ask: SectionAsk): void {
  pending = ask;
  try {
    localStorage.setItem(KEY, ask.id);
  } catch {
    /* not kept: the event still reaches an open Settings */
  }
  window.dispatchEvent(new CustomEvent<SectionAsk>(EVENT, { detail: ask }));
}

/** What was asked and not yet taken (a Settings that opens after the ask). */
export function takeSectionAsk(): SectionAsk | null {
  const a = pending;
  pending = null;
  return a;
}

export function onSectionAsk(cb: (ask: SectionAsk) => void): () => void {
  const on = (e: Event) => {
    pending = null;
    cb((e as CustomEvent<SectionAsk>).detail);
  };
  window.addEventListener(EVENT, on);
  return () => window.removeEventListener(EVENT, on);
}

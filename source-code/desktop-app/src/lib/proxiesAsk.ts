/* What the Proxies page's top right asks of the list under it: Add and Paste what I copied on My proxies, New
   group and the same paste on Groups. The buttons sit in the page's head (ProxiesPage.tsx) and what they open
   lives in the list (Destinations.tsx), so a press is an event the list listens for. */

export const PROXIES_ASK = "hproxy:proxies-ask";
export type ProxiesAsk = "paste" | "add" | "group" | "paste-group";

export function askProxies(what: ProxiesAsk): void {
  window.dispatchEvent(new CustomEvent<ProxiesAsk>(PROXIES_ASK, { detail: what }));
}

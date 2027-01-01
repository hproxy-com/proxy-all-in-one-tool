/* ============================================================
   sites.js: a site read the way a person writes it (a name, a
   pasted link, an address, a range), and whether a site covers a
   host, as the other apps read them (proxy-engine/hproxy-relay/src/
   routes.rs). Until 1.1.0 it also held the extension's "all / all
   except / only these" rule and the script for it; since 1.2.0 the
   rules and the one script are routes.js's, which reads sites here.

   A plain script that sets one global, not a module: the worker is
   a classic one and cannot import (the popup loads it too).
   ============================================================ */

(() => {
  const IP = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/;

  /** One site from what a person wrote: a name, an address, a range, or a pasted link. */
  function siteOf(word) {
    const w = word.trim().toLowerCase();
    if (IP.test(w)) return w;
    let name = w.includes("://") ? w.slice(w.indexOf("://") + 3) : w;
    name = name.split(/[/?#]/)[0];
    name = name.slice(name.lastIndexOf("@") + 1).split(":")[0];
    name = name.replace(/^\*\./, "").replace(/^\.+|\.+$/g, "");
    const fits = name.includes(".") && name.split(".").every((part) => /^[a-z0-9-]+$/.test(part));
    return fits ? name : null;
  }

  /** What a person wrote, as sites; the words that are none come back apart. */
  function read(text) {
    const sites = [];
    const wrong = [];
    for (const word of String(text || "").split(/[\s,;]+/)) {
      if (!word) continue;
      const site = siteOf(word);
      if (site === null) wrong.push(word);
      else if (!sites.includes(site)) sites.push(site);
    }
    return { sites, wrong };
  }

  /** Whether `site` covers `host`: the name itself, or anything under it. */
  const covers = (site, host) => host === site || host.endsWith(`.${site}`);

  globalThis.HPROXY_SITES = { read, covers };
})();

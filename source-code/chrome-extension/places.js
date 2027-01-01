/* ============================================================
   YOUR OWN PROXIES: what a saved proxy is, and the computer app's ways
   of adding and keeping them (1.0.7). Shared by the worker
   (background.js, importScripts), the popup and the "Your proxies" page
   (a plain <script> before their modules), and the unit tests
   (tests/places.test.mjs), as expiry.js is: one frozen object,
   globalThis.HPROXY_PLACES.

   Ported from the computer app, words included, so a person meets the
   same words in both: desktop-app/src/lib/review.ts (a pasted list,
   tested before it is kept), lib/pastes.ts (every paste its own group),
   lib/connect.ts (the four orders, the lines of a box), lib/places.ts
   (what a row says about its last check).

   ⚠️ ONE IDENTITY PER SAVED PROXY (keyOf). Until 1.0.7 a saved proxy was
   its host:port, so ten sticky sessions on one gateway, one address with
   ten logins (how HProxy's own lines look), were kept as ONE. The login's
   user is part of the identity now; a proxy without a login keeps the old
   key, and a key written before 1.0.7 still finds its proxy (findSaved).

   ⚠️ CHROME KEEPS ONE LOGIN PER PROXY ADDRESS (measured 2026-11-10 in
   Chrome for Testing): once a gateway accepted session A's login, Chrome
   sends it again for that address, new tunnels included, without asking,
   until Chrome restarts. The worker makes it forget that login before
   another one goes to the address (background.js, forgetLogins), so a list
   is tested line by line, two lines of one address never in the same batch
   (takeBatch). One case stays out (testPlan): a line at the address the
   connection in use goes through, with another login.
   ============================================================ */
(() => {
  /** How many proxies a browser keeps (the app keeps 10 000; a popup draws every row). */
  const MAX_SAVED = 1000;
  const MAX_NAME = 60;
  const MAX_NOTE = 500;
  /** How many lines of a pasted list are tested; the rest are added untested. */
  const REVIEW_TESTS = 300;
  /** How long Restore stays after a removal. */
  const UNDO_MS = 5000;

  /** host:port, an IPv6 address in brackets. */
  function addressOf(p) {
    const host = String(p?.host || "").replace(/^\[|\]$/g, "");
    return `${host.includes(":") ? `[${host}]` : host}:${Number(p?.port)}`;
  }

  /** The address as Chrome tells proxies apart, for the logins it keeps: the host in lower case. */
  function chromeAddressOf(p) {
    return addressOf({ host: String(p?.host || "").toLowerCase(), port: p?.port });
  }

  /** What a saved proxy is: its address, with its login's user when it has one. */
  function keyOf(p) {
    const address = addressOf(p);
    return p?.username ? `${p.username}@${address}` : address;
  }

  /** The address part of a key, old (host:port) or new (user@host:port). */
  function addressOfKey(key) {
    const k = String(key || "");
    const at = k.lastIndexOf("@");
    return at === -1 ? k : k.slice(at + 1);
  }

  /** The saved proxy a key names. A key written before 1.0.7 was host:port: it finds the first
      proxy at that address, as it did then. */
  function findSaved(list, key) {
    if (!key || !Array.isArray(list)) return null;
    return list.find((x) => keyOf(x) === key) || (key.includes("@") ? null : list.find((x) => addressOf(x) === key)) || null;
  }

  /** The lines of a box or a paste: one per line, trimmed, the empty ones left out. */
  function listLines(text) {
    return String(text || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
  }

  /** A box's text with more lines after it (a dropped or chosen file): what was typed stays as
      typed, and only the lines it does not hold yet are added. */
  function mergeLines(had, more) {
    const have = new Set(listLines(had));
    const added = [...new Set(listLines(more))].filter((l) => !have.has(l));
    if (!added.length) return had;
    const kept = String(had || "").replace(/\s+$/, "");
    return kept ? `${kept}\n${added.join("\n")}` : added.join("\n");
  }

  /** A box's text without the lines that were kept: the rest stays as typed. */
  function withoutLines(text, gone) {
    const out = new Set((gone || []).map((l) => l.trim()));
    const kept = String(text || "")
      .split(/\r?\n/)
      .filter((l) => !out.has(l.trim()));
    while (kept.length && !kept[0].trim()) kept.shift();
    while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
    return kept.join("\n");
  }

  /* The protocols to try for a line, in order (moved here from popup.js in 1.0.7, for the page too).
     ⚠️ Chrome CANNOT send a username and password to a SOCKS proxy: a line with a login goes over
     HTTP first, and SOCKS5 after it only for a proxy locked to the person's address, which ignores
     the login. Without a login SOCKS5 goes first, as it carries everything cleanly. The protocol the
     line names itself (socks5://...) is tried before all of them. */
  function schemesToTry(hint, hasAuth) {
    const order = hasAuth ? ["http", "socks5"] : ["socks5", "http", "socks4"];
    return [...new Set([hint, ...order].filter(Boolean))].slice(0, 3);
  }

  /** The lines of a list, each read the way the popup reads one: `parse` is line.js's parseLine,
      `twinPort` gateways.js's httpTwinPort (a SOCKS5 line of ours with a login goes to its gateway's
      HTTP port). Both are handed in, as this file also runs in the worker, which loads no modules.
      The same proxy twice is one. Moved here from proxies.js in 1.1.0, for the popup's lists too. */
  function readLines(lines, parse, twinPort) {
    const items = [];
    const bad = [];
    const seen = new Set();
    for (const line of lines) {
      const p = parse(line);
      if (!p || p.error) {
        bad.push({ line, why: p?.error || "not a proxy" });
        continue;
      }
      const hasAuth = !!p.username;
      const twin = hasAuth ? twinPort(p.host, p.port) : null;
      const item = {
        line,
        host: p.host,
        port: Number(twin || p.port),
        username: p.username || "",
        password: p.password || "",
        schemes: twin ? ["http"] : schemesToTry(p.scheme, hasAuth),
      };
      item.key = keyOf(item);
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      items.push(item);
    }
    return { items, bad };
  }

  /* ── Testing a list ────────────────────────────────────────────────── */

  /** Why a line is left untested: it is at the address the connection in use goes through, with
      another login. Testing it would move the pages there to that login meanwhile. */
  const ON_YOUR_CONNECTION = "Not tested while you're connected through this address: Chrome uses one login per address at a time";

  /* How many sessions of one gateway a test takes. Between two of them the worker makes Chrome
     forget a login, and that cuts every HTTP/2 transfer in flight in the whole browser (measured
     2026-11-10: a download from dl.google.com stopped with "network error"; without it, it finished).
     Twenty sessions of one gateway would cut the person's other tabs nineteen times in half a minute;
     three cut them twice at most, and still show whether the gateway takes the login. */
  const SESSIONS_PER_GATEWAY = 3;
  const MORE_OF_THE_GATEWAY = `Not tested: ${SESSIONS_PER_GATEWAY} sessions of this gateway were, one login at a time`;

  /** Which lines of a list get tested: every one, but those at the address of the proxy in use
      (`inUse`) with another login, and past the first few of one gateway (SESSIONS_PER_GATEWAY).
      Returns the lines tested and, for each line left out, why. */
  function testPlan(items, inUse = null) {
    const here = inUse?.host ? chromeAddressOf(inUse) : null;
    const tested = [];
    const notTested = new Map();
    const perAddress = new Map();
    for (const it of items) {
      const address = chromeAddressOf(it);
      if (here && address === here && String(it.username || "") !== String(inUse.username || "")) {
        notTested.set(it.key, ON_YOUR_CONNECTION);
        continue;
      }
      const n = (perAddress.get(address) || 0) + 1;
      perAddress.set(address, n);
      if (n > SESSIONS_PER_GATEWAY) notTested.set(it.key, MORE_OF_THE_GATEWAY);
      else tested.push(it);
    }
    return { tested, notTested };
  }

  /** The next batch of a test queue ({ item } entries), taken out of it: up to `size`, in order,
      never two of one address (one lane each, and Chrome gives an address one login at a time).
      Lines of an address already in the batch wait for the next one. */
  function takeBatch(queue, size) {
    const batch = [];
    const used = new Set();
    for (let i = 0; i < queue.length && batch.length < size; ) {
      const address = chromeAddressOf(queue[i].item);
      if (used.has(address)) {
        i++;
        continue;
      }
      used.add(address);
      batch.push(queue.splice(i, 1)[0]);
    }
    return batch;
  }

  /* ── The review's words (desktop-app lib/review.ts) ────────────────── */

  const spaced = (n) => Number(n).toLocaleString("en-US");

  /** What the box says about what is in it, counting only the lines read as proxies. */
  function boxWords(ready) {
    return ready ? `${spaced(ready)} ready to test` : "";
  }

  function notProxyWords(n) {
    return n === 1 ? "1 line isn't a proxy" : `${spaced(n)} lines aren't proxies`;
  }

  /** Where a review stands. `settled`: tested to the end, or the wait skipped. */
  function countReview(keys, tests, skipped, planned = keys.length) {
    const n = keys.length;
    let worked = 0;
    let failed = 0;
    for (const k of keys) {
      const t = tests.get(k);
      if (t?.ok) worked += 1;
      else if (t) failed += 1;
    }
    const done = worked + failed >= Math.min(planned, REVIEW_TESTS);
    return { n, worked, failed, untested: n - worked - failed, done, settled: done || !!skipped };
  }

  /** Once settled, the ones that work first, then the untested, the failed last; until then the
      newest answer on top and the ones waiting under them, so the progress is in sight. */
  function reviewOrder(keys, tests, settled) {
    if (!settled) {
      const here = new Set(keys);
      const answered = [...tests.keys()].filter((k) => here.has(k)).reverse();
      return [...answered, ...keys.filter((k) => !tests.has(k))];
    }
    return [...keys.filter((k) => tests.get(k)?.ok), ...keys.filter((k) => !tests.has(k)), ...keys.filter((k) => tests.get(k)?.ok === false)];
  }

  const works = (w) => `${spaced(w)} ${w === 1 ? "works" : "work"}`;

  function reviewStatus(c) {
    const counted = `${works(c.worked)} · ${spaced(c.failed)} failed`;
    const answered = c.worked + c.failed;
    if (!c.settled) return answered ? counted : c.n === 1 ? "Waiting for its answer" : "Waiting for the first answers";
    if (c.untested) return answered ? `${counted} · ${spaced(c.untested)} not tested` : `${spaced(c.untested)} not tested`;
    if (c.failed === c.n) return c.n === 1 ? "It failed" : c.n === 2 ? "Both failed" : `All ${c.n} failed`;
    if (c.failed) return counted;
    return c.n === 1 ? "It works" : c.n === 2 ? "Both work" : `All ${c.n} work`;
  }

  /** The add step's buttons: the main one leaves out the ones that failed, the second takes all of
      them anyway; when all failed, adding them anyway is the only way on. */
  function addLabels(c) {
    const anyway = c.n === 1 ? "Add anyway" : `Add all anyway (${spaced(c.n)})`;
    if (c.failed === c.n) return { main: anyway, mainTakesFailed: true, anyway: null };
    if (!c.failed) return { main: c.n === 1 ? "Add it" : `Add all (${spaced(c.n)})`, mainTakesFailed: true, anyway: null };
    const main = c.untested ? `Add all but the failed (${spaced(c.n - c.failed)})` : `Add working (${spaced(c.worked)})`;
    return { main, mainTakesFailed: false, anyway };
  }

  function linesToAdd(keys, tests, takeFailed) {
    return takeFailed ? keys : keys.filter((k) => tests.get(k)?.ok !== false);
  }

  /** One name for all, numbered: "Shop 1", "Shop 2" …; one proxy keeps the name as it is. */
  function numberedNames(base, count) {
    const name = String(base || "").trim();
    if (!name || count <= 0) return [];
    return count === 1 ? [name] : Array.from({ length: count }, (_, i) => `${name} ${i + 1}`);
  }

  function namesPreview(base, count) {
    const names = numberedNames(base, count);
    return names.length <= 4 ? names.join(", ") : `${names.slice(0, 3).join(", ")} … ${names[names.length - 1]}`;
  }

  const NAME_EXAMPLES = Object.freeze([
    "Instagram account",
    "TikTok shop",
    "Sneaker bot",
    "eBay store",
    "Facebook ads",
    "Work laptop",
    "YouTube channel",
    "Amazon seller",
    "Reddit account",
    "Price checks",
    "Client A",
    "Shopify store",
    "Discord bot",
    "SEO tracking",
    "LinkedIn",
    "Gaming",
  ]);
  const nameExample = (seed, i = 0) => NAME_EXAMPLES[Math.abs(Math.floor(seed) + i) % NAME_EXAMPLES.length];

  /* ── Every paste its own group (desktop-app lib/pastes.ts) ─────────── */

  const ONE_AT_A_TIME = "one-at-a-time";

  /** The name every proxy of a paste carries, its number taken off: "Shop" for "Shop 1" … "Shop 12". */
  function sharedName(list) {
    const bases = list.map((p) => String(p.name || "").replace(/\s+\d+$/, "").trim());
    return bases[0] && bases.every((b) => b === bases[0]) ? bases[0] : "";
  }

  /** The pastes of a list in the list's own order: a paste stands where its first proxy does. A
      paste is the proxies saved in one go, stamped with one `addedAt`; a proxy saved on its own
      (or before 1.0.7, with none) goes with the ones added one at a time. */
  function pastesOf(list) {
    const together = new Map();
    for (const p of list) if (p.addedAt) together.set(p.addedAt, (together.get(p.addedAt) || 0) + 1);
    const pastes = new Map();
    for (const p of list) {
      const paste = !!p.addedAt && (together.get(p.addedAt) || 0) > 1;
      const key = paste ? `paste-${p.addedAt}` : ONE_AT_A_TIME;
      let at = pastes.get(key);
      if (!at) {
        at = { key, addedAt: paste ? p.addedAt : 0, name: "", proxies: [] };
        pastes.set(key, at);
      }
      at.proxies.push(p);
    }
    for (const paste of pastes.values()) if (paste.key !== ONE_AT_A_TIME) paste.name = sharedName(paste.proxies);
    return [...pastes.values()];
  }

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /** "today at 14:05", "yesterday at 09:12", "19 Oct at 03:12", "19 Oct 2025 at 03:12". */
  function pastedWhen(at, now = Date.now()) {
    const d = new Date(at);
    const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const day = (x) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
    const today = new Date(now);
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (day(d) === day(today)) return `today at ${time}`;
    if (day(d) === day(yesterday)) return `yesterday at ${time}`;
    const year = d.getFullYear() === today.getFullYear() ? "" : ` ${d.getFullYear()}`;
    return `${d.getDate()} ${MONTHS[d.getMonth()]}${year} at ${time}`;
  }

  function pasteTitle(paste, now = Date.now()) {
    if (paste.key === ONE_AT_A_TIME) return "Added one at a time";
    return paste.name || `Pasted ${pastedWhen(paste.addedAt, now)}`;
  }

  /* ── The four orders (desktop-app lib/connect.ts) ──────────────────── */

  const SAVED_SORTS = Object.freeze([
    ["recent", "Recently used"],
    ["fastest", "Fastest first"],
    ["name", "By name"],
    ["expiring", "Expires soonest"],
  ]);
  const isSavedSort = (v) => SAVED_SORTS.some(([s]) => s === v);

  /** What a row is called: its name, else its address. */
  const titleOf = (p) => (p.name ? String(p.name) : addressOf(p));

  const speedRank = (p) => (!p.last ? 2 : !p.last.ok ? 3 : p.last.ms != null ? 0 : 1);

  /** "recent" is the order kept (used or added last on top); "fastest" the working ones first, the
      quickest on top; "name" by what each is called, numbers in number order; "expiring" the ones
      with a last day first, the soonest on top. Ties keep the kept order. */
  function sortSaved(list, sort) {
    if (sort === "recent") return list;
    const kept = new Map(list.map((p, i) => [p, i]));
    const byKept = (a, b) => kept.get(a) - kept.get(b);
    if (sort === "expiring") return [...list].sort((a, b) => (a.expires || "9999").localeCompare(b.expires || "9999") || byKept(a, b));
    if (sort === "fastest") {
      return [...list].sort(
        (a, b) => speedRank(a) - speedRank(b) || (a.last?.ms ?? Number.MAX_SAFE_INTEGER) - (b.last?.ms ?? Number.MAX_SAFE_INTEGER) || byKept(a, b),
      );
    }
    return [...list].sort((a, b) => titleOf(a).localeCompare(titleOf(b), "en", { numeric: true, sensitivity: "base" }) || byKept(a, b));
  }

  /** Fast under 0.8 s, fine under 2 s, slow after (the app's steps). */
  function speedOf(ms) {
    if (ms == null) return { bars: 1, word: "Slow" };
    if (ms < 800) return { bars: 3, word: "Fast" };
    if (ms < 2000) return { bars: 2, word: "Fine" };
    return { bars: 1, word: "Slow" };
  }

  /** The words a row says about its last check, or null when it found the proxy working. */
  function lastCheckWords(last) {
    if (!last) return null;
    if (!last.ok) return { text: last.why || "Not answering", tone: "danger" };
    return null;
  }

  /** The saved proxies whose name, note, address, user, country or protocol holds what was typed.
      Never a password. */
  function matchSaved(list, typed, countryName = (cc) => cc) {
    const q = String(typed || "").trim().toLowerCase();
    if (!q) return list;
    return list.filter((x) =>
      `${x.name || ""} ${keyOf(x)} ${x.country ? countryName(x.country) : ""} ${x.scheme || "http"} ${x.note || ""}`.toLowerCase().includes(q),
    );
  }

  /* ── The switch, New IP and Copy as URL (round 5) ─────────────────── */

  /** What the switch connects (the apps' rule, hproxy-places switch_place): your saved proxy used
      last, else the newest one you saved. Never a free proxy by itself (since 2026-10-17). The
      popup's switch and the on/off shortcut (background.js, onShortcut) both ask this. */
  function switchTargetOf(list, lastOwn, lastTarget) {
    if (!Array.isArray(list)) return null;
    const key = lastOwn?.key ?? (lastTarget?.kind === "pin" ? lastTarget.key : null);
    return findSaved(list, key) || list[0] || null;
  }

  /** New IP on your own proxies, and the timed change: the others of this proxy's paste
      (pastesOf: a paste is one group, the ones added one at a time another), in turn after it and
      round to the first. One whose last check failed comes after the rest. Empty: none other. */
  function pasteRing(list, key) {
    const here = findSaved(list, key);
    if (!here) return [];
    const paste = pastesOf(list).find((g) => g.proxies.includes(here));
    const all = paste ? paste.proxies : [];
    const at = all.indexOf(here);
    const ring = [...all.slice(at + 1), ...all.slice(0, at)];
    return [...ring.filter((p) => p.last?.ok !== false), ...ring.filter((p) => p.last?.ok === false)];
  }

  /** A saved proxy as one URL, for curl and code: scheme://user:password@host:port, the login
      written so any character in it survives. */
  function urlOf(p) {
    const scheme = String(p?.scheme || "http").toLowerCase();
    const login = p?.username ? `${encodeURIComponent(p.username)}${p.password ? `:${encodeURIComponent(p.password)}` : ""}@` : "";
    return `${scheme}://${login}${addressOf(p)}`;
  }

  /** A saved proxy as the line Export writes (1.0.8): read back exactly by the box and by the computer
      app (line.js, which splits at the LAST "@", so a password with @ : / # or a space survives; it
      keeps a percent sign as written, so this line is never percent-encoded, unlike urlOf). */
  function lineOf(p) {
    const scheme = String(p?.scheme || "http").toLowerCase();
    const login = p?.username ? `${p.username}${p.password ? `:${p.password}` : ""}@` : "";
    return `${scheme}://${login}${addressOf(p)}`;
  }

  /* ── Changing the saved list (round 7) ──────────────────────────────
     One writer applies these, one at a time, to the list as it is in storage at that moment
     (background.js, savedChange): the popup and the "Your proxies" page send the change, never a
     whole list. Until 1.0.8 every one of them read the list, changed it and wrote all of it back,
     so two changes close together undid each other, and every add cut the list at MAX_SAVED from
     the oldest end without a word. Each returns { list, result }: the list to write (null: nothing
     changed) and what the page is told. */

  /** What a full list says, for the ones that did not fit. */
  const LIST_FULL = `Your list holds ${MAX_SAVED.toLocaleString("en-US")} proxies at most. Remove some, then add these.`;

  /** Fields given as undefined are left out, so they never wipe what was kept. */
  const definedOf = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== undefined));

  /** Proxies kept: new ones first, in the order given; one saved before keeps what was written about
      it and its place in a paste (its addedAt) unless the entry brings its own. New ones beyond the
      room left are refused, never an older one dropped. `schemeGuess` stands in for a protocol only
      when neither the entry nor the proxy kept before names one. */
  function keepProxies(list, entries) {
    const before = new Map(list.map((x) => [keyOf(x), x]));
    let room = MAX_SAVED - list.length;
    const kept = [];
    const refused = [];
    const fresh = [];
    const seen = new Set();
    for (const raw of Array.isArray(entries) ? entries : []) {
      const { schemeGuess, ...entry } = raw || {};
      const key = keyOf(entry);
      if (!entry.host || !Number(entry.port) || seen.has(key)) continue;
      seen.add(key);
      const old = before.get(key);
      if (!old && room <= 0) {
        refused.push(key);
        continue;
      }
      if (!old) room -= 1;
      const next = { ...old, ...definedOf(entry), label: key };
      next.addedAt = entry.addedAt || old?.addedAt || Date.now();
      if (!next.scheme) next.scheme = schemeGuess || "http";
      fresh.push(next);
      kept.push(key);
    }
    if (!fresh.length) return { list: null, result: { kept, refused } };
    const moved = new Set(kept);
    return { list: [...fresh, ...list.filter((x) => !moved.has(keyOf(x)))], result: { kept, refused } };
  }

  /** What was written about saved proxies: { key: { name, expires, note } }, an empty field taking
      its word away. Keys no longer in the list are said. */
  function updateProxies(list, changes) {
    const missing = Object.keys(changes || {}).filter((k) => !list.some((x) => keyOf(x) === k));
    let changed = 0;
    const next = list.map((x) => {
      const fields = changes?.[keyOf(x)];
      if (!fields) return x;
      changed += 1;
      const out = { ...x };
      for (const field of ["name", "expires", "note"]) {
        if (!(field in fields)) continue;
        const value = fields[field];
        if (value) out[field] = value;
        else delete out[field];
      }
      return out;
    });
    return { list: changed ? next : null, result: { changed, missing } };
  }

  /** Saved proxies taken out; what went and where it was, for Restore. */
  function removeProxies(list, keys) {
    const gone = new Set(keys || []);
    const removed = [];
    list.forEach((entry, at) => {
      if (gone.has(keyOf(entry))) removed.push({ entry, at });
    });
    if (!removed.length) return { list: null, result: { removed } };
    return { list: list.filter((x) => !gone.has(keyOf(x))), result: { removed } };
  }

  /** Restore: the ones taken out back where they were, unless one was added again meanwhile, and as
      many as there is room for. */
  function restoreProxies(list, removed) {
    const there = new Set(list.map((x) => keyOf(x)));
    let room = MAX_SAVED - list.length;
    const next = [...list];
    const refused = [];
    let back = 0;
    for (const { entry, at } of [...(Array.isArray(removed) ? removed : [])].sort((a, b) => a.at - b.at)) {
      const key = keyOf(entry);
      if (there.has(key)) continue;
      if (room <= 0) {
        refused.push(key);
        continue;
      }
      next.splice(Math.min(Math.max(0, Number(at) || 0), next.length), 0, entry);
      there.add(key);
      room -= 1;
      back += 1;
    }
    return { list: back ? next : null, result: { back, refused } };
  }

  /** The answers of a test, kept with the saved ones (Test all, Check again): how it did, when, how
      fast, where it comes out, and the protocol that worked. A proxy taken out meanwhile stays out. */
  function noteChecks(list, results, now = Date.now()) {
    let changed = false;
    const next = list.map((x) => {
      const r = results?.[keyOf(x)];
      if (!r) return x;
      changed = true;
      return {
        ...x,
        last: { ok: r.ok, at: now, ms: r.ms, cc: r.cc, why: r.why },
        ...(r.ok ? { scheme: r.scheme || x.scheme, country: r.cc ? String(r.cc).toUpperCase() : x.country } : {}),
      };
    });
    return { list: changed ? next : null, result: { changed } };
  }

  /** The ones a test takes first when there are more than it tests in one go: never checked, then
      the ones checked longest ago. */
  function oldestChecksFirst(list) {
    return [...list].sort((a, b) => (a.last?.at || 0) - (b.last?.at || 0));
  }

  globalThis.HPROXY_PLACES = Object.freeze({
    MAX_SAVED,
    MAX_NAME,
    MAX_NOTE,
    REVIEW_TESTS,
    UNDO_MS,
    addressOf,
    chromeAddressOf,
    keyOf,
    addressOfKey,
    findSaved,
    listLines,
    mergeLines,
    withoutLines,
    schemesToTry,
    readLines,
    ON_YOUR_CONNECTION,
    SESSIONS_PER_GATEWAY,
    MORE_OF_THE_GATEWAY,
    testPlan,
    takeBatch,
    boxWords,
    notProxyWords,
    countReview,
    reviewOrder,
    reviewStatus,
    addLabels,
    linesToAdd,
    numberedNames,
    namesPreview,
    NAME_EXAMPLES,
    nameExample,
    ONE_AT_A_TIME,
    sharedName,
    pastesOf,
    pastedWhen,
    pasteTitle,
    SAVED_SORTS,
    isSavedSort,
    titleOf,
    sortSaved,
    speedOf,
    lastCheckWords,
    matchSaved,
    spaced,
    switchTargetOf,
    pasteRing,
    urlOf,
    lineOf,
    LIST_FULL,
    keepProxies,
    updateProxies,
    removeProxies,
    restoreProxies,
    noteChecks,
    oldestChecksFirst,
  });
})();

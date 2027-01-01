/* ============================================================
   "Your proxies" (proxies.html, 1.0.7): the computer app's My proxies,
   for the browser, with the options the app gives its own proxies.

     Add      one box for one proxy or a whole list, a file chosen or
              dropped beside it; "Add and test N" or Ctrl+Enter
              (desktop-app AddProxies.tsx).
     Review   every line read by line.js, the app's parser, the
              unreadable ones named and left out; the rest tested four at
              a time in this browser (background.js, testList), the count
              live; "Add working (7)" or "Add all anyway (9)"; one end date
              and one note for all; "Name them?" one name, numbered
              (PasteReview.tsx, lib/review.ts).
     List     every paste its own group (fold, ⋯: name them, end date and
              note, test them, delete all); every proxy's ⋯: Connect,
              name / end date / note, Check again, Copy address, Copy as
              URL (round 5: scheme://user:password@host:port), Remove;
              search, four orders, Test all, Select + Delete, Restore for
              5 seconds, "N don't work right now · Remove them"
              (Destinations.tsx, lib/pastes.ts).

   The words are the app's (places.js holds them). Saved proxies live in
   this browser's storage (hproxy_byo). Only the worker writes them (1.0.8,
   background.js savedChange): this page sends each change ("savedEdit")
   and draws again whenever the list changes. A login is never shown,
   searched or sent anywhere but to its proxy.
   ============================================================ */
import { parseLine } from "./line.js";
import { httpTwinPort } from "./gateways.js";

const P = globalThis.HPROXY_PLACES;
const { cleanDate, todayHere, expiryOf, dayWords } = globalThis.HPROXY_EXPIRY;
const { parts: failureParts } = globalThis.HPROXY_FAILURE;

const $ = (id) => document.getElementById(id);
const BYO = "hproxy_byo";
const INCOMING_KEY = "hproxy_incoming";
const SORT_KEY = "hproxy_page_sort";
const LAST_KEY = "hproxy_last_target";
const LAST_OWN_KEY = "hproxy_last_own";

/* ── state ──────────────────────────────────────────────────────────── */

let saved = [];
let ready = false;
/** The connection running now (the worker's status), or null. */
let active = null;
let typed = "";
let sort = "recent";
let selecting = false;
const ticked = new Set();
const folded = new Set();
/** The editor open: { kind: "row" | "paste", key }. */
let editing = null;
let adding = false;
/** The saved proxy a Connect is under way to, and the last one that did not connect. */
let connecting = null;
let failedConnect = null;
/** Saved proxies being tested now (Test all, a paste's test, Check again), and the run. */
const testing = new Set();
let savedRun = null;
/** Saved proxies the last test left out, and why (places.js, testPlan: another login at the address in use). */
const heldBack = new Map();
/** The pasted list being reviewed: { lines, items, bad, tests, notTested, run, skipped, fromBox, extras }. */
let review = null;
/** The last removal, for Restore: { entries: [{ entry, at }], timer }. */
let removed = null;

const store = {
  get: (area, key, fallback) => chrome.storage[area].get(key).then((o) => o?.[key] ?? fallback),
  set: (area, key, value) => chrome.storage[area].set({ [key]: value }),
};
function send(msg) {
  return chrome.runtime.sendMessage(msg).catch((e) => ({ ok: false, error: e?.message || String(e) }));
}

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();
function ccName(cc) {
  try {
    return (cc && regionNames?.of(String(cc).toUpperCase())) || cc || "";
  } catch {
    return cc || "";
  }
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
const flag = (cc) => (/^[a-z]{2}$/i.test(cc || "") ? `<img class="flag" src="flags/${String(cc).toLowerCase()}.png" alt="" decoding="async">` : GLOBE);
const GLOBE = `<svg class="globe" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>`;
const CHECK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>`;
const CROSS = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6.5 6.5 11 11M17.5 6.5l-11 11" /></svg>`;
const DOTS = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01" /></svg>`;
const CHEV = `<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6" /></svg>`;
const SPIN = `<i class="spin" aria-label="Testing"></i>`;

/** One saved proxy's place in words: where it comes out, or its country. */
const placeOf = (x) => (x.last?.cc ? ccName(x.last.cc) : x.country ? ccName(x.country) : "");

/* ── storage, status and what arrives ──────────────────────────────── */

async function readSaved() {
  const list = await store.get("local", BYO, []);
  saved = Array.isArray(list) ? list : [];
  ready = true;
}

async function refreshStatus() {
  const r = await send({ type: "status" });
  active = r?.active || null;
  const now = $("headNow");
  if (now) {
    now.hidden = !active;
    now.dataset.tone = active?.firstLogin ? "warn" : "ok";
    if (active) {
      now.textContent = `Connected · ${active.label || active.key}${active.firstLogin ? `, on ${active.firstLogin}'s login until Chrome restarts` : ""}`;
    }
  }
  markRows();
}

/** A list pasted into the popup's field, or "Add a list" pressed there (popup.js, openManager). */
async function takeIncoming() {
  const got = await store.get("session", INCOMING_KEY, null);
  if (!got) return;
  await chrome.storage.session.remove(INCOMING_KEY);
  const lines = [...new Set(P.listLines(got.text))];
  if (lines.length >= 2) return startReview(lines, false);
  openAdd(got.text || "");
}

/* ── Add: the box, and a file ──────────────────────────────────────── */

function openAdd(text = "") {
  adding = true;
  if (text) $("boxText").value = P.mergeLines($("boxText").value, text);
  render();
  setTimeout(() => $("boxText")?.focus(), 30);
}
function closeAdd() {
  adding = false;
  addedNote = "";
  render();
}

/** The lines of the box that line.js reads as proxies (the box counts only those). */
function readyLines(text) {
  return [...new Set(P.listLines(text))].filter((l) => !parseLine(l).error);
}
function paintBox() {
  const n = readyLines($("boxText").value).length;
  $("boxReady").textContent = P.boxWords(n);
  $("addGo").disabled = n === 0;
  $("addGoWords").textContent = n ? `Add and test ${P.spaced(n)}` : "Add and test";
}

function addFromBox() {
  const lines = [...new Set(P.listLines($("boxText").value))];
  if (!lines.length) return;
  startReview(lines, true);
}

/** A file of proxies, chosen or dropped: into the box with the rest. */
async function takeFile(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    $("boxReady").textContent = "That file is over 5 MB: is it a list of proxies?";
    return;
  }
  const text = await file.text();
  openAdd(text);
  paintBox();
}

/* ── The review ────────────────────────────────────────────────────── */

/** Every line read the way the popup reads one (places.js readLines, shared with the popup's lists). */
const readLines = (lines) => P.readLines(lines, parseLine, httpTwinPort);

async function startReview(lines, fromBox) {
  // A review still testing is stopped; the worker lets go once its batch of four is done (below).
  const stopping = !!review?.run;
  if (stopping) void send({ type: "testListStop" });
  const { items, bad } = readLines(lines.slice(0, 5000));
  review = { lines, items, bad, tests: new Map(), notTested: new Map(), run: null, skipped: false, fromBox, extras: false };
  // Every review starts without an end date or a note: one asked for the last list is not this one's.
  $("extraDay").value = "";
  $("extraNote").value = "";
  addedNote = "";
  adding = false;
  render();
  if (!items.length) return;
  let r = await send({ type: "testList", items: items.slice(0, P.REVIEW_TESTS) });
  // The stopped one finishing its batch: asked again a few times, never for long.
  for (let i = 0; stopping && i < 20 && !r?.ok && /running already/.test(r?.error || ""); i++) {
    await new Promise((done) => setTimeout(done, 300));
    r = await send({ type: "testList", items: items.slice(0, P.REVIEW_TESTS) });
  }
  if (!review) return;
  if (!r?.ok) {
    review.error = r?.error || "The extension did not answer.";
    review.skipped = true;
  } else {
    review.run = r.run;
    review.planned = r.testing;
    for (const [k, why] of r.notTested || []) review.notTested.set(k, why);
  }
  render();
}

function stopReviewTests() {
  if (review?.run) void send({ type: "testListStop" });
  if (review) {
    review.skipped = true;
    review.run = null;
  }
}

function cancelReview() {
  stopReviewTests();
  const fromBox = review?.fromBox;
  review = null;
  // Cancel gives back everything typed: the box keeps its lines, a typo to fix too.
  adding = !!fromBox || !saved.length;
  render();
}

function reviewCount() {
  const keys = review.items.map((i) => i.key);
  const testedKeys = keys.filter((k) => !review.notTested.has(k));
  const c = P.countReview(testedKeys, review.tests, review.skipped || !!review.error, review.planned ?? testedKeys.length);
  // The ones left out (another login at the address in use) count as not tested.
  return { ...c, n: keys.length, untested: c.untested + (keys.length - testedKeys.length) };
}

/** The add buttons pressed: "Name them?", then into the list. */
function chooseToAdd(takeFailed) {
  const keys = review.items.map((i) => i.key).filter((k) => takeFailed || review.tests.get(k)?.ok !== false);
  if (!keys.length) return;
  askNames(keys);
}

/** Every line kept becomes a saved proxy: one paste, one added time, one name numbered, one end
    date and one note for all. A proxy saved before keeps what was written about it, unless this
    paste says otherwise. */
async function addReviewed(keys, name) {
  const day = review.extras ? cleanDate($("extraDay").value) : null;
  const note = review.extras ? $("extraNote").value.trim().slice(0, P.MAX_NOTE) : "";
  const names = name ? P.numberedNames(name, keys.length) : [];
  const at = Date.now();
  const byKey = new Map(review.items.map((i) => [i.key, i]));
  /* Kept by the worker on the list as it is now (background.js, savedChange; places.js keepProxies):
     a proxy saved before keeps what was written about it unless this paste says otherwise, and a
     full list refuses the new ones rather than dropping old ones. Undefined fields change nothing. */
  const entries = keys.map((k, i) => {
    const it = byKey.get(k);
    const t = review.tests.get(k);
    return {
      host: it.host,
      port: it.port,
      username: it.username,
      password: it.password,
      scheme: t?.ok ? t.scheme : undefined,
      schemeGuess: it.schemes[0] || "http",
      country: t?.cc ? t.cc.toUpperCase() : undefined,
      addedAt: at,
      name: names[i] ? names[i].slice(0, P.MAX_NAME) : undefined,
      expires: day || undefined,
      note: note || undefined,
      last: t ? { ok: t.ok, at, ms: t.ms, cc: t.cc, why: t.why } : undefined,
    };
  });
  const r = await send({ type: "savedEdit", op: "keep", entries });
  if (!r?.ok) {
    addedNote = `Nothing was added: ${r?.error || "the extension did not answer"}. Try again.`;
    render();
    return;
  }

  const kept = new Set(r.kept || []);
  const refusedLines = review.items.filter((i) => (r.refused || []).includes(i.key)).map((i) => i.line);
  // The lines kept leave the box; the ones a full list refused stay in it (or come into it), never lost.
  if (review.fromBox) $("boxText").value = P.withoutLines($("boxText").value, review.items.filter((i) => kept.has(i.key)).map((i) => i.line));
  else if (refusedLines.length) $("boxText").value = P.mergeLines($("boxText").value, refusedLines.join("\n"));
  stopReviewTests();
  review = null;
  // The lines not added stay in the box to be fixed, as in the app; the line over it says so.
  adding = !!$("boxText").value.trim();
  const added = `${kept.size === 1 ? "1 proxy" : `${P.spaced(kept.size)} proxies`} added to your list.`;
  addedNote = refusedLines.length
    ? `${added} ${refusedLines.length === 1 ? "1 is" : `${P.spaced(refusedLines.length)} are`} still here: ${P.LIST_FULL}`
    : adding
      ? `${added} The lines left here were not: fix them and add them, or press Cancel.`
      : "";
  render();
}
/** Over the box after an add that left lines out. */
let addedNote = "";

/* ── "Name them?" ──────────────────────────────────────────────────── */

let naming = null;
const nameSeed = Math.floor(Math.random() * 1000);
function askNames(keys) {
  naming = keys;
  const one = keys.length === 1;
  $("nameTitle").textContent = one ? "Name it?" : "Name them?";
  $("nameWords").textContent = one
    ? "A name says what it is for. Or skip it and name it any time later."
    : "One name for all of them, numbered. Or skip it and name them any time later.";
  $("nameLabel").textContent = one ? "Its name" : "One name for all, numbered";
  $("nameInput").value = "";
  $("nameInput").placeholder = P.nameExample(nameSeed);
  paintNames();
  $("scrim").hidden = false;
  $("nameDialog").hidden = false;
  setTimeout(() => $("nameInput").focus(), 20);
}
function paintNames() {
  const label = $("nameInput").value.trim();
  const n = naming?.length || 0;
  const one = n === 1;
  $("namePreview").textContent = label ? P.namesPreview(label, n) : one ? "It keeps its address as its name." : "They keep their addresses as names.";
  $("nameAdd").disabled = !label;
  $("nameAdd").textContent = one ? "Add it with this name" : `Add ${P.spaced(n)} with names`;
}
function closeNames() {
  naming = null;
  $("scrim").hidden = true;
  $("nameDialog").hidden = true;
}

/* ── The saved list: what each row says ────────────────────────────── */

function shownList() {
  return P.matchSaved(P.sortSaved(saved, sort), typed, ccName);
}

function rowHtml(x, today) {
  const key = P.keyOf(x);
  const left = cleanDate(x.expires) ? expiryOf(x.expires, today) : null;
  const title = P.titleOf(x);
  const testingNow = testing.has(key);
  const failed = !testingNow && x.last && x.last.ok === false ? failureParts(x.last.why).name || "Not answering" : "";
  const place = placeOf(x);
  const what = [x.name ? P.addressOf(x) : "", x.username ? `login ${x.username}` : ""].filter(Boolean).join(" · ");
  // Left out of the last test, and why (places.js testPlan): the connection in use, or its gateway's count.
  const held = heldBack.get(key);
  const heldWords = held === P.ON_YOUR_CONNECTION ? "Not tested while you're connected here" : held ? `Not tested this time: ${P.SESSIONS_PER_GATEWAY} of its gateway were` : "";
  const status = testingNow ? "Testing…" : heldWords || (!x.last ? "Not checked yet" : x.last.ok ? place || "Works" : "");
  const note = x.note ? String(x.note).split("\n")[0].trim() : "";
  const speed = x.last?.ok && x.last.ms != null && !testingNow ? P.speedOf(x.last.ms) : null;
  const tip = [P.addressOf(x), x.username ? `login ${x.username}` : "no login", (x.scheme || "http").toUpperCase(), x.expires ? `last day ${dayWords(x.expires, today)}` : "", x.addedAt ? `added ${P.pastedWhen(x.addedAt)}` : ""]
    .filter(Boolean)
    .join(" · ");
  const lead = testingNow ? SPIN : flag(x.last?.cc || x.country);
  return (
    `<div class="prow" data-key="${esc(key)}" role="listitem" title="${esc(note ? `${tip}\n${x.note}` : tip)}">` +
    (selecting ? `<button type="button" class="tick${ticked.has(key) ? " is-on" : ""}" data-act="tick" aria-pressed="${ticked.has(key)}" aria-label="Select ${esc(title)}">${CHECK}</button>` : "") +
    `<span class="lead">${lead}</span>` +
    `<span class="main">` +
    `<span class="name${x.name ? "" : " name--address"}">${esc(title)}</span>` +
    `<span class="sub">` +
    [what ? `<span>${esc(what)}</span>` : "", failed ? `<span class="bad" title="${esc(x.last.why || "")}">${esc(failed)}</span>` : status ? `<span>${esc(status)}</span>` : "", note ? `<span>${esc(note)}</span>` : ""]
      .filter(Boolean)
      .join('<span class="dot"> · </span>') +
    `</span>` +
    `</span>` +
    (left ? `<span class="days" data-tone="${left.tone}" title="Last day: ${esc(dayWords(x.expires, today))}">${esc(left.words)}</span>` : "") +
    (speed ? `<span class="speed" data-bars="${speed.bars}" title="${esc(`${speed.word}, ${P.spaced(x.last.ms)} ms`)}"><i></i><i></i><i></i><b>${speed.word}</b></span>` : "") +
    `<span class="state" data-state=""></span>` +
    (selecting ? "" : `<button type="button" class="go" data-act="connect">Connect</button>`) +
    (selecting ? "" : `<button type="button" class="more" data-act="menu" aria-label="More for ${esc(title)}" title="More">${DOTS}</button>`) +
    `</div>` +
    (editing?.kind === "row" && editing.key === key ? editorHtml({ name: x.name || "", expires: x.expires || "", note: x.note || "", hint: `A name for ${P.addressOf(x)}, like "Netflix US"` }) : "")
  );
}

function editorHtml({ name, expires, note, hint, many = 0 }) {
  const left = expiryOf(cleanDate(expires) || undefined);
  return (
    `<div class="editor" data-many="${many}">` +
    `<div class="editor-grid">` +
    `<label class="field"><span>${many ? "One name for all, numbered" : "Name"}</span><input class="input" data-field="name" maxlength="${P.MAX_NAME}" value="${esc(name)}" placeholder="${esc(hint)}"></label>` +
    `<label class="field field--day"><span>Expires on${left ? ` · ${esc(left.words)}` : ""}</span><input class="input" type="date" data-field="expires" value="${esc(expires)}"></label>` +
    `</div>` +
    `<label class="field"><span>${many ? "Note for all of them" : "Note"}</span><input class="input" data-field="note" maxlength="${P.MAX_NOTE}" value="${esc(note)}" placeholder="Where it is from, what it is for"></label>` +
    `<p class="editor-problem" data-field="problem" hidden></p>` +
    `<div class="editor-actions">` +
    `<button type="button" class="btn btn--sm btn--primary" data-act="save">Save</button>` +
    `<button type="button" class="btn btn--sm" data-act="cancel">Cancel</button>` +
    (expires ? `<button type="button" class="btn btn--sm" data-act="noday" title="It does not expire">No end date</button>` : "") +
    `</div>` +
    `</div>`
  );
}

/** The value every one of them has, or nothing when they differ. */
const sameOf = (values) => (values.every((v) => v === values[0]) ? values[0] : "");

function pasteHtml(paste, today, now) {
  const keys = paste.proxies.map((x) => P.keyOf(x));
  const n = keys.length;
  const one = paste.key === P.ONE_AT_A_TIME;
  const title = P.pasteTitle(paste, now);
  const count = `${P.spaced(n)} ${n === 1 ? "proxy" : "proxies"}`;
  const meta = !one && paste.name ? `${count} · pasted ${P.pastedWhen(paste.addedAt, now)}` : count;
  // A search opens every paste: what it found is never folded away.
  const open = !folded.has(paste.key) || !!typed.trim();
  const all = keys.every((k) => ticked.has(k));
  return (
    `<section class="paste" data-paste="${esc(paste.key)}" aria-label="${esc(title)}">` +
    `<div class="paste-head">` +
    (selecting ? `<button type="button" class="tick${all ? " is-on" : ""}" data-act="tick-paste" aria-pressed="${all}" aria-label="Select all of ${esc(title)}">${CHECK}</button>` : "") +
    `<button type="button" class="fold" data-act="fold" aria-expanded="${open}" title="${open ? "Fold them away" : "Show them"}">${CHEV}<span class="title">${esc(title)}</span><span class="meta">${esc(meta)}</span></button>` +
    (selecting ? "" : `<button type="button" class="more" data-act="paste-menu" aria-label="More for ${esc(title)}" title="More">${DOTS}</button>`) +
    `</div>` +
    (editing?.kind === "paste" && editing.key === paste.key
      ? editorHtml({
          name: paste.name,
          expires: sameOf(paste.proxies.map((x) => x.expires || "")),
          note: sameOf(paste.proxies.map((x) => x.note || "")),
          hint: `One name for all ${P.spaced(n)}, numbered, like "Shop account"`,
          many: n,
        })
      : "") +
    (open ? `<div class="rows" role="list">${paste.proxies.map((x) => rowHtml(x, today)).join("")}</div>` : "") +
    `</section>`
  );
}

/* ── drawing ───────────────────────────────────────────────────────── */

function render() {
  const has = saved.length > 0;
  // Where they are kept: this browser, and with the copy on, the HProxy account too (1.2.0).
  const where = account.copy.on ? "kept in this browser, a copy in your HProxy account" : "kept in this browser only";
  $("countWords").textContent = has ? `${P.spaced(saved.length)} ${saved.length === 1 ? "proxy" : "proxies"} · ${where}.` : `${where.charAt(0).toUpperCase()}${where.slice(1)}.`;
  $("keptWords").textContent = account.copy.on
    ? "Kept in this browser, and a copy in your HProxy account, encrypted. A proxy's login goes only to that proxy and into that copy."
    : "Kept in this browser only. A proxy's login goes only to that proxy.";
  $("addBtn").hidden = !has || adding || !!review;

  const showAdd = !review && (adding || (ready && !has));
  $("addBox").hidden = !showAdd;
  $("addLeft").hidden = !showAdd || !addedNote;
  $("addLeft").textContent = addedNote;
  $("addNone").hidden = has;
  $("addCancel").hidden = !has;
  if (showAdd) paintBox();

  $("review").hidden = !review;
  if (review) drawReview();

  const listShown = has && !adding && !review;
  $("listArea").hidden = !listShown;
  if (listShown) drawList();
}

function drawReview() {
  const r = review;
  const c = reviewCount();
  const settled = c.settled;
  const testingNow = r.items.length > 0 && !settled;
  const n = r.items.length;
  $("reviewTitle").textContent = testingNow
    ? `Testing ${n === 1 ? "1 proxy" : `${P.spaced(n)} proxies`}`
    : !n
      ? r.lines.length === 1
        ? "1 line pasted"
        : `${P.spaced(r.lines.length)} lines pasted`
      : n === 1
        ? "1 proxy to add"
        : `${P.spaced(n)} proxies pasted`;
  const status = r.error
    ? `Not tested: ${r.error}`
    : !n
      ? r.lines.length === 1
        ? "This line isn't a proxy"
        : "None of these lines is a proxy"
      : `${P.reviewStatus(c)}${r.bad.length ? ` · ${P.notProxyWords(r.bad.length)}` : ""}`;
  $("reviewStatus").textContent = status.charAt(0).toUpperCase() + status.slice(1);
  const planned = r.planned ?? n;
  const answered = c.worked + c.failed;
  $("reviewBar").style.transform = `scaleX(${settled ? 1 : planned ? answered / planned : 0})`;

  const keys = r.items.map((i) => i.key);
  const order = P.reviewOrder(keys, r.tests, settled);
  const byKey = new Map(r.items.map((i) => [i.key, i]));
  const firstFailed = settled && c.failed && c.failed < keys.length ? order.find((k) => r.tests.get(k)?.ok === false) : null;
  /* Only a row whose state changed rises in (its answer landed), as in the app; the others stay
     still. Drawn again on every answer, a list that replayed every row's rise blinked. */
  r.drawn ??= new Map();
  let fresh = 0;
  const rows = order.slice(0, 200).map((k) => {
    const it = byKey.get(k);
    const t = r.tests.get(k);
    const left = r.notTested.get(k);
    const waiting = !t && !left && !r.skipped && !r.error;
    const sig = t ? (t.ok ? "ok" : "bad") : left ? "left" : waiting ? "wait" : "read";
    const isNew = r.drawn.get(k) !== sig;
    r.drawn.set(k, sig);
    const lead = t?.ok && t.cc ? flag(t.cc) : waiting ? SPIN : t?.ok ? `<span class="mark is-ok">${CHECK}</span>` : t ? `<span class="mark is-bad">${CROSS}</span>` : GLOBE;
    const said = it.username ? `login ${it.username}` : "no login";
    const sub = t?.ok
      ? [t.cc ? ccName(t.cc) : "", said].filter(Boolean).join(" · ")
      : t
        ? `<span class="bad">${esc(t.why ? t.why.charAt(0).toUpperCase() + t.why.slice(1) : "Not answering")}</span>`
        : left
          ? left
          : waiting
            ? "Testing…"
            : said;
    const speed = t?.ok && t.ms != null ? P.speedOf(t.ms) : null;
    return (
      (k === firstFailed ? `<p class="review-failed">${c.failed === 1 ? "1 doesn't work right now" : `${P.spaced(c.failed)} don't work right now`}</p>` : "") +
      `<div class="prow prow--review${isNew ? " is-new" : ""}"${isNew ? ` style="animation-delay:${Math.min(fresh++, 24) * 28}ms"` : ""}>` +
      `<span class="lead">${lead}</span>` +
      `<span class="main"><span class="name name--address">${esc(P.addressOf(it))}</span><span class="sub">${t ? sub : esc(sub)}</span></span>` +
      (speed ? `<span class="speed" data-bars="${speed.bars}" title="${esc(`${speed.word}, ${P.spaced(t.ms)} ms`)}"><i></i><i></i><i></i><b>${speed.word}</b></span>` : "") +
      `</div>`
    );
  });
  const badRows = r.bad.slice(0, 50).map(
    (b) =>
      `<div class="prow prow--review"><span class="lead"><span class="mark is-bad">${CROSS}</span></span><span class="main"><span class="name name--address">${esc(b.line.slice(0, 120))}</span><span class="sub"><span class="bad">${esc(b.why.charAt(0).toUpperCase() + b.why.slice(1))}</span></span></span></div>`,
  );
  const more = keys.length + r.bad.length - rows.length - badRows.length;
  $("reviewList").innerHTML = rows.join("") + badRows.join("") + (more > 0 ? `<p class="more-lines">and ${P.spaced(more)} more</p>` : "");

  $("extras").hidden = !r.extras;
  $("extrasOpen").hidden = r.extras || !n;
  $("extraNoteWords").textContent = n === 1 ? "Note" : "Note for all of them";
  const left = expiryOf(cleanDate($("extraDay").value) || undefined);
  $("extraDayWords").textContent = `Expires on${left ? ` · ${left.words}` : ", if they do"}`;

  const labels = P.addLabels(c);
  $("skipTesting").hidden = !testingNow;
  $("addMain").hidden = testingNow || !n;
  $("addAnyway").hidden = testingNow || !n || !labels.anyway;
  $("addMain").textContent = labels.main;
  if (labels.anyway) $("addAnyway").textContent = labels.anyway;
  $("addMain").dataset.takeFailed = String(labels.mainTakesFailed);
  // Room in the list: the ones already saved come back as they were, so they take no room.
  const savedKeys = new Set(saved.map((x) => P.keyOf(x)));
  const newOnes = keys.filter((k) => !savedKeys.has(k)).length;
  const room = P.MAX_SAVED - saved.length;
  const over = settled && newOnes > room;
  $("roomWords").hidden = !over;
  /* A full list refuses, as the computer app's does ("N proxies were not saved: 10,000 is the most",
     desktop-app connection.tsx). Until 1.0.8 this said "the oldest ones make way", and they did. */
  if (over) $("roomWords").textContent = `Room for ${P.spaced(Math.max(0, room))} more. The rest stay in the box: ${P.MAX_SAVED.toLocaleString("en-US")} is the most, remove some first.`;
}

function drawList() {
  const today = todayHere();
  const now = Date.now();
  const shown = shownList();
  // The order menu, once.
  const order = $("order");
  if (!order.options.length) order.innerHTML = P.SAVED_SORTS.map(([s, name]) => `<option value="${s}">${esc(name)}</option>`).join("");
  order.value = sort;

  $("bar").hidden = selecting;
  $("selectBar").hidden = !selecting;
  const shownKeys = shown.map((x) => P.keyOf(x));
  const tickedShown = shownKeys.filter((k) => ticked.has(k));
  const allTicked = shownKeys.length > 0 && tickedShown.length === shownKeys.length;
  $("selectCount").textContent = tickedShown.length ? `${P.spaced(tickedShown.length)} selected` : "Tick the ones to delete, or a whole paste at its name";
  $("selectAll").textContent = allTicked ? "Untick all" : "Select all";
  $("deleteTicked").disabled = !tickedShown.length;
  $("deleteTicked").textContent = tickedShown.length ? `Delete ${P.spaced(tickedShown.length)}` : "Delete";
  $("testAll").disabled = testing.size > 0;
  $("testAllWords").textContent = testing.size ? `Testing ${P.spaced(testing.size)}` : "Test all";

  // The ones whose last check got no answer, and one press to take them out (not while a test runs).
  const dead = saved.filter((x) => x.last && x.last.ok === false);
  $("deadline").hidden = !dead.length || testing.size > 0 || selecting;
  $("deadWords").textContent = dead.length === 1 ? "1 doesn't work right now" : `${P.spaced(dead.length)} don't work right now`;
  $("removeDead").textContent = dead.length === 1 ? "Remove it" : "Remove them";

  $("noneMatch").hidden = shown.length > 0;
  if (!shown.length) $("noneMatch").textContent = `None of your proxies matches "${typed.trim()}".`;
  $("pastes").innerHTML = P.pastesOf(shown)
    .map((paste) => pasteHtml(paste, today, now))
    .join("");
  markRows();
}

/** Which row is connected, connecting, or did not connect (the worker's status). */
function markRows() {
  const onKey = active && active.mode === "pin" ? active.key : null;
  document.querySelectorAll("#pastes .prow[data-key]").forEach((row) => {
    const key = row.dataset.key;
    const state = row.querySelector(".state");
    const go = row.querySelector(".go");
    const inUse = onKey === key;
    const turning = connecting === key;
    const broken = inUse && (!!active.loginRefused || active.verified === false || !!active.failing);
    row.classList.toggle("is-active", inUse && !broken);
    row.classList.toggle("is-warn", inUse && broken);
    row.classList.toggle("is-failed", failedConnect?.key === key && !inUse);
    if (state) {
      // On another session's login (Chrome keeps the first one, background.js noteLogin): amber, never green.
      state.dataset.state = turning ? "turning" : inUse ? (broken ? "broken" : active.firstLogin ? "first" : "on") : failedConnect?.key === key ? "failed" : "";
      state.innerHTML = turning
        ? SPIN
        : inUse
          ? esc(broken ? (active.loginRefused ? "Login refused" : failureParts(active.why).name || "No answer") : active.firstLogin ? `On ${active.firstLogin}'s login` : "Connected")
          : failedConnect?.key === key
            ? esc(failureParts(failedConnect.why).name || "Did not connect")
            : "";
      if (inUse && active.firstLogin) state.title = `Chrome keeps the first login it used at this address (${active.firstLogin}) until it restarts.`;
    }
    if (go) go.textContent = inUse ? "Disconnect" : "Connect";
  });
}

/* ── doing ─────────────────────────────────────────────────────────── */

const savedOf = (key) => saved.find((x) => P.keyOf(x) === key) || null;

async function connect(key) {
  const x = savedOf(key);
  if (!x) return;
  if (active?.key === key) {
    await send({ type: "disconnect" });
    return refreshStatus();
  }
  connecting = key;
  failedConnect = null;
  markRows();
  const r = await send({
    type: "pinConnect",
    proxy: { scheme: x.scheme || "http", host: x.host, port: x.port, username: x.username, password: x.password },
    label: P.titleOf(x),
    exitIp: x.host,
    country: x.country || "",
  });
  connecting = null;
  if (r?.ok) {
    await store.set("local", LAST_KEY, { kind: "pin", key });
    await store.set("local", LAST_OWN_KEY, { kind: "pin", key });
  } else {
    failedConnect = { key, why: r?.error || "" };
  }
  await refreshStatus();
}

/** Test saved proxies again, and keep the answers with them (Test all, a paste, Check again). */
async function testSaved(keys) {
  /* One test takes P.REVIEW_TESTS at most (the worker's testList): with more, the ones never checked
     and then the ones checked longest ago go first, so pressing Test all again goes on with the rest. */
  const all = keys.map(savedOf).filter(Boolean);
  const chosen = all.length > P.REVIEW_TESTS ? P.oldestChecksFirst(all).slice(0, P.REVIEW_TESTS) : all;
  sayList(
    all.length > chosen.length
      ? `Testing ${P.spaced(chosen.length)} of ${P.spaced(all.length)}: the ones checked longest ago. Test all again for the next ${P.spaced(Math.min(P.REVIEW_TESTS, all.length - chosen.length))}.`
      : "",
  );
  const items = chosen
    .map((x) => ({
      key: P.keyOf(x),
      host: x.host,
      port: x.port,
      username: x.username || "",
      password: x.password || "",
      // The protocol that worked last goes first.
      schemes: [...new Set([x.scheme, ...P.schemesToTry(null, !!x.username)].filter(Boolean))].slice(0, 3),
    }));
  if (!items.length || savedRun) return;
  heldBack.clear();
  const r = await send({ type: "testList", items, save: true });
  if (!r?.ok) {
    $("deadWords").textContent = r?.error || "The test did not start.";
    $("deadline").hidden = false;
    return;
  }
  savedRun = r.run;
  for (const it of items) testing.add(it.key);
  // Another login at the address in use is left out, and its row says so.
  for (const [k, why] of r.notTested || []) {
    testing.delete(k);
    heldBack.set(k, why);
  }
  render();
}

/** Take saved proxies out, with Restore for 5 seconds. */
async function removeKeys(keys) {
  if (!keys.length) return;
  // Taken out by the worker from the list as it is now; what went, and where, comes back for Restore.
  const r = await send({ type: "savedEdit", op: "remove", keys });
  const entries = r?.ok ? r.removed || [] : [];
  if (!entries.length) return;
  for (const k of keys) ticked.delete(k);
  clearTimeout(removed?.timer);
  removed = { entries, timer: setTimeout(endRestore, P.UNDO_MS) };
  const bar = $("restoreBar");
  $("restoreWords").textContent = entries.length === 1 ? "1 proxy removed" : `${P.spaced(entries.length)} proxies removed`;
  bar.hidden = false;
  // The line runs out again with every removal.
  const time = $("restoreTime");
  time.style.animation = "none";
  void time.offsetWidth;
  time.style.animation = "";
  time.style.animationDuration = `${P.UNDO_MS}ms`;
  render();
}
function endRestore() {
  removed = null;
  $("restoreBar").hidden = true;
}
async function restore() {
  if (!removed) return;
  const entries = removed.entries;
  clearTimeout(removed.timer);
  endRestore();
  // Back where they were, on the list as it is now; a full list keeps the rest out and it is said.
  const r = await send({ type: "savedEdit", op: "restore", removed: entries });
  if (!r?.ok) sayList(`They could not come back: ${r?.error || "the extension did not answer"}.`, "warn");
  else if (r.refused?.length) sayList(`${r.refused.length === 1 ? "1 could" : `${P.spaced(r.refused.length)} could`} not come back. ${P.LIST_FULL}`, "warn");
  render();
}

/** One line over the list: what a Test all, a Restore or an edit has to say; empty words hide it. */
function sayList(words, tone = "") {
  const line = $("listNote");
  line.textContent = words || "";
  line.dataset.tone = tone;
  line.hidden = !words;
}

/** An editor saved: a row's name, end date and note; or a paste's, the name numbered. */
async function saveEditor(box) {
  const field = (f) => box.querySelector(`[data-field="${f}"]`);
  const name = field("name").value.trim().slice(0, P.MAX_NAME);
  const dayText = field("expires").value;
  const day = dayText ? cleanDate(dayText) : "";
  const note = field("note").value.trim().slice(0, P.MAX_NOTE);
  if (dayText && !day) {
    const problem = field("problem");
    problem.textContent = "That is not a day of the calendar.";
    problem.hidden = false;
    return;
  }
  const keys = editing.kind === "row" ? [editing.key] : (P.pastesOf(saved).find((p) => p.key === editing.key)?.proxies || []).map((x) => P.keyOf(x));
  const names = editing.kind === "paste" && name ? P.numberedNames(name, keys.length) : null;
  // One change per proxy, written by the worker on the list as it is now (places.js updateProxies):
  // an empty field takes its word away; a paste's name is numbered, and an empty one takes them all away.
  const changes = Object.fromEntries(
    keys.map((k, i) => [k, { name: editing.kind === "row" ? name : names ? names[i] : "", expires: day, note }]),
  );
  editing = null;
  const r = await send({ type: "savedEdit", op: "update", changes });
  if (!r?.ok) sayList(`It could not be kept: ${r?.error || "the extension did not answer"}. Try again.`, "warn");
  else if (r.missing?.length) sayList("That proxy was removed meanwhile.", "warn");
  render();
}

/* ── the menu of a row or a paste ──────────────────────────────────── */

function openMenu(anchor, items) {
  const menu = $("menu");
  menu.innerHTML = items
    .map((it, i) => `<button type="button" role="menuitem" class="menu-item${it.danger ? " is-danger" : ""}" data-i="${i}">${esc(it.label)}</button>`)
    .join("");
  menu.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth;
  menu.style.left = `${Math.max(12, Math.min(window.innerWidth - w - 12, r.right - w))}px`;
  const below = r.bottom + 6 + menu.offsetHeight < window.innerHeight;
  menu.style.top = `${window.scrollY + (below ? r.bottom + 6 : r.top - 6 - menu.offsetHeight)}px`;
  menu.onclick = (e) => {
    const b = e.target.closest(".menu-item");
    if (!b) return;
    closeMenu();
    items[Number(b.dataset.i)].onClick();
  };
  menu.querySelector(".menu-item")?.focus();
}
function closeMenu() {
  $("menu").hidden = true;
}

function rowMenu(key) {
  const x = savedOf(key);
  if (!x) return [];
  return [
    { label: active?.key === key ? "Disconnect" : "Connect", onClick: () => void connect(key) },
    { label: "Name, expiry and note", onClick: () => ((editing = { kind: "row", key }), render(), focusEditor()) },
    { label: "Check again", onClick: () => void testSaved([key]) },
    { label: "Copy address", onClick: () => void navigator.clipboard.writeText(P.addressOf(x)).catch(() => {}) },
    // One line for curl and code, the login with it (places.js, urlOf).
    { label: "Copy as URL", onClick: () => void navigator.clipboard.writeText(P.urlOf(x)).catch(() => {}) },
    { label: "Remove from this browser", danger: true, onClick: () => void removeKeys([key]) },
  ];
}
function pasteMenu(pasteKey) {
  const paste = P.pastesOf(saved).find((p) => p.key === pasteKey);
  if (!paste) return [];
  const keys = paste.proxies.map((x) => P.keyOf(x));
  const n = keys.length;
  return [
    ...(pasteKey === P.ONE_AT_A_TIME ? [] : [{ label: "Name them, expiry and note", onClick: () => ((editing = { kind: "paste", key: pasteKey }), render(), focusEditor()) }]),
    { label: n === 1 ? "Test it" : `Test all ${P.spaced(n)}`, onClick: () => void testSaved(keys) },
    { label: n === 1 ? "Export it" : `Export these ${P.spaced(n)}`, onClick: () => exportSaved(paste.proxies, paste.name || "paste") },
    { label: n === 1 ? "Delete it" : `Delete all ${P.spaced(n)}`, danger: true, onClick: () => void removeKeys(keys) },
  ];
}

/* Export (1.0.8): a file of saved proxies, one line each with its login (places.js lineOf), which
   the box and the computer app read back exactly. Removing the extension deletes the list, and Chrome
   never syncs it: this file is the way to keep it. Written in this page, saved where the person
   chooses, sent nowhere. Names, end dates and notes stay behind: a line holds the proxy itself. */
function exportSaved(list, what = "all") {
  if (!list.length) return;
  const text = `${list.map((x) => P.lineOf(x)).join("\n")}\n`;
  const slug = String(what).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "proxies";
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  link.download = `hproxy-proxies-${slug}-${todayHere()}.txt`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  sayList(`${list.length === 1 ? "1 proxy" : `${P.spaced(list.length)} proxies`} saved to a file, with their logins: keep it somewhere safe. Add it back any time with "Add proxies".`);
}
function focusEditor() {
  setTimeout(() => {
    const first = document.querySelector(".editor .input");
    first?.focus();
    first?.select?.();
  }, 20);
}

/* ── wiring ────────────────────────────────────────────────────────── */

$("addBtn").addEventListener("click", () => openAdd());
$("addCancel").addEventListener("click", closeAdd);
$("addGo").addEventListener("click", addFromBox);
$("boxText").addEventListener("input", paintBox);
$("boxText").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !$("addGo").disabled) {
    e.preventDefault();
    addFromBox();
  }
  if (e.key === "Escape" && saved.length) closeAdd();
});
$("fileIn").addEventListener("change", (e) => void takeFile(e.target.files?.[0]).finally(() => (e.target.value = "")));
// A file held over the page: the box opens, and its right half says where it goes.
for (const ev of ["dragenter", "dragover"]) {
  document.addEventListener(ev, (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    if (!adding && !review) openAdd();
    $("drop").classList.add("is-over");
  });
}
document.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) $("drop").classList.remove("is-over");
});
document.addEventListener("drop", (e) => {
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  $("drop").classList.remove("is-over");
  void takeFile(e.dataTransfer.files[0]);
});

$("skipTesting").addEventListener("click", () => {
  stopReviewTests();
  render();
});
$("addMain").addEventListener("click", () => chooseToAdd($("addMain").dataset.takeFailed === "true"));
$("addAnyway").addEventListener("click", () => chooseToAdd(true));
$("reviewCancel").addEventListener("click", cancelReview);
$("extrasOpen").addEventListener("click", () => {
  if (review) review.extras = true;
  render();
  $("extraDay").focus();
});
$("extraDay").addEventListener("input", () => review && drawReview());

$("nameInput").addEventListener("input", paintNames);
$("nameInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && $("nameInput").value.trim()) {
    const keys = naming;
    const name = $("nameInput").value.trim();
    closeNames();
    void addReviewed(keys, name);
  }
});
$("nameBack").addEventListener("click", closeNames);
$("scrim").addEventListener("click", () => (!$("accountDialog").hidden ? closeAccount() : closeNames()));
$("nameSkip").addEventListener("click", () => {
  const keys = naming;
  closeNames();
  void addReviewed(keys, "");
});
$("nameAdd").addEventListener("click", () => {
  const keys = naming;
  const name = $("nameInput").value.trim();
  closeNames();
  void addReviewed(keys, name);
});

$("search").addEventListener("input", (e) => {
  typed = e.target.value;
  drawList();
});
$("order").addEventListener("change", (e) => {
  sort = P.isSavedSort(e.target.value) ? e.target.value : "recent";
  try {
    localStorage.setItem(SORT_KEY, sort);
  } catch {
    /* kept for this visit only */
  }
  drawList();
});
$("testAll").addEventListener("click", () => void testSaved(saved.map((x) => P.keyOf(x))));
$("exportAll").addEventListener("click", () => exportSaved(saved, "all"));
$("selectBtn").addEventListener("click", () => {
  selecting = true;
  editing = null;
  drawList();
});
$("selectDone").addEventListener("click", () => {
  selecting = false;
  ticked.clear();
  drawList();
});
$("selectAll").addEventListener("click", () => {
  const keys = shownList().map((x) => P.keyOf(x));
  const all = keys.every((k) => ticked.has(k));
  for (const k of keys) all ? ticked.delete(k) : ticked.add(k);
  drawList();
});
$("deleteTicked").addEventListener("click", () => {
  const keys = shownList()
    .map((x) => P.keyOf(x))
    .filter((k) => ticked.has(k));
  selecting = false;
  ticked.clear();
  void removeKeys(keys);
});
$("removeDead").addEventListener("click", () => void removeKeys(saved.filter((x) => x.last && x.last.ok === false).map((x) => P.keyOf(x))));
$("restoreBtn").addEventListener("click", () => void restore());

// Every press inside the list, by what it is (data-act): rows and pastes are drawn again often.
$("pastes").addEventListener("click", (e) => {
  const actor = e.target.closest("[data-act]");
  const row = e.target.closest(".prow[data-key]");
  const paste = e.target.closest(".paste[data-paste]");
  const act = actor?.dataset.act;
  if (act === "fold" && paste) {
    const k = paste.dataset.paste;
    folded.has(k) ? folded.delete(k) : folded.add(k);
    return drawList();
  }
  if (act === "tick-paste" && paste) {
    const keys = (P.pastesOf(shownList()).find((p) => p.key === paste.dataset.paste)?.proxies || []).map((x) => P.keyOf(x));
    const all = keys.every((k) => ticked.has(k));
    for (const k of keys) all ? ticked.delete(k) : ticked.add(k);
    return drawList();
  }
  if (act === "paste-menu" && paste) return openMenu(actor, pasteMenu(paste.dataset.paste));
  if (act === "save") return void saveEditor(actor.closest(".editor"));
  if (act === "cancel") {
    editing = null;
    return drawList();
  }
  if (act === "noday") {
    const day = actor.closest(".editor").querySelector('[data-field="expires"]');
    day.value = "";
    return actor.remove();
  }
  if (!row) return;
  const key = row.dataset.key;
  if (selecting || act === "tick") {
    ticked.has(key) ? ticked.delete(key) : ticked.add(key);
    return drawList();
  }
  if (act === "menu") return openMenu(actor, rowMenu(key));
  if (e.target.closest(".editor")) return;
  // A click on a row connects, as in the popup and the app; on the one in use, it disconnects.
  void connect(key);
});
$("pastes").addEventListener("keydown", (e) => {
  const box = e.target.closest(".editor");
  if (!box) return;
  if (e.key === "Enter") {
    e.preventDefault();
    void saveEditor(box);
  } else if (e.key === "Escape") {
    e.preventDefault();
    editing = null;
    drawList();
  }
});

document.addEventListener("click", (e) => {
  if (!$("menu").hidden && !e.target.closest("#menu") && !e.target.closest('[data-act="menu"],[data-act="paste-menu"]')) closeMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("menu").hidden) return closeMenu();
  if (!$("nameDialog").hidden) return closeNames();
  if (!$("accountDialog").hidden) return closeAccount();
  if (selecting) {
    selecting = false;
    ticked.clear();
    drawList();
  }
});

/* What the worker says: a list's answers one by one, a connection that changed. */
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "statusChanged") void refreshStatus();
  if (msg?.type === "listTest") {
    if (review?.run && msg.run === review.run) {
      review.tests.set(msg.key, msg.result);
      drawReview();
    } else if (savedRun && msg.run === savedRun) {
      testing.delete(msg.key);
    }
  }
  if (msg?.type === "listTestDone") {
    if (review?.run && msg.run === review.run) {
      review.run = null;
      if (msg.error) review.error = msg.error;
      drawReview();
    } else if (savedRun && msg.run === savedRun) {
      savedRun = null;
      testing.clear();
      if (!adding && !review) drawList();
    }
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  // Signed in or out (here, or a key hproxy.com refused), and the copy's state as the worker keeps it.
  if (area === "local" && (changes[ACCOUNT.KEY] || changes[ACCOUNT.COPY])) void readAccount();
  // The rules changed (the popup's "This site", Settings): the log names the new ways.
  if (area === "local" && changes[ROUTES_KEY]) void logReadRoutes();

  if (area === "local" && changes[BYO]) {
    saved = Array.isArray(changes[BYO].newValue) ? changes[BYO].newValue : [];
    // An editor being typed in is never drawn away under the person's fingers.
    if (!document.activeElement?.closest?.(".editor")) render();
  }
  if (area === "session" && changes[INCOMING_KEY]?.newValue) void takeIncoming();
});

/* ── The log (1.2.0) ──────────────────────────────────────────────────
   Round 10, item 46, a plain log: the pages loaded in this browser while this page
   is open (a tab's page and the frames in it), newest first, each with the way its rule sent it
   (routes.js viaFor, the worker's own rule: through the connected proxy, through a saved proxy of
   its own, or no proxy) and how it ended (the answer's code, or Chrome's reason by its name,
   failure.js). It reads Chrome's request events (chrome.webRequest, the permission the extension
   holds for its logins) and changes nothing. The extension's own requests stay out (they belong to
   no tab). The rows live in this page only, 200 at most, never stored or sent. */
const ROUTES = globalThis.HPROXY_ROUTES;
const ROUTES_KEY = "hproxy_routes";
const LOG_MAX = 200;
let logRows = [];
let logRoutes = ROUTES.normalize(null);

const activeName = () => (active ? P.findSaved(saved, active.key)?.name || active.label || active.key : "");
/** The way the rules send a site, in words, while a proxy is connected. */
function logWay(host) {
  if (!active) return { words: "Your own address: not connected", tone: "" };
  const via = ROUTES.viaFor(logRoutes, host);
  if (via === ROUTES.VIA_DIRECT) return { words: ROUTES.ALWAYS_DIRECT.includes(host) ? "No proxy, always" : "No proxy, by its rule", tone: "" };
  if (via === ROUTES.VIA_PROXY) return { words: `Through ${activeName()}`, tone: "proxy" };
  const p = P.findSaved(saved, via);
  return p ? { words: `Through ${p.name || P.keyOf(p)}, by its rule`, tone: "proxy" } : { words: `Through ${activeName()}: its rule's proxy is gone`, tone: "warn" };
}
const timeOf = (ms) => new Date(ms).toTimeString().slice(0, 8);
function logAdd(d, result, tone) {
  // The extension's own requests (its tests, its checks) belong to no tab: the person's pages only.
  if (d.tabId < 0) return;
  let u;
  try {
    u = new URL(d.url);
  } catch {
    return;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return;
  const host = u.hostname.toLowerCase();
  logRows.unshift({ at: d.timeStamp, url: `${host}${u.pathname === "/" ? "" : u.pathname}`, frame: d.type === "sub_frame", way: logWay(host), result, tone });
  if (logRows.length > LOG_MAX) logRows.length = LOG_MAX;
  drawLog();
}
function onLogDone(d) {
  const code = Number(d.statusCode) || 0;
  logAdd(d, code ? `${code}${d.fromCache ? ", from the cache" : ""}` : "Loaded", code >= 400 ? "warn" : "ok");
}
function onLogFail(d) {
  // Stopped by the person or the page itself: no failure.
  if (d.error === "net::ERR_ABORTED") return logAdd(d, "Stopped", "");
  const named = failureParts(globalThis.HPROXY_FAILURE.ofChrome(d.error)).name;
  logAdd(d, named || String(d.error || "Failed").replace(/^net::/, ""), "bad");
}
function drawLog() {
  const open = $("logFold").getAttribute("aria-expanded") === "true";
  const n = logRows.length;
  $("logMeta").textContent = n ? `${P.spaced(n)} ${n === 1 ? "page" : "pages"} since this page opened` : "The pages loaded while this page is open, and the way each went";
  $("logBody").hidden = !open;
  $("logClear").hidden = !open || !n;
  if (!open) return;
  $("logNone").hidden = !!n;
  $("logRows").innerHTML = logRows
    .map(
      (r) =>
        `<div class="log-row">` +
        `<span class="log-time">${timeOf(r.at)}</span>` +
        `<span class="log-url" title="${esc(r.url)}">${r.frame ? "<i>frame</i>" : ""}${esc(r.url)}</span>` +
        `<span class="log-way"${r.way.tone ? ` data-tone="${r.way.tone}"` : ""} title="${esc(r.way.words)}">${esc(r.way.words)}</span>` +
        `<span class="log-end"${r.tone ? ` data-tone="${r.tone}"` : ""} title="${esc(r.result)}">${esc(r.result)}</span>` +
        `</div>`,
    )
    .join("");
}
async function logReadRoutes() {
  logRoutes = ROUTES.normalize(await store.get("local", ROUTES_KEY, null));
}
$("logFold").addEventListener("click", () => {
  $("logFold").setAttribute("aria-expanded", String($("logFold").getAttribute("aria-expanded") !== "true"));
  drawLog();
});
$("logClear").addEventListener("click", () => {
  logRows = [];
  drawLog();
});
if (chrome.webRequest) {
  const filter = { urls: ["<all_urls>"], types: ["main_frame", "sub_frame"] };
  chrome.webRequest.onCompleted.addListener(onLogDone, filter);
  chrome.webRequest.onErrorOccurred.addListener(onLogFail, filter);
}

/* ── The HProxy account (1.2.0, account.js) ───────────────────────────
   Optional: signing in is a choice, for example to keep the list in the account. Signed out, the dialog says what signing in brings, and its button opens Chrome's own
   sign-in window at hproxy.com/extension/connect (chrome.identity.launchWebAuthFlow). Here and not
   in the popup: this page stays open while the person signs in, and the popup closes the moment
   that window takes the focus. The key comes back in the address's fragment (account.js
   keyFromRedirect), is kept in this browser and sent only to hproxy.com. Signed in: the copy of this
   list in the account (the worker keeps it in step, background.js copyPush), bringing the
   account's list here, signing out. */
const ACCOUNT = globalThis.HPROXY_ACCOUNT;
let account = { signedIn: false, copy: { on: false } };
let signingIn = false;

async function readAccount() {
  const r = await send({ type: "accountGet" });
  account = r?.ok ? { signedIn: !!r.signedIn, copy: r.copy || { on: false } } : { signedIn: false, copy: { on: false } };
  paintAccount();
}

/** When, in words: "just now", "4 minutes ago", "2 hours ago", "on November 12". */
function agoWords(at) {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `on ${new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric" })}`;
}

/** The copy's switch, in words: off, on and when it last went up, or why it did not. */
function copyWords(c) {
  if (c.on && c.error) return { words: `On, not copied yet: ${c.error}`, tone: "bad" };
  if (c.error) return { words: c.error, tone: "bad" };
  if (!c.on) return { words: "Off: these proxies stay in this browser only.", tone: "" };
  if (!c.at) return { words: "On: copying now.", tone: "" };
  const n = Number(c.count) || 0;
  return { words: `On: ${P.spaced(n)} ${n === 1 ? "proxy" : "proxies"} copied ${agoWords(c.at)}, logins included, stored encrypted.`, tone: "" };
}

function paintAccount() {
  const on = account.signedIn;
  const btn = $("accountBtn");
  btn.classList.toggle("is-signed", on);
  btn.title = on ? "Your HProxy account" : "Sign in with HProxy (optional)";
  $("accountBtnWords").textContent = on ? "Account" : "Sign in";
  $("accountTitle").textContent = on ? "Your HProxy account" : "Sign in with HProxy";
  $("accountOptional").hidden = on;
  $("accountOut").hidden = on;
  $("accountIn").hidden = !on;
  $("accountSignIn").hidden = on;
  $("accountSignOut").hidden = !on;
  $("accountClose").textContent = on ? "Done" : "Not now";
  $("copyOn").checked = !!account.copy.on;
  const said = copyWords(account.copy);
  $("copySaid").textContent = said.words;
  if (said.tone) $("copySaid").dataset.tone = said.tone;
  else delete $("copySaid").dataset.tone;
  // The page's own words about where the list is kept follow the copy.
  if (ready) render();
}

function accountSaid(words, tone = "") {
  const n = $("accountMsg");
  n.textContent = words;
  n.hidden = !words;
  if (tone) n.dataset.tone = tone;
  else delete n.dataset.tone;
}

function openAccount() {
  closeMenu();
  accountSaid("");
  paintAccount();
  $("scrim").hidden = false;
  $("accountDialog").hidden = false;
  setTimeout(() => (account.signedIn ? $("accountClose") : $("accountSignIn")).focus(), 20);
}
function closeAccount() {
  $("scrim").hidden = true;
  $("accountDialog").hidden = true;
  // The next "#account" (the popup's button) opens it again.
  if (location.hash === "#account") history.replaceState(null, "", location.pathname + location.search);
}

async function signIn() {
  if (signingIn) return;
  signingIn = true;
  const btn = $("accountSignIn");
  btn.disabled = true;
  btn.textContent = "Waiting for the sign-in";
  accountSaid("");
  try {
    const back = await chrome.identity.launchWebAuthFlow({ url: ACCOUNT.signInUrl(chrome.runtime.id), interactive: true });
    const key = ACCOUNT.keyFromRedirect(back);
    if (!key) throw new Error("HProxy sent no key back. Try again.");
    await ACCOUNT.keepKey(key);
    // An open popup draws its plans (background.js, "accountSignedIn").
    await send({ type: "accountSignedIn" });
    await readAccount();
    accountSaid("Signed in. Your plans are in the popup now.");
  } catch (e) {
    const why = String(e?.message || e);
    // The window closed by the person is no failure to report (Chrome: "The user did not approve access.").
    if (!/did not approve|closed|cancel/i.test(why)) accountSaid(`Could not sign in: ${why}`, "bad");
  } finally {
    signingIn = false;
    btn.disabled = false;
    btn.textContent = "Sign in with HProxy";
  }
}

async function signOut() {
  await send({ type: "accountSignOut" });
  await readAccount();
  accountSaid("Signed out. A copy kept in your account stays there until you switch it off while signed in.");
}

async function setCopy(on) {
  $("copyOn").disabled = true;
  const r = await send({ type: "copySet", on });
  $("copyOn").disabled = false;
  if (!r?.ok) accountSaid(r?.error || "That did not go through. Try again.", "bad");
  else accountSaid(on ? "" : "The copy is deleted from your account. Your proxies here stay as they are.");
  await readAccount();
}

async function pullCopy() {
  const b = $("copyPull");
  b.disabled = true;
  const r = await send({ type: "copyPull" });
  b.disabled = false;
  if (!r?.ok) return accountSaid(r?.error || "Your account's list could not be read. Try again.", "bad");
  if (!r.inAccount) return accountSaid("Your account keeps no proxies yet. Switch the copy on in a browser that has them.");
  const said = [r.added ? `${P.spaced(r.added)} added` : "Nothing new to add"];
  if (r.already) said.push(`${P.spaced(r.already)} ${r.already === 1 ? "was" : "were"} here already`);
  if (r.refused) said.push(`${P.spaced(r.refused)} left out: the list is full`);
  accountSaid(`${said.join(", ")}.`);
}

$("accountBtn").addEventListener("click", openAccount);
$("accountClose").addEventListener("click", closeAccount);
$("accountSignIn").addEventListener("click", () => void signIn());
$("accountSignOut").addEventListener("click", () => void signOut());
$("copyOn").addEventListener("change", (e) => void setCopy(e.target.checked));
$("copyPull").addEventListener("click", () => void pullCopy());
// The popup's "Sign in with HProxy" brings this page forward at #account.
window.addEventListener("hashchange", () => {
  if (location.hash === "#account") openAccount();
});

/* ── start ─────────────────────────────────────────────────────────── */

try {
  const s = localStorage.getItem(SORT_KEY);
  if (P.isSavedSort(s)) sort = s;
} catch {
  /* the first order */
}
await readSaved();
render();
await takeIncoming();
await refreshStatus();
await readAccount();
if (location.hash === "#account") openAccount();
await logReadRoutes();
drawLog();

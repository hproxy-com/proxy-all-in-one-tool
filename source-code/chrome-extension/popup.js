/* ============================================================
   HProxy popup: a proxy connector and a proxy analyzer at once.

   Connect your own proxy, and see immediately what it is actually doing.
   Connecting and analyzing are one motion.

   ── A PROXY CONNECTOR (2026-10-12, and only that since 1.1.0) ──────────
   popup.html: on top the computer app's Connect page made small, the dot map
   with the H switch on it, the state in words over it and where you appear
   under it; under that, in a list of its own that scrolls, the checks in one
   line that opens, then My proxies. A saved proxy is a row you connect with
   one click. Settings is a page behind the gear. Until 1.0.6 a white page
   with a round power button. Until 1.0.9 a second tab held free public
   proxies by country; since 1.1.0 the extension is the connector for your
   own proxies.

   Every element lookup still goes through `el()`, which returns null for
   anything the markup does not render, and every write checks first, so
   the markup can change without forking the logic.

   State lives in the background worker (background.js). This file is a
   remote control that reads and commands, and owns no session truth.
   ============================================================ */

import { analyze } from "./analyzer.js";
import { parseLine } from "./line.js";
import { httpTwinPort } from "./gateways.js";
import { COUNTRY_CELLS, LABELS, OTHER_LAND } from "./world.js";
import { PITCH, dots } from "./map.js";
import { riseIn, rollDigits, slideIn, unfold } from "./motion.js";

/* A saved proxy's last day, read the way the worker reads it (expiry.js, a
   plain script popup.html loads before this module). */
const { cleanDate, todayHere, daysLeft, expiryOf, dayWords, SOON } = globalThis.HPROXY_EXPIRY;
/* What a saved proxy is (places.js, a plain script popup.html loads before this module): its
   address with its login's user, so sessions on one gateway stay apart (1.0.7). */
const P = globalThis.HPROXY_PLACES;
const { parts: failureParts } = globalThis.HPROXY_FAILURE;
/* A saved proxy's name and note are kept as long as the computer app's
   library keeps them (proxy-engine/hproxy-places, library.rs). */
const MAX_NAME = 60;
const MAX_NOTE = 500;


/* ── element access, skin-tolerant ──────────────────────────────────── */

const cache = new Map();
function el(id) {
  if (!cache.has(id)) cache.set(id, document.getElementById(id));
  return cache.get(id);
}
/** Write text only if the markup has the element, and only when it changes (markRow says why). */
function text(id, value) {
  const node = el(id);
  if (node && node.textContent !== value) node.textContent = value;
}
/** Show or hide only if this skin rendered the element. */
function show(id, visible) {
  const node = el(id);
  if (node) node.hidden = !visible;
}
function on(id, event, handler) {
  el(id)?.addEventListener(event, handler);
}

/* ── state ──────────────────────────────────────────────────────────── */

let savedFilter = "";
/* My proxies' order, one of the four of "Your proxies" (places.js SAVED_SORTS: recently used,
   fastest first, by name, expires soonest), chosen in the title row (1.2.0; until then a link
   switched between newest and soonest last day). Kept between openings. */
let savedSort = "recent";
const SORT_KEY = "hproxy_saved_sort";
/* The saved proxy pressed last, until the worker answers ("host:port"). */
let connectingKey = null;
let active = null;
/* The worker is testing a proxy right now (from the last status). */
let busyNow = false;
/* The worker is trying the next proxy of a group right now, New IP (from the last status). */
let searchingNow = false;
/* Where the switch goes when pressed: the last place connected to. */
let lastTarget = null;
let analyzing = false;
/* The last status had a connection whose checks mean something (refreshStatus). */
let wasCheckable = false;
/* Signed in with HProxy (1.2.0, drawAccount): the plans card shows, and the empty list stops
   offering the sign-in. */
let signedIn = false;

/* ── storage ────────────────────────────────────────────────────────── */

const store = {
  get: (area, key, fallback) =>
    new Promise((r) => chrome.storage[area].get(key, (o) => r(o?.[key] ?? fallback))),
  set: (area, key, value) => new Promise((r) => chrome.storage[area].set({ [key]: value }, r)),
};

function send(msg) {
  return new Promise((res) => {
    try {
      chrome.runtime.sendMessage(msg, res);
    } catch {
      res(null);
    }
  });
}

/* ── formatting ─────────────────────────────────────────────────────── */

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
/* PNGs made from flags/*.svg by scripts/rasterize-flags.mjs: 2.0 MB of SVG
   became a few hundred bytes a flag, decoded off the main thread. */
function flagImg(cc) {
  return /^[A-Za-z]{2}$/.test(cc || "")
    ? `<img class="flag" src="flags/${String(cc).toLowerCase()}.png" alt="" decoding="async">`
    : `<span class="flag--none"></span>`;
}
function escapeHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

/* ── the switch and where you appear ────────────────────────────────── */

/** Write text and, when it changed, let the new words rise in (motion.js). */
function textRise(id, value) {
  const node = el(id);
  if (!node || node.textContent === value) return;
  node.textContent = value;
  riseIn(node);
}

/* The lines under the switch while connected: the address, and under it
   "United States · your proxy". A new address keeps its place and its digits
   roll over (New IP), new words rise in under it, and lines that gain or lose
   their address rise in whole. The address shown last is remembered, so the
   next one rolls from it. */
function setSub(words, ip = "") {
  const box = el("statusSub");
  const ipNode = el("subIp");
  const wordsNode = el("subWords");
  if (!box || !ipNode || !wordsNode) return;
  const hadIp = box.dataset.ip === "1";
  const wordsChanged = wordsNode.textContent !== words;
  box.dataset.ip = ip ? "1" : "0";
  ipNode.hidden = !ip;
  if (ip) rollDigits(ipNode, ip);
  wordsNode.textContent = words;
  if (hadIp !== !!ip) riseIn(box);
  else if (wordsChanged) riseIn(wordsNode);
}

/* The house's marks (square ends, like the H), drawn inline. */
const OUT_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 16.5 16.5 7.5M9.5 7.5h7v7" /></svg>`;
const LIST_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h1M4.5 12h1M4.5 17.5h1" /></svg>`;
const GLOBE_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>`;
const KEY_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8m-3 3 2.5 2.5M13.5 9.5 16 12" /></svg>`;
const CROSS_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6.5 6.5 11 11M17.5 6.5l-11 11" /></svg>`;
const PEN_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 19.5h4l10.5-10.5-4-4L4.5 15.5z" /><path d="m12.5 7.5 4 4" /></svg>`;
const H_SVG = `<svg class="solid" viewBox="0 0 22 26" aria-hidden="true"><path d="M0 0V0C3.98547 0 7.21633 3.23086 7.21633 7.21633V26H0V0Z" /><rect x="14.2188" width="7.21633" height="26" /><path d="M7.2349 26H0V15.9714C0 12.4548 2.85076 9.60408 6.36735 9.60408H14.2204V0H21.4367V10.4531C21.4367 13.9696 18.586 16.8204 15.0694 16.8204H7.2349V26Z" /></svg>`;

/** Where you appear: the exit's flag, or a globe when its country is not known yet. */
function setNowFlag(cc) {
  const node = el("nowFlag");
  if (!node || node.dataset.cc === cc) return;
  node.dataset.cc = cc;
  node.innerHTML = cc ? flagImg(cc) : GLOBE_SVG;
}

/* ── the map ────────────────────────────────────────────────────────── */

/* The computer app's dot map in the popup's top: the same world
   (world.js, generated from the app's data), one path of dots for the land
   and one for the country lit, used under the flood and on it. A dot is a line
   of no length with round ends (map.js draws them, shared with the welcome
   tab). A camera moves it: the world at rest, the country brought over the
   words once you are on it. */
/* Where the world rests, under the bar on top. */
const WORLD_VIEW = "translate(-38.4px, 22px) scale(1.2)";
/* Where the camera brings a country (the pin, popup.css), and how close. */
const PIN = { x: 192, y: 34, scale: 1.7 };

/* A country's dots. Many fall between the cells of a map this coarse (the
   Netherlands, Singapore, Hong Kong): those are one dot, where they are. */
function countryDots(code) {
  if (COUNTRY_CELLS[code]) return dots(COUNTRY_CELLS[code]);
  const at = LABELS[code];
  return at ? `M${(at[0] * PITCH).toFixed(1)} ${(at[1] * PITCH).toFixed(1)}h0` : "";
}

function drawLand() {
  const land = [...Object.values(COUNTRY_CELLS), OTHER_LAND].join(",");
  el("mapLand")?.setAttribute("d", dots(land));
  el("conn")?.style.setProperty("--cam", WORLD_VIEW);
}

let litCountry = null;
let camera = WORLD_VIEW;
/* Light a country ("" for none); `fly` brings it over the words. */
function placeOnMap(cc, fly) {
  const code = String(cc || "").toLowerCase();
  if (code !== litCountry) {
    litCountry = code;
    el("mapLit")?.setAttribute("d", countryDots(code));
  }
  const at = fly ? LABELS[code] : null;
  const view = at
    ? `translate(${(PIN.x - PIN.scale * at[0] * PITCH).toFixed(1)}px, ${(PIN.y - PIN.scale * at[1] * PITCH).toFixed(1)}px) scale(${PIN.scale})`
    : WORLD_VIEW;
  const conn = el("conn");
  conn?.toggleAttribute("data-placed", !!at);
  if (view === camera) return;
  camera = view;
  conn?.style.setProperty("--cam", view);
}

/* The place connected last: kept after every connect, and the saved proxy of yours on its own
   (until 1.0.9 a free country connected since could not hide it from the switch that way). */
const LAST_KEY = "hproxy_last_target";
const LAST_OWN_KEY = "hproxy_last_own";
let lastOwn = null;
async function rememberTarget(target) {
  lastTarget = target;
  await store.set("local", LAST_KEY, target);
  if (target?.kind === "pin") {
    lastOwn = target;
    await store.set("local", LAST_OWN_KEY, target);
  }
}

/* What a press on the switch says with nothing of yours to connect (2026-10-18), the apps'
   words too. */
const ADD_FIRST = "Add your proxies first to start connecting!";

/* What the switch connects: your saved proxy used last, else the newest one you saved. Null: none
   saved. The apps' rule (hproxy-places switch_place). */
function switchTarget(list) {
  // One rule with the on/off shortcut (places.js, switchTargetOf); a key written before 1.0.7 still finds its proxy.
  return P.switchTargetOf(list, lastOwn, lastTarget);
}

/* The switch. Connected, or still connecting: back to your own address. Otherwise your own
   proxy (switchTarget); with none, the place to paste them, and why. */
async function toggleConnection() {
  if (active || busyNow) return doDisconnect();
  // The place connected last was one of your HProxy plans (1.2.0): that plan again, same choices.
  const plan = planTarget();
  if (plan) return connectPlan(plan);
  const target = switchTarget(await store.get("local", "hproxy_byo", []));
  if (target) return connectSaved(target);
  // Nothing of yours saved, signed in: the plan the card shows.
  if (signedIn && currentPlan()) return connectPlan();
  // Nothing to connect: the line under the switch says what it needs, and Add proxies is the way (1.2.1).
  text("heroHint", ADD_FIRST);
  show("heroHint", true);
  el("addFirst")?.focus();
}

/* Free proxies are gone (1.1.0). A copy that updated while it was on one was put back on its own
   address by the worker (background.js, retireFreeSession), which leaves a note: said once, here.
   (The first start's "How do you want to start?" went with them: it asked between your own proxies
   and a free one, and the paste box with "No proxies yet? Get some" is the start now.) */
const FREE_GONE_KEY = "hproxy_free_gone";
async function drawFreeGone() {
  const gone = await store.get("local", FREE_GONE_KEY, null);
  if (!gone) return;
  await chrome.storage.local.remove(FREE_GONE_KEY);
  byoMsg("Free proxies are gone from the extension: they kept going dead. You are on your own address now. Paste a proxy of yours to connect.", "info");
}

/** Where the switch goes, in words: your saved proxy by its name when it has one; null with none. */
function nextWords() {
  const plan = planTarget();
  if (plan) return planWords(plan);
  const target = switchTarget(savedList);
  if (target) return target.name || `${target.host}:${target.port}`;
  const card = signedIn ? cardTarget() : null;
  return card ? planWords(card) : null;
}

/* Off, the switch's title and the line under it say where it goes; on, the
   title says it disconnects. Painted again when the saved list changes, as a
   name may have been given meanwhile. */
function paintNext() {
  const sw = el("connSwitch");
  const next = nextWords();
  if (sw) sw.title = sw.getAttribute("aria-checked") === "true" ? "Disconnect" : next ? `Connect to ${next}` : ADD_FIRST;
  /* The line under the switch speaks only when it is pressed with nothing to connect
     (toggleConnection): where it goes is the row under the top (1.2.1, drawThrough). */
  text("heroHint", ADD_FIRST);
  // Off, the map lights the country the switch would take you to, as far as it is known.
  if (!active) placeOnMap((planTarget() || switchTarget(savedList))?.country, false);
  drawThrough();
}

/* ── Connected through (1.2.1, the app's Connect page made small) ───────
   Since 1.2.1 logical and simple, few words and few buttons, the way the app looks. Under the top, one
   row: what the switch connects through (the connection in use, else the place it goes back to: a
   plan, a saved proxy, or the plans card's choice); "Change" opens "Where to", where proxies are
   chosen, pasted and added (openWhere). With nothing to connect: the one way in, Add proxies ("Your
   proxies" on its box), and the sign-in for an HProxy customer. */
function drawThrough() {
  if (!el("throughRow")) return;
  let lead = "";
  let name = "";
  if (active) {
    if (active.plan) {
      lead = H_SVG;
      name = planWords({ name: active.plan.name, country: active.plan.country });
    } else {
      const x = P.findSaved(savedList, activeKey());
      lead = flagImg(x?.country || active.country);
      name = x?.name || (x ? `${x.host}:${x.port}` : active.label || activeKey() || "");
    }
  } else {
    const plan = planTarget();
    const saved = plan ? null : switchTarget(savedList);
    const card = plan || saved || !signedIn ? null : cardTarget();
    if (plan || card) {
      lead = H_SVG;
      name = planWords(plan || card);
    } else if (saved) {
      lead = flagImg(saved.country);
      name = saved.name || `${saved.host}:${saved.port}`;
    }
  }
  const has = !!name;
  show("throughRow", has);
  show("startBox", !has && !busyNow);
  show("startSignIn", !has && !signedIn);
  text("throughLabel", active ? "Connected through" : "Connects through");
  text("throughName", name);
  const leadNode = el("throughLead");
  if (leadNode && leadNode.dataset.lead !== lead) {
    leadNode.innerHTML = lead;
    leadNode.dataset.lead = lead;
  }
}

/** "Where to": a page of its own behind Change, as Settings is behind the gear. */
function openWhere(open) {
  const main = el("main");
  const where = el("where");
  if (!main || !where || where.hidden === !open) return;
  if (open) where.style.minHeight = `${main.offsetHeight}px`;
  main.hidden = open;
  where.hidden = !open;
  slideIn(open ? where : main, open ? "right" : "left");
}

/* ── status ─────────────────────────────────────────────────────────── */

/* A proxy that stopped: what that means right now. */
function stoppedWords(a) {
  if (a.ownAddress) return "You are on your own address until it answers.";
  return a.killSwitch ? "Kill switch on: pages wait until it answers." : "It stopped answering.";
}

async function refreshStatus({ rerunAnalysis = false } = {}) {
  const was = active?.exitIp;
  const res = await send({ type: "status" });
  active = res?.active || null;
  /* The worker is trying the next proxy of the group in use (New IP). Nothing
     has moved yet: pages stay where they were until it passes. */
  const searching = !!res?.searching;
  /* A proxy of their own is being tried once, right after connecting. */
  const testing = !!res?.testing;

  const on_ = !!active;
  const failing = !!active?.failing;
  /* Another extension holds Chrome's proxy, so our exit is NOT in effect. This
     is a warning state, not a healthy connection: show it as such even though a
     session exists, so we never display a green "Connected" over traffic that is
     not going through us. (Teardown: ~20 rivals detect this, we did not.) */
  const hijacked = !!active?.hijacked;
  /* A policy (a company-managed browser) sets the proxy: nobody can change it. */
  const policy = !!active?.policy;
  const refused = !!active?.loginRefused;
  /* Their own proxy, and nothing came back through it right after connecting. */
  const silent = on_ && active.mode === "pin" && active.verified === false;
  const warn = on_ && (failing || hijacked || policy || refused || silent);
  /* Why it failed, by its name: "Timed out", and what that means (failure.js). */
  const failure = failureParts(active?.why);
  busyNow = searching || testing;
  searchingNow = searching;

  /* The header's phase, as the app names them: the look hangs on it. */
  const phase = on_ ? (searching ? "rotating" : "on") : busyNow ? "connecting" : "off";
  const conn = el("conn");
  if (conn) {
    conn.dataset.phase = phase;
    conn.toggleAttribute("data-failing", warn);
  }
  /* The switch: on while connected or connecting. Off, the line under it says
     where it goes: your proxy used last (paintNext), or, with none, that yours
     come first. */
  const lit = on_ || busyNow;
  el("connSwitch")?.setAttribute("aria-checked", String(lit));
  // The row under the top names where the switch goes (1.2.1); the line under it only speaks when needed.
  show("heroHint", false);
  paintNext();

  /* Where you appear, while there is a connection. Its checks only while
     there is something of it to measure: a proxy that refuses the login, has
     not answered, or is not the one in effect (a policy, another extension)
     carries nothing to check, and the line above already says why (its
     checks once said "Not carrying traffic" under "Waiting for an answer",
     over six rows of "could not measure"). */
  show("now", lit);
  const checkable = on_ && !policy && !hijacked && !refused && !silent && !failing;
  show("analyze", checkable);
  const cc = on_ && active.country ? String(active.country).toUpperCase() : "";
  setNowFlag(cc);
  const where = cc ? ccName(cc) : "";
  if (on_) placeOnMap(cc, true);

  if (on_ && policy) {
    textRise("statusTitle", "Set by your organisation");
    setSub("A policy controls this browser's proxy, so no extension can change it.");
    show("newIpBtn", false);
  } else if (on_ && hijacked) {
    textRise("statusTitle", "Another extension is in control");
    setSub("Disable your other proxy or VPN extension, then reconnect.");
    show("newIpBtn", false);
  } else if (on_ && refused) {
    /* Reads exactly like a dead proxy otherwise, and the fix is the password. In the proxy's own words when it gave
       them (failure.js ofLoginRefusal): HProxy's gateway names an old password and when it changed (2026-12-14), and
       a plan connected from the account gets its new password by being connected again. */
    const why = active.loginRefusedWhy && active.loginRefusedWhy !== globalThis.HPROXY_FAILURE.LOGIN_REFUSED ? active.loginRefusedWhy : "";
    const said = failureParts(why);
    if (said.name === "Old password") {
      textRise("statusTitle", "Old password");
      setSub(`${said.detail}. ${active.plan ? "Connect the plan again: that brings its new password." : "Paste the current password from your dashboard."}`);
    } else if (said.name) {
      textRise("statusTitle", said.name);
      setSub(`${said.detail}.`);
    } else {
      textRise("statusTitle", "Login refused");
      setSub("The proxy refused the login. Check the username and password.");
    }
    show("newIpBtn", false);
  } else if (silent) {
    /* No answer yet: while the worker still asks it again (background.js,
       pinRecheck), say so; "check the address" only once it stopped asking.
       A new phone or home line can take a while to answer the first time. */
    textRise("statusTitle", active.rechecking ? "Waiting for an answer" : failure.name || "No answer yet");
    setSub(
      active.rechecking
        ? failure.name
          ? `${failure.name}. Asking it again.`
          : "Nothing came back yet. Asking it again."
        : `${failure.detail || "Nothing came back through this proxy."} Check the address and the login.`,
    );
    show("newIpBtn", false);
  } else if (on_) {
    textRise("statusTitle", failing ? failure.name || "Stopped working" : "Connected");
    const ip = active.exitIp || active.host;
    // Where you appear; what you are connected through is the row under the top (1.2.1, drawThrough).
    const said = where;
    if (searching) setSub(active.plan ? "getting a new IP from your plan" : "trying the next one of the group", ip);
    else if (testing) setSub("testing the connection", ip);
    else if (failing) setSub(stoppedWords(active));
    /* Chrome keeps another login for this address and could not be made to forget it (background.js,
       heldLoginAt and makeRoomFor; measured 2026-11-10): said, so nobody believes they are on a
       session they are not on. */
    else if (active.firstLogin) setSub(`Still on ${active.firstLogin}: Chrome keeps one login per address until it restarts`, ip);
    else setSub(said, ip);
    // New IP: the next of your proxy's group, when it has another (1.0.7); a plan's line always has a next (1.2.0).
    show("newIpBtn", active.mode === "pin" && (!!active.plan || P.pasteRing(savedList, activeKey()).length > 0));
    const newIpBtn = el("newIpBtn");
    if (newIpBtn) newIpBtn.title = active.plan ? "A new IP from your plan" : "The next proxy of the same group";
  } else if (busyNow) {
    textRise("statusTitle", "Connecting");
    setSub(searching ? "Your pages stay where they are until it passes." : "Finding out which protocol it speaks");
    show("newIpBtn", false);
  } else {
    textRise("statusTitle", "Not connected");
    show("newIpBtn", false);
  }

  markSavedStates();
  followWaiting();
  void drawSiteNow();
  paintPlanGo();

  /* Checked again when asked, when the exit changed, or when the connection
     just became one to check (a proxy that answered late); not on every
     status, as the checks make network calls. With nothing connected the run
     only clears the last verdict. */
  const due = rerunAnalysis || was !== active?.exitIp || (checkable && !wasCheckable);
  wasCheckable = checkable;
  if (due && (checkable || !on_)) runAnalysis();
  // A connection with nothing to check (a refused login, no answer yet) has settled as it is.
  else if (on_ && !checkable && !analyzing) el("analyze")?.setAttribute("data-state", "done");
}

/* ── the analyzer: the checks of this connection ───────────────────────
   One line under where you appear: the verdict with its mark and how many
   checks ran; pressed, it opens to one line per check, the sentence behind a
   check only where there is something to act on (since 2026-10-12; it was a
   list of seven rows with a sentence each, always open, and read as a wall
   of text). It opens by itself on a leak. Nothing runs while nothing is
   connected. */

const STATUS_WORD = { ok: "Clear", warn: "Check", bad: "Leaking", unknown: "Unknown", skip: "Idle" };

/** Open or close the checks' list: it unfolds, and what is under it moves down with it. */
function openChecks(open) {
  const head = el("checksToggle");
  if (!head || (head.getAttribute("aria-expanded") === "true") === open) return;
  head.setAttribute("aria-expanded", String(open));
  // Not while the whole section is hidden: nothing to see move.
  if (el("analyze")?.hidden) show("checksBody", open);
  else unfold(el("checksBody"), open);
}

/* A run asked for while one is going: it runs right after, on the connection
   as it is then, so the newest state always has the last word (a run on a
   proxy that had not answered yet once finished after it answered and left
   "Not carrying traffic" on screen). */
let analysisAgain = false;

async function runAnalysis() {
  const list = el("analyzeList");
  if (!list) return;
  if (analyzing) {
    analysisAgain = true;
    return;
  }
  if (!active) {
    list.textContent = "";
    setVerdict({ status: "skip", headline: "Not connected", detail: "" });
    text("checksCount", "");
    openChecks(false);
    // Settled: with nothing connected there is nothing to check.
    el("analyze")?.setAttribute("data-state", "done");
    return;
  }
  analyzing = true;

  el("analyze")?.setAttribute("data-state", "running");
  setVerdict({ status: "unknown", headline: "Checking this connection", detail: "" });
  text("checksCount", "");

  /* Rows are painted as they arrive rather than at the end. Two checks
     make network calls and one does not; making the six fast answers
     wait for the slowest is the difference between "instant" and "laggy"
     for the exact same total work. */
  const seen = new Map();
  const paint = () => {
    /* Skipped rows are not rendered. With nothing connected that is six
       lines all saying "Not connected", which is a wall of text restating
       the one line above it. The verdict says it once. */
    const rows = [...seen.values()]
      .filter((r) => r.status !== "skip")
      .sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
    list.textContent = "";
    for (const row of rows) list.appendChild(analyzeRow(row));
  };

  try {
    const { verdict, rows } = await analyze(active, (row) => {
      seen.set(row.id, row);
      paint();
    });
    setVerdict(verdict);
    const ran = rows.filter((r) => r.status !== "skip").length;
    text("checksCount", ran ? `${ran} checks` : "");
    /* A leak, or a proxy carrying nothing, opens the list by itself. A time
       zone or a language that does not match the exit stays one line: it is
       so with almost every proxy abroad, and a list that opens every time is
       one people stop reading. */
    if (verdict.status === "bad") openChecks(true);
  } catch (e) {
    setVerdict({ status: "unknown", headline: "The check did not finish", detail: e?.message || String(e) });
  } finally {
    // Always released: a stuck flag would silently end every later check.
    el("analyze")?.setAttribute("data-state", "done");
    analyzing = false;
  }
  if (analysisAgain) {
    analysisAgain = false;
    runAnalysis();
  }
}

/* Reading order, fixed. The analyzer sorts by severity for its verdict,
   but the LIST stays in a stable order so the rows do not jump around
   between runs and make the panel feel unreliable. */
const ORDER = ["exit", "transparency", "dns", "webrtc", "timezone", "locale", "latency"];

/* The verdict's own sentence names the checks the list shows right under it
   ("Exit address, Header leaks"), or says the headline again ("Nothing is
   leaking"): it is the line's tooltip, not a line of its own. */
function setVerdict(v) {
  const node = el("verdict");
  if (!node) return;
  node.dataset.status = v.status;
  text("verdictHead", v.headline);
  const head = el("checksToggle");
  if (head) head.title = v.detail || "";
}

function analyzeRow(row) {
  const node = document.createElement("div");
  node.className = "arow";
  node.dataset.status = row.status;
  const state = STATUS_WORD[row.status] || "";

  /* ⚠️ Label, value and detail are DIRECT children on purpose: grid
     placement only applies to direct grid children (a wrapper once
     swallowed them and the label ran into the detail on one line).

     No state word: the mark carries the status for everyone (it is
     labelled), and "CLEAR" repeated down a column of healthy rows is the
     noise that teaches people to stop reading a security panel. */
  /* One line: its mark, its name, what it found. The sentence behind it is
     its tooltip when all is clear, and its second line when it is not. */
  node.title = row.detail || "";
  node.innerHTML =
    `<span class="arow-dot" role="img" aria-label="${escapeHtml(state)}"></span>` +
    `<span class="arow-label">${escapeHtml(row.label)}</span>` +
    `<span class="arow-value">${escapeHtml(row.headline || "")}</span>` +
    `<span class="arow-detail">${escapeHtml(row.detail || "")}</span>`;

  /* A finding the user cannot act on is a complaint. When a check knows
     how to fix itself, the row carries the button. */
  if (row.fix) {
    const btn = document.createElement("button");
    btn.className = "btn btn--ghost btn--sm arow-fix";
    btn.textContent = row.fix.label;
    btn.addEventListener("click", () => applyFix(row.fix.id, btn));
    node.appendChild(btn);
  }
  return node;
}

async function applyFix(id, btn) {
  btn.disabled = true;
  btn.textContent = "Applying";
  if (id === "lock-webrtc") {
    await new Promise((r) =>
      chrome.privacy.network.webRTCIPHandlingPolicy.set({ value: "disable_non_proxied_udp" }, r),
    );
  }
  await runAnalysis();
}

/* ── the rows you connect through ──────────────────────────────────────
   A saved proxy is a row: what it is on the left, how it stands on the
   right. Pressing one connects it; pressing the one in use disconnects. At
   rest a row is only its name and its second line; pointed at, it says
   Connect (popup.css). */

const SPIN = `<span class="spin"></span>`;

/* The last press that did not connect: its row says why in place of its
   second line, until the next press. `at` is a saved proxy's key. */
let failedAt = null;

/** A press that went nowhere: remember why, for its row to say. */
function noteFailure(at, r) {
  failedAt = r && r.ok === false ? { at, error: r.error || "Could not connect. Try again." } : null;
}

/** How a row stands: connecting, in use, in use but broken, failed, or none. */
function markRow(row, { turning, inUse, broken, failed, brokenWord = "Stopped" }) {
  row.classList.toggle("is-connecting", turning);
  row.classList.toggle("is-active", inUse && !turning && !broken);
  row.classList.toggle("is-warn", inUse && !turning && broken);
  row.classList.toggle("is-failed", failed && !turning && !inUse);
  /* Written only when it changes: every status refresh passes here, and a
     row whose words are rewritten under a still mouse loses its hover (its
     Connect and its × vanish) until the mouse moves again. */
  const go = row.querySelector(".row-go");
  const goNow = turning ? SPIN : inUse && broken ? brokenWord : inUse ? "Connected" : "Connect";
  if (go && go.innerHTML !== goNow) go.innerHTML = goNow;
  const meta = row.querySelector(".row-meta");
  if (meta && row.dataset.meta !== undefined) {
    const metaNow = failed && !turning && !inUse ? failedAt.error : row.dataset.meta;
    if (meta.textContent !== metaNow) meta.textContent = metaNow;
  }
}

/** Enter or Space on a focused row presses it, as a click does. */
function pressable(row, press) {
  row.setAttribute("role", "button");
  row.tabIndex = 0;
  row.addEventListener("click", press);
  row.addEventListener("keydown", (e) => {
    if (e.target !== row || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    press();
  });
}

/* A press elsewhere is waiting for its answer: until it comes, the row in
   use stays in use (pages stay where they are until the new one passes) and
   is not the one connecting. */
const pressedElsewhere = (self) => !!connectingKey && connectingKey !== self;

/* ── connect actions ────────────────────────────────────────────────── */

async function newIp() {
  const btn = el("newIpBtn");
  if (btn) btn.disabled = true;
  text("newIpWords", "Finding");
  // The next of your proxy's group (background.js, ownNewIp).
  const r = await send({ type: "ownNewIp" });
  if (btn) btn.disabled = false;
  text("newIpWords", "New IP");
  await refreshStatus({ rerunAnalysis: true });
  // "Nothing else passed, you are still on X" is an answer, not a failure.
  if (r?.active?.note) setSub(r.active.note);
  else if (r && r.ok === false) setSub(r.error || "Could not change the exit.");
}

async function doDisconnect() {
  await send({ type: "disconnect" });
  await refreshStatus({ rerunAnalysis: true });
}

/* ── Proxies: bring your own ──────────────────────────────────────────
   ONE input, ONE button.

   The earlier design had three big buttons (Connect, Test, Save) and a
   protocol picker (http, https, socks5, socks). Both asked the person for
   something the extension can work out by itself.

   ── Which protocol it speaks is found in THIS browser ──
   The worker tries the proxy on a lane of its own: only its probe goes
   through the proxy, the person's pages stay where they are, and the
   first protocol that brings an answer back is the one used (background.js,
   pinFind). The line and its password never leave the browser. (Until
   version 1.0 the line, login included, went to our server's checker to
   learn its protocols, and a proxy locked to the person's own address failed
   that check while working fine here.)

   A picker also had one option that was always WRONG: a proxy advertised
   as "https" is an HTTP proxy that supports CONNECT, not a TLS-terminating
   one, so Chrome must be given the scheme "http". Picking HTTPS made Chrome
   TLS-handshake the proxy itself and fail.

   ── Why Test and Save are gone ──
   Connecting IS the test: the analyzer below runs on every connect and
   says more than a one-line "Alive" ever did. And a proxy you just
   connected to is one you want kept, so saving is a consequence, not a
   decision to make first.

   ── Nothing answering never blocks a connect ──
   A proxy may refuse only our probe's address and carry everything else.
   So when no protocol answered, it still connects with the best guess and
   the status says that nothing came back yet. Only a refused login stops
   it: every protocol would refuse the same login. */

/* The line is read by the engine's own parser (line.js), so every shape the
   desktop app and the website accept works here too: user:pass@host:port,
   socks5://..., login first, CSV, IPv6. It used to be split on ":" and
   refused all of those. */
function parseByo(str) {
  return parseLine(str);
}

/* The protocols to try, in order: places.js (shared with the "Your proxies" page since 1.0.7).
   ⚠️ Chrome cannot send a login to a SOCKS proxy, so a line with a login goes over HTTP first. */
const schemesToTry = P.schemesToTry;


/* The note under the field speaks of the proxy pasted last ("host:port"):
   it goes once another one is in use, once nothing is (after it said
   Connected), or when a row is pressed. Never while the paste is still
   connecting (`pasting`): the session then is still the one before. */
let byoNoteKey = null;
let pasting = false;

/* ── A list pasted in the popup (1.1.0) ─────────────────────────────────
   A list is pasted right here, no new tab. Every line is kept at once and tested by the worker (testList with save), which
   writes each answer onto its saved proxy, so nothing is lost when the popup closes meanwhile: the
   rows show the answers as they come, and the line under the box counts them. Afterwards the ones
   that did not answer can go in one press. A full list keeps what fits and says so (places.js,
   keepProxies); a line that is no proxy is named. The "Your proxies" page keeps its own review. */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let listTest = null; // { run, planned, ok, failed: [keys], done }

async function pasteList(text) {
  const { items, bad } = P.readLines(P.listLines(text), parseLine, httpTwinPort);
  if (!items.length) return byoMsg(bad.length ? `None of these lines is a proxy (${bad[0].why}).` : "Nothing to add.", "bad");
  const at = Date.now();
  const entries = items.map((it) => ({
    host: it.host,
    port: it.port,
    username: it.username,
    password: it.password,
    schemeGuess: it.schemes[0] || "http",
    addedAt: at,
  }));
  const r = await send({ type: "savedEdit", op: "keep", entries });
  if (!r?.ok) return byoMsg(`Nothing was added: ${r?.error || "the extension did not answer"}. Try again.`, "bad");
  const input = el("byoInput");
  if (input) input.value = "";
  const kept = new Set(r.kept || []);
  const keptItems = items.filter((it) => kept.has(it.key));
  const refused = (r.refused || []).length;
  const said = [
    refused ? `${refused} did not fit: ${P.MAX_SAVED.toLocaleString("en-US")} is the most, remove some first.` : "",
    bad.length ? `${bad.length} ${bad.length === 1 ? "line is" : "lines are"} no proxy.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  if (!keptItems.length) return byoMsg(said || "Nothing new to add.", "bad");
  show("byoRemoveDead", false);
  let t = await send({ type: "testList", items: keptItems, save: true });
  // A test still running (Test all on the "Your proxies" page): asked again a few times, never for long.
  for (let i = 0; i < 20 && !t?.ok && /running already/.test(t?.error || ""); i++) {
    await sleep(300);
    t = await send({ type: "testList", items: keptItems, save: true });
  }
  if (!t?.ok) {
    listTest = null;
    return byoMsg(`${keptItems.length} saved. They were not tested: ${t?.error || "the extension did not answer"}. ${said}`.trim(), "info");
  }
  /* Kept but not tested, and why (the worker's testPlan): past the first P.REVIEW_TESTS lines; more
     sessions of one gateway than Chrome can test one login at a time; other logins at the address
     of the proxy in use. A gateway list of 100 sessions tests 3 and says so of the other 97. */
  const notTested = Array.isArray(t.notTested) ? t.notTested : [];
  const atYours = notTested.filter(([, why]) => why === P.ON_YOUR_CONNECTION).length;
  const ofGateway = notTested.length - atYours;
  const pastCap = Math.max(0, keptItems.length - P.REVIEW_TESTS);
  const untested = [
    ofGateway ? `${ofGateway} more ${ofGateway === 1 ? "session" : "sessions"} of a gateway kept without a test: ${P.SESSIONS_PER_GATEWAY} of each are tested.` : "",
    atYours ? `${atYours} at the address you're connected to kept without a test.` : "",
    pastCap ? `${pastCap} past the first ${P.REVIEW_TESTS} kept without a test.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const sayAll = [said, untested].filter(Boolean).join(" ");
  if (!t.testing) {
    listTest = null;
    return byoMsg(`${keptItems.length} saved. ${sayAll}`.trim(), "info");
  }
  listTest = { run: t.run, planned: t.testing, ok: 0, failed: [], done: false, said: sayAll };
  countFeature("checker");
  drawListTest();
}

function drawListTest() {
  if (!listTest) return;
  const { planned, ok, failed, done, said } = listTest;
  const answered = ok + failed.length;
  const head = done
    ? `${ok} of ${planned} ${planned === 1 ? "works" : "work"}${failed.length ? `, ${failed.length} did not answer` : ""}.`
    : `Testing ${Math.min(answered + 1, planned)} of ${planned}${ok ? `: ${ok} ${ok === 1 ? "works" : "work"} so far` : ""}. You can close this meanwhile.`;
  byoMsg(`${head}${said ? ` ${said}` : ""}`, done && !ok ? "bad" : "info");
  text("byoRemoveDeadWords", `Remove the ${failed.length} that did not answer`);
  show("byoRemoveDead", done && failed.length > 0);
}

function onListTest(msg) {
  if (!listTest || msg.run !== listTest.run) return;
  if (msg.type === "listTest") {
    if (msg.result?.ok) listTest.ok += 1;
    else listTest.failed.push(msg.key);
  } else if (msg.type === "listTestDone") {
    listTest.done = true;
  }
  drawListTest();
}

async function removeDeadOfList() {
  const keys = listTest?.failed || [];
  if (!keys.length) return;
  const r = await send({ type: "savedEdit", op: "remove", keys });
  show("byoRemoveDead", false);
  byoMsg(r?.ok ? `Removed ${keys.length}. ${listTest.ok} kept.` : `Nothing was removed: ${r?.error || "the extension did not answer"}.`, r?.ok ? "info" : "bad");
  listTest = null;
}

function byoMsg(message, kind, key = null) {
  const node = el("byoMsg");
  if (!node) return;
  byoNoteKey = key;
  node.hidden = false;
  node.className = `msg ${kind || "info"}`;
  node.textContent = message;
}

async function byoConnectNow() {
  if (pasting) return;
  pasting = true;
  try {
    await pasteConnect();
  } finally {
    pasting = false;
  }
}

async function pasteConnect() {
  const parsed = parseByo(el("byoInput")?.value);
  if (parsed.error) return byoMsg(`${parsed.error}`, "bad");
  failedAt = null;

  const btn = el("byoConnect");
  const done = () => {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Connect";
    }
  };
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Testing";
  }
  byoMsg("Testing it in this browser. Your pages stay where they are until it answers.", "info");

  const hasAuth = !!parsed.username;
  /* A SOCKS5 line of ours with a login: the same gateway's HTTP port instead
     (gateways.js), said in the message below. */
  const twin = hasAuth ? httpTwinPort(parsed.host, parsed.port) : null;
  if (twin) {
    parsed.port = twin;
    parsed.scheme = "http";
  }
  const key = P.keyOf(parsed);
  const twinNote = twin ? ` Chrome cannot log in over SOCKS5, so it goes through the same line's HTTP port ${twin}.` : "";
  const tried = twin ? ["http"] : schemesToTry(parsed.scheme, hasAuth);
  const test = await send({
    type: "pinFind",
    proxy: { host: parsed.host, port: parsed.port, username: parsed.username, password: parsed.password },
    schemes: tried,
  });
  if (test && !test.ok) {
    done();
    return byoMsg(`Could not test it: ${test.error || "the extension did not answer"}`, "bad");
  }
  const found = test?.found || null;
  if (found?.loginRefused) {
    done();
    return byoMsg("The proxy refused the login. Check the username and password. Nothing was changed.", "bad");
  }

  const proxy = {
    host: parsed.host,
    port: parsed.port,
    username: parsed.username,
    password: parsed.password,
    scheme: found?.scheme || tried[0],
  };
  /* An authenticated proxy that only speaks SOCKS cannot work in Chrome (no way
     to send SOCKS credentials). Say so plainly instead of letting it fail with a
     confusing tunnel error. We still attempt the connect: an IP-whitelisted SOCKS
     proxy ignores the creds and works, so this is a heads-up, not a refusal. */
  const socksWithLogin = hasAuth && proxy.scheme.startsWith("socks");
  const socksNote = socksWithLogin
    ? " Chrome cannot send a SOCKS login, so this only works if the proxy is locked to your IP instead."
    : "";
  byoMsg(
    // Another login at the address in use cannot be tried beside it (background.js, pinFind).
    found?.switching
      ? `Same address as your connection: switching it to this login.${twinNote}${socksNote}`
      : found
        ? `It answered over ${proxy.scheme.toUpperCase()}. Connecting.${twinNote}${socksNote}`
        : `No answer yet. Connecting over ${proxy.scheme.toUpperCase()} and asking it again.${twinNote}${socksNote}`,
    "info",
    key,
  );
  const r = await send({
    type: "pinConnect",
    proxy,
    label: P.keyOf(proxy),
    exitIp: found?.exitIp || proxy.host,
    country: found?.country || "",
    // Kept in the saved list by the worker if it answers later (background.js, keepSaved).
    keep: true,
  });
  done();

  if (!r?.ok) {
    byoMsg(`Could not connect: ${r?.error || "no route to that proxy"}`, "bad", key);
    return;
  }

  /* A proxy that works is one you want kept: saving is a consequence of
     connecting, never a second decision. One that answered at once is saved
     here; one that answers a little later is saved by the worker the moment
     it does (and this message follows, see refreshStatus). One that refused
     the login, or never answers, is not saved: it would only sit in the list
     looking usable. */
  const how = proxy.scheme.toUpperCase();
  const refused = !!r.active?.loginRefused;
  const answered = r.active?.verified !== false;
  const country = r.active?.country || found?.country || "";
  // Kept by the list's one writer; a full list keeps nothing new and it is said (places.js, LIST_FULL).
  const saving = !refused && answered ? await saveByo({ ...proxy, country }) : { kept: false, why: "" };
  const kept = saving.kept;
  if (kept) await rememberTarget({ kind: "pin", key: P.keyOf(proxy) });
  const where = country ? ` · ${ccName(country)}` : "";
  waitingFor = null;
  if (refused) byoMsg("The proxy refused the login. Check the username and password. Not saved.", "bad", key);
  else if (!answered) {
    waitingFor = { key: P.keyOf(proxy), how };
    byoMsg(`Connected over ${how}. Nothing came back yet, so it is asked again in a moment and saved once it answers.${socksNote}`, "info", key);
  } else if (!kept) {
    byoMsg(`Connected over ${how}${where}. Not saved: ${saving.why}`, "warn", key);
  } else {
    byoMsg(`Connected over ${how}${where}. Saved.${twinNote}`, "ok", key);
    // It lives in the list now: the field is free for the next one.
    const input = el("byoInput");
    if (input) input.value = "";
    // Connected and kept: back to the top, which shows it (1.2.1). Anything else stays said here.
    openWhere(false);
  }
  await refreshStatus({ rerunAnalysis: true });
}

/* A proxy connected without an answer: the message under the field follows
   it, so "asked again" turns into "Connected · Netherlands. Saved." the
   moment the worker hears back, or into the plain truth once it stops
   asking. */
let waitingFor = null;
function followWaiting() {
  if (!waitingFor) return;
  const key = waitingFor.key;
  const same = !!active && active.mode === "pin" && activeKey() === key;
  if (!same) {
    waitingFor = null;
    return;
  }
  if (active.verified === true) {
    const where = active.country ? ` · ${ccName(active.country)}` : "";
    // The worker kept it, or found the list full (background.js, keepSaved: notKept).
    if (active.notKept) byoMsg(`Connected over ${waitingFor.how}${where}. It answered. Not saved: ${active.notKept === "full" ? P.LIST_FULL : "it could not be written. Connect it again to keep it."}`, "warn", key);
    else byoMsg(`Connected over ${waitingFor.how}${where}. It answered, and it is saved.`, "ok", key);
    waitingFor = null;
  } else if (!active.rechecking) {
    byoMsg(`Connected over ${waitingFor.how}, but nothing came back through it. Check the address and the login. Not saved.`, "bad", key);
    waitingFor = null;
  }
}

/** Store a proxy in the saved list, newest first, no duplicates. Pasted again, it keeps what was
    written about it (its name, last day and note). The worker writes it (background.js,
    savedChange); false when the list was full and it was not kept. */
async function saveByo(proxy) {
  const r = await send({
    type: "savedEdit",
    op: "keep",
    entries: [{ ...proxy, last: { ok: true, at: Date.now(), cc: proxy.country ? String(proxy.country).toLowerCase() : undefined } }],
  });
  // Why it was not kept, in words: a full list, or what went wrong writing it.
  if (!r?.ok) return { kept: false, why: `it could not be written (${r?.error || "the extension did not answer"}). Try again.` };
  return r.refused?.length ? { kept: false, why: P.LIST_FULL } : { kept: true };
}

/** What the session running now is, as a saved proxy's key (the worker's status carries it since
    1.0.7; host:port before). */
const activeKey = () => (active ? active.key || `${active.host}:${active.port}` : null);

/* The "Your proxies" page (proxies.html, 1.0.7), the computer app's My proxies: a whole list, a
   file, every option of each proxy. The tab already open comes forward, else a new one opens. A list
   pasted into the field goes with it, through session storage, which the page reads and empties. */
const INCOMING_KEY = "hproxy_incoming";
async function openManager({ text = "", adding = false, hash = "" } = {}) {
  if (text || adding) await chrome.storage.session.set({ [INCOMING_KEY]: { text, at: Date.now() } });
  const url = chrome.runtime.getURL("proxies.html");
  // A part of the page to open at: "account", its account dialog (1.2.0; the page opens it on the hash).
  const to = hash ? `${url}#${hash}` : url;
  try {
    const open = ((await chrome.runtime.getContexts?.({ contextTypes: ["TAB"] })) || []).find((c) => String(c.documentUrl || "").startsWith(url));
    if (open?.tabId >= 0) {
      await chrome.tabs.update(open.tabId, hash ? { active: true, url: to } : { active: true });
      if (open.windowId >= 0) await chrome.windows.update(open.windowId, { focused: true });
      window.close();
      return;
    }
  } catch {
    // An older Chrome: a new tab.
  }
  await chrome.tabs.create({ url: to });
  window.close();
}

/** Connect to a saved proxy, and make it the place the switch goes back to.
    One past its last day connects all the same (plans get extended) and
    says so. */
async function connectSaved(x) {
  const key = P.keyOf(x);
  // Chosen in "Where to": back to the top, which shows it connecting, as in the app (1.2.1).
  openWhere(false);
  show("byoMsg", false);
  if (cleanDate(x.expires) && expiryOf(x.expires)?.tone === "bad") {
    byoMsg(`Its plan ended on ${dayWords(x.expires)}. Connecting anyway.`, "warn", key);
  }
  connectingKey = key;
  failedAt = null;
  markSavedStates();
  const r = await send({
    type: "pinConnect",
    proxy: { scheme: x.scheme, host: x.host, port: x.port, username: x.username, password: x.password },
    label: key,
    exitIp: x.host,
    country: x.country || "",
  });
  connectingKey = null;
  noteFailure(key, r);
  if (r?.ok) await rememberTarget({ kind: "pin", key });
  await refreshStatus({ rerunAnalysis: true });
}

/** Whether the session running now is this saved proxy. */
function isSavedOn(x) {
  return !!active && activeKey() === P.keyOf(x);
}

/* The saved rows follow the session: refreshStatus calls this on every
   change, so a disconnect from the switch or the worker never leaves a row saying
   Connected. A proxy in use that refused the login or has not answered says
   so on its row as the header does. The note "Connected over …" goes with
   the session it described. */
function markSavedStates() {
  document.querySelectorAll("#byoList .row[data-key]").forEach((row) => {
    const key = row.dataset.key;
    const inUse = !!active && activeKey() === key;
    const silent = inUse && active.mode === "pin" && active.verified === false;
    markRow(row, {
      turning: connectingKey === key || (inUse && silent && !!active.rechecking && !pressedElsewhere(key)),
      inUse,
      broken: inUse && (!!active.loginRefused || silent),
      brokenWord: inUse && active.loginRefused ? failureParts(active.loginRefusedWhy || "").name || "Login refused" : failureParts(active?.why).name || "No answer",
      failed: failedAt?.at === key,
    });
  });
  const note = el("byoMsg");
  if (note && !note.hidden && !pasting) {
    const onKey = activeKey();
    const elsewhere = !!byoNoteKey && !!onKey && onKey !== byoNoteKey;
    if (elsewhere || (!active && !busyNow && note.classList.contains("ok"))) note.hidden = true;
  }
}

/** A note's first line, for a row; the whole note is the row's tooltip. */
const firstLine = (note) => (note ? String(note).split("\n")[0].trim() : "");

/* A saved proxy: its country's flag (a globe until it is known), its name or
   else its address, a key when it carries a login; under it how many days
   its plan has left, then the address under a name, the country, what it
   speaks and the first line of its note. Pointed at, it offers Connect, the
   pencil for its name, last day and note, and the × that removes it. */
function savedRow(x, today = todayHere()) {
  const key = P.keyOf(x);
  const cc = /^[A-Za-z]{2}$/.test(x.country || "") ? String(x.country).toUpperCase() : "";
  const left = cleanDate(x.expires) ? expiryOf(x.expires, today) : null;
  const called = x.name || key;
  /* How its last check went (1.0.7, the "Your proxies" page's Test all and the worker's connects):
     a failure by its name, in red, as the computer app's rows say it. */
  const failed = x.last && x.last.ok === false ? failureParts(x.last.why).name || "Not answering" : "";
  const row = document.createElement("div");
  row.className = "row";
  row.dataset.key = key;
  // The login's user tells sessions on one gateway apart.
  row.dataset.meta = [x.name ? P.addressOf(x) : "", x.username ? `login ${x.username}` : "", cc ? ccName(cc) : "", (x.scheme || "http").toUpperCase(), firstLine(x.note)]
    .filter(Boolean)
    .join(" · ");
  if (x.note) row.title = x.note;
  row.innerHTML =
    `<span class="row-lead">${cc ? flagImg(cc) : GLOBE_SVG}</span>` +
    `<span class="row-main">` +
    `<span class="row-name">` +
    (x.name ? escapeHtml(x.name) : `${escapeHtml(x.host)}<span class="port">:${escapeHtml(String(x.port))}</span>`) +
    (x.username ? `<span class="mark" title="With a login">${KEY_SVG}</span>` : "") +
    `</span>` +
    `<span class="row-sub">` +
    (left
      ? `<span class="row-days" data-tone="${left.tone}" title="Last day: ${escapeHtml(dayWords(x.expires, today))}">${left.words}</span>`
      : "") +
    (failed ? `<span class="row-bad" title="${escapeHtml(x.last.why || "")}">${escapeHtml(failed)}</span>` : "") +
    `<span class="row-meta">${escapeHtml(row.dataset.meta)}</span>` +
    `</span>` +
    `</span>` +
    `<button type="button" class="row-edit" title="Name, expiry and note" aria-expanded="false" aria-label="Name, expiry and note of ${escapeHtml(called)}">${PEN_SVG}</button>` +
    `<button type="button" class="row-del" title="Remove" aria-label="Remove ${escapeHtml(called)}">${CROSS_SVG}</button>` +
    `<span class="row-go">Connect</span>`;
  // Decided when pressed, not when drawn: the session may have changed since.
  pressable(row, () => (isSavedOn(x) ? doDisconnect() : connectSaved(x)));
  row.querySelector(".row-edit").addEventListener("click", (e) => {
    e.stopPropagation();
    toggleEditor(row, x);
  });
  row.querySelector(".row-del").addEventListener("click", async (e) => {
    e.stopPropagation();
    // This one only, never the other sessions at its address; the worker writes it (savedChange).
    await send({ type: "savedEdit", op: "remove", keys: [key] });
    // The storage listener draws the list again.
  });
  return row;
}

/* Every proxy that worked, newest first. The title over them counts them; past six a
   search box finds one. */
let savedList = [];

async function renderByoList() {
  savedList = await store.get("local", "hproxy_byo", []);
  const count = el("savedCount");
  if (count) {
    count.textContent = savedList.length ? String(savedList.length) : "";
    count.hidden = !savedList.length;
  }
  show("savedSearchBox", savedList.length > 6);
  show("savedOrder", savedList.length > 1);
  drawExpiryNote();
  drawSaved();
  // A name given meanwhile: the line under the switch says it.
  paintNext();
}

/* Drawn from the list each time, matches only: a row hidden in place would
   leave its hairline above the next one. Searched by name, address, country,
   protocol or note; in the order chosen over the list (savedSort). An open
   editor comes back under its row, the caret with it when it was there. */
function drawSaved() {
  const list = el("byoList");
  if (!list) return;
  const caretIn = !!document.activeElement?.closest?.(".row-editor");
  list.textContent = "";
  // Manage your proxies, once there is something to manage (1.2.1).
  show("openManager", savedList.length > 0);
  if (!savedList.length) {
    editing = null;
    /* Someone who has proxies pastes them; someone without gets the way to some, as two buttons:
       proxies that work, and the free list on hproxy.com (free proxies only as a way to the website;
       the extension's own free proxies left with 1.1.0). */
    /* One blue button over the list, Add proxies; these are plain ones, at full size (1.2.1: the
       buttons before were small and unclear). */
    list.innerHTML =
      `<p class="hint">Add proxies opens the page to paste a list or drop a file. Each one is tested right here, in this browser.</p>` +
      `<div class="empty-ways"><p class="empty-ask">No proxies yet?</p><div class="btn-row">` +
      `<a class="btn" href="https://hproxy.com/residential-proxies?utm_source=chrome-extension&amp;utm_medium=extension&amp;utm_content=empty-list" target="_blank" rel="noopener">Get proxies${OUT_SVG}</a>` +
      `<a class="btn" href="https://hproxy.com/free-proxy-list?utm_source=chrome-extension&amp;utm_medium=extension&amp;utm_content=empty-list-free" target="_blank" rel="noopener">Free proxy list${OUT_SVG}</a>` +
      `</div></div>` +
      // Bought from HProxy (1.2.0): signed in, the plans connect from the card over this list.
      (signedIn
        ? ""
        : `<div class="empty-ways"><p class="empty-ask">Have an HProxy plan?</p><div class="btn-row">` +
          `<button type="button" class="btn" id="emptySignIn">${H_SVG}Sign in with HProxy</button>` +
          `</div></div>`);
    list.querySelector("#emptySignIn")?.addEventListener("click", openAccount);
    return;
  }
  const q = savedFilter.trim();
  const matches = P.matchSaved(P.sortSaved(savedList, savedSort), q, ccName);
  if (!matches.length) {
    editing = null;
    list.innerHTML = `<p class="hint">None of your proxies matches "${escapeHtml(savedFilter.trim())}".</p>`;
    return;
  }
  const today = todayHere();
  let editRow = null;
  /* A hundred rows at most (1.0.8): measured 2026-11-10, a popup drawing 1,000 saved proxies built
     31,348 elements and opened 0.3 s later than with 300. The search still finds every one, the one
     connected and the one being edited are always drawn, and the rest are a click away. */
  const shown = matches.slice(0, POPUP_ROWS);
  for (const x of matches.slice(POPUP_ROWS)) {
    const k = P.keyOf(x);
    if (k === activeKey() || k === editing?.key) shown.push(x);
  }
  for (const x of shown) {
    const row = savedRow(x, today);
    if (editing?.key === row.dataset.key) editRow = row;
    list.appendChild(row);
  }
  const more = matches.length - shown.length;
  if (more > 0) {
    const line = document.createElement("p");
    line.className = "hint more-saved";
    line.innerHTML = `<span>${more.toLocaleString("en-US")} more ${q ? "match" : "saved"}</span><button type="button" class="btn btn--sm" id="moreSaved">${LIST_SVG}All your proxies</button>`;
    list.appendChild(line);
    line.querySelector("#moreSaved").addEventListener("click", () => void openManager());
  }
  if (editRow) placeEditor(editRow, caretIn ? "back" : "none");
  else editing = null;
  markSavedStates();
}
const POPUP_ROWS = 100;

/* Over the list once any saved proxy has a last day: how many plans end
   within three days and how many have ended, else when the next one ends. */
function drawExpiryNote() {
  const box = el("expiryNote");
  const said = el("expiryWords");
  if (!box || !said) return;
  const today = todayHere();
  const dated = savedList.map((x) => cleanDate(x.expires)).filter(Boolean);
  box.hidden = !dated.length;
  if (!dated.length) return;
  const days = dated.map((day) => daysLeft(day, today));
  const soon = days.filter((d) => d >= 0 && d <= SOON).length;
  const ended = days.filter((d) => d < 0).length;
  const parts = [];
  if (soon) parts.push(`<span data-tone="warn">${soon} ${soon === 1 ? "expires" : "expire"} within ${SOON} days</span>`);
  if (ended) parts.push(`<span data-tone="bad">${ended} ${ended === 1 ? "has" : "have"} expired</span>`);
  if (!parts.length) parts.push(`The next plan ends on ${escapeHtml(dayWords([...dated].sort()[0], today))}`);
  said.innerHTML = parts.join(" · ");
}

/* ── a saved proxy's name, last day and note ────────────────────────── */

/* The editor open under a saved proxy and what is typed in it so far
   ({ key, name, expires, note, focus }): the list is drawn again whenever the
   saved list changes (the worker may save a proxy meanwhile), and the editor
   comes back as it was. One at a time. */
let editing = null;

/** Open the editor under `row`, or close it when it is open there already. */
function toggleEditor(row, x) {
  const key = P.keyOf(x);
  const wasHere = editing?.key === key;
  closeEditor();
  if (wasHere) return;
  editing = { key, name: x.name || "", expires: cleanDate(x.expires) || "", note: x.note || "", focus: "name" };
  placeEditor(row, "first");
}

function closeEditor() {
  editing = null;
  document.querySelectorAll("#byoList .row-editor").forEach((box) => box.remove());
  document.querySelectorAll("#byoList .row-edit[aria-expanded='true']").forEach((b) => b.setAttribute("aria-expanded", "false"));
}

/* The editor of `editing`, under its row: Save or Enter keeps the words,
   Cancel or Escape leaves them as they were; a day that is not one says so
   and the editor stays. `caret`: "first" puts it in the name, "back" where
   it was before the list was drawn again, "none" leaves it alone. */
function placeEditor(row, caret) {
  const draft = editing;
  const box = document.createElement("div");
  box.className = "row-editor";
  box.innerHTML =
    `<div class="editor-pair">` +
    `<label class="editor-field"><span class="editor-label">Name</span>` +
    `<input class="input" data-field="name" maxlength="${MAX_NAME}" placeholder="Like Netflix US" autocomplete="off" spellcheck="false" /></label>` +
    `<label class="editor-field"><span class="editor-label" data-left>Expires on</span>` +
    `<input class="input" data-field="expires" type="date" min="2000-01-01" max="2199-12-31" /></label>` +
    `</div>` +
    `<label class="editor-field"><span class="editor-label">Note</span>` +
    `<input class="input" data-field="note" maxlength="${MAX_NOTE}" placeholder="Where it is from, what it is for" autocomplete="off" spellcheck="false" /></label>` +
    `<p class="msg bad" data-problem hidden></p>` +
    `<div class="editor-actions">` +
    `<button type="button" class="btn btn--primary btn--sm" data-act="save">Save</button>` +
    `<button type="button" class="btn btn--sm" data-act="cancel">Cancel</button>` +
    `<button type="button" class="btn btn--sm" data-act="clear" title="It does not expire">No end date</button>` +
    `</div>`;
  const field = (name) => box.querySelector(`[data-field="${name}"]`);
  const problem = box.querySelector("[data-problem]");
  const say = (words) => {
    problem.hidden = !words;
    problem.textContent = words || "";
  };
  // How long the day typed leaves, beside its label, as the row's chip will say it.
  const showLeft = () => {
    const left = expiryOf(cleanDate(field("expires").value));
    box.querySelector("[data-left]").textContent = left ? `Expires on · ${left.words}` : "Expires on";
    box.querySelector('[data-act="clear"]').hidden = !field("expires").value;
  };
  for (const name of ["name", "expires", "note"]) field(name).value = draft[name];
  showLeft();

  const save = async () => {
    if (field("expires").validity?.badInput) return say("That is not a day of the calendar.");
    const why = await describeSaved(draft.key, {
      name: field("name").value,
      expires: field("expires").value,
      note: field("note").value,
    });
    if (why) return say(why);
    closeEditor();
    // The storage listener draws the list again, with the new words.
  };
  const leave = () => {
    closeEditor();
    row.querySelector(".row-edit")?.focus();
  };
  box.addEventListener("input", (e) => {
    const name = e.target.dataset?.field;
    if (!name) return;
    draft[name] = e.target.value;
    if (name === "expires") showLeft();
    say(null);
  });
  box.addEventListener("focusin", (e) => {
    if (e.target.dataset?.field) draft.focus = e.target.dataset.field;
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("input")) {
      e.preventDefault();
      void save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      leave();
    }
  });
  box.querySelector('[data-act="save"]').addEventListener("click", () => void save());
  box.querySelector('[data-act="cancel"]').addEventListener("click", leave);
  box.querySelector('[data-act="clear"]').addEventListener("click", () => {
    field("expires").value = "";
    draft.expires = "";
    showLeft();
    field("expires").focus();
  });

  row.after(box);
  row.querySelector(".row-edit")?.setAttribute("aria-expanded", "true");
  const at = field(draft.focus) || field("name");
  if (caret === "first") {
    at.focus();
    at.select();
  } else if (caret === "back") {
    at.focus();
    // A date field has no caret to place.
    if (at.type !== "date") at.setSelectionRange(at.value.length, at.value.length);
  }
}

/** Keep what was written about a saved proxy: its name, its last day and a
    note, an empty field taking its word away. Says why when it cannot. */
async function describeSaved(key, { name, expires, note }) {
  const day = String(expires || "").trim();
  if (day && !cleanDate(day)) return "That is not a day between 2000 and 2199.";
  // Counted in characters, as the computer app's library counts them.
  const tidy = (s, most) => Array.from(String(s || "").replace(/\s+/g, " ").trim()).slice(0, most).join("").trim();
  const fields = { name: tidy(name, MAX_NAME), expires: day, note: tidy(note, MAX_NOTE) };
  // Written by the worker on the list as it is now (savedChange), never on this popup's copy.
  const r = await send({ type: "savedEdit", op: "update", changes: { [key]: fields } });
  if (!r?.ok) return "It could not be kept. Try again.";
  if (r.missing?.length) return "This proxy is no longer in your list.";
  if (fields.expires) countFeature("expiry");
  if (fields.note) countFeature("notes");
  return null;
}

/* ── Proxies: your HProxy plans ─────────────────────────────────────── */
/* ── Your HProxy plans (1.2.0, account.js) ─────────────────────────────
   Optional: the extension works without an account, and signing in is a choice. Signing in happens on "Your proxies" (proxies.html#account): Chrome's
   sign-in window needs a page that stays open, and a popup closes the moment that window takes the
   focus (the popup's own sign-in, dormant until 1.2.0, could never have received its key).
   Signed in, each plan that makes lines here connects from the card over your proxies: a country,
   a city where the plan has them, rotating or sticky (account.js choicesOf, from the plan's own
   `generate`), then Connect. The worker asks the plan for the line (background.js planConnect) and
   never saves it in the list: New IP and the switch ask the plan for the next one. The calls go
   from here to hproxy.com with the account's key (account.js), the same as the worker's. */
const A = globalThis.HPROXY_ACCOUNT;
/** The person's plans that make lines here: active, with `generate` (account.js plans). */
let plans = [];
/** What the card has chosen, kept between openings: { planId, country, city, sticky }. */
let planChoice = { planId: "", country: "", city: "", sticky: 0 };
const PLAN_CHOICE_KEY = "hproxy_plan_choice";
/* The last list of plans and the geo lists, kept for this browser session: the card draws at once
   on the next opening and asks hproxy.com again behind it. A geo list is asked again after an
   hour, as the website's generator does (hproxy-website Generator.tsx, ttlMs: HOUR). */
const PLANS_CACHE_KEY = "hproxy_plans_cache";
const GEO_CACHE = "hproxy_geo:";
const GEO_FRESH_MS = 60 * 60 * 1000;
/** The newest drawing of the country and city lists: an older one that answers late is dropped. */
let placesDraw = 0;

const planName = (p) => String(p?.label || p?.name || "HProxy plan").trim();
/** What a plan has left, "12.4 GB left"; nothing when it was never measured. */
function gbLeft(p) {
  const n = Number(p?.dataGbRemaining);
  if (p?.dataGbRemaining == null || !Number.isFinite(n)) return "";
  return `${(n >= 100 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString("en-US")} GB left`;
}
const minutesWords = (m) => (m >= 60 && m % 60 === 0 ? (m === 60 ? "1 hour" : `${m / 60} hours`) : `${m} min`);
/** A plan target in words: its name and the country asked. */
const planWords = (t) => [t.name, t.country ? ccName(t.country) : ""].filter(Boolean).join(" · ");
/** The plan the switch goes back to: the place connected last was a plan, and still signed in. */
const planTarget = () => (signedIn && lastTarget?.kind === "plan" && lastTarget.plan?.id ? lastTarget.plan : null);
const currentPlan = () => plans.find((p) => p.id === planChoice.planId) || plans[0] || null;
/** The card's choice as the target the worker connects (background.js planConnect). */
function cardTarget() {
  const p = currentPlan();
  return p ? { id: p.id, name: planName(p), country: planChoice.country, city: planChoice.city, sticky: planChoice.sticky } : null;
}
const keepChoice = () => void store.set("local", PLAN_CHOICE_KEY, planChoice);

/** Signed in or not, and what follows: the top bar's head, the card, the empty list's ways. */
async function drawAccount() {
  signedIn = await A.signedIn();
  const btn = el("accountBtn");
  if (btn) {
    const words = signedIn ? "Your HProxy account" : "Sign in with HProxy";
    btn.title = words;
    btn.setAttribute("aria-label", words);
    btn.classList.toggle("is-signed", signedIn);
  }
  show("plansBlock", signedIn);
  if (!savedList.length) drawSaved();
  paintNext();
  if (signedIn) await loadPlans();
}

/** The account lives on "Your proxies", in its dialog (proxies.html#account). */
function openAccount() {
  void openManager({ hash: "account" });
}

function planNone(words, buy = false) {
  text("planNone", words);
  show("planNone", !!words);
  show("planBuy", buy);
}

async function loadPlans() {
  const cached = await store.get("session", PLANS_CACHE_KEY, null);
  if (Array.isArray(cached?.plans)) {
    plans = cached.plans;
    drawPlans();
  } else {
    show("planControls", false);
    planNone("Loading your plans");
  }
  try {
    plans = (await A.plans()).filter((p) => !p.status || p.status === "active");
    await store.set("session", PLANS_CACHE_KEY, { at: Date.now(), plans });
    drawPlans();
  } catch (e) {
    if (e.code === "signed_out") return drawAccount();
    if (!Array.isArray(cached?.plans)) planNone(e.message || "Your plans could not be loaded.");
  }
}

function drawPlans() {
  const plan = currentPlan();
  show("planControls", !!plan);
  text("planLeft", plan ? gbLeft(plan) : "");
  if (!plan) {
    text("planTitle", "Your HProxy plans");
    planNone("No plan of yours connects here yet. A residential plan connects right from here.", true);
    paintNext();
    return;
  }
  planNone("");
  planChoice.planId = plan.id;
  const pick = el("planPick");
  if (pick) {
    pick.innerHTML = plans.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(planName(p))}</option>`).join("");
    pick.value = plan.id;
  }
  show("planPick", plans.length > 1);
  text("planTitle", plans.length > 1 ? "Your HProxy plans" : planName(plan));
  // Rotating, and the sticky lengths the plan takes (account.js choicesOf).
  const c = A.choicesOf(plan);
  const sessions = [[0, "Rotating IP"]];
  if (c.sticky) {
    if (c.lengths.length) for (const m of c.lengths) sessions.push([m, `Sticky · ${minutesWords(m)}`]);
    else sessions.push([c.longest, "Sticky IP"]);
  }
  if (!sessions.some(([m]) => m === planChoice.sticky)) planChoice.sticky = 0;
  const sess = el("planSession");
  if (sess) {
    sess.innerHTML = sessions.map(([m, w]) => `<option value="${m}">${escapeHtml(w)}</option>`).join("");
    sess.value = String(planChoice.sticky);
    sess.disabled = sessions.length < 2;
  }
  paintPlanGo();
  paintNext();
  void drawPlaces(plan, c);
}

/** The plan's countries, and its cities once a country is chosen (account.js geo, kept an hour). */
async function drawPlaces(plan, c = A.choicesOf(plan)) {
  const draw = ++placesDraw;
  const country = el("planCountry");
  const city = el("planCity");
  if (!country || !city) return;
  country.hidden = !c.country;
  city.hidden = !c.city;
  country.classList.toggle("wide", !c.city);
  city.disabled = !planChoice.country;
  if (c.country) {
    const list = await geoOf(plan.id, "countries");
    if (draw !== placesDraw) return;
    country.innerHTML = `<option value="">Any country</option>` + list.map((x) => `<option value="${escapeHtml(x.value)}">${escapeHtml(x.name)}</option>`).join("");
    if (!list.some((x) => x.value === planChoice.country)) planChoice.country = "";
    country.value = planChoice.country;
  } else planChoice.country = "";
  if (c.city) {
    const cities = planChoice.country ? await geoOf(plan.id, "cities", planChoice.country) : [];
    if (draw !== placesDraw) return;
    city.innerHTML = `<option value="">Any city</option>` + cities.map((x) => `<option value="${escapeHtml(x.value)}">${escapeHtml(x.name)}</option>`).join("");
    if (!cities.some((x) => x.value === planChoice.city)) planChoice.city = "";
    city.value = planChoice.city;
    city.disabled = !planChoice.country;
  } else planChoice.city = "";
  paintPlanGo();
  paintNext();
}

async function geoOf(planId, kind, country = "") {
  const key = `${GEO_CACHE}${planId}:${kind}:${country}`;
  const hit = await store.get("session", key, null);
  if (hit && Date.now() - hit.at < GEO_FRESH_MS) return hit.items;
  try {
    const items = await A.geo(planId, kind, { country });
    await store.set("session", key, { at: Date.now(), items });
    return items;
  } catch (e) {
    if (e.code === "signed_out") void drawAccount();
    return hit?.items || [];
  }
}

/** The card's button: "Connected" while the line in use came from this very choice. */
function paintPlanGo() {
  const go = el("planGo");
  if (!go || go.dataset.busy) return;
  const t = active?.plan;
  const same = !!t && t.id === planChoice.planId && (t.country || "") === planChoice.country && (t.city || "") === planChoice.city && Number(t.sticky || 0) === planChoice.sticky;
  go.disabled = same;
  text("planGoWords", same ? "Connected" : "Connect");
}

/** Connect a plan: the card's choice, or the plan the switch goes back to. */
async function connectPlan(target = cardTarget()) {
  if (!target) return;
  openWhere(false);
  const go = el("planGo");
  if (go) {
    go.dataset.busy = "1";
    go.disabled = true;
  }
  text("planGoWords", "Connecting");
  show("planMsg", false);
  /* Said at once: the plan makes the line first (a second or so), then it is tested as a proxy of
     your own is (the worker's "testing"). */
  if (!active) {
    const conn = el("conn");
    if (conn) conn.dataset.phase = "connecting";
    el("connSwitch")?.setAttribute("aria-checked", "true");
    show("heroHint", false);
    show("now", true);
  }
  textRise("statusTitle", "Connecting");
  setSub(`Getting a line from ${target.name}`);
  const r = await send({ type: "planConnect", plan: { id: target.id, name: target.name }, choice: target });
  if (go) delete go.dataset.busy;
  if (r?.ok) lastTarget = { kind: "plan", plan: target };
  await refreshStatus({ rerunAnalysis: true });
  if (r && r.ok === false) {
    if (!(await A.signedIn())) {
      await drawAccount();
      byoMsg(r.error || "Your sign-in ended. Sign in again.", "warn");
    } else {
      text("planMsg", r.error || "Could not connect.");
      show("planMsg", true);
    }
  }
}

/* ── usage counts ───────────────────────────────────────────────────── */

/* "Usage counts" in Settings: the switch and the last report exactly as it
   went (background.js keeps the book, usage.js). Off until switched on, as on
   the phone and the computer: nothing asks, and nothing is counted before a yes. */
async function drawUsage() {
  const r = await send({ type: "usageGet" });
  if (!r?.ok) return;
  const box = el("usageOn");
  if (box) box.checked = r.answer === "yes";
  text("usageLast", r.last ? JSON.stringify(r.last, null, 2) : "Nothing sent yet. The first report goes the day after you said yes.");
  show("usageLast", r.answer === "yes" || !!r.last);
}

/* The kill switch in Settings. */
async function drawKillSwitch() {
  const r = await send({ type: "killSwitchGet" });
  if (!r?.ok) return;
  const box = el("killOn");
  if (box) box.checked = r.on;
}

/* Settings: the rules, and moving to the next proxy by itself. */
async function drawAdvanced() {
  void drawRoutes();
  const move = await send({ type: "moveOnGet" });
  const box = el("moveOn");
  if (move?.ok && box) box.checked = move.on;
}

/* ── Rules: the way each site goes (routes.js, 1.2.0) ───────────────────
   A rule sends one site its own way: through
   the proxy you are connected to, through no proxy, or always through one of your saved proxies; the
   most exact site wins. The worker keeps them (routesGet / routesSet) and writes Chrome's setting;
   here they are shown and chosen: in Settings, and for the site of the tab in front ("This site"). */
const ROUTES = globalThis.HPROXY_ROUTES;
let routesNow = { rest: "proxy", rules: [], missing: [], clashes: [], refused: [] };

async function loadRoutes() {
  const r = await send({ type: "routesGet" });
  if (r?.ok) routesNow = { rest: r.rest, rules: r.rules || [], missing: r.missing || [], clashes: r.clashes || [], refused: r.refused || [] };
  return routesNow;
}

/** The ways a site can go, as a select's options: your proxy, no proxy, then always through each
    saved proxy (a hundred at most, as the list draws). A rule naming a proxy no longer saved keeps
    its option, said as gone, so the choice stays in sight. */
function viaOptions(selected) {
  const own = [
    [ROUTES.VIA_PROXY, "Your proxy"],
    [ROUTES.VIA_DIRECT, "No proxy"],
  ];
  const saved = savedList.slice(0, POPUP_ROWS).map((x) => [P.keyOf(x), P.titleOf(x)]);
  if (selected && ![...own, ...saved].some(([v]) => v === selected)) saved.unshift([selected, `${P.addressOfKey(selected)} (gone)`]);
  const opt = ([v, words]) => `<option value="${escapeHtml(v)}"${v === selected ? " selected" : ""}>${escapeHtml(words)}</option>`;
  return own.map(opt).join("") + (saved.length ? `<optgroup label="Always through">${saved.map(opt).join("")}</optgroup>` : "");
}

/** Keep the rules; what refused them is said where `said` is. */
async function saveRoutes(next, said) {
  const r = await send({ type: "routesSet", rest: next.rest, rules: next.rules });
  if (!r?.ok) {
    text(said, r?.error || "The rules were not kept. Try again.");
    show(said, true);
    return false;
  }
  show(said, false);
  await loadRoutes();
  return true;
}

/* Settings: every other site, then one row per rule (its site, its way, ×), then the line that adds one. */
async function drawRoutes() {
  const r = await loadRoutes();
  const rest = el("routesRest");
  if (rest) rest.value = r.rest;
  const list = el("rulesList");
  if (list) {
    list.textContent = "";
    for (const rule of r.rules) list.appendChild(ruleRow(rule, r));
  }
  // A new rule starts as the opposite of every other site, the reason to write one.
  const via = el("ruleVia");
  if (via && document.activeElement !== via) via.innerHTML = viaOptions(r.rest === ROUTES.VIA_DIRECT ? ROUTES.VIA_PROXY : ROUTES.VIA_DIRECT);
}

function ruleRow(rule, r) {
  const row = document.createElement("div");
  row.className = "rule";
  row.dataset.site = rule.site;
  row.innerHTML =
    `<span class="rule-site" title="${escapeHtml(rule.site)}">${escapeHtml(rule.site)}</span>` +
    `<select class="select select--sm" aria-label="The way ${escapeHtml(rule.site)} goes">${viaOptions(rule.via)}</select>` +
    `<button type="button" class="rule-del" title="Remove this rule" aria-label="Remove the rule for ${escapeHtml(rule.site)}">${CROSS_SVG}</button>`;
  const clash = r.clashes.find((c) => c.site === rule.site);
  const note = r.missing.includes(rule.site)
    ? "Its proxy is no longer saved: it goes through your proxy."
    : clash
      ? `Goes through your proxy for now: ${clash.why}.`
      : "";
  if (note) row.insertAdjacentHTML("beforeend", `<p class="rule-note">${escapeHtml(note)}</p>`);
  row.querySelector("select").addEventListener("change", (e) => void changeRule(rule.site, e.target.value));
  row.querySelector(".rule-del").addEventListener("click", () => void removeRule(rule.site));
  return row;
}

async function rulesChanged(next) {
  const ok = await saveRoutes(next, "rulesProblem");
  await drawRoutes();
  void drawSiteNow();
  return ok;
}
const changeRule = (site, via) => rulesChanged({ rest: routesNow.rest, rules: routesNow.rules.map((x) => (x.site === site ? { site, via } : x)) });
const removeRule = (site) => rulesChanged({ rest: routesNow.rest, rules: routesNow.rules.filter((x) => x.site !== site) });
const setRest = (rest) => rulesChanged({ rest, rules: routesNow.rules });

async function addRule() {
  const { sites, wrong } = HPROXY_SITES.read(el("ruleSite")?.value || "");
  if (wrong.length || sites.length !== 1) {
    text("rulesProblem", wrong.length ? `Not a site: ${wrong.join(", ")}` : "Write one site, like example.com.");
    show("rulesProblem", true);
    return;
  }
  const via = el("ruleVia")?.value || ROUTES.VIA_DIRECT;
  const rules = [...routesNow.rules.filter((x) => x.site !== sites[0]), { site: sites[0], via }];
  if (await rulesChanged({ rest: routesNow.rest, rules })) {
    const field = el("ruleSite");
    if (field) field.value = "";
  }
}

/* The look: dark as the computer app, or white. theme.js puts it on before
   anything paints. */
const LOOK_KEY = "hproxy_look";
function drawLook() {
  const box = el("darkOn");
  if (box) box.checked = document.documentElement.dataset.theme === "midnight";
}
function setDark(dark) {
  if (dark) {
    document.documentElement.dataset.theme = "midnight";
    localStorage.removeItem(LOOK_KEY);
  } else {
    delete document.documentElement.dataset.theme;
    localStorage.setItem(LOOK_KEY, "white");
  }
}

/* Settings, a page behind the gear: it comes in from the side and keeps the
   popup as tall as it was, so the window does not jump. */
function openSheet(open) {
  const main = el("main");
  const sheet = el("sheet");
  if (!main || !sheet) return;
  if (open) sheet.style.minHeight = `${main.offsetHeight}px`;
  // The rules name saved proxies, which may have changed since the popup opened.
  if (open) void drawRoutes();
  main.hidden = open;
  sheet.hidden = !open;
  slideIn(open ? sheet : main, open ? "right" : "left");
}

async function answerUsage(yes) {
  await send({ type: "usageAnswer", yes });
  await drawUsage();
}

/* "Send crash reports" in Settings: on unless switched off. crash.js reads the
   same key before every report, in the worker and in each page. */
const CRASH_OFF_KEY = "hproxy_crash_off";
async function drawCrash() {
  const box = el("crashOn");
  if (!box) return;
  const o = await chrome.storage.local.get(CRASH_OFF_KEY);
  box.checked = o?.[CRASH_OFF_KEY] !== true;
}
function setCrash(on) {
  return on ? chrome.storage.local.remove(CRASH_OFF_KEY) : chrome.storage.local.set({ [CRASH_OFF_KEY]: true });
}

/* What only the popup sees, once per opening: a feature used. */
const usageSaid = new Set();
function countFeature(name) {
  if (usageSaid.has(name)) return;
  usageSaid.add(name);
  void send({ type: "usageCount", event: { kind: "feature", name } });
}

/* ── Round 5 (1.0.7): the options, "This site", the rating ask ───────── */

/* Settings the worker keeps (background.js, OPTIONS): the timed change of IP, reconnecting when
   Chrome starts, Save data. */
async function drawOptions() {
  const r = await send({ type: "optionsGet" });
  if (!r?.ok) return;
  const every = el("rotateEvery");
  if (every) every.value = String(r.rotateMin);
  const again = el("reconnectOn");
  if (again) again.checked = !!r.reconnect;
  const save = el("saveDataOn");
  if (save) save.checked = !!r.saveData;
}
async function setOption(name, value) {
  const r = await send({ type: "optionSet", name, value });
  if (!r?.ok) await drawOptions();
  else if (name === "rotateMin" && value) countFeature("rotation");
}

/* The keyboard shortcuts as Chrome has them (manifest "commands"); a person changes them on
   Chrome's own page, which "Change them" opens. One Chrome gave to another extension shows unset. */
const KEY_WORDS = [
  ["toggle-proxy", "Connect or disconnect"],
  ["new-ip", "New IP"],
  ["_execute_action", "Open HProxy"],
];
async function drawKeys() {
  const list = el("keysList");
  if (!list || !chrome.commands?.getAll) return;
  const all = await chrome.commands.getAll().catch(() => []);
  list.innerHTML = KEY_WORDS.map(([name, words]) => {
    const key = all.find((c) => c.name === name)?.shortcut;
    return `<li><span>${words}</span>${key ? `<kbd>${escapeHtml(key)}</kbd>` : `<span class="keys-none">Not set</span>`}</li>`;
  }).join("");
}

/* "This site": while connected, the site of the tab in front and the way it goes, chosen in one
   select: your proxy, no proxy, or always through one of your saved proxies (routes.js choose: a
   choice the site already gets without a rule of its own drops its rule). hproxy.com and this
   computer always go direct (routes.js ALWAYS_DIRECT), so they get no line. The page itself loads
   the new way once reloaded, which the line offers. */
let siteTab = null;
async function drawSiteNow() {
  let host = "";
  let tab = null;
  if (active && !active.policy && !active.hijacked) {
    try {
      [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const url = new URL(tab?.url || "");
      if (url.protocol === "http:" || url.protocol === "https:") host = url.hostname.toLowerCase();
    } catch {
      host = "";
    }
  }
  if (!host || ROUTES.ALWAYS_DIRECT.includes(host)) {
    siteTab = null;
    show("siteNow", false);
    show("siteSaid", false);
    return;
  }
  const r = await loadRoutes();
  const via = ROUTES.viaFor(r, host);
  if (siteTab?.host !== host) {
    show("siteReload", false);
    show("siteSaid", false);
  }
  siteTab = { id: tab.id, host };
  text("siteHost", host.replace(/^www\./, ""));
  const select = el("siteVia");
  if (select && document.activeElement !== select) {
    select.innerHTML = viaOptions(via);
    select.value = via;
  }
  show("siteNow", true);
}
async function chooseForSite(via) {
  if (!siteTab) return;
  const next = ROUTES.choose(ROUTES.normalize(routesNow), ROUTES.siteOfHost(siteTab.host), via);
  if (!(await saveRoutes(next, "siteSaid"))) {
    el("siteSaid")?.classList.add("bad");
    const select = el("siteVia");
    if (select) select.blur();
    await drawSiteNow();
    return;
  }
  show("siteReload", true);
  const select = el("siteVia");
  if (select) select.blur();
  await drawSiteNow();
  // Settings' rules follow.
  void drawRoutes();
}

/* The quiet rating ask: a week after the install (or the update that brought it) and three days on
   which a connection worked (background.js, noteGoodDay). Shown on one day per ask; a day it was
   shown and left alone counts as "Not now". Twice at most, never again once rated, never anything
   in return. */
const RATE_KEY = "hproxy_rate";
const DAY_MS = 86_400_000;
function rateDue(r, now = Date.now()) {
  return !!r && !r.done && (r.asked || 0) < 2 && now - (r.since || now) >= 7 * DAY_MS && (r.good || 0) >= 3 && (!r.until || now >= r.until);
}
async function drawRate() {
  let r = await store.get("local", RATE_KEY, null);
  const today = todayHere();
  if (r?.shownOn && r.shownOn !== today && !r.done) {
    r = { ...r, shownOn: null, asked: (r.asked || 0) + 1, until: Date.now() + 30 * DAY_MS };
    await store.set("local", RATE_KEY, r);
  }
  const due = rateDue(r);
  if (due && r.shownOn !== today) await store.set("local", RATE_KEY, { ...r, shownOn: today });
  show("rateAsk", due);
}
async function rateAnswer(go) {
  const r = (await store.get("local", RATE_KEY, null)) || {};
  show("rateAsk", false);
  if (go) {
    await store.set("local", RATE_KEY, { ...r, done: true, shownOn: null });
    // The Store's own listing, whatever this copy's ID (a hand-loaded one has another; popup.html, handLoaded).
    await chrome.tabs.create({ url: "https://chromewebstore.google.com/detail/mnbaebpfkhopgljijkaoogbadedkffjo/reviews" });
  } else {
    await store.set("local", RATE_KEY, { ...r, shownOn: null, asked: (r.asked || 0) + 1, until: Date.now() + 30 * DAY_MS });
  }
}

/* ── wiring ─────────────────────────────────────────────────────────── */

on("connSwitch", "click", toggleConnection);
on("newIpBtn", "click", newIp);
// The HProxy account and its plans (1.2.0).
on("accountBtn", "click", openAccount);
on("planPick", "change", () => {
  planChoice = { planId: el("planPick").value, country: "", city: "", sticky: 0 };
  keepChoice();
  drawPlans();
});
on("planCountry", "change", () => {
  planChoice.country = el("planCountry").value;
  planChoice.city = "";
  keepChoice();
  const plan = currentPlan();
  if (plan) void drawPlaces(plan);
  paintPlanGo();
});
on("planCity", "change", () => {
  planChoice.city = el("planCity").value;
  keepChoice();
  paintPlanGo();
});
on("planSession", "change", () => {
  planChoice.sticky = Number(el("planSession").value) || 0;
  keepChoice();
  paintPlanGo();
});
on("planGo", "click", () => void connectPlan());
on("checksToggle", "click", () => {
  const open = el("checksToggle").getAttribute("aria-expanded") !== "true";
  if (open) countFeature("leak_checks");
  openChecks(open);
});
on("reanalyze", "click", () => {
  countFeature("leak_checks");
  runAnalysis();
});
on("savedSearch", "input", () => {
  savedFilter = el("savedSearch").value;
  if (savedFilter.trim()) countFeature("search");
  drawSaved();
});
on("usageOn", "change", () => answerUsage(!!el("usageOn")?.checked));
on("crashOn", "change", () => void setCrash(!!el("crashOn")?.checked));
on("settingsBtn", "click", () => openSheet(true));
on("routesRest", "change", () => void setRest(el("routesRest")?.value === "direct" ? "direct" : "proxy"));
on("ruleAdd", "click", () => void addRule());
on("ruleSite", "keydown", (e) => {
  if (e.key === "Enter") void addRule();
});
on("moveOn", "change", () => void send({ type: "moveOnSet", on: !!el("moveOn")?.checked }));
on("rotateEvery", "change", () => void setOption("rotateMin", Number(el("rotateEvery")?.value) || 0));
on("reconnectOn", "change", () => void setOption("reconnect", !!el("reconnectOn")?.checked));
on("saveDataOn", "change", () => void setOption("saveData", !!el("saveDataOn")?.checked));
on("keysChange", "click", () => void chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));
on("siteVia", "change", (e) => void chooseForSite(e.target.value));
on("siteReload", "click", () => {
  if (siteTab) void chrome.tabs.reload(siteTab.id).catch(() => {});
  show("siteReload", false);
});
on("rateGo", "click", () => void rateAnswer(true));
on("rateLater", "click", () => void rateAnswer(false));
on("sheetBack", "click", () => openSheet(false));
// "Where to" (1.2.1): behind Change; Add proxies and the sign-in when there is nothing to connect.
on("throughRow", "click", () => openWhere(true));
on("whereBack", "click", () => openWhere(false));
on("addFirst", "click", () => void openManager({ adding: true }));
on("startSignIn", "click", openAccount);
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!el("where")?.hidden) {
    e.preventDefault();
    return openWhere(false);
  }
  if (el("sheet")?.hidden) return;
  e.preventDefault();
  openSheet(false);
});
on("darkOn", "change", () => setDark(!!el("darkOn")?.checked));
on("killOn", "change", async () => {
  await send({ type: "killSwitchSet", on: !!el("killOn")?.checked });
  await drawKillSwitch();
  void refreshStatus();
});
// A crash of the popup counts (after a yes), never what it said.
window.addEventListener("error", () => void send({ type: "usageCount", event: { kind: "crash", part: "window" } }));
on("savedOrder", "change", () => {
  savedSort = P.isSavedSort(el("savedOrder")?.value) ? el("savedOrder").value : "recent";
  void store.set("local", SORT_KEY, savedSort);
  drawSaved();
});
on("byoConnect", "click", byoConnectNow);
// A whole list pasted into the field stays in the popup (1.1.0; until 1.0.9 it opened a new tab).
on("byoInput", "paste", (e) => {
  const text = e.clipboardData?.getData("text") || "";
  if (P.listLines(text).length < 2) return;
  e.preventDefault();
  void pasteList(text);
});
on("byoRemoveDead", "click", () => void removeDeadOfList());
on("addList", "click", () => void openManager({ adding: true }));
on("openManager", "click", () => void openManager());
on("byoInput", "keydown", (e) => {
  if (e.key === "Enter") byoConnectNow();
});

/* ── init ───────────────────────────────────────────────────────────── */

/* A copy loaded by hand ("Load unpacked" from the source code) never updates,
   and it has another ID than the Chrome Web Store's copy: say so, with the way
   to the store's copy, which Chrome keeps up to date. */
async function flagHandLoadedCopy() {
  try {
    const self = await chrome.management?.getSelf?.();
    show("handLoaded", self?.installType === "development");
  } catch {
    /* a browser that does not say */
  }
}

async function init() {
  void flagHandLoadedCopy();
  drawLand();
  drawLook();
  text("footNote", `Version ${chrome.runtime.getManifest().version}`);
  lastTarget = await store.get("local", LAST_KEY, null);
  lastOwn = await store.get("local", LAST_OWN_KEY, null);

  const order = el("savedOrder");
  if (order && !order.options.length) order.innerHTML = P.SAVED_SORTS.map(([s, name]) => `<option value="${s}">${escapeHtml(name)}</option>`).join("");
  const keptSort = await store.get("local", SORT_KEY, "recent");
  savedSort = P.isSavedSort(keptSort) ? keptSort : "recent";
  if (order) order.value = savedSort;
  renderByoList();
  // A copy that was on a free proxy when it updated hears why it is on its own address now.
  void drawFreeGone();
  // The HProxy account (1.2.0): the top bar's head, and the plans card while signed in.
  planChoice = { ...planChoice, ...(await store.get("local", PLAN_CHOICE_KEY, {})) };
  void drawAccount();
  await refreshStatus({ rerunAnalysis: true });
  // Opened on a proxy that has not answered yet: the worker asks it now (background.js, recheckOnLook).
  void send({ type: "look" });
  // The usage counts' question, or the footer's switch once it is answered.
  void drawUsage();
  void drawCrash();
  void drawKillSwitch();
  void drawAdvanced();
  void drawOptions();
  void drawKeys();
  void drawRate();

  /* Refreshed when something changes, never on a timer. The worker says when
     a session starts, ends, fails over or has its login refused; Chrome says
     when another extension takes the proxy setting. */
  // Signed in or out on "Your proxies", or a key hproxy.com refused: the popup follows.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[A.KEY]) void drawAccount();
  });
  chrome.runtime?.onMessage?.addListener((msg) => {
    if (msg?.type === "statusChanged") refreshStatus();
    // A list pasted here, tested by the worker (pasteList).
    if (msg?.type === "listTest" || msg?.type === "listTestDone") onListTest(msg);
  });
  chrome.proxy?.settings?.onChange?.addListener(() => refreshStatus());
  // The worker saves a proxy that answered late (background.js, keepSaved): the list follows.
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && changes.hproxy_byo) renderByoList();
    if (area === "local" && changes.hproxy_last_target) lastTarget = changes.hproxy_last_target.newValue || null;
    if (area === "local" && changes.hproxy_last_own) lastOwn = changes.hproxy_last_own.newValue || null;
  });
}

init();

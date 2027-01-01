/* ============================================================
   THE FIRST START, in a real Chrome (1.0.7, 1.1.0).

     node tests/e2e/first-start.mjs [--shots=<folder>] [--headful]

   A fresh profile is a fresh install: the welcome tab must open by itself
   (background.js, onInstalled) and say how to start (paste your proxies, or
   get some on hproxy.com). The popup opens on My proxies and its paste box,
   with the way to get proxies under an empty list; the switch with nothing
   kept says to add proxies first and connects nothing. Settings has Help and
   ideas, the chat on hproxy.com.

   Why it exists (measured 2026-11-09): a new person met a paste box
   asking for a proxy most of them do not own. From 1.0.7 to 1.0.9 the popup
   asked once "How do you want to start?" (your proxies, or a free one); free
   proxies left with 1.1.0, and the question with them.

   Chrome for Testing, a throwaway profile, no network needed. --shots saves
   the welcome tab (dark and white, not pinned and pinned) and the popup's
   first screen. Exit code 0 when every check passed.
   ============================================================ */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attachServiceWorker, extensionIdFromKey, launchWithExtension, navigate, newPage } from "./cdp.mjs";

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifest = JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8"));
const ID = extensionIdFromKey(manifest.key);
const ORIGIN = `chrome-extension://${ID}`;
const argv = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v ?? true];
  }),
);
const SHOTS = argv.shots ? resolve(String(argv.shots)) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function record(name, pass, detail = "") {
  results.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
}

const { cdp, close } = await launchWithExtension({ extensionDir: EXT, headless: !argv.headful, keepWelcome: true });
const errors = [];
cdp.on((m) => {
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
});

async function shot(page, file, width) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const height = await cdp.evaluate(page.sessionId, "Math.ceil(document.documentElement.scrollHeight)");
  const { data } = await cdp.send(
    "Page.captureScreenshot",
    { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.max(200, height), scale: 1 } },
    page.sessionId,
  );
  writeFileSync(join(SHOTS, file), Buffer.from(data, "base64"));
  console.log(`      picture: ${join(SHOTS, file)}`);
}

try {
  const sw = await attachServiceWorker(cdp, ID);
  const inWorker = (expr) => cdp.evaluate(sw.sessionId, expr);
  const welcomeFlag = () => inWorker(`chrome.storage.local.get("hproxy_welcome").then((o) => o.hproxy_welcome ?? null)`);

  /* ── 1. The welcome tab opened by itself ── */
  let welcomeTarget = null;
  for (let i = 0; i < 50 && !welcomeTarget; i++) {
    const { targetInfos } = await cdp.send("Target.getTargets");
    welcomeTarget = targetInfos.find((t) => t.type === "page" && t.url === `${ORIGIN}/welcome.html`);
    if (!welcomeTarget) await sleep(100);
  }
  record("a fresh install opens the welcome tab", !!welcomeTarget);

  /* ── 2. The welcome tab: the drawing, not pinned (Chrome for Testing never is) ── */
  const tab = await newPage(cdp, { width: 1100, height: 900 });
  await navigate(cdp, tab.sessionId, `${ORIGIN}/welcome.html`);
  await sleep(400);
  const page = await cdp.evaluate(
    tab.sessionId,
    `({ map: (document.getElementById("mapLand")?.getAttribute("d") || "").length,
        pinned: document.getElementById("pinned").dataset.pinned,
        words: document.getElementById("pinnedWords").textContent,
        steps: document.querySelectorAll(".steps li").length })`,
  );
  record("the welcome tab draws the map", page.map > 1000, `${page.map} characters of dots`);
  record("the welcome tab says it is not pinned yet", page.pinned === "false" && /not pinned/i.test(page.words), page.words);
  record("the welcome tab shows the two steps", page.steps === 2);
  const ways = await cdp.evaluate(tab.sessionId, `[...document.querySelectorAll(".way")].map((w) => w.textContent.replace(/\\s+/g, " ").trim())`);
  // Free proxies only as the way to the list on hproxy.com, never one to try in the extension.
  record("the welcome tab offers no free proxy to try", ways.length === 2 && !ways.some((w) => /try a free/i.test(w)), JSON.stringify(ways));
  record(
    "the welcome tab's free proxy list is a button to hproxy.com",
    !!(await cdp.evaluate(tab.sessionId, `!!document.querySelector('.way a.btn[href^="https://hproxy.com/free-proxy-list?"]')`)),
  );
  record("the welcome tab has the way to get proxies", !!(await cdp.evaluate(tab.sessionId, `!!document.querySelector('.way a.btn.btn--primary[href*="hproxy.com/residential-proxies"]')`)));
  await shot(tab, "welcome-dark.png", 1100);

  /* Pinned: the drawing gets its H and the line turns green. Chrome has no way to pin by
     script, so the page is told what Chrome would say. */
  await cdp.evaluate(
    tab.sessionId,
    `chrome.action.getUserSettings = async () => ({ isOnToolbar: true });
     document.dispatchEvent(new Event("visibilitychange")); true`,
  );
  await sleep(700);
  const pinnedNow = await cdp.evaluate(
    tab.sessionId,
    `({ drawing: document.getElementById("chrome").dataset.pinned, words: document.getElementById("pinnedWords").textContent,
        h: getComputedStyle(document.querySelector(".chrome-h")).display })`,
  );
  // The page hears the change only while it is visible; a background tab in headless may not be.
  if (pinnedNow.drawing === "true") {
    record("pinned: the H appears in the drawing", pinnedNow.h !== "none", pinnedNow.words);
    await shot(tab, "welcome-dark-pinned.png", 1100);
  } else {
    console.log("SKIP  pinned state: this tab is not visible here");
  }

  /* The white look, as chosen in the popup's Settings (theme.js reads it before painting). */
  await cdp.evaluate(tab.sessionId, `localStorage.setItem("hproxy_look", "white"); true`);
  await navigate(cdp, tab.sessionId, `${ORIGIN}/welcome.html`);
  await sleep(400);
  record("the welcome tab follows the white look", (await cdp.evaluate(tab.sessionId, `document.documentElement.dataset.theme || "white"`)) === "white");
  await shot(tab, "welcome-white.png", 1100);
  await cdp.evaluate(tab.sessionId, `localStorage.removeItem("hproxy_look"); true`);

  /* ── 3. The popup opens on the paste box (1.1.0) ── */
  const popup = await newPage(cdp, { width: 384, height: 600 });
  const openPopup = async () => {
    await navigate(cdp, popup.sessionId, `${ORIGIN}/popup.html`);
    await sleep(500);
    return cdp.evaluate(
      popup.sessionId,
      `({ question: !!document.getElementById("welcome"),
          free: !!document.getElementById("surface-vpn") || !!document.querySelector('[data-surface="vpn"]'),
          title: document.querySelector("#tabsBand .band-title")?.textContent.trim() || "",
          proxies: !document.getElementById("surface-proxies").hidden,
          input: !!document.getElementById("byoInput") && !document.getElementById("byoInput").closest("[hidden]"),
          start: !document.getElementById("startBox").hidden && !document.getElementById("addFirst").hidden && document.getElementById("addFirst").textContent.trim() === "Add proxies",
          getSome: !!document.querySelector('#byoList a[href*="hproxy.com/residential-proxies"]'),
          hint: document.getElementById("heroHint").textContent,
          msg: document.getElementById("byoMsg").hidden ? "" : document.getElementById("byoMsg").textContent })`,
    );
  };
  let s = await openPopup();
  /* 1.2.1, few words and few buttons, the way the app looks: the first opening is the
     top and one big Add proxies; the paste box waits behind "Where to". */
  record("first opening: no question, one big Add proxies, nothing to fill in yet", !s.question && s.start && !s.input, JSON.stringify({ question: s.question, start: s.start, input: s.input }));
  record("first opening: no free proxies anywhere", !s.free);
  record("first opening: the title says My proxies", s.title === "My proxies", JSON.stringify(s.title));
  record("first opening: the empty list has the way to get proxies", s.getSome);

  record("a fresh install keeps no first-start flag", (await welcomeFlag()) === null);
  await shot(popup, "popup-first-start.png", 384);

  /* ── 4. The switch with nothing kept: the place to paste, and why ── */
  await cdp.evaluate(popup.sessionId, `document.getElementById("connSwitch").click(); true`);
  await sleep(300);
  s = await cdp.evaluate(
    popup.sessionId,
    `({ focused: document.activeElement?.id || "", hint: document.getElementById("heroHint").hidden ? "" : document.getElementById("heroHint").textContent })`,
  );
  const session = await inWorker(`chrome.storage.local.get("hproxy_session").then((o) => o.hproxy_session ?? null)`);
  record("the switch with nothing kept says to add proxies and connects nothing", /add your proxies first/i.test(s.hint) && session === null, s.hint);
  record("…and goes to Add proxies", s.focused === "addFirst", s.focused);

  /* ── 5. A copy that kept a proxy: the title counts it ── */
  await inWorker(
    `chrome.storage.local.set({ hproxy_byo: [{ host: "203.0.113.24", port: 3128, scheme: "http", username: "", password: "", country: "US" }] }).then(() => true)`,
  );
  s = await openPopup();
  record("a kept proxy is counted in the title", /^My proxies\s*1$/.test(s.title), JSON.stringify(s.title));

  /* ── 6. Help and ideas in Settings: the chat on hproxy.com ── */
  const help = await cdp.evaluate(popup.sessionId, `document.getElementById("helpChat")?.getAttribute("href") || ""`);
  record("Settings has Help and ideas, opening the chat", /^https:\/\/hproxy\.com\/contact\?utm_source=chrome-extension&utm_medium=extension&utm_content=help#chat$/.test(help), help);

  record("no script error on any page", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} of ${results.length} passed`);
process.exit(failed.length ? 1 : 0);

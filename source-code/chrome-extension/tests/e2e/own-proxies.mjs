/* ============================================================
   YOUR OWN PROXIES, the computer app's way (1.0.7), in a real Chrome.

     node tests/e2e/own-proxies.mjs [--shots=<folder>] [--white]

   Drives the "Your proxies" page (proxies.html) as a person would, against
   proxies of our own on 127.0.0.1 (test-proxy.mjs): a list pasted with an
   open proxy, two logins, a wrong password, a dead port, two sessions on one
   address and a line that is no proxy. It is read and tested in this browser
   (background.js, testList), named once and numbered, kept as one paste;
   then Select, Delete and Restore, Check again, a click that connects, and
   the popup, which must keep the two sessions apart (places.js, keyOf).
   The two sessions of one gateway are each tested and connected with their
   own login, proven by the gateway itself (test-proxy.mjs, stats.users):
   the worker makes Chrome forget the login it keeps for the address first,
   and puts back a cookie Chrome takes with it (background.js, forgetLogins).

   No network but this machine's own (the test proxies leave through it).
   Exit code 0 when every check passed.
   ============================================================ */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attachServiceWorker, extensionIdFromKey, launchWithExtension, navigate, newPage } from "./cdp.mjs";
import { deadPort, startTestProxy } from "./test-proxy.mjs";

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ID = extensionIdFromKey(JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8")).key);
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

const open = await startTestProxy();
const one = await startTestProxy({ user: "u1", pass: "p1" });
const wrong = await startTestProxy({ user: "u2", pass: "p2" });
const gate = await startTestProxy({ logins: { u3: "p3", u4: "p4" } });
const dead = await deadPort();
const H = "127.0.0.1";
const LIST = [
  `${H}:${open.port}`,
  `${H}:${one.port}:u1:p1`,
  `${H}:${wrong.port}:u2:WRONG`,
  `${H}:${dead}`,
  `${H}:${gate.port}:u3:p3`,
  `${H}:${gate.port}:u4:p4`,
  "hello, this is no proxy",
].join("\n");

const { cdp, close } = await launchWithExtension({ extensionDir: EXT, headless: true });
const errors = [];
cdp.on((m) => {
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
});

async function shot(page, file, width) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const height = Math.min(3000, await cdp.evaluate(page.sessionId, "Math.ceil(document.documentElement.scrollHeight)"));
  const { data } = await cdp.send(
    "Page.captureScreenshot",
    { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.max(300, height), scale: 1 } },
    page.sessionId,
  );
  writeFileSync(join(SHOTS, file), Buffer.from(data, "base64"));
  console.log(`      picture: ${join(SHOTS, file)}`);
}

try {
  const sw = await attachServiceWorker(cdp, ID);
  const inWorker = (expr) => cdp.evaluate(sw.sessionId, expr);
  const savedNow = () => inWorker(`chrome.storage.local.get("hproxy_byo").then((o) => o.hproxy_byo || [])`);
  if (argv.white) await inWorker(`true`);

  const page = await newPage(cdp, { width: 1100, height: 900 });
  const js = (e, ms) => cdp.evaluate(page.sessionId, e, ms);
  await navigate(cdp, page.sessionId, `${ORIGIN}/proxies.html`);
  if (argv.white) {
    await js(`localStorage.setItem("hproxy_look", "white"); true`);
    await navigate(cdp, page.sessionId, `${ORIGIN}/proxies.html`);
  }
  await sleep(500);
  const until = async (expr, ms = 30_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await js(expr).catch(() => false)) return true;
      await sleep(250);
    }
    return false;
  };

  /* ── 1. An empty list opens on the box ── */
  record("empty: the box to add is the first thing", await js(`!document.getElementById("addBox").hidden && document.getElementById("listArea").hidden`));
  await js(`(() => { const t = document.getElementById("boxText"); t.value = ${JSON.stringify(LIST)}; t.dispatchEvent(new Event("input")); return true; })()`);
  const ready = await js(`document.getElementById("boxReady").textContent + " | " + document.getElementById("addGoWords").textContent`);
  record("the box counts only the lines that are proxies", ready === "6 ready to test | Add and test 6", ready);
  await shot(page, "1-add-box.png", 1100);

  /* ── 2. The review ── */
  await js(`document.getElementById("addGo").click(); true`);
  const settled = await until(`!document.getElementById("addMain").hidden`, 60_000);
  const status = await js(`document.getElementById("reviewStatus").textContent`);
  record("the list is tested and settles", settled, status);
  record("the count says what worked, what failed, what was left out", /4 work · 2 failed · 1 line isn't a proxy/i.test(status), status);
  const review = await js(`document.getElementById("reviewList").innerText`);
  record("a wrong password says Login refused", /login refused/i.test(review));
  record("a dead port says why by its name", /connection refused/i.test(review));
  record("both sessions of one gateway are tested, each with its own login", gate.stats.users.includes("u3") && gate.stats.users.includes("u4") && /login u4/.test(review), [...new Set(gate.stats.users)].join(","));
  record("a line that is no proxy is named and left out", /hello, this is no proxy/.test(review));
  const labels = await js(`document.getElementById("addMain").textContent + " | " + document.getElementById("addAnyway").textContent`);
  record("the add buttons are the app's", labels === "Add working (4) | Add all anyway (6)", labels);
  await js(`document.getElementById("extrasOpen").click(); true`);
  await js(`(() => { const d = document.getElementById("extraDay"); d.value = "2027-01-31"; d.dispatchEvent(new Event("input")); document.getElementById("extraNote").value = "Bought on Monday"; return true; })()`);
  await shot(page, "2-review.png", 1100);

  /* ── 3. Name them, numbered; kept as one paste ── */
  await js(`document.getElementById("addMain").click(); true`);
  record("adding asks Name them?", await js(`!document.getElementById("nameDialog").hidden && document.getElementById("nameTitle").textContent === "Name them?"`));
  await js(`(() => { const i = document.getElementById("nameInput"); i.value = "Shop"; i.dispatchEvent(new Event("input")); return true; })()`);
  const preview = await js(`document.getElementById("namePreview").textContent + " | " + document.getElementById("nameAdd").textContent`);
  record("one name for all, numbered", preview === "Shop 1, Shop 2, Shop 3, Shop 4 | Add 4 with names", preview);
  if (SHOTS) await shot(page, "3-name-them.png", 1100);
  await js(`document.getElementById("nameAdd").click(); true`);
  // The lines not added stay in the box to be fixed, as in the app, and the line over it says so.
  const back = await until(`!document.getElementById("addBox").hidden && !document.getElementById("addLeft").hidden`);
  const leftover = await js(`document.getElementById("boxText").value.split("\\n").length + " | " + document.getElementById("addLeft").textContent`);
  record("the lines not added stay in the box, and it says why", back && leftover.startsWith("3 | 4 proxies added to your list."), leftover);
  await js(`document.getElementById("addCancel").click(); true`);
  await until(`!document.getElementById("listArea").hidden`);
  const kept = await savedNow();
  record("four kept, the failed ones left out", kept.length === 4, kept.map((x) => x.name).join(", "));
  record("one paste: one added time, names numbered", new Set(kept.map((x) => x.addedAt)).size === 1 && kept.map((x) => x.name).join() === "Shop 1,Shop 2,Shop 3,Shop 4");
  record("the end date and the note go on every one", kept.every((x) => x.expires === "2027-01-31" && x.note === "Bought on Monday"));
  record("both sessions of one gateway are kept apart", kept.filter((x) => Number(x.port) === gate.port).map((x) => x.username).join() === "u3,u4");
  record("what the test found stays with each", kept.filter((x) => x.last?.ok).length === 4);
  const heads = await js(`[...document.querySelectorAll(".paste .fold")].map((b) => b.innerText.replace(/\\s+/g, " ").trim()).join(" | ")`);
  record("the list shows the paste by its name", /^Shop 4 proxies · pasted today at \d\d:\d\d$/.test(heads), heads);
  await shot(page, "4-list.png", 1100);

  /* ── 4. Select, Delete, Restore ── */
  await js(`document.getElementById("selectBtn").click(); true`);
  // One tick at a time, as a person ticks: every tick draws the list again.
  for (const i of [0, 1]) {
    await js(`document.querySelectorAll(".prow .tick")[${i}].click(); true`);
    await sleep(80);
  }
  const del = await js(`document.getElementById("deleteTicked").textContent`);
  record("Select counts what is ticked", del === "Delete 2", del);
  await js(`document.getElementById("deleteTicked").click(); true`);
  await sleep(300);
  const afterDelete = (await savedNow()).length;
  const restoreShown = await js(`!document.getElementById("restoreBar").hidden && document.getElementById("restoreWords").textContent`);
  record("Delete takes them out, Restore is offered", afterDelete === 2 && restoreShown === "2 proxies removed", `${afterDelete} left, ${restoreShown}`);
  await js(`document.getElementById("restoreBtn").click(); true`);
  await sleep(300);
  const restored = await savedNow();
  record("Restore brings them back where they were", restored.length === 4 && restored.map((x) => x.name).join() === "Shop 1,Shop 2,Shop 3,Shop 4");

  /* ── 5. A row's ⋯: Check again ── */
  await js(`document.querySelector(".prow .more").click(); true`);
  const items = await js(`[...document.querySelectorAll("#menu .menu-item")].map((b) => b.textContent).join(" | ")`);
  record("a row's ⋯ holds the app's options", items === "Connect | Name, expiry and note | Check again | Copy address | Copy as URL | Remove from this browser", items);
  await js(`[...document.querySelectorAll("#menu .menu-item")].find((b) => b.textContent === "Check again").click(); true`);
  const checked = await until(`!document.querySelector(".prow .spin") && document.getElementById("testAllWords").textContent === "Test all"`, 30_000);
  record("Check again tests it and keeps the answer", checked);

  /* ── 6. A click connects; the second session of the gateway really becomes the second ── */
  const u3 = `.prow[data-key="u3@${H}:${gate.port}"]`;
  const u4 = `.prow[data-key="u4@${H}:${gate.port}"]`;
  const cookie = (name) => cdp.send("Network.setCookie", { url: `http://${H}/`, name, value: "1", expires: Math.floor(Date.now() / 1000) + 3600 }, page.sessionId);
  const cookiesHere = async () =>
    (await cdp.send("Network.getAllCookies", {}, page.sessionId)).cookies
      .filter((c) => c.domain === H)
      .map((c) => c.name)
      .sort()
      .join(",");
  await cookie("older");
  await sleep(1200);
  await js(`document.querySelector(${JSON.stringify(u3)}).click(); true`);
  const on3 = await until(`document.querySelector(${JSON.stringify(`${u3} .state`)})?.textContent === "Connected"`, 30_000);
  record("a click on a row connects it", on3);
  // A cookie of the gateway's own site, set while on u3: Chrome takes it along with u3's login, and it comes back.
  await cookie("newer");
  const switchedAt = gate.stats.users.length;
  await js(`document.querySelector(${JSON.stringify(u4)}).click(); true`);
  const on4 = await until(`document.querySelector(${JSON.stringify(`${u4} .state`)})?.textContent === "Connected"`, 30_000);
  const after = gate.stats.users.slice(switchedAt);
  record("the second session connects as itself: the gateway sees only u4 after the switch", on4 && after.length > 0 && after.every((u) => u === "u4"), after.join(","));
  const kept4 = await cookiesHere();
  record("the gateway site's cookies are all still there after the switch", kept4 === "newer,older", kept4);
  await shot(page, "5-connected.png", 1100);
  const popup = await newPage(cdp, { width: 384, height: 600 });
  await navigate(cdp, popup.sessionId, `${ORIGIN}/popup.html`);
  await sleep(900);
  const popupRows = await cdp.evaluate(popup.sessionId, `[...document.querySelectorAll("#byoList .row")].map((r) => r.dataset.key).join(" | ")`);
  record("the popup lists both sessions apart", popupRows.includes(`u3@${H}:${gate.port}`) && popupRows.includes(`u4@${H}:${gate.port}`), popupRows);
  const words = await cdp.evaluate(popup.sessionId, `document.getElementById("subWords").textContent`);
  record("the popup has no login warning: the switch was real", !/still on/i.test(words), words);

  /* ── 7. A list pasted into the popup's field comes here and is tested; while connected as u4,
         another login of the same gateway is left out, and why ── */
  const three = `${H}:${open.port}\n${H}:${one.port}:u1:p1\n${H}:${gate.port}:u3:p3`;
  await cdp.evaluate(popup.sessionId, `chrome.storage.session.set({ hproxy_incoming: { text: ${JSON.stringify(three)}, at: Date.now() } }).then(() => true)`);
  const came = await until(`!document.getElementById("review").hidden && /3 proxies/.test(document.getElementById("reviewTitle").textContent)`, 15_000);
  record("a list pasted in the popup opens its review here", came);
  await until(`!document.getElementById("addMain").hidden`, 60_000);
  const held = await js(`document.getElementById("reviewStatus").textContent + " | " + document.getElementById("reviewList").innerText`);
  record("another login at the address in use is left out, and why", /2 work · 0 failed · 1 not tested/.test(held) && /connected through this address/i.test(held), held.split("\n")[0]);
  record("the connection stayed on u4 while the list was tested", gate.stats.users.slice(switchedAt).every((u) => u === "u4"));
  await js(`document.getElementById("reviewCancel").click(); true`);
  await inWorker(`disconnect().then(() => true)`);

  record("no script error on any page", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await close();
  for (const p of [open, one, wrong, gate]) await p.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} of ${results.length} passed`);
process.exit(failed.length ? 1 : 0);

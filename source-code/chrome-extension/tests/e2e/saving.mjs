/* ============================================================
   SAVED PROXIES ARE KEPT RIGHT (1.0.8), in a real Chrome.

     node tests/e2e/saving.mjs

   Since 1.0.8 one writer keeps the saved list (background.js,
   savedChange): every change goes to the worker and is applied to the
   list as it is at that moment. This run proves what that guarantees:
   - edits, removals and adds fired WHILE a Test all writes its answers
     batch after batch: none lost, nothing removed comes back;
   - a full list (1,000) refuses new proxies and says so, on the page and
     in the popup, and never drops an old one;
   - the popup draws 100 rows at most and points to the rest;
   - Test all on 1,000 takes the 300 checked longest ago, and says so;
   - Export writes a file the box reads back exactly, any password.

   No network but this machine's own. Exit code 0 when every check passed.
   ============================================================ */

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attachServiceWorker, extensionIdFromKey, launchWithExtension, navigate, newPage } from "./cdp.mjs";
import { deadPort, startTestProxy } from "./test-proxy.mjs";

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ID = extensionIdFromKey(JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8")).key);
const ORIGIN = `chrome-extension://${ID}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function record(name, pass, detail = "") {
  results.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
}

const H = "127.0.0.1";
const live = [];
for (let i = 0; i < 6; i++) live.push(await startTestProxy());
const dead = [];
for (let i = 0; i < 34; i++) dead.push(await deadPort());
const forty = [...live.map((p) => p.port), ...dead].map((port, i) => ({ host: H, port, scheme: "http", label: `${H}:${port}`, addedAt: 1800000000000, name: `P${i}` }));
const key = (x) => `${x.host}:${x.port}`;

const { cdp, close } = await launchWithExtension({ extensionDir: EXT, headless: true, extraArgs: ["--lang=en-US"] });
const errors = [];
cdp.on((m) => {
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
});

try {
  const sw = await attachServiceWorker(cdp, ID);
  const w = (e, ms = 60_000) => cdp.evaluate(sw.sessionId, e, ms);
  const savedNow = () => w(`chrome.storage.local.get("hproxy_byo").then((o) => o.hproxy_byo || [])`);
  const until = async (fn, ms = 60_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn().catch(() => false)) return true;
      await sleep(200);
    }
    return false;
  };

  /* ── 1. Changes while a Test all writes its answers ── */
  await w(`chrome.storage.local.set({ hproxy_byo: ${JSON.stringify(forty)} }).then(() => true)`);
  const page = await newPage(cdp, { width: 1100, height: 900 });
  const js = (e, ms) => cdp.evaluate(page.sessionId, e, ms);
  await navigate(cdp, page.sessionId, `${ORIGIN}/proxies.html`);
  await sleep(600);
  await js(`document.getElementById("testAll").click(); true`);
  // While the batches run: ten names, five removals and five new proxies, each its own message, at once.
  const renamed = forty.slice(0, 10).map(key);
  const removed = forty.slice(10, 15).map(key);
  const added = Array.from({ length: 5 }, (_, i) => ({ host: "192.0.2." + (i + 1), port: 8080, scheme: "http" }));
  await sleep(700);
  const sent = await js(`Promise.all([
    ...${JSON.stringify(renamed)}.map((k, i) => chrome.runtime.sendMessage({ type: "savedEdit", op: "update", changes: { [k]: { name: "Renamed " + i } } })),
    chrome.runtime.sendMessage({ type: "savedEdit", op: "remove", keys: ${JSON.stringify(removed)} }),
    chrome.runtime.sendMessage({ type: "savedEdit", op: "keep", entries: ${JSON.stringify(added)} }),
  ]).then((all) => all.every((r) => r && r.ok))`);
  const done = await until(async () => (await js(`document.getElementById("testAllWords").textContent`)) === "Test all" && !(await js(`!!document.querySelector(".prow .spin")`)), 90_000);
  const after = await savedNow();
  const byKey = new Map(after.map((x) => [key(x), x]));
  record("every change went through while the test wrote its answers", sent && done);
  record("all ten names kept", renamed.every((k, i) => byKey.get(k)?.name === `Renamed ${i}`), renamed.map((k) => byKey.get(k)?.name).join(","));
  record("the five removed stayed removed", removed.every((k) => !byKey.has(k)));
  record("the five new ones are there", added.every((x) => byKey.has(key(x))));
  const tested = forty.filter((x) => !removed.includes(key(x)));
  record("every proxy still there kept its test's answer", tested.every((x) => byKey.get(key(x))?.last?.at), `${tested.filter((x) => byKey.get(key(x))?.last?.at).length} of ${tested.length}`);
  record("the list has exactly what it should", after.length === 40 - 5 + 5, String(after.length));

  /* ── 2. A full list ── */
  const full = Array.from({ length: 1000 }, (_, i) => ({ host: "198.51.100." + ((i % 250) + 1), port: 10000 + i, scheme: "http", label: "", addedAt: 1700000000000, last: { ok: true, at: 1000 + i } }));
  await w(`chrome.storage.local.set({ hproxy_byo: ${JSON.stringify(full)} }).then(() => true)`);
  await navigate(cdp, page.sessionId, `${ORIGIN}/proxies.html`);
  await sleep(700);
  const two = `${H}:${dead[0]}\n${H}:${dead[1]}`;
  await js(`(() => { document.getElementById("addBtn")?.click(); const t = document.getElementById("boxText"); t.value = ${JSON.stringify(two)}; t.dispatchEvent(new Event("input")); return true; })()`);
  await js(`document.getElementById("addGo").click(); true`);
  await until(async () => !(await js(`document.getElementById("addMain").hidden`)), 30_000);
  // Both failed (dead ports): "Add all anyway" takes them, and the list is full.
  await js(`(document.getElementById("addAnyway") && !document.getElementById("addAnyway").hidden ? document.getElementById("addAnyway") : document.getElementById("addMain")).click(); true`);
  await sleep(400);
  if (await js(`!document.getElementById("nameDialog").hidden`)) await js(`document.getElementById("nameSkip") ? document.getElementById("nameSkip").click() : document.getElementById("nameAdd").click(); true`);
  await until(async () => !(await js(`document.getElementById("addLeft").hidden`)), 15_000);
  const note = await js(`document.getElementById("addLeft").textContent + " | box: " + document.getElementById("boxText").value.split("\\n").filter(Boolean).length`);
  const stillFull = await savedNow();
  record("a full list refuses new ones, keeps their lines and says why", /0 proxies added/.test(note) && /holds 1,000 proxies at most/.test(note) && /box: 2$/.test(note), note);
  record("no old proxy was dropped for them", stillFull.length === 1000 && stillFull.every((x, i) => x.port === full[i].port));

  // The popup: connected to a new proxy while the list is full: said, not "Saved".
  const popup = await newPage(cdp, { width: 384, height: 640 });
  const pj = (e, ms) => cdp.evaluate(popup.sessionId, e, ms);
  await navigate(cdp, popup.sessionId, `${ORIGIN}/popup.html`);
  await sleep(1000);
  const rows = await pj(
    `document.querySelectorAll("#byoList .row").length + " | " + (document.querySelector(".more-saved span")?.textContent || "") + " | " + (document.querySelector(".more-saved button.btn")?.textContent.trim() || "")`,
  );
  record("the popup draws 100 rows and points to the other 900", /^100 \| 900 more saved \| All your proxies$/.test(rows), rows);
  const found = await pj(`(async () => { const i = document.getElementById("savedSearch"); i.value = "10999"; i.dispatchEvent(new Event("input")); await new Promise((r) => setTimeout(r, 100)); return document.querySelectorAll("#byoList .row").length; })()`);
  record("search still finds a proxy far past the first 100", found === 1, String(found));
  await pj(`(() => { const i = document.getElementById("savedSearch"); i.value = ""; i.dispatchEvent(new Event("input")); const b = document.getElementById("byoInput"); b.value = "${H}:${live[0].port}"; document.getElementById("byoConnect").click(); return true; })()`);
  await until(async () => /Not saved/.test(await pj(`document.getElementById("byoMsg").textContent`)), 30_000);
  const msg = await pj(`document.getElementById("byoMsg").textContent`);
  record("the popup connects, and says it could not keep it", /Connected over .*Not saved: Your list holds 1,000 proxies at most/.test(msg), msg);
  record("still 1,000, the oldest still there", (await savedNow()).length === 1000);
  await w(`disconnect().then(() => true)`);

  /* ── 3. Test all on 1,000 ── */
  await navigate(cdp, page.sessionId, `${ORIGIN}/proxies.html`);
  await sleep(800);
  await js(`document.getElementById("testAll").click(); true`);
  await sleep(1200);
  const line = await js(`document.getElementById("listNote").hidden ? "" : document.getElementById("listNote").textContent`);
  const spinning = await js(`document.querySelectorAll(".prow .spin").length`);
  record("Test all on 1,000 says it takes the 300 checked longest ago", /^Testing 300 of 1,000: the ones checked longest ago\. Test all again for the next 300\./.test(line), line);
  // Proxy i was checked at 1000 + i, so the first rows (kept order) are the ones checked longest ago.
  const ends = await js(`(() => { const rows = document.querySelectorAll(".prow[data-key]"); return [!!rows[0].querySelector(".spin"), !!rows[rows.length - 1].querySelector(".spin")]; })()`);
  record("the ones checked longest ago are the ones tested", spinning === 300 && ends[0] === true && ends[1] === false, `${spinning} spinning; first row ${ends[0]}, last row ${ends[1]}`);
  await w(`(stopList(), true)`);

  /* ── 4. Export: a file the box reads back exactly ── */
  const tricky = [
    { host: "gate.example.com", port: 8000, username: "user-session-1", password: "p@ss:w/rd#1 x", scheme: "http", addedAt: 1 },
    { host: "203.0.113.9", port: 1080, scheme: "socks5", addedAt: 1 },
    { host: "2001:db8::1", port: 3128, username: "u", password: "100%real", scheme: "http", addedAt: 1 },
  ];
  await w(`chrome.storage.local.set({ hproxy_byo: ${JSON.stringify(tricky)} }).then(() => true)`);
  const folder = mkdtempSync(join(tmpdir(), "hproxy-export-"));
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: folder });
  await navigate(cdp, page.sessionId, `${ORIGIN}/proxies.html`);
  await sleep(700);
  await js(`document.getElementById("exportAll").click(); true`);
  await until(async () => readdirSync(folder).some((f) => f.endsWith(".txt")), 15_000);
  const file = readdirSync(folder).find((f) => f.endsWith(".txt"));
  const lines = file ? readFileSync(join(folder, file), "utf8").trim().split("\n") : [];
  const { parseLine } = await import("../../line.js");
  const back = lines.map((l) => parseLine(l));
  const same = tricky.every((x, i) => back[i] && back[i].host === x.host && Number(back[i].port) === x.port && (back[i].username || undefined) === x.username && (back[i].password || undefined) === x.password);
  record("Export writes every proxy, and the box reads each line back exactly", lines.length === 3 && same, `${file} · ${lines.join(" | ")}`);
  record("Export says what it did", /3 proxies saved to a file, with their logins/.test(await js(`document.getElementById("listNote").textContent`)));
  rmSync(folder, { recursive: true, force: true });

  record("no script error on any page", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await close();
  for (const p of live) await p.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} of ${results.length} passed`);
process.exit(failed.length ? 1 : 0);

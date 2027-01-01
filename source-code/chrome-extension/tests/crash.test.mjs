// crash.js: what a crash report holds, and that it goes once a kind a day unless switched off.
import { test } from "node:test";
import assert from "node:assert/strict";

await import("../crash.js");
const C = globalThis.HPROXY_CRASH;

test("every address, login and port is taken out of an error's words", () => {
  assert.equal(
    C.scrub("boom at 203.0.113.9:8080 with user:pw and proxy.example.com"),
    "boom at <address> with <login> and <address>",
  );
  assert.equal(C.scrub("bad line 203.0.113.9:8080:user:pass"), "bad line <address>");
  assert.equal(C.scrub("gate.example.com:8000:user-zone-a:pw failed"), "<address> failed");
  assert.equal(C.scrub("socks5://user:pw@[2001:db8::1]:1080 refused"), "<address> refused");
  assert.equal(C.scrub("no answer from (2001:db8::1), giving up"), "no answer from (<address>), giving up");
  assert.equal(C.scrub("user:pw@gate:8000"), "<address>");
  assert.equal(C.scrub("localhost:8080 refused"), "<address> refused");
  assert.equal(C.scrub("mail me at someone@example.org"), "mail me at <address>");
  assert.equal(C.scrub("https://hproxy.com/v1/app/usage answered 500"), "<address> answered 500");
  assert.equal(C.scrub("hproxy.com did not answer"), "<address> did not answer");
});

test("the words of code stay, so a report still says what broke", () => {
  for (const words of [
    "Cannot read properties of undefined (reading 'proxy')",
    "chrome.storage.local.get is not a function",
    "Error in invocation of proxy.settings.set(...)",
    "net::ERR_PROXY_CONNECTION_FAILED",
    "Object.keys called on non-object",
    "session.id is undefined",
    "node.js and v1.0.9, e.g. this",
    "at popup.js:12:5 and places.js:3",
    "Extension context invalidated.",
  ]) {
    assert.equal(C.scrub(words), words);
  }
  assert.equal(C.scrub(`Unexpected token '<', "<!DOCTYPE "... is not valid JSON`), `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`);
  assert.equal(C.scrub("x".repeat(900)).length, 500, "500 characters at most");
  assert.equal(C.scrub("a\u0000b\nc"), "a b c", "no control character goes");
  assert.equal(C.scrub(undefined), "");
});

test("the stack keeps where in our own files, and nothing else", () => {
  const stack = [
    "TypeError: x",
    "    at connectProxy (chrome-extension://mnbaebpfkhopgljijkaoogbadedkffjo/background.js:123:45)",
    "    at async Object.handler [as onMessage] (chrome-extension://mnbaebpfkhopgljijkaoogbadedkffjo/background.js:200:3)",
    "    at chrome-extension://mnbaebpfkhopgljijkaoogbadedkffjo/popup.js:10:5",
    "    at HTMLButtonElement.<anonymous> (chrome-extension://mnbaebpfkhopgljijkaoogbadedkffjo/popup.js:77:9)",
    "    at https://shop.example.com/inject.js:1:1",
    "    at new Promise (<anonymous>)",
  ].join("\n");
  assert.equal(
    C.frames(stack),
    "connectProxy@background.js:123:45\nObject.handler@background.js:200:3\npopup.js:10:5\nHTMLButtonElement.<anonymous>@popup.js:77:9",
  );
  assert.equal(C.frames(undefined), "");
});

const about = { os: "windows", version: "1.0.9", channel: "store" };

test("a report holds these fields and no others: no number for the copy, no address", () => {
  const r = C.reportOf("popup", new TypeError("cannot reach 203.0.113.9:3128"), about);
  assert.deepEqual(Object.keys(r).sort(), ["app", "channel", "message", "name", "os", "part", "stack", "version"]);
  assert.equal(r.app, "extension");
  assert.equal(r.part, "popup");
  assert.equal(r.name, "TypeError");
  assert.equal(r.message, "cannot reach <address>");
  assert.equal(C.reportOf("worker", "a plain 203.0.113.9 string", about).name, "Rejection");
  assert.equal(C.reportOf("worker", "a plain 203.0.113.9 string", about).message, "a plain <address> string");
  assert.equal(C.reportOf("worker", undefined, about).message, "(no words)");
  assert.equal(C.reportOf("worker", { message: "a thing" }, about).name, "Error");
});

/** A chrome with storage in memory, and a fetch that keeps what it was given. */
function fakeChrome({ off = false, fetchFails = false } = {}) {
  const kept = off ? { [C.OFF_KEY]: true } : {};
  const sent = [];
  globalThis.chrome = {
    storage: {
      local: {
        get: async (keys) => Object.fromEntries([keys].flat().filter((k) => k in kept).map((k) => [k, structuredClone(kept[k])])),
        set: async (o) => Object.assign(kept, structuredClone(o)),
      },
    },
    runtime: {
      getPlatformInfo: async () => ({ os: "win" }),
      getManifest: () => ({ version: "1.0.9", update_url: "https://clients2.google.com/service/update2/crx" }),
    },
  };
  globalThis.fetch = async (url, init) => {
    if (fetchFails) throw new TypeError("Failed to fetch");
    sent.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 204 };
  };
  return { kept, sent };
}

test("one report per kind a day, ten a day at most, nothing when switched off", async () => {
  const { kept, sent } = fakeChrome();
  assert.equal(await C.report("popup", new Error("one")), true);
  assert.equal(await C.report("popup", new Error("one")), false, "the same kind again today");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://hproxy.com/v1/app/crash");
  assert.deepEqual(sent[0].body, { app: "extension", part: "popup", os: "windows", version: "1.0.9", channel: "store", name: "Error", message: "one", stack: sent[0].body.stack });
  assert.equal(await C.report("worker", new Error("one")), true, "the same words in another part are another kind");

  for (let i = 0; i < 20; i++) await C.report("popup", new Error(`kind ${i}`));
  assert.equal(sent.length, 10, "ten a day at most");

  kept[C.SENT_KEY].day = "2000-01-01"; // the next day
  assert.equal(await C.report("popup", new Error("one")), true, "a new day sends again");

  const off = fakeChrome({ off: true });
  assert.equal(await C.report("popup", new Error("off")), false);
  assert.equal(off.sent.length, 0, "switched off: nothing goes");
});

test("crashes in a loop send one report, and a report that cannot go throws nothing", async () => {
  const { sent } = fakeChrome();
  await Promise.all(Array.from({ length: 25 }, () => C.report("worker", new Error("loop"))));
  assert.equal(sent.length, 1);

  fakeChrome({ fetchFails: true });
  assert.equal(await C.report("worker", new Error("offline")), false);
});

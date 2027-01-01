// account.js: the optional HProxy account (1.2.0), its pure parts.
import { test } from "node:test";
import assert from "node:assert/strict";

await import("../account.js");
const A = globalThis.HPROXY_ACCOUNT;

test("a line of our API is a proxy with its login, a colon in the password kept", () => {
  assert.deepEqual(A.lineToProxy("gate.example.hproxy.com:10000:user-session-a1:pa:ss"), {
    scheme: "http",
    host: "gate.example.hproxy.com",
    port: 10000,
    username: "user-session-a1",
    password: "pa:ss",
  });
  assert.equal(A.lineToProxy("gate.example.hproxy.com:10000"), null);
  assert.equal(A.lineToProxy("gate.example.hproxy.com:99999:u:p"), null);
  assert.equal(A.lineToProxy(""), null);
});

test("a plan's choices come from what it declares, sticky lengths within its range", () => {
  const plan = {
    generate: {
      protocols: ["http", "socks5"],
      minStickyMinutes: 1,
      maxStickyMinutes: 120,
      stickyTakesDuration: true,
      targeting: { country: true, state: true, city: true },
    },
  };
  assert.deepEqual(A.choicesOf(plan), { country: true, city: true, sticky: true, lengths: [10, 30, 60, 120], longest: 120, http: true });
  // A plan whose sticky session takes no length: sticky without a length to choose (the longest is sent).
  const keeps = { generate: { protocols: ["http"], maxStickyMinutes: 60, stickyTakesDuration: false, targeting: { country: true } } };
  assert.deepEqual(A.choicesOf(keeps), { country: true, city: false, sticky: true, lengths: [], longest: 60, http: true });
  // A short range offers only what fits.
  const short = { generate: { protocols: ["http"], minStickyMinutes: 5, maxStickyMinutes: 30, stickyTakesDuration: true, targeting: {} } };
  assert.deepEqual(A.choicesOf(short).lengths, [10, 30]);
  // No sticky at all, the way the backend really sends it (stickyTakesDuration false beside a 0).
  const none = A.choicesOf({ generate: { protocols: ["http"], maxStickyMinutes: 0, stickyTakesDuration: false, targeting: {} } });
  assert.equal(none.sticky, false);
  assert.deepEqual(none.lengths, []);
});

test("every network's geo list comes out in one shape, the gateway's token as the value", () => {
  // Countries: ISO codes only, upper case, by name.
  assert.deepEqual(
    A.geoOptions("countries", [
      { code: "us", name: "United States" },
      { code: "de", name: "Germany" },
      { code: "EU", name: "" },
      { code: "xxx", name: "Not a country" },
    ]),
    [
      { value: "EU", name: "EU" },
      { value: "DE", name: "Germany" },
      { value: "US", name: "United States" },
    ],
  );
  // Cities in the three shapes the networks send; one named twice is offered once.
  assert.deepEqual(
    A.geoOptions("cities", [{ name: "Bern" }, { name: "Los Angeles", value: "losangeles" }, { code: "springfield", name: "Springfield" }, { code: "springfield", name: "Springfield" }]),
    [
      { value: "Bern", name: "Bern" },
      { value: "losangeles", name: "Los Angeles" },
      { value: "springfield", name: "Springfield" },
    ],
  );
  assert.deepEqual(A.geoOptions("cities", null), []);
});

test("the copy in the account holds the proxy and what was written about it, never its tests", () => {
  const saved = {
    host: "198.51.100.7",
    port: "8080",
    scheme: "http",
    username: "u",
    password: "p",
    name: "Office",
    note: "",
    expires: "2026-12-01",
    country: "NL",
    addedAt: 1700000000000,
    last: { ok: true, ms: 80, at: 1, cc: "nl" },
  };
  assert.deepEqual(A.copyOf(saved), {
    host: "198.51.100.7",
    port: 8080,
    scheme: "http",
    username: "u",
    password: "p",
    name: "Office",
    expires: "2026-12-01",
    country: "NL",
    addedAt: 1700000000000,
  });
});

test("the key comes back in the address's fragment only", () => {
  assert.equal(A.keyFromRedirect("https://abc.chromiumapp.org/#key=hpx_live_123"), "hpx_live_123");
  assert.equal(A.keyFromRedirect("https://abc.chromiumapp.org/?key=hpx_live_123"), "");
  assert.equal(A.keyFromRedirect("not a url"), "");
  assert.equal(A.signInUrl("mnbaebpfkhopgljijkaoogbadedkffjo"), "https://hproxy.com/extension/connect?ext=mnbaebpfkhopgljijkaoogbadedkffjo");
});

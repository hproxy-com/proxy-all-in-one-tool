// failure.js: why a proxy failed, by its name, in the apps' words.
import { test } from "node:test";
import assert from "node:assert/strict";

await import("../failure.js");
const { TIMED_OUT, LOGIN_REFUSED, ofChrome, ofStatus, ofLoginRefusal, parts } = globalThis.HPROXY_FAILURE;

/* A refused login in the proxy's own words (2026-12-14): HProxy's gateway names an old password and when it
   changed; another proxy's reason is kept; the plain challenge says nothing more. */
test("a refused login is named by what the proxy said", () => {
  assert.equal(ofLoginRefusal("HTTP/1.1 407 Old password, changed 2026-12-14 06:51 UTC"), "Old password: changed on 2026-12-14 06:51 UTC");
  assert.deepEqual(parts(ofLoginRefusal("HTTP/1.1 407 Old password, changed 2026-12-14 06:51 UTC")), { name: "Old password", detail: "Changed on 2026-12-14 06:51 UTC" });
  assert.equal(ofLoginRefusal("HTTP/1.1 407 Proxy Authentication Required"), LOGIN_REFUSED);
  assert.equal(ofLoginRefusal("HTTP/1.0 407 "), LOGIN_REFUSED);
  assert.equal(ofLoginRefusal(""), LOGIN_REFUSED);
  assert.equal(ofLoginRefusal(undefined), LOGIN_REFUSED);
  assert.equal(ofLoginRefusal("HTTP/1.1 407 Subscription expired"), 'Login refused: the proxy said "Subscription expired"');
  assert.equal(ofLoginRefusal("HTTP/1.1 200 OK"), LOGIN_REFUSED, "no 407, nothing of it read");
  assert.equal(parts(LOGIN_REFUSED).name, "Login refused");
});

test("Chrome's codes are named", () => {
  assert.equal(ofChrome("net::ERR_CONNECTION_TIMED_OUT"), TIMED_OUT);
  assert.equal(ofChrome("net::ERR_TIMED_OUT"), TIMED_OUT);
  assert.match(ofChrome("net::ERR_PROXY_CONNECTION_FAILED"), /^Connection refused: /);
  assert.match(ofChrome("net::ERR_NAME_NOT_RESOLVED"), /^Address not found: /);
  assert.match(ofChrome("net::ERR_PROXY_AUTH_UNSUPPORTED"), /^Login refused: /);
  assert.match(ofChrome("net::ERR_TUNNEL_CONNECTION_FAILED"), /^Proxy error: /);
  assert.equal(ofChrome("net::ERR_SOCKS_CONNECTION_HOST_UNREACHABLE"), "Proxy error: host unreachable");
  assert.match(ofChrome("net::ERR_CERT_AUTHORITY_INVALID"), /^Bad certificate: /);
  assert.match(ofChrome("net::ERR_EMPTY_RESPONSE"), /^Connection closed: /);
  assert.match(ofChrome("net::ERR_INTERNET_DISCONNECTED"), /^No internet: /);
});

test("what cannot be named stays unsaid", () => {
  assert.equal(ofChrome("net::ERR_ABORTED"), null);
  assert.equal(ofChrome(""), null);
  assert.equal(ofChrome(undefined), null);
});

test("words part into the error's name and what it means", () => {
  assert.deepEqual(parts(TIMED_OUT), { name: "Timed out", detail: "The proxy did not answer" });
  assert.deepEqual(parts(ofStatus(503)), { name: "Error 503", detail: "The page answered with an error" });
  assert.deepEqual(parts("Nothing came back"), { name: "", detail: "Nothing came back" });
  assert.deepEqual(parts(null), { name: "", detail: "" });
});

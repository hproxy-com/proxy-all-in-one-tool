/* ============================================================
   A proxy of our own on 127.0.0.1, for the end-to-end run.

   Plays the parts a real customer's proxy plays, so the login path can
   be tested without anyone's account:
     - `user` + `pass` set: answers 407 until the right login arrives,
       like every paid proxy.
     - `logins` ({ user: password, ... }): a gateway with several sessions,
       one address and a login each, as HProxy's own lines are. Every
       request it lets through notes whose login it carried (stats.users),
       so a test can tell which session Chrome really used. Every site it
       carried is noted too (stats.targets), so a test can tell which proxy a
       rule really sent a site through (routes.mjs, 1.2.0).
     - `hosts` ({ name: address }): names only this proxy knows, so a test
       can reach a site of its own by a name Chrome sends through the proxy.
     - `refuse`: hosts it answers 403 for, like a proxy that blocks some
       sites while working fine for everything else.
     - `stallMs`: for this long after it starts, a tunnel it accepted is held
       without an answer and only then opened, like a new phone or home line
       that takes its time to answer the first time (the login is still asked
       for at once, as a gateway does).

   It leaves through THIS machine's own connection, so the analyzer
   rightly reports "your own address reaches sites" through it.
   ============================================================ */

import http from "node:http";
import net from "node:net";

export function startTestProxy({ user = "", pass = "", oldPass = "", logins = null, refuse = [], stallMs = 0, port = 0, hosts = {} } = {}) {
  const reach = (name) => (Object.hasOwn(hosts, name) ? hosts[name] : name);
  /* oldPass: a password `user` had before, answered the way HProxy's gateway answers one since 2026-12-14, by name in
     the 407's status line, so a test can tell the person is told so (failure.js ofLoginRefusal). */
  const OLD_PASSWORD = "Old password, changed 2026-12-14 06:51 UTC";
  const offersOld = (headers) => {
    const h = headers["proxy-authorization"];
    return !!oldPass && !!h?.startsWith("Basic ") && Buffer.from(h.slice(6), "base64").toString() === `${user}:${oldPass}`;
  };
  const reasonFor = (headers) => (offersOld(headers) ? OLD_PASSWORD : "Proxy Authentication Required");
  const wakeAt = Date.now() + stallMs;
  /* tried: every user name a request offered, right or wrong, so a test can tell a password was
     never sent where it does not belong (routes.mjs). */
  const stats = { challenges: 0, accepted: 0, refused: 0, tunnels: 0, users: [], targets: [], tried: [] };
  const accepts = logins || (user ? { [user]: pass } : null);
  /** The user of a login this proxy accepts, or null. */
  const userOf = (headers) => {
    const h = headers["proxy-authorization"];
    if (!accepts || !h?.startsWith("Basic ")) return null;
    const raw = Buffer.from(h.slice(6), "base64").toString();
    const at = raw.indexOf(":");
    const u = raw.slice(0, at);
    return at > 0 && Object.hasOwn(accepts, u) && accepts[u] === raw.slice(at + 1) ? u : null;
  };
  /* rechallenge() makes the next request get a 407 in a NEW realm even with
     the right login. Chrome keeps logins per realm and sends a cached one
     unasked, so without this a second test on the same proxy never reaches
     the extension's login handler at all. */
  let realm = "hproxy-test";
  let forceChallenge = false;
  const authorised = (headers) => {
    const offered = headers["proxy-authorization"];
    if (offered?.startsWith("Basic ")) stats.tried.push(Buffer.from(offered.slice(6), "base64").toString().split(":")[0]);
    if (accepts && forceChallenge) {
      forceChallenge = false;
      return false;
    }
    if (!accepts) return true;
    const u = userOf(headers);
    if (u) stats.users.push(u);
    return !!u;
  };
  const blocked = (host) => refuse.some((h) => host === h || host.endsWith(`.${h}`));

  const server = http.createServer((req, res) => {
    // Plain HTTP through a proxy: the request line carries the full URL.
    if (!authorised(req.headers)) {
      stats.challenges++;
      res.writeHead(407, reasonFor(req.headers), { "Proxy-Authenticate": `Basic realm="${realm}"`, "Content-Length": "0" });
      return res.end();
    }
    let url;
    try {
      url = new URL(req.url);
    } catch {
      res.writeHead(400);
      return res.end();
    }
    if (blocked(url.hostname)) {
      stats.refused++;
      res.writeHead(403, { "Content-Length": "0" });
      return res.end();
    }
    stats.accepted++;
    stats.targets.push(url.hostname);
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !/^proxy-/i.test(k)));
    const upstream = http.request(
      { host: reach(url.hostname), port: url.port || 80, path: url.pathname + url.search, method: req.method, headers },
      (up) => {
        res.writeHead(up.statusCode || 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  });

  server.on("connect", (req, socket, head) => {
    socket.on("error", () => {});
    if (!authorised(req.headers)) {
      stats.challenges++;
      socket.end(
        `HTTP/1.1 407 ${reasonFor(req.headers)}\r\nProxy-Authenticate: Basic realm="${realm}"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`,
      );
      return;
    }
    const i = req.url.lastIndexOf(":");
    const host = req.url.slice(0, i).replace(/^\[|\]$/g, "");
    const port = Number(req.url.slice(i + 1)) || 443;
    if (blocked(host)) {
      stats.refused++;
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      return;
    }
    stats.accepted++;
    stats.tunnels++;
    stats.targets.push(host);
    const open = () => {
      if (socket.destroyed) return;
      const upstream = net.connect(port, reach(host), () => {
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head && head.length) upstream.write(head);
        upstream.pipe(socket);
        socket.pipe(upstream);
      });
      upstream.on("error", () => socket.destroy());
      socket.on("close", () => upstream.destroy());
    };
    const wait = wakeAt - Date.now();
    if (wait > 0) {
      stats.held = (stats.held || 0) + 1;
      setTimeout(open, wait);
    } else open();
  });

  /* Every socket, tunnels included. Chrome keeps an HTTP/2 connection
     through a tunnel open for minutes, and server.close() alone waits for
     all of them: the first version of this run sat for ten minutes in it. */
  const sockets = new Set();
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      resolve({
        port: server.address().port,
        stats,
        rechallenge: () => {
          realm = `hproxy-test-${Date.now()}`;
          forceChallenge = true;
        },
        close: () =>
          new Promise((r) => {
            server.close(() => r());
            for (const s of sockets) s.destroy();
          }),
      });
    });
  });
}

/** A port on 127.0.0.1 that refuses connections: a dead proxy. */
export async function deadPort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

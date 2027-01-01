import { useState, type ReactNode } from "react";

/* Settings as the new frame shows it, for the design lab only: the few things most
   people ever touch, and "Show advanced settings" for the engine's controls. */

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="st-switch" data-on={on || undefined} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

function Row({ title, line, children }: { title: string; line: string; children: ReactNode }) {
  return (
    <div className="st-row">
      <div>
        <b>{title}</b>
        <small>{line}</small>
      </div>
      <div className="st-ctl">{children}</div>
    </div>
  );
}

export default function LabSettings() {
  const [start, setStart] = useState(true);
  const [reconnect, setReconnect] = useState(true);
  const [kill, setKill] = useState(true);
  const [udp, setUdp] = useState<"block" | "direct">("block");
  const [advanced, setAdvanced] = useState(false);
  const [onlyProxyApps, setOnlyProxyApps] = useState(false);
  const [share, setShare] = useState(false);

  return (
    <div className="st">
      <span className="hm-cap">Settings</span>
      <h1 className="px-title">Settings</h1>

      <section className="st-sec">
        <h2>Starting</h2>
        <Row title="Start with the computer" line="HProxy waits in the tray, out of the way.">
          <Toggle on={start} onChange={setStart} label="Start with the computer" />
        </Row>
        <Row title="Connect by itself after starting" line="Back to the last place you used, without a click.">
          <Toggle on={reconnect} onChange={setReconnect} label="Connect by itself" />
        </Row>
      </section>

      <section className="st-sec">
        <h2>Staying private</h2>
        <Row title="Kill switch" line="If the proxy stops, nothing leaves the computer with your real address.">
          <Toggle on={kill} onChange={setKill} label="Kill switch" />
        </Row>
        <Row title="Games and calls, when a proxy can't carry them" line="Their traffic (UDP) either waits, or goes out with your own address.">
          <div className="st-seg" role="radiogroup" aria-label="Games and calls">
            <button type="button" role="radio" aria-checked={udp === "block"} data-on={udp === "block" || undefined} onClick={() => setUdp("block")}>
              Block them
            </button>
            <button type="button" role="radio" aria-checked={udp === "direct"} data-on={udp === "direct" || undefined} onClick={() => setUdp("direct")}>
              Let them go direct
            </button>
          </div>
        </Row>
      </section>

      <div className="st-adv-toggle">
        <div>
          <b>Show advanced settings</b>
          <small>For people who want the engine's controls. Everything works without them.</small>
        </div>
        <Toggle on={advanced} onChange={setAdvanced} label="Show advanced settings" />
      </div>

      {advanced && (
        <section className="st-sec st-adv">
          <h2>Advanced</h2>
          <Row title="Only apps with proxy settings" line="No permission needed: browsers and apps that follow the proxy setting go through, others use your own address.">
            <Toggle on={onlyProxyApps} onChange={setOnlyProxyApps} label="Only apps with proxy settings" />
          </Row>
          <Row title="Through another proxy first" line="Reach the proxy through one of yours first, for example your own encrypted node.">
            <span className="st-pick">None</span>
          </Row>
          <Row title="Name lookups (DNS)" line="Answered on this computer and resolved at the proxy, so they never leak.">
            <span className="st-pick">At the proxy</span>
          </Row>
          <Row title="Packet size (MTU)" line="Lower it only when large downloads stall.">
            <span className="st-pick">1400</span>
          </Row>
          <Row title="Share on the network" line="Phones and TVs on this Wi-Fi use the same connection, with a login.">
            <Toggle on={share} onChange={setShare} label="Share on the network" />
          </Row>
          <Row title="Local port" line="Where apps with proxy settings find the connection.">
            <span className="st-pick">127.0.0.1:8080</span>
          </Row>
        </section>
      )}
    </div>
  );
}

import { type ReactNode } from "react";
import { formatDuration, formatRate, placeOf } from "../../lib/connect";
import { ADD_FIRST } from "../../lib/connectionView";
import type { FraudSet } from "../../lib/fraud";
import type { LeakAction, LeakRow } from "../../lib/leaks";
import { isMobile, type ConnectStatus } from "../../lib/tauri";
import { Check, Icon, InfoTip, Input, useTip } from "../ui";

/* The connection's shared parts: what the Dashboard (DashDesign.tsx) and the phone's page
   (mix/MixConnect.tsx) both draw. The props the connection hands every design, the words for
   each state, the messages, the system proxy and kill switch rows, and the privacy check. */

/** "rotating" is Next IP and "switching" is another place picked while
    connected: in both the connection stays up and only what is behind it
    changes, so both read as connected. */
export type Phase = "off" | "connecting" | "on" | "rotating" | "switching" | "leaving";

/** Connected, with the place or the exit being changed. */
const changing = (phase: Phase): boolean => phase === "rotating" || phase === "switching";

/** What the switch connects to, as the screen shows it. */
export type TargetView = {
  kind: "proxy" | "group";
  name: string;
  sub?: string;
  /** Lowercase code, for a flag where one is known. */
  cc?: string;
};

export type ConnectionCardProps = {
  phase: Phase;
  /** The fraud scores of the address you appear as, when looked up. */
  fraud?: FraudSet | null;
  /** The leak check's lines while connected (lib/leaks.ts). */
  leaks?: LeakRow[] | null;
  /** A button on a leak check line was pressed. */
  onLeakAction: (a: LeakAction) => void;
  failing: boolean;
  status: ConnectStatus | null;
  /** Bytes a second through the relay, up and down, while connected. */
  rate?: { up: number; down: number } | null;
  view: TargetView | null;
  now: number;
  busy: boolean;
  onToggle: () => void;
  /** The next of yours that works: after a failed connect, or with a proxy that stopped. */
  onNext?: () => void;
  canConnect: boolean;
  onChangeTarget: () => void;
  onRotate: () => void;
  /** Back to the group's proxy before: only while connected through a group. */
  onBack?: () => void;
  onProbe: () => void;
  onCopy: () => void;
  copied: boolean;
  error: string | null;
  /** The place connected to is past the day it expires: it is said, and it still works. */
  ended?: string | null;

  useSystem: boolean;
  setUseSystem: (v: boolean) => void;
  /** The kill switch (Settings, While connected). */
  killSwitch: boolean;
  setKillSwitch: (v: boolean) => void;
  canAutomate: boolean;
  manualWhy?: string;
  /** Where the address goes by hand when the system proxy cannot be switched
      from here (a phone's Wi-Fi settings, a Linux desktop without GNOME). */
  manualSteps?: string;
  advanced: boolean;
  setAdvanced: (v: boolean) => void;
  listen: string;
  setListen: (v: string) => void;
};

/** What the connection says, the same words wherever it is drawn: the state, the place, the
    route's two ends and the live numbers. */
export function connectionWords(p: ConnectionCardProps) {
  const { phase, failing, status, view } = p;
  const on = phase === "on";
  // A phone has no system proxy an app may switch: a VPN carries every app
  // to the relay instead (src-tauri/src/vpn.rs).
  const phone = isMobile();
  const health = status?.health ?? null;
  const stats = status?.stats ?? null;
  const source = status?.source ?? null;
  const place = health?.ok ? placeOf(health) : undefined;
  const exitCc = health?.ok ? health.country_code?.toLowerCase() : undefined;

  const label =
    phase === "off"
      ? "Not connected"
      : phase === "connecting"
        ? "Connecting"
        : phase === "switching"
          ? "Switching"
          : phase === "rotating"
            ? "Changing the exit"
            : phase === "leaving"
              ? "Disconnecting"
              : failing
                ? "Not answering"
                : "Connected";

  const headline =
    phase === "off" || phase === "leaving"
      ? "Your own address"
      : phase === "connecting" || phase === "switching"
        ? (view?.name ?? "Connecting")
        : (place ?? view?.name ?? "Connected");

  const sub: ReactNode =
    phase === "off"
      ? ""
      : phase === "leaving"
        ? "Putting things back…"
        : phase === "connecting" || phase === "switching"
          ? "Checking it works…"
          : phase === "rotating"
            ? "Getting a new IP…"
            : failing
              ? (health?.error ?? "the last checks got no answer")
              : health?.exit_ip
                ? `${health.exit_ip}${health.asn_org ? ` · ${health.asn_org}` : ""}`
                : !health
                  ? "Finding out which address sites see…"
                  : health.reflects_exit
                    ? "The exit did not say its address"
                    : "Address unknown with this check (Settings)";

  // The foot line is for a connection that is up: how programs reach it, and
  // the live speed beside the round trip. Nothing while it is off.
  const foot =
    on || changing(phase)
      ? status?.system_proxy
        ? phone
          ? "Every app (VPN)"
          : "System proxy"
        : `${status?.listen ?? "127.0.0.1"}${phone ? " in the Wi-Fi settings" : ""}`
      : "";
  const speed = on && p.rate ? `↓ ${formatRate(p.rate.down)}  ↑ ${formatRate(p.rate.up)}` : "";

  // The exit end of the route: where traffic comes out once connected,
  // otherwise where the switch will take it.
  const exitName = on && place ? (health?.city ?? place) : (view?.name ?? "Pick a place");
  const exitFlag = on && exitCc ? exitCc : view?.cc;
  const uptime = status?.started_at_ms ? formatDuration(p.now - status.started_at_ms) : "0:00";
  // The map's country: where you appear once connected, before that (and while switching) the
  // place the switch goes to when it is a country.
  const mapCc = on || phase === "rotating" ? (exitCc ?? view?.cc) : view?.cc;

  // With none of yours a press still answers: it opens Proxies, which says to add them first.
  const toggleTitle = phase === "off" ? (p.canConnect ? "Connect" : ADD_FIRST) : phase === "connecting" ? "Cancel" : "Disconnect";
  const lit = phase !== "off" && phase !== "leaving";
  // The word under the switch: what pressing it does now.
  const caption =
    phase === "off"
      ? "Connect"
      : phase === "connecting"
        ? "Connecting"
        : phase === "switching"
          ? "Switching"
          : phase === "rotating"
            ? "New IP"
            : phase === "leaving"
              ? "Disconnecting"
              : "Disconnect";

  return { on, phone, health, stats, source, place, exitCc, label, headline, sub, foot, speed, exitName, exitFlag, uptime, mapCc, toggleTitle, caption, lit };
}

export type ConnectionWords = ReturnType<typeof connectionWords>;

/** A piece of the connection: its props and its words. */
export type ConnPart = { p: ConnectionCardProps; w: ConnectionWords };

/** What the last action said: an error, or a notice from the relay. */
export function ConnMessages({ p }: { p: ConnectionCardProps }) {
  const { status } = p;
  return (
    <>
      {p.error && <p className="ux-connrow text-[13.5px] font-semibold text-danger">{p.error}</p>}
      {p.ended && <p className="ux-connrow text-[13.5px] font-semibold text-warn">{p.ended}</p>}
      {status?.notice && <p className="ux-connrow text-[13.5px] font-medium text-ink-mute">{status.notice}</p>}
    </>
  );
}

/** Set it as the system proxy, the port, and what either does. */
export function SystemProxyRow({ p, w }: ConnPart) {
  const { on, phone } = w;
  return (
    <div className="ux-connrow flex flex-col gap-2">
      {/* A phone always connects every app, through the VPN: no box to tick,
          and no port to choose either (its apps reach the relay through the
          VPN, and a taken port is swapped for a free one, connect.rs). */}
      {!phone && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <span className="flex items-center gap-1.5">
            <Check
              on={p.canAutomate ? p.useSystem : false}
              onChange={(v) => p.canAutomate && p.setUseSystem(v)}
              label="Use for the whole computer"
              disabled={!p.canAutomate}
            />
            <InfoTip label="using it for the whole computer">
              <p>Browsers and most programs go through the proxy while you are connected. Your settings are put back as they were when you disconnect.</p>
              <p>Off: only the programs you point at the local address use it.</p>
            </InfoTip>
          </span>
          {!p.advanced && (
            <button type="button" className="ux-link" onClick={() => p.setAdvanced(true)} title="Pick the local port">
              Choose the port <Icon.arrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
      {/* Only what you act on: where the address goes when it cannot be set from here. */}
      {(phone || (!p.canAutomate && p.manualWhy)) && (
        <p className="text-[13px] font-medium leading-relaxed text-ink-mute">
          {phone
            ? "Every app on this phone goes through the proxy. The first time, Android asks you to allow HProxy's VPN."
            : `Not automatic here: ${p.manualWhy}.`}
        </p>
      )}
      {/* The relay's own address, for a program with proxy settings of its own.
          On a phone every app already goes through the VPN. */}
      {on && p.status?.listen && !phone && (
        <p className="flex flex-wrap items-center gap-x-2 text-[13px] font-medium text-ink-mute">
          Local address <b className="num font-bold text-ink">{p.status.listen}</b>
          <button type="button" className="ux-link" onClick={p.onCopy} title="The local address, for a program's proxy settings">
            <Icon.copy className="h-3.5 w-3.5" /> {p.copied ? "Copied" : "Copy"}
          </button>
        </p>
      )}
      {p.advanced && !phone && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[13px] font-semibold text-ink-mute">Listen on</span>
          <Input value={p.listen} onChange={p.setListen} placeholder="127.0.0.1:8080" width="short" mono label="Listen address" />
          <span className="text-[12.5px] font-medium text-ink-mute">Empty: 127.0.0.1:8080</span>
        </div>
      )}
    </div>
  );
}

/** The kill switch, as in Settings. It covers what follows the computer's proxy setting: a program
    that ignores the setting never went through the proxy, and the words say so. */
export function KillSwitchRow({ p }: { p: ConnectionCardProps }) {
  return (
    <div className="ux-connrow flex items-center gap-1.5">
      <Check on={p.killSwitch} onChange={p.setKillSwitch} label="Kill switch" />
      <InfoTip label="the kill switch">
        <KillSwitchWords />
      </InfoTip>
    </div>
  );
}

/** What the kill switch does, in the phone page's Menu and in Settings. */
export function KillSwitchWords() {
  return (
    <>
      <p>On: if your proxy stops answering, browsers and programs wait for it. Nothing goes out on your own address.</p>
      <p>Off: they go back to your own address until it answers.</p>
      <p>It covers what follows this computer&rsquo;s proxy setting. A program that ignores that setting never goes through the proxy.</p>
    </>
  );
}

/* The privacy check, as compact as it can be: one line, a mark per way a
   site could still learn about you through the proxy
   (lib/leaks.ts), coloured by the verdict, never a filled pill. Each mark's
   bubble says what was found and what it means. Only a warning adds a line,
   with its fix where there is one: the extension for WebRTC, the time zone
   matched to the exit. All clear, the check is that one line. */
export function LeakCheck({ rows, onAction }: { rows: LeakRow[]; onAction: (a: LeakAction) => void }) {
  const warnings = rows.filter((r) => r.tone === "warn");
  return (
    <div className="ux-connrow ux-privacy">
      <div className="marks">
        <span className="title">
          Privacy
          <InfoTip label="the privacy check">What a site can still learn about you through the proxy, checked while you are connected.</InfoTip>
        </span>
        {rows.map((r) => (
          <LeakMark key={r.id} row={r} />
        ))}
      </div>
      {warnings.map((r) => (
        <p key={r.id} className="warning">
          <Icon.warning />
          <span className="headline">{r.headline}</span>
          {r.actions?.map((a) => (
            <button key={a.id} type="button" className="ux-link" onClick={() => onAction(a.id)}>
              {a.label} <Icon.arrowRight className="h-3.5 w-3.5" />
            </button>
          ))}
        </p>
      ))}
    </div>
  );
}

/** One way of the privacy check: its mark and name; what was found in its bubble. */
function LeakMark({ row }: { row: LeakRow }) {
  const tip = useTip(
    <>
      <p>
        <b>{row.label}:</b> {row.headline}
      </p>
      {row.detail && <p>{row.detail}</p>}
    </>,
  );
  return (
    <>
      <button type="button" className="mark" data-tone={row.tone} aria-label={`${row.label}: ${row.headline}`} {...tip.trigger}>
        {row.tone === "ok" ? <Icon.check /> : row.tone === "warn" ? <Icon.warning /> : <Icon.clock />}
        {row.label}
      </button>
      {tip.bubble}
    </>
  );
}

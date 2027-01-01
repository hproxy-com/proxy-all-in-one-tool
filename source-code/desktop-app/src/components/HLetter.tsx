import { LOGO, LOGO_LIGHT } from "./logo.generated";

/**
 * The real HProxy letterform, the same paths the website's logo draws.
 *
 * Three paths on a 22x26 grid: a left stem with a rounded shoulder, a straight
 * right stem, and the ribbon that sweeps between them. The letterform never
 * changes; only the fill does.
 *
 * ⚠️ This app previously drew its own mark: a blue rounded square with a
 * capital H typed inside it. That is not the logo. It is a made-up tile that
 * happens to contain the right letter, and it appeared in the title bar of
 * every window. The real mark is a specific letterform, and the wordmark is
 * built so that this letterform IS the H of "HProxy" rather than sitting beside
 * it. Improvising a logo is the one thing no component is allowed to do.
 *
 * `gid` must be unique per instance when the gradient fill is used, because SVG
 * gradient ids are document-global: two lockups sharing an id means the second
 * references the first one's gradient, which looks fine right up until the
 * first is conditionally removed.
 */

export type HLetterProps = {
  className?: string;
  /** `blue` paints the logo's gradient; `current` inherits text colour. */
  fill?: "blue" | "current";
  gid?: string;
};

/** The H's blue, from the top left to the bottom right of its own 22 x 26 box. */
export function LogoGradient({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="22" y2="26" gradientUnits="userSpaceOnUse">
        {LOGO_LIGHT.h.map((c, i) => (
          <stop key={c} offset={i / 2} style={{ stopColor: `var(--logo-${i + 1}, ${c})` }} />
        ))}
      </linearGradient>
    </defs>
  );
}

export default function HLetter({ className = "", fill = "current", gid = "hx" }: HLetterProps) {
  return (
    <svg viewBox="0 0 22 26" fill="none" className={className} aria-hidden="true">
      {fill === "blue" && <LogoGradient id={`${gid}-a`} />}
      <path d={LOGO.hPath} fill={fill === "blue" ? `url(#${gid}-a)` : "currentColor"} />
    </svg>
  );
}

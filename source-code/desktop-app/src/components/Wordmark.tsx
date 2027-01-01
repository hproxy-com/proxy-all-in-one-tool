import { useId } from "react";
import { LogoGradient } from "./HLetter";
import { LOGO, LOGO_LIGHT } from "./logo.generated";

const em = (units: number) => `${units / 1000}em`;

/**
 * The HProxy logo, the same drawing the website, the mails and the extension show (logo.generated.ts): the blue H, then "Proxy." with its
 * dot in ink; on a dark ground the H is one step brighter and the word white (`--logo-*`, globals.css). `light`, on a blue surface: all of
 * it takes the colour of the words round it. It is as large as the font size it stands in and stands on the text's line.
 */
export default function Wordmark({ className = "", light = false }: { className?: string; light?: boolean }) {
  // Each logo on the page names its own gradient.
  const id = `wm${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <span translate="no" className={`inline-block whitespace-nowrap ${className}`}>
      <svg
        viewBox={`0 0 ${LOGO.w} ${LOGO.base}`}
        role="img"
        aria-label="HProxy"
        style={{ display: "inline-block", verticalAlign: "baseline", overflow: "visible", width: em(LOGO.w), height: em(LOGO.base) }}
      >
        {light ? null : <LogoGradient id={id} />}
        <path transform={`scale(${LOGO.hScale})`} d={LOGO.hPath} fill={light ? "currentColor" : `url(#${id})`} />
        <path d={LOGO.word} style={{ fill: light ? "currentColor" : `var(--logo-word, ${LOGO_LIGHT.word})` }} />
      </svg>
    </span>
  );
}

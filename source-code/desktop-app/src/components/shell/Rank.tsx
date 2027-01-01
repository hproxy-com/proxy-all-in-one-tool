import { Icon } from "../ui/Icon";

/* A proxy's rank: how close it comes to an actual VPN, measured by the checker.
   Three things make a VPN: every app goes through (games and calls use UDP), the way
   to the proxy is encrypted, and nothing leaks. Four small squares and a word, never
   a pill (styles/shell.css, .rk). */

export type RankLevel = 0 | 1 | 2 | 3 | 4;

export const RANK_WORD: Record<RankLevel, string> = {
  4: "Full VPN",
  3: "Every app + games and calls",
  2: "Every app",
  1: "Web",
  0: "Reveals you",
};

/** One line on what the rank means for the person, shown where there is room. */
export const RANK_LINE: Record<RankLevel, string> = {
  4: "Every app, games and calls, encrypted on the way.",
  3: "Every app, games and calls too, but not encrypted on the way.",
  2: "Every app's normal connections. Games' and calls' UDP traffic can't go through this proxy.",
  1: "Browsers and apps on web ports. The login and the sites you visit can be seen on the way.",
  0: "This proxy passes your real IP along to the sites you visit.",
};

export default function Rank({ level, words = true }: { level: RankLevel; words?: boolean }) {
  return (
    <span className="rk" data-level={level} title={RANK_LINE[level]}>
      {level === 0 ? (
        <Icon.warning className="rk-warn" />
      ) : (
        <span className="rk-sq" aria-hidden>
          {[1, 2, 3, 4].map((n) => (
            <i key={n} data-on={n <= level || undefined} />
          ))}
        </span>
      )}
      {words && <span className="rk-word">{RANK_WORD[level]}</span>}
    </span>
  );
}

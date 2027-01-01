#!/usr/bin/env node
/* What must not go into the public repository (AGENTS.md: no people in the code, no private places, no suppliers, no
   competitors by name). Every file of this repository goes into the public repository's source-code/ with each release,
   the code and its comments, the docs and the tests alike. This reads every file git keeps under the repository (the
   folder above this app) and stops the build at a person named or quoted, a place on a maintainer's machine, a sister
   business, a rival by name, or words only a quote holds, with the file and the line. `npm run build` runs it, and the
   release build runs that. node scripts/check-public.mjs */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const self = path.relative(root, fileURLToPath(import.meta.url)).replaceAll("\\", "/");

const RULES = [
  ["a person named", /\bbillal\b|ainaoui/i],
  [
    "a person's pick or words",
    /\bhis (word|words|pick|picks|changes|call|look|rule|eye|voice)\b|\bhis \d{4}-\d{2}-\d{2}\b|\bhe (said|says|wants|wanted|asked|picked|chose|likes)\b/i,
  ],
  ["a place on a maintainer's machine", /\b[A-Z]:[\\/](dev|Billal|ClaudeHome)|C:[\\/]Users[\\/]Hproxy\b|dev_0_claude_tools|\.secrets[\\/]|\bdocs[\\/]plan-\d{4}/i],
  ["a sister business", /\blovarel\b|obsidian[ -]?ug\b|\bhclout\b|\bpaysfair\b/i],
  [
    "a rival by name",
    /foxyproxy|zeroomega|switchyomega|proxifier|proxyscrape|oxylabs|bright ?data|smartproxy|iproyal|\bwebshare\b|\bsoax\b|netnut|decodo|geonode|packetstream|proxy-?seller|infatica|rayobyte|proxyempire/i,
  ],
  ["words only a quote holds", /\bbrother\b|\bwanna\b|\bgonna\b|\bfuck|\bhomie\b/i],
];

/* Files that hold no words: pictures, fonts, archives, lock files and the map's data. */
const SKIP =
  /\.(png|jpe?g|gif|webp|ico|icns|svg|woff2?|ttf|otf|mp4|webm|gz|zip|lock|keystore|jks|der|p12|aab|apk|msix)$|(^|\/)(package-lock\.json|Cargo\.lock|pnpm-lock\.yaml)$|world-(land|borders)\.json$|worldDots(Fine)?\.ts$/i;

let files;
try {
  files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 })
    .split("\0")
    .filter(Boolean);
} catch {
  console.log("check-public: no git here, nothing read");
  process.exit(0);
}

const found = [];
for (const file of files) {
  if (file === self || SKIP.test(file)) continue;
  let text;
  try {
    text = readFileSync(path.join(root, file), "utf8");
  } catch {
    continue;
  }
  if (text.includes("\0")) continue;
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [what, rule] of RULES) if (rule.test(line)) found.push(`${file}:${i + 1}: ${what}: ${line.trim().slice(0, 120)}`);
  });
}

if (found.length) {
  console.error(`check-public: ${found.length} line(s) must not go into the public repository (AGENTS.md):`);
  for (const line of found.slice(0, 40)) console.error(`  ${line}`);
  if (found.length > 40) console.error(`  and ${found.length - 40} more`);
  process.exit(1);
}
console.log(`check-public: ok (${files.length} files read: no person, no private place, no sister business, no rival by name).`);

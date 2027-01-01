/* BROWSER PREVIEW ONLY. What detecting each sample proxy would show, for the design round. The app
   does not detect a proxy's kind and network yet: these are the preview's sample words for its five
   working sample proxies (lib/previewPlaces.ts, SAMPLE_PROXIES), the way a finished detection would
   word them. Loaded only by the round (Destinations.tsx, useDetect), never by the installed app. */

export type Detected = { kind: string; network: string; proto: string };

const SAMPLE: Record<string, Detected> = {
  "203.0.113.50:1080": { kind: "Residential", network: "Deutsche Telekom", proto: "SOCKS5" },
  "198.51.100.61:8080": { kind: "Residential", network: "BT", proto: "HTTP" },
  "203.0.113.91:8000": { kind: "Mobile", network: "Orange", proto: "HTTP" },
  "192.0.2.140:3128": { kind: "Datacenter", network: "DigitalOcean", proto: "HTTP" },
  "198.51.100.200:8080": { kind: "ISP", network: "NTT", proto: "SOCKS5" },
};

export const detectedOf = (address: string): Detected | null => SAMPLE[address] ?? null;

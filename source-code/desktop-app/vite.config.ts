import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

/** The design rounds' switcher (public/designs/, the toolbox's design/version-switcher/) is for the browser
    preview only: a build of the app drops the folder, so no release carries it. */
const dropDesignRounds = {
  name: "drop-design-rounds",
  apply: "build" as const,
  closeBundle() {
    rmSync(fileURLToPath(new URL("./dist/designs", import.meta.url)), { recursive: true, force: true });
  },
};

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), tailwindcss(), dropDesignRounds],

  // Flags stay files of their own, each fetched when one shows. Inlined into the stylesheet they
  // were 421 kB of its 569 kB, every country's picture parsed at every start for the few on screen
  // (measured 2026-10-23).
  build: {
    assetsInlineLimit: (file: string) => (file.includes("flag-icons") ? false : undefined),
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));

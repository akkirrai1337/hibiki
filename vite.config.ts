import { fileURLToPath, URL } from "node:url";
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import electron from "vite-plugin-electron/simple";
import { TanStackRouterVite } from "@tanstack/router-plugin/vite";
import { buildSecret } from "./scripts/buildSecret";

const root = fileURLToPath(new URL(".", import.meta.url));
// AniList's client id (core/tracking/anilist.ts), from wherever the Kotlin app's build finds its own
// (see scripts/buildSecret.ts). Not a secret - it is in every sign-in URL - but it belongs to
// whoever registered it, so it stays out of the repository.
const anilistClientId = buildSecret("ANILIST_CLIENT_ID", root);
// Shikimori's and MyAnimeList's OAuth clients, from the same places. A desktop or phone app cannot
// keep a client secret from its own users; it stays out of the repository all the same.
const trackerClients = {
  __SHIKIMORI_CLIENT_ID__: JSON.stringify(buildSecret("SHIKIMORI_CLIENT_ID", root)),
  __SHIKIMORI_CLIENT_SECRET__: JSON.stringify(buildSecret("SHIKIMORI_CLIENT_SECRET", root)),
  __MAL_CLIENT_ID__: JSON.stringify(buildSecret("MAL_CLIENT_ID", root)),
  __MAL_CLIENT_SECRET__: JSON.stringify(buildSecret("MAL_CLIENT_SECRET", root)),
};

export default defineConfig({
  root: "src/renderer",
  server: {
    // On Windows, Node resolves "localhost" to ::1 first, so the dev server would bind IPv6-only -
    // while Electron's Chromium connects to localhost over IPv4 and gets ERR_CONNECTION_REFUSED.
    // Binding 127.0.0.1 explicitly keeps the two on the same address.
    host: "127.0.0.1",
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src/renderer/src", import.meta.url)),
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
    },
  },
  plugins: [
    TanStackRouterVite({
      routesDirectory: "src/routes",
      generatedRouteTree: "src/routeTree.gen.ts",
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(),
    electron({
      main: {
        entry: {
          index: path.join(root, "src/main/index.ts"),
          // mpv's own process (main/mpv/player.ts starts it).
          mpvHost: path.join(root, "src/main/mpv/host.ts"),
        },
        // vite-plugin-electron 1.x starts Electron in Vite's root (src/renderer); the app is the
        // project folder, where package.json's "main" points at the built main process.
        onstart: ({ startup }) => { void startup([".", "--no-sandbox"], { cwd: root }); },
        vite: {
          define: { __ANILIST_CLIENT_ID__: JSON.stringify(anilistClientId), ...trackerClients },
          resolve: {
            alias: {
              "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
            },
          },
          build: {
            outDir: path.join(root, "dist-electron/main"),
            rolldownOptions: {
              external: (id) =>
                id === "electron" ||
                id === "better-sqlite3" ||
                id === "undici" ||
                id === "sync-fetch" ||
                // Loaded on demand by jsoupShim. JSON-only sources should not parse Cheerio's
                // whole dependency tree merely because the compatibility global exists.
                id === "cheerio" ||
                id.startsWith("cheerio/") ||
                // ws's own optional-native-addon acceleration (used by @xhayper/discord-rpc's
                // websocket transport option) - neither is installed (ws falls back to a pure-JS
                // path at runtime when they're missing, which is fine), but Rollup tries to
                // eagerly resolve the import at bundle time and fails outright since they're not
                // in node_modules at all, crashing the whole app before it even loads.
                id === "bufferutil" ||
                id === "utf-8-validate" ||
                id.startsWith("node:"),
            },
          },
        },
      },
      preload: {
        input: path.join(root, "src/preload/index.ts"),
        vite: {
          resolve: {
            alias: {
              "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
            },
          },
          build: {
            outDir: path.join(root, "dist-electron/preload"),
          },
        },
      },
      renderer: {},
    }),
  ],
  // The Anime4K worker (features/player/upscaleWorker.ts) loads its library with a dynamic import,
  // which only an ES-module worker can split out.
  worker: { format: "es" },
  build: {
    outDir: path.join(root, "dist"),
    emptyOutDir: true,
  },
});

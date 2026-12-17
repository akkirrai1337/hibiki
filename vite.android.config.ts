// The Android build: the same renderer as desktop, bundled for a Capacitor WebView. Instead of the
// Electron preload, android-entry.ts brings core up in-process (src/platform/android/bootstrap.ts).
// The extension worker reuses desktop's own sandbox globals (src/main/extensions/globals.ts); the
// two Node built-ins they touch are swapped for browser shims here.
import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { TanStackRouterVite } from "@tanstack/router-plugin/vite";
import { buildSecret } from "./scripts/buildSecret";

const root = fileURLToPath(new URL(".", import.meta.url));
const shim = (name: string) => path.join(root, `src/platform/android/shims/${name}.ts`);
// See vite.config.ts.
const anilistClientId = buildSecret("ANILIST_CLIENT_ID", root);
// Shikimori's and MyAnimeList's OAuth clients, from the same places. A desktop or phone app cannot
// keep a client secret from its own users; it stays out of the repository all the same.
const trackerClients = {
  __SHIKIMORI_CLIENT_ID__: JSON.stringify(buildSecret("SHIKIMORI_CLIENT_ID", root)),
  __SHIKIMORI_CLIENT_SECRET__: JSON.stringify(buildSecret("SHIKIMORI_CLIENT_SECRET", root)),
  __MAL_CLIENT_ID__: JSON.stringify(buildSecret("MAL_CLIENT_ID", root)),
  __MAL_CLIENT_SECRET__: JSON.stringify(buildSecret("MAL_CLIENT_SECRET", root)),
};
const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf-8")) as { version: string };

const androidEntry: Plugin = {
  name: "hibiki-android-entry",
  // "pre": before Vite turns the module script into a hashed asset reference.
  transformIndexHtml: {
    order: "pre",
    handler: (html) => {
      const swaps: Array<[string, string]> = [
        ['<script type="module" src="/src/main.tsx"></script>', '<script type="module" src="/android-entry.ts"></script>'],
        // The page runs edge to edge and pads itself by env(safe-area-inset-*) (globals.css).
        ['<meta name="viewport" content="width=device-width, initial-scale=1.0" />', '<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />'],
        // `mobile:` utilities (the variant in styles/globals.css) and the mobile layout key off this class, present
        // from the first paint so nothing lays out the desktop way first.
        ['<html lang="ru">', '<html lang="ru" class="mobile">'],
      ];
      for (const [from, to] of swaps) {
        if (!html.includes(from)) throw new Error(`index.html no longer contains ${from} - update vite.android.config.ts`);
        html = html.replace(from, to);
      }
      // MainActivity provides the splash. Skip its desktop SVG, animations and preview API.
      return html.replace(/<!-- desktop-only:start -->[\s\S]*?<!-- desktop-only:end -->/g, "");
    },
  },
};

const aliases = {
  "@": path.join(root, "src/renderer/src"),
  "@shared": path.join(root, "src/shared"),
  "node:module": shim("module"),
  "node:zlib": shim("zlib"),
};

export default defineConfig({
  root: "src/renderer",
  define: { __APP_VERSION__: JSON.stringify(version), __ANILIST_CLIENT_ID__: JSON.stringify(anilistClientId), ...trackerClients },
  resolve: { alias: aliases },
  plugins: [
    TanStackRouterVite({
      routesDirectory: "src/routes",
      generatedRouteTree: "src/routeTree.gen.ts",
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(),
    androidEntry,
    {
      name: "hibiki-preload-renderer",
      apply: "build",
      transformIndexHtml(_html, { bundle }) {
        // Let WebView fetch and parse React while native storage opens. Evaluation
        // still waits for window.hibiki in android-entry.ts.
        const main = Object.values(bundle ?? {}).find(chunk =>
          chunk.type === "chunk" && chunk.moduleIds.some(id => id.endsWith("/src/renderer/src/main.tsx")));
        if (!main) throw new Error("Android renderer entry chunk missing");
        return [{ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: "/" + main.fileName }, injectTo: "head" }];
      },
    },
  ],
  worker: { format: "es", plugins: () => [] },
  build: {
    outDir: path.join(root, "dist-android"),
    emptyOutDir: true,
    target: "es2022",
  },
});

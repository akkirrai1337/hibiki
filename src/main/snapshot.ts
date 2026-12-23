import path from "node:path";
import fs from "node:fs";
import { app, type BrowserWindow } from "electron";

/**
 * Screenshots of the app for checking a UI change without anyone at the screen (scripts/snapshot.mjs).
 *
 * Dev only: with HIBIKI_SNAPSHOT pointing at a plan file and the renderer served by Vite, the main
 * window opens invisible (transparent, off the taskbar), the plan's steps run against it (wait, run
 * a line of JS, hover an element, take a shot) and the app quits. Without that variable nothing here does anything.
 */
export interface SnapshotStep {
  /** Milliseconds to wait before the rest of the step. */
  wait?: number;
  /** A line of JS run in the page, e.g. a click on a nav link or a scroll. A value it gives back goes into the report. */
  js?: string;
  /** Moves the mouse onto the centre of the first fully visible element matching this selector (for :hover). */
  hover?: string;
  /** Saves a PNG of the window under this name. */
  shot?: string;
}

export interface SnapshotPlan {
  /** Where the PNGs go, relative to the plan file. */
  outDir: string;
  width?: number;
  height?: number;
  /** The phone layout, as the Android build marks it (<html class="mobile">), in this Electron window - for
   * looking at layout only: the data still comes through the desktop's bridge. */
  mobile?: boolean;
  /** Runs on the real data folder instead of a copy: for a check that needs a hibiki:// link from the
   * browser to reach it (a tracker's sign-in) - the OS hands it to the instance holding the real
   * folder's lock. Writes to the real database: keep such plans to what may land there. */
  realProfile?: boolean;
  /** Renders off screen: shots still come when the display is off or locked, which makes the ordinary
   * capture fail ("display surface not available", UnknownVizError). Software-drawn, so blur and GPU
   * effects can differ slightly from the real window. */
  offscreen?: boolean;
  steps: SnapshotStep[];
}

export function readSnapshotPlan(): (SnapshotPlan & { planPath: string }) | null {
  const planPath = process.env.HIBIKI_SNAPSHOT;
  if (!planPath || !process.env.VITE_DEV_SERVER_URL) return null;
  const plan = JSON.parse(fs.readFileSync(planPath, "utf8")) as SnapshotPlan;
  return { ...plan, planPath };
}

/**
 * In a snapshot run, points userData at a throwaway copy of the real one (caches left out), before the
 * single-instance lock is taken. The lock is per data folder, so the shots can be taken while the
 * normal dev app is open, and the run never writes to the real database. Call before anything reads userData.
 */
export function switchToSnapshotProfile(): void {
  // Dev only: HIBIKI_DEV_PROFILE=<folder> runs `npm run dev` on that data folder instead of the real
  // one - an empty folder is a first launch (the onboarding), without touching the real profile.
  if (process.env.HIBIKI_DEV_PROFILE && process.env.VITE_DEV_SERVER_URL) {
    app.setPath("userData", path.resolve(process.env.HIBIKI_DEV_PROFILE));
    return;
  }
  if (!process.env.HIBIKI_SNAPSHOT || !process.env.VITE_DEV_SERVER_URL) return;
  if (readSnapshotPlan()?.realProfile) return;
  const real = app.getPath("userData");
  const copy = path.resolve(path.dirname(process.env.HIBIKI_SNAPSHOT), "../../.tmp/snapshot-profile");
  const skip = new Set(["Cache", "Code Cache", "GPUCache", "DawnGraphiteCache", "DawnWebGPUCache", "blob_storage", "Shared Dictionary", "logs", "LOCK", "lockfile", "SingletonLock"]);
  fs.rmSync(copy, { recursive: true, force: true });
  const copyDir = (from: string, to: string) => {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const src = path.join(from, entry.name);
      const dst = path.join(to, entry.name);
      // A file the running app holds open (a LevelDB log, say) may refuse to be read; the shot can do without it.
      try { if (entry.isDirectory()) copyDir(src, dst); else fs.copyFileSync(src, dst); } catch { /* skipped */ }
    }
  };
  if (fs.existsSync(real)) copyDir(real, copy);
  app.setPath("userData", copy);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function runSnapshotPlan(win: BrowserWindow, plan: SnapshotPlan & { planPath: string }): void {
  const outDir = path.resolve(path.dirname(plan.planPath), plan.outDir);
  fs.mkdirSync(outDir, { recursive: true });
  const report: string[] = [];
  // Before any of the page's own scripts: isMobile is read once, when lib/mobile is first imported. The
  // script is registered over the DevTools protocol, which may answer after the first load has begun, so
  // that load is thrown away and the run starts from a reload.
  const mobileReady = plan.mobile ? (async () => {
    win.webContents.debugger.attach("1.3");
    await win.webContents.debugger.sendCommand("Page.enable");
    await win.webContents.debugger.sendCommand("Page.addScriptToEvaluateOnNewDocument", {
      source: "(() => { const mark = () => { if (!document.documentElement) return false; document.documentElement.classList.add('mobile'); return true; }; if (!mark()) new MutationObserver((_, observer) => { if (mark()) observer.disconnect(); }).observe(document, { childList: true }); })();",
    });
  })() : Promise.resolve();
  const start = async () => {
    await mobileReady;
    if (plan.mobile && !(await win.webContents.executeJavaScript("document.documentElement.classList.contains('mobile')"))) {
      win.webContents.once("did-finish-load", () => void run());
      win.webContents.reload();
      return;
    }
    await run();
  };
  const run = async () => {
    try {
      for (const step of plan.steps) {
        if (step.wait) await sleep(step.wait);
        if (step.js) {
          const result: unknown = await win.webContents.executeJavaScript(step.js, true);
          if (result !== undefined && result !== null) report.push(`js: ${typeof result === "string" ? result : JSON.stringify(result)}`);
        }
        if (step.hover) {
          const rect = await win.webContents.executeJavaScript(
            `(() => { const el = [...document.querySelectorAll(${JSON.stringify(step.hover)})].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight; }); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
          ) as { x: number; y: number } | null;
          if (rect) {
            win.webContents.sendInputEvent({ type: "mouseMove", x: rect.x, y: rect.y });
            await sleep(400);
          } else {
            report.push(`hover: nothing matches ${step.hover}`);
          }
        }
        if (step.shot) {
          const image = await win.webContents.capturePage();
          const file = path.join(outDir, `${step.shot}.png`);
          fs.writeFileSync(file, image.toPNG());
          report.push(`shot: ${file}`);
        }
      }
    } catch (error) {
      report.push(`error: ${error instanceof Error ? error.message : String(error)}`);
    }
    fs.writeFileSync(path.join(outDir, ".done"), report.join("\n"));
    app.exit(0);
  };
  win.webContents.once("did-finish-load", () => void start());
}

// Unattended screenshots of the dev app: `npm run snapshot [plan.json]`.
//
// Starts the dev server (which launches Electron) with HIBIKI_SNAPSHOT pointing at the plan. The
// main process (src/main/snapshot.ts) opens its window hidden, runs the plan's steps, writes the PNGs
// and quits; this script then stops the dev server and prints where the shots went.
// Nothing shows on screen. Runs on a copy of the app's data folder (.tmp/snapshot-profile), so it
// works while the normal dev app is open and never touches its database.
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const planPath = path.resolve(process.argv[2] ?? path.join(root, "scripts/snapshots/home.json"));
const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));
const outDir = path.resolve(path.dirname(planPath), plan.outDir);
const doneFile = path.join(outDir, ".done");
fs.rmSync(doneFile, { force: true });

const TIMEOUT_MS = Number(process.env.SNAPSHOT_TIMEOUT_MS) || 180_000;
const dev = spawn("npx vite", {
  cwd: root,
  shell: true,
  env: { ...process.env, HIBIKI_SNAPSHOT: planPath },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
dev.stdout.on("data", (chunk) => { log += chunk; });
dev.stderr.on("data", (chunk) => { log += chunk; });

function stop(code) {
  try {
    if (process.platform === "win32") execSync(`taskkill /pid ${dev.pid} /T /F`, { stdio: "ignore" });
    else dev.kill("SIGTERM");
  } catch { /* already gone */ }
  process.exit(code);
}

const started = Date.now();
const timer = setInterval(() => {
  if (fs.existsSync(doneFile)) {
    clearInterval(timer);
    console.log(fs.readFileSync(doneFile, "utf8"));
    stop(0);
  } else if (Date.now() - started > TIMEOUT_MS) {
    clearInterval(timer);
    console.error(`No shots after ${TIMEOUT_MS / 1000}s. Dev server output:\n${log.slice(-4000)}`);
    stop(1);
  }
}, 500);
dev.on("exit", () => {
  if (!fs.existsSync(doneFile)) {
    clearInterval(timer);
    console.error(`Dev server exited before the shots were taken:\n${log.slice(-4000)}`);
    process.exit(1);
  }
});

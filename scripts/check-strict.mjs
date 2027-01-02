import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

// Keep old diagnostics tied to their source lines, so moving code is harmless
// and a fix cannot pay for a different error elsewhere in the same file.
const baseline = new URL("./strict-baseline.json", import.meta.url);
const previous = JSON.parse(readFileSync(baseline, "utf8"));
const current = {};
const files = new Map();
let errors = 0;

function check(file, line, code, message) {
  file = file.replaceAll("\\", "/");
  if (!files.has(file)) files.set(file, readFileSync(file, "utf8").split(/\r?\n/));
  const source = files.get(file)[line - 1].trim();
  const key = file + " " + code;
  const hash = createHash("sha256").update(source).digest("hex").slice(0, 16);
  (current[key] ??= []).push(hash);
  const index = previous[key]?.indexOf(hash) ?? -1;
  if (index >= 0) previous[key].splice(index, 1);
  else {
    console.error(file + ":" + line + " " + code + " " + message);
    errors++;
  }
}

function run(bin, args) {
  const { status, stdout, error } = spawnSync(process.execPath, ["node_modules/" + bin, ...args], {
    encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"],
  });
  if (error) throw error;
  if (status !== 0 && status !== 1) throw new Error(bin + " failed: " + stdout);
  if (status && !stdout.trim()) throw new Error(bin + " failed without diagnostics");
  return stdout;
}

for (const project of ["node", "web"]) {
  const output = run("typescript/bin/tsc", ["-p", "tsconfig." + project + ".json", "--noEmit",
    "--tsBuildInfoFile", "node_modules/.cache/strict-" + project + ".tsbuildinfo",
    "--pretty", "false", "--noUncheckedIndexedAccess", "--exactOptionalPropertyTypes"]);
  for (const diagnostic of output.split(/\r?\n/)) {
    if (!diagnostic.trim() || /^\s/.test(diagnostic)) continue;
    const match = /^(.+)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(diagnostic);
    if (!match) throw new Error(diagnostic);
    check(...match.slice(1));
  }
}

const report = JSON.parse(run("oxlint/bin/oxlint", ["--type-aware", "--format", "json"]));
for (const d of report.diagnostics) {
  if (d.severity === "error") check(d.filename, d.labels[0].span.line, d.code, d.message);
}

const known = Object.values(current).flat().length - errors;
console.log("Strict checks: " + errors + " new, " + known + " known diagnostics.");
if (errors) process.exitCode = 1;
else if (process.argv.includes("--prune")) {
  for (const hashes of Object.values(current)) hashes.sort();
  const rows = Object.keys(current).sort().map(key => "  " + JSON.stringify(key) + ": " + JSON.stringify(current[key]));
  writeFileSync(baseline, "{\n" + rows.join(",\n") + "\n}\n");
}

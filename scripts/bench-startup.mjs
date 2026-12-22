// Startup budget check (0.3.0, fx-inspired): `spectre --version` must stay
// fast. Measures the median of N runs of the BUILT CLI and fails over budget.
// Budget is Node-realistic (fx's 2ms is a native binary); the point is that
// regressions fail CI, not the absolute number. Override with
// SPECTRE_STARTUP_BUDGET_MS.
import { spawnSync } from "child_process";
import * as path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "packages", "cli", "dist", "index.js");
const RUNS = 9;
const budget = Number(process.env.SPECTRE_STARTUP_BUDGET_MS ?? 250);

const times = [];
for (let i = 0; i < RUNS; i++) {
  const t0 = performance.now();
  const r = spawnSync(process.execPath, [cli, "--version"], { encoding: "utf8" });
  if (r.status !== 0) {
    console.error("bench-startup: `spectre --version` failed:", r.stderr || r.stdout);
    process.exit(2);
  }
  times.push(performance.now() - t0);
}
times.sort((a, b) => a - b);
const median = times[Math.floor(times.length / 2)];
console.log(`spectre --version startup: median ${median.toFixed(0)}ms over ${RUNS} runs (budget ${budget}ms)`);
if (median > budget) {
  console.error(`FAIL: startup median ${median.toFixed(0)}ms exceeds budget ${budget}ms`);
  process.exit(1);
}
console.log("PASS");

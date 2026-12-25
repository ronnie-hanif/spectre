#!/usr/bin/env node
// Spectre rule eval — the test that actually matters (spec §7 rule-authoring law):
//   (a) every rule fires on its vulnerable fixture   (recall)
//   (b) zero findings on the clean corpus            (precision)
//
// Fixtures live in eval/fixtures/{vuln,clean}. Vulnerable fixtures declare the
// rule IDs they must trigger on their first line:
//   // EXPECT: spectre.some-rule, spectre.other-rule
// Clean fixtures must produce ZERO findings.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RULES = path.join(HERE, "..", "rules");
const FIXTURES = path.join(HERE, "fixtures");

const normalize = (checkId) =>
  checkId.includes("spectre.") ? checkId.slice(checkId.indexOf("spectre.")) : checkId;

// One semgrep run over the whole fixtures tree, results grouped by file.
// (Was: one spawn per fixture — 29 spawns × ~3 s of Python/semgrep startup
// each. Same rules, same files, same verdicts; only the batching changed.)
function runSemgrepAll() {
  // spawnSync (not execFileSync): semgrep exits non-zero on rule errors while
  // still writing the JSON report — we want to inspect that JSON, not throw.
  const proc = spawnSync(
    "semgrep",
    ["--config", RULES, FIXTURES, "--quiet", "--json", "--no-git-ignore"],
    { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 }
  );
  const out = proc.stdout ?? "";
  if (!out.trim()) {
    throw new Error(`semgrep produced no output for the fixtures tree: ${proc.stderr?.slice(0, 300)}`);
  }
  const parsed = JSON.parse(out);
  if (parsed.errors?.length) {
    const msgs = parsed.errors.map((e) => e.message ?? e.long_msg).join("\n  ");
    throw new Error(`semgrep reported errors (broken rules?):\n  ${msgs}`);
  }
  const byFile = new Map(); // absolute path -> results[]
  for (const r of parsed.results ?? []) {
    const key = path.resolve(r.path);
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key).push(r);
  }
  return byFile;
}

function resultsFor(byFile, file) {
  if (path.extname(file) === ".sql") return { ids: new Set(), raw: [] };
  const raw = byFile.get(path.resolve(file)) ?? [];
  const ids = new Set(raw.map((r) => normalize(r.check_id)));
  return { ids, raw };
}

function expectedOf(file) {
  const head = fs.readFileSync(file, "utf-8").split("\n").slice(0, 3).join("\n");
  const m = head.match(/\/\/\s*EXPECT:\s*(.+)/);
  if (!m) throw new Error(`${path.basename(file)} is missing its "// EXPECT:" header`);
  return m[1].split(",").map((s) => s.trim()).filter(Boolean);
}

const vulnFiles = fs.readdirSync(path.join(FIXTURES, "vuln"))
  .filter((f) => /\.(ts|tsx)$/.test(f))
  .sort();
const cleanFiles = fs.readdirSync(path.join(FIXTURES, "clean"))
  .filter((f) => /\.(ts|tsx)$/.test(f))
  .sort();

const ruleHits = new Map(); // ruleId -> count of fixtures it fired in
let failures = 0;
const allResults = runSemgrepAll();

console.log("── Spectre rule eval ──────────────────────────────");
console.log("RECALL (vulnerable fixtures)");
for (const file of vulnFiles) {
  const full = path.join(FIXTURES, "vuln", file);
  const expected = expectedOf(full);
  const { ids } = resultsFor(allResults, full);
  for (const id of ids) ruleHits.set(id, (ruleHits.get(id) ?? 0) + 1);
  const missing = expected.filter((e) => !ids.has(e));
  if (missing.length === 0) {
    console.log(`  ✓ ${file}  →  ${expected.join(", ")}`);
  } else {
    failures += missing.length;
    console.log(`  ✗ ${file}  missing: ${missing.join(", ")}${ids.size ? `  (got: ${[...ids].join(", ")})` : "  (no findings at all)"}`);
  }
}

console.log("PRECISION (clean corpus)");
for (const file of cleanFiles) {
  const full = path.join(FIXTURES, "clean", file);
  const { raw } = resultsFor(allResults, full);
  if (raw.length === 0) {
    console.log(`  ✓ ${file}  →  0 findings`);
  } else {
    failures += raw.length;
    const detail = raw.map((r) => `${normalize(r.check_id)}:${r.start.line}`).join(", ");
    console.log(`  ✗ ${file}  ${raw.length} false positive(s): ${detail}`);
  }
}

console.log("──────────────────────────────────────────────────");
console.log(`corpus: ${vulnFiles.length} vuln / ${cleanFiles.length} clean · rules fired: ${ruleHits.size}`);
for (const [id, n] of [...ruleHits.entries()].sort()) {
  console.log(`  ${String(n).padStart(2)}× ${id}`);
}
console.log("──────────────────────────────────────────────────");

if (failures > 0) {
  console.log(`FAIL: ${failures} expectation(s) unmet`);
  process.exit(1);
}
console.log(`PASS: ${vulnFiles.length}/${vulnFiles.length} vuln fixtures caught, 0 false positives on ${cleanFiles.length} clean files`);

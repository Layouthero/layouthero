#!/usr/bin/env node
// C5-02 — privacy & cost report:
//   * static scan of runtime sources for forced telemetry / analytics beacons
//   * static scan for billing/payment integrations (must be absent)
//   * nginx access_log off check
//   * runs the real provider/secrets/core suites + restore drill + cost sample
//   * independently re-verifies redaction in cost-sample.json
// Writes privacy-cost-report.json; exits non-zero on any failure.
//
// Run: node scripts/c5-02/privacy-cost-report.mjs
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { TELEMETRY_PATTERNS, BILLING_PATTERNS, scanText } from "./telemetry-scan.mjs";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const OUT_DIR = join(ROOT, "docs/competitive/evidence/C5-02");
const redactRoot = (text) => String(text).split(ROOT).join("<repo>");

function isTestFile(name) {
  return /\.test\.|\.spec\.|__tests__/.test(name);
}

function walk(dir, files = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return files;
  }
  for (const entry of entries) {
    if (entry === "node_modules" || entry === "dist" || entry === ".git") continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, files);
    else if (/\.(ts|tsx|js|jsx|mjs|html|conf)$/.test(entry) && !isTestFile(full)) files.push(full);
  }
  return files;
}

function scan(dirs, patterns) {
  const matches = [];
  for (const dir of dirs) {
    for (const file of walk(dir)) {
      matches.push(...scanText(relative(ROOT, file).split("\\").join("/"), readFileSync(file, "utf8"), patterns));
    }
  }
  return matches;
}

const runtimeDirs = [join(ROOT, "apps/web/src"), join(ROOT, "docker")];
for (const entry of readdirSync(join(ROOT, "packages"))) {
  runtimeDirs.push(join(ROOT, "packages", entry, "src"));
}
runtimeDirs.push(join(ROOT, "apps/web/index.html"));

console.log("[privacy] scanning runtime sources for telemetry/billing...");
const telemetryMatches = scan(runtimeDirs, TELEMETRY_PATTERNS);
const billingMatches = scan(runtimeDirs, BILLING_PATTERNS);

const nginxConf = readFileSync(join(ROOT, "docker/nginx.conf"), "utf8");
const accessLogOff = /access_log\s+off\s*;/.test(nginxConf);

function runSuite(name, args) {
  console.log(`[privacy] running ${name}...`);
  const res = spawnSync("pnpm", args, { cwd: ROOT, encoding: "utf8", timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
  const output = ((res.stdout ?? "") + (res.stderr ?? "")).replace(/\x1b\[[0-9;]*m/g, "");
  const testsLine = output.match(/Tests\s+([^\n]*)/)?.[1] ?? "";
  const passed = testsLine.match(/(\d+) passed/)?.[1];
  const failed = testsLine.match(/(\d+) failed/)?.[1];
  return {
    name,
    command: redactRoot(`pnpm ${args.join(" ")}`),
    exit_code: res.status,
    tests_passed: passed ? Number(passed) : null,
    tests_failed: failed ? Number(failed) : 0,
    ok: res.status === 0,
    output_tail: redactRoot(output.split("\n").slice(-12).join("\n")),
  };
}

const suites = [
  runSuite("provider", ["--filter", "@layouthero/provider", "run", "test"]),
  runSuite("secrets", ["--filter", "@layouthero/secrets", "run", "test"]),
  runSuite("core", ["--filter", "@layouthero/core", "run", "test"]),
  runSuite("restore-drill", ["--filter", "@layouthero/core", "exec", "vitest", "run", "--root", ROOT, "scripts/c5-02/restore-drill.test.ts"]),
  runSuite("cost-sample", ["--filter", "@layouthero/provider", "exec", "vitest", "run", "--root", ROOT, "scripts/c5-02/cost-sample.test.ts"]),
  // Existing app-level export/delete tests (apps/web is owned by another task;
  // this only runs them read-only as supplementary evidence).
  runSuite("web-storage", ["--filter", "web", "exec", "vitest", "run", "src/storage"]),
];

// Independent re-verification of the cost sample evidence.
let costSampleCheck = { ok: false, detail: "cost-sample.json missing" };
let drillCheck = { ok: false, detail: "restore-drill.json missing" };
try {
  const sample = JSON.parse(readFileSync(join(OUT_DIR, "cost-sample.json"), "utf8"));
  const snapshotJson = JSON.stringify(sample.snapshot);
  const leaks = sample.synthetic_secrets_used.filter((s) => snapshotJson.includes(s));
  const billingKeys = [];
  const collect = (value) => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value !== null && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        if (/price|currency|amount|usd|eur|invoice|payment|charge|subscription/i.test(k)) billingKeys.push(k);
        collect(v);
      }
    }
  };
  collect(sample.snapshot);
  costSampleCheck = {
    ok: leaks.length === 0 && billingKeys.length === 0 && sample.snapshot.billing === "none" && sample.snapshot.totals.jobs === 3,
    secrets_leaked: leaks,
    billing_keys: billingKeys,
    jobs: sample.snapshot.totals.jobs,
    totals: sample.snapshot.totals,
  };
} catch (cause) {
  costSampleCheck = { ok: false, detail: String(cause) };
}
try {
  const drill = JSON.parse(readFileSync(join(OUT_DIR, "restore-drill.json"), "utf8"));
  drillCheck = { ok: drill.ok === true && drill.checks.every((c) => c.ok), checks: drill.checks.length, archive_sha256: drill.archive.sha256 };
} catch (cause) {
  drillCheck = { ok: false, detail: String(cause) };
}

const report = {
  task: "C5-02",
  generated_at: new Date().toISOString(),
  telemetry_scan: {
    scanned_dirs: runtimeDirs.map((d) => relative(ROOT, d)),
    comment_lines_skipped: true,
    matches: telemetryMatches,
    forced_telemetry_found: telemetryMatches.length > 0,
  },
  billing_scan: {
    matches: billingMatches,
    billing_integrations_found: billingMatches.length > 0,
  },
  nginx: { access_log_off: accessLogOff },
  offline_mode: {
    evidence: "packages/provider/src/cost.test.ts — 'offline mode skips remote calls without any fetch (no forced telemetry)' and 'records consent-blocked remote calls as failed jobs without network access'",
    covered_by_suite: "provider",
  },
  redacted_job_costs: costSampleCheck,
  restore_drill: drillCheck,
  suites,
  ok: false,
};
report.ok =
  telemetryMatches.length === 0 &&
  billingMatches.length === 0 &&
  accessLogOff &&
  suites.every((s) => s.ok) &&
  costSampleCheck.ok &&
  drillCheck.ok;

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, "privacy-cost-report.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`[privacy] telemetry=${telemetryMatches.length} billing=${billingMatches.length} access_log_off=${accessLogOff} suites_ok=${suites.every((s) => s.ok)} cost_sample=${costSampleCheck.ok} drill=${drillCheck.ok} overall=${report.ok}`);
if (telemetryMatches.length) console.log("[privacy] telemetry matches:", JSON.stringify(telemetryMatches, null, 2));
if (billingMatches.length) console.log("[privacy] billing matches:", JSON.stringify(billingMatches, null, 2));
process.exit(report.ok ? 0 : 1);

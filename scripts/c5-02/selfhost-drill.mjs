#!/usr/bin/env node
// C5-02 — real optional self-host drill:
//   1. docker build of docker/Dockerfile (optional self-host image)
//   2. run + /healthz readiness, security headers, SPA fallback
//   3. broken nginx config: container must NOT become ready (start != readiness)
//   4. --network none: local serving still works (offline, no external calls)
//   5. cleanup; writes ops-report.json (+ build log tail)
// If the image build fails, the serving drill falls back to nginx:1.27-alpine
// with the repo nginx.conf and the existing apps/web/dist, and the failure is
// recorded honestly (exit code stays non-zero).
//
// It also checks readiness (docker/ready.sh) against a container without the engine, and draws a
// frame in the served editor with Playwright's Chromium.
// Run on a Linux host with Docker: node scripts/c5-02/selfhost-drill.mjs
// The report goes to a temp dir; C5_02_WRITE=1 writes it into docs/competitive/evidence/C5-02.
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const OUT_DIR = process.env.C5_02_WRITE === "1"
  ? join(ROOT, "docs/competitive/evidence/C5-02")
  : mkdtempSync(join(tmpdir(), "lh-c5-02-report-"));
const IMAGE = "layouthero/web:c5-02";
const PORT = 18080;
const BROKEN_PORT = 18081;
const NAMES = ["lh-c5-02-drill", "lh-c5-02-broken", "lh-c5-02-offline"];

function docker(args, { timeout = 60000, allowFail = false } = {}) {
  const started = Date.now();
  const res = spawnSync("docker", args, { cwd: ROOT, encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024 });
  const durationMs = Date.now() - started;
  const ok = res.status === 0;
  return { ok, status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "", durationMs, error: res.error?.message };
}

async function fetchText(url, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const body = await res.text();
    return { ok: res.ok, status: res.status, headers: Object.fromEntries(res.headers.entries()), body };
  } catch (cause) {
    return { ok: false, error: String(cause) };
  } finally {
    clearTimeout(timer);
  }
}

async function waitHealthy(url, tries = 30) {
  for (let i = 0; i < tries; i++) {
    const res = await fetchText(url);
    if (res.ok && res.body.trim() === "ok") return res;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return fetchText(url);
}

function cleanup() {
  for (const name of NAMES) docker(["rm", "-f", name], { allowFail: true });
}

const report = {
  task: "C5-02",
  drill: "optional-self-host-docker",
  performed_at: new Date().toISOString(),
  commit: spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim(),
  docker_version: docker(["--version"]).stdout.trim(),
  mode: "full-image",
  build: { ok: false },
  serve: {},
  broken_config: {},
  offline_network_none: {},
  gaps: [],
  ok: false,
};

mkdirSync(OUT_DIR, { recursive: true });
cleanup();

// 1. Build the optional self-host image from the real Dockerfile.
console.log("[selfhost] building image (this can take several minutes)...");
const build = docker(["build", "-t", IMAGE, "-f", "docker/Dockerfile", "."], { timeout: 600000 });
const buildLog = (build.stdout + "\n" + build.stderr).split("\n");
writeFileSync(join(OUT_DIR, "selfhost-build.log"), buildLog.slice(-200).join("\n") + "\n");
report.build = {
  ok: build.ok,
  command: "docker build -t layouthero/web:c5-02 -f docker/Dockerfile .",
  duration_s: Math.round(build.durationMs / 1000),
  log_tail_file: "selfhost-build.log",
  error: build.ok ? undefined : (build.error ?? buildLog.slice(-15).join("\n")),
};

let serveImage = IMAGE;
let mountArgs = [];
if (!build.ok) {
  report.mode = "static-fallback";
  report.gaps.push("Full Dockerfile build failed (see selfhost-build.log); serving drill used nginx:1.27-alpine + repo nginx.conf + existing apps/web/dist.");
  const dist = join(ROOT, "apps/web/dist");
  if (!existsSync(dist)) {
    report.gaps.push("apps/web/dist missing; cannot run fallback serving drill.");
    finish();
  }
  serveImage = "nginx:1.27-alpine";
  mountArgs = [
    "-v", `${dist}:/usr/share/nginx/html:ro`,
    "-v", `${join(ROOT, "docker/nginx.conf")}:/etc/nginx/conf.d/default.conf:ro`,
  ];
  const pull = docker(["pull", "nginx:1.27-alpine"], { timeout: 300000, allowFail: true });
  if (!pull.ok) {
    report.gaps.push(`nginx:1.27-alpine pull failed: ${pull.stderr.slice(-500)}`);
    finish();
  }
}

// 2. Run and check readiness, headers, SPA fallback.
console.log(`[selfhost] starting container from ${serveImage}...`);
const run = docker(["run", "-d", "--name", NAMES[0], "-p", `${PORT}:80`, ...mountArgs, serveImage]);
if (!run.ok) {
  report.gaps.push(`docker run failed: ${run.stderr.slice(-500)}`);
  finish();
}
const health = await waitHealthy(`http://127.0.0.1:${PORT}/healthz`);
const home = await fetchText(`http://127.0.0.1:${PORT}/`);
const spa = await fetchText(`http://127.0.0.1:${PORT}/projects/does-not-exist`);
// Files with a cache rule of their own must carry the same security headers as the page (A9).
const script = /src="(\/assets\/[^"]+\.js)"/.exec(home.body ?? "")?.[1];
const style = /href="(\/assets\/[^"]+\.css)"/.exec(home.body ?? "")?.[1];
const withoutHeaders = [];
for (const file of [script, style, "/lh_adapter.wasm", "/sw.js"]) {
  const answer = file ? await fetchText(`http://127.0.0.1:${PORT}${file}`) : {};
  if (!answer.ok || ["x-content-type-options", "x-frame-options", "referrer-policy"].some((name) => !answer.headers?.[name])) withoutHeaders.push(file ?? "a file of the page");
}
// The image's own Docker HEALTHCHECK (first probe runs after ~30s interval).
let dockerHealth = "none";
if (report.mode === "full-image") {
  for (let i = 0; i < 45; i++) {
    dockerHealth = docker(["inspect", "--format", "{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}", NAMES[0]], { allowFail: true }).stdout.trim();
    if (dockerHealth === "healthy" || dockerHealth === "unhealthy") break;
    await new Promise((r) => setTimeout(r, 1000));
  }
}
report.serve = {
  image: serveImage,
  docker_health: dockerHealth,
  healthz: { ok: health.ok && health.body?.trim() === "ok", body: health.body?.trim(), status: health.status },
  security_headers: {
    "x-content-type-options": home.headers?.["x-content-type-options"] ?? null,
    "x-frame-options": home.headers?.["x-frame-options"] ?? null,
    "referrer-policy": home.headers?.["referrer-policy"] ?? null,
  },
  files_without_security_headers: withoutHeaders,
  index_served: home.ok && /<!doctype html/i.test(home.body ?? ""),
  spa_fallback: spa.ok && /<!doctype html/i.test(spa.body ?? ""),
};

// 2b. Readiness is more than a started server: without the engine /healthz answers, ready.sh refuses.
if (report.mode === "full-image") {
  const ready = docker(["exec", NAMES[0], "/usr/local/bin/lh-ready"], { allowFail: true });
  docker(["exec", NAMES[0], "mv", "/usr/share/nginx/html/lh_adapter.wasm", "/tmp/engine"], { allowFail: true });
  const withoutEngine = docker(["exec", NAMES[0], "/usr/local/bin/lh-ready"], { allowFail: true });
  const started = await fetchText(`http://127.0.0.1:${PORT}/healthz`);
  docker(["exec", NAMES[0], "mv", "/tmp/engine", "/usr/share/nginx/html/lh_adapter.wasm"], { allowFail: true });
  report.readiness = {
    ready: ready.ok,
    without_engine: { healthz: started.ok, ready: withoutEngine.ok, reason: withoutEngine.stderr.trim() },
    ok: ready.ok && started.ok && !withoutEngine.ok,
  };
}

// 2c. The editor served by the container works: a project and a frame, saved in the browser.
try {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`http://127.0.0.1:${PORT}/projects`);
    await page.getByRole("link", { name: "Utwórz projekt" }).click();
    await page.getByLabel("Nazwa projektu").fill("Self-host drill");
    await page.getByRole("button", { name: "Utwórz projekt" }).click();
    await page.getByRole("application", { name: "Płótno projektu" }).waitFor();
    await page.getByRole("button", { name: "Ramka (F)", exact: true }).click();
    await page.getByRole("application", { name: "Płótno projektu" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("treeitem", { name: /Frame 1, frame/i }).waitFor();
    await page.getByText("Zapisano lokalnie", { exact: true }).waitFor();
    report.editor = { ok: true, chromium: browser.version() };
  } finally {
    await browser.close();
  }
} catch (cause) {
  report.editor = { ok: false, error: String(cause).split("\n")[0] };
}

// 3. Broken config: start must not equal readiness.
const brokenDir = mkdtempSync(join(tmpdir(), "lh-c5-02-broken-"));
const brokenConf = join(brokenDir, "default.conf");
writeFileSync(brokenConf, "server { this_is_not_valid_nginx_syntax !!!\n");
const brokenRun = docker([
  "run", "-d", "--name", NAMES[1], "-p", `${BROKEN_PORT}:80`,
  "-v", `${brokenConf}:/etc/nginx/conf.d/default.conf:ro`,
  // In fallback mode keep only the dist mount; the broken conf replaces nginx.conf.
  ...(report.mode === "static-fallback" ? mountArgs.slice(0, 2) : []),
  serveImage,
], { allowFail: true });
await new Promise((r) => setTimeout(r, 3000));
const brokenState = docker(["inspect", "--format", "{{.State.Status}}", NAMES[1]], { allowFail: true });
const brokenLogs = docker(["logs", "--tail", "10", NAMES[1]], { allowFail: true });
const brokenHealth = await fetchText(`http://127.0.0.1:${BROKEN_PORT}/healthz`, 3000);
report.broken_config = {
  started: brokenRun.ok,
  container_state: brokenState.stdout.trim(),
  nginx_emerg_in_logs: /emerg/.test(brokenLogs.stdout + brokenLogs.stderr),
  log_tail: (brokenLogs.stdout + brokenLogs.stderr).split("\n").slice(-5).join("\n"),
  healthz_unreachable: !brokenHealth.ok,
  readiness_distinguishes_start: brokenRun.ok && !brokenHealth.ok,
};
rmSync(brokenDir, { recursive: true, force: true });

// 4. Offline: --network none, healthz served from inside the container.
const offlineRun = docker(["run", "-d", "--name", NAMES[2], "--network", "none", ...mountArgs, serveImage]);
await new Promise((r) => setTimeout(r, 2000));
const offlineHealth = docker(["exec", NAMES[2], "wget", "-qO-", "http://127.0.0.1/healthz"], { allowFail: true });
const offlineState = docker(["inspect", "--format", "{{.State.Status}}", NAMES[2]], { allowFail: true });
report.offline_network_none = {
  started: offlineRun.ok,
  container_state: offlineState.stdout.trim(),
  healthz_body: offlineHealth.stdout.trim(),
  ok: offlineRun.ok && offlineHealth.ok && offlineHealth.stdout.trim() === "ok",
};

finish();

function finish() {
  cleanup();
  const s = report.serve;
  const serveOk = Boolean(s.healthz?.ok && s.index_served && s.spa_fallback &&
    s.security_headers?.["x-content-type-options"] === "nosniff" &&
    s.security_headers?.["x-frame-options"] === "DENY" &&
    s.security_headers?.["referrer-policy"] === "no-referrer" &&
    s.files_without_security_headers?.length === 0 &&
    (report.mode === "static-fallback" || s.docker_health === "healthy"));
  report.ok = Boolean(
    report.build.ok && serveOk && report.readiness?.ok && report.editor?.ok &&
    report.broken_config.readiness_distinguishes_start &&
    report.offline_network_none.ok,
  );
  report.serve_ok = serveOk;
  writeFileSync(join(OUT_DIR, "ops-report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(`[selfhost] mode=${report.mode} build=${report.build.ok} serve=${serveOk} broken-config=${report.broken_config.readiness_distinguishes_start} offline=${report.offline_network_none.ok} overall=${report.ok}`);
  if (report.gaps.length) console.log(`[selfhost] gaps:\n- ${report.gaps.join("\n- ")}`);
  process.exit(report.ok ? 0 : 1);
}

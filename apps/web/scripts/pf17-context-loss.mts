/**
 * PF17 — simulate WEBGL_lose_context in headless Chromium and feed the event
 * into the same recovery session the editor uses. This is not a physical GPU reset.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { RenderDevice } from "../../../packages/renderer/src/deviceRecovery.ts";

const require = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), "../package.json"));
const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { chromium } = require(path.join(repoDir, "node_modules/playwright/index.js")) as {
  chromium: { launch(options: { executablePath: string; headless: boolean }): Promise<{ newPage(): Promise<PlayPage>; version(): string; close(): Promise<void> }> };
};

interface PlayPage {
  evaluate<T>(fn: () => T | Promise<T>): Promise<T>;
}

const chromeRoot = path.join(os.homedir(), ".cache/ms-playwright");
const chromiumDir = fs.readdirSync(chromeRoot).filter((entry) => /^chromium-\d+$/.test(entry)).sort().at(-1);
if (!chromiumDir) throw new Error(`no chromium in ${chromeRoot}`);
const executablePath = path.join(chromeRoot, chromiumDir, "chrome-linux64/chrome");

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const browserVersion = browser.version();
const page = await browser.newPage();
const simulated = await page.evaluate(async () => {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const gl = canvas.getContext("webgl");
  if (!gl) return { supported: false as const, reason: "webgl-context-unavailable" };
  const lose = gl.getExtension("WEBGL_lose_context");
  if (!lose) return { supported: false as const, reason: "WEBGL_lose_context-missing" };
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  let lostEvent = false;
  let restoredEvent = false;
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    lostEvent = true;
  });
  canvas.addEventListener("webglcontextrestored", () => {
    restoredEvent = true;
  });
  gl.clearColor(0.1, 0.2, 0.3, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  lose.loseContext();
  await new Promise((resolve) => setTimeout(resolve, 30));
  const lost = gl.isContextLost();
  lose.restoreContext();
  await new Promise((resolve) => setTimeout(resolve, 50));
  return {
    supported: true as const,
    renderer: String(renderer),
    lostEvent,
    restoredEvent,
    isContextLostAfterRestore: gl.isContextLost(),
    lost,
  };
});
await browser.close();

const documentBytes = new TextEncoder().encode("simulated-document");
const device = new RenderDevice({
  revision: 3,
  selection: ["title"],
  documentBytes,
  buffer: new Uint8Array([9, 9, 9, 9]),
});
const gpuRestored = simulated.supported && simulated.restoredEvent && !simulated.isContextLostAfterRestore;
const outcome = device.lose({
  restoreGpu: gpuRestored,
  cpuAvailable: simulated.supported && simulated.lostEvent,
});
const retry = new RenderDevice({
  revision: 3,
  selection: ["title"],
  documentBytes,
  buffer: new Uint8Array([9, 9, 9, 9]),
});
const failedRetry = retry.lose({ restoreGpu: false, cpuAvailable: false });

const report = {
  simulation: "WEBGL_lose_context in headless Chromium",
  browser: browserVersion,
  executablePath,
  simulated,
  outcome: {
    mode: outcome.mode,
    reason: outcome.reason,
    revision: outcome.revision,
    selection: outcome.selection,
    documentIntact: Buffer.from(outcome.documentBytes).equals(Buffer.from(documentBytes)),
  },
  failedRetry: {
    mode: failedRetry.mode,
    reason: failedRetry.reason,
    rescueBytes: failedRetry.rescueExport?.byteLength ?? 0,
    documentIntact: Buffer.from(failedRetry.documentBytes).equals(Buffer.from(documentBytes)),
  },
};

console.log(JSON.stringify(report, null, 2));
if (!simulated.supported || !simulated.lostEvent) {
  throw new Error(`WEBGL_lose_context did not fire: ${JSON.stringify(simulated)}`);
}
if (outcome.revision !== 3 || outcome.selection.join(",") !== "title" || !report.outcome.documentIntact) {
  throw new Error("document or selection was not preserved");
}
if (failedRetry.mode !== "safe" || failedRetry.rescueExport === null) {
  throw new Error("failed retry did not open safe mode");
}

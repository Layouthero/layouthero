/**
 * PF19 — simulate a DPR change with Chromium device metrics. This is not a
 * recording of a window moving between two physical monitors.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { cornerWorldPoint, resolveBackingStore } from "../src/canvas/backingStore.ts";

const require = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), "../package.json"));
const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { chromium } = require(path.join(repoDir, "node_modules/playwright/index.js")) as {
  chromium: {
    launch(options: { executablePath: string; headless: boolean }): Promise<{
      newContext(options: { viewport: { width: number; height: number }; deviceScaleFactor: number }): Promise<PlayContext>;
      close(): Promise<void>;
    }>;
  };
};

interface PlayContext {
  newPage(): Promise<PlayPage>;
  close(): Promise<void>;
}
interface PlayPage {
  setContent(html: string): Promise<void>;
  evaluate<T>(fn: () => T | Promise<T>): Promise<T>;
  click(selector: string): Promise<void>;
}

const project = JSON.stringify({ id: "pf19", nodes: 1 });
const chromeRoot = path.join(os.homedir(), ".cache/ms-playwright");
const chromiumDir = fs.readdirSync(chromeRoot).filter((entry) => /^chromium-\d+$/.test(entry)).sort().at(-1);
if (!chromiumDir) throw new Error(`no chromium in ${chromeRoot}`);
const executablePath = path.join(chromeRoot, chromiumDir, "chrome-linux64/chrome");
const browser = await chromium.launch({ executablePath, headless: true });

async function read(scale: number) {
  const context = await browser.newContext({ viewport: { width: 200, height: 100 }, deviceScaleFactor: scale });
  const page = await context.newPage();
  await page.setContent(`<!doctype html><style>html,body{margin:0}</style><div id="corner" style="width:20px;height:20px"></div>`);
  const hit = await page.evaluate(() => {
    const corner = document.getElementById("corner");
    const rect = corner?.getBoundingClientRect();
    const target = document.elementFromPoint(1, 1);
    return {
      dpr: window.devicePixelRatio,
      css: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
      hit: target?.id ?? null,
    };
  });
  await context.close();
  const camera = { x: 0, y: 0, zoom: 1 };
  return {
    scale,
    hit,
    world: cornerWorldPoint(camera, 1, 1),
    backing: resolveBackingStore(200, 100, hit.dpr),
    project,
  };
}

const forward = [await read(1), await read(2), await read(1)];
const paused = resolveBackingStore(0, 100, 2);
const resumed = resolveBackingStore(200, 100, 1);
await browser.close();
const report = {
  simulation: "Emulation deviceScaleFactor, not two physical displays",
  executablePath,
  forward,
  sameWorld: forward.every((step) => step.world.x === 1 && step.world.y === 1),
  sameProject: forward.every((step) => step.project === project),
  sameHit: forward.every((step) => step.hit.hit === "corner"),
  paused,
  resumed,
};
console.log(JSON.stringify(report, null, 2));
if (!report.sameWorld || !report.sameProject || !report.sameHit) {
  throw new Error("DPR change moved the hit or the project");
}
if (!paused.paused || resumed.paused) {
  throw new Error("zero width did not pause, or the resume stayed paused");
}

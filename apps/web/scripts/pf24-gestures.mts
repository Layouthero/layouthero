/**
 * PF24 — synthetic wheel plus gesturechange in headless Chromium on Linux.
 * A physical trackpad, Safari and a second operating system stay out of scope.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { browserZoomShortcut, resolvePlatformWheel, type GestureStamp } from "../src/canvas/platformGestures.ts";

const require = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), "../package.json"));
const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { chromium } = require(path.join(repoDir, "node_modules/playwright/index.js")) as {
  chromium: {
    launch(options: { executablePath: string; headless: boolean }): Promise<{
      newPage(): Promise<{ setContent(html: string): Promise<void>; evaluate<T>(fn: () => T): Promise<T> }>;
      version(): string;
      close(): Promise<void>;
    }>;
  };
};

const chromeRoot = path.join(os.homedir(), ".cache/ms-playwright");
const chromiumDir = fs.readdirSync(chromeRoot).filter((entry) => /^chromium-\d+$/.test(entry)).sort().at(-1);
if (!chromiumDir) throw new Error(`no chromium in ${chromeRoot}`);
const executablePath = path.join(chromeRoot, chromiumDir, "chrome-linux64/chrome");
const browser = await chromium.launch({ executablePath, headless: true });
const version = browser.version();
const page = await browser.newPage();
await page.setContent(`<!doctype html><div id="view" tabindex="0" style="width:400px;height:300px"></div>`);
const events = await page.evaluate(() => {
  const view = document.getElementById("view");
  if (!view) return [];
  const seen: Array<{ source: "wheel" | "gesturechange"; deltaY: number; ctrlKey: boolean; timeMs: number }> = [];
  view.addEventListener("wheel", (event) => {
    seen.push({ source: "wheel", deltaY: event.deltaY, ctrlKey: event.ctrlKey, timeMs: 50 });
  });
  view.addEventListener("gesturechange", (event) => {
    const wheel = event as Event & { deltaY?: number; ctrlKey?: boolean };
    seen.push({
      source: "gesturechange",
      deltaY: typeof wheel.deltaY === "number" ? wheel.deltaY : -80,
      ctrlKey: true,
      timeMs: 50,
    });
  });
  view.dispatchEvent(new WheelEvent("wheel", { deltaY: -80, ctrlKey: true, bubbles: true, cancelable: true }));
  view.dispatchEvent(new Event("gesturechange", { bubbles: true, cancelable: true }));
  const shortcut = new KeyboardEvent("keydown", { key: "+", ctrlKey: true, bubbles: true, cancelable: true });
  const prevented = !view.dispatchEvent(shortcut);
  return { seen, shortcutPrevented: prevented, platform: navigator.platform, userAgent: navigator.userAgent };
});
await browser.close();

let stamp: GestureStamp | null = null;
let zooms = 0;
const decisions = [];
for (const event of events.seen) {
  const decision = resolvePlatformWheel(
    {
      platform: "linux",
      source: event.source,
      deltaX: 0,
      deltaY: event.deltaY,
      ctrlKey: event.ctrlKey,
      metaKey: false,
      timeMs: event.timeMs,
    },
    stamp,
  );
  decisions.push(decision.kind);
  if (decision.kind === "pinch") {
    zooms += 1;
    stamp = decision.stamp;
  }
}
const report = {
  simulation: "synthetic WheelEvent and gesturechange on headless Linux Chromium",
  browser: version,
  executablePath,
  userAgent: events.userAgent,
  decisions,
  zooms,
  shortcutPassThrough: browserZoomShortcut("+", true, false) && events.shortcutPrevented === false,
};
console.log(JSON.stringify(report, null, 2));
if (zooms !== 1 || decisions[1] !== "ignore-duplicate") {
  throw new Error(`expected one zoom, got ${JSON.stringify(decisions)}`);
}
if (!report.shortcutPassThrough) {
  throw new Error("browser zoom shortcut was captured");
}

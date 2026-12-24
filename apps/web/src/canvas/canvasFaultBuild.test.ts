/**
 * @vitest-environment node
 *
 * D73: the canvas-fault hook (sessionStorage key) must not ship in a production
 * bundle, but must exist in the `fault-injection` build mode the browser tests use.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const KEY = "layouthero:canvas-fault";

function listJs(dir: string): string[] {
  const out: string[] = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) out.push(...listJs(full));
    else if (item.name.endsWith(".js") && item.name !== "sw.js") out.push(full);
  }
  return out;
}

async function bundleHasKey(mode: string): Promise<boolean> {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), `d35-${mode}-`));
  try {
    await build({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      mode,
      build: { outDir, emptyOutDir: true },
    });
    return listJs(outDir).some((file) => fs.readFileSync(file, "utf8").includes(KEY));
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

describe("D35 canvas-fault hook in builds", () => {
  it("is absent from the production bundle and present in the fault-injection bundle", async () => {
    expect(await bundleHasKey("production")).toBe(false);
    expect(await bundleHasKey("fault-injection")).toBe(true);
  }, 240_000);
});

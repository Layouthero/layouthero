// M5-04.01: a short run of the browser comparison in Chromium, and the comparison's negative case.
// Measurements for a document come from the script itself, run on the machine being described.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { disagreements } from "./m5-04-browsers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const built = existsSync(path.join(root, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"));
if (!built && process.env.CI) throw new Error("missing lh_adapter.wasm");

describe("M5-04.01 browser comparison", () => {
  it.skipIf(!built)("Chromium draws every scene as the Node reference does", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "lh-m504-test-"));
    const out = path.join(directory, "report.json");
    execFileSync(process.execPath, [path.join(root, "scripts/perf/m5-04-browsers.mjs"), "--browsers=playwright-chromium", "--samples=2", `--out=${out}`]);
    const report = JSON.parse(readFileSync(out, "utf8"));
    rmSync(directory, { recursive: true, force: true });
    expect(report.reference.map((scene: { layers: number }) => scene.layers)).toContain(5000);
    expect(report.browsers).toMatchObject([{ status: "agrees", differences: [], errors: [] }]);
    expect(report.commit).toMatch(/^[0-9a-f]{40}$/);
  }, 180_000);

  it("reports different pixels, different boxes and a missing scene", () => {
    const scene = (name: string, pixels: string, boxes: string) => ({ scene: name, width: 390, pixels, boxes });
    const reference = [scene("a", "1", "1"), scene("b", "2", "2"), scene("c", "3", "3")];
    expect(disagreements(reference, [scene("a", "x", "1"), scene("b", "2", "y")])).toEqual([
      "a@390: pixels differ",
      "b@390: layer boxes differ",
      "c@390: not measured",
    ]);
    expect(disagreements(reference, reference)).toEqual([]);
  });
});

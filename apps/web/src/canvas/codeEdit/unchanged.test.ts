import { describe, expect, it } from "vitest";
import { codeOfFrame } from "./generate.ts";
import { readChanges } from "./changes.ts";
import { projectDocuments } from "./documents.fixture.ts";

describe("E075: the text of a frame, handed back as it is, changes nothing", () => {
  it("for every frame of every kit and fixture of the project", async () => {
    const all = await projectDocuments();
    const refused: Record<string, number> = {};
    const failed: string[] = [];
    let frames = 0;
    let layers = 0;
    for (const { name, document } of all) {
      for (const page of document.manifest.pages) {
        for (const node of page.nodes) {
          if (node.kind !== "frame") continue;
          const made = codeOfFrame(document, node.id.value);
          if (!made.ok) {
            refused[made.reason] = (refused[made.reason] ?? 0) + 1;
            continue;
          }
          frames += 1;
          layers += made.code.layers.size;
          const read = readChanges(made.code, { html: made.code.html, css: made.code.css });
          if (read.changes.length > 0 || read.findings.length > 0 || read.layersRead !== made.code.layers.size) {
            failed.push(`${name} ${node.id.value}: ${read.layersRead}/${made.code.layers.size} ${JSON.stringify(read.changes.slice(0, 2))} ${JSON.stringify(read.findings.slice(0, 3))}`);
          }
        }
      }
    }
    console.info(`documents ${all.length}, frames ${frames}, layers ${layers}, refused ${JSON.stringify(refused)}`);
    expect(failed.slice(0, 10)).toEqual([]);
    expect(all.length).toBeGreaterThan(40);
    expect(frames).toBeGreaterThan(140);
    expect(layers).toBeGreaterThan(1000);
  }, 120_000);
});

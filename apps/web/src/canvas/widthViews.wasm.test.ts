/**
 * @vitest-environment node
 *
 * M2-05.01 through the real lh_adapter.wasm: one document, the screen at 390/768/1440 px, each with
 * the range its width picks. The source document is unchanged.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { parseId, toJson, type Document } from "@layouthero/core";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { screenRootId, widthForRange, widthViewDocument } from "./widthViews.ts";
import { boxDocument, boxNode, wasmPath } from "../export/layoutBoxes.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

function fixedScreen(): Document {
  const document = boxDocument([
    boxNode("root", null, ["head"], { geometry: { x: 500, y: 40, width: 1440, height: 200, rotation: 0 } }),
    boxNode("head", "root", [], {
      geometry: { x: 0, y: 0, width: 600, height: 40, rotation: 0 },
      width_overrides: [{ range_ids: [parseId("phone")], set: { size: { width: 200 } } }],
    }),
  ]);
  document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }];
  return document;
}

describe("width view document", () => {
  it("picks a width inside the half-open range", () => {
    expect(widthForRange({ min_width: 0, max_width: 768 })).toBe(390);
    expect(widthForRange({ min_width: 768, max_width: 1200 })).toBe(768);
    expect(widthForRange({ min_width: 1600, max_width: null })).toBe(1600);
    expect(widthForRange({ min_width: 0, max_width: 300 })).toBe(299);
  });

  it("finds the screen of a nested layer", () => {
    const page = fixedScreen().manifest.pages[0]!;
    expect(screenRootId(page, "head")).toBe("root");
    expect(screenRootId(page, undefined)).toBe("root");
  });
});

withWasm("width views (real wasm)", () => {
  it("lays out a fixed-width screen at each width without writing the document", async () => {
    const document = fixedScreen();
    const before = toJson(document);
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      for (const [width, head] of [[390, 200], [768, 600], [1440, 600]] as const) {
        const copy = widthViewDocument(document, document.manifest.pages[0]!.id.value, "root", width)!;
        const scene = renderer.projectShapes(copy, width, 200);
        expect(scene.nodes.find((n) => n.id === "root")).toMatchObject({ x: 0, y: 0, width });
        expect(scene.nodes.find((n) => n.id === "head")!.width).toBe(head);
        expect(scene.png.byteLength).toBeGreaterThan(0);
      }
    } finally {
      renderer.dispose();
    }
    expect(toJson(document)).toBe(before);
  }, 120_000);
});

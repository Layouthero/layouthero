/**
 * @vitest-environment node
 */
// A picture at 2x is the picture at 1x twice as large, also for the lengths an instance or a variant
// sets: they reach the layer only when the engine draws it, after the copy has been enlarged.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DocumentStore, PINNED_FONT_ID, parseId, type Component, type Document, type Node, type Operation } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { buildPixelPreviewDocument } from "./pixelPreview.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { exportAreasToPng } from "../export/exportAreas.ts";
import { decodePngForTest, grid4Png } from "../test/pngFixture.ts";

const wasmPath = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.."), "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const [WIDTH, HEIGHT] = [260, 220];
const BLACK: [number, number, number] = [0, 0, 0];
const INK = { r: 0, g: 0, b: 0, a: 255 };
const CLEAR = { kind: "solid" as const, r: 0, g: 0, b: 0, a: 0 };

const inside = (parent: Node, ...children: Node[]): Node[] => {
  parent.children = children.map((child) => child.id);
  return [parent, ...children];
};

/** An instance of a frame with a square and a line of text, with one setting from an override or a variant. */
function instanced(by: "override" | "variant", target: "root" | "square" | "label", property: string, value: unknown): Document {
  const root = layer("frame", "Root", [0, 0, 240, 200], { rgb: BLACK, layout: { kind: "row", gap: 4, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start" } });
  root.paint = CLEAR;
  const square = layer("rect", "Square", [0, 0, 80, 80], { rgb: BLACK, inside: root.id.value });
  const label = layer("text", "Label", [0, 0, 120, 120], { rgb: BLACK, inside: root.id.value, text: { characters: "Head", font_size: 14, font_id: PINNED_FONT_ID } } as unknown as Partial<Node>);
  const key = `${{ root, square, label }[target].id.value}.${property}`;
  const component = {
    id: parseId("card"), name: "Card", root_node_id: root.id, nodes: inside(root, square, label), overrides_whitelist: [key],
    ...(by === "variant" ? { variant_axes: [{ name: "s", values: ["a"] }], variants: [{ combination: { s: "a" }, properties: { [key]: value } }] } : {}),
  } as unknown as Component;
  const instance = layer("instance", "Copy", [10, 10, 240, 200], { rgb: BLACK });
  instance.component_ref = component.id;
  if (by === "override") instance.overrides = { [key]: value };
  return documentOf("Instanced", [[instance]], [component]);
}

const SETTINGS = [
  ["layout", "root", { kind: "row", gap: 30, padding: { top: 40, right: 4, bottom: 4, left: 24 }, align: "start" }],
  ["geometry", "square", { x: 0, y: 0, width: 110, height: 150, rotation: 0 }],
  ["radius", "square", 30],
  ["typography", "label", { font_family: "Inter", font_size: 40, line_height: 56, font_weight: 400, letter_spacing: 4 }],
] as const;

describe("a picture at 2x", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  });
  afterAll(() => renderer.dispose());

  /** How much of each pixel is covered, at 1x; a larger picture is reduced by taking the mean of its squares. */
  function coverage(document: Document, factor: 1 | 2): number[] {
    const scene = renderer.projectShapes(buildPixelPreviewDocument(document, factor), WIDTH * factor, HEIGHT * factor);
    const out: number[] = [];
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        let sum = 0;
        for (let dy = 0; dy < factor; dy += 1) {
          for (let dx = 0; dx < factor; dx += 1) sum += scene.rgba[((y * factor + dy) * WIDTH * factor + x * factor + dx) * 4 + 3]!;
        }
        out.push(sum / (factor * factor));
      }
    }
    return out;
  }

  /** The share of the inked pixels that differ by more than the sampling of an edge explains. */
  function apart(document: Document, tolerance = 128): number {
    const [small, halved] = [coverage(document, 1), coverage(document, 2)];
    const inked = small.filter((value) => value > 128).length;
    expect(inked).toBeGreaterThan(300);
    return small.filter((value, at) => Math.abs(value - halved[at]!) > tolerance).length / inked;
  }

  describe.each(["override", "variant"] as const)("with a setting of an instance from an %s", (by) => {
    it.each(SETTINGS)("shows its %s twice as large", (property, target, value) => {
      // The setting does change the picture, so the comparison can see it.
      const plain = instanced(by, target, "visible", true);
      expect(coverage(instanced(by, target, property, value), 1)).not.toEqual(coverage(plain, 1));
      expect(apart(instanced(by, target, property, value))).toBeLessThan(0.02);
    });
  });

  it("shows the layers of a pinned library version twice as large", () => {
    const store = new DocumentStore({ document: instanced("override", "square", "visible", true) });
    const operations: Operation[] = [{ kind: "PublishLibraryRelease", version: "v1" }, { kind: "PinLibraryRelease", version: "v1" }];
    for (const operation of operations) {
      expect(store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] }).ok).toBe(true);
    }
    expect(apart(store.getDocument() as Document)).toBeLessThan(0.02);
  });

  it("repeats the picture along a stroke twice as large", async () => {
    const sha = "c".repeat(64);
    const paint = { kind: "image", asset_ref: sha, status: "ok", scale_mode: "tile", tile_scale: 4 };
    const stroke = { id: "s", visible: true, thickness: 16, align: "inner", cap: "butt", join: "miter", dash: [], color: INK, paint };
    const box = layer("rect", "Box", [0, 0, 80, 80], { rgb: BLACK, surface: { strokes: [stroke] } } as unknown as Partial<Node>);
    box.paint = CLEAR;
    const document = documentOf("Tiled", [[box]]);
    const page = document.manifest.pages[0]!;
    page.export_areas = [{ id: parseId("area"), name: "Box", rect: { x: 0, y: 0, width: 80, height: 80 } }];
    const picture = async (scale: 1 | 2) => {
      const assets = [{ sha256: sha, mimeType: "image/png", bytes: grid4Png() }];
      const result = await exportAreasToPng({ document, pageId: page.id.value, scale, renderer, assets });
      if (!result.ok) throw new Error(result.error);
      const png = decodePngForTest(result.files[0]!.bytes);
      // The mean of the pixels that cover one pixel at 1x: a single one of them has its middle a quarter pixel away.
      return (x: number, y: number) =>
        [0, 1, 2].map((channel) => {
          let sum = 0;
          for (let dy = 0; dy < scale; dy += 1) {
            for (let dx = 0; dx < scale; dx += 1) sum += png.rgba[((y * scale + dy) * png.width + x * scale + dx) * 4 + channel]!;
          }
          return sum / (scale * scale);
        });
    };
    const [small, large] = [await picture(1), await picture(2)];
    // The 4x4 picture at scale 4 repeats every 16 px along the top side; these are the middles of its squares.
    for (const x of [2, 6, 10, 14, 22]) {
      const [want, got] = [small(x, 6), large(x, 6)];
      for (let channel = 0; channel < 3; channel += 1) expect(Math.abs(got[channel]! - want[channel]!), `at ${x}: ${got} for ${want}`).toBeLessThanOrEqual(2);
    }
  });
});

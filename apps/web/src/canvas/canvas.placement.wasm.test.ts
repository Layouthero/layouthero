/**
 * @vitest-environment node
 *
 * layout.out-of-flow.1 through the real lh_adapter.wasm: an anchored child is pinned to its
 * parent's box, takes no flow space, and is painted at the anchored position.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromJson, parseId, toJson, type Document, type Node, type Placement } from "@layouthero/core";
import { projectLayoutBoxes } from "./layoutProjections.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

function node(id: string, parent: string | null, children: string[], over: Partial<Node>): Node {
  return {
    id: parseId(id), kind: id === "stack" ? "frame" : "rect", name: id,
    parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 12, height: 12, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as Node;
}

/** Fill-width, hug-height column `stack` with a 100x30 `row` and (optionally) an anchored 12x12 badge. */
function stackDocument(placement: Placement | null, visible = true): Document {
  const kids = placement ? ["row", "badge"] : ["row"];
  const nodes = [
    node("stack", null, kids, {
      layout: { kind: "column", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
      size_mode: ["fill", "hug"],
      paint: { kind: "solid", r: 20, g: 80, b: 160, a: 255 },
    }),
    node("row", "stack", [], { geometry: { x: 0, y: 0, width: 100, height: 30, rotation: 0 }, paint: { kind: "solid", r: 0, g: 200, b: 0, a: 255 } }),
  ];
  if (placement) {
    nodes.push(node("badge", "stack", [], { visible, placement, paint: { kind: "solid", r: 255, g: 0, b: 0, a: 255 } }));
  }
  const doc = {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("prj"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: [parseId("stack")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
  return fromJson(toJson(doc)); // through the wire form the engine reads
}

const BADGE: Placement = { x: { kind: "end", offset: 12 }, y: { kind: "start", offset: 12 } };
const pixel = (rgba: Uint8Array, w: number, x: number, y: number) => {
  const i = (y * w + x) * 4;
  return [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, rgba[i + 3]!];
};

withWasm("canvas: out-of-flow badge (real wasm)", () => {
  it("keeps the badge 12px from the right at 320 and 768 and leaves the stack height alone", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      for (const width of [320, 768]) {
        const height = Math.round((width * 9) / 16);
        const scene = renderer.projectShapes(stackDocument(BADGE), width, height);
        const baseline = renderer.projectShapes(stackDocument(null), width, height);
        const box = (s: typeof scene, id: string) => s.nodes.find((n) => n.id === id)!;
        expect(box(scene, "stack").width).toBeCloseTo(width, 3);
        expect(box(scene, "stack").height).toBeCloseTo(box(baseline, "stack").height, 3);
        expect(box(scene, "stack").height).toBeCloseTo(30, 3);
        expect(box(scene, "badge")).toMatchObject({ x: width - 24, y: 12, width: 12, height: 12 });
        expect(box(scene, "row")).toMatchObject({ x: 0, y: 0, width: 100, height: 30 });
        // Painted where it is anchored; where it would have flowed (below the row) stays empty.
        expect(pixel(scene.rgba, width, width - 18, 18)).toEqual([255, 0, 0, 255]);
        expect(pixel(scene.rgba, width, 6, 40)).toEqual([0, 0, 0, 0]); // nothing painted (stack is 30 high)
      }
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("projectLayoutBoxes (quality/audit path) reports the same anchored boxes at all four widths", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      for (const projection of projectLayoutBoxes(renderer, stackDocument(BADGE))) {
        const badge = projection.boxes.find((b) => b.id === "badge")!;
        expect(badge).toMatchObject({ x: projection.width - 24, y: 12 });
      }
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("a hidden anchored child is not drawn and takes no space", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const scene = renderer.projectShapes(stackDocument(BADGE, false), 320, 180);
      expect(scene.nodes.find((n) => n.id === "stack")!.height).toBeCloseTo(30, 3);
      expect(pixel(scene.rgba, 320, 320 - 18, 18)).toEqual([20, 80, 160, 255]); // parent paint, no badge
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});

/**
 * @vitest-environment node
 * D11: a hidden (visible=false) child takes no space in auto-layout (real lh_adapter.wasm).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromJson } from "@layouthero/core";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const fixture = path.join(repoDir, "benchmarks/native/adapter/fixtures/m1-04-rects.json");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

function node(id: string, parent: string | null, children: string[], g: number[], rgb: number[], extra: object = {}) {
  return {
    id, kind: parent ? "rect" : "frame", name: id, parent_id: parent, children, visible: true, locked: false,
    geometry: { x: g[0], y: g[1], width: g[2], height: g[3], rotation: 0 },
    layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
    paint: { solid: { r: rgb[0], g: rgb[1], b: rgb[2], a: 255 } },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}

function rowDocument(hideMiddle: boolean) {
  const base = JSON.parse(fs.readFileSync(fixture, "utf8"));
  const row = { row: { gap: 8, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } } };
  base.manifest.pages[0].nodes = [
    node("f", null, ["a", "b", "c"], [0, 0, 300, 60], [235, 235, 240], { layout: row }),
    node("a", "f", [], [0, 0, 40, 30], [200, 0, 0]),
    node("b", "f", [], [0, 0, 60, 30], [0, 200, 0], { visible: !hideMiddle }),
    node("c", "f", [], [0, 0, 50, 30], [0, 0, 200]),
  ];
  base.manifest.pages[0].ordered_root_ids = ["f"];
  return fromJson(JSON.stringify(base));
}

withWasm("hidden children in auto-layout (real wasm)", () => {
  it("leaves no gap in boxes or pixels when the middle child is hidden", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const shown = renderer.projectShapes(rowDocument(false), 300, 60);
      expect(shown.nodes.find((n) => n.id === "c")!.x).toBe(40 + 8 + 60 + 8);

      const scene = renderer.projectShapes(rowDocument(true), 300, 60);
      const x = (id: string) => scene.nodes.find((n) => n.id === id)!.x;
      expect(x("a")).toBe(0);
      expect(x("c")).toBe(40 + 8);
      const px = (sx: number, sy: number) => Array.from(scene.rgba.slice((sy * scene.width + sx) * 4, (sy * scene.width + sx) * 4 + 4));
      expect(px(60, 10)).toEqual([0, 0, 200, 255]); // c now paints where b used to start
      expect(px(44, 10)).toEqual([235, 235, 240, 255]); // exactly one gap
      expect(px(120, 10)).toEqual([235, 235, 240, 255]); // c's old slot is empty
    } finally {
      renderer.dispose();
    }
  });
});

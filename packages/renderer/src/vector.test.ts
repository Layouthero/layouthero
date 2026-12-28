// V5-F14: the page as shapes, asked of the engine for a vector file.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { fromJson, type Document, type Node } from "@layouthero/core";
import { openRustRenderer, type ShapeNode, type ShapePath } from "./index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(here, "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const base = fromJson(fs.readFileSync(path.resolve(here, "../../../benchmarks/native/adapter/fixtures/m1-04-rects.json"), "utf8"));

function layer(id: string, parent: string | null, children: string[], x: number, width: number, color: [number, number, number]): Node {
  return {
    id: { value: id },
    kind: parent ? "rect" : "frame",
    name: id,
    parent_id: parent ? { value: parent } : null,
    children: children.map((value) => ({ value })),
    visible: true,
    locked: false,
    geometry: { x, y: 0, width, height: 100, rotation: 0 },
    min: [0, 0],
    max: [10_000, 10_000],
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    paint: { kind: "solid", r: color[0], g: color[1], b: color[2], a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

const page = base.manifest.pages[0]!;
const document: Document = {
  ...base,
  tokens: [],
  components: [],
  manifest: {
    ...base.manifest,
    pages: [{ ...page, nodes: [layer("root", null, ["a"], 0, 100, [255, 255, 255]), layer("a", "root", [], 10, 30, [255, 0, 0])], ordered_root_ids: [{ value: "root" }] }],
  },
};

const paths = (nodes: readonly ShapeNode[]): ShapePath[] =>
  nodes.flatMap((node) => (node.t === "path" ? [node] : node.t === "group" ? paths(node.c) : []));

withWasm("the shapes of a page", () => {
  const open = async () => openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));

  it("come from the engine with their fills, and leave the open frame as it is", async () => {
    const renderer = await open();
    try {
      const frame = renderer.projectFrame!(document, 100, 100, { profile: "shapes" });
      const pixels = frame.rgba.slice();
      const scene = renderer.vectorShapes!(document, 100, 100);
      expect(paths(scene.nodes).map((node) => [node.layer, node.fill.k === "solid" && node.fill.rgb])).toEqual([
        ["root", [255, 255, 255]],
        ["a", [255, 0, 0]],
      ]);
      expect(scene.losses).toEqual([]);
      expect(scene.pictures).toEqual([]);
      expect(renderer.hitTest(20, 20)).toBe("a");
      expect(renderer.projectFrame!(document, 100, 100, { profile: "shapes" }).rgba).toEqual(pixels);
    } finally {
      renderer.dispose();
    }
  });

  it("hold letters as text when that is asked for", async () => {
    const renderer = await open();
    const word: Node = { ...layer("word", "root", [], 10, 80, [0, 0, 0]), kind: "text", text: { characters: "og", font_size: 20, font_id: "inter-regular-4.0" } };
    const written: Document = { ...document, manifest: { ...document.manifest, pages: [{ ...page, nodes: [layer("root", null, ["word"], 0, 100, [255, 255, 255]), word], ordered_root_ids: [{ value: "root" }] }] } };
    try {
      const text = renderer.vectorShapes!(written, 100, 100, { text: true });
      const flat = (nodes: readonly ShapeNode[]): ShapeNode[] => nodes.flatMap((node) => (node.t === "group" ? flat(node.c) : [node]));
      expect(flat(text.nodes).at(-1)).toMatchObject({ t: "text", layer: "word", text: "og", x: 10, size: 20, face: "inter-regular-4.0" });
      expect(paths(renderer.vectorShapes!(written, 100, 100).nodes)).toHaveLength(2);
    } finally {
      renderer.dispose();
    }
  });

  it("say why they cannot be made", async () => {
    const renderer = await open();
    try {
      expect(() => renderer.vectorShapes!(document, 0, 100)).toThrow(/viewport|size/i);
      expect(() => renderer.vectorShapes!(document, Number.NaN, 100)).toThrow(/viewport/i);
    } finally {
      renderer.dispose();
    }
  });

  it("gives a soft shadow as a picture when the format has no blur", async () => {
    const renderer = await open();
    try {
      const shadow = { id: "h", visible: true, kind: "outer" as const, blur: 8, spread: 0, offset_x: 5, offset_y: 5, color: { r: 0, g: 0, b: 0, a: 128 } };
      const node: Node = { ...layer("a", "root", [], 10, 30, [255, 0, 0]), surface: { shadows: [shadow] } };
      const shaded: Document = {
        ...document,
        manifest: { ...document.manifest, pages: [{ ...page, nodes: [layer("root", null, ["a"], 0, 100, [255, 255, 255]), node], ordered_root_ids: [{ value: "root" }] }] },
      };
      const blurred = renderer.vectorShapes!(shaded, 100, 100);
      expect(JSON.stringify(blurred.nodes)).toContain('"blur":4');
      const scene = renderer.vectorShapes!(shaded, 100, 100, { softPictures: true });
      expect(JSON.stringify(scene.nodes)).not.toContain('"blur"');
      expect(scene.losses).toEqual([{ layer: "a", what: "soft shadow", picture: true }]);
      expect(scene.pictures).toHaveLength(1);
    } finally {
      renderer.dispose();
    }
  });

  it("packs bytes into a zlib stream", async () => {
    const renderer = await open();
    try {
      const bytes = Uint8Array.from({ length: 4096 }, (_, at) => at >> 6);
      const packed = renderer.deflate!(bytes);
      expect(packed.length).toBeLessThan(1024);
      expect(new Uint8Array(inflateSync(packed))).toEqual(bytes);
    } finally {
      renderer.dispose();
    }
  });
});

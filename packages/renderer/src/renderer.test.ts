import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DocumentStore, PINNED_FONT_ID, toJson, type Document, type Geometry, type Id, type Layout, type Node, type SizeMode } from "@layouthero/core";
import { GEOMETRY_TOLERANCE_CSS_PX, openRustRenderer, type RustWasmHost } from "./index.ts";
import { decodeBase64 } from "./session.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const wasmPath = path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const required = process.env.M1_04_PARITY === "1";
const wasmReady = fs.existsSync(wasmPath);

function id(value: string): Id {
  return { value };
}

function makeNode(
  idValue: string,
  geometry: Geometry,
  layout: Layout,
  options: {
    kind?: Node["kind"];
    parentId?: string | null;
    children?: string[];
    sizeMode?: [SizeMode, SizeMode];
    min?: [number, number];
    max?: [number, number];
    visible?: boolean;
    paint?: Node["paint"];
    assetRef?: string | null;
    componentRef?: Id | null;
    overrides?: Record<string, unknown>;
  } = {},
): Node {
  return {
    id: id(idValue),
    kind: options.kind ?? "frame",
    name: idValue,
    parent_id: options.parentId ? id(options.parentId) : null,
    children: (options.children ?? []).map(id),
    visible: options.visible ?? true,
    locked: false,
    geometry,
    layout,
    size_mode: options.sizeMode ?? ["fixed", "fixed"],
    min: options.min ?? [0, 0],
    max: options.max ?? [10_000, 10_000],
    paint: options.paint ?? { kind: "solid", r: 20, g: 80, b: 160, a: 255 },
    asset_ref: options.assetRef ?? null,
    component_ref: options.componentRef ?? null,
    overrides: options.overrides ?? {},
    semantic_role: null,
  };
}

function makeDocument(
  nodes: Node[],
  orderedRootIds: string[],
  extras: { tokens?: Document["tokens"]; components?: Document["components"]; revision?: number } = {},
): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc-1"),
      project_id: id("proj-1"),
      title: "renderer-test",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      pages: [
        {
          id: id("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: orderedRootIds.map(id),
        },
      ],
      active_branch: null,
      revision: extras.revision ?? 3,
    },
    tokens: extras.tokens ?? [],
    components: extras.components ?? [],
  };
}

describe("browser-safe host contract", () => {
  it("exposes the 0.5 CSS px geometry tolerance", () => {
    expect(GEOMETRY_TOLERANCE_CSS_PX).toBe(0.5);
  });

  it("decodes base64 without Node Buffer", () => {
    const originalBuffer = (globalThis as { Buffer?: unknown }).Buffer;
    (globalThis as { Buffer?: unknown }).Buffer = undefined;
    try {
      expect(decodeBase64("")).toEqual(new Uint8Array(0));
      expect(decodeBase64("SGVsbG8=")).toEqual(new Uint8Array([72, 101, 108, 108, 111]));
      expect(decodeBase64("AQIDBA==")).toEqual(new Uint8Array([1, 2, 3, 4]));
    } finally {
      (globalThis as { Buffer?: unknown }).Buffer = originalBuffer;
    }
  });

  it("rejects empty or invalid WASM bytes without globalThis.LayoutHeroAbi", async () => {
    expect((globalThis as { LayoutHeroAbi?: unknown }).LayoutHeroAbi).toBeUndefined();
    await expect(openRustRenderer(new Uint8Array(0))).rejects.toThrow(/non-empty/);
    await expect(openRustRenderer(new Uint8Array([0, 1, 2, 3]))).rejects.toThrow();
  });

  it("validates session lifecycle, non-finite viewports, and invalid wire JSON without globals or Buffer", async () => {
    const originalBuffer = (globalThis as { Buffer?: unknown }).Buffer;
    (globalThis as { Buffer?: unknown }).Buffer = undefined;
    let disposedCount = 0;
    const mockHost: RustWasmHost = {
      projectPayload(payloadJson) {
        const req = JSON.parse(payloadJson) as { width: number; height: number };
        return {
          ok: true,
          revision: 3,
          width: req.width,
          height: req.height,
          layoutContentHash: "hash-1",
          nodes: [{ id: "root", kind: "frame", x: 0, y: 0, width: req.width, height: req.height, painted: true }],
          diagnostics: [],
          pngBase64: "iVBORw==",
          rgbaBase64: "AQIDBA==",
        };
      },
      projectFrame(payloadJson) {
        const req = JSON.parse(payloadJson) as { width: number; height: number };
        return {
          ok: true,
          revision: 3,
          width: req.width,
          height: req.height,
          layoutContentHash: "hash-1",
          nodes: [],
          diagnostics: [],
          stats: { mode: "full", drawn: 0, culled: 0, pixelsRedrawn: 0, fullRedraw: true, dirtyRects: [] },
          rgbaPtr: 0,
          rgbaLen: 4,
        };
      },
      rasterFrame() {
        return {
          ok: true,
          revision: 3,
          width: 10,
          height: 10,
          layoutContentHash: "hash-1",
          nodes: [],
          diagnostics: [],
          stats: { mode: "full", drawn: 0, culled: 0, pixelsRedrawn: 0, fullRedraw: true, dirtyRects: [] },
          rgbaPtr: 0,
          rgbaLen: 4,
        };
      },
      patchFrame() {
        throw new Error("patch not used in this test");
      },
      readRgba(_ptr, len) {
        return new Uint8Array([1, 2, 3, 4]).subarray(0, len);
      },
      hitTest(x, y) {
        return { ok: true, id: x >= 0 && y >= 0 ? "root" : null };
      },
      dispose() {
        disposedCount += 1;
      },
    };

    try {
      const renderer = await openRustRenderer(new Uint8Array([1]), {
        instantiateHost: async () => mockHost,
      });
      const doc = makeDocument(
        [makeNode("root", { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, { kind: "none" })],
        ["root"],
      );
      const before = toJson(doc);
      const scene = renderer.project(doc, 10, 10);
      expect(toJson(doc)).toBe(before);
      expect(scene.png).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
      expect(scene.rgba).toEqual(new Uint8Array([1, 2, 3, 4]));
      expect(renderer.hitTest(5, 5)).toBe("root");
      expect(() => renderer.project(doc, Number.NaN, 10)).toThrow(/non-finite/);
      expect(() => renderer.project(doc, 10, Number.POSITIVE_INFINITY)).toThrow(/non-finite/);
      expect(() => renderer.projectWire("{bad json", 10, 10)).toThrow();

      renderer.dispose();
      renderer.dispose();
      expect(disposedCount).toBe(1);
      expect(() => renderer.project(doc, 10, 10)).toThrow(/disposed/);
      expect(() => renderer.projectWire("{}", 10, 10)).toThrow(/disposed/);
      expect(() => renderer.hitTest(5, 5)).toThrow(/disposed/);
    } finally {
      (globalThis as { Buffer?: unknown }).Buffer = originalBuffer;
    }
  });
});

const withWasm = required || wasmReady || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

withWasm("Rust WASM renderer behavior and error paths", () => {
  function openWasm() {
    expect(fs.existsSync(wasmPath), `missing wasm ${wasmPath}`).toBe(true);
    return openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  }

  it("replays a selected GIF frame through rotation, opacity, mask, blend, filters and upper layers without changing stills", async () => {
    const fixtures = JSON.parse(fs.readFileSync(path.join(repo, "packages/core/src/__fixtures__/gif-cases.json"), "utf8")) as { name: string; bytes: string }[];
    const gif = Buffer.from(fixtures.find((fixture) => fixture.name === "short-delays")!.bytes, "base64");
    const second = gif.indexOf(Buffer.from([0x21, 0xf9, 4, 0, 2, 0, 0, 0]));
    expect(second).toBeGreaterThan(19);
    const secondAsStill = Buffer.concat([gif.subarray(0, 19), gif.subarray(second)]);
    const hash = "b".repeat(64);
    const upright = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotation: 0 });
    const make = (name: string, rect: Geometry, options?: Parameters<typeof makeNode>[3]) =>
      makeNode(name, rect, { kind: "none" }, options);
    const picture = make("picture", { ...upright(14, 14, 38, 36), rotation: 13 }, { kind: "image", assetRef: hash });
    picture.opacity = 0.7;
    picture.surface = {
      corners: { radii: [6, 6, 6, 6], smooth: 0, proportion_lock: true },
      mask: { mask_id: "mask", kind: "alpha" },
      blend: { mode: "multiply", isolated: false },
      blur: { kind: "layer", radius: 2 },
    };
    const mask = make("mask", upright(13, 14, 37, 39), { kind: "ellipse" });
    const top = make("top", upright(25, 26, 12, 12), { kind: "rect" });
    const background = make("background", upright(0, 0, 64, 64), { kind: "rect", paint: { kind: "solid", r: 220, g: 220, b: 220, a: 255 } });
    const doc = makeDocument([background, picture, mask, top], ["background", "picture", "mask", "top"]);
    doc.animated_pictures = [hash];
    const play = await openWasm();
    const still = await openWasm();
    const region = { x: 7, y: 8, width: 52, height: 50 };
    const options = { fullEffects: true, profile: "shapes", region } as const;
    try {
      expect(play.registerAsset!(hash, gif).ok).toBe(true);
      expect(play.registerAsset!(`motion:${hash}`, gif).ok).toBe(true);
      expect(still.registerAsset!(hash, gif).ok).toBe(true);
      const first = still.projectFrame!(doc, 64, 64, options).rgba.slice();
      play.projectFrame!(doc, 64, 64, { ...options, raster: false });
      const motion = play.keepMotionProjection!();
      expect(motion.bounds[hash]).toBeDefined();
      const next = motion.draw(region, { [hash]: 1 }).rgba.slice();
      expect(next).not.toEqual(first);
      expect(still.projectFrame!(doc, 64, 64, options).rgba).toEqual(first);
      expect(play.projectFrame!(doc, 64, 64, options).rgba).toEqual(first);
      expect(still.registerAsset!(hash, secondAsStill).ok).toBe(true);
      expect(still.projectFrame!(doc, 64, 64, options).rgba).toEqual(next);
      motion.dispose();
    } finally {
      play.dispose();
      still.dispose();
    }
  });

  it("positions a root node with viewport fill and preserves stable canonical IDs", async () => {
    const renderer = await openWasm();
    try {
      const root = makeNode(
        "root-fill",
        { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        { kind: "none" },
        { sizeMode: ["fill", "fill"] },
      );
      const doc = makeDocument([root], ["root-fill"], { revision: 9 });
      const scene = renderer.project(doc, 320, 240);
      expect(scene.revision).toBe(9);
      expect(scene.nodes).toHaveLength(1);
      expect(scene.nodes[0]).toMatchObject({
        id: "root-fill",
        kind: "frame",
        x: 0,
        y: 0,
        width: 320,
        height: 240,
        painted: true,
      });
    } finally {
      renderer.dispose();
    }
  });

  it("layouts row and column children with gap", async () => {
    const renderer = await openWasm();
    try {
      const c1 = makeNode("c1", { x: 0, y: 0, width: 100, height: 50, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "row-root" });
      const c2 = makeNode("c2", { x: 0, y: 0, width: 200, height: 50, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "row-root" });
      const rowRoot = makeNode(
        "row-root",
        { x: 0, y: 0, width: 500, height: 100, rotation: 0 },
        { kind: "row", gap: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
        { sizeMode: ["hug", "fixed"], children: ["c1", "c2"] },
      );
      const rowScene = renderer.project(makeDocument([rowRoot, c1, c2], ["row-root"]), 500, 100);
      expect(rowScene.nodes.find((n) => n.id === "c1")).toMatchObject({ x: 0, y: 0, width: 100, height: 50 });
      expect(rowScene.nodes.find((n) => n.id === "c2")).toMatchObject({ x: 110, y: 0, width: 200, height: 50 });

      const colC1 = makeNode("col-1", { x: 0, y: 0, width: 100, height: 50, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "col-root" });
      const colC2 = makeNode("col-2", { x: 0, y: 0, width: 100, height: 50, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "col-root" });
      const colRoot = makeNode(
        "col-root",
        { x: 0, y: 0, width: 100, height: 200, rotation: 0 },
        { kind: "column", gap: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
        { sizeMode: ["fixed", "hug"], children: ["col-1", "col-2"] },
      );
      const colScene = renderer.project(makeDocument([colRoot, colC1, colC2], ["col-root"]), 100, 200);
      expect(colScene.nodes.find((n) => n.id === "col-1")).toMatchObject({ x: 0, y: 0 });
      expect(colScene.nodes.find((n) => n.id === "col-2")).toMatchObject({ x: 0, y: 60 });
    } finally {
      renderer.dispose();
    }
  });

  it("projects wrap and grid layouts deterministically across 320, 390, 768, and 1440 widths via WASM", async () => {
    const renderer = await openWasm();
    try {
      const w1 = makeNode("w1", { x: 0, y: 0, width: 180, height: 20, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "wrap-root" });
      const w2 = makeNode("w2", { x: 0, y: 0, width: 180, height: 20, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "wrap-root" });
      const w3 = makeNode("w3", { x: 0, y: 0, width: 180, height: 20, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "wrap-root" });
      const wrapRoot = makeNode(
        "wrap-root",
        { x: 0, y: 0, width: 320, height: 80, rotation: 0 },
        { kind: "wrap", gap: 20, row_gap: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
        { parentId: "root", sizeMode: ["fill", "hug"], children: ["w1", "w2", "w3"] },
      );

      const g1 = makeNode("g1", { x: 0, y: 0, width: 40, height: 24, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "grid-root" });
      const g2 = makeNode("g2", { x: 0, y: 0, width: 40, height: 24, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "grid-root" });
      const g3 = makeNode("g3", { x: 0, y: 0, width: 40, height: 24, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "grid-root" });
      const gridRoot = makeNode(
        "grid-root",
        { x: 0, y: 0, width: 320, height: 80, rotation: 0 },
        { kind: "grid", columns: 2, gap: 16, row_gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "justify" },
        { parentId: "root", sizeMode: ["fill", "hug"], children: ["g1", "g2", "g3"] },
      );

      const root = makeNode(
        "root",
        { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
        { kind: "column", gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
        { sizeMode: ["fill", "hug"], children: ["wrap-root", "grid-root"] },
      );

      const doc = makeDocument([root, wrapRoot, w1, w2, w3, gridRoot, g1, g2, g3], ["root"]);
      const wrapHeights: number[] = [];
      for (const width of [320, 390, 768, 1440]) {
        const scene = renderer.projectShapes(doc, width, 400);
        expect(scene.diagnostics).toEqual([]);
        const wrapBox = scene.nodes.find((n) => n.id === "wrap-root")!;
        wrapHeights.push(Math.round(wrapBox.height));

        const g2Box = scene.nodes.find((n) => n.id === "g2")!;
        expect(g2Box.width).toBeCloseTo((width - 16) / 2, 2);
        expect(renderer.hitTest(g2Box.x + 10, g2Box.y + 10)).toBe("g2");
      }
      expect(wrapHeights).toEqual([80, 50, 20, 20]);
    } finally {
      renderer.dispose();
    }
  });

  it("produces deterministic layoutContentHash that changes when geometry changes", async () => {
    const renderer = await openWasm();
    try {
      const makeBoxDoc = (rootWidth: number) =>
        makeDocument(
          [
            makeNode("root", { x: 0, y: 0, width: rootWidth, height: 200, rotation: 0 }, { kind: "none" }, { children: ["child"] }),
            makeNode("child", { x: 10, y: 20, width: 100, height: 50, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "root" }),
          ],
          ["root"],
        );
      const r1 = renderer.project(makeBoxDoc(300), 400, 300);
      const r2 = renderer.project(makeBoxDoc(300), 400, 300);
      const r3 = renderer.project(makeBoxDoc(360), 400, 300);

      expect(typeof r1.layoutContentHash).toBe("string");
      expect(r1.layoutContentHash.length).toBeGreaterThan(0);
      expect(r1.layoutContentHash).toBe(r2.layoutContentHash);
      expect(r1.layoutContentHash).not.toBe(r3.layoutContentHash);
    } finally {
      renderer.dispose();
    }
  });

  it("hit-tests miss, single hit, topmost overlapping painted box, and skips hidden nodes", async () => {
    const renderer = await openWasm();
    try {
      const bottom = makeNode("bottom", { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "root" });
      const top = makeNode("top", { x: 25, y: 25, width: 50, height: 50, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "root" });
      const hidden = makeNode("hidden", { x: 30, y: 30, width: 20, height: 20, rotation: 0 }, { kind: "none" }, { kind: "rect", parentId: "root", visible: false });
      const root = makeNode(
        "root",
        { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        { kind: "none" },
        { children: ["bottom", "top", "hidden"] },
      );
      const scene = renderer.project(makeDocument([root, bottom, top, hidden], ["root"]), 120, 120);
      expect(scene.nodes.find((n) => n.id === "hidden")?.painted).toBe(false);
      expect(renderer.hitTest(115, 115)).toBeNull();
      expect(renderer.hitTest(10, 10)).toBe("bottom");
      expect(renderer.hitTest(40, 40)).toBe("top");
    } finally {
      renderer.dispose();
    }
  });

  it("exports valid PNG and straight RGBA8 buffers", async () => {
    const renderer = await openWasm();
    try {
      const root = makeNode("root", { x: 0, y: 0, width: 50, height: 50, rotation: 0 }, { kind: "none" });
      const scene = renderer.project(makeDocument([root], ["root"]), 100, 100);
      expect(scene.rgba).toHaveLength(100 * 100 * 4);
      expect(Array.from(scene.png.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect(String.fromCharCode(...scene.png.subarray(12, 16))).toBe("IHDR");
      expect(String.fromCharCode(...scene.png.subarray(scene.png.length - 8, scene.png.length - 4))).toBe("IEND");
    } finally {
      renderer.dispose();
    }
  });

  it("handles unsupported viewports, invalid documents, error recovery, and dispose", async () => {
    const renderer = await openWasm();
    try {
      expect(() => renderer.hitTest(10, 10)).toThrow(/disposed/);

      const doc = makeDocument(
        [makeNode("root", { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, { kind: "none" })],
        ["root"],
      );
      expect(renderer.project(doc, 80, 60).nodes[0].id).toBe("root");

      expect(() => renderer.project(doc, 80.5, 60)).toThrow(/fractional/);
      expect(() => renderer.hitTest(10, 10)).toThrow(/disposed/);

      expect(() => renderer.project(doc, 0, 60)).toThrow(/1\.\.=4096/);
      expect(() => renderer.project(doc, 4097, 60)).toThrow(/1\.\.=4096/);
      expect(() => renderer.project(doc, Number.NaN, 60)).toThrow(/non-finite/);

      const emptyRootsDoc = makeDocument([], []);
      expect(() => renderer.project(emptyRootsDoc, 80, 60)).toThrow();

      // Session remains usable for a subsequent valid projection after failed calls.
      const recovered = renderer.project(doc, 80, 60);
      expect(recovered.width).toBe(80);
      expect(renderer.hitTest(10, 10)).toBe("root");

      renderer.dispose();
      renderer.dispose();
      expect(() => renderer.project(doc, 80, 60)).toThrow(/disposed/);
      expect(() => renderer.hitTest(10, 10)).toThrow(/disposed/);
    } finally {
      renderer.dispose();
    }
  });

  it("reports explicit diagnostics for unsupported tokens, components, assets, overrides, and unknown fields", async () => {
    const renderer = await openWasm();
    try {
      const baseNode = makeNode("card", { x: 0, y: 0, width: 60, height: 40, rotation: 0 }, { kind: "none" }, {
        kind: "rect",
        parentId: "root",
        assetRef: "asset-1",
        overrides: { label: "x" },
      });
      const compNode = makeNode("comp-child", { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, { kind: "none" }, { kind: "rect" });
      const root = makeNode("root", { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, { kind: "none" }, {
        children: ["card"],
        componentRef: id("comp-1"),
      });
      const doc = makeDocument([root, baseNode], ["root"], {
        tokens: [
          { id: id("tok-1"), name: "bg", kind: { kind: "color" }, value: "#ffffff", alias: null },
        ],
        components: [
          { id: id("comp-1"), name: "Button", root_node_id: id("comp-child"), nodes: [compNode], overrides_whitelist: [] },
        ],
      });
      const scene = renderer.project(doc, 100, 100);
      const codes = scene.diagnostics.map((d) => d.code);
      expect(codes).toContain("UNSUPPORTED_TOKENS");
      expect(codes).toContain("UNSUPPORTED_COMPONENTS");
      expect(codes).toContain("UNSUPPORTED_COMPONENT_REF");
      expect(codes).toContain("UNSUPPORTED_ASSET");
      expect(codes).toContain("UNSUPPORTED_OVERRIDES");
      expect(scene.nodes.find((n) => n.id === "root")?.painted).toBe(false);
      expect(scene.nodes.find((n) => n.id === "card")?.painted).toBe(false);

      const wireWithUnknown = JSON.parse(
        toJson(
          makeDocument(
            [makeNode("rect-1", { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, { kind: "none" }, { kind: "rect" })],
            ["rect-1"],
          ),
        ),
      ) as { manifest: { pages: Array<{ nodes: Array<Record<string, unknown>> }> } };
      wireWithUnknown.manifest.pages[0].nodes[0].cornerRadius = 8;
      const unknownFieldScene = renderer.projectWire(JSON.stringify(wireWithUnknown), 60, 60);
      expect(unknownFieldScene.diagnostics.some((d) => d.code === "UNSUPPORTED_FIELD" && d.nodeId === "rect-1")).toBe(true);
      expect(unknownFieldScene.nodes[0].painted).toBe(false);
    } finally {
      renderer.dispose();
    }
  });

  it("renders text nodes created and updated via DocumentStore without using name as characters", async () => {
    const renderer = await openWasm();
    try {
      const root = makeNode(
        "canvas",
        { x: 0, y: 0, width: 96, height: 64, rotation: 0 },
        { kind: "none" },
        { paint: { kind: "solid", r: 240, g: 240, b: 240, a: 255 } },
      );
      const store = new DocumentStore({ document: makeDocument([root], ["canvas"]) });
      const textNode: Node = {
        ...makeNode(
          "title",
          { x: 16, y: 8, width: 48, height: 48, rotation: 0 },
          { kind: "none" },
          {
            kind: "text",
            parentId: "canvas",
            paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
          },
        ),
        name: "not-the-characters",
        text: { characters: "O", font_size: 36, font_id: PINNED_FONT_ID },
      };
      expect(
        store.applyBatch({
          expected_revision: store.getRevision(),
          operations: [{ kind: "CreateNode", node: textNode }],
        }).ok,
      ).toBe(true);

      const initialScene = renderer.projectShapes(store.getDocument(), 96, 64);
      expect(initialScene.nodes.find((n) => n.id === "title")?.painted).toBe(true);
      expect(initialScene.diagnostics).toEqual([]);

      expect(
        store.applyBatch({
          expected_revision: store.getRevision(),
          operations: [{ kind: "UpdateNode", id: id("title"), patch: { text: null } }],
        }).ok,
      ).toBe(true);
      const clearedScene = renderer.projectShapes(store.getDocument(), 96, 64);
      expect(clearedScene.nodes.find((n) => n.id === "title")?.painted).toBe(false);
      expect(clearedScene.diagnostics.some((d) => d.code === "MISSING_TEXT_CONTENT" && d.nodeId === "title")).toBe(true);
    } finally {
      renderer.dispose();
    }
  });

  it("enforces half-open text clipping, inherited frame clipping across groups, and clip-consistent hit testing", async () => {
    const renderer = await openWasm();
    try {
      const canvas = makeNode(
        "canvas",
        { x: 0, y: 0, width: 160, height: 120, rotation: 0 },
        { kind: "none" },
        {
          paint: { kind: "solid", r: 240, g: 240, b: 240, a: 255 },
          children: ["outer_frame", "free_group", "clip_text"],
        },
      );
      const outerFrame = makeNode(
        "outer_frame",
        { x: 10, y: 10, width: 40, height: 30, rotation: 0 },
        { kind: "none" },
        {
          kind: "frame",
          parentId: "canvas",
          paint: { kind: "none" },
          children: ["mid_group"],
        },
      );
      const midGroup = makeNode(
        "mid_group",
        { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        { kind: "none" },
        {
          kind: "group",
          parentId: "outer_frame",
          paint: { kind: "none" },
          children: ["clipped_child"],
        },
      );
      const clippedChild = makeNode(
        "clipped_child",
        { x: 20, y: 15, width: 40, height: 30, rotation: 0 },
        { kind: "none" },
        {
          kind: "rect",
          parentId: "mid_group",
          paint: { kind: "solid", r: 210, g: 50, b: 50, a: 255 },
        },
      );
      const freeGroup = makeNode(
        "free_group",
        { x: 80, y: 10, width: 10, height: 10, rotation: 0 },
        { kind: "none" },
        {
          kind: "group",
          parentId: "canvas",
          paint: { kind: "none" },
          children: ["unclipped_child"],
        },
      );
      const unclippedChild = makeNode(
        "unclipped_child",
        { x: 0, y: 0, width: 30, height: 25, rotation: 0 },
        { kind: "none" },
        {
          kind: "rect",
          parentId: "free_group",
          paint: { kind: "solid", r: 20, g: 130, b: 70, a: 255 },
        },
      );
      const clipText: Node = {
        ...makeNode(
          "clip_text",
          { x: 12, y: 60, width: 24, height: 18, rotation: 0 },
          { kind: "none" },
          {
            kind: "text",
            parentId: "canvas",
            paint: { kind: "solid", r: 15, g: 23, b: 42, a: 255 },
          },
        ),
        text: { characters: "MMMMMM", font_size: 24, font_id: PINNED_FONT_ID },
      };

      const scene = renderer.projectShapes(
        makeDocument([canvas, outerFrame, midGroup, clippedChild, freeGroup, unclippedChild, clipText], ["canvas"]),
        160,
        120,
      );

      // Clipped child is painted in [30, 50) x [25, 40) and clipped outside outer_frame [10, 50) x [10, 40)
      const pixelAt = (x: number, y: number) => {
        const i = (y * 160 + x) * 4;
        return Array.from(scene.rgba.subarray(i, i + 4));
      };
      expect(pixelAt(40, 30)).toEqual([210, 50, 50, 255]);
      expect(pixelAt(49, 39)).toEqual([210, 50, 50, 255]);
      expect(pixelAt(50, 30)).toEqual([240, 240, 240, 255]);
      expect(pixelAt(40, 40)).toEqual([240, 240, 240, 255]);
      expect(renderer.hitTest(40, 30)).toBe("clipped_child");
      expect(renderer.hitTest(49, 39)).toBe("clipped_child");
      expect(renderer.hitTest(50, 30)).toBe("canvas");
      expect(renderer.hitTest(40, 40)).toBe("canvas");

      // Group does not clip its children unless an ancestor frame clips them
      expect(pixelAt(100, 25)).toEqual([20, 130, 70, 255]);
      expect(renderer.hitTest(100, 25)).toBe("unclipped_child");

      // Half-open text clipping: 0 ink bleed on x=36 or y=78
      let bleed = 0;
      for (let y = 60; y <= 78; y += 1) {
        if (pixelAt(36, y)[0] === 15) bleed += 1;
      }
      for (let x = 12; x < 36; x += 1) {
        if (pixelAt(x, 78)[0] === 15) bleed += 1;
      }
      expect(bleed).toBe(0);
    } finally {
      renderer.dispose();
    }
  });

  it("supports OFL Hebrew/Arabic fallback, mixed RTL Bidi, word wrap, and explicit missing-glyph diagnostics", async () => {
    const renderer = await openWasm();
    try {
      const canvas = makeNode(
        "canvas",
        { x: 0, y: 0, width: 220, height: 180, rotation: 0 },
        { kind: "none" },
        {
          paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
          children: ["heb", "arb", "rlm", "ltr_ref", "wrap_ltr", "missing"],
        },
      );
      const makeText = (idVal: string, x: number, y: number, w: number, h: number, chars: string, fontSize = 18): Node => ({
        ...makeNode(
          idVal,
          { x, y, width: w, height: h, rotation: 0 },
          { kind: "none" },
          { kind: "text", parentId: "canvas", paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } },
        ),
        text: { characters: chars, font_size: fontSize, font_id: PINNED_FONT_ID },
      });

      const heb = makeText("heb", 10, 8, 100, 26, "שלום 12");
      const arb = makeText("arb", 115, 8, 95, 26, "مرحبا");
      const rlm = makeText("rlm", 10, 40, 140, 24, "\u200F12 abc 34");
      const ltrRef = makeText("ltr_ref", 10, 70, 140, 24, "12 abc 34");
      const wrapLtr = makeText("wrap_ltr", 10, 100, 50, 48, "AAAA BBBB");
      const missing = makeText("missing", 70, 100, 140, 28, "Hi \u2603 漢字");

      const scene = renderer.projectShapes(
        makeDocument([canvas, heb, arb, rlm, ltrRef, wrapLtr, missing], ["canvas"]),
        220,
        180,
      );

      expect(scene.nodes.every((n) => n.painted)).toBe(true);
      expect(scene.diagnostics.some((d) => d.code === "FONT_FALLBACK" && d.nodeId === "heb" && d.message.includes("noto-sans-hebrew-3.001"))).toBe(true);
      expect(scene.diagnostics.some((d) => d.code === "FONT_FALLBACK" && d.nodeId === "arb" && d.message.includes("amiri-regular-1.001"))).toBe(true);
      expect(scene.diagnostics.some((d) => d.code === "MISSING_GLYPH" && d.nodeId === "missing" && d.message.includes("U+2603"))).toBe(true);
      expect(scene.diagnostics.some((d) => d.code === "MISSING_GLYPH" && d.nodeId !== "missing")).toBe(false);

      const inkInRect = (x0: number, y0: number, x1: number, y1: number) => {
        let count = 0;
        let maxY = -1;
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            if (scene.rgba[(y * 220 + x) * 4] < 128) {
              count += 1;
              maxY = Math.max(maxY, y);
            }
          }
        }
        return { count, maxY };
      };

      // Hebrew and Arabic render real right-aligned ink
      expect(inkInRect(60, 8, 110, 34).count).toBeGreaterThan(80);
      expect(inkInRect(150, 8, 210, 34).count).toBeGreaterThan(60);
      // RLM mixed RTL Bidi puts ink on the right half unlike LTR reference
      expect(inkInRect(100, 40, 150, 64).count).toBeGreaterThan(40);
      expect(inkInRect(100, 70, 150, 94).count).toBe(0);
      // Word wrap puts second word on line 2 (y > 122)
      expect(inkInRect(10, 122, 60, 148).count).toBeGreaterThan(40);
    } finally {
      renderer.dispose();
    }
  });
});

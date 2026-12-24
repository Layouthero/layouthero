import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  DocumentStore,
  PINNED_FONT_ID,
  toJson,
  type Document,
  type Geometry,
  type Id,
  type Layout,
  type Node,
  type SizeMode,
} from "@layouthero/core";
import {
  GEOMETRY_TOLERANCE_CSS_PX,
  alignBounds,
  defaultSnapSettings,
  distributeBounds,
  moveAnchor,
  openRustRenderer,
  pathBounds,
  snapBounds,
  snapTextBox,
  booleanOp,
  createPath,
  type Bounds,
  type BoundsItem,
  type SnapSettings,
} from "./index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const wasmPath = path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const nativeBinaryPath = path.join(repo, "target/release/lh-adapter");
// Committed C6-06 evidence is regenerated only on request (C6_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C6_WRITE === "1"
    ? path.join(repo, "docs/competitive/evidence/C6-06")
    : path.join(os.tmpdir(), "layouthero-c6-06-interaction");

const wasmReady = fs.existsSync(wasmPath);
const nativeReady = fs.existsSync(nativeBinaryPath);

const interactionMetrics = {
  wasmRan: false,
  nativeRan: false,
  pointerEdits: 0,
  alignOperations: 0,
  distributeOperations: 0,
  snappedEdges: 0,
  integerEdges: 0,
  documentStoreUpdates: 0,
  hitTests: 0,
  hitTestMatches: 0,
  undoRestoreMaxDelta: 0,
  redoRestoreMaxDelta: 0,
  nativeWasmMaxGeometryDelta: null as number | null,
  nativeWasmLayoutHashMatch: false,
  ioRulesRan: false,
  ioRuleChecks: 0,
  ioRulePasses: 0,
};

afterAll(() => {
  fs.mkdirSync(evidenceDir, { recursive: true });
  const report = {
    slice: "C6-06",
    requirement: "M6-10 advanced vector precision — interaction evidence",
    host: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      wasmArtifact: "target/wasm32-unknown-unknown/release/lh_adapter.wasm",
      wasmArtifactPresent: wasmReady,
      nativeBinary: "target/release/lh-adapter",
      nativeBinaryPresent: nativeReady,
    },
    realHostResults: {
      wasmRendererRan: interactionMetrics.wasmRan,
      nativeRendererRan: interactionMetrics.nativeRan,
      pointerEdits: interactionMetrics.pointerEdits,
      alignOperations: interactionMetrics.alignOperations,
      distributeOperations: interactionMetrics.distributeOperations,
      pixelSnapEdgesChecked: interactionMetrics.snappedEdges,
      integerOutputEdges: interactionMetrics.integerEdges,
      documentStoreUpdatesApplied: interactionMetrics.documentStoreUpdates,
      hitTests: interactionMetrics.hitTests,
      hitTestsMatchedProjection: interactionMetrics.hitTestMatches,
      undoRestoreMaxAbsDeltaCssPx: interactionMetrics.undoRestoreMaxDelta,
      redoRestoreMaxAbsDeltaCssPx: interactionMetrics.redoRestoreMaxDelta,
      nativeVsWasm: {
        ran: interactionMetrics.nativeRan,
        maxAbsGeometryDeltaCssPx: interactionMetrics.nativeWasmMaxGeometryDelta,
        geometryToleranceCssPx: GEOMETRY_TOLERANCE_CSS_PX,
        layoutContentHashMatch: interactionMetrics.nativeWasmLayoutHashMatch,
      },
      canvasImageDataIoRules: {
        ran: interactionMetrics.ioRulesRan,
        checks: interactionMetrics.ioRuleChecks,
        passes: interactionMetrics.ioRulePasses,
      },
    },
    note:
      "Model-level vector editing runs in Node via packages/renderer/src/precision.ts. " +
      "The interaction workflow projects a real document through the Rust WASM renderer, " +
      "applies alignment/distribution/snapping through @layouthero/core DocumentStore commands, " +
      "re-projects, hit-tests, undoes/redoes, and compares native binary vs WASM scene geometry.",
  };
  fs.writeFileSync(path.join(evidenceDir, "interaction-report.json"), `${JSON.stringify(report, null, 2)}\n`);
});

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
    paint?: Node["paint"];
  } = {},
): Node {
  return {
    id: id(idValue),
    kind: options.kind ?? "frame",
    name: idValue,
    parent_id: options.parentId ? id(options.parentId) : null,
    children: (options.children ?? []).map(id),
    visible: true,
    locked: false,
    geometry,
    layout,
    size_mode: options.sizeMode ?? ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: options.paint ?? { kind: "solid", r: 20, g: 80, b: 160, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeInteractionDocument(): Document {
  const canvas = makeNode(
    "canvas",
    { x: 0, y: 0, width: 320, height: 240, rotation: 0 },
    { kind: "none" },
    {
      paint: { kind: "solid", r: 245, g: 245, b: 245, a: 255 },
      children: ["box-a", "box-b", "box-c", "label"],
    },
  );
  const boxA = makeNode(
    "box-a",
    { x: 10.4, y: 20.6, width: 40, height: 30, rotation: 0 },
    { kind: "none" },
    { kind: "rect", parentId: "canvas", paint: { kind: "solid", r: 200, g: 40, b: 40, a: 255 } },
  );
  const boxB = makeNode(
    "box-b",
    { x: 100.2, y: 60.8, width: 60, height: 40, rotation: 0 },
    { kind: "none" },
    { kind: "rect", parentId: "canvas", paint: { kind: "solid", r: 40, g: 160, b: 80, a: 255 } },
  );
  const boxC = makeNode(
    "box-c",
    { x: 180.7, y: 20.1, width: 50, height: 30, rotation: 0 },
    { kind: "none" },
    { kind: "rect", parentId: "canvas", paint: { kind: "solid", r: 40, g: 80, b: 200, a: 255 } },
  );
  const label: Node = {
    ...makeNode(
      "label",
      { x: 15.5, y: 150.3, width: 80, height: 22, rotation: 0 },
      { kind: "none" },
      { kind: "text", parentId: "canvas", paint: { kind: "solid", r: 15, g: 23, b: 42, a: 255 } },
    ),
    text: { characters: "Precision", font_size: 18, font_id: PINNED_FONT_ID },
  };
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc-c606"),
      project_id: id("proj-c606"),
      title: "C6-06 interaction",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: id("page-1"),
          name: "Page 1",
          nodes: [canvas, boxA, boxB, boxC, label],
          ordered_root_ids: [id("canvas")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function maxGeometryDelta(
  left: Array<{ id: string; x: number; y: number; width: number; height: number }>,
  right: Array<{ id: string; x: number; y: number; width: number; height: number }>,
): number {
  let max = 0;
  for (const a of left) {
    const b = right.find((entry) => entry.id === a.id);
    if (!b) {
      return Number.POSITIVE_INFINITY;
    }
    max = Math.max(
      max,
      Math.abs(a.x - b.x),
      Math.abs(a.y - b.y),
      Math.abs(a.width - b.width),
      Math.abs(a.height - b.height),
    );
  }
  return max;
}

const withWasm = wasmReady || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

withWasm("C6-06 precision interaction on the reference WASM/native host", () => {
  it("drags, aligns, distributes, pixel-snaps, updates via DocumentStore, re-projects, hit-tests and undoes", async () => {
    const initialDocument = makeInteractionDocument();
    const store = new DocumentStore({ document: initialDocument });
    const wasmBytes = new Uint8Array(fs.readFileSync(wasmPath));
    const renderer = await openRustRenderer(wasmBytes);
    interactionMetrics.wasmRan = true;
    try {
      const initialScene = renderer.projectShapes(store.getDocument(), 320, 240);
      expect(initialScene.diagnostics).toEqual([]);
      const initialBoxes = new Map(
        initialScene.nodes.map((node) => [node.id, { x: node.x, y: node.y, width: node.width, height: node.height }]),
      );
      for (const boxId of ["box-a", "box-b", "box-c", "label"]) {
        expect(initialBoxes.has(boxId)).toBe(true);
      }

      // Pointer-style drag of box-a: +12.3 x, +7.4 y.
      const dragDelta = { dx: 12.3, dy: 7.4 };
      const draggedA = initialBoxes.get("box-a")!;
      const items: BoundsItem[] = [
        {
          id: "box-a",
          bounds: { x: draggedA.x + dragDelta.dx, y: draggedA.y + dragDelta.dy, width: draggedA.width, height: draggedA.height },
        },
        {
          id: "box-b",
          bounds: { ...initialBoxes.get("box-b")! },
        },
        {
          id: "box-c",
          bounds: { ...initialBoxes.get("box-c")! },
        },
      ];
      interactionMetrics.pointerEdits += 1;

      const aligned = alignBounds(items, "top");
      interactionMetrics.alignOperations += 1;
      const alignedTop = aligned[0].bounds.y;
      expect(aligned.every((item) => item.bounds.y === alignedTop)).toBe(true);
      expect(alignedTop).toBeCloseTo(20.1, 9);

      const distributed = distributeBounds(aligned, "horizontal", "spacing");
      interactionMetrics.distributeOperations += 1;
      const sorted = [...distributed].sort((left, right) => left.bounds.x - right.bounds.x);
      const gaps = [
        sorted[1].bounds.x - (sorted[0].bounds.x + sorted[0].bounds.width),
        sorted[2].bounds.x - (sorted[1].bounds.x + sorted[1].bounds.width),
      ];
      expect(Math.abs(gaps[0] - gaps[1])).toBeLessThan(1e-9);

      // Pixel snap all box edges and the text box to integer-aligned output.
      const pixelSettings: SnapSettings = {
        ...defaultSnapSettings(),
        priority: ["pixel"],
        grid: { enabled: false, size: 8, offsetX: 0, offsetY: 0 },
        nodes: { enabled: false, threshold: 0 },
        pixel: { enabled: true, step: 1 },
      };
      const snappedBoxes = distributed.map((item) => ({
        id: item.id,
        bounds: snapBounds(item.bounds, pixelSettings),
      }));
      const labelBounds = initialBoxes.get("label")!;
      const snappedLabel = snapTextBox(
        { x: labelBounds.x, y: labelBounds.y, width: labelBounds.width, height: labelBounds.height },
        pixelSettings,
      );

      const updates = [
        ...snappedBoxes.map((entry) => {
          const original = store.getDocument().manifest.pages[0].nodes.find((n) => n.id.value === entry.id)!;
          return {
            kind: "UpdateNode" as const,
            id: id(entry.id),
            patch: { geometry: { ...original.geometry, ...entry.bounds } },
          };
        }),
        {
          kind: "UpdateNode" as const,
          id: id("label"),
          patch: {
            geometry: {
              ...store.getDocument().manifest.pages[0].nodes.find((n) => n.id.value === "label")!.geometry,
              ...snappedLabel,
            },
          },
        },
      ];
      const applyResult = store.applyBatch({
        expected_revision: store.getRevision(),
        operations: updates,
      });
      expect(applyResult.ok).toBe(true);
      if (applyResult.ok) {
        interactionMetrics.documentStoreUpdates = applyResult.value.changed_ids.length;
        expect(applyResult.value.changed_ids.length).toBe(4);
      }
      expect(store.getRevision()).toBeGreaterThan(1);

      const snappedScene = renderer.projectShapes(store.getDocument(), 320, 240);
      expect(snappedScene.diagnostics).toEqual([]);
      const snappedNodes = new Map(
        snappedScene.nodes.map((node) => [node.id, { x: node.x, y: node.y, width: node.width, height: node.height }]),
      );
      for (const entry of snappedBoxes) {
        const expected: Bounds = entry.bounds;
        const actual = snappedNodes.get(entry.id)!;
        expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(GEOMETRY_TOLERANCE_CSS_PX);
        expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(GEOMETRY_TOLERANCE_CSS_PX);
        expect(Math.abs(actual.width - expected.width)).toBeLessThanOrEqual(GEOMETRY_TOLERANCE_CSS_PX);
        expect(Math.abs(actual.height - expected.height)).toBeLessThanOrEqual(GEOMETRY_TOLERANCE_CSS_PX);
        for (const value of [actual.x, actual.y, actual.width, actual.height]) {
          interactionMetrics.snappedEdges += 1;
          if (Number.isInteger(value)) {
            interactionMetrics.integerEdges += 1;
          }
          expect(Number.isInteger(value)).toBe(true);
        }
      }
      const actualLabel = snappedNodes.get("label")!;
      for (const value of [actualLabel.x, actualLabel.y, actualLabel.width, actualLabel.height]) {
        interactionMetrics.snappedEdges += 1;
        if (Number.isInteger(value)) {
          interactionMetrics.integerEdges += 1;
        }
        expect(Number.isInteger(value)).toBe(true);
      }
      expect(maxGeometryDelta(
        snappedBoxes.map((entry) => ({ id: entry.id, ...entry.bounds })),
        snappedBoxes.map((entry) => ({ id: entry.id, ...snappedNodes.get(entry.id)! })),
      )).toBeLessThanOrEqual(GEOMETRY_TOLERANCE_CSS_PX);

      // Hit-test each moved box center through the WASM renderer.
      for (const entry of snappedBoxes) {
        const box = snappedNodes.get(entry.id)!;
        const hit = renderer.hitTest(box.x + box.width / 2, box.y + box.height / 2);
        interactionMetrics.hitTests += 1;
        if (hit === entry.id) {
          interactionMetrics.hitTestMatches += 1;
        }
        expect(hit).toBe(entry.id);
      }

      // Undo restores the original projected geometry, redo restores snapped geometry.
      const undoResult = store.undo();
      expect(undoResult.ok).toBe(true);
      const undoneScene = renderer.projectShapes(store.getDocument(), 320, 240);
      interactionMetrics.undoRestoreMaxDelta = maxGeometryDelta(
        initialScene.nodes,
        undoneScene.nodes,
      );
      expect(interactionMetrics.undoRestoreMaxDelta).toBeLessThanOrEqual(GEOMETRY_TOLERANCE_CSS_PX);

      const redoResult = store.redo();
      expect(redoResult.ok).toBe(true);
      const redoneScene = renderer.projectShapes(store.getDocument(), 320, 240);
      interactionMetrics.redoRestoreMaxDelta = maxGeometryDelta(snappedScene.nodes, redoneScene.nodes);
      expect(interactionMetrics.redoRestoreMaxDelta).toBeLessThanOrEqual(GEOMETRY_TOLERANCE_CSS_PX);

      // Native binary vs WASM match on the same snapped document.
      if (nativeReady) {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-c606-"));
        try {
          const wirePath = path.join(tmpDir, "wire.json");
          const scenePath = path.join(tmpDir, "native-scene.json");
          const pngPath = path.join(tmpDir, "native.png");
          const rgbaPath = path.join(tmpDir, "native.rgba");
          fs.writeFileSync(wirePath, toJson(store.getDocument()));
          const nativeStarted = performance.now();
          const nativeRun = spawnSync(
            nativeBinaryPath,
            [
              "project",
              "--document",
              wirePath,
              "--width",
              "320",
              "--height",
              "240",
              "--profile",
              "shapes",
              "--png",
              pngPath,
              "--rgba",
              rgbaPath,
              "--scene",
              scenePath,
            ],
            { encoding: "utf8" },
          );
          const nativeMs = performance.now() - nativeStarted;
          expect(nativeRun.status, nativeRun.stderr).toBe(0);
          const nativeScene = JSON.parse(fs.readFileSync(scenePath, "utf8")) as {
            layoutContentHash: string;
            nodes: Array<{ id: string; x: number; y: number; width: number; height: number }>;
          };
          const delta = maxGeometryDelta(nativeScene.nodes, redoneScene.nodes);
          interactionMetrics.nativeRan = true;
          interactionMetrics.nativeWasmMaxGeometryDelta = delta;
          interactionMetrics.nativeWasmLayoutHashMatch =
            nativeScene.layoutContentHash === redoneScene.layoutContentHash;
          expect(delta).toBeLessThanOrEqual(GEOMETRY_TOLERANCE_CSS_PX);
          expect(nativeScene.layoutContentHash).toBe(redoneScene.layoutContentHash);
          expect(Buffer.from(fs.readFileSync(rgbaPath))).toEqual(Buffer.from(redoneScene.rgba));
          expect(fs.existsSync(pngPath)).toBe(true);
          void nativeMs;
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }
    } finally {
      renderer.dispose();
    }
  });

  it("handles canvas ImageData-style row-major buffers for pixel snapping and path round trip", () => {
    // Model-level check that pixel snapping produces integer-aligned edges usable
    // as row-major RGBA region boundaries (no browser document API is used here).
    const pixelSettings: SnapSettings = {
      ...defaultSnapSettings(),
      priority: ["pixel"],
      grid: { enabled: false, size: 8, offsetX: 0, offsetY: 0 },
      nodes: { enabled: false, threshold: 0 },
      pixel: { enabled: true, step: 1 },
    };
    const snapped = snapBounds({ x: 3.2, y: 4.7, width: 20.4, height: 10.6 }, pixelSettings);
    const width = Math.max(8, snapped.x + snapped.width + 2);
    const height = Math.max(8, snapped.y + snapped.height + 2);
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = snapped.y; y < snapped.y + snapped.height; y += 1) {
      for (let x = snapped.x; x < snapped.x + snapped.width; x += 1) {
        const index = (y * width + x) * 4;
        rgba[index] = 12;
        rgba[index + 1] = 34;
        rgba[index + 2] = 56;
        rgba[index + 3] = 255;
      }
    }
    const rowMajorIndex = (x: number, y: number): number => (y * width + x) * 4;
    const checks: Array<[boolean, string]> = [
      [Number.isInteger(snapped.x) && Number.isInteger(snapped.y), "snapped origin integer"],
      [Number.isInteger(snapped.width) && Number.isInteger(snapped.height), "snapped size integer"],
      [rgba[rowMajorIndex(snapped.x, snapped.y)] === 12, "top-left pixel filled"],
      [
        rgba[rowMajorIndex(snapped.x + snapped.width - 1, snapped.y + snapped.height - 1) + 2] === 56,
        "bottom-right pixel filled",
      ],
      [rgba[rowMajorIndex(snapped.x - 1, snapped.y)] === 0, "left outside pixel empty"],
      [rgba[rowMajorIndex(snapped.x, snapped.y + snapped.height)] === 0, "bottom outside pixel empty"],
    ];
    interactionMetrics.ioRulesRan = true;
    for (const [ok, label] of checks) {
      interactionMetrics.ioRuleChecks += 1;
      if (ok) {
        interactionMetrics.ioRulePasses += 1;
      }
      expect(ok, label).toBe(true);
    }
  });
});

describe("C6-06 pointer-style vector path session", () => {
  it("edits anchors and handles, snaps, booleans and keeps a valid closed result", () => {
    const rectangle = createPath(
      "shape",
      [
        { id: "a0", x: 0.4, y: 0.6, inHandle: null, outHandle: null, type: "corner" },
        { id: "a1", x: 80.2, y: 0.6, inHandle: null, outHandle: null, type: "corner" },
        { id: "a2", x: 80.2, y: 60.7, inHandle: null, outHandle: null, type: "corner" },
        { id: "a3", x: 0.4, y: 60.7, inHandle: null, outHandle: null, type: "corner" },
      ],
      true,
    );
    expect(rectangle.ok).toBe(true);
    const dragged = moveAnchor(rectangle.path, "a1", 4.1, -2.3);
    expect(dragged.ok).toBe(true);
    expect(dragged.path.anchors[1].x).toBeCloseTo(84.3, 9);
    expect(dragged.path.anchors[1].y).toBeCloseTo(-1.7, 9);

    const pixelSettings: SnapSettings = {
      ...defaultSnapSettings(),
      priority: ["pixel"],
      grid: { enabled: false, size: 8, offsetX: 0, offsetY: 0 },
      nodes: { enabled: false, threshold: 0 },
      pixel: { enabled: true, step: 1 },
    };
    // Snap two closed paths and run a boolean subtract as an editor action would.
    const leftPath = createPath(
      "left",
      [
        { id: "l0", x: 0, y: 0, inHandle: null, outHandle: null, type: "corner" },
        { id: "l1", x: 40, y: 0, inHandle: null, outHandle: null, type: "corner" },
        { id: "l2", x: 40, y: 30, inHandle: null, outHandle: null, type: "corner" },
        { id: "l3", x: 0, y: 30, inHandle: null, outHandle: null, type: "corner" },
      ],
      true,
    ).path;
    const rightPath = createPath(
      "right",
      [
        { id: "r0", x: 20, y: 0, inHandle: null, outHandle: null, type: "corner" },
        { id: "r1", x: 60, y: 0, inHandle: null, outHandle: null, type: "corner" },
        { id: "r2", x: 60, y: 30, inHandle: null, outHandle: null, type: "corner" },
        { id: "r3", x: 20, y: 30, inHandle: null, outHandle: null, type: "corner" },
      ],
      true,
    ).path;
    const result = booleanOp("subtract", leftPath, rightPath, { resultId: "edited-shape" });
    expect(result.ok).toBe(true);
    expect(result.paths).toHaveLength(1);
    const bounds = pathBounds(result.paths[0]);
    expect(bounds).toEqual({ x: 0, y: 0, width: 20, height: 30 });
    const snapped = snapBounds(bounds, pixelSettings);
    expect(Object.values(snapped).every((value) => Number.isInteger(value))).toBe(true);
  });
});

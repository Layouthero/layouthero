/**
 * @vitest-environment node
 *
 * M6-10.04: align, distribute and rotate against the real engine scene, applied through the
 * document store so undo and the authored (parent-relative) geometry are checked too.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DocumentStore, fromJson, type Document, type Node, type NodePatch } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { getLocaleSnapshot, setLocale } from "../i18n/index.ts";
import { buildArrange, type ArrangeAction } from "./arrange.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { createFrameCommand, createRectCommand } from "./frameCommand.ts";
import { turnedBounds } from "./turnedBox.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const fixturePath = path.join(repoDir, "benchmarks/native/adapter/fixtures/m1-09-ellipse.json");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

let renderer: RustRenderer;

function setup() {
  const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixturePath, "utf8")) });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  const page = () => store.getDocument().manifest.pages[0]!;
  const node = (id: string): Node => page().nodes.find((n) => n.id.value === id)!;
  const apply = (operations: Parameters<typeof applyCanvasCommand>[1]["operations"]) => {
    const applied = applyCanvasCommand(store, {
      expected_revision: store.getDocument().manifest.revision,
      operations,
    });
    if (!applied.ok) throw new Error(applied.error.message);
  };
  const add = (
    make: typeof createRectCommand | typeof createFrameCommand,
    geometry: { x: number; y: number; width: number; height: number },
    parentId?: string,
  ): string => {
    const built = make({ document: store.getDocument(), pageId, name: `n${page().nodes.length}`, geometry });
    if (!built.ok) throw new Error(built.message);
    const applied = applyCanvasCommand(store, built.batch);
    if (!applied.ok) throw new Error(applied.error.message);
    if (parentId) apply([{ kind: "MoveNode", id: { value: built.nodeId }, parent_id: { value: parentId } }]);
    return built.nodeId;
  };
  const patch = (id: string, change: NodePatch) => apply([{ kind: "UpdateNode", id: { value: id }, patch: change }]);
  const scene = (document: Document = store.getDocument()) => renderer.projectShapes(document, 800, 600);
  const box = (id: string) => scene().nodes.find((n) => n.id === id)!;
  const run = (selection: string[], action: ArrangeAction) => {
    const revision = store.getDocument().manifest.revision;
    const built = buildArrange({
      document: store.getDocument(),
      pageId,
      selection,
      sceneNodes: scene().nodes,
      action,
    });
    if (built.ok && built.batch.operations.length > 0) {
      const applied = applyCanvasCommand(store, built.batch);
      if (!applied.ok) throw new Error(applied.error.message);
      expect(store.getDocument().manifest.revision).toBe(revision + 1);
    }
    return built;
  };
  const geometries = () => page().nodes.map((n) => [n.id.value, { ...n.geometry }]);
  return { store, node, add, patch, box, run, scene, geometries };
}

/** A pen path: the kind the engine draws rotated. */
const SEGMENT = { curves: [{ id: "c1", p0: { x: 0, y: 0 }, c1: { x: 10, y: 0 }, c2: { x: 40, y: 20 }, p1: { x: 40, y: 20 } }], path_open: true };

withWasm("arrange on the real engine", () => {
  beforeAll(async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  });
  afterAll(() => renderer.dispose());

  it("distributes three layers of different widths with an equal gap, in one undo step", () => {
    const s = setup();
    const a = s.add(createRectCommand, { x: 300, y: 10, width: 30, height: 20 });
    const b = s.add(createRectCommand, { x: 350, y: 40, width: 70, height: 20 });
    const c = s.add(createRectCommand, { x: 500, y: 70, width: 110, height: 20 });
    const before = s.geometries();

    expect(s.run([c, a, b], { kind: "distribute", axis: "horizontal" }).ok).toBe(true);
    const [A, B, C] = [s.box(a), s.box(b), s.box(c)];
    expect(B.x - (A.x + A.width)).toBeCloseTo(C.x - (B.x + B.width), 3);
    expect([A.x, C.x]).toEqual([300, 500]);

    expect(s.store.undo().ok).toBe(true);
    expect(s.geometries()).toEqual(before);
  });

  it("aligns in all six directions against the selection", () => {
    const edges = {
      left: (r: { x: number }) => r.x,
      right: (r: { x: number; width: number }) => r.x + r.width,
      hcenter: (r: { x: number; width: number }) => r.x + r.width / 2,
      top: (r: { y: number }) => r.y,
      bottom: (r: { y: number; height: number }) => r.y + r.height,
      vcenter: (r: { y: number; height: number }) => r.y + r.height / 2,
    } as const;
    for (const [mode, edge] of Object.entries(edges)) {
      const s = setup();
      const a = s.add(createRectCommand, { x: 300, y: 300, width: 30, height: 20 });
      const b = s.add(createRectCommand, { x: 360, y: 350, width: 90, height: 60 });
      expect(s.run([a, b], { kind: "align", mode: mode as keyof typeof edges }).ok, mode).toBe(true);
      expect((edge as (r: object) => number)(s.box(a)), mode).toBeCloseTo((edge as (r: object) => number)(s.box(b)), 3);
    }
  });

  it("aligns nested layers in page coordinates and a single layer inside its frame", () => {
    const s = setup();
    const frame = s.add(createFrameCommand, { x: 200, y: 200, width: 300, height: 200 });
    const child = s.add(createRectCommand, { x: 40, y: 30, width: 50, height: 40 }, frame);
    const root = s.add(createRectCommand, { x: 600, y: 90, width: 20, height: 20 });

    s.run([child, root], { kind: "align", mode: "left" });
    expect(s.box(child).x).toBeCloseTo(s.box(root).x, 3);
    expect(s.node(child).geometry.x).toBeCloseTo(40, 3); // parent-relative, child was already leftmost
    expect(s.node(root).geometry.x).toBeCloseTo(240, 3);

    s.run([child], { kind: "align", mode: "right" });
    expect(s.node(child).geometry.x).toBeCloseTo(250, 3);
    expect(s.run([frame], { kind: "align", mode: "left" })).toMatchObject({ ok: false });
  });

  it("aligns a rotated path by the area it covers, not its unrotated box", () => {
    const s = setup();
    const line = s.add(createRectCommand, { x: 300, y: 300, width: 40, height: 20 });
    s.patch(line, { surface: SEGMENT, geometry: { x: 300, y: 300, width: 40, height: 20, rotation: 90 } });
    const other = s.add(createRectCommand, { x: 100, y: 500, width: 10, height: 10 });
    expect(s.run([line, other], { kind: "align", mode: "left" }).ok).toBe(true);
    const covered = turnedBounds(s.box(line));
    expect(covered.x).toBeCloseTo(100, 3);
    expect(covered.width).toBeCloseTo(20, 3);
  });

  it("returns the exact geometry after four quarter turns and keeps the path drawn", () => {
    for (const start of [0, 30, -135, 0.1, 180, 12.3456]) {
      const s = setup();
      const line = s.add(createRectCommand, { x: 300.5, y: 300.25, width: 40, height: 20 });
      s.patch(line, { surface: SEGMENT, geometry: { ...s.node(line).geometry, rotation: start } });
      const before = s.geometries();
      for (let i = 0; i < 4; i++) {
        expect(s.run([line], { kind: "rotate", degrees: 90 }).ok).toBe(true);
        expect(s.box(line).painted).toBe(true);
      }
      expect(s.geometries(), `start ${start}`).toEqual(before);
      expect(s.scene().diagnostics.filter((d) => d.nodeId === line)).toEqual([]);
    }
  });

  it("rotates a plain rectangle and a frame, and aligns layers inside the rotated frame on the page", () => {
    const s = setup();
    const frame = s.add(createFrameCommand, { x: 200, y: 200, width: 300, height: 200 });
    const child = s.add(createRectCommand, { x: 40, y: 30, width: 50, height: 40 }, frame);
    const inner = s.add(createRectCommand, { x: 150, y: 120, width: 60, height: 20 }, frame);
    const free = s.add(createRectCommand, { x: 600, y: 90, width: 20, height: 20 });
    expect(s.run([free, frame], { kind: "rotate", degrees: 30 }).ok).toBe(true);
    expect([s.box(free), s.box(child)].map((box) => [box.painted, box.rotation])).toEqual([[true, 30], [true, 30]]);

    for (const [mode, edge] of [["left", (r: { x: number }) => r.x], ["bottom", (r: { y: number; height: number }) => r.y + r.height]] as const) {
      const other = mode === "left" ? "y" : "x";
      const before = turnedBounds(s.box(inner))[other];
      expect(s.run([child, inner, free], { kind: "align", mode }).ok).toBe(true);
      const bounds = [child, inner, free].map((id) => turnedBounds(s.box(id)));
      for (const box of bounds) expect(edge(box)).toBeCloseTo(edge(bounds[0]!), 2);
      expect(bounds[1]![other]).toBeCloseTo(before, 2); // moved along one page axis only
    }
  });

  it("gives a reason and changes nothing for auto layout and locked layers", () => {
    const s = setup();
    const frame = s.add(createFrameCommand, { x: 200, y: 200, width: 300, height: 200 });
    s.patch(frame, { layout: { kind: "row", gap: 8, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } } });
    const flowed = s.add(createRectCommand, { x: 0, y: 0, width: 50, height: 40 }, frame);
    const free = s.add(createRectCommand, { x: 600, y: 90, width: 20, height: 20 });
    const locked = s.add(createRectCommand, { x: 700, y: 90, width: 20, height: 20 });
    s.patch(locked, { locked: true });
    const before = s.geometries();
    const revision = s.store.getDocument().manifest.revision;

    const inFlow = s.run([flowed, free], { kind: "align", mode: "left" });
    expect(inFlow).toMatchObject({ ok: false });
    expect(inFlow.message).toContain(s.node(frame).name);
    expect(s.run([locked], { kind: "rotate", degrees: 90 })).toMatchObject({ ok: false });
    expect(s.run([free, flowed], { kind: "distribute", axis: "vertical" })).toMatchObject({ ok: false });

    expect(s.store.getDocument().manifest.revision).toBe(revision);
    expect(s.geometries()).toEqual(before);
  });

  // V5-F11: the same rule as for the arrow keys, instead of refusing the whole selection.
  it("turns, aligns and spreads the others, leaves the locked one and says so", () => {
    const s = setup();
    const a = s.add(createRectCommand, { x: 100, y: 90, width: 20, height: 20 });
    const b = s.add(createRectCommand, { x: 150, y: 200, width: 20, height: 20 });
    const c = s.add(createRectCommand, { x: 400, y: 300, width: 20, height: 20 });
    const locked = s.add(createRectCommand, { x: 700, y: 40, width: 20, height: 20 });
    s.patch(locked, { locked: true });
    const stays = { ...s.node(locked).geometry };
    const all = [a, b, c, locked];
    const counted = /1 locked or hidden layer was left out/;
    const before = getLocaleSnapshot();
    setLocale("en");

    // The locked layer keeps its place and still gives the selection its edge.
    const aligned = s.run(all, { kind: "align", mode: "top" });
    expect(aligned).toMatchObject({ ok: true, message: expect.stringMatching(counted) });
    expect([a, b, c].map((id) => s.node(id).geometry.y)).toEqual([40, 40, 40]);
    const spread = s.run(all, { kind: "distribute", axis: "horizontal" });
    expect(spread).toMatchObject({ ok: true, message: expect.stringMatching(counted) });
    expect([a, b, c].map((id) => s.node(id).geometry.x)).toEqual([100, 250, 400]);
    const turned = s.run(all, { kind: "rotate", degrees: 90 });
    expect(turned).toMatchObject({ ok: true, message: expect.stringMatching(counted) });
    expect([a, b, c].map((id) => s.node(id).geometry.rotation)).toEqual([90, 90, 90]);
    expect(s.node(locked).geometry).toEqual(stays);
    setLocale(before);
  });
});

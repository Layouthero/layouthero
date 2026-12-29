/**
 * @vitest-environment node
 * The judge draws the picture with the engine and fixes only the tracks that must be fixed.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, PINNED_FONT_ID, columnTracksOf, frameFromCells, parseId, rowTracksOf, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { judgeFrameFromCells } from "./frameFromCellsJudge.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

const grid: LayoutGrid = { kind: "grid", columns: 3, gap: 16, row_gap: 16, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
const rectangle = { column: 2, row: 1, columns: 2, rows: 2 };

function card(id: string, cell: { column: number; row: number }, over: Partial<Node> = {}): Node {
  return boxNode(id, "board", [], {
    kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
    grid_cell: cell, paint: { kind: "solid", r: 90, g: 100, b: 175, a: 255 }, ...over,
  });
}
function doc(children: Node[], layout: LayoutGrid = grid): Document {
  const nodes = [boxNode("board", null, children.map((c) => c.id.value), {
    geometry: { x: 80, y: 120, width: 720, height: 480, rotation: 0 }, layout,
    paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 },
  }), ...children];
  const d = boxDocument(nodes);
  d.manifest.pages[0]!.ordered_root_ids = [nodes[0]!.id];
  return d;
}

let renderer: RustRenderer;
const draw = (d: Document) => renderer.projectFrame!(d, 720, 480, { profile: "shapes", raster: false });
function movements(before: Document, after: Document): string[] {
  const b = draw(before);
  const a = draw(after);
  const was = new Map(b.nodes.map((n) => [n.id, n]));
  const out: string[] = [];
  for (const n of a.nodes) {
    const w = was.get(n.id);
    if (!w) continue;
    if ([n.x - w.x, n.y - w.y, n.width - w.width, n.height - w.height].some((v) => Math.abs(v) > 0.01)) out.push(n.id);
  }
  return out;
}
function judge(document: Document, rect = rectangle) {
  return judgeFrameFromCells({ document, pageId: "pg", gridId: "board", rectangle: rect, name: "F", renderer, makeId: () => "fr" });
}
function applied(document: Document, built: ReturnType<typeof judge>): Document {
  expect(built.ok, JSON.stringify(built)).toBe(true);
  if (!built.ok) throw new Error("refused");
  const store = new DocumentStore({ document });
  expect(store.applyBatch(built.batch).ok).toBe(true);
  return store.getDocument();
}

describe("judgeFrameFromCells", () => {
  it("opens the engine", async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  }, 120_000);

  it("frames the whole grid with nothing fixed", () => {
    const document = doc([
      card("a", { column: 1, row: 1 }), card("b", { column: 2, row: 1 }, { geometry: { x: 0, y: 0, width: 120, height: 88, rotation: 0 } }), card("c", { column: 3, row: 1 }),
      card("g", { column: 1, row: 2 }), card("h", { column: 2, row: 2 }), card("i", { column: 3, row: 2 }),
    ]);
    const built = judge(document, { column: 1, row: 1, columns: 3, rows: 2 });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.fixedTracks).toEqual([]);
    expect(built.fixedParentTracks).toEqual([]);
    expect(movements(document, applied(document, built))).toEqual([]);
  });

  it("fixes the grid's rows when a tall mover leaves a staying layer behind", () => {
    const document = doc([
      card("stay1", { column: 1, row: 1 }), card("stay2", { column: 1, row: 2 }),
      card("tall", { column: 2, row: 1 }, { geometry: { x: 0, y: 0, width: 120, height: 200, rotation: 0 } }),
      card("s1", { column: 3, row: 1 }), card("s2", { column: 2, row: 2 }), card("s3", { column: 3, row: 2 }),
    ]);
    const built = judge(document);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.fixedTracks).toEqual([]);
    expect(built.fixedParentTracks.length).toBeGreaterThan(0);
    expect(built.fixedParentTracks.every((t) => t.axis === "row")).toBe(true);
    expect(movements(document, applied(document, built))).toEqual([]);
  });

  it("fixes the frame's row when a tall layer stays outside", () => {
    const document = doc([
      card("tall", { column: 1, row: 1 }, { geometry: { x: 0, y: 0, width: 120, height: 200, rotation: 0 } }),
      card("stay2", { column: 1, row: 2 }),
      card("s1", { column: 2, row: 1 }), card("s2", { column: 3, row: 1 }), card("s3", { column: 2, row: 2 }), card("s4", { column: 3, row: 2 }),
    ]);
    const built = judge(document);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.fixedTracks).toEqual([{ axis: "row", index: 0, size: 200 }]);
    expect(built.fixedParentTracks).toEqual([]);
    expect(movements(document, applied(document, built))).toEqual([]);
  });

  it("keeps fr tracks fr for fill cards, and sets no minimum", () => {
    const document = doc([
      card("f1", { column: 1, row: 1 }, { size_mode: ["fill", "fill"] }),
      card("f2", { column: 2, row: 1 }, { size_mode: ["fill", "fill"] }),
    ]);
    const built = judge(document, { column: 1, row: 1, columns: 2, rows: 1 });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.fixedTracks).toEqual([]);
    expect(built.fixedParentTracks).toEqual([]);
    const after = applied(document, built);
    expect(movements(document, after)).toEqual([]);
    const frame = after.manifest.pages[0]!.nodes.find((n) => n.id.value === "fr")!;
    expect(frame.min).toEqual([0, 0]);
    expect((frame.layout as LayoutGrid).column_tracks).toBeUndefined();
  });

  it("lets a hug text row grow after framing, with nothing fixed", () => {
    const document = doc([
      card("f1", { column: 1, row: 1 }, { size_mode: ["fill", "fill"] }),
      boxNode("t1", "board", [], { kind: "text", geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, size_mode: ["fill", "hug"], text: { characters: "short", font_size: 16, font_id: PINNED_FONT_ID }, grid_cell: { column: 2, row: 1 }, paint: { kind: "solid", r: 90, g: 100, b: 175, a: 255 } } as Partial<Node>),
      card("f2", { column: 1, row: 2 }, { size_mode: ["fill", "fill"] }),
      boxNode("t2", "board", [], { kind: "text", geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, size_mode: ["fill", "hug"], text: { characters: "a longer line of text", font_size: 16, font_id: PINNED_FONT_ID }, grid_cell: { column: 2, row: 2 }, paint: { kind: "solid", r: 90, g: 100, b: 175, a: 255 } } as Partial<Node>),
    ]);
    const built = judge(document, { column: 1, row: 1, columns: 3, rows: 2 });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.fixedTracks).toEqual([]);
    expect(built.fixedParentTracks).toEqual([]);
    expect(movements(document, applied(document, built))).toEqual([]);
  });

  it("refuses, naming the layer and the distance, when no fix can hold the picture", () => {
    // A staying fill/hug layer spans a hug and an auto column; the frame changes the content
    // tracks' sizing and even fixing every content track cannot hold the spanning layer.
    const layout: LayoutGrid = { ...grid, columns: 2, column_tracks: [{ kind: "hug" }, { kind: "auto" }], row_tracks: [{ kind: "fr" }, { kind: "px", value: 58 }] };
    const document = doc([
      card("c0", { column: 1, row: 1 }, { size_mode: ["fill", "hug"], geometry: { x: 0, y: 0, width: 48, height: 52, rotation: 0 } }),
      card("c1", { column: 2, row: 2 }, { grid_span: { columns: 2 }, size_mode: ["fill", "hug"], geometry: { x: 0, y: 0, width: 60, height: 98, rotation: 0 } }),
      card("c2", { column: 2, row: 2 }, { size_mode: ["fixed", "hug"], geometry: { x: 0, y: 0, width: 101, height: 97, rotation: 0 } }),
      card("c3", { column: 1, row: 1 }, { grid_span: { columns: 2 }, size_mode: ["fill", "fill"], geometry: { x: 0, y: 0, width: 66, height: 111, rotation: 0 } }),
      card("c4", { column: 2, row: 2 }, { size_mode: ["fill", "hug"], geometry: { x: 0, y: 0, width: 91, height: 45, rotation: 0 } }),
    ], layout);
    const rect = { column: 1, row: 2, columns: 1, rows: 2 };
    const built = judge(document, rect);
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.refusal.kind).toBe("wouldMove");
    if (built.refusal.kind !== "wouldMove") return;
    expect(built.refusal.by ?? 0).toBeGreaterThan(0.01);
    // The refusal is right: the unfixed batch really moves the named layer, first of all.
    const core = frameFromCells({ document, pageId: "pg", gridId: "board", rectangle: rect, name: "F", makeId: () => "fr3" });
    expect(core.ok).toBe(true);
    if (!core.ok) return;
    const store = new DocumentStore({ document });
    store.applyBatch(core.batch);
    const moved = movements(document, store.getDocument());
    expect(moved.length).toBeGreaterThan(0);
    expect(moved).toContain(built.refusal.name);
    // Even fixing every content track of the frame and of the grid to its drawn-before size
    // cannot hold the picture: the named layer still moves.
    const before = draw(document);
    const boardSizes = (axis: "column" | "row") => (axis === "column" ? before.grids?.find((g) => g.id === "board")?.columns : before.grids?.find((g) => g.id === "board")?.rows)?.map(([, s]) => s) ?? [];
    const content = (kind: string) => kind === "auto" || kind === "hug";
    const parentFixes = (["column", "row"] as const).flatMap((axis) => {
      const tracks = axis === "column" ? columnTracksOf(layout) : rowTracksOf(layout, boardSizes("row").length);
      return tracks.flatMap((track, index) => content(track.kind) ? [{ rangeId: null, axis, index, size: boardSizes(axis)[index] ?? 0 }] : []);
    });
    const frameTracks = (["column", "row"] as const).flatMap((axis) => {
      const start = axis === "column" ? rect.column - 1 : rect.row - 1;
      const count = axis === "column" ? rect.columns : rect.rows;
      const tracks = (axis === "column" ? columnTracksOf(layout) : rowTracksOf(layout, rect.row + rect.rows - 1)).slice(start, start + count);
      return tracks.flatMap((track, index) => content(track.kind) ? [{ rangeId: null, axis, index, size: boardSizes(axis)[start + index] ?? 0 }] : []);
    });
    const maximal = frameFromCells({ document, pageId: "pg", gridId: "board", rectangle: rect, name: "F", makeId: () => "fr4", fix: { frame: frameTracks, parent: parentFixes } });
    expect(maximal.ok).toBe(true);
    if (!maximal.ok) return;
    const store2 = new DocumentStore({ document });
    store2.applyBatch(maximal.batch);
    expect(movements(document, store2.getDocument())).toContain(built.refusal.name);
  });

  it("writes a fix into the range it was measured at, not into the base", () => {
    // The base rows are pixels, so the base width holds without a fix; the phone width uses hug
    // rows, so only there must the frame's first row be fixed, and only in the phone range.
    const layout: LayoutGrid = { ...grid, row_tracks: [{ kind: "px", value: 200 }, { kind: "px", value: 40 }] };
    const document = doc([
      card("tall", { column: 1, row: 1 }, { geometry: { x: 0, y: 0, width: 120, height: 200, rotation: 0 } }),
      card("stay2", { column: 1, row: 2 }),
      card("s1", { column: 2, row: 1 }), card("s2", { column: 3, row: 1 }), card("s3", { column: 2, row: 2 }), card("s4", { column: 3, row: 2 }),
    ], layout);
    document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 500 }];
    const board = document.manifest.pages[0]!.nodes[0]!;
    board.width_overrides = [{ range_ids: [parseId("phone")], set: { layout: { ...grid, row_tracks: [{ kind: "hug" }, { kind: "hug" }] } } }];
    const built = judge(document);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.fixedTracks).toEqual([{ axis: "row", index: 0, size: 200, width: "Phone" }]);
    expect(built.fixedParentTracks).toEqual([]);
    const after = applied(document, built);
    const frame = after.manifest.pages[0]!.nodes.find((n) => n.id.value === "fr")!;
    // The base values keep the stored pixels; the fix lives only in the phone range.
    expect((frame.layout as LayoutGrid).row_tracks).toEqual([{ kind: "px", value: 200 }, { kind: "px", value: 40 }]);
    expect((after.manifest.pages[0]!.nodes.find((n) => n.id.value === "board")!.layout as LayoutGrid).row_tracks).toEqual([{ kind: "px", value: 200 }, { kind: "px", value: 40 }]);
    expect(after.manifest.pages[0]!.nodes.find((n) => n.id.value === "board")!.width_overrides?.[0]?.set.layout).toMatchObject({ row_tracks: [{ kind: "hug" }, { kind: "hug" }] });
    const phone = frame.width_overrides?.find((o) => o.range_ids.some((r) => r.value === "phone"));
    expect(phone).toBeDefined();
    expect((phone!.set.layout as LayoutGrid).row_tracks?.[0]).toEqual({ kind: "px", value: 200 });
  });
});
describe("judgeFrameFromCells refuses an unchecked picture", () => {
  it("refuses when the grid is not on a drawable screen", () => {
    // The board's parent is gone and the page names no root: there is no screen to draw, so the
    // picture cannot be compared. The judge must refuse, not hand back the unverified plan.
    const document = doc([card("a", { column: 1, row: 1 }), card("b", { column: 2, row: 1 })]);
    const page = document.manifest.pages[0]!;
    page.nodes[0]!.parent_id = parseId("ghost");
    page.ordered_root_ids = [];
    const built = judge(document);
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.refusal.kind).toBe("unverified");
  });

  it("refuses when the renderer answers wrongly on the final check", () => {
    // The engine draws the before and the first candidate rightly, then answers wrongly on the
    // final check: a layer stands 50 px aside. The picture does not hold, so the judge must refuse
    // rather than hand back a plan whose picture nobody compared.
    const document = doc([card("a", { column: 1, row: 1 }), card("b", { column: 2, row: 1 }), card("c", { column: 1, row: 2 }), card("d", { column: 2, row: 2 })]);
    let calls = 0;
    const wrong: RustRenderer = {
      ...renderer,
      projectFrame: (d, width, height, options) => {
        calls += 1;
        const scene = renderer.projectFrame!(d, width, height, options);
        if (calls < 3) return scene;
        return { ...scene, nodes: scene.nodes.map((node) => (node.id === "board" ? node : { ...node, x: node.x + 50 })) };
      },
    };
    const built = judgeFrameFromCells({ document, pageId: "pg", gridId: "board", rectangle, name: "F", renderer: wrong, makeId: () => "fr" });
    expect(calls).toBeGreaterThanOrEqual(3);
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(["unverified", "wouldMove"]).toContain(built.refusal.kind);
  });
});

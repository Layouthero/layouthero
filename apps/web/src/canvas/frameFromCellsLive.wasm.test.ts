/**
 * @vitest-environment node
 * After framing, where nothing was fixed, the grid still lives: a longer text in a moved card grows
 * its row, and a wider grid widens its columns, exactly as before framing.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, PINNED_FONT_ID, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { judgeFrameFromCells } from "./frameFromCellsJudge.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const grid: LayoutGrid = { kind: "grid", columns: 3, gap: 16, row_gap: 16, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
const whole = { column: 1, row: 1, columns: 3, rows: 2 };

function textCard(id: string, cell: { column: number; row: number }, characters: string): Node {
  return boxNode(id, "board", [], {
    kind: "text", geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
    size_mode: ["fill", "hug"], text: { characters, font_size: 16, font_id: PINNED_FONT_ID },
    grid_cell: cell, paint: { kind: "solid", r: 90, g: 100, b: 175, a: 255 },
  } as Partial<Node>);
}
function fillCard(id: string, cell: { column: number; row: number }): Node {
  return boxNode(id, "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, size_mode: ["fill", "fill"], grid_cell: cell, paint: { kind: "solid", r: 90, g: 100, b: 175, a: 255 } });
}
function doc(children: Node[], width = 720): Document {
  const nodes = [boxNode("board", null, children.map((c) => c.id.value), { geometry: { x: 0, y: 0, width, height: 480, rotation: 0 }, layout: grid, paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 } }), ...children];
  const d = boxDocument(nodes);
  d.manifest.pages[0]!.ordered_root_ids = [nodes[0]!.id];
  return d;
}

let renderer: RustRenderer;
const draw = (d: Document, width: number) => renderer.projectFrame!(d, width, 480, { profile: "shapes", raster: false });
const boxOf = (d: Document, id: string, width: number) => draw(d, width).nodes.find((n) => n.id === id)!;
const colWidth = (d: Document, width: number, index: number) => draw(d, width).grids!.find((g) => g.id === "board")!.columns[index]![1];

function frame(document: Document): Document {
  const built = judgeFrameFromCells({ document, pageId: "pg", gridId: "board", rectangle: whole, name: "F", renderer });
  expect(built.ok).toBe(true);
  if (!built.ok) throw new Error("refused");
  expect(built.fixedTracks).toEqual([]);
  expect(built.fixedParentTracks).toEqual([]);
  const store = new DocumentStore({ document });
  expect(store.applyBatch(built.batch).ok).toBe(true);
  return store.getDocument();
}

describe("after framing it still lives", () => {
  it("opens the engine", async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  }, 120_000);

  it("a longer text in a moved card grows its row exactly as before framing", () => {
    const short = doc([fillCard("f1", { column: 1, row: 1 }), textCard("t1", { column: 2, row: 1 }, "short"), fillCard("f2", { column: 1, row: 2 }), textCard("t2", { column: 2, row: 2 }, "line")]);
    const long = doc([fillCard("f1", { column: 1, row: 1 }), textCard("t1", { column: 2, row: 1 }, "a much longer line of text that wraps"), fillCard("f2", { column: 1, row: 2 }), textCard("t2", { column: 2, row: 2 }, "line")]);
    const beforeGrowth = boxOf(long, "t1", 720).height - boxOf(short, "t1", 720).height;
    expect(beforeGrowth).toBeGreaterThan(0);
    const shortFramed = frame(short);
    const longFramed = frame(long);
    const afterGrowth = boxOf(longFramed, "t1", 720).height - boxOf(shortFramed, "t1", 720).height;
    expect(Math.abs(afterGrowth - beforeGrowth)).toBeLessThan(0.01);
    // The row below moves down by the same amount, before and after framing.
    const beforeShift = boxOf(long, "t2", 720).y - boxOf(short, "t2", 720).y;
    const afterShift = boxOf(longFramed, "t2", 720).y - boxOf(shortFramed, "t2", 720).y;
    expect(Math.abs(afterShift - beforeShift)).toBeLessThan(0.01);
  });

  it("a wider grid widens the columns exactly as before framing", () => {
    const children = [fillCard("f1", { column: 1, row: 1 }), textCard("t1", { column: 2, row: 1 }, "short"), fillCard("f2", { column: 1, row: 2 }), textCard("t2", { column: 2, row: 2 }, "line")];
    const narrow = doc(children, 720);
    const wide = doc(children, 900);
    const beforeGrowth = colWidth(wide, 900, 1) - colWidth(narrow, 720, 1);
    expect(beforeGrowth).toBeGreaterThan(0);
    const narrowFramed = frame(narrow);
    const wideFramed = frame(wide);
    const afterGrowth = colWidth(wideFramed, 900, 1) - colWidth(narrowFramed, 720, 1);
    expect(Math.abs(afterGrowth - beforeGrowth)).toBeLessThan(0.01);
    // A moved fill card widens with its column, before and after framing.
    const beforeCard = boxOf(wide, "f1", 900).width - boxOf(narrow, "f1", 720).width;
    const afterCard = boxOf(wideFramed, "f1", 900).width - boxOf(narrowFramed, "f1", 720).width;
    expect(Math.abs(afterCard - beforeCard)).toBeLessThan(0.01);
  });
});
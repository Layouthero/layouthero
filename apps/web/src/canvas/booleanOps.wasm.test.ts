/**
 * @vitest-environment node
 *
 * M6-10.02: union, intersection and difference of two rectangles through the selection command and
 * the real lh_adapter.wasm; unsupported sources give a reason and change nothing.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { DocumentStore, toJson, type Document, type Node } from "@layouthero/core";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { buildSelectionSurfaceCommand, selectionSurfaceAvailability } from "./selectionSurface.ts";
import { boxDocument, boxNode, wasmPath } from "../export/layoutBoxes.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const fill = { kind: "solid", r: 0, g: 0, b: 255, a: 255 } as Node["paint"];
const rect = (id: string, x: number, over: Partial<Node> = {}) =>
  boxNode(id, "group", [], { geometry: { x, y: 0, width: 40, height: 40, rotation: 0 }, paint: fill, ...over });

// Two 40 px squares overlapping between x = 20 and x = 40.
function group(second: Partial<Node> = {}): Document {
  return boxDocument([
    boxNode("group", null, ["a", "b"], { geometry: { x: 0, y: 0, width: 80, height: 40, rotation: 0 } }),
    rect("a", 0),
    rect("b", 20, second),
  ]);
}

describe("unsupported boolean and mask sources", () => {
  it.each<[string, Partial<Node>]>([
    ["surface.cmd.sourceHidden", { visible: false }],
    ["surface.cmd.sourceNoFill", { paint: { kind: "none" } as Node["paint"] }],
    ["surface.cmd.sourceImage", { kind: "image" }],
    ["surface.cmd.sourceOpenPath", { surface: { path_open: true } }],
  ])("reports %s, builds no batch and keeps the sources", (reason, second) => {
    const document = group(second);
    const before = toJson(document);
    const page = document.manifest.pages[0]!.id.value;
    expect(selectionSurfaceAvailability(document, page, ["group"])["bool-union"]).toBe(reason);
    expect(buildSelectionSurfaceCommand(document, page, ["group"], "bool-union")).toMatchObject({ ok: false, reasonKey: reason });
    // The last selected layer would be the mask.
    // A hidden layer cannot be selected for a mask at all.
    expect(selectionSurfaceAvailability(document, page, ["a", "b"])["mask-make"]).toBe(second.visible === false ? "surface.cmd.locked" : reason);
    expect(toJson(document)).toBe(before);
  });
});

withWasm("boolean operations (real wasm)", () => {
  // Alpha at the middle of: only a (x 10), both (x 30), only b (x 50).
  it.each([
    ["bool-union", [true, true, true]],
    ["bool-intersect", [false, true, false]],
    ["bool-subtract", [true, false, false]],
  ] as const)("%s of two rectangles", async (action, covered) => {
    const store = new DocumentStore({ document: group() });
    const page = store.getDocument().manifest.pages[0]!.id.value;
    const built = buildSelectionSurfaceCommand(store.getDocument(), page, ["group"], action);
    if (!built.ok) throw new Error(built.message);
    expect(store.applyBatch(built.batch).ok).toBe(true);
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const { rgba } = renderer.projectShapes(store.getDocument(), 80, 40);
      expect([10, 30, 50].map((x) => rgba[(20 * 80 + x) * 4 + 3]! > 0)).toEqual(covered);
    } finally {
      renderer.dispose();
    }
    // Both sources stay editable children.
    expect(store.getDocument().manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual(["group", "a", "b"]);
  }, 120_000);

  it.each([
    ["bool-union", [true, true, true], "b"],
    ["bool-intersect", [false, true, false], "b"],
    ["bool-subtract", [true, false, false], "a"],
  ] as const)("P2-B-01: %s of two selected shapes makes one shape of one colour in one step", async (action, covered, colourOf) => {
    const colours = { a: [0, 0, 255], b: [255, 0, 0] } as const;
    const paint = (id: "a" | "b") => ({ kind: "solid", r: colours[id][0], g: colours[id][1], b: colours[id][2], a: 255 }) as Node["paint"];
    const store = new DocumentStore({
      document: boxDocument([
        boxNode("board", null, ["a", "b"], { geometry: { x: 0, y: 0, width: 80, height: 40, rotation: 0 }, paint: { kind: "none" } as Node["paint"] }),
        boxNode("a", "board", [], { geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, paint: paint("a") }),
        boxNode("b", "board", [], { geometry: { x: 20, y: 0, width: 40, height: 40, rotation: 0 }, paint: paint("b") }),
      ]),
    });
    const before = toJson(store.getDocument());
    const page = store.getDocument().manifest.pages[0]!.id.value;
    // The order of the selection does not matter: the lower layer is the one that is cut.
    const built = buildSelectionSurfaceCommand(store.getDocument(), page, ["b", "a"], action);
    if (!built.ok) throw new Error(built.message);
    expect(store.applyBatch(built.batch).ok).toBe(true);
    const [made] = built.selection!;
    const shape = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === made)!;
    expect(shape).toMatchObject({ kind: "group", parent_id: { value: "board" }, geometry: { x: 0, y: 0, width: 60, height: 40 } });
    expect(shape.children.map((id) => id.value)).toEqual(["a", "b"]);
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const { rgba } = renderer.projectShapes(store.getDocument(), 80, 40);
      const pixel = (x: number) => [...rgba.subarray((20 * 80 + x) * 4, (20 * 80 + x) * 4 + 4)];
      expect([10, 30, 50].map((x) => pixel(x)[3]! > 0)).toEqual(covered);
      for (const x of [10, 30, 50].filter((_, index) => covered[index])) expect(pixel(x).slice(0, 3)).toEqual(colours[colourOf]);
    } finally {
      renderer.dispose();
    }
    // Released, the two shapes are there again, without a box over them.
    const free = buildSelectionSurfaceCommand(store.getDocument(), page, [made!], "bool-release");
    if (!free.ok) throw new Error(free.message);
    expect(store.applyBatch(free.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === made)!.surface?.fills ?? []).toEqual([]);
    store.undo();
    store.undo();
    expect(JSON.parse(toJson(store.getDocument())).manifest.pages).toEqual(JSON.parse(before).manifest.pages);
  }, 120_000);

  it("P2-B-01: a layer and one inside it are not two shapes; a group is a container as a frame is", () => {
    const document = group();
    const page = document.manifest.pages[0]!.id.value;
    expect(selectionSurfaceAvailability(document, page, ["group", "a"])["bool-union"]).toBe("surface.cmd.needBooleanGroup");
    expect(selectionSurfaceAvailability(document, page, ["a"])["bool-union"]).toBe("surface.cmd.needBooleanGroup");
    document.manifest.pages[0]!.nodes[0]!.kind = "group";
    expect(selectionSurfaceAvailability(document, page, ["group"])["bool-union"]).toBeNull();
  });
});

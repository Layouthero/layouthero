// V5-F08, 0.4.7: tidy up, spacing and align to one chosen layer, applied through the document store.
import { beforeEach, describe, expect, it } from "vitest";
import { DocumentStore, type Node } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { setLocale } from "../i18n/index.ts";
import { buildArrange, type ArrangeAction } from "./arrange.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";

const rect = (id: string, x: number, y: number, more: Partial<Node> = {}, width = 100, height = 60): Node =>
  boxNode(id, null, [], { kind: "rect", geometry: { x, y, width, height, rotation: 0 }, ...more });

let store: DocumentStore;
const page = () => store.getDocument().manifest.pages[0]!;
const at = (id: string) => {
  const node = page().nodes.find((item) => item.id.value === id)!;
  return [node.geometry.x, node.geometry.y];
};

function open(nodes: Node[]): void {
  const document = boxDocument(nodes);
  document.manifest.pages[0]!.ordered_root_ids = nodes.filter((node) => !node.parent_id).map((node) => node.id);
  store = new DocumentStore({ document });
}

function run(selection: string[], action: ArrangeAction, whole = true): string {
  const built = buildArrange({
    document: store.getDocument(),
    pageId: page().id.value,
    selection,
    // Frames lie on the page itself here, so a layer in one stands where the two places add up.
    sceneNodes: page().nodes.map((node) => {
      const parent = page().nodes.find((item) => item.id.value === node.parent_id?.value);
      const { geometry } = node;
      return { id: node.id.value, kind: node.kind, ...geometry, x: geometry.x + (parent?.geometry.x ?? 0), y: geometry.y + (parent?.geometry.y ?? 0), painted: true };
    }),
    action,
    whole,
  });
  if (!built.ok) return built.message;
  if (built.batch.operations.length > 0) {
    const applied = applyCanvasCommand(store, built.batch);
    if (!applied.ok) throw new Error(applied.error.message);
  }
  return built.message;
}

beforeEach(() => setLocale("en"));

it("says that the canvas is not ready while nothing is drawn yet, and still turns a layer", () => {
  open([rect("a", 0, 0), rect("b", 130, 6)]);
  const asked = (action: ArrangeAction) => buildArrange({ document: store.getDocument(), pageId: page().id.value, selection: ["a", "b"], sceneNodes: null, action });
  expect(asked({ kind: "align", mode: "right" })).toEqual({ ok: false, message: "The canvas is not ready yet. Try again in a moment." });
  expect(asked({ kind: "rotate", degrees: 90 }).ok).toBe(true);
});

describe("tidy up", () => {
  const scattered = () => [rect("a", 0, 0), rect("b", 130, 6), rect("c", 3, 95), rect("d", 118, 90)];

  it("moves the layers into rows and columns as one step, and keeps their sizes", () => {
    open(scattered());
    const before = store.getDocument().manifest.revision;
    expect(run(["a", "b", "c", "d"], { kind: "tidy" })).toBe("Tidied up. Rows: 2, columns: 2. Layers moved: 3.");
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    expect(at("b")[1]).toBe(at("a")[1]);
    expect(at("c")[0]).toBe(at("a")[0]);
    expect(at("d")).toEqual([at("b")[0], at("c")[1]]);
    store.undo();
    expect(at("b")).toEqual([130, 6]);
  });

  it("leaves a locked layer and a layer placed by a layout where they are, and says how many", () => {
    const stack = boxNode("stack", null, ["child"], {
      geometry: { x: 600, y: 0, width: 200, height: 200, rotation: 0 },
      layout: { kind: "column", gap: 0, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } },
    });
    const child = boxNode("child", "stack", [], { geometry: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    open([...scattered().map((node) => (node.id.value === "d" ? { ...node, locked: true } : node)), stack, child]);
    const said = run(["a", "b", "c", "d", "child"], { kind: "tidy" });
    expect(said).toContain("Locked layers that stayed: 1.");
    expect(said).toContain("Layers placed by a layout, left out: 1.");
    expect(at("d")).toEqual([118, 90]);
    expect(at("child")).toEqual([0, 0]);
  });

  // A locked layer cannot be picked on the canvas, so it is usually not among the chosen ones.
  it.each([["chosen", ["a", "b", "d", "locked"]], ["not chosen", ["a", "b", "d"]]])("never lands a layer on a locked one, %s", (_, selection) => {
    open([rect("a", 0, 0), rect("b", 110, 0), rect("locked", 240, 0, { locked: true }), rect("d", 600, 0)]);
    run(selection, { kind: "tidy" });
    expect([at("a"), at("b"), at("locked"), at("d")]).toEqual([[0, 0], [110, 0], [240, 0], [350, 0]]);
  });

  it("needs two layers that can move", () => {
    open([rect("a", 0, 0), rect("b", 200, 30, { locked: true })]);
    expect(run(["a", "b"], { kind: "tidy" })).toBe("Select two or more layers that can be moved.");
  });
});

describe("spacing", () => {
  it("sets one gap along the row, from the first layer", () => {
    open([rect("a", 0, 0), rect("b", 130, 8), rect("c", 400, -5)]);
    expect(run(["a", "b", "c"], { kind: "space", gap: 12 })).toBe("Spacing set to 12 px. Layers moved: 2.");
    expect([at("a"), at("b"), at("c")]).toEqual([[0, 0], [112, 8], [224, -5]]);
  });

  it("writes whole px for a spacing with a fraction when pixel snapping is on, and keeps the fraction when it is off", () => {
    open([rect("a", 0, 0), rect("b", 150, 0), rect("c", 300, 0)]);
    expect(run(["a", "b", "c"], { kind: "space", gap: 12.5 })).toBe("Spacing set to 13 px. Layers moved: 2.");
    expect([at("b"), at("c")]).toEqual([[113, 0], [226, 0]]);
    run(["a", "b", "c"], { kind: "space", gap: 12.5 }, false);
    expect([at("b"), at("c")]).toEqual([[112.5, 0], [225, 0]]);
  });

  it("says that layers which lay on each other now stand side by side", () => {
    open([rect("a", 0, 0), rect("b", 60, 8)]);
    expect(run(["a", "b"], { kind: "space", gap: 0 })).toBe("Spacing set to 0 px. Layers moved: 1. Layers that overlapped now stand side by side.");
    expect(at("b")).toEqual([100, 8]);
  });

  it("packs against a locked layer from both sides", () => {
    open([rect("a", 0, 0), rect("locked", 200, 0, { locked: true }), rect("c", 500, 0)]);
    expect(run(["a", "locked", "c"], { kind: "space", gap: 0 })).toBe("Spacing set to 0 px. Layers moved: 2. Locked layers that stayed: 1.");
    expect([at("a"), at("locked"), at("c")]).toEqual([[100, 0], [200, 0], [300, 0]]);
  });

  it("says between which layers the gap could not be set", () => {
    open([rect("first", 0, 0, { locked: true }), rect("m1", 110, 0), rect("m2", 220, 0), rect("last", 300, 0, { locked: true })]);
    expect(run(["first", "m1", "m2", "last"], { kind: "space", gap: 80 })).toBe(
      "Spacing set to 80 px. Layers moved: 2. Locked layers that stayed: 2. Layers that overlapped now stand side by side. A locked layer is in the way of the gap between: m1 – last.",
    );
    expect([at("m1"), at("m2")]).toEqual([[180, 0], [480, 0]]);
  });

  // A locked layer cannot be picked on the canvas, so it is usually not among the chosen ones.
  it("puts nothing on a locked layer that is not chosen", () => {
    open([rect("a", 0, 0), rect("locked", 150, 0, { locked: true }), rect("b", 400, 0)]);
    expect(run(["a", "b"], { kind: "space", gap: 0 })).toBe("Spacing set to 0 px. Layers moved: 1. A locked layer is in the way of the gap between: a – b.");
    expect(at("b")).toEqual([250, 0]);
  });

  it("refuses layers that are not in one row or column", () => {
    open([rect("a", 0, 0), rect("b", 200, 0), rect("c", 0, 200)]);
    expect(run(["a", "b", "c"], { kind: "space", gap: 8 })).toBe("Select layers that stand in one row or column.");
  });
});

describe("layers of several frames", () => {
  const frames = (cards: Node[]) => [
    boxNode("one", null, ["a", "b"], { geometry: { x: 0, y: 0, width: 300, height: 200, rotation: 0 } }),
    boxNode("two", null, ["c", "d"], { geometry: { x: 1000, y: 0, width: 300, height: 200, rotation: 0 } }),
    ...cards,
  ];
  const card = (id: string, frame: string, x: number, y: number) => boxNode(id, frame, [], { kind: "rect", geometry: { x, y, width: 100, height: 60, rotation: 0 } });

  it("tidies each frame by itself, so that no layer leaves its frame", () => {
    open(frames([card("a", "one", 20, 20), card("b", "one", 140, 30), card("c", "two", 20, 40), card("d", "two", 150, 46)]));
    expect(run(["a", "b", "c", "d"], { kind: "tidy" })).toBe("Tidied up each frame by itself. Layers moved: 2.");
    expect([at("a"), at("b"), at("c"), at("d")]).toEqual([[20, 20], [140, 20], [20, 40], [150, 40]]);
  });

  it("sets the spacing within each frame, and leaves a layer alone in its frame", () => {
    open(frames([card("a", "one", 20, 20), card("b", "one", 140, 30), card("c", "two", 20, 40), card("d", "two", 150, 46)]));
    expect(run(["a", "b", "c", "d"], { kind: "space", gap: 8 })).toBe("Spacing set to 8 px. Layers moved: 2.");
    expect([at("b"), at("d")]).toEqual([[128, 30], [128, 46]]);
    expect(run(["a", "b", "c"], { kind: "space", gap: 0 })).toBe("Spacing set to 0 px. Layers moved: 1.");
    expect([at("b"), at("c")]).toEqual([[120, 30], [20, 40]]);
  });

  it("needs two layers of one frame", () => {
    open(frames([card("a", "one", 20, 20), card("b", "one", 140, 30), card("c", "two", 20, 40), card("d", "two", 150, 46)]));
    expect(run(["a", "c"], { kind: "tidy" })).toBe("Select two or more layers that can be moved.");
    expect(run(["a", "c"], { kind: "space", gap: 0 })).toBe("Select two or more layers that can be moved.");
  });
});

describe("align to one chosen layer", () => {
  it("moves the others to it, and leaves it where it is", () => {
    open([rect("a", 10, 0), rect("b", 130, 40, {}, 40), rect("c", 300, 90)]);
    expect(run(["a", "b", "c"], { kind: "align", mode: "left", to: "b" })).toBe("Aligned to b. Layers moved: 2.");
    expect([at("a"), at("b"), at("c")]).toEqual([[130, 0], [130, 40], [130, 90]]);
  });

  it("may be a locked layer, and a locked one among the others stays", () => {
    open([rect("a", 10, 0, { locked: true }), rect("b", 130, 40, { locked: true }), rect("c", 300, 90)]);
    const said = run(["a", "b", "c"], { kind: "align", mode: "top", to: "b" });
    expect(said).toBe("Aligned to b. Layers moved: 1. Locked layers that stayed: 1.");
    expect([at("a"), at("c")]).toEqual([[10, 0], [300, 40]]);
  });

  it("is the selection again when the chosen layer is not selected", () => {
    open([rect("a", 10, 0), rect("b", 130, 40)]);
    expect(run(["a", "b"], { kind: "align", mode: "left", to: "gone" })).toBe("Aligned. Layers moved: 1.");
    expect(at("b")).toEqual([10, 40]);
  });
});

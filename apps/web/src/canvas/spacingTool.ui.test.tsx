// V5-F08, 0.4.7: the handles on the canvas for the gap and padding of an auto layout, and between evenly spaced layers.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { setLocale } from "../i18n/index.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

const sceneFor = (doc: Document, width: number, height: number): RendererScene => {
  const nodes = doc.manifest.pages[0]!.nodes;
  // The layers of these tests stand in one frame at the most, and the file says where the layout puts them.
  const at = (node: Node): { x: number; y: number } => {
    const parent = node.parent_id ? nodes.find((item) => item.id.value === node.parent_id!.value)! : null;
    return { x: node.geometry.x + (parent?.geometry.x ?? 0), y: node.geometry.y + (parent?.geometry.y ?? 0) };
  };
  return {
    revision: doc.manifest.revision,
    width,
    height,
    layoutContentHash: String(doc.manifest.revision),
    nodes: nodes.map((n) => ({ id: n.id.value, kind: n.kind, ...n.geometry, ...at(n), painted: true })),
    diagnostics: [],
    png: new Uint8Array(0),
    rgba: new Uint8Array(width * height * 4),
  };
};
const fake = async (): Promise<RustRenderer> => ({
  project: sceneFor,
  projectShapes: sceneFor,
  projectWire: () => { throw new Error("unused"); },
  projectShapesWire: () => { throw new Error("unused"); },
  hitTest: () => null,
  dispose: () => {},
});

const child = (id: string, x: number): Node => boxNode(id, "f", [], { kind: "rect", geometry: { x, y: 20, width: 80, height: 60, rotation: 0 } });
const free = (id: string, x: number, y = 0, width = 80): Node => boxNode(id, null, [], { kind: "rect", geometry: { x, y, width, height: 60, rotation: 0 } });
const frame = (over: Partial<Node> = {}): Node[] => [
  boxNode("f", null, ["a", "b", "c"], {
    geometry: { x: 100, y: 100, width: 400, height: 200, rotation: 0 },
    layout: { kind: "row", gap: 20, padding: { top: 20, right: 20, bottom: 20, left: 20 }, align: "start" },
    ...over,
  }),
  child("a", 20),
  child("b", 120),
  child("c", 220),
];

let store: DocumentStore;

function Harness({ selected }: { selected: string[] }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [chosen, setChosen] = React.useState(selected);
  return (
    <CanvasViewport
      document={doc}
      pageId={doc.manifest.pages[0]!.id.value}
      tool="select"
      onToolChange={() => {}}
      selection={chosen}
      onSelectionChange={setChosen}
      initialCamera={{ x: 0, y: 0, zoom: 1 }}
      loadRenderer={fake}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

async function open(nodes: Node[], selected: string[], tokens: Document["tokens"] = [], ready = "[data-handle]", breakpoints?: Document["manifest"]["breakpoints"]): Promise<HTMLElement> {
  const document: Document = boxDocument(nodes);
  if (breakpoints) document.manifest.breakpoints = breakpoints;
  document.tokens = tokens;
  document.manifest.pages[0]!.ordered_root_ids = nodes.filter((node) => !node.parent_id).map((node) => node.id);
  store = new DocumentStore({ document });
  render(<Harness selected={selected} />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 1500, width: 2000, height: 1500, toJSON: () => ({}) }) as DOMRect;
  // The scene is there once the chosen layers have their handles.
  await waitFor(() => expect(window.document.querySelector(ready)).not.toBeNull());
  return view;
}

const node = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const layout = () => node("f").layout as Extract<Node["layout"], { kind: "row" }>;
const handle = (key: string) => window.document.querySelector<HTMLElement>(`[data-space-handle="${key}"]`);
const keys = () => [...window.document.querySelectorAll<HTMLElement>("[data-space-handle]")].map((item) => item.dataset.spaceHandle);

function drag(view: HTMLElement, key: string, dx: number, dy: number, over: Record<string, boolean> = {}) {
  fireEvent.pointerDown(handle(key)!, { button: 0, pointerId: 1, clientX: 500, clientY: 500 });
  fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 500 + dx, clientY: 500 + dy, ...over });
  fireEvent.pointerUp(view, { pointerId: 1, clientX: 500 + dx, clientY: 500 + dy, ...over });
}

/** The pointer rests there, with nothing pressed. */
const over = (view: HTMLElement, x: number, y = 30) => fireEvent.pointerMove(view, { pointerId: 1, clientX: x, clientY: y });

beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  setLocale("en");
});

describe("V5-F08: gap and padding on the canvas", () => {
  it("has a handle for each side and gap of a chosen auto layout", async () => {
    await open(frame(), ["f"]);
    // A free frame has the grid handle beside them.
    expect(keys()).toEqual(["top", "right", "bottom", "left", "gap-0-0", "gap-0-1", "repeat"]);
  });

  it("drags a gap as one step", async () => {
    const view = await open(frame(), ["f"]);
    drag(view, "gap-0-0", 8, 0);
    expect(layout().gap).toBe(36);
    store.undo();
    expect(layout().gap).toBe(20);
  });

  it("has none where the width range that is drawn has an auto layout of its own: they would change the base", async () => {
    const ranges = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }, { id: parseId("wide"), name: "Wide", min_width: 768, max_width: null }];
    const own = (range: string): Node["width_overrides"] => [{ range_ids: [parseId(range)], set: { layout: { kind: "row", gap: 4, padding: { top: 20, right: 20, bottom: 20, left: 20 }, align: "start" } } }];
    await open(frame({ width_overrides: own("phone") }), ["f"], [], "[data-handle]", ranges);
    expect(keys()).toEqual(["repeat"]);
    cleanup();
    await open(frame({ width_overrides: own("wide") }), ["f"], [], "[data-handle]", ranges);
    expect(keys()).toContain("gap-0-0");
  });

  it("drags both paddings of an axis with Shift", async () => {
    const view = await open(frame(), ["f"]);
    drag(view, "top", 0, 10, { shiftKey: true });
    expect(layout().padding).toEqual({ top: 30, right: 20, bottom: 30, left: 20 });
  });

  it("shows no corner handles while one of its own is dragged", async () => {
    const view = await open(frame(), ["f"]);
    fireEvent.pointerMove(view, { pointerId: 1, clientX: 300, clientY: 150 });
    expect(window.document.querySelectorAll("[data-round]").length).toBe(4);
    fireEvent.pointerDown(handle("gap-0-0")!, { button: 0, pointerId: 1, clientX: 300, clientY: 150 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 320, clientY: 150 });
    expect(window.document.querySelectorAll("[data-round]").length).toBe(0);
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 320, clientY: 150 });
  });

  it("leaves nothing after Escape", async () => {
    const view = await open(frame(), ["f"]);
    fireEvent.pointerDown(handle("gap-0-0")!, { button: 0, pointerId: 1, clientX: 500, clientY: 500 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 540, clientY: 500 });
    fireEvent.keyDown(view, { key: "Escape" });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 540, clientY: 500 });
    expect(layout().gap).toBe(20);
    expect(store.getDocument().manifest.revision).toBe(1);
  });

  it("lets go of a gap token in the same step, and says so", async () => {
    const token = { id: parseId("space"), name: "space.m", kind: { kind: "spacing" }, value: 24, alias: null } as Document["tokens"][number];
    const view = await open(frame({ token_bindings: { gap: parseId("space") } }), ["f"], [token]);
    drag(view, "gap-0-0", 8, 0);
    // From the 24 of the token, which is what is drawn.
    expect(layout().gap).toBe(40);
    expect(node("f").token_bindings?.gap).toBeUndefined();
    expect(window.document.body.textContent).toContain("Unlinked from the token.");
    store.undo();
    expect(node("f").token_bindings?.gap?.value).toBe("space");
  });

  it("opens a field on a click, which takes a typed number", async () => {
    const view = await open(frame(), ["f"]);
    drag(view, "left", 0, 0);
    const field = screen.getByRole("textbox", { name: "Left padding" }) as HTMLInputElement;
    expect(field.value).toBe("20");
    fireEvent.change(field, { target: { value: "48" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(layout().padding).toEqual({ top: 20, right: 20, bottom: 20, left: 48 });
    expect(screen.queryByRole("textbox", { name: "Left padding" })).toBeNull();
  });

  it("has none of them on a small frame, on a locked one, or on a free one", async () => {
    await open(frame({ geometry: { x: 100, y: 100, width: 90, height: 200, rotation: 0 } }), ["f"]);
    expect(keys()).toEqual(["repeat"]);
    cleanup();
    await open(frame({ layout: { kind: "none" } }), ["f"]);
    expect(keys()).toEqual(["repeat"]);
    cleanup();
    // A locked layer has an outline and no handles at all.
    await open(frame({ locked: true }), ["f"], [], "[data-selection-id]");
    expect(keys()).toEqual([]);
  });
});

describe("V5-F08: handles between evenly spaced layers", () => {
  const row = () => [free("a", 0), free("b", 100), free("c", 200)];
  const xs = () => ["a", "b", "c"].map((id) => node(id).geometry.x);

  it("has a bar in each gap, and a dot on the layer under the pointer only", async () => {
    const view = await open(row(), ["a", "b", "c"]);
    // At rest nothing lies on a layer: a dot in the middle of a small picture would hide it and take its press.
    expect(keys()).toEqual(["between-x-0", "between-x-1"]);
    over(view, 40);
    expect(keys()).toEqual(["between-x-0", "between-x-1", "swap-a"]);
    over(view, 240);
    expect(keys()).toEqual(["between-x-0", "between-x-1", "swap-c"]);
    over(view, 90);
    expect(keys()).toEqual(["between-x-0", "between-x-1"]);
    over(view, 140);
    fireEvent.pointerLeave(view);
    expect(keys()).toEqual(["between-x-0", "between-x-1"]);
  });

  it("drags all gaps at once, and the first layer stays", async () => {
    const view = await open(row(), ["a", "b", "c"]);
    drag(view, "between-x-0", 5, 0);
    expect(xs()).toEqual([0, 110, 220]);
    store.undo();
    expect(xs()).toEqual([0, 100, 200]);
  });

  it("changes two layers over when a dot is dragged onto another", async () => {
    const view = await open(row(), ["a", "b", "c"]);
    over(view, 40);
    fireEvent.pointerDown(handle("swap-a")!, { button: 0, pointerId: 1, clientX: 40, clientY: 30 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 230, clientY: 30 });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 230, clientY: 30 });
    expect(xs()).toEqual([200, 100, 0]);
  });

  it("has none for layers that are not even, or smaller than 24 px", async () => {
    await open([free("a", 0), free("b", 100), free("c", 230)], ["a", "b", "c"]);
    expect(keys()).toEqual([]);
    cleanup();
    await open([free("a", 0, 0, 20), free("b", 40, 0, 20), free("c", 80, 0, 20)], ["a", "b", "c"]);
    expect(keys()).toEqual([]);
  });
});

describe("V5-F08: handles between layers, with locked layers and frames", () => {
  const xs = (ids: string[]) => ids.map((id) => node(id).geometry.x);
  const locked = () => [free("a", 0), { ...free("b", 100), locked: true }, free("c", 200), free("d", 300)];

  it("sets every gap around a locked layer, and counts the layers it moved", async () => {
    const view = await open(locked(), ["a", "b", "c", "d"], [], "[data-space-handle]");
    drag(view, "between-x-0", 10, 0);
    expect(xs(["a", "b", "c", "d"])).toEqual([-20, 100, 220, 340]);
    expect(window.document.body.textContent).toContain("Spacing set to 40 px. Layers moved: 3.");
  });

  it("changes two layers of unlike widths over around a locked one", async () => {
    const view = await open([free("a", 0, 0, 40), { ...free("b", 60), locked: true }, free("c", 160, 0, 120)], ["a", "b", "c"], [], "[data-space-handle]");
    over(view, 20);
    fireEvent.pointerDown(handle("swap-a")!, { button: 0, pointerId: 1, clientX: 20, clientY: 30 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 220, clientY: 30 });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 220, clientY: 30 });
    expect(xs(["a", "b", "c"])).toEqual([160, 60, -80]);
  });

  it("has none for layers of two frames, which would push one out of its own", async () => {
    const inside = (id: string, parent: string, x: number): Node => boxNode(id, parent, [], { kind: "rect", geometry: { x, y: 0, width: 80, height: 60, rotation: 0 } });
    const nodes = [
      boxNode("f", null, ["a", "b"], { geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 } }),
      inside("a", "f", 10), inside("b", "f", 110),
      boxNode("g", null, ["c"], { geometry: { x: 200, y: 0, width: 100, height: 100, rotation: 0 } }),
      inside("c", "g", 10),
    ];
    await open(nodes, ["a", "b", "c"], [], "[data-selection-id]");
    expect(keys()).toEqual([]);
  });

  it("turns the cursor of a handle with a turned frame", async () => {
    await open(frame({ geometry: { x: 100, y: 100, width: 400, height: 200, rotation: 90 } }), ["f"]);
    expect(handle("left")!.style.cursor).toBe("ns-resize");
    expect(handle("top")!.style.cursor).toBe("ew-resize");
  });
});

describe("V5-F08: a double click on a side", () => {
  /** Two clicks as a browser sends them, then the double click. */
  function double(view: HTMLElement, x: number, y: number, over: Record<string, boolean> = {}) {
    for (let click = 0; click < 2; click += 1) {
      fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: x, clientY: y, ...over });
      fireEvent.pointerUp(view, { pointerId: 1, clientX: x, clientY: y, ...over });
    }
    fireEvent.doubleClick(view, { clientX: x, clientY: y, ...over });
  }
  const nested = () => frame({ layout: { kind: "none" } });
  const geometry = (id: string) => [node(id).geometry.x, node(id).geometry.y, node(id).geometry.width, node(id).geometry.height];

  it("fills the parent along that side only, from just outside it, and keeps the layer chosen", async () => {
    const view = await open(nested(), ["a"]);
    // "a" covers 120 to 200 by 120 to 180; its right side.
    double(view, 204, 150);
    expect(geometry("a")).toEqual([0, 20, 400, 60]);
    store.undo();
    expect(geometry("a")).toEqual([20, 20, 80, 60]);
  });

  it("leaves a click beside the layer to the neighbor it lands on", async () => {
    // Between the handles of the right side, 4 px beside "a".
    const view = await open([free("a", 0), free("n", 82)], ["a"]);
    fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 84, clientY: 15 });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 84, clientY: 15 });
    expect([...window.document.querySelectorAll<HTMLElement>("[data-selection-id]")].map((item) => item.dataset.selectionId)).toEqual(["n"]);
  });

  it("opens the points of a drawn shape when its outline is double-clicked, not filling the parent", async () => {
    const line = (id: string, x0: number, y0: number, x1: number, y1: number) => ({ id, p0: { x: x0, y: y0 }, c1: { x: x0, y: y0 }, c2: { x: x1, y: y1 }, p1: { x: x1, y: y1 } });
    const path = boxNode("a", "f", [], {
      kind: "rect", geometry: { x: 20, y: 20, width: 80, height: 60, rotation: 0 },
      surface: { curves: [line("c1", 0, 0, 80, 0), line("c2", 80, 0, 80, 60)], path_open: true } as Node["surface"],
    });
    const view = await open([boxNode("f", null, ["a"], { geometry: { x: 100, y: 100, width: 400, height: 200, rotation: 0 } }), path], ["a"]);
    // The right end of the box, where the second line of the shape runs; between the handles.
    double(view, 198, 138);
    expect(geometry("a")).toEqual([20, 20, 80, 60]);
  });

  it("fills with Alt where it would fit, and hugs without", async () => {
    const view = await open(frame(), ["f"]);
    double(view, 496, 200);
    expect(node("f").size_mode).toEqual(["hug", "fixed"]);
    double(view, 496, 200, { altKey: true });
    expect(window.document.body.textContent).toContain("there is nothing to fill");
  });
});

describe("V5-F08: the handle that makes a grid", () => {
  const all = () => store.getDocument().manifest.pages[0]!.nodes.map((item) => [item.geometry.x, item.geometry.y]);

  it("repeats the layer into the columns and rows the drag reaches, as one step", async () => {
    const view = await open([free("a", 0)], ["a"]);
    // A step is 96 px wide and 76 px high: two more columns, one more row.
    drag(view, "repeat", 200, 80);
    expect(all()).toEqual([[0, 0], [96, 0], [192, 0], [0, 76], [96, 76], [192, 76]]);
    store.undo();
    expect(all()).toEqual([[0, 0]]);
  });

  it("shows how many while it is dragged, and Escape makes none", async () => {
    const view = await open([free("a", 0)], ["a"]);
    fireEvent.pointerDown(handle("repeat")!, { button: 0, pointerId: 1, clientX: 100, clientY: 80 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 300, clientY: 80 });
    expect(screen.getByTestId("canvas-space-chip").textContent).toBe("3 × 1");
    expect(window.document.querySelectorAll(".lh-canvas-repeat-copy")).toHaveLength(2);
    fireEvent.keyDown(view, { key: "Escape" });
    expect(all()).toEqual([[0, 0]]);
  });

  it("stops at 200 copies", async () => {
    const view = await open([free("a", 0)], ["a"]);
    drag(view, "repeat", 96 * 40, 76 * 40);
    expect(all().length).toBeLessThanOrEqual(201);
    expect(all().length).toBeGreaterThan(180);
  });

  it("is not there for a layer that a layout places, or a small one", async () => {
    await open(frame(), ["a"]);
    expect(keys()).toEqual([]);
    cleanup();
    await open([free("a", 0, 0, 20)], ["a"]);
    expect(keys()).toEqual([]);
  });
});

describe("P2-B-02: the pointer that did not leave the canvas", () => {
  const rounds = () => window.document.querySelectorAll("[data-round]").length;

  it("keeps the corner handles when a drag ends and the browser says the pointer left, though it is still there", async () => {
    const view = await open([free("a", 0, 0, 200)].map((item) => ({ ...item, geometry: { ...item.geometry, height: 100 } })), ["a"]);
    over(view, 100, 50);
    expect(rounds()).toBe(4);
    // WebKit says this after it releases a captured pointer: gone to nothing, from a point inside the canvas.
    fireEvent.pointerOut(view, { pointerId: 1, clientX: 100, clientY: 50, relatedTarget: null });
    expect(rounds()).toBe(4);
    // Onto something that lies over the canvas, and out of the window, it has left.
    fireEvent.pointerOut(view, { pointerId: 1, clientX: 100, clientY: 50, relatedTarget: window.document.body });
    expect(rounds()).toBe(0);
    over(view, 100, 50);
    fireEvent.pointerOut(view, { pointerId: 1, clientX: -5, clientY: 50, relatedTarget: null });
    expect(rounds()).toBe(0);
  });
});

// V5-F08: grids and guides shown and hidden, the pixel grid of its own, and the grids of new frames.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type FrameLayoutGrid, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { getViewPreferences, newFrameGrids, setViewPreferences } from "./viewPreferences.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { documentWithStartFrame } from "../kits/blankStart.ts";
import { PREFERENCES_STORAGE_KEY, readPreferences } from "../preferences.ts";
import { setLocale } from "../i18n/index.ts";

const sceneFor = (doc: Document, width: number, height: number): RendererScene => ({
  revision: doc.manifest.revision,
  width,
  height,
  layoutContentHash: String(doc.manifest.revision),
  nodes: doc.manifest.pages[0]!.nodes.map((n) => ({ id: n.id.value, kind: n.kind, ...n.geometry, painted: true })),
  diagnostics: [],
  png: new Uint8Array(0),
  rgba: new Uint8Array(width * height * 4),
});
const fake = async (): Promise<RustRenderer> => ({
  project: sceneFor,
  projectShapes: sceneFor,
  projectWire: () => { throw new Error("unused"); },
  projectShapesWire: () => { throw new Error("unused"); },
  hitTest: () => null,
  dispose: () => {},
});

const columns: FrameLayoutGrid = { id: parseId("c"), kind: "columns", count: 4, margin: 16, gutter: 8, visible: true };
const rows: FrameLayoutGrid = { id: parseId("r"), kind: "rows", count: 3, margin: 0, gutter: 8, visible: true };
const squares: FrameLayoutGrid = { id: parseId("s"), kind: "square", size: 8, visible: true };

function startDocument(): Document {
  const frame = boxNode("frame", null, [], {
    geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    layout_grids: [columns, rows, squares],
    baseline_grid: { offset: 0, step: 8, visible: true },
    guides: [{ id: parseId("g"), axis: "x", position: 40 }],
  } as Partial<Node>);
  const document = boxDocument([frame]);
  document.manifest.pages[0]!.ordered_root_ids = [frame.id];
  return document;
}

let store: DocumentStore;
let selections: string[][];
function Harness({ tool = "select", zoom = 1 }: { tool?: "select" | "frame"; zoom?: number }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [selection, setSelection] = React.useState<string[]>([]);
  selections.push(selection);
  return (
    <CanvasViewport
      document={doc}
      pageId={doc.manifest.pages[0]!.id.value}
      tool={tool}
      onToolChange={() => {}}
      selection={selection}
      onSelectionChange={setSelection}
      initialCamera={{ x: 0, y: 0, zoom }}
      loadRenderer={fake}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

async function open(props: React.ComponentProps<typeof Harness> = {}, document_: Document = startDocument()): Promise<HTMLElement> {
  store = new DocumentStore({ document: document_ });
  selections = [];
  render(<Harness {...props} />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 1500, width: 2000, height: 1500, toJSON: () => ({}) }) as DOMRect;
  await waitFor(() => expect(document.querySelector("[data-frame-name]")).not.toBeNull());
  return view;
}

const count = (selector: string) => document.querySelectorAll(selector).length;
const grids = () => ({
  columns: count('[data-layout-grid-kind="columns"]'),
  rows: count('[data-layout-grid-kind="rows"]'),
  squares: count('[data-layout-grid-kind="square"]'),
  baseline: count(".lh-canvas-baseline-line"),
});
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  window.localStorage.clear();
  setLocale("en");
});

/** A frame with 8 px squares and one layer in it, far from the edges and the middle of the frame. */
function squaredDocument(): Document {
  const frame = boxNode("frame", null, ["layer"], { geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 }, layout_grids: [squares] } as Partial<Node>);
  const layer = boxNode("layer", "frame", [], { geometry: { x: 100, y: 100, width: 40, height: 20, rotation: 0 } } as Partial<Node>);
  const document = boxDocument([frame, layer]);
  document.manifest.pages[0]!.ordered_root_ids = [frame.id];
  return document;
}

/** Drags the layer `dx` screen pixels to the left and says where it lands. */
async function draggedTo(zoom: number, dx: number): Promise<number> {
  cleanup();
  const view = await open({ zoom }, squaredDocument());
  const at = (x: number) => ({ pointerId: 1, clientX: x * zoom, clientY: 110 * zoom });
  fireEvent.pointerDown(view, { button: 0, ...at(120), ctrlKey: false, metaKey: true });
  fireEvent.pointerMove(view, { ...at(120), clientX: 120 * zoom - dx });
  fireEvent.pointerUp(view, { ...at(120), clientX: 120 * zoom - dx });
  return store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "layer")!.geometry.x;
}

describe("V5-F08: a square grid too fine to be drawn", () => {
  it("attracts nothing, as a hidden one does not", async () => {
    // At 40% an 8 px cell is 3.2 px on the screen.
    const fine = await draggedTo(0.4, 35);
    expect(count(".lh-canvas-layout-grid-square")).toBe(0);
    setViewPreferences({ gridsHidden: true });
    expect(await draggedTo(0.4, 35)).toBe(fine);
  });

  it("still attracts where it is drawn", async () => {
    const snapped = await draggedTo(1, 35);
    expect(count(".lh-canvas-layout-grid-square")).toBe(1);
    expect(snapped).toBe(64);
  });
});

describe("V5-F08: showing and hiding the helps of the canvas", () => {
  it("hides and shows every grid with one button, and remembers it on this computer", async () => {
    await open();
    const all = grids();
    expect(all.columns).toBeGreaterThan(0);
    expect(all.rows).toBeGreaterThan(0);
    expect(all.squares).toBeGreaterThan(0);
    expect(all.baseline).toBeGreaterThan(0);
    fireEvent.click(button("Grids"));
    expect(grids()).toEqual({ columns: 0, rows: 0, squares: 0, baseline: 0 });
    expect(getViewPreferences().gridsHidden).toBe(true);
    // The grids themselves keep their own setting.
    expect(store.getDocument().manifest.revision).toBe(startDocument().manifest.revision);
    fireEvent.click(button("Grids"));
    expect(grids()).toEqual(all);
    expect(window.localStorage.getItem(PREFERENCES_STORAGE_KEY)).not.toContain("canvasView");
  });

  it("hides and shows the guides with their own button", async () => {
    await open();
    expect(count("[data-guide-id]")).toBe(1);
    fireEvent.click(button("Guides"));
    expect(count("[data-guide-id]")).toBe(0);
    expect(grids().columns).toBeGreaterThan(0);
  });

  it("shows hidden guides again when a new one is dragged from a ruler", async () => {
    setViewPreferences({ guidesHidden: true });
    const view = await open();
    fireEvent.click(button("Rulers"));
    fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 5, clientY: 700 });
    fireEvent.pointerMove(view, { pointerId: 1, clientX: 900, clientY: 700 });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 900, clientY: 700 });
    expect(getViewPreferences().guidesHidden).toBe(false);
    expect(count("[data-guide-id]")).toBe(2);
  });

  it("draws the pixel grid of its own without the pixel preview, from the zoom where the preview draws it", async () => {
    await open({ zoom: 8 });
    expect(count(".lh-canvas-pixel-grid line")).toBe(0);
    fireEvent.click(button("Pixel grid"));
    expect(count(".lh-canvas-pixel-grid line")).toBeGreaterThan(0);
    expect(button("Pixel grid").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("V5-F08: the grids of new frames", () => {
  it("are given to a frame drawn here", async () => {
    setViewPreferences({ newFrameGrids: [columns, squares] });
    const view = await open({ tool: "frame" });
    fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 500, clientY: 500 });
    fireEvent.pointerMove(view, { pointerId: 1, clientX: 900, clientY: 800 });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 900, clientY: 800 });
    const made = store.getDocument().manifest.pages[0]!.nodes[1]!;
    expect(made.layout_grids?.map((grid) => grid.kind)).toEqual(["columns", "square"]);
  });

  it("are given to the first frame of a new project, without a grid too big for it", () => {
    setViewPreferences({ newFrameGrids: [{ ...columns, count: 4, margin: 300 } as FrameLayoutGrid, squares] });
    expect(newFrameGrids(1440, 960).map((grid) => grid.kind)).toEqual(["columns", "square"]);
    const phone = documentWithStartFrame("New", "frame-phone", "Phone");
    expect(phone.manifest.pages[0]!.nodes[0]!.layout_grids?.map((grid) => grid.kind)).toEqual(["square"]);
  });

  it("are left out when what was stored is not a grid", () => {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ canvasView: { newFrameGrids: [{ kind: "square", size: 1 }, "x", { kind: "columns", count: 2, margin: 0, gutter: 0 }] } }));
    expect(getViewPreferences().newFrameGrids.map((grid) => grid.kind)).toEqual(["columns"]);
    expect(readPreferences().density).toBe("comfortable");
    expect(getViewPreferences().newFrameGrids).toHaveLength(1);
  });
});

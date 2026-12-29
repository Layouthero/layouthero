// Frame from cells on the canvas: drag across empty cells, Shift + click a second cell, or the
// arrows with Shift, then Enter offers the action and the button makes the frame. The picture of the
// grid does not change: the frame takes the cells and the layers inside move with it.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { setLocale } from "../i18n/index.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { resetFrameFromCellsMarking, setFrameFromCellsMarking, setFrameFromCellsRectangle } from "./frameFromCellsUi.ts";

const gridLayout: LayoutGrid = {
  kind: "grid", columns: 3, gap: 10, row_gap: 10, padding: { top: 20, right: 20, bottom: 20, left: 20 },
  align: "start",
  row_tracks: [{ kind: "px", value: 60 }, { kind: "px", value: 60 }],
};

function nodes(): Node[] {
  return [
    boxNode("f", null, ["a"], { geometry: { x: 100, y: 100, width: 400, height: 200, rotation: 0 }, layout: gridLayout }),
    boxNode("a", "f", [], { kind: "rect", geometry: { x: 20, y: 20, width: 60, height: 40, rotation: 0 }, grid_cell: { column: 1, row: 1 } }),
  ];
}

const sceneFor = (doc: Document): RendererScene => {
  const all = doc.manifest.pages[0]!.nodes;
  const grid = all[0]!;
  const columns: [number, number][] = [[20, 113.333], [143.333, 113.333], [266.666, 113.334]];
  return {
    revision: doc.manifest.revision, width: 800, height: 600, layoutContentHash: String(doc.manifest.revision),
    nodes: all.map((item) => ({ id: item.id.value, kind: item.kind, ...item.geometry, ...(item.parent_id ? { x: item.geometry.x + grid.geometry.x, y: item.geometry.y + grid.geometry.y } : {}), painted: true })),
    diagnostics: [], grids: [{ id: "f", columns, rows: [[20, 60], [90, 60]] }],
    png: new Uint8Array(0), rgba: new Uint8Array(800 * 600 * 4),
  };
};
const fake = async (): Promise<RustRenderer> => ({
  project: sceneFor, projectShapes: sceneFor,
  projectWire: () => { throw new Error("unused"); },
  projectShapesWire: () => { throw new Error("unused"); },
  hitTest: () => null, dispose: () => {},
});

let store: DocumentStore;
let lastCommand: unknown = null;

function Harness({ loadRenderer = fake }: { loadRenderer?: () => Promise<RustRenderer> }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  return (
    <CanvasViewport
      document={doc} pageId={doc.manifest.pages[0]!.id.value} tool="select"
      onToolChange={() => {}} selection={["f"]} onSelectionChange={() => {}}
      initialCamera={{ x: 0, y: 0, zoom: 1 }} loadRenderer={loadRenderer}
      onCommand={(batch) => {
        lastCommand = batch;
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

async function open(): Promise<HTMLElement> {
  const document = boxDocument(nodes());
  document.manifest.pages[0]!.ordered_root_ids = [parseId("f")];
  store = new DocumentStore({ document });
  render(<Harness />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 1500, width: 2000, height: 1500, toJSON: () => ({}) }) as DOMRect;
  await waitFor(() => expect(window.document.querySelector("[data-track-head]")).not.toBeNull());
  return view;
}

const find = (selector: string): HTMLElement => {
  const element = window.document.querySelector<HTMLElement>(selector);
  expect(element, selector).not.toBeNull();
  return element!;
};

beforeEach(() => { setLocale("en"); resetFrameFromCellsMarking(); });

describe("frame from cells on the canvas", () => {
  it("with the marking mode off, an arrow moves the grid by one pixel and a drag moves it", async () => {
    const view = await open();
    fireEvent.keyDown(view, { key: "ArrowRight" });
    const moved = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "f")!;
    expect(moved.geometry.x).toBe(101);
    expect(window.document.querySelector('[data-testid="canvas-cell-range"]')).toBeNull();
    // A drag from an empty cell (column 2, row 1) moves the grid, it does not mark cells.
    fireEvent.pointerDown(view, { clientX: 300, clientY: 150, pointerId: 7, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(view, { clientX: 340, clientY: 150, pointerId: 7, pointerType: "mouse" });
    fireEvent.pointerUp(view, { clientX: 340, clientY: 150, pointerId: 7, pointerType: "mouse" });
    const dragged = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "f")!;
    expect(dragged.geometry.x).toBe(141);
    expect(window.document.querySelector('[data-testid="canvas-cell-range"]')).toBeNull();
  });

  it("before the first picture an arrow in the marking mode leaves the grid where it is", () => {
    const document = boxDocument(nodes());
    document.manifest.pages[0]!.ordered_root_ids = [parseId("f")];
    store = new DocumentStore({ document });
    // The engine never arrives, as in the moment after a project is opened.
    render(<Harness loadRenderer={() => new Promise<RustRenderer>(() => {})} />);
    const view = screen.getByRole("application", { name: "Design canvas" });
    act(() => { setFrameFromCellsMarking(true, "f"); });
    fireEvent.keyDown(view, { key: "ArrowRight" });
    fireEvent.keyDown(view, { key: "ArrowRight", shiftKey: true });
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.geometry.x).toBe(100);
    // Without the mode the same key moves the grid, picture or not.
    act(() => { setFrameFromCellsMarking(false); });
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.geometry.x).toBe(101);
  });

  it("with the marking mode on, a press on an occupied cell marks it, and a finger marks as a mouse does", async () => {
    const view = await open();
    act(() => { setFrameFromCellsMarking(true, "f"); });
    // Cell 1, row 1 holds layer a; the old empty-cells-only rule would leave it unmarked.
    fireEvent.pointerDown(view, { clientX: 170, clientY: 150, pointerId: 7, button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(view, { clientX: 170, clientY: 150, pointerId: 7, pointerType: "mouse" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "1", row: "1", columns: "1", rows: "1" });
    fireEvent.pointerDown(view, { clientX: 300, clientY: 150, pointerId: 8, button: 0, pointerType: "touch" });
    fireEvent.pointerUp(view, { clientX: 300, clientY: 150, pointerId: 8, pointerType: "touch" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "2", row: "1", columns: "1", rows: "1" });
  });

  it("Escape takes the mark away first, then ends the marking mode", async () => {
    const view = await open();
    act(() => { setFrameFromCellsMarking(true, "f"); });
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "2", row: "1" });
    fireEvent.keyDown(view, { key: "Escape" });
    expect(window.document.querySelector('[data-testid="canvas-cell-range"]')).toBeNull();
    // The mode is still on: an arrow marks again instead of moving the grid.
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "2", row: "1" });
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "f")!.geometry.x).toBe(100);
    fireEvent.keyDown(view, { key: "Escape" });
    fireEvent.keyDown(view, { key: "Escape" });
    // The mode has ended: an arrow moves the grid again.
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "f")!.geometry.x).toBe(101);
  });

  it("drags across empty cells and makes the frame from the button", async () => {
    const view = await open();
    act(() => { setFrameFromCellsMarking(true, "f"); });
    const press = (clientX: number, clientY: number) => fireEvent.pointerDown(view, { clientX, clientY, pointerId: 7, button: 0, pointerType: "mouse" });
    press(300, 150); // cell 2, row 1
    fireEvent.pointerMove(view, { clientX: 420, clientY: 150, pointerId: 7, pointerType: "mouse" }); // cell 3
    fireEvent.pointerUp(view, { clientX: 420, clientY: 150, pointerId: 7, pointerType: "mouse" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "2", row: "1", columns: "2", rows: "1" });
    await act(async () => { fireEvent.click(screen.getByTestId("canvas-frame-from-cells")); });
    const grid = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "f")!;
    expect(grid.children.map((id) => id.value)[0]).toBe("a");
    expect(grid.children).toHaveLength(2);
    const frame = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.parent_id?.value === "f" && item.kind === "frame")!;
    expect(frame.id.value).toBe(grid.children[1]!.value);
    expect(frame.grid_cell).toEqual({ column: 2, row: 1, justify: "stretch", align: "stretch" });
    expect(frame.layout).toMatchObject({ kind: "grid", columns: 2, gap: 10, row_gap: 10 });
  });

  it("leaves a press on the canvas button alone, so the button can be clicked", async () => {
    const view = await open();
    act(() => { setFrameFromCellsMarking(true, "f"); });
    const press = (clientX: number, clientY: number) => fireEvent.pointerDown(view, { clientX, clientY, pointerId: 7, button: 0, pointerType: "mouse" });
    press(300, 150);
    fireEvent.pointerMove(view, { clientX: 420, clientY: 150, pointerId: 7, pointerType: "mouse" });
    fireEvent.pointerUp(view, { clientX: 420, clientY: 150, pointerId: 7, pointerType: "mouse" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "2", columns: "2" });
    // A press on the button is a press on the button, not on the cell below it.
    fireEvent.pointerDown(screen.getByTestId("canvas-frame-from-cells"), { clientX: 300, clientY: 150, pointerId: 9, button: 0, pointerType: "mouse" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "2", columns: "2" });
    await act(async () => { fireEvent.click(screen.getByTestId("canvas-frame-from-cells")); });
    const frame = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.parent_id?.value === "f" && item.kind === "frame")!;
    expect(frame.grid_cell).toEqual({ column: 2, row: 1, justify: "stretch", align: "stretch" });
  });

  it("widens with Shift + click on a second cell", async () => {
    const view = await open();
    act(() => { setFrameFromCellsMarking(true, "f"); });
    const click = (clientX: number, clientY: number, shiftKey = false) => {
      fireEvent.pointerDown(view, { clientX, clientY, pointerId: 7, button: 0, pointerType: "mouse", shiftKey });
      fireEvent.pointerUp(view, { clientX, clientY, pointerId: 7, pointerType: "mouse", shiftKey });
    };
    click(300, 150);
    click(420, 220, true); // cell 3, row 2
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "2", row: "1", columns: "2", rows: "2" });
  });

  it("moves with the arrows, widens with Shift, offers the action on Enter, and ends on Escape", async () => {
    const view = await open();
    act(() => { setFrameFromCellsMarking(true, "f"); });
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "2", row: "1", columns: "1", rows: "1" });
    fireEvent.keyDown(view, { key: "ArrowDown", shiftKey: true });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "2", row: "1", columns: "1", rows: "2" });
    fireEvent.keyDown(view, { key: "Enter" });
    expect(screen.getByTestId("canvas-frame-from-cells")).toBeTruthy();
    fireEvent.keyDown(view, { key: "Escape" });
    expect(window.document.querySelector('[data-testid="canvas-cell-range"]')).toBeNull();
    expect(window.document.querySelector('[data-testid="canvas-frame-from-cells"]')).toBeNull();
    // That Escape took the mark away; the mode is still on, so a second Escape ends it.
    fireEvent.keyDown(view, { key: "Escape" });
    // Escape with nothing marked ends the mode: an arrow moves the grid again.
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "f")!.geometry.x).toBe(101);
  });
});

describe("marking with a finger", () => {
  it("a tap marks, and the click that follows a finger does not press the new button", async () => {
    const view = await open();
    const revision = store.getDocument().manifest.revision;
    act(() => { setFrameFromCellsMarking(true, "f"); });
    fireEvent.pointerDown(view, { clientX: 300, clientY: 150, pointerId: 7, button: 0, pointerType: "touch" });
    fireEvent.pointerUp(view, { clientX: 300, clientY: 150, pointerId: 7, pointerType: "touch" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "2", row: "1", columns: "1", rows: "1" });
    // The compatibility touchend after the marking tap is cancelled, so no ghost click presses the button.
    const end = new Event("touchend", { bubbles: true, cancelable: true });
    view.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(true);
    expect(store.getDocument().manifest.revision).toBe(revision);
    // An intentional tap on the button is not cancelled: its click makes the frame.
    const button = screen.getByTestId("canvas-frame-from-cells");
    fireEvent.pointerDown(button, { clientX: 300, clientY: 150, pointerId: 8, button: 0, pointerType: "touch" });
    fireEvent.pointerUp(button, { clientX: 300, clientY: 150, pointerId: 8, pointerType: "touch" });
    const own = new Event("touchend", { bubbles: true, cancelable: true });
    button.dispatchEvent(own);
    expect(own.defaultPrevented).toBe(false);
    await act(async () => { fireEvent.click(button); });
    expect(store.getDocument().manifest.pages[0]!.nodes.some((item) => item.parent_id?.value === "f" && item.kind === "frame")).toBe(true);
  });

  it("a one-finger drag widens the range", async () => {
    const view = await open();
    act(() => { setFrameFromCellsMarking(true, "f"); });
    fireEvent.pointerDown(view, { clientX: 300, clientY: 150, pointerId: 7, button: 0, pointerType: "touch" });
    fireEvent.pointerMove(view, { clientX: 420, clientY: 220, pointerId: 7, pointerType: "touch" });
    fireEvent.pointerUp(view, { clientX: 420, clientY: 220, pointerId: 7, pointerType: "touch" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ column: "2", row: "1", columns: "2", rows: "2" });
  });

  it("a second finger ends the marking without a half-made range", async () => {
    const view = await open();
    act(() => { setFrameFromCellsMarking(true, "f"); });
    fireEvent.pointerDown(view, { clientX: 300, clientY: 150, pointerId: 7, button: 0, pointerType: "touch" });
    fireEvent.pointerMove(view, { clientX: 420, clientY: 150, pointerId: 7, pointerType: "touch" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ columns: "2" });
    // The second finger is for the canvas, not a new range: the drag's marking ends whole.
    fireEvent.pointerDown(view, { clientX: 420, clientY: 220, pointerId: 8, button: 0, pointerType: "touch" });
    expect(window.document.querySelector('[data-testid="canvas-cell-range"]')).toBeNull();
    expect(window.document.querySelector('[data-testid="canvas-frame-from-cells"]')).toBeNull();
  });

  it("a cancel during a finger drag takes the half-made range away", async () => {
    const view = await open();
    act(() => { setFrameFromCellsMarking(true, "f"); });
    fireEvent.pointerDown(view, { clientX: 300, clientY: 150, pointerId: 7, button: 0, pointerType: "touch" });
    fireEvent.pointerMove(view, { clientX: 420, clientY: 150, pointerId: 7, pointerType: "touch" });
    expect(find('[data-testid="canvas-cell-range"]').dataset).toMatchObject({ columns: "2" });
    fireEvent.pointerCancel(view);
    expect(window.document.querySelector('[data-testid="canvas-cell-range"]')).toBeNull();
  });

  it("a finger on a line in the mode does not let the grid go", async () => {
    const view = await open();
    act(() => { setFrameFromCellsMarking(true, "f"); });
    const before = store.getDocument().manifest.pages[0]!.nodes[0]!;
    const line = find('[data-track-line="column-0"]');
    fireEvent.pointerDown(line, { clientX: 233, clientY: 150, pointerId: 7, button: 0, pointerType: "touch" });
    fireEvent.pointerMove(view, { clientX: 280, clientY: 150, pointerId: 7, pointerType: "touch" });
    fireEvent.pointerUp(view, { clientX: 280, clientY: 150, pointerId: 7, pointerType: "touch" });
    const after = store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(after.geometry).toEqual(before.geometry);
    expect(after.layout).toEqual(before.layout);
  });

  it("a finger on a header in the mode does not move the track", async () => {
    const view = await open();
    act(() => { setFrameFromCellsMarking(true, "f"); });
    const before = store.getDocument().manifest.pages[0]!.nodes[0]!.layout;
    const head = find('[data-track-head="column-0"]');
    fireEvent.pointerDown(head, { clientX: 160, clientY: 70, pointerId: 7, button: 0, pointerType: "touch" });
    fireEvent.pointerMove(view, { clientX: 420, clientY: 70, pointerId: 7, pointerType: "touch" });
    fireEvent.pointerUp(view, { clientX: 420, clientY: 70, pointerId: 7, pointerType: "touch" });
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout).toEqual(before);
  });
});

// V5-W02, B088: the headers and lines of the columns and rows of a chosen grid on the canvas.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { activeRange, DocumentStore, nodeForRange, parseId, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { escapeFrameFromCellsMarking, getFrameFromCellsMarking, resetFrameFromCellsMarking, setFrameFromCellsMarking, setFrameFromCellsRectangle } from "./frameFromCellsUi.ts";
import { setLocale } from "../i18n/index.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

const PADDING = 20;
const GAP = 10;

/** A scene as the engine would give it for one grid of one row of layers: shares and pixels only. */
const sceneFor = (doc: Document, width: number, height: number): RendererScene => {
  const nodes = doc.manifest.pages[0]!.nodes;
  const range = activeRange(doc.manifest.breakpoints, nodes[0]!.geometry.width);
  const grid = nodeForRange(nodes[0]!, range?.id.value);
  const layout = grid.layout as LayoutGrid;
  const tracks = Array.from({ length: layout.columns }, (_, index) => layout.column_tracks?.[index] ?? { kind: "fr" as const });
  const inner = grid.geometry.width - 2 * PADDING - GAP * (layout.columns - 1);
  const fixed = tracks.reduce((sum, track) => sum + (track.kind === "px" ? track.value! : 0), 0);
  const shares = tracks.filter((track) => track.kind !== "px").length;
  let at = PADDING;
  const columns = tracks.map((track): [number, number] => {
    const size = track.kind === "px" ? track.value! : (inner - fixed) / shares;
    const line: [number, number] = [at, size];
    at += size + GAP;
    return line;
  });
  const first = layout.row_tracks?.[0];
  const tall = first?.kind === "px" ? first.value! : 60;
  const rows: [number, number][] = [[PADDING, tall], ...(layout.row_tracks ?? []).slice(1).map((): [number, number] => [PADDING + tall + GAP, 0])];
  return {
    revision: doc.manifest.revision,
    width,
    height,
    layoutContentHash: String(doc.manifest.revision),
    nodes: nodes.map((n) => ({ id: n.id.value, kind: n.kind, ...n.geometry, ...(n.parent_id ? { x: n.geometry.x + grid.geometry.x, y: n.geometry.y + grid.geometry.y } : {}), painted: true })),
    diagnostics: [],
    grids: layout.kind === "grid" ? [{ id: grid.id.value, columns, rows }] : [],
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

const gridLayout = (over: Partial<LayoutGrid> = {}): LayoutGrid => ({
  kind: "grid", columns: 3, gap: GAP, row_gap: GAP, padding: { top: PADDING, right: PADDING, bottom: PADDING, left: PADDING }, align: "start", ...over,
});
const child = (id: string, x: number): Node => boxNode(id, "f", [], { kind: "rect", geometry: { x, y: 20, width: 60, height: 60, rotation: 0 } });
const frame = (layout: Node["layout"] = gridLayout()): Node[] => [
  boxNode("f", null, ["a", "b", "c"], { geometry: { x: 100, y: 100, width: 400, height: 200, rotation: 0 }, layout }),
  child("a", 20),
  child("b", 147),
  child("c", 273),
];

let store: DocumentStore;
/** Shows the canvas a change that did not come from it: another person, the assistant, a history step. */
let refresh = () => {};

let zoomed = 1;
/** What the canvas asked to have selected. */
let asked: (readonly string[])[] = [];

function Harness() {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  refresh = () => setDoc(store.getDocument());
  return (
    <CanvasViewport
      document={doc}
      pageId={doc.manifest.pages[0]!.id.value}
      tool="select"
      onToolChange={() => {}}
      selection={["f"]}
      onSelectionChange={(next) => asked.push(next)}
      initialCamera={{ x: 0, y: 0, zoom: zoomed }}
      loadRenderer={fake}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

async function open(layout?: Node["layout"], change?: (document: Document) => void): Promise<HTMLElement> {
  const nodes = frame(layout);
  const document: Document = boxDocument(nodes);
  document.manifest.pages[0]!.ordered_root_ids = [nodes[0]!.id];
  change?.(document);
  store = new DocumentStore({ document });
  render(<Harness />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 1500, width: 2000, height: 1500, toJSON: () => ({}) }) as DOMRect;
  await waitFor(() => expect(window.document.querySelector("[data-handle]")).not.toBeNull());
  return view;
}

const find = (selector: string): HTMLElement => {
  const element = window.document.querySelector<HTMLElement>(selector);
  expect(element, selector).not.toBeNull();
  return element!;
};
const heads = (axis: string) => [...window.document.querySelectorAll<HTMLElement>(`[data-track-head^="${axis}-"]`)].map((item) => item.textContent);
const layout = () => store.getDocument().manifest.pages[0]!.nodes[0]!.layout as LayoutGrid;
const revision = () => store.getDocument().manifest.revision;

function press(element: HTMLElement, view: HTMLElement, from: [number, number], to: [number, number] = from, pointerType = "mouse"): void {
  const at = ([clientX, clientY]: [number, number]) => ({ clientX, clientY, pointerId: 7, button: 0, pointerType });
  fireEvent.pointerDown(element, at(from));
  if (to !== from) fireEvent.pointerMove(view, at(to));
  fireEvent.pointerUp(view, at(to));
}

const range = () => window.document.querySelector('[data-testid="canvas-cell-range"]');
const escapeOn = (element: Element | null) => fireEvent.keyDown(element!, { key: "Escape" });

/** Marks two cells by a drag, after which the button of the action holds the focus. */
async function markByDrag(): Promise<HTMLElement> {
  const view = await open();
  act(() => setFrameFromCellsMarking(true, "f"));
  press(view, view, [130, 130], [260, 130]);
  expect(range()).not.toBeNull();
  expect(window.document.activeElement).toBe(find('[data-testid="canvas-frame-from-cells"]'));
  return view;
}

describe("Escape while cells are marked", () => {
  beforeEach(() => {
    cleanup();
    resetFrameFromCellsMarking();
    setLocale("en");
    zoomed = 1;
  });

  it("takes the mark away, then ends the mode, from the button the drag leaves the focus on", async () => {
    const view = await markByDrag();
    escapeOn(window.document.activeElement);
    expect(range()).toBeNull();
    expect(getFrameFromCellsMarking().on).toBe(true);
    expect(window.document.activeElement).toBe(view);
    escapeOn(window.document.activeElement);
    expect(getFrameFromCellsMarking().on).toBe(false);
  });

  it("takes the drawn range away when the inspector button cleared the mark", async () => {
    await markByDrag();
    act(() => void escapeFrameFromCellsMarking());
    expect(range()).toBeNull();
    expect(getFrameFromCellsMarking().on).toBe(true);
  });

  it("gives the focus back to the inspector button when the mode ends", async () => {
    const button = window.document.createElement("button");
    button.dataset.testid = "grid-frame-mark-cells";
    window.document.body.append(button);
    try {
      const view = await open();
      act(() => setFrameFromCellsMarking(true, "f"));
      view.focus();
      escapeOn(view);
      expect(getFrameFromCellsMarking().on).toBe(false);
      expect(window.document.activeElement).toBe(button);
    } finally {
      button.remove();
    }
  });
});

describe("the marking mode on a grid too small to draw cells on", () => {
  beforeEach(() => {
    cleanup();
    resetFrameFromCellsMarking();
    setLocale("en");
    // 400 x 200 at a fifth: under the smallest size the cells are drawn at.
    zoomed = 0.2;
    asked = [];
  });

  it("keeps the arrows and Enter from moving the grid", async () => {
    const view = await open();
    act(() => setFrameFromCellsMarking(true, "f"));
    const before = revision();
    for (const key of ["ArrowRight", "ArrowDown", "Enter"]) fireEvent.keyDown(view, { key });
    expect(revision()).toBe(before);
    expect(getFrameFromCellsMarking().on).toBe(true);
  });

  it("ends the mode on Escape and leaves the layer chosen", async () => {
    const view = await open();
    act(() => setFrameFromCellsMarking(true, "f"));
    const handled = !escapeOn(view);
    expect(handled).toBe(true);
    expect(getFrameFromCellsMarking().on).toBe(false);
    expect(asked).toEqual([]);
  });
});

describe("what the inspector is told about a grid too small to mark cells on", () => {
  beforeEach(() => {
    cleanup();
    resetFrameFromCellsMarking();
    setLocale("en");
    zoomed = 0.2;
    asked = [];
  });

  it("is that it is too small, until it is zoomed in far enough", async () => {
    const view = await open();
    act(() => setFrameFromCellsMarking(true, "f"));
    expect(getFrameFromCellsMarking().blocked).toBe("small");
    for (let step = 0; step < 12 && getFrameFromCellsMarking().blocked; step += 1) fireEvent.keyDown(view, { key: "+" });
    await waitFor(() => expect(getFrameFromCellsMarking().blocked).toBeNull());
    // The mode works at once: the arrows mark cells.
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(range()).not.toBeNull();
  });

  it("is nothing while the mode is off", async () => {
    await open();
    expect(getFrameFromCellsMarking().blocked).toBeNull();
  });
});

describe("a range typed past the grid while cells are marked", () => {
  beforeEach(() => {
    cleanup();
    resetFrameFromCellsMarking();
    setLocale("en");
    zoomed = 1;
  });

  it("draws no range and keeps the canvas, until it fits again", async () => {
    await open();
    act(() => setFrameFromCellsMarking(true, "f"));
    act(() => setFrameFromCellsRectangle({ column: 9, row: 1, columns: 2, rows: 1 }, "f"));
    expect(find('[data-track-head="column-0"]')).not.toBeNull();
    expect(range()).toBeNull();
    act(() => setFrameFromCellsRectangle({ column: 2, row: 1, columns: 5, rows: 3 }, "f"));
    expect(range()).toBeNull();
    act(() => setFrameFromCellsRectangle({ column: 2, row: 1, columns: 2, rows: 1 }, "f"));
    expect(range()).not.toBeNull();
  });
});

describe("track headers on the canvas", () => {
  beforeEach(() => {
    resetFrameFromCellsMarking();
    cleanup();
    setLocale("en");
    zoomed = 1;
  });

  it("shows the size of each column and row of the chosen grid", async () => {
    await open(gridLayout({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr", value: 2 }, { kind: "auto" }] }));
    expect(heads("column")).toEqual(["80 px", "2fr", "Auto"]);
    expect(heads("row")).toEqual(["Hug"]);
  });

  it("shows none for another layout", async () => {
    await open({ kind: "row", gap: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" });
    expect(window.document.querySelector("[data-track-head]")).toBeNull();
  });

  it("adds a column and a row with the plus", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Add column" }));
    expect(layout().columns).toBe(4);
    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    expect(layout().row_tracks).toEqual([{ kind: "hug" }, { kind: "hug" }]);
  });

  it("sets a column to pixels by a drag of its line, in one step", async () => {
    const view = await open();
    const before = revision();
    // Three equal columns of (400 - 40 - 20) / 3 px; the first line stands after the first of them.
    press(find('[data-track-line="column-0"]'), view, [233, 150], [263, 150]);
    // The drag ends at 143.33: whole px are stored, as by a drag of the frame's handles.
    expect(layout().column_tracks).toEqual([{ kind: "px", value: 143 }, { kind: "fr" }, { kind: "fr" }]);
    expect(revision()).toBe(before + 1);
    store.undo();
    expect(layout()).toStrictEqual(gridLayout());
  });

  it("sets an empty or content row to pixels the same way", async () => {
    const view = await open();
    press(find('[data-track-line="row-0"]'), view, [200, 180], [200, 200]);
    expect(layout().row_tracks).toEqual([{ kind: "px", value: 80 }]);
  });

  it("leaves nothing after Escape", async () => {
    const view = await open();
    const before = revision();
    const line = find('[data-track-line="column-0"]');
    fireEvent.pointerDown(line, { clientX: 233, clientY: 150, pointerId: 7, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(view, { clientX: 300, clientY: 150, pointerId: 7, pointerType: "mouse" });
    fireEvent.keyDown(view, { key: "Escape" });
    fireEvent.pointerUp(view, { clientX: 300, clientY: 150, pointerId: 7, pointerType: "mouse" });
    expect(revision()).toBe(before);
  });

  it("gives a share back on a double click of the line, and a row its content", async () => {
    const view = await open(gridLayout({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr" }, { kind: "fr" }], row_tracks: [{ kind: "px", value: 90 }] }));
    const twice = (selector: string) => {
      press(find(selector), view, [200, 150]);
      press(find(selector), view, [200, 150]);
      fireEvent.doubleClick(view, { clientX: 200, clientY: 150 });
    };
    twice('[data-track-line="column-0"]');
    expect(layout().column_tracks).toBeUndefined();
    twice('[data-track-line="row-0"]');
    expect(layout()).toStrictEqual(gridLayout());
  });

  it("moves a size to another column by a drag of its header", async () => {
    const view = await open(gridLayout({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr" }, { kind: "auto" }] }));
    // Over the third column, which starts at 100 + 20 + 80 + 10 + 125 + 10.
    press(find('[data-track-head="column-0"]'), view, [160, 70], [420, 70]);
    expect(layout().column_tracks).toEqual([{ kind: "fr" }, { kind: "auto" }, { kind: "px", value: 80 }]);
    expect(screen.getByText("The sizes moved with the layers placed in them; flowing layers keep their order.")).toBeTruthy();
  });

  it("carries a placed layer with a dragged header, in one step", async () => {
    const view = await open(gridLayout({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr" }, { kind: "auto" }] }), (document) => {
      document.manifest.pages[0]!.nodes[1]!.grid_cell = { column: 1, row: 1 };
    });
    const before = revision();
    press(find('[data-track-head="column-0"]'), view, [160, 70], [420, 70]);
    expect(layout().column_tracks).toEqual([{ kind: "fr" }, { kind: "auto" }, { kind: "px", value: 80 }]);
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 3, row: 1 });
    expect(revision()).toBe(before + 1);
    store.undo();
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 1, row: 1 });
  });

  it("carries a placed layer when equal tracks trade places, in one step", async () => {
    const view = await open(undefined, (document) => {
      document.manifest.pages[0]!.nodes[1]!.grid_cell = { column: 1, row: 1 };
    });
    const before = revision();
    press(find('[data-track-head="column-0"]'), view, [160, 70], [420, 70]);
    expect(layout()).toStrictEqual(gridLayout());
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 3, row: 1 });
    expect(revision()).toBe(before + 1);
    store.undo();
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 1, row: 1 });
  });

  it("says that a dragged header put a placed layer under a locked one", async () => {
    const view = await open(gridLayout({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr" }, { kind: "auto" }] }), (document) => {
      document.manifest.pages[0]!.nodes[1]!.grid_cell = { column: 1, row: 1 };
      Object.assign(document.manifest.pages[0]!.nodes[2]!, { locked: true, grid_cell: { column: 3, row: 1 } });
    });
    press(find('[data-track-head="column-0"]'), view, [160, 70], [420, 70]);
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 3, row: 1 });
    const name = store.getDocument().manifest.pages[0]!.nodes[1]!.name;
    expect(screen.getByText(`The sizes moved with the layers placed in them; flowing layers keep their order. “${name}” now lies under a locked layer.`)).toBeTruthy();
  });

  it("does not size or move tracks with a finger", async () => {
    const view = await open(gridLayout({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr" }, { kind: "auto" }] }));
    const before = layout();
    press(find('[data-track-head="column-0"]'), view, [160, 70], [420, 70], "touch");
    // A finger on a line is a finger on the canvas: it may move the frame, never a track.
    press(find('[data-track-line="column-0"]'), view, [200, 150], [260, 150], "touch");
    expect(layout()).toStrictEqual(before);
  });
});

describe("a track longer than its frame", () => {
  beforeEach(() => {
    cleanup();
    setLocale("en");
    zoomed = 1;
  });

  const HUGE = 99_999_999;

  it("has a header that stops at the edge of the frame, not over what stands beside it", async () => {
    await open(gridLayout({ column_tracks: [{ kind: "px", value: HUGE }, { kind: "px", value: 50 }, { kind: "px", value: 50 }] }));
    const head = find('[data-track-head="column-0"]');
    expect(parseFloat(head.style.left) + parseFloat(head.style.width)).toBeLessThanOrEqual(100 + 400);
    expect(parseFloat(head.style.width)).toBeGreaterThan(300);
  });

  it("has a row header that stops there too", async () => {
    await open(gridLayout({ row_tracks: [{ kind: "px", value: HUGE }] }));
    const head = find('[data-track-head="row-0"]');
    expect(parseFloat(head.style.top) + parseFloat(head.style.height)).toBeLessThanOrEqual(100 + 200);
  });
});

describe("the plus of a grid with very large tracks", () => {
  beforeEach(() => {
    cleanup();
    resetFrameFromCellsMarking();
    setLocale("en");
    zoomed = 1;
    asked = [];
  });

  const HUGE = 33_554_432;
  const plus = (axis: string) => find(`[data-testid="canvas-track-add-${axis}"]`);
  const huge = gridLayout({ columns: 2, column_tracks: [{ kind: "px", value: HUGE }, { kind: "fr" }], row_tracks: [{ kind: "px", value: HUGE }] });

  it("stands at the edge of the frame that the tracks run past", async () => {
    await open(huge);
    // The frame is 400 x 200 at 100, 100.
    expect(Number.parseFloat(plus("column").style.left)).toBe(100 + 400 + 4);
    expect(Number.parseFloat(plus("row").style.top)).toBe(100 + 200 + 4);
  });

  it("stands at the edge of the view when the edge of the frame is past it too", async () => {
    // A view that ends before the frame does, which starts at 100, 100 and is 400 x 200.
    const size = (name: "clientWidth" | "clientHeight", value: number) => Object.defineProperty(HTMLElement.prototype, name, { value, configurable: true });
    size("clientWidth", 300);
    size("clientHeight", 250);
    try {
      await open(huge);
      expect(Number.parseFloat(plus("column").style.left)).toBe(300 - 20 - 4);
      expect(Number.parseFloat(plus("row").style.top)).toBe(250 - 20 - 4);
      expect(Number.parseFloat(plus("row").style.width)).toBe(18);
    } finally {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    }
  });

  it("is whole for a finger, and goes above the headers where the view ends before it fits beside the grid", async () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query === "(pointer: coarse)", media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
    // The frame ends at 500; the view 20 px after it, and then far after it.
    let width = 520;
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { get: () => width, configurable: true });
    const at = () => ["left", "top", "width", "height"].map((side) => Number.parseFloat(plus("column").style.getPropertyValue(side)));
    try {
      const lower = (document: Document) => { document.manifest.pages[0]!.nodes[0]!.geometry.y = 300; };
      await open(gridLayout(), lower);
      const headers = Number.parseFloat(find('[data-track-head="column-0"]').style.top);
      expect(at()).toEqual([520 - 44 - 4, headers - 44 - 4, 44, 44]);
      cleanup();
      // Too near the top edge of the view for that, it is whole all the same.
      await open(gridLayout());
      expect(at()[0]).toBe(520 - 44 - 4);
      expect(at()[1]).toBeGreaterThanOrEqual(52);
      // The last header ends before it.
      const last = document.querySelector<HTMLElement>('[data-track-head="column-2"]')!;
      expect(Number.parseFloat(last.style.left) + Number.parseFloat(last.style.width)).toBe(at()[0]! - 4);
      cleanup();
      width = 900;
      await open(gridLayout(), lower);
      // The last column ends 20 px before the frame.
      expect(at().map(Math.round)).toEqual([100 + 380 + 4, headers, 44, 44]);
    } finally {
      window.matchMedia = matchMedia;
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
  });
});

describe("a drag while the grid is changed by someone else", () => {
  beforeEach(() => {
    cleanup();
    setLocale("en");
    zoomed = 1;
  });

  it("is dropped, so that a column that was removed stays removed", async () => {
    const view = await open(gridLayout({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr", value: 2 }, { kind: "auto" }] }));
    const line = find('[data-track-line="column-1"]');
    fireEvent.pointerDown(line, { clientX: 320, clientY: 150, pointerId: 7, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(view, { clientX: 350, clientY: 150, pointerId: 7, button: 0, pointerType: "mouse" });
    const theirs = gridLayout({ columns: 2, column_tracks: [{ kind: "fr", value: 2 }, { kind: "auto" }] });
    act(() => {
      const applied = applyCanvasCommand(store, { expected_revision: revision(), operations: [{ kind: "SetLayout", id: parseId("f"), layout: theirs }] });
      expect(applied.ok).toBe(true);
      refresh();
    });
    const after = revision();
    fireEvent.pointerUp(view, { clientX: 350, clientY: 150, pointerId: 7, button: 0, pointerType: "mouse" });
    expect(layout()).toEqual(theirs);
    expect(revision()).toBe(after);
    await waitFor(() => expect(heads("column")).toEqual(["2fr", "Auto"]));
    expect(window.document.querySelector('[data-testid="canvas-track-chip"]')).toBeNull();
    expect(screen.getByText("The grid was changed meanwhile, so the drag was dropped.")).toBeTruthy();
  });

  it("is dropped when a placed layer's cell changes meanwhile, so the drag does not overwrite it", async () => {
    const view = await open(gridLayout({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr" }, { kind: "auto" }] }), (document) => {
      document.manifest.pages[0]!.nodes[1]!.grid_cell = { column: 1, row: 1 };
    });
    const before = layout();
    fireEvent.pointerDown(find('[data-track-head="column-0"]'), { clientX: 160, clientY: 70, pointerId: 7, button: 0, pointerType: "mouse" });
    fireEvent.pointerMove(view, { clientX: 420, clientY: 70, pointerId: 7, pointerType: "mouse" });
    const after = revision();
    act(() => {
      const applied = applyCanvasCommand(store, { expected_revision: after, operations: [{ kind: "SetGridCell", id: parseId("a"), grid_cell: { column: 2, row: 1 } }] });
      expect(applied.ok).toBe(true);
      refresh();
    });
    fireEvent.pointerUp(view, { clientX: 420, clientY: 70, pointerId: 7, pointerType: "mouse" });
    expect(layout()).toEqual(before);
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 2, row: 1 });
    await waitFor(() => expect(window.document.querySelector('[data-testid="canvas-track-chip"]')).toBeNull());
    expect(screen.getByText("The grid was changed meanwhile, so the drag was dropped.")).toBeTruthy();
  });
});

/** A range of widths in which the frame has column sizes of its own. */
const ownSizesUpTo = (maxWidth: number) => (document: Document) => {
  document.manifest.breakpoints = [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: maxWidth }];
  const own = gridLayout({ column_tracks: [{ kind: "px", value: 90 }, { kind: "fr" }, { kind: "fr" }] });
  document.manifest.pages[0]!.nodes[0]!.width_overrides = [{ range_ids: [parseId("narrow")], set: { layout: own } }];
};

describe("a grid with a layout of its own for the width it is drawn at", () => {
  beforeEach(() => {
    cleanup();
    setLocale("en");
    zoomed = 1;
  });

  it("gets no headers, which would edit the layout of the other widths", async () => {
    await open(gridLayout(), ownSizesUpTo(500));
    expect(window.document.querySelector("[data-track-head]")).toBeNull();
    expect(window.document.querySelector("[data-track-line]")).toBeNull();
  });

  it("tells the inspector why no cell can be marked", async () => {
    await open(gridLayout(), ownSizesUpTo(500));
    act(() => setFrameFromCellsMarking(true, "f"));
    expect(getFrameFromCellsMarking().blocked).toBe("width");
    act(() => resetFrameFromCellsMarking());
  });

  it("keeps them when its width is outside that range", async () => {
    await open(gridLayout(), ownSizesUpTo(300));
    expect(heads("column")).toEqual(["1fr", "1fr", "1fr"]);
  });
});

describe("lines and the handles of the frame", () => {
  beforeEach(() => {
    cleanup();
    setLocale("en");
    zoomed = 1;
  });

  it("lie under them, so that a corner of the frame still resizes the frame", async () => {
    await open(gridLayout({ padding: { top: 0, right: 0, bottom: 0, left: 0 } }));
    const line = find('[data-track-line="column-2"]');
    // Later in the page is on top: nothing here has a z-index.
    expect(line.compareDocumentPosition(find('[data-handle="e"]')) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(find('[data-handle="e"]').compareDocumentPosition(find('[data-track-head="column-2"]')) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("lines of a grid that is small on the screen", () => {
  beforeEach(() => {
    cleanup();
    setLocale("en");
    zoomed = 1;
  });

  it("are left out where they would cover it, so that a press moves the frame", async () => {
    // Twelve columns in 200 px of screen: under 16 px from one line to the next.
    zoomed = 0.5;
    await open(gridLayout({ columns: 12 }));
    expect(heads("column")).toHaveLength(12);
    expect(window.document.querySelector('[data-track-line^="column-"]')).toBeNull();
    // The one row has room, and keeps its line.
    expect(find('[data-track-line="row-0"]')).toBeTruthy();
  });
});

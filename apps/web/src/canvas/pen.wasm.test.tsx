/**
 * D64: the pen tool, driven by real pointer and key events on the real CanvasViewport, committing
 * to a real DocumentStore, painted by the real lh_adapter.wasm. Checks the stored document, one
 * undo step per finished path, and rendered pixels (the engine's frame and the viewport's bitmap).
 */
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import type { CanvasTool } from "./types.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

function rect(id: string, x: number, y: number, w: number, h: number, rgb: [number, number, number]): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100000, 100000],
    paint: { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDocument(): Document {
  const nodes = [rect("bg", 0, 0, 600, 400, [250, 250, 250])];
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("d64-doc"),
      project_id: parseId("d64-proj"),
      title: "d64",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "One", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

interface Drawn {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
const drawn: Drawn[] = [];

function mockCanvas() {
  drawn.length = 0;
  const context = {
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (image: Drawn) => {
      drawn.push({ width: image.width, height: image.height, data: image.data.slice() });
    },
    clearRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => context as never);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900, toJSON: () => ({}),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

const dark = (data: Uint8ClampedArray | Uint8Array) => {
  let count = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i]! < 60 && data[i + 1]! < 60 && data[i + 2]! < 60 && data[i + 3] === 255) count += 1;
  return count;
};

let toolSeen: CanvasTool = "select";

function Harness({ store, startTool = "pen" as CanvasTool }: { store: DocumentStore; startTool?: CanvasTool }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [tool, setTool] = React.useState<CanvasTool>(startTool);
  const [selection, setSelection] = React.useState<string[]>([]);
  toolSeen = tool;
  const loadRenderer = React.useCallback(
    () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath))),
    [],
  );
  return (
    <>
      <output data-testid="selection">{selection.join(",")}</output>
      <button type="button" onClick={() => setDoc(store.getDocument())}>sync</button>
      <CanvasViewport
        document={doc}
        pageId="page-1"
        tool={tool}
        onToolChange={setTool}
        selection={selection}
        onSelectionChange={setSelection}
        onPreview={(batch) => previewCanvasCommand(store, batch)}
        onCommand={(batch) => {
          const result = applyCanvasCommand(store, batch);
          if (result.ok) setDoc(store.getDocument());
          return result;
        }}
        loadRenderer={loadRenderer}
      />
    </>
  );
}

const view = () => screen.getByRole("application", { name: "Płótno projektu" });
const nodes = (store: DocumentStore) => store.getDocument().manifest.pages[0]!.nodes;
const pathNodes = (store: DocumentStore) => nodes(store).filter((node) => (node.surface?.curves?.length ?? 0) > 0);

let pointerId = 0;
function click(x: number, y: number) {
  pointerId += 1;
  fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: x, clientY: y, pointerId });
  fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: x, clientY: y, pointerId });
}
function dragClick(x: number, y: number, dx: number, dy: number) {
  pointerId += 1;
  fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: x, clientY: y, pointerId });
  fireEvent.pointerMove(view(), { buttons: 1, clientX: x + dx / 2, clientY: y + dy / 2, pointerId });
  fireEvent.pointerMove(view(), { buttons: 1, clientX: x + dx, clientY: y + dy, pointerId });
  fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: x + dx, clientY: y + dy, pointerId });
}
const key = (k: string) => fireEvent.keyDown(view(), { key: k });

async function ready() {
  await waitFor(() => expect(drawn.length).toBeGreaterThan(0));
}

/** What the engine draws for the document at 1 px per world unit (the node surface test's convention). */
async function engineFrame(document: Document) {
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  try {
    return renderer.projectShapes(document, 600, 400).rgba.slice();
  } finally {
    renderer.dispose();
  }
}
function pixel(rgba: Uint8Array, x: number, y: number): number[] {
  const i = (Math.floor(y) * 600 + Math.floor(x)) * 4;
  return [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, rgba[i + 3]!];
}

/** P1-B-06: the grey that a new shape gets on a light ground. */
const AREA = { r: 217, g: 217, b: 227, a: 255 };

withWasm("D64 pen tool on the canvas", () => {
  it("clicks add corner points, Enter finishes: one real node, painted by the engine, in one undo step", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    render(<Harness store={store} />);
    await ready();
    const before = store.getDocument();
    const darkBefore = dark(drawn.at(-1)!.data);
    expect(pathNodes(store)).toHaveLength(0);

    click(300, 300);
    click(500, 300);
    click(500, 450);
    expect(store.getRevision()).toBe(before.manifest.revision); // nothing committed while drawing
    key("Enter");

    expect(store.getRevision()).toBe(before.manifest.revision + 1); // one command for the whole path
    const created = pathNodes(store);
    expect(created).toHaveLength(1);
    const node = created[0]!;
    expect(node.surface!.curves).toHaveLength(2);
    expect(node.surface!.path_open).toBe(true);
    expect(node.surface!.strokes).toHaveLength(1);
    expect(node.paint).toMatchObject({ kind: "solid", a: 0 });
    expect(screen.getByTestId("selection")).toHaveTextContent(node.id.value);

    // The first segment is horizontal: its middle must be a dark stroke pixel in the engine frame,
    // and the empty page next to it must stay the page background.
    const [c1] = node.surface!.curves!;
    const midX = node.geometry.x + (c1!.p0.x + c1!.p1.x) / 2;
    const midY = node.geometry.y + c1!.p0.y;
    const frame = await engineFrame(store.getDocument());
    expect(pixel(frame, midX, midY).slice(0, 3).every((v) => v < 60)).toBe(true);
    expect(pixel(frame, midX, midY + 40)).toEqual([250, 250, 250, 255]);
    expect(dark(frame)).toBeGreaterThan(100);

    // The viewport itself repainted with the stroke.
    await waitFor(() => expect(dark(drawn.at(-1)!.data)).toBeGreaterThan(darkBefore));

    // One undo removes the whole path; redo brings it back.
    expect(store.undo().ok).toBe(true);
    expect(pathNodes(store)).toHaveLength(0);
    expect(nodes(store)).toHaveLength(1);
    expect(store.getRevision()).toBe(before.manifest.revision + 2); // undo is itself a revision
    expect(dark(await engineFrame(store.getDocument()))).toBe(0);
    expect(store.redo().ok).toBe(true);
    expect(pathNodes(store)).toHaveLength(1);
  }, 120_000);

  it("dragging out of a point stores bezier handles", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    render(<Harness store={store} />);
    await ready();
    click(300, 300);
    dragClick(500, 300, 80, 100);
    key("Enter");
    const node = pathNodes(store)[0]!;
    const curve = node.surface!.curves![0]!;
    expect(curve.c1).toEqual(curve.p0); // first point is a corner
    expect(curve.c2).not.toEqual(curve.p1); // dragged point has an incoming handle
    // mirrored handle: p1 is the midpoint of c2 and its mirror, so c2 lies opposite to the drag direction
    expect(curve.c2.x).toBeLessThan(curve.p1.x);
    expect(curve.c2.y).toBeLessThan(curve.p1.y);
    const frame = await engineFrame(store.getDocument());
    expect(dark(frame)).toBeGreaterThan(50);
  }, 120_000);

  it("clicking the first point closes the path: a closed run, no path_open, one undo step", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    render(<Harness store={store} />);
    await ready();
    const revision = store.getRevision();
    click(300, 300);
    click(500, 300);
    click(400, 450);
    click(303, 302); // within the close radius of the first point
    expect(store.getRevision()).toBe(revision + 1);
    const node = pathNodes(store)[0]!;
    const curves = node.surface!.curves!;
    expect(curves).toHaveLength(3);
    expect(curves[2]!.p1).toEqual(curves[0]!.p0);
    expect(node.surface!.path_open).toBeUndefined();
    expect(store.undo().ok).toBe(true);
    expect(pathNodes(store)).toHaveLength(0);
  }, 120_000);

  it("Escape discards the draft whatever the point count: no node, no revision, still the Pen tool; Enter still finishes", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    render(<Harness store={store} />);
    await ready();
    const revision = store.getRevision();

    click(300, 300);
    key("Escape");
    expect(store.getRevision()).toBe(revision);
    expect(screen.queryByTestId("pen-overlay")).toBeNull();
    expect(toolSeen).toBe("pen"); // Escape cancelled the draft, it did not leave the tool

    click(300, 300);
    click(400, 380);
    key("Escape"); // two points: used to finish the open path, now discards it
    expect(pathNodes(store)).toHaveLength(0);
    expect(store.getRevision()).toBe(revision);
    expect(screen.queryByTestId("pen-overlay")).toBeNull();
    expect(toolSeen).toBe("pen");

    click(300, 300);
    click(500, 300);
    click(500, 450);
    click(350, 450);
    key("Escape"); // many points
    expect(pathNodes(store)).toHaveLength(0);
    expect(store.getRevision()).toBe(revision);

    click(300, 300);
    click(400, 380);
    key("Enter"); // Enter still finishes an open path
    expect(pathNodes(store)).toHaveLength(1);
    expect(store.getRevision()).toBe(revision + 1);
  }, 120_000);

  it("a closed path gets the default surface fill in the same batch; an open path stays stroke only (real wasm pixels)", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    render(<Harness store={store} />);
    await ready();
    const revision = store.getRevision();

    // Closed triangle: (300,300) (500,300) (400,450).
    click(300, 300);
    click(500, 300);
    click(400, 450);
    click(303, 302);
    expect(store.getRevision()).toBe(revision + 1); // fill rides in the CreateNode batch: still one revision
    const closed = pathNodes(store)[0]!;
    expect(closed.surface!.fills).toHaveLength(1);
    expect(closed.surface!.fills![0]!.paint).toEqual({ kind: "solid", color: AREA });
    expect(closed.surface!.strokes).toHaveLength(1);
    let frame = await engineFrame(store.getDocument());
    // Interior (centroid of the anchors, in world space) is the fill colour, not the 250 page background.
    const cs = closed.surface!.curves!;
    const cx = closed.geometry.x + cs.reduce((sum, c) => sum + c.p0.x, 0) / cs.length;
    const cy = closed.geometry.y + cs.reduce((sum, c) => sum + c.p0.y, 0) / cs.length;
    expect(pixel(frame, cx, cy)).toEqual([AREA.r, AREA.g, AREA.b, 255]);
    expect(store.undo().ok).toBe(true); // one undo removes path and fill together
    expect(pathNodes(store)).toHaveLength(0);
    fireEvent.click(screen.getByText("sync"));

    // Open polyline with the same corners: interior stays the page background.
    click(300, 300);
    click(500, 300);
    click(400, 450);
    key("Enter");
    const open = pathNodes(store).at(-1)!;
    expect(open.surface!.path_open).toBe(true);
    expect(open.surface!.fills ?? []).toHaveLength(0);
    frame = await engineFrame(store.getDocument());
    expect(pixel(frame, cx, cy)).toEqual([250, 250, 250, 255]);
    expect(dark(frame)).toBeGreaterThan(100); // the stroke is there
  }, 120_000);

  it("P1-B-05, P1-B-06: a path begun in a dark frame belongs to that frame, stays where it was drawn, and shows there", async () => {
    mockCanvas();
    const document = makeDocument();
    const page = document.manifest.pages[0]!;
    const dark = structuredClone(page.nodes.find((item) => item.kind === "rect") ?? page.nodes[0]!);
    Object.assign(dark, { id: { value: "night" }, kind: "frame", name: "Night", parent_id: null, children: [], geometry: { x: 10, y: 10, width: 580, height: 380, rotation: 0 }, paint: { kind: "solid", r: 20, g: 20, b: 30, a: 255 } });
    delete dark.surface;
    page.nodes.push(dark);
    page.ordered_root_ids.push(dark.id);
    const store = new DocumentStore({ document });
    render(<Harness store={store} />);
    await ready();
    click(300, 300);
    click(500, 300);
    click(400, 450);
    click(303, 302);
    const path = pathNodes(store)[0]!;
    expect(path.parent_id?.value).toBe("night");
    expect(path.surface!.strokes![0]!.color).toEqual({ r: 255, g: 255, b: 255, a: 255 });
    const frame = await engineFrame(store.getDocument());
    const [from] = path.surface!.curves!;
    // The middle of the triangle, in the frame at 10,10.
    const corners = path.surface!.curves!.map((curve) => curve.p0);
    const middle = (axis: "x" | "y") => 10 + path.geometry[axis] + corners.reduce((sum, corner) => sum + corner[axis], 0) / corners.length;
    expect(pixel(frame, middle("x"), middle("y"))).toEqual([AREA.r, AREA.g, AREA.b, 255]);
    expect(pixel(frame, 10 + path.geometry.x + from!.p0.x, 6 + path.geometry.y)).toEqual([20, 20, 30, 255]);
  }, 120_000);

  it("Backspace removes the last point of the draft; nothing is committed until it is finished", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    render(<Harness store={store} />);
    await ready();
    const revision = store.getRevision();
    click(300, 300);
    click(400, 380);
    click(500, 300);
    key("Backspace");
    key("Enter");
    expect(pathNodes(store)[0]!.surface!.curves).toHaveLength(1);
    expect(store.getRevision()).toBe(revision + 1);
  }, 120_000);

  it("is announced, does not trap focus, and Escape with no draft leaves the tool", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    const { rerender } = render(<Harness store={store} startTool="select" />);
    await ready();
    // the P shortcut of the viewport's own registry fallback selects the pen
    key("p");
    await waitFor(() => expect(toolSeen).toBe("pen"));
    await waitFor(() => expect(screen.getByText(/Narzędzie Pióro/)).toBeInTheDocument());
    // Tab is never swallowed by the tool
    expect(fireEvent.keyDown(view(), { key: "Tab" })).toBe(true);
    // Escape with no draft: first clears nothing (no selection), then leaves the tool
    key("Escape");
    await waitFor(() => expect(toolSeen).toBe("select"));
    rerender(<Harness store={store} startTool="select" />);
    act(() => view().focus());
    expect(document.activeElement).toBe(view());
  }, 120_000);

  it("switching tools with a drawable draft finishes it instead of losing it", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    render(<Harness store={store} />);
    await ready();
    click(300, 300);
    click(420, 380);
    key("v");
    await waitFor(() => expect(pathNodes(store)).toHaveLength(1));
    expect(toolSeen).toBe("select");
  }, 120_000);

  describe("the Line tool", () => {
    const drag = (from: [number, number], to: [number, number], held: { shiftKey?: boolean; ctrlKey?: boolean } = {}) => {
      pointerId += 1;
      fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: from[0], clientY: from[1], pointerId, ...held });
      fireEvent.pointerMove(view(), { buttons: 1, clientX: (from[0] + to[0]) / 2, clientY: (from[1] + to[1]) / 2, pointerId, ...held });
      fireEvent.pointerMove(view(), { buttons: 1, clientX: to[0], clientY: to[1], pointerId, ...held });
      fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: to[0], clientY: to[1], pointerId, ...held });
    };
    /** The two ends of the stored line, on the page. */
    const ends = (node: Node) => {
      const { p0, p1 } = node.surface!.curves![0]!;
      const { x, y } = node.geometry;
      return [x + p0.x, y + p0.y, x + p1.x, y + p1.y];
    };
    const start = async () => {
      mockCanvas();
      const store = new DocumentStore({ document: makeDocument() });
      render(<Harness store={store} startTool="select" />);
      await ready();
      key("l");
      await waitFor(() => expect(toolSeen).toBe("line"));
      return store;
    };

    it("L and one drag draw a line in one undo step, then the arrow is back in the hand", async () => {
      const store = await start();
      const revision = store.getRevision();
      drag([300, 300], [420, 380]);
      const [line] = pathNodes(store);
      expect(line!.name).toBe("Linia 1");
      expect(line!.surface!.curves).toHaveLength(1);
      expect(line!.surface!.path_open).toBe(true);
      expect(line!.surface!.fills).toBeUndefined();
      // The view is zoomed to the page: the line has the direction of the drag, at the size of the page.
      const [x0, y0, x1, y1] = ends(line!);
      expect(x1! - x0!).toBeGreaterThan(20);
      expect((y1! - y0!) / (x1! - x0!)).toBeCloseTo(80 / 120, 2);
      expect(store.getRevision()).toBe(revision + 1);
      await waitFor(() => expect(toolSeen).toBe("select"));
      expect(screen.getByTestId("selection").textContent).toBe(line!.id.value);
      await waitFor(() => expect(dark(drawn[drawn.length - 1]!.data)).toBeGreaterThan(100));
      expect(store.undo().ok).toBe(true);
      expect(pathNodes(store)).toHaveLength(0);
    }, 120_000);

    it("Shift keeps the line level, and a click gives a level line of 100 px", async () => {
      const store = await start();
      drag([300, 300], [420, 312], { shiftKey: true });
      const [, y0, , y1] = ends(pathNodes(store)[0]!);
      expect(y1).toBeCloseTo(y0!, 2);
      await waitFor(() => expect(toolSeen).toBe("select"));
      key("l");
      await waitFor(() => expect(toolSeen).toBe("line"));
      click(300, 340);
      const second = pathNodes(store)[1]!;
      expect(second.name).toBe("Linia 2");
      const [a, b, c, d] = ends(second);
      expect([c! - a!, d! - b!]).toEqual([100, 0]);
    }, 120_000);

    it("Escape during the drag stores nothing, a second Escape gives the tool back, Enter draws without a mouse", async () => {
      const store = await start();
      const revision = store.getRevision();
      pointerId += 1;
      fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: 300, clientY: 300, pointerId });
      fireEvent.pointerMove(view(), { buttons: 1, clientX: 400, clientY: 330, pointerId });
      expect(screen.getByTestId("pen-overlay")).toBeInTheDocument();
      key("Escape");
      fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: 400, clientY: 330, pointerId });
      expect(screen.queryByTestId("pen-overlay")).toBeNull();
      expect(store.getRevision()).toBe(revision);
      expect(toolSeen).toBe("line");
      key("Enter");
      expect(pathNodes(store)).toHaveLength(1);
      await waitFor(() => expect(toolSeen).toBe("select"));
    }, 120_000);
  });
});

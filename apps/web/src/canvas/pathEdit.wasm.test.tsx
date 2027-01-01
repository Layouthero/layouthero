/**
 * D64b: on-canvas path editing and snapping while drawing, driven by real pointer and key events on
 * the real CanvasViewport, committing to a real DocumentStore, painted by the real lh_adapter.wasm.
 * Every edit is checked in the stored document, as ONE undo step, and in a rendered pixel.
 */
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, parseId, type CubicCurve, type Document, type Node } from "@layouthero/core";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { PATH_EDIT_LIMIT, cubicPoint } from "./pathEdit.ts";
import { buildSurfaceCommand, newStroke } from "./surfaceEdit.ts";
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

/** World anchors: A (100,100) corner, B (300,100) smooth (hin 260,100 / hout 340,100), C (300,250) corner. */
const BOX = { x: 90, y: 90, width: 280, height: 170 };
const WORLD_CURVES: CubicCurve[] = [
  { id: "curve-1", p0: { x: 100, y: 100 }, c1: { x: 100, y: 100 }, c2: { x: 260, y: 100 }, p1: { x: 300, y: 100 } },
  { id: "curve-2", p0: { x: 300, y: 100 }, c1: { x: 340, y: 100 }, c2: { x: 300, y: 250 }, p1: { x: 300, y: 250 } },
];

function pathNode(): Node {
  const local = (p: { x: number; y: number }) => ({ x: p.x - BOX.x, y: p.y - BOX.y });
  const node = rect("path", BOX.x, BOX.y, BOX.width, BOX.height, [0, 0, 0]);
  node.name = "Ścieżka 1";
  node.paint = { kind: "solid", r: 0, g: 0, b: 0, a: 0 };
  node.surface = {
    curves: WORLD_CURVES.map((c) => ({ id: c.id, p0: local(c.p0), c1: local(c.c1), c2: local(c.c2), p1: local(c.p1) })),
    strokes: [{ ...newStroke([]), thickness: 4 }],
    path_open: true,
  };
  return node;
}

function makeDocument(): Document {
  const nodes = [rect("bg", 0, 0, 600, 400, [250, 250, 250]), rect("target", 400, 300, 100, 60, [200, 220, 255]), pathNode()];
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("d64b-doc"),
      project_id: parseId("d64b-proj"),
      title: "d64b",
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

let toolSeen: CanvasTool = "select";

function Harness({ store, startTool = "select" as CanvasTool, initialSelection = ["path"] }: { store: DocumentStore; startTool?: CanvasTool; initialSelection?: string[] }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [tool, setTool] = React.useState<CanvasTool>(startTool);
  const [selection, setSelection] = React.useState<string[]>(initialSelection);
  toolSeen = tool;
  const loadRenderer = React.useCallback(() => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath))), []);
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
const pathOf = (store: DocumentStore) => nodes(store).find((node) => node.id.value === "path")!;
/** The stored curves of the edited path in world space (the node is a root: local + geometry origin). */
function worldCurves(store: DocumentStore): CubicCurve[] {
  const node = pathOf(store);
  const g = node.geometry;
  const w = (p: { x: number; y: number }) => ({ x: p.x + g.x, y: p.y + g.y });
  return node.surface!.curves!.map((c) => ({ id: c.id, p0: w(c.p0), c1: w(c.c1), c2: w(c.c2), p1: w(c.p1) }));
}
/** Undo in the store and let the viewport see the restored document (the harness syncs on commit only). */
function undo(store: DocumentStore) {
  expect(store.undo().ok).toBe(true);
  fireEvent.click(screen.getByText("sync"));
}
const key = (k: string, init: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(view(), { key: k, ...init });

async function ready() {
  await waitFor(() => expect(drawn.length).toBeGreaterThan(0));
}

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
const isDark = (p: number[]) => p[0]! < 80 && p[1]! < 80 && p[2]! < 80;
const isPage = (p: number[]) => p[0] === 250 && p[1] === 250 && p[2] === 250;

// ---- pointer helpers; screen = origin + world * zoom, calibrated from the overlay ----
let pointerId = 0;
let toScreen: (wx: number, wy: number) => { x: number; y: number } = (x, y) => ({ x, y });

interface Mods {
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}
const press = (p: { x: number; y: number }, mods: Mods = {}) => {
  pointerId += 1;
  fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: p.x, clientY: p.y, pointerId, ...mods });
};
const moveTo = (p: { x: number; y: number }, mods: Mods = {}, buttons = 1) =>
  fireEvent.pointerMove(view(), { buttons, clientX: p.x, clientY: p.y, pointerId, ...mods });
const release = (p: { x: number; y: number }, mods: Mods = {}) =>
  fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: p.x, clientY: p.y, pointerId, ...mods });
const click = (p: { x: number; y: number }, mods: Mods = {}) => {
  press(p, mods);
  release(p, mods);
};
/** Drag in world units with an intermediate move, like a real pointer. */
function dragWorld(from: [number, number], to: [number, number], mods: Mods = {}) {
  const a = toScreen(...from);
  const b = toScreen(...to);
  press(a, mods);
  moveTo({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, mods);
  moveTo(b, mods);
  release(b, mods);
}

const overlay = () => screen.queryByTestId("path-edit-overlay");
const anchorEl = (i: number) => overlay()!.querySelector(`rect[data-anchor-index="${i}"]`) as SVGRectElement;
const handleEl = (i: number, which: "hin" | "hout") =>
  overlay()?.querySelector(`circle[data-anchor-index="${i}"][data-handle="${which}"]`) as SVGCircleElement | null;
const anchorScreen = (i: number) => ({ x: Number(anchorEl(i).getAttribute("x")) + 3.5, y: Number(anchorEl(i).getAttribute("y")) + 3.5 });

/** Enter edit mode with Enter and derive the world to screen mapping from the anchors A and B. */
async function enterAndCalibrate(store: DocumentStore) {
  render(<Harness store={store} />);
  await ready();
  await waitFor(() => expect(screen.getByTestId("selection")).toHaveTextContent("path"));
  key("Enter");
  await waitFor(() => expect(overlay()).not.toBeNull());
  const a = anchorScreen(0);
  const b = anchorScreen(1);
  const zoom = (b.x - a.x) / 200;
  expect(zoom).toBeGreaterThan(0.2);
  toScreen = (wx, wy) => ({ x: a.x + (wx - 100) * zoom, y: a.y + (wy - 100) * zoom });
  return zoom;
}

const near = (value: number, expected: number, digits = 1) => expect(value).toBeCloseTo(expected, digits);

withWasm("D64b path edit mode on the canvas", () => {
  it("Enter enters edit mode: anchors shown, handles only of the selected anchor, announced", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    expect(overlay()!.querySelectorAll("rect[data-anchor-index]")).toHaveLength(3);
    expect(overlay()!.querySelectorAll("circle[data-handle]")).toHaveLength(0);
    expect(screen.getByText(/Edycja ścieżki, punktów: 3/)).toBeInTheDocument();
    click(anchorScreen(1));
    expect(anchorEl(1).getAttribute("data-selected")).toBe("true");
    expect(handleEl(1, "hin")).not.toBeNull();
    expect(handleEl(1, "hout")).not.toBeNull();
    expect(handleEl(0, "hout")).toBeNull();
    expect(store.getRevision()).toBe(1); // selecting commits nothing
    expect(screen.getByText(/Punkt 2 z 3/)).toBeInTheDocument();
  }, 120_000);

  it("double-click on the path enters edit mode", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    const zoom = await enterAndCalibrate(store);
    expect(zoom).toBeGreaterThan(0);
    key("Escape");
    expect(overlay()).toBeNull();
    const onPath = toScreen(200, 100);
    fireEvent.doubleClick(view(), { clientX: onPath.x, clientY: onPath.y });
    await waitFor(() => expect(overlay()).not.toBeNull());
  }, 120_000);

  it("dragging an anchor moves it with its handles: nothing committed until release, one undo step, rendered", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const revision = store.getRevision();
    const original = structuredClone(pathOf(store));
    const before = await engineFrame(store.getDocument());
    expect(isDark(pixel(before, 200, 100))).toBe(true);

    // smooth anchor B: its two handles travel with it
    const a = toScreen(300, 100);
    const b = toScreen(320, 130);
    press(a);
    moveTo({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    moveTo(b);
    expect(store.getRevision()).toBe(revision); // no commit per pointermove
    expect(overlay()!.querySelectorAll("rect[data-anchor-index]")).toHaveLength(3); // the draft is drawn
    release(b);
    expect(store.getRevision()).toBe(revision + 1); // one command for the whole drag
    const [c1, c2] = worldCurves(store);
    near(c1!.p1.x, 320);
    near(c1!.p1.y, 130);
    near(c2!.p0.x, 320);
    near(c2!.p0.y, 130);
    near(c1!.c2.x, 280); // hin moved by the same (+20, +30)
    near(c1!.c2.y, 130);
    near(c2!.c1.x, 360); // hout too
    near(c2!.c1.y, 130);
    near(c1!.p0.x, 100); // other anchors stay
    near(c2!.p1.y, 250);

    // rendered: the stroke follows the new shape, the old straight line is gone
    const after = await engineFrame(store.getDocument());
    const mid = cubicPoint(c1!, 0.5);
    expect(isDark(pixel(after, mid.x, mid.y))).toBe(true);
    expect(isPage(pixel(after, 200, 100))).toBe(true);
    await waitFor(() => expect(drawn.at(-1)).toBeDefined());

    undo(store);
    expect(pathOf(store)).toEqual(original);
    expect(isDark(pixel(await engineFrame(store.getDocument()), 200, 100))).toBe(true);
  }, 120_000);

  it("dragging an anchor outside the box grows the box in the same command", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const revision = store.getRevision();
    dragWorld([100, 100], [40, 60], { ctrlKey: true });
    expect(store.getRevision()).toBe(revision + 1);
    const g = pathOf(store).geometry;
    expect(g.x).toBeLessThanOrEqual(38);
    expect(g.y).toBeLessThanOrEqual(58);
    const [c1] = worldCurves(store);
    near(c1!.p0.x, 40);
    near(c1!.p0.y, 60);
    expect(isDark(pixel(await engineFrame(store.getDocument()), 40, 60))).toBe(true);
    undo(store);
    expect(pathOf(store).geometry.x).toBe(BOX.x);
  }, 120_000);

  it("dragging a handle reshapes the curve, mirrored by default; Alt breaks the symmetry", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    click(anchorScreen(1)); // select B: shows its handles
    const revision = store.getRevision();
    const original = structuredClone(pathOf(store));

    dragWorld([340, 100], [340, 140]);
    expect(store.getRevision()).toBe(revision + 1);
    let [c1, c2] = worldCurves(store);
    near(c2!.c1.x, 340);
    near(c2!.c1.y, 140);
    near(c1!.c2.x, 260); // mirrored through B (300,100)
    near(c1!.c2.y, 60);
    const frame = await engineFrame(store.getDocument());
    const p = cubicPoint(c2!, 0.5);
    expect(isDark(pixel(frame, p.x, p.y))).toBe(true);
    undo(store);
    expect(pathOf(store)).toEqual(original);

    // Alt: only the dragged handle moves
    await waitFor(() => expect(handleEl(1, "hout")).not.toBeNull());
    dragWorld([340, 100], [340, 140], { altKey: true });
    expect(store.getRevision()).toBe(revision + 3); // the undo was a revision of its own
    [c1, c2] = worldCurves(store);
    near(c2!.c1.y, 140);
    near(c1!.c2.x, 260); // incoming handle untouched
    near(c1!.c2.y, 100);
    undo(store);
    expect(pathOf(store)).toEqual(original);
  }, 120_000);

  it("clicking a segment inserts a point with the split: same shape, one undo step", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const revision = store.getRevision();
    const original = structuredClone(pathOf(store));
    const midOnSecond = cubicPoint(WORLD_CURVES[1]!, 0.5);
    click(toScreen(midOnSecond.x, midOnSecond.y));
    expect(store.getRevision()).toBe(revision + 1);
    const curves = worldCurves(store);
    expect(curves).toHaveLength(3);
    expect(new Set(curves.map((c) => c.id)).size).toBe(3);
    near(curves[1]!.p1.x, midOnSecond.x, 0);
    near(curves[1]!.p1.y, midOnSecond.y, 0);
    expect(curves[2]!.p0).toEqual(curves[1]!.p1);
    expect(overlay()!.querySelectorAll("rect[data-anchor-index]")).toHaveLength(4);
    expect(anchorEl(2).getAttribute("data-selected")).toBe("true"); // the new point is selected
    expect(isDark(pixel(await engineFrame(store.getDocument()), midOnSecond.x, midOnSecond.y))).toBe(true); // shape unchanged
    undo(store);
    expect(pathOf(store)).toEqual(original);
  }, 120_000);

  it("Delete removes the selected point with the inspector's rules; the last two points stay", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const revision = store.getRevision();
    const original = structuredClone(pathOf(store));

    key("Delete"); // nothing selected: nothing happens
    expect(store.getRevision()).toBe(revision);
    expect(screen.getByText(/Zaznacz punkt, by go usunąć/)).toBeInTheDocument();

    click(anchorScreen(1));
    key("Delete");
    expect(store.getRevision()).toBe(revision + 1);
    expect(worldCurves(store)).toHaveLength(1);
    const [c] = worldCurves(store);
    near(c!.p0.x, 100);
    near(c!.p1.y, 250); // the merged curve spans the outer anchors
    expect(overlay()!.querySelectorAll("rect[data-anchor-index]")).toHaveLength(2);
    const merged = await engineFrame(store.getDocument());
    const mid = cubicPoint(c!, 0.5);
    expect(isDark(pixel(merged, mid.x, mid.y))).toBe(true); // one curve between the outer anchors
    expect(isPage(pixel(merged, 300, 100))).toBe(true); // no longer through B

    // two points left: another delete is refused, no revision
    click(anchorScreen(1));
    key("Backspace");
    expect(store.getRevision()).toBe(revision + 1);
    expect(screen.getByText(/mniej niż dwoma punktami/)).toBeInTheDocument();

    undo(store);
    expect(pathOf(store)).toEqual(original);
  }, 120_000);

  it("arrow keys nudge the selected anchor, Shift by ten, one undo step each", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const revision = store.getRevision();
    key("]"); // keyboard-only selection of the first point
    expect(anchorEl(0).getAttribute("data-selected")).toBe("true");
    key("ArrowRight");
    expect(store.getRevision()).toBe(revision + 1);
    near(worldCurves(store)[0]!.p0.x, 101);
    key("ArrowDown", { shiftKey: true });
    expect(store.getRevision()).toBe(revision + 2);
    near(worldCurves(store)[0]!.p0.y, 110);
    undo(store);
    near(worldCurves(store)[0]!.p0.y, 100);
    near(worldCurves(store)[0]!.p0.x, 101);
  }, 120_000);

  it("a held arrow on an anchor is one undo step", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    key("]");
    key("ArrowRight");
    for (let i = 0; i < 3; i += 1) key("ArrowRight", { repeat: true });
    near(worldCurves(store)[0]!.p0.x, 104);
    undo(store);
    near(worldCurves(store)[0]!.p0.x, 100);
  }, 120_000);

  it("Escape cancels a drag first, then leaves edit mode; Tab is never trapped", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const revision = store.getRevision();
    const a = toScreen(100, 100);
    press(a);
    moveTo({ x: a.x + 20, y: a.y + 20 });
    key("Escape");
    release({ x: a.x + 20, y: a.y + 20 });
    expect(store.getRevision()).toBe(revision);
    expect(overlay()).not.toBeNull(); // still editing

    expect(fireEvent.keyDown(view(), { key: "Tab" })).toBe(true);
    expect(overlay()).not.toBeNull();
    key("Escape");
    expect(overlay()).toBeNull();
    expect(screen.getByTestId("selection")).toHaveTextContent("path"); // the layer stays selected
    expect(screen.getByText(/Koniec edycji ścieżki/)).toBeInTheDocument();
    act(() => view().focus());
    expect(document.activeElement).toBe(view());
  }, 120_000);

  it("clicking outside the path leaves edit mode and selects what is there", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    click(toScreen(500, 40));
    expect(overlay()).toBeNull();
    await waitFor(() => expect(screen.getByTestId("selection")).toHaveTextContent("bg"));
  }, 120_000);
});

withWasm("D64b snapping while editing and drawing", () => {
  it("an edited anchor snaps to other layers' edges and shows guides; Mod overrides", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    // the "target" rect has edges x=400/500, y=300/360: aim 2 world px off its corner
    const a = toScreen(300, 100);
    const to = toScreen(402, 298);
    press(a);
    moveTo({ x: (a.x + to.x) / 2, y: (a.y + to.y) / 2 });
    moveTo(to);
    expect(overlay()!.querySelector('line[data-snap-axis="x"][data-snap-value="400"]')).not.toBeNull();
    expect(overlay()!.querySelector('line[data-snap-axis="y"][data-snap-value="300"]')).not.toBeNull();
    release(to);
    let c1 = worldCurves(store)[0]!;
    near(c1.p1.x, 400);
    near(c1.p1.y, 300);
    expect(overlay()!.querySelector("line[data-snap-axis]")).toBeNull(); // guides gone after release
    undo(store);

    // Ctrl (snap override): the raw position
    dragWorld([300, 100], [402, 298], { ctrlKey: true });
    c1 = worldCurves(store)[0]!;
    near(c1.p1.x, 402);
    near(c1.p1.y, 298);
  }, 120_000);

  it("Shift constrains an edited anchor to 45 degrees from its neighbour", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    dragWorld([300, 100], [230, 203], { shiftKey: true, ctrlKey: true });
    const c1 = worldCurves(store)[0]!;
    // angle reference of B is A (100,100): the result lies on a multiple of 45 degrees from A
    const dx = c1.p1.x - 100;
    const dy = c1.p1.y - 100;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const off = ((angle % 45) + 45) % 45;
    expect(Math.min(off, 45 - off)).toBeLessThan(0.5);
    expect(Math.hypot(dx, dy)).toBeGreaterThan(100);
  }, 120_000);

  it("a dragged handle snaps to 45 degrees around its anchor with Shift", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    click(anchorScreen(1));
    dragWorld([340, 100], [380, 148], { shiftKey: true });
    const c2 = worldCurves(store)[1]!;
    const dx = c2.c1.x - 300;
    const dy = c2.c1.y - 100;
    near(Math.abs(dx), Math.abs(dy), 1); // exactly diagonal
    expect(dx).toBeGreaterThan(0);
  }, 120_000);

  it("the pen snaps new points to other layers and to 45 degrees with Shift, honouring Mod", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    key("Escape"); // leave edit mode, keep the camera
    key("p");
    await waitFor(() => expect(toolSeen).toBe("pen"));
    const drawPath = (finalPoint: [number, number], mods: Mods) => {
      click(toScreen(50, 50));
      moveTo(toScreen(...finalPoint), mods, 0); // hover: the rubber band and the guides
      return finalPoint;
    };

    // guides appear while hovering near the target rect corner (400,300), and the click lands on it
    drawPath([402, 302], {});
    const guide = (axis: string, value: string) => document.querySelector(`line[data-snap-axis="${axis}"][data-snap-value="${value}"]`);
    expect(guide("x", "400")).not.toBeNull();
    expect(guide("y", "300")).not.toBeNull();
    click(toScreen(402, 302));
    key("Enter");
    let drawn1 = nodes(store).filter((n) => n.id.value !== "bg" && n.id.value !== "target" && n.id.value !== "path");
    expect(drawn1).toHaveLength(1);
    const world = (n: Node) => ({ x: n.surface!.curves![0]!.p1.x + n.geometry.x, y: n.surface!.curves![0]!.p1.y + n.geometry.y });
    near(world(drawn1[0]!).x, 400);
    near(world(drawn1[0]!).y, 300);
    undo(store);

    // Ctrl: no snap
    drawPath([402, 302], { ctrlKey: true });
    expect(guide("x", "400")).toBeNull();
    click(toScreen(402, 302), { ctrlKey: true });
    key("Enter");
    drawn1 = nodes(store).filter((n) => !["bg", "target", "path"].includes(n.id.value));
    near(world(drawn1[0]!).x, 402);
    near(world(drawn1[0]!).y, 302);
    undo(store);

    // Shift: 45 degrees from the previous point; (50,50) -> aimed at (180,58) lands on the horizontal
    drawPath([180, 58], { shiftKey: true });
    click(toScreen(180, 58), { shiftKey: true });
    key("Enter");
    drawn1 = nodes(store).filter((n) => !["bg", "target", "path"].includes(n.id.value));
    const end = world(drawn1[0]!);
    near(end.y, 50);
    expect(end.x).toBeGreaterThan(170);
  }, 120_000);
  it("C toggles the selected anchor between smooth and corner: stored curves, rendered, ONE undo step each", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const revision = store.getRevision();
    const original = structuredClone(pathOf(store));

    key("c"); // nothing selected: nothing happens
    expect(store.getRevision()).toBe(revision);
    expect(screen.getByText(/Zaznacz punkt, by zmienić go na gładki lub narożny/)).toBeInTheDocument();

    click(anchorScreen(1)); // B is smooth (hin 260,100 / hout 340,100)
    key("c", { ctrlKey: true }); // Ctrl+C stays copy: not consumed by the tool
    expect(store.getRevision()).toBe(revision);

    key("c");
    expect(store.getRevision()).toBe(revision + 1);
    let [c1, c2] = worldCurves(store);
    expect(c1!.c2).toEqual(c1!.p1); // handles collapsed onto B
    expect(c2!.c1).toEqual(c2!.p0);
    near(c1!.p1.x, 300);
    near(c2!.p1.y, 250); // the rest of the path is unchanged
    expect(screen.getByText(/Punkt 2 jest teraz narożny/)).toBeInTheDocument();
    await waitFor(() => expect(handleEl(1, "hin")).toBeNull());
    expect(isPage(pixel(await engineFrame(store.getDocument()), 200, 100))).toBe(false); // segment A-B still stroked

    key("c"); // corner to smooth: A (100,100) -> B (300,100) -> C (300,250), handle = 150/3 = 50 along (1,1)/sqrt2
    expect(store.getRevision()).toBe(revision + 2);
    [c1, c2] = worldCurves(store);
    const d = 50 * Math.SQRT1_2;
    near(c1!.c2.x, 300 - d, 2);
    near(c1!.c2.y, 100 - d, 2);
    near(c2!.c1.x, 300 + d, 2);
    near(c2!.c1.y, 100 + d, 2);
    expect(screen.getByText(/Punkt 2 jest teraz gładki/)).toBeInTheDocument();
    await waitFor(() => expect(handleEl(1, "hout")).not.toBeNull());
    const frame = await engineFrame(store.getDocument());
    const mid = cubicPoint(c2!, 0.5);
    expect(isDark(pixel(frame, mid.x, mid.y))).toBe(true);

    undo(store);
    undo(store);
    expect(pathOf(store)).toEqual(original);
  }, 120_000);

  it("Alt+double-click on an anchor toggles it; a single Alt-click or a plain double-click does not", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const revision = store.getRevision();
    const original = structuredClone(pathOf(store));
    const b = anchorScreen(1);

    click(b, { altKey: true });
    expect(store.getRevision()).toBe(revision);
    expect(anchorEl(1).getAttribute("data-selected")).toBe("true");
    click(anchorScreen(0)); // another anchor in between: the pair is broken
    click(b, { altKey: true });
    expect(store.getRevision()).toBe(revision);
    click(b);
    click(b);
    expect(store.getRevision()).toBe(revision); // plain double-click: nothing

    click(b, { altKey: true });
    click(b, { altKey: true });
    expect(store.getRevision()).toBe(revision + 1); // one command
    const [c1, c2] = worldCurves(store);
    expect(c1!.c2).toEqual(c1!.p1);
    expect(c2!.c1).toEqual(c2!.p0);
    undo(store);
    expect(pathOf(store)).toEqual(original);
  }, 120_000);
});

withWasm("V5-F07 point editing with a finger", () => {
  const touch = (type: "pointerDown" | "pointerUp", p: { x: number; y: number }) =>
    fireEvent[type](view(), { button: 0, buttons: type === "pointerUp" ? 0 : 1, clientX: p.x, clientY: p.y, pointerId: 90, pointerType: "touch" });

  it("takes a point from 20 px away, where a mouse starts a box", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const a = anchorScreen(0);
    const beside = { x: a.x - 14, y: a.y - 14 };
    touch("pointerDown", beside);
    touch("pointerUp", beside);
    expect(anchorEl(0).getAttribute("data-selected")).toBe("true");
  }, 120_000);

  it("a drag that is cancelled leaves the path as it was", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const revision = store.getRevision();
    const a = anchorScreen(0);
    press(a);
    moveTo({ x: a.x + 30, y: a.y + 30 });
    fireEvent.pointerCancel(view(), { pointerId });
    expect(anchorScreen(0)).toEqual(a);
    release({ x: a.x + 30, y: a.y + 30 });
    expect(store.getRevision()).toBe(revision);
  }, 120_000);
});

/** A closed ring of `count` straight curves, the first two points where the other tests have A and B. */
function ringDocument(count: number): Document {
  const document = makeDocument();
  const node = document.manifest.pages[0]!.nodes.find((item) => item.id.value === "path")!;
  const at = (i: number) => {
    const angle = (i / count) * Math.PI * 2;
    return i === 0 ? { x: 20, y: 20 } : i === 1 ? { x: 220, y: 20 } : { x: 120 + 90 * Math.cos(angle), y: 100 + 70 * Math.sin(angle) };
  };
  node.surface!.curves = Array.from({ length: count }, (_, i) => {
    const [p0, p1] = [at(i), at((i + 1) % count)];
    return { id: `r${i}`, p0, c1: { ...p0 }, c2: { ...p1 }, p1 };
  });
  delete node.surface!.path_open;
  node.surface!.strokes![0]!.align = "center";
  return document;
}

withWasm("V5-F07 the limit of 2,000 points", () => {
  it("opens no full path any further: the break is refused and the path stays whole", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: ringDocument(PATH_EDIT_LIMIT) });
    await enterAndCalibrate(store);
    const revision = store.getRevision();
    const original = structuredClone(pathOf(store));
    click(anchorScreen(0));
    fireEvent.click(screen.getByRole("button", { name: "Przerwij" }));
    expect(store.getRevision()).toBe(revision);
    expect(pathOf(store)).toEqual(original);
    expect(screen.getByText(/ma już 2000 punktów/)).toBeInTheDocument();
  }, 240_000);
});

withWasm("V5-F07 a path that changes while the pointer is down", () => {
  /** What an assistant or another person writes: the last point moved, past the hand that holds the pointer. */
  const outside = (store: DocumentStore) => {
    const surface = structuredClone(pathOf(store).surface!);
    surface.curves![1]!.p1 = { x: 100, y: 100 };
    const built = buildSurfaceCommand(store.getDocument(), "path", surface);
    if (!built.ok) throw new Error(built.message);
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    fireEvent.click(screen.getByText("sync"));
  };

  it("keeps the other change when a drag is let go: the drag is dropped and said to be", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const from = toScreen(300, 100);
    const to = toScreen(320, 130);
    press(from);
    moveTo(to);
    outside(store);
    const after = structuredClone(pathOf(store));
    const revision = store.getRevision();
    release(to);
    expect(store.getRevision()).toBe(revision);
    expect(pathOf(store)).toEqual(after);
    expect(screen.getByText(/przeciągnięcie nie zostało zastosowane/)).toBeInTheDocument();
  }, 120_000);

  it("keeps it on a click on a segment too, and keeps a nudge made with a key during a drag", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    const onSegment = toScreen(200, 100);
    press(onSegment);
    outside(store);
    const revision = store.getRevision();
    release(onSegment);
    expect(store.getRevision()).toBe(revision);

    const from = toScreen(300, 100);
    const to = toScreen(320, 130);
    press(from);
    moveTo(to);
    key("ArrowDown", { shiftKey: true });
    const nudged = structuredClone(pathOf(store));
    moveTo(toScreen(330, 140));
    release(toScreen(330, 140));
    expect(store.getRevision()).toBe(revision + 1);
    expect(pathOf(store)).toEqual(nudged);
  }, 120_000);
});

withWasm("V5-F07 the point bar worked with the keyboard", () => {
  const button = (name: string) => screen.getByRole("button", { name });
  /** A key press on a focused button is a click on it. */
  const activate = (name: string) => {
    button(name).focus();
    fireEvent.click(button(name));
  };

  // A button that disables or goes takes the focus to the page body, where Delete takes the whole layer.
  it("keeps the focus where the keys of point editing work when the button used is disabled or gone", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    await enterAndCalibrate(store);
    key("]");
    key("]");
    activate("Przerwij");
    expect(store.getRevision()).toBe(2);
    expect(document.activeElement).toBe(view());

    // "Close" gives its place to "Open": the same button, so the focus stays on it.
    activate("Zamknij");
    expect(document.activeElement).toBe(button("Otwórz"));

    activate("Gotowe");
    expect(overlay()).toBeNull();
    expect(document.activeElement).toBe(view());
  }, 120_000);
});

/** Vertices a (100,100), b (300,100), c (300,250), joined a-b-c. */
function networkDocument(): Document {
  const document = makeDocument();
  const node = document.manifest.pages[0]!.nodes.find((item) => item.id.value === "path")!;
  node.surface = {
    network: {
      vertices: [
        { id: "a", x: 10, y: 10 },
        { id: "b", x: 210, y: 10 },
        { id: "c", x: 210, y: 160 },
      ],
      edges: [
        { id: "ab", a: "a", b: "b" },
        { id: "bc", a: "b", b: "c" },
      ],
      regions: [],
    },
    strokes: [{ ...newStroke([]), thickness: 4 }],
  };
  return document;
}

withWasm("a network vertex that is dragged", () => {
  const vertexEl = (id: string) => screen.getByTestId("network-edit-overlay").querySelector(`rect[data-vertex-id="${id}"]`) as SVGRectElement;
  const vertexScreen = (id: string) => ({ x: Number(vertexEl(id).getAttribute("x")) + 3.5, y: Number(vertexEl(id).getAttribute("y")) + 3.5 });
  const networkOf = (store: DocumentStore) => structuredClone(pathOf(store).surface!.network!);

  async function enterNetwork(store: DocumentStore) {
    render(<Harness store={store} />);
    await ready();
    await waitFor(() => expect(screen.getByTestId("selection")).toHaveTextContent("path"));
    key("Enter");
    await waitFor(() => expect(screen.queryByTestId("network-edit-overlay")).not.toBeNull());
  }

  it("stays where it was when the touch is cancelled, also after the next tap", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: networkDocument() });
    await enterNetwork(store);
    const revision = store.getRevision();
    const a = vertexScreen("a");
    press(a);
    moveTo({ x: a.x + 30, y: a.y + 30 });
    fireEvent.pointerCancel(view(), { pointerId });
    expect(vertexScreen("a")).toEqual(a);
    const b = vertexScreen("b");
    const c = vertexScreen("c");
    click({ x: b.x, y: (b.y + c.y) / 2 });
    expect(store.getRevision()).toBe(revision);
  }, 120_000);

  it("keeps the other change when the drag is let go: the drag is dropped and said to be", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: networkDocument() });
    await enterNetwork(store);
    const a = vertexScreen("a");
    press(a);
    moveTo({ x: a.x + 30, y: a.y + 30 });
    const surface = structuredClone(pathOf(store).surface!);
    surface.network!.vertices[2]!.x = 120;
    const built = buildSurfaceCommand(store.getDocument(), "path", surface);
    if (!built.ok) throw new Error(built.message);
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    fireEvent.click(screen.getByText("sync"));
    const after = networkOf(store);
    const revision = store.getRevision();
    release({ x: a.x + 30, y: a.y + 30 });
    expect(store.getRevision()).toBe(revision);
    expect(networkOf(store)).toEqual(after);
    expect(screen.getByText(/przeciągnięcie nie zostało zastosowane/)).toBeInTheDocument();
  }, 120_000);
});

/**
 * ED30: vector networks created and edited with real pointer and key events on the real
 * CanvasViewport, committed to a real DocumentStore, painted by the real lh_adapter.wasm.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, type Node, type NodeSurface, type VectorNetwork } from "@layouthero/core";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { getNetworkPart, setNetworkPart } from "./networkSelection.ts";
import { setStoredRollout } from "../rollout/flags.ts";
import { newStroke } from "./surfaceEdit.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import type { CanvasTool } from "./types.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const wasm = () => new Uint8Array(fs.readFileSync(wasmPath));

const GREEN: NonNullable<NodeSurface["fills"]> = [
  { id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 0, g: 200, b: 0, a: 255 } } },
];
const STROKE = [{ ...newStroke([]), thickness: 4 }];
const BOX = { x: 100, y: 100, width: 200, height: 100, rotation: 0 };

/** World: triangle left-top (100,100)-(200,100)-(100,200), its neighbour (200,100)-(300,200)-(100,200), shared edge m-l. */
const twoRegions = (): VectorNetwork => ({
  vertices: [
    { id: "k", x: 0, y: 0 },
    { id: "m", x: 100, y: 0 },
    { id: "l", x: 0, y: 100 },
    { id: "n", x: 200, y: 100 },
  ],
  edges: [
    { id: "km", a: "k", b: "m" },
    { id: "ml", a: "m", b: "l" },
    { id: "lk", a: "l", b: "k" },
    { id: "mn", a: "m", b: "n" },
    { id: "nl", a: "n", b: "l" },
  ],
  regions: [
    { id: "left", edge_ids: ["km", "ml", "lk"], open: false },
    { id: "right", edge_ids: ["mn", "nl", "ml"], open: false },
  ],
});

const line = (id: string, x0: number, y0: number, x1: number, y1: number) => ({
  id, p0: { x: x0, y: y0 }, c1: { x: x0, y: y0 }, c2: { x: x1, y: y1 }, p1: { x: x1, y: y1 },
});

function layer(id: string, surface: NodeSurface): Node {
  return makeSurfaceNode(id, { name: id, geometry: { ...BOX }, paint: { kind: "solid", r: 0, g: 0, b: 0, a: 0 }, surface });
}
const networkLayer = () => layer("net", { network: twoRegions(), fills: GREEN, strokes: STROKE });
/** Straight open path (100,100) → (300,100) → (300,200). */
const straightLayer = () => layer("path", { curves: [line("curve-1", 0, 0, 200, 0), line("curve-2", 200, 0, 200, 100)], strokes: STROKE, path_open: true });

function storeWith(...nodes: Node[]): DocumentStore {
  const bg = makeSurfaceNode("bg", { geometry: { x: 0, y: 0, width: 600, height: 400, rotation: 0 }, paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 } });
  return new DocumentStore({ document: makeSurfaceDocument([bg, ...nodes]) });
}

let frames = 0;
beforeEach(() => {
  frames = 0;
  localStorage.clear();
  setNetworkPart(null);
  const context = {
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => { frames += 1; },
    clearRect: vi.fn(),
    drawImage: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => context as never);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900, toJSON: () => ({}),
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

let setToolFromTest: (tool: CanvasTool) => void = () => {};
function Harness({ store, tool: first, selected }: { store: DocumentStore; tool: CanvasTool; selected: string[] }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [tool, setTool] = React.useState<CanvasTool>(first);
  const [selection, setSelection] = React.useState<string[]>(selected);
  setToolFromTest = setTool;
  const loadRenderer = React.useCallback(() => openCanvasRenderer(wasm()), []);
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
const nodeOf = (store: DocumentStore, id: string) => nodes(store).find((n) => n.id.value === id)!;
const netOf = (store: DocumentStore, id = "net") => nodeOf(store, id).surface!.network!;
const worldVertex = (store: DocumentStore, vertexId: string, id = "net") => {
  const { x, y } = nodeOf(store, id).geometry;
  const v = netOf(store, id).vertices.find((item) => item.id === vertexId)!;
  return { x: v.x + x, y: v.y + y };
};
const key = (k: string, init: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(view(), { key: k, ...init });
const overlay = () => screen.queryByTestId("network-edit-overlay");

let pointerId = 0;
let toScreen: (x: number, y: number) => { clientX: number; clientY: number };
const press = (x: number, y: number, mods = {}) => {
  pointerId += 1;
  fireEvent.pointerDown(view(), { button: 0, buttons: 1, pointerId, ...toScreen(x, y), ...mods });
};
const move = (x: number, y: number, buttons = 1) => fireEvent.pointerMove(view(), { buttons, pointerId, ...toScreen(x, y) });
const release = (x: number, y: number) => fireEvent.pointerUp(view(), { button: 0, buttons: 0, pointerId, ...toScreen(x, y) });
const click = (x: number, y: number, mods = {}) => {
  press(x, y, mods);
  release(x, y);
};
const undo = (store: DocumentStore) => {
  expect(store.undo().ok).toBe(true);
  fireEvent.click(screen.getByText("sync"));
};

/** Mount, wait for the engine, and read the camera from the selection box of the 200 x 100 layer. */
async function open(store: DocumentStore, tool: CanvasTool, id: string) {
  render(<Harness store={store} tool={tool} selected={[id]} />);
  await waitFor(() => expect(frames).toBeGreaterThan(0));
  const box = await waitFor(() => {
    const chip = screen.getByTestId("selection-chip");
    return chip.parentElement as HTMLElement;
  });
  const zoom = parseFloat(box.style.width) / BOX.width;
  const left = parseFloat(box.style.left);
  const top = parseFloat(box.style.top);
  expect(zoom).toBeGreaterThan(0.2);
  toScreen = (x, y) => ({ clientX: left + (x - BOX.x) * zoom, clientY: top + (y - BOX.y) * zoom });
}

async function engine(store: DocumentStore) {
  const renderer = await openCanvasRenderer(wasm());
  try {
    const rgba = renderer.projectShapes(store.getDocument(), 600, 400).rgba.slice();
    return (x: number, y: number) => [...rgba.slice((y * 600 + x) * 4, (y * 600 + x) * 4 + 3)];
  } finally {
    renderer.dispose();
  }
}
const PAGE = [250, 250, 250];
const FILL = [0, 200, 0];
const INK = [0, 0, 0];

withWasm("ED30 acceptance on the real engine", () => {
  it("dragging a vertex shared by three edges keeps all three connected: one command, one undo step", async () => {
    const store = storeWith(networkLayer());
    await open(store, "select", "net");
    key("Enter");
    expect(overlay()).not.toBeNull();
    const before = structuredClone(netOf(store));
    const revision = store.getRevision();
    expect(before.edges.filter((e) => e.a === "m" || e.b === "m").map((e) => e.id)).toEqual(["km", "ml", "mn"]);

    press(200, 100);
    move(210, 115);
    move(220, 130);
    expect(store.getRevision()).toBe(revision); // nothing stored while dragging
    release(220, 130);
    expect(store.getRevision()).toBe(revision + 1);
    const moved = worldVertex(store, "m");
    expect(moved.x).toBeCloseTo(220, 0);
    expect(moved.y).toBeCloseTo(130, 0);
    expect(netOf(store).edges).toEqual(before.edges);
    expect(netOf(store).regions).toEqual(before.regions);

    // The engine draws all three edges up to the new point, and none to the old one.
    const px = await engine(store);
    for (const other of ["k", "l", "n"]) {
      const o = worldVertex(store, other);
      for (const t of [0.5, 0.9]) {
        expect(px(Math.floor(o.x + (moved.x - o.x) * t), Math.floor(o.y + (moved.y - o.y) * t)), `${other} at ${t}`).toEqual(INK);
      }
    }
    expect(px(200, 100)).toEqual(PAGE);

    undo(store);
    expect(netOf(store)).toEqual(before);
  }, 120_000);

  it("deleting an edge opens its region and leaves the neighbouring region intact", async () => {
    const store = storeWith(networkLayer());
    await open(store, "select", "net");
    let px = await engine(store);
    expect(px(125, 125)).toEqual(FILL);
    expect(px(200, 170)).toEqual(FILL);
    key("Enter");
    click(150, 100); // edge k-m, used by the left region only
    expect(getNetworkPart()).toEqual({ nodeId: "net", kind: "edge", id: "km" });
    const right = structuredClone(netOf(store).regions[1]);
    const revision = store.getRevision();
    key("Delete");
    expect(store.getRevision()).toBe(revision + 1);
    expect(netOf(store).edges.map((e) => e.id)).toEqual(["ml", "lk", "mn", "nl"]);
    expect(netOf(store).regions[0]).toEqual({ id: "left", edge_ids: ["ml", "lk"], open: true });
    expect(netOf(store).regions[1]).toEqual(right);
    px = await engine(store);
    expect(px(125, 125)).toEqual(PAGE); // left region is open: no fill
    expect(px(200, 170)).toEqual(FILL); // its neighbour still is filled
    expect(px(150, 150)).toEqual(INK); // the shared edge is still drawn
    undo(store);
    px = await engine(store);
    expect(px(125, 125)).toEqual(FILL);
  }, 120_000);
});

withWasm("ED30 on-canvas editing", () => {
  it("double-click adds a vertex on an edge; Delete removes it again; the regions stay filled", async () => {
    const store = storeWith(networkLayer());
    await open(store, "select", "net");
    fireEvent.doubleClick(view(), toScreen(150, 170)); // on the filled shape: enters edit mode
    expect(overlay()).not.toBeNull();
    const revision = store.getRevision();
    fireEvent.doubleClick(view(), toScreen(150, 150)); // on the shared edge m-l
    expect(store.getRevision()).toBe(revision + 1);
    expect(getNetworkPart()).toEqual({ nodeId: "net", kind: "vertex", id: "vertex-1" });
    expect(netOf(store).edges).toHaveLength(6);
    expect(netOf(store).regions.every((r) => !r.open && r.edge_ids.length === 4)).toBe(true);
    let px = await engine(store);
    expect([px(125, 125), px(200, 170)]).toEqual([FILL, FILL]);
    key("Delete");
    expect(netOf(store).vertices).toHaveLength(4);
    expect(netOf(store).regions.every((r) => !r.open)).toBe(true);
    px = await engine(store);
    expect([px(125, 125), px(200, 170)]).toEqual([FILL, FILL]);
  }, 120_000);

  it("a held arrow on a vertex is one undo step", async () => {
    const store = storeWith(networkLayer());
    await open(store, "select", "net");
    key("Enter");
    key("]");
    const was = worldVertex(store, "k").x;
    key("ArrowRight");
    for (let i = 0; i < 3; i += 1) key("ArrowRight", { repeat: true });
    expect(worldVertex(store, "k").x).toBe(was + 4);
    act(() => void store.undo());
    expect(worldVertex(store, "k").x).toBe(was);
  }, 120_000);

  it("works from the keyboard: cycle parts, nudge a vertex, split an edge, switch a region fill, leave", async () => {
    const store = storeWith(networkLayer());
    await open(store, "select", "net");
    key("Enter");
    expect(screen.getByText(/Edycja sieci wektorowej\. Wierzchołki: 4, krawędzie: 5, regiony: 2/)).toBeInTheDocument();
    key("]");
    expect(screen.getByText("Wierzchołek k, 1 z 4.")).toBeInTheDocument();
    key("ArrowRight", { shiftKey: true });
    expect(worldVertex(store, "k").x).toBe(110);
    key("}");
    expect(screen.getByText("Krawędź km, 1 z 5.")).toBeInTheDocument();
    key("Enter");
    expect(netOf(store).edges).toHaveLength(6);
    key(".");
    expect(screen.getByText("Region left, 1 z 2. Wypełniony.")).toBeInTheDocument();
    expect(overlay()!.querySelector("polygon[data-region-id='left']")).not.toBeNull();
    key("Enter");
    expect(netOf(store).regions.map((r) => r.open)).toEqual([true, false]);
    let px = await engine(store);
    expect([px(130, 120), px(200, 170)]).toEqual([PAGE, FILL]);
    key("Enter");
    px = await engine(store);
    expect(px(130, 120)).toEqual(FILL);
    key("Escape");
    expect(overlay()).toBeNull();
  }, 120_000);

  it("clicking inside a region selects it; Escape during a drag stores nothing", async () => {
    const store = storeWith(networkLayer());
    await open(store, "select", "net");
    key("Enter");
    click(200, 175);
    expect(getNetworkPart()).toEqual({ nodeId: "net", kind: "region", id: "right" });
    const revision = store.getRevision();
    press(200, 100);
    move(240, 140);
    key("Escape");
    release(240, 140);
    expect(store.getRevision()).toBe(revision);
  }, 120_000);

  it("a vertex dragged outside grows the box in the same command and stays where it was dropped", async () => {
    const store = storeWith(networkLayer());
    await open(store, "select", "net");
    key("Enter");
    const revision = store.getRevision();
    press(100, 100);
    move(80, 80);
    move(60, 70);
    release(60, 70);
    expect(store.getRevision()).toBe(revision + 1);
    expect(nodeOf(store, "net").geometry.x).toBeLessThan(60);
    expect(worldVertex(store, "k").x).toBeCloseTo(60, 0);
    expect(worldVertex(store, "n")).toEqual({ x: 300, y: 200 });
    undo(store);
    expect(nodeOf(store, "net").geometry).toEqual(BOX);
  }, 120_000);

  it("is refused while the paint.network flag is off", async () => {
    setStoredRollout({ killSwitch: true });
    const store = storeWith(networkLayer());
    await open(store, "select", "net");
    key("Enter");
    expect(overlay()).toBeNull();
    expect(screen.getByText(/flaga paint\.network/)).toBeInTheDocument();
  }, 120_000);
});

withWasm("ED30 creating a network with the pen", () => {
  async function pen(store: DocumentStore, id: string) {
    await open(store, "select", id);
    React.act(() => setToolFromTest("pen"));
  }

  it("a branch from a point of a straight path to its other end makes a network with a filled region", async () => {
    const store = storeWith(straightLayer());
    await pen(store, "path");
    const before = structuredClone(nodeOf(store, "path"));
    const revision = store.getRevision();
    move(100, 100, 0);
    expect(screen.getByTestId("pen-connect")).toBeInTheDocument();
    click(100, 100); // first point of the path
    expect(screen.getByText(/Połączono z wierzchołkiem/)).toBeInTheDocument();
    click(300, 200); // its last point
    expect(store.getRevision()).toBe(revision + 1);
    expect(nodes(store)).toHaveLength(2); // no new layer
    const surface = nodeOf(store, "path").surface!;
    expect(surface.curves ?? []).toEqual([]);
    expect(surface.network!.vertices).toHaveLength(3);
    expect(surface.network!.edges).toHaveLength(3);
    expect(surface.network!.regions).toMatchObject([{ open: false }]);
    const px = await engine(store);
    expect(px(260, 130)).toEqual([204, 204, 204]); // the default fill of a closed pen path
    expect(px(200, 150)).toEqual(INK);
    undo(store);
    expect(nodeOf(store, "path")).toEqual(before);
  }, 120_000);

  it("start on an edge splits it: a branch with a shared vertex of three edges", async () => {
    const store = storeWith(straightLayer());
    await pen(store, "path");
    click(200, 100); // middle of the first segment
    expect(screen.getByText(/Połączono z krawędzią/)).toBeInTheDocument();
    click(200, 180);
    key("Enter");
    const net = netOf(store, "path");
    expect(net.edges).toHaveLength(4);
    const shared = net.vertices.find((v) => net.edges.filter((e) => e.a === v.id || e.b === v.id).length === 3)!;
    expect(worldVertex(store, shared.id, "path")).toEqual({ x: 200, y: 100 });
    expect(net.regions).toEqual([]);
    const px = await engine(store);
    expect([px(200, 140), px(150, 100), px(250, 100), px(300, 150)]).toEqual([INK, INK, INK, INK]);
  }, 120_000);

  it("a draft that starts free and ends on an edge joins it, and cuts a region in two", async () => {
    const store = storeWith(networkLayer());
    await pen(store, "net");
    click(200, 60);
    click(150, 100); // on edge k-m
    expect(netOf(store).edges).toHaveLength(7);
    expect(nodeOf(store, "net").geometry.y).toBeLessThan(60);
    expect(worldVertex(store, "n")).toEqual({ x: 300, y: 200 });
    // Then a cut through the right region, from the shared vertex to the bottom edge.
    click(200, 100);
    click(200, 200);
    const net = netOf(store);
    expect(net.regions).toHaveLength(3);
    expect(net.regions.every((r) => !r.open)).toBe(true);
    const px = await engine(store);
    expect([px(125, 125), px(180, 170), px(230, 170)]).toEqual([FILL, FILL, FILL]);
    expect(px(200, 150)).toEqual(INK);
  }, 120_000);

  it("Mod held, curved paths, and the flag off all keep the ordinary single path", async () => {
    const store = storeWith(straightLayer());
    await pen(store, "path");
    const before = structuredClone(nodeOf(store, "path"));
    click(100, 100, { ctrlKey: true });
    click(150, 300);
    key("Enter");
    expect(nodes(store)).toHaveLength(3);
    expect(nodes(store)[2]!.surface!.curves).toHaveLength(1);
    expect(nodeOf(store, "path")).toEqual(before);
    React.act(() => setStoredRollout({ killSwitch: true }));
    click(300, 200);
    click(400, 300);
    key("Enter");
    expect(nodes(store)).toHaveLength(4);
    expect(nodeOf(store, "path")).toEqual(before);
  }, 120_000);

  it("a path with curves is never straightened: the pen says why and draws a separate path", async () => {
    const curved = layer("curved", { curves: [{ ...line("curve-1", 0, 0, 200, 0), c1: { x: 50, y: 60 } }], strokes: STROKE, path_open: true });
    const store = storeWith(curved);
    await pen(store, "curved");
    click(100, 100);
    expect(screen.getByText(/ta ścieżka ma krzywe, a krawędzie sieci są proste/)).toBeInTheDocument();
    click(100, 300);
    key("Enter");
    expect(nodes(store)).toHaveLength(3);
    expect(nodeOf(store, "curved").surface).toEqual(curved.surface);
  }, 120_000);

  it("Escape drops an attached draft; the next draft is an ordinary path", async () => {
    const store = storeWith(straightLayer());
    await pen(store, "path");
    const revision = store.getRevision();
    click(100, 100);
    click(120, 300);
    key("Escape");
    expect(store.getRevision()).toBe(revision);
    click(400, 300);
    click(500, 300);
    key("Enter");
    expect(nodes(store)[2]!.surface!.curves).toHaveLength(1);
  }, 120_000);
});

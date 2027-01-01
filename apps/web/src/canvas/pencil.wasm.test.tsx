/**
 * V5-F07 "Pencil": the freehand tool on the real CanvasViewport, committing to a real DocumentStore,
 * painted by the real lh_adapter.wasm. One lift is one CreateNode in one undo step; a press without a
 * move makes nothing; Escape drops the stroke.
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
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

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
      document_id: parseId("pencil-doc"),
      project_id: parseId("pencil-proj"),
      title: "pencil",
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

const drawn: Array<{ width: number; height: number; data: Uint8ClampedArray }> = [];

function mockCanvas() {
  drawn.length = 0;
  const context = {
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (image: { width: number; height: number; data: Uint8ClampedArray }) => {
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
let chooseTool: (tool: CanvasTool) => void = () => undefined;

function Harness({ store }: { store: DocumentStore }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [tool, setTool] = React.useState<CanvasTool>("pencil");
  const [selection, setSelection] = React.useState<string[]>([]);
  toolSeen = tool;
  chooseTool = setTool;
  const loadRenderer = React.useCallback(() => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath))), []);
  return (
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
  );
}

const view = () => screen.getByRole("application", { name: "Płótno projektu" });
const nodes = (store: DocumentStore) => store.getDocument().manifest.pages[0]!.nodes;
const pathNodes = (store: DocumentStore) => nodes(store).filter((node) => (node.surface?.curves?.length ?? 0) > 0);

let pointerId = 0;
/** A wavy stroke from (x, y) rightwards, in `steps` moves. */
function stroke(x: number, y: number, steps = 24) {
  pointerId += 1;
  const id = pointerId;
  act(() => {
    fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: x, clientY: y, pointerId: id });
    for (let i = 1; i <= steps; i += 1) {
      fireEvent.pointerMove(view(), { buttons: 1, clientX: x + (i * 300) / steps, clientY: y + Math.sin((i / steps) * Math.PI * 2) * 30, pointerId: id });
    }
    fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: x + 300, clientY: y, pointerId: id });
  });
}

async function ready() {
  await waitFor(() => expect(drawn.length).toBeGreaterThan(0));
}

withWasm("pencil tool on the canvas", () => {
  it("draws one fitted path in one undo step, with its path_box, and keeps the tool", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    render(<Harness store={store} />);
    await ready();
    const before = store.getDocument();
    expect(pathNodes(store)).toHaveLength(0);

    stroke(150, 200);

    expect(store.getRevision()).toBe(before.manifest.revision + 1);
    const created = pathNodes(store);
    expect(created).toHaveLength(1);
    const node = created[0]!;
    expect(node.name).toBe("Ołówek 1");
    expect(node.surface!.curves!.length).toBeGreaterThanOrEqual(1);
    expect(node.surface!.path_open).toBe(true);
    expect(node.surface!.path_box).toEqual({ width: node.geometry.width, height: node.geometry.height });
    expect(node.surface!.strokes).toHaveLength(1);
    expect(node.surface!.fills).toBeUndefined();
    expect(toolSeen).toBe("pencil");

    // One undo removes the whole stroke; redo brings it back.
    expect(store.undo().ok).toBe(true);
    expect(pathNodes(store)).toHaveLength(0);
    expect(store.redo().ok).toBe(true);
    expect(pathNodes(store)).toHaveLength(1);
  }, 120_000);

  it("makes nothing for a press without a move, and Escape drops a stroke", async () => {
    mockCanvas();
    const store = new DocumentStore({ document: makeDocument() });
    render(<Harness store={store} />);
    await ready();
    const before = store.getRevision();

    pointerId += 1;
    act(() => {
      fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: 200, clientY: 200, pointerId });
      fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: 200, clientY: 200, pointerId });
    });
    expect(pathNodes(store)).toHaveLength(0);
    expect(store.getRevision()).toBe(before);

    pointerId += 1;
    act(() => {
      fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: 200, clientY: 200, pointerId });
      fireEvent.pointerMove(view(), { buttons: 1, clientX: 350, clientY: 240, pointerId });
      fireEvent.keyDown(view(), { key: "Escape" });
      fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: 350, clientY: 240, pointerId });
    });
    expect(pathNodes(store)).toHaveLength(0);
    expect(store.getRevision()).toBe(before);
    expect(toolSeen).toBe("pencil");
  }, 120_000);

  it("drops the stroke when a second finger lands or another tool is chosen, and the next stroke is a new one", async () => {
    mockCanvas();
    // What the stroke looks like on its own.
    const other = new DocumentStore({ document: makeDocument() });
    const first = render(<Harness store={other} />);
    await ready();
    stroke(150, 200);
    const alone = pathNodes(other)[0]!;
    first.unmount();
    drawn.length = 0;

    const store = new DocumentStore({ document: makeDocument() });
    render(<Harness store={store} />);
    await ready();
    const before = store.getRevision();

    pointerId += 2;
    act(() => {
      fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: 100, clientY: 100, pointerId: pointerId - 1, pointerType: "touch" });
      fireEvent.pointerMove(view(), { buttons: 1, clientX: 200, clientY: 100, pointerId: pointerId - 1, pointerType: "touch" });
      fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: 300, clientY: 300, pointerId, pointerType: "touch" });
      fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: 200, clientY: 100, pointerId: pointerId - 1, pointerType: "touch" });
      fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: 300, clientY: 300, pointerId, pointerType: "touch" });
    });
    expect(store.getRevision()).toBe(before);

    // The same mouse goes down, the tool changes, the button goes up over the other tool.
    pointerId += 1;
    act(() => {
      fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: 20, clientY: 20, pointerId });
      fireEvent.pointerMove(view(), { buttons: 1, clientX: 60, clientY: 20, pointerId });
    });
    act(() => chooseTool("hand"));
    act(() => void fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: 60, clientY: 20, pointerId }));
    act(() => chooseTool("pencil"));
    pointerId -= 1; // stroke() counts up to the same pointer again
    stroke(150, 200);
    expect(pathNodes(store)).toHaveLength(1);
    // Nothing of the dropped stroke is in it.
    expect(pathNodes(store)[0]!.geometry).toEqual(alone.geometry);
    expect(pathNodes(store)[0]!.surface!.curves).toEqual(alone.surface!.curves);
  }, 120_000);
});

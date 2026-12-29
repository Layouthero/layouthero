// V5-F14: the slice tool on the real canvas with the real engine and a real document: drag to make an area, move and
// size it by pointer and keys, delete it. One act of the user is one step of undo.
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, fromJson, type Document } from "@layouthero/core";
import { CanvasViewport, type CanvasActions } from "../CanvasViewport.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "../connectCanvas.ts";
import { openCanvasRenderer } from "../wasmArtifact.ts";
import type { CanvasTool } from "../types.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const fixture = path.join(repoDir, "benchmarks/native/adapter/fixtures/m1-04-rects.json");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

afterEach(() => vi.restoreAllMocks());

function mockCanvas(drawn: { count: number }) {
  const context = {
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => void (drawn.count += 1),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => context as never);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900, toJSON: () => ({}) });
}

/** The commands of the editor, as the keys pressed outside the canvas reach it. */
let commands: CanvasActions | null = null;

function Harness({ store }: { store: DocumentStore }) {
  const [doc, setDoc] = React.useState<Document>(() => store.getDocument());
  const [tool, setTool] = React.useState<CanvasTool>("slice");
  const [area, setArea] = React.useState<string | null>(null);
  const loadRenderer = React.useCallback(() => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath))), []);
  return (
    <>
      <output data-testid="chosen">{area ?? ""}</output>
      <output data-testid="tool">{tool}</output>
      <CanvasViewport
        document={doc}
        pageId={doc.manifest.pages[0]!.id.value}
        tool={tool}
        onToolChange={setTool}
        sliceArea={area}
        onSliceAreaChange={setArea}
        selection={[doc.manifest.pages[0]!.nodes[1]!.id.value]}
        onSelectionChange={() => {}}
        initialCamera={{ x: 0, y: 0, zoom: 1 }}
        onPreview={(batch) => previewCanvasCommand(store, batch)}
        onCommand={(batch) => {
          const result = applyCanvasCommand(store, batch);
          if (result.ok) setDoc(store.getDocument());
          return result;
        }}
        loadRenderer={loadRenderer}
        bindCommands={(actions) => void (commands = actions)}
      />
    </>
  );
}

const view = () => screen.getByRole("application", { name: "Płótno projektu" });
let pointerId = 0;
function drag(x: number, y: number, dx: number, dy: number, ctrlKey = false) {
  pointerId += 1;
  // Control frees a side from the layers and pixels it would else stick to.
  const free = { pointerId, ctrlKey };
  fireEvent.pointerDown(view(), { button: 0, buttons: 1, clientX: x, clientY: y, ...free });
  fireEvent.pointerMove(view(), { buttons: 1, clientX: x + dx / 2, clientY: y + dy / 2, ...free });
  fireEvent.pointerMove(view(), { buttons: 1, clientX: x + dx, clientY: y + dy, ...free });
  fireEvent.pointerUp(view(), { button: 0, buttons: 0, clientX: x + dx, clientY: y + dy, ...free });
}
const down = (key: string, more: object = {}) => fireEvent.keyDown(view(), { key, ...more });
const up = (key: string) => fireEvent.keyUp(view(), { key });

withWasm("the slice tool on the canvas", () => {
  it("draws only the corners of an area too small for eight handles, and no middle one on a short side", async () => {
    const drawn = { count: 0 };
    mockCanvas(drawn);
    const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixture, "utf8")) });
    render(<Harness store={store} />);
    await waitFor(() => expect(drawn.count).toBeGreaterThan(0));
    const handles = () => [...document.querySelectorAll(".lh-slice-handle")].map((item) => item.className.split("--")[1]);
    drag(900, 600, 24, 20);
    expect(handles()).toEqual(["nw", "ne", "se", "sw"]);
    drag(1100, 600, 100, 20);
    expect(handles()).toEqual(["nw", "n", "ne", "se", "s", "sw"]);
  });

  it("makes, moves, sizes and deletes an export area", async () => {
    const drawn = { count: 0 };
    mockCanvas(drawn);
    const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixture, "utf8")) });
    const areas = () => store.getDocument().manifest.pages[0]!.export_areas ?? [];
    render(<Harness store={store} />);
    await waitFor(() => expect(drawn.count).toBeGreaterThan(0));
    const start = store.getRevision();

    // Far from every layer, so that nothing draws the sides to itself.
    drag(900, 600, 200, 100);
    // The chosen layer has no handles of its own while the area tool is in the hand.
    expect(document.querySelector(".lh-canvas-selection")).toBeNull();
    expect(areas()).toHaveLength(1);
    const made = areas()[0]!;
    expect(made.name).toBe("Obszar 1");
    expect(made.rect).toEqual({ x: 900, y: 600, width: 200, height: 100 });
    expect(screen.getByTestId("chosen").textContent).toBe(made.id.value);
    expect(screen.getAllByTestId("slice-area")).toHaveLength(1);
    expect(store.getRevision()).toBe(start + 1);
    expect(document.querySelectorAll(".lh-slice-handle")).toHaveLength(8);

    drag(1000, 650, 30, 20);
    expect(areas()[0]!.rect).toEqual({ x: 930, y: 620, width: 200, height: 100 });
    drag(1130, 720, -30, 10);
    expect(areas()[0]!.rect).toEqual({ x: 930, y: 620, width: 170, height: 110 });

    // Held arrows are one step of undo, stored when the key is let go.
    const before = store.getRevision();
    down("ArrowRight");
    down("ArrowRight", { repeat: true });
    down("ArrowRight", { repeat: true, shiftKey: true });
    expect(store.getRevision()).toBe(before);
    up("ArrowRight");
    expect(store.getRevision()).toBe(before + 1);
    expect(areas()[0]!.rect.x).toBe(942);
    down("ArrowDown", { altKey: true });
    up("ArrowDown");
    expect(areas()[0]!.rect.height).toBe(111);
    store.undo();
    expect(areas()[0]!.rect.height).toBe(110);

    // Escape lets go of the area first, then of the tool.
    down("Escape");
    expect(screen.getByTestId("chosen").textContent).toBe("");
    expect(screen.getByTestId("tool").textContent).toBe("slice");
    down("Escape");
    expect(screen.getByTestId("tool").textContent).toBe("select");
    // Areas are drawn only while the tool is in the hand.
    expect(screen.queryByTestId("slice-area")).toBeNull();
  }, 120_000);

  it("moves an area to the edge of a layer as a layer is moved to it, and with Control leaves it where it is let go", async () => {
    const drawn = { count: 0 };
    mockCanvas(drawn);
    const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixture, "utf8")) });
    const rect = () => store.getDocument().manifest.pages[0]!.export_areas![0]!.rect;
    render(<Harness store={store} />);
    await waitFor(() => expect(drawn.count).toBeGreaterThan(0));
    drag(900, 600, 200, 100);
    // The frame ends at 160; the left side is let go 3 px beside it.
    drag(1000, 650, -737, 20);
    expect(rect()).toEqual({ x: 160, y: 620, width: 200, height: 100 });
    drag(260, 670, 3, 0, true);
    expect(rect()).toEqual({ x: 163, y: 620, width: 200, height: 100 });
  }, 120_000);

  it("deletes the chosen area with Delete and makes none from a click", async () => {
    const drawn = { count: 0 };
    mockCanvas(drawn);
    const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixture, "utf8")) });
    const areas = () => store.getDocument().manifest.pages[0]!.export_areas ?? [];
    render(<Harness store={store} />);
    await waitFor(() => expect(drawn.count).toBeGreaterThan(0));
    drag(900, 600, 1, 1);
    expect(areas()).toHaveLength(0);
    drag(900, 600, 100, 100);
    expect(areas()).toHaveLength(1);
    down("Delete");
    expect(areas()).toHaveLength(0);
    expect(screen.getByTestId("chosen").textContent).toBe("");
    expect(store.getDocument().manifest.pages[0]!.nodes.length).toBe(6);
  }, 120_000);

  // Their selection is not marked while the tool is in the hand, so a key must not reach it.
  it("never deletes or moves the selected layers, by the keys of the canvas or by a command", async () => {
    const drawn = { count: 0 };
    mockCanvas(drawn);
    const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixture, "utf8")) });
    const layers = () => JSON.stringify(store.getDocument().manifest.pages[0]!.nodes);
    render(<Harness store={store} />);
    await waitFor(() => expect(drawn.count).toBeGreaterThan(0));
    const before = layers();

    drag(900, 600, 100, 100);
    down("Delete");
    // A second press, with no area chosen any more.
    down("Delete");
    down("Backspace");
    down("ArrowRight");
    up("ArrowRight");
    expect(layers()).toBe(before);
    React.act(() => {
      commands!.nudge(1, 0);
      commands!.deleteSelection();
    });
    expect(layers()).toBe(before);
  }, 120_000);

  // The reach of the handles is wider than a small area: an icon.
  it("moves a small area by its middle and sizes it by the nearest handle", async () => {
    const drawn = { count: 0 };
    mockCanvas(drawn);
    const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixture, "utf8")) });
    const rect = () => store.getDocument().manifest.pages[0]!.export_areas![0]!.rect;
    render(<Harness store={store} />);
    await waitFor(() => expect(drawn.count).toBeGreaterThan(0));
    drag(900, 600, 16, 16);
    drag(908, 608, 30, 20);
    expect(rect()).toEqual({ x: 930, y: 620, width: 16, height: 16 });
    // Just inside the lower right corner.
    drag(945, 635, 10, 10);
    expect(rect()).toEqual({ x: 930, y: 620, width: 25, height: 25 });
  }, 120_000);
});

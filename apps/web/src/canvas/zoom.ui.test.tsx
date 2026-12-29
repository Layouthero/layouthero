// V5-F08, 0.4.8: the zoom tool, the menu behind the percent and the next and previous frame, on the canvas.
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DocumentStore, type Document, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { boundsForIds } from "./selection.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import type { CanvasTool } from "./types.ts";
import { setLocale } from "../i18n/index.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

vi.mock("./selection.ts", async (original) => {
  const actual = await original<typeof import("./selection.ts")>();
  return { ...actual, boundsForIds: vi.fn(actual.boundsForIds) };
});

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

const frame = (id: string, x: number, y: number, more: Partial<Node> = {}): Node =>
  boxNode(id, null, [], { geometry: { x, y, width: 200, height: 100, rotation: 0 }, ...more });

let store: DocumentStore;
let chosen: string[];
let currentTool: CanvasTool;

function Harness({ selection, tool }: { selection: string[]; tool: CanvasTool }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [picked, setPicked] = React.useState(selection);
  const [held, setTool] = React.useState<CanvasTool>(tool);
  chosen = picked;
  currentTool = held;
  return (
    <CanvasViewport
      document={doc}
      pageId={doc.manifest.pages[0]!.id.value}
      tool={held}
      onToolChange={setTool}
      selection={picked}
      onSelectionChange={setPicked}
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

async function open(nodes: Node[], { selected = [], tool = "select" }: { selected?: string[]; tool?: CanvasTool } = {}): Promise<HTMLElement> {
  const document: Document = boxDocument(nodes);
  document.manifest.pages[0]!.ordered_root_ids = nodes.filter((node) => !node.parent_id).map((node) => node.id);
  store = new DocumentStore({ document });
  render(<Harness selection={selected} tool={tool} />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) }) as DOMRect;
  await waitFor(() => expect(view.dataset.sceneRevision).not.toBe("none"));
  fireEvent(window, new Event("resize"));
  await waitFor(() => expect(view.dataset.viewSize).toBe("800x600"));
  return view;
}

const camera = (view: HTMLElement) => {
  const [x, y, zoom] = view.dataset.camera!.split(",").map(Number);
  return { x, y, zoom };
};
const press = (view: HTMLElement, x: number, y: number, more: Record<string, unknown> = {}) => {
  fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: x, clientY: y, ...more });
  fireEvent.pointerUp(view, { button: 0, pointerId: 1, clientX: x, clientY: y, ...more });
};
const drag = (view: HTMLElement, from: [number, number], to: [number, number]) => {
  fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: from[0], clientY: from[1] });
  fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(view, { button: 0, pointerId: 1, clientX: to[0], clientY: to[1] });
};
const said = () => window.document.body.textContent ?? "";

beforeEach(() => {
  window.localStorage.clear();
  setLocale("en");
  cleanup();
});

describe("V5-F08: the zoom tool", () => {
  it("fills the view with a drawn area, and selects and changes nothing", async () => {
    const view = await open([frame("a", 0, 0)], { tool: "zoom" });
    const revision = store.getDocument().manifest.revision;
    drag(view, [100, 100], [500, 400]);
    // 400 by 300 px of the page in a view of 800 by 600.
    expect(camera(view)).toEqual({ x: 100, y: 100, zoom: 2 });
    expect(chosen).toEqual([]);
    expect(store.getDocument().manifest.revision).toBe(revision);
  });

  it("takes a drag in any direction, shows the area, and stops at 800 %", async () => {
    const view = await open([frame("a", 0, 0)], { tool: "zoom" });
    fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 420, clientY: 310 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 400, clientY: 300 });
    const area = screen.getByTestId("canvas-zoom-area");
    expect([area.style.left, area.style.top, area.style.width, area.style.height]).toEqual(["400px", "300px", "20px", "10px"]);
    fireEvent.pointerUp(view, { button: 0, pointerId: 1, clientX: 400, clientY: 300 });
    expect(camera(view).zoom).toBe(8);
    expect(screen.queryByTestId("canvas-zoom-area")).toBeNull();
  });

  it("steps in at the point of a click, and out with Alt", async () => {
    const view = await open([frame("a", 0, 0)], { tool: "zoom" });
    press(view, 200, 100);
    // The point under the pointer stays where it is.
    expect(camera(view)).toEqual({ x: 40, y: 20, zoom: 1.25 });
    press(view, 200, 100, { altKey: true });
    expect(camera(view)).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(chosen).toEqual([]);
  });

  it("drops a drag with Escape, and leaves the tool with the next one", async () => {
    const view = await open([frame("a", 0, 0)], { tool: "zoom" });
    fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 300, clientY: 300 });
    fireEvent.keyDown(view, { key: "Escape" });
    expect(screen.queryByTestId("canvas-zoom-area")).toBeNull();
    fireEvent.pointerUp(view, { button: 0, pointerId: 1, clientX: 300, clientY: 300 });
    expect(camera(view)).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(currentTool).toBe("zoom");
    fireEvent.keyDown(view, { key: "Escape" });
    expect(currentTool).toBe("select");
  });

  it("is chosen by Z and stays after a short press", async () => {
    const view = await open([frame("a", 0, 0)]);
    fireEvent.keyDown(view, { key: "z", code: "KeyZ" });
    fireEvent.keyUp(view, { key: "z", code: "KeyZ" });
    expect(currentTool).toBe("zoom");
    fireEvent.keyDown(view, { key: "v", code: "KeyV" });
    expect(currentTool).toBe("select");
  });

  it("goes back to the tool before when Z was held while it was used", async () => {
    const view = await open([frame("a", 0, 0)], { tool: "rect" });
    fireEvent.keyDown(view, { key: "z", code: "KeyZ" });
    expect(currentTool).toBe("zoom");
    press(view, 200, 100);
    fireEvent.keyUp(view, { key: "z", code: "KeyZ" });
    expect(currentTool).toBe("rect");
    expect(camera(view).zoom).toBe(1.25);
  });

  it("goes back after Z was only held a while", async () => {
    const view = await open([frame("a", 0, 0)]);
    fireEvent.keyDown(view, { key: "z", code: "KeyZ" });
    await new Promise((done) => setTimeout(done, 340));
    fireEvent.keyUp(view, { key: "z", code: "KeyZ" });
    expect(currentTool).toBe("select");
  });

  it("finishes the drag before it goes back, when Z is let go first", async () => {
    const view = await open([frame("a", 0, 0)]);
    fireEvent.keyDown(view, { key: "z", code: "KeyZ" });
    fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 500, clientY: 400 });
    fireEvent.keyUp(view, { key: "z", code: "KeyZ" });
    expect(currentTool).toBe("zoom");
    fireEvent.pointerUp(view, { button: 0, pointerId: 1, clientX: 500, clientY: 400 });
    expect(camera(view).zoom).toBe(2);
    expect(currentTool).toBe("select");
  });
});

describe("V5-F08: the menu behind the percent", () => {
  const openMenu = () => {
    fireEvent.click(screen.getByRole("button", { name: "Zoom 100%" }));
    return screen.getByRole("dialog", { name: "Zoom" });
  };

  it("takes a value of one's own around the middle of the view, between 10 and 800 %", async () => {
    const view = await open([frame("a", 0, 0)]);
    openMenu();
    const field = screen.getByRole("textbox", { name: "Zoom" });
    fireEvent.change(field, { target: { value: "400" } });
    fireEvent.submit(field.closest("form")!);
    expect(camera(view)).toEqual({ x: 300, y: 225, zoom: 4 });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Zoom 400%" }));
    const again = screen.getByRole("textbox", { name: "Zoom" });
    fireEvent.change(again, { target: { value: "9999 %" } });
    fireEvent.submit(again.closest("form")!);
    expect(camera(view).zoom).toBe(8);
  });

  it("has a button for a typed value, since the number pad of a phone has no Enter", async () => {
    const view = await open([frame("a", 0, 0)]);
    openMenu();
    const dialog = screen.getByRole("dialog", { name: "Zoom" });
    expect(within(dialog).queryByRole("button", { name: "Apply" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Zoom" }), { target: { value: "400" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    expect(camera(view).zoom).toBe(4);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps what cannot be read and moves nothing", async () => {
    const view = await open([frame("a", 0, 0)]);
    openMenu();
    const field = screen.getByRole("textbox", { name: "Zoom" });
    fireEvent.change(field, { target: { value: "much" } });
    fireEvent.submit(field.closest("form")!);
    expect(within(screen.getByRole("dialog", { name: "Zoom" })).getByRole("alert").textContent).toBeTruthy();
    expect(camera(view).zoom).toBe(1);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("has the usual values, and says why the selection cannot be fitted", async () => {
    const view = await open([frame("a", 0, 0)]);
    const menu = openMenu();
    expect(menu.querySelector<HTMLButtonElement>('[data-zoom-item="fit-selection"]')!.disabled).toBe(true);
    fireEvent.click(menu.querySelector('[data-zoom-item="zoom-200"]')!);
    expect(camera(view).zoom).toBe(2);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("V5-F08: the next and previous frame", () => {
  // Layer order is not the order on the page.
  const page = () => [frame("c", 0, 300), frame("b", 300, 10), frame("a", 0, 0), frame("hidden", 600, 0, { visible: false })];

  it("begins near the middle of the view, goes through the visible frames row by row and says where it is", async () => {
    const view = await open(page());
    const next = () => fireEvent.keyDown(view, { key: "n", code: "KeyN" });
    const previous = () => fireEvent.keyDown(view, { key: "N", code: "KeyN", shiftKey: true });
    next();
    // In the middle at the same zoom.
    expect(chosen).toEqual(["b"]);
    // 14 px at the top belong to the names of the frames.
    expect(camera(view)).toEqual({ x: 0, y: -247, zoom: 1 });
    expect(said()).toContain("b, 2 of 3");
    next();
    expect(chosen).toEqual(["c"]);
    next();
    expect(chosen).toEqual(["a"]);
    expect(said()).toContain("a, 1 of 3");
    previous();
    expect(chosen).toEqual(["c"]);
    expect(said()).toContain("c, 3 of 3");
  });

  it("goes on from the frame that holds the chosen layer", async () => {
    const inside = boxNode("inside", "a", [], { kind: "rect", geometry: { x: 10, y: 10, width: 20, height: 20, rotation: 0 } });
    const [c, b, a, hidden] = page();
    const view = await open([c!, b!, { ...a!, children: [inside.id] }, hidden!, inside], { selected: ["inside"] });
    fireEvent.keyDown(view, { key: "n", code: "KeyN" });
    expect(chosen).toEqual(["b"]);
  });

  // `boundsForIds` reads every layer of the page each time it is asked.
  it("does not go through all layers once more for every frame of the page", async () => {
    const view = await open(Array.from({ length: 24 }, (_, index) => frame(`f${index}`, (index % 4) * 210, Math.floor(index / 4) * 110)));
    vi.mocked(boundsForIds).mockClear();
    fireEvent.keyDown(view, { key: "n", code: "KeyN" });
    expect(chosen).toHaveLength(1);
    expect(vi.mocked(boundsForIds).mock.calls.length).toBeLessThan(10);
  });

  it("says that a page without frames has none", async () => {
    const view = await open([boxNode("r", null, [], { kind: "rect" })]);
    fireEvent.keyDown(view, { key: "n", code: "KeyN" });
    expect(said()).toContain("This page has no frames.");
    expect(camera(view)).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});

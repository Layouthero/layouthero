// V5-F08, 0.4.7: the arrange shortcuts on the canvas, and the layer chosen to be aligned to.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, type Document, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { setLocale } from "../i18n/index.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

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

const rect = (id: string, x: number, y: number): Node =>
  boxNode(id, null, [], { kind: "rect", geometry: { x, y, width: 100, height: 60, rotation: 0 } });

let store: DocumentStore;

function Harness({ selection, alignTo }: { selection: string[]; alignTo: string | null }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [chosen, setChosen] = React.useState(selection);
  return (
    <CanvasViewport
      document={doc}
      pageId={doc.manifest.pages[0]!.id.value}
      tool="select"
      onToolChange={() => {}}
      selection={chosen}
      onSelectionChange={setChosen}
      alignTo={alignTo}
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

async function open(nodes: Node[], alignTo: string | null = null, selected = nodes.map((node) => node.id.value)): Promise<HTMLElement> {
  const document: Document = boxDocument(nodes);
  document.manifest.pages[0]!.ordered_root_ids = nodes.filter((node) => !node.parent_id).map((node) => node.id);
  store = new DocumentStore({ document });
  render(<Harness selection={selected} alignTo={alignTo} />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 1500, width: 2000, height: 1500, toJSON: () => ({}) }) as DOMRect;
  // The scene is there once the chosen layers have their handles.
  await waitFor(() => expect(window.document.querySelector("[data-handle]")).not.toBeNull());
  return view;
}

const at = (id: string) => {
  const node = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
  return [node.geometry.x, node.geometry.y];
};
const press = (view: HTMLElement, code: string, key: string) => fireEvent.keyDown(view, { key, code, altKey: true, shiftKey: code !== "KeyA" });

beforeEach(() => {
  window.localStorage.clear();
  setLocale("en");
});

describe("V5-F08: arrange on the canvas", () => {
  it("tidies the selection by its shortcut, on whole px when pixel snapping is on", async () => {
    const view = await open([rect("a", 0.4, 0), rect("b", 130.7, 6), rect("c", 3, 95)]);
    press(view, "KeyT", "T");
    expect(at("a")).toEqual([0.4, 0]);
    expect(at("b")[1]).toBe(0);
    store.undo();
    cleanup();
    const again = await open([rect("a", 0.4, 0), rect("b", 130.7, 6), rect("c", 3, 95)]);
    fireEvent.click(screen.getByRole("button", { name: /Snap to pixels/ }));
    press(again, "KeyT", "T");
    expect(at("a")).toEqual([0, 0]);
    expect(Number.isInteger(at("b")[0])).toBe(true);
    expect(at("c")[0]).toBe(0);
  });

  it("aligns to the chosen layer, which is outlined and stays", async () => {
    const view = await open([rect("a", 0, 0), rect("b", 130, 100), rect("c", 300, 200)], "b");
    const outline = window.document.querySelector<HTMLElement>('[data-testid="canvas-align-to"]')!;
    expect([outline.style.left, outline.style.top, outline.style.width, outline.style.height]).toEqual(["130px", "100px", "100px", "60px"]);
    press(view, "KeyA", "a");
    expect([at("a"), at("b"), at("c")]).toEqual([[130, 0], [130, 100], [130, 200]]);
  });
});

describe("V5-F08: equal distances while a layer is moved", () => {
  const distances = () => [...window.document.querySelectorAll("[data-measure-value]")].map((line) => line.getAttribute("data-measure-value"));

  it("takes the distance two others stand apart, shows both, and keeps it", async () => {
    const view = await open([rect("a", 0, 0), rect("b", 124, 0), rect("c", 400, 0)], null, ["c"]);
    fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 450, clientY: 30 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 299, clientY: 30 });
    await waitFor(() => expect(distances().filter((value) => value === "24")).toHaveLength(2));
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 299, clientY: 30 });
    expect(at("c")).toEqual([248, 0]);
    await waitFor(() => expect(distances()).toEqual([]));
  });

  const xs = () => store.getDocument().manifest.pages[0]!.nodes.map((node) => node.geometry.x).sort((a, b) => a - b);
  // "b" is grabbed in its middle and taken to where a third card would start at 251.
  const grab = { button: 0, pointerId: 1, clientX: 174, clientY: 30 };
  const near = { pointerId: 1, buttons: 1, clientX: 301, clientY: 30 };
  const repeat = () => open([rect("a", 0, 0), rect("b", 124, 0)], null, ["b"]);

  it("snaps a copy to the distance of the originals", async () => {
    const view = await repeat();
    fireEvent.pointerDown(view, grab);
    fireEvent.pointerMove(view, { ...near, altKey: true });
    await waitFor(() => expect(distances().filter((value) => value === "24")).toHaveLength(2));
    fireEvent.pointerUp(view, { ...near, altKey: true });
    expect(xs()).toEqual([0, 124, 248]);
  });

  it("counts the originals from when Alt is pressed during the drag, and no longer once it is let go", async () => {
    const view = await repeat();
    fireEvent.pointerDown(view, grab);
    fireEvent.pointerMove(view, near);
    fireEvent.keyDown(view, { key: "Alt", code: "AltLeft", altKey: true });
    await waitFor(() => expect(distances().filter((value) => value === "24")).toHaveLength(2));
    fireEvent.keyUp(view, { key: "Alt", code: "AltLeft" });
    await waitFor(() => expect(distances().filter((value) => value === "24")).toHaveLength(0));
    fireEvent.pointerUp(view, near);
    expect(xs()).toEqual([0, 251]);
  });

  it("does nothing of it with Control held", async () => {
    const view = await open([rect("a", 0, 0), rect("b", 124, 0), rect("c", 400, 0)], null, ["c"]);
    fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 450, clientY: 30 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 299, clientY: 30, metaKey: true, ctrlKey: true });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 299, clientY: 30, metaKey: true, ctrlKey: true });
    expect(at("c")).toEqual([249, 0]);
  });

  const drag = (view: HTMLElement, from: number, to: number) => {
    fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: from, clientY: 30 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: to, clientY: 30 });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: to, clientY: 30 });
  };

  it("takes no distance from layers that are off the screen", async () => {
    const view = await open([rect("a", 0, 0), rect("b", 700, 0), rect("c", 824, 0), rect("d", 400, 0)], null, ["d"]);
    // A window that ends before b.
    view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400, toJSON: () => ({}) }) as DOMRect;
    drag(view, 450, 175);
    expect(at("d")).toEqual([125, 0]);
  });

  it("takes no distance from layers their frame cuts away", async () => {
    const inFrame = (id: string, x: number) => boxNode(id, "f", [], { kind: "rect", geometry: { x, y: 0, width: 100, height: 60, rotation: 0 } });
    const frame = boxNode("f", null, ["a", "b", "c", "d"], { geometry: { x: 0, y: 0, width: 600, height: 200, rotation: 0 } });
    const view = await open([frame, inFrame("a", 0), inFrame("b", 700), inFrame("c", 824), inFrame("d", 400)], null, ["d"]);
    drag(view, 450, 175);
    expect(at("d")).toEqual([125, 0]);
  });
});

// V5-F08, 0.4.8: what the arrow keys do with a layer that something else puts in its place.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, type Document, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { setLocale } from "../i18n/index.ts";
import { resetPreferencesCacheForTests, setNudge } from "../preferences.ts";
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

const rect = (id: string, parent: string | null, x: number, more: Partial<Node> = {}): Node =>
  boxNode(id, parent, [], { kind: "rect", geometry: { x, y: 10, width: 100, height: 60, rotation: 0 }, ...more });
const frame = (id: string, children: string[], more: Partial<Node> = {}): Node =>
  boxNode(id, null, children, { geometry: { x: 0, y: 0, width: 600, height: 200, rotation: 0 }, ...more });
const row: Partial<Node> = { layout: { kind: "row", gap: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } };

let store: DocumentStore;

function Harness({ selection }: { selection: string[] }) {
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

async function open(nodes: Node[], selected: string[], drawn = "[data-handle]"): Promise<HTMLElement> {
  const document: Document = boxDocument(nodes);
  document.manifest.pages[0]!.ordered_root_ids = nodes.filter((node) => !node.parent_id).map((node) => node.id);
  store = new DocumentStore({ document });
  render(<Harness selection={selected} />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 1500, width: 2000, height: 1500, toJSON: () => ({}) }) as DOMRect;
  // The scene is there once the chosen layers have their handles.
  await waitFor(() => expect(window.document.querySelector(drawn)).not.toBeNull());
  return view;
}

const node = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const said = () => window.document.body.textContent ?? "";

beforeEach(() => {
  window.localStorage.clear();
  resetPreferencesCacheForTests();
  setLocale("en");
  cleanup();
});

describe("V5-F08: arrows on a layer that is put in its place", () => {
  it("leaves a layer that its auto layout places, and says why", async () => {
    const view = await open([frame("f", ["a"], row), rect("a", "f", 0)], ["a"]);
    const before = store.getDocument().manifest.revision;
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(store.getDocument().manifest.revision).toBe(before);
    expect(said()).toContain("a is held by its parent's layout, so it was not moved.");
  });

  it("leaves locked layers as they are, moves the others and says how many stayed", async () => {
    const view = await open([rect("a", null, 0, { locked: true }), rect("b", null, 300), rect("c", null, 700)], ["a", "b", "c"], "[data-selection-id]"); // A locked one among them: no handles.
    const before = store.getDocument().manifest.revision;
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(["a", "b", "c"].map((id) => node(id).geometry.x)).toEqual([0, 301, 701]);
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    expect(said()).toContain("1 locked or hidden layer was left out.");
    fireEvent.keyDown(view, { key: "ArrowRight", ctrlKey: true });
    expect(["a", "b", "c"].map((id) => node(id).geometry.width)).toEqual([100, 101, 101]);
    expect(said()).toContain("1 locked or hidden layer was left out.");
  });

  it("moves the others of a selection and counts the one left out", async () => {
    const view = await open([frame("f", ["a"], row), rect("a", "f", 0), rect("b", null, 700)], ["a", "b"]);
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(node("b").geometry.x).toBe(701);
    expect(node("a").geometry.x).toBe(0);
    expect(said()).toContain("Layers placed by a layout, left out: 1.");
  });

  it("moves a pinned layer by its anchors, as a drag does", async () => {
    const pinned = rect("a", "f", 0, { placement: { x: { kind: "end", offset: 20 }, y: { kind: "start", offset: 10 } } });
    const view = await open([frame("f", ["a"]), pinned], ["a"]);
    fireEvent.keyDown(view, { key: "ArrowRight" });
    fireEvent.keyDown(view, { key: "ArrowDown", shiftKey: true });
    expect(node("a").placement).toEqual({ x: { kind: "end", offset: 19 }, y: { kind: "start", offset: 20 } });
  });
});

describe("V5-F08: the chosen steps and the resize keys on the canvas", () => {
  it("moves and resizes by the person's own steps", async () => {
    setNudge({ small: 0.1, big: 25 });
    const view = await open([rect("a", null, 100)], ["a"]);
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(node("a").geometry.x).toBe(100.3);
    fireEvent.keyDown(view, { key: "ArrowRight", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(view, { key: "ArrowUp", ctrlKey: true });
    expect(node("a").geometry).toMatchObject({ x: 100.3, y: 10, width: 125, height: 59.9 });
    expect(said()).toContain("a is now 125 × 59.9 px.");
    // The chip says the half pixel too.
    expect(screen.getByTestId("selection-chip").textContent).toBe("125 × 59.9");
  });

  it("takes a held resize key, the first press and all the repeats, as one step of undo", async () => {
    const view = await open([rect("a", null, 100)], ["a"]);
    const before = store.getDocument().manifest.revision;
    fireEvent.keyDown(view, { key: "ArrowRight", ctrlKey: true });
    await waitFor(() => expect(node("a").geometry.width).toBe(101));
    for (let i = 0; i < 4; i += 1) fireEvent.keyDown(view, { key: "ArrowRight", ctrlKey: true, repeat: true });
    expect(node("a").geometry.width).toBe(101);
    fireEvent.keyUp(view, { key: "Control" });
    expect(node("a").geometry.width).toBe(105);
    expect(store.getDocument().manifest.revision).toBe(before + 2);
    store.undo();
    expect(node("a").geometry.width).toBe(100);
  });

  it("takes a held move key as one step, also when another key is let go in the middle of it", async () => {
    const view = await open([rect("a", null, 100), rect("b", null, 300)], ["a", "b"]);
    fireEvent.keyDown(view, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(view, { key: "ArrowRight", shiftKey: true, repeat: true });
    fireEvent.keyUp(view, { key: "Shift" });
    for (let i = 0; i < 2; i += 1) fireEvent.keyDown(view, { key: "ArrowRight", repeat: true });
    fireEvent.keyUp(view, { key: "ArrowRight" });
    expect([node("a").geometry.x, node("b").geometry.x]).toEqual([122, 322]);
    store.undo();
    expect([node("a").geometry.x, node("b").geometry.x]).toEqual([100, 300]);
    expect(store.getHistorySnapshot().past).toHaveLength(0);
  });

  it("gives the repeats to the layer they were held on, also when the next thing is a press of the pointer", async () => {
    const view = await open([rect("a", null, 100)], ["a"]);
    fireEvent.keyDown(view, { key: "ArrowRight", ctrlKey: true });
    await waitFor(() => expect(node("a").geometry.width).toBe(101));
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(view, { key: "ArrowRight", ctrlKey: true, repeat: true });
    fireEvent.pointerDown(view, { button: 0, clientX: 1500, clientY: 900, pointerId: 1 });
    expect(node("a").geometry.width).toBe(104);
  });

  it("adds what was still waiting to the next press, as when a Mac sends no keyup for the arrow", async () => {
    const view = await open([rect("a", null, 100)], ["a"]);
    fireEvent.keyDown(view, { key: "ArrowRight", ctrlKey: true });
    await waitFor(() => expect(node("a").geometry.width).toBe(101));
    fireEvent.keyDown(view, { key: "ArrowRight", ctrlKey: true, repeat: true });
    fireEvent.keyDown(view, { key: "ArrowRight", ctrlKey: true });
    expect(node("a").geometry.width).toBe(103);
    // Two presses, two steps: the repeat belongs to the first of them.
    store.undo();
    expect(node("a").geometry.width).toBe(102);
    store.undo();
    expect(node("a").geometry.width).toBe(100);
  });
});

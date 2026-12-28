// M6-10.03: rulers in document px, and snapping to a shown column grid at 25% and 400% with the
// Mod override, through the real CanvasViewport pointer handlers.
import * as React from "react";
import { beforeAll, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { worldToScreen } from "./camera.ts";
import { Rulers, rulerStep, rulerTicks } from "./Rulers.tsx";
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

// A frame with two columns: margin 100, gutter 20, so the first column's left edge is x = 100.
function gridDocument(): Document {
  const frame = boxNode("frame", null, [], {
    geometry: { x: 0, y: 0, width: 1000, height: 800, rotation: 0 },
    layout_grids: [{ id: parseId("grid"), kind: "columns", count: 2, margin: 100, gutter: 20, visible: true }],
  } as Partial<Node>);
  const loose = boxNode("loose", null, [], { geometry: { x: 300, y: 300, width: 200, height: 200, rotation: 0 } });
  const document = boxDocument([frame, loose]);
  document.manifest.pages[0]!.ordered_root_ids = [frame.id, loose.id];
  return document;
}

let store: DocumentStore;
function Harness({ zoom }: { zoom: number }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [selection, setSelection] = React.useState<string[]>(["loose"]);
  return (
    <CanvasViewport
      document={doc}
      pageId={doc.manifest.pages[0]!.id.value}
      tool="select"
      onToolChange={() => {}}
      selection={selection}
      onSelectionChange={setSelection}
      initialCamera={{ x: 0, y: 0, zoom }}
      loadRenderer={fake}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

async function dragLooseTo(zoom: number, x: number, override: boolean): Promise<number> {
  store = new DocumentStore({ document: gridDocument() });
  const { unmount } = render(<Harness zoom={zoom} />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 4000, bottom: 3000, width: 4000, height: 3000, toJSON: () => ({}) }) as DOMRect;
  await waitFor(() => expect(view.querySelector('[data-selection-id="loose"]')).not.toBeNull());
  const start = { clientX: 400 * zoom, clientY: 400 * zoom }; // the middle, clear of the handles
  const end = { clientX: start.clientX + (x - 300) * zoom, clientY: start.clientY, ctrlKey: override };
  fireEvent.pointerDown(view, { button: 0, pointerId: 1, ...start });
  fireEvent.pointerMove(view, { pointerId: 1, ...end });
  fireEvent.pointerUp(view, { pointerId: 1, ...end });
  const result = store.getDocument().manifest.pages[0]!.nodes[1]!.geometry.x;
  unmount();
  return result;
}

describe("rulers and grid snapping", () => {
  beforeAll(() => setLocale("en"));

  it("labels document units with a readable step at any zoom", () => {
    expect(rulerStep(0.25)).toBe(500);
    expect(rulerStep(1)).toBe(100);
    expect(rulerStep(4)).toBe(20);
    expect(rulerTicks(10, 4, 200).map((t) => [t.value, t.screen])).toEqual([[0, 10], [20, 90], [40, 170]]);
  });

  it("keeps each number at its place when the view is moved and zoomed", () => {
    const camera = { x: -260, y: 184, zoom: 0.5 };
    const { container } = render(<Rulers camera={camera} viewSize={{ width: 900, height: 700 }} selection={{ x: 100, y: 300, width: 400, height: 200 }} />);
    const at = (axis: "x" | "y", value: number) => Number(container.querySelector(`[data-ruler-${axis}="${value}"] line`)!.getAttribute(`${axis}1`));
    for (const x of [-200, 0, 200, 1400]) expect(at("x", x)).toBeCloseTo(worldToScreen(camera, x, 0).x, 6);
    for (const y of [200, 400, 1400]) expect(at("y", y)).toBeCloseTo(worldToScreen(camera, 0, y).y, 6);
    // The first number is the first that is in view.
    expect(Number(container.querySelector("[data-ruler-x]")!.getAttribute("data-ruler-x"))).toBe(-200);
    const part = (axis: string) => container.querySelector(`[data-ruler-selection="${axis}"]`)!;
    expect([part("x").getAttribute("x"), part("x").getAttribute("width")].map(Number)).toEqual([180, 200]);
    expect([part("y").getAttribute("y"), part("y").getAttribute("height")].map(Number)).toEqual([58, 100]);
  });

  it.each([0.25, 4])("snaps to the column edge at zoom %s unless Mod is held", async (zoom) => {
    const near = 100 + 4 / zoom; // 4 screen px from the column edge: inside the 6 px threshold
    expect(await dragLooseTo(zoom, near, false)).toBe(100);
    expect(await dragLooseTo(zoom, near, true)).toBeCloseTo(near, 5);
    const far = 100 + 12 / zoom; // 12 screen px: outside it
    expect(await dragLooseTo(zoom, far, false)).toBeCloseTo(far, 5);
  });

  it("toggles rulers with a button", async () => {
    store = new DocumentStore({ document: gridDocument() });
    render(<Harness zoom={1} />);
    const button = screen.getByRole("button", { name: "Rulers" });
    expect(screen.queryByTestId("canvas-rulers")).toBeNull();
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("canvas-rulers")).toBeInTheDocument();
  });
});

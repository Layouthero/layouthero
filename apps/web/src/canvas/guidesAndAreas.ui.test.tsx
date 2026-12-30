// V5-F08 meets V5-F14: guides and export areas on the real CanvasViewport handlers. Neither tool takes the press or
// the keys that belong to the other, and an area keeps to guides as a layer does.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type Guide, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { setLocale } from "../i18n/index.ts";
import { resetPreferencesCacheForTests } from "../preferences.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import type { CanvasTool } from "./types.ts";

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

const guide = (id: string, axis: "x" | "y", position: number): Guide => ({ id: parseId(id), axis, position });
const AREA = { x: 800, y: 300, width: 200, height: 100 };

function startDocument(pageGuides: Guide[], rect = AREA): Document {
  const frame = boxNode("frame", null, [], { geometry: { x: 100, y: 200, width: 600, height: 400, rotation: 0 } } as Partial<Node>);
  const document = boxDocument([frame]);
  document.manifest.pages[0]!.ordered_root_ids = [frame.id];
  document.manifest.pages[0]!.guides = pageGuides;
  document.manifest.pages[0]!.export_areas = [{ id: parseId("area-one"), name: "Area 1", rect: { ...rect } }];
  return document;
}

let store: DocumentStore;
let pickTool: (tool: CanvasTool) => void;
let chosenArea: string | null = null;

function Harness({ first }: { first: CanvasTool }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [selection, setSelection] = React.useState<string[]>([]);
  const [tool, setTool] = React.useState<CanvasTool>(first);
  const [area, setArea] = React.useState<string | null>(null);
  chosenArea = area;
  pickTool = (next) => act(() => setTool(next));
  return (
    <CanvasViewport
      document={doc}
      pageId={doc.manifest.pages[0]!.id.value}
      tool={tool}
      onToolChange={setTool}
      sliceArea={area}
      onSliceAreaChange={setArea}
      selection={selection}
      onSelectionChange={setSelection}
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

async function open(document: Document, tool: CanvasTool): Promise<HTMLElement> {
  store = new DocumentStore({ document });
  render(<Harness first={tool} />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 1500, width: 2000, height: 1500, toJSON: () => ({}) }) as DOMRect;
  fireEvent.click(screen.getByRole("button", { name: "Rulers" }));
  await waitFor(() => expect(window.document.querySelector("[data-frame-name]")).not.toBeNull());
  // The names of the frames stand there before the canvas takes a press.
  await waitFor(() => expect(screen.queryByTestId("canvas-loading")).toBeNull());
  return view;
}

let pointerId = 0;
function drag(view: HTMLElement, from: [number, number], to: [number, number], more: object = {}) {
  pointerId += 1;
  const rest = { pointerId, pointerType: "mouse", ...more };
  fireEvent.pointerDown(view, { button: 0, buttons: 1, clientX: from[0], clientY: from[1], ...rest });
  fireEvent.pointerMove(view, { buttons: 1, clientX: (from[0] + to[0]) / 2, clientY: (from[1] + to[1]) / 2, ...rest });
  fireEvent.pointerMove(view, { buttons: 1, clientX: to[0], clientY: to[1], ...rest });
  fireEvent.pointerUp(view, { button: 0, buttons: 0, clientX: to[0], clientY: to[1], ...rest });
}
const press = (view: HTMLElement, key: string) => {
  fireEvent.keyDown(view, { key });
  fireEvent.keyUp(view, { key });
};

const page = () => store.getDocument().manifest.pages[0]!;
const guides = () => (page().guides ?? []).map((item) => [item.axis, item.position]);
const area = () => page().export_areas?.[0]?.rect;

beforeEach(() => {
  cleanup();
  setLocale("en");
  localStorage.clear();
  resetPreferencesCacheForTests();
  chosenArea = null;
});

describe("the area tool and the guides", () => {
  it("takes a corner of the chosen area from a guide that lies on it", async () => {
    const view = await open(startDocument([guide("g-x", "x", AREA.x)]), "slice");
    drag(view, [900, 350], [900, 350]);
    expect(chosenArea).toBe("area-one");
    drag(view, [AREA.x, AREA.y], [AREA.x - 40, AREA.y - 30], { ctrlKey: true });
    expect(area()).toEqual({ x: AREA.x - 40, y: AREA.y - 30, width: AREA.width + 40, height: AREA.height + 30 });
    expect(guides()).toEqual([["x", AREA.x]]);
  });

  it("leaves a press on a ruler to the rulers, over an area too, and lets go of the area", async () => {
    const view = await open(startDocument([], { x: 0, y: 300, width: 200, height: 100 }), "slice");
    drag(view, [100, 350], [100, 350]);
    expect(chosenArea).toBe("area-one");
    drag(view, [10, 350], [760, 350]);
    expect(guides()).toEqual([["x", 760]]);
    expect(area()).toEqual({ x: 0, y: 300, width: 200, height: 100 });
    // One thing is chosen at a time: the arrows move the new guide, not the area that was chosen before.
    expect(chosenArea).toBeNull();
    press(view, "ArrowRight");
    expect(guides()).toEqual([["x", 761]]);
    expect(area()).toEqual({ x: 0, y: 300, width: 200, height: 100 });
  });

  it("gives Delete and the arrows to the area that was pressed, not to a guide chosen before", async () => {
    const view = await open(startDocument([guide("g-y", "y", 100)]), "select");
    drag(view, [1200, 100], [1200, 100]);
    press(view, "ArrowDown");
    expect(guides()).toEqual([["y", 101]]);
    pickTool("slice");
    drag(view, [900, 350], [900, 350]);
    expect(chosenArea).toBe("area-one");
    press(view, "ArrowRight");
    expect(area()).toEqual({ ...AREA, x: AREA.x + 1 });
    press(view, "Delete");
    expect(page().export_areas ?? []).toEqual([]);
    expect(guides()).toEqual([["y", 101]]);
  });

  it("lets go of a chosen guide by a press of the area tool on empty canvas", async () => {
    const view = await open(startDocument([guide("g-y", "y", 100)]), "select");
    drag(view, [1200, 100], [1200, 100]);
    pickTool("slice");
    drag(view, [1500, 900], [1500, 900]);
    press(view, "Delete");
    expect(guides()).toEqual([["y", 100]]);
  });

  it("moves an area onto a guide as a layer is moved onto it", async () => {
    const view = await open(startDocument([guide("g-x", "x", 1100)]), "slice");
    // The left side is let go 4 px short of the guide.
    drag(view, [900, 350], [1196, 350]);
    expect(area()).toEqual({ ...AREA, x: 1100 });
  });

  it("leaves an area moved with Control where it is let go", async () => {
    const view = await open(startDocument([guide("g-x", "x", 1100)]), "slice");
    drag(view, [900, 350], [1196, 350], { ctrlKey: true });
    expect(area()).toEqual({ ...AREA, x: 1096 });
  });
});

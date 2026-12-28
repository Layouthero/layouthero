// V5-F14: a press on the canvas may choose another layer before the browser moves the focus. What was typed into a
// field of the inspector must reach the layer it was typed for, not be lost with the field.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, type Document } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { setLocale } from "../i18n/index.ts";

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

const box = (id: string, x: number) => boxNode(id, null, [], { kind: "rect", geometry: { x, y: 0, width: 100, height: 100, rotation: 0 } });

let store: DocumentStore;
let chosen: string[];

function Harness() {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [picked, setPicked] = React.useState(["a"]);
  chosen = picked;
  const pageId = doc.manifest.pages[0]!.id.value;
  const run = (batch: Parameters<typeof applyCanvasCommand>[1]) => {
    const result = applyCanvasCommand(store, batch);
    if (result.ok) setDoc(store.getDocument());
    return result;
  };
  return (
    <>
      <CanvasViewport
        document={doc}
        pageId={pageId}
        tool="select"
        onToolChange={() => {}}
        selection={picked}
        onSelectionChange={setPicked}
        initialCamera={{ x: 0, y: 0, zoom: 1 }}
        loadRenderer={fake}
        onCommand={run}
      />
      <InspectorPanel document={doc} pageId={pageId} selection={picked} onCommand={run} onSelectionChange={setPicked} exportFiles={() => []} />
    </>
  );
}

const first = () => store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "a")!;

async function open(): Promise<HTMLElement> {
  const document = boxDocument([box("a", 0), box("b", 200)]);
  document.manifest.pages[0]!.ordered_root_ids = document.manifest.pages[0]!.nodes.map((node) => node.id);
  store = new DocumentStore({ document });
  render(<Harness />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) }) as DOMRect;
  await waitFor(() => expect(view.dataset.sceneRevision).not.toBe("none"));
  return view;
}

/** The press alone, as in a browser: the focus has not moved when the canvas hears of it. */
const pressOtherLayer = (view: HTMLElement) => {
  fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 250, clientY: 50 });
  fireEvent.pointerUp(view, { button: 0, pointerId: 1, clientX: 250, clientY: 50 });
};
const type = (field: HTMLElement, value: string) => {
  React.act(() => field.focus());
  fireEvent.change(field, { target: { value } });
};

beforeEach(() => {
  window.localStorage.clear();
  setLocale("en");
  cleanup();
});

describe("what is typed in the inspector, when another layer is pressed on the canvas", () => {
  it("keeps the suffix of an export row", async () => {
    const view = await open();
    fireEvent.click(screen.getByRole("button", { name: "Add export row" }));
    type(screen.getByRole("textbox", { name: "Suffix" }), "-wide");
    pressOtherLayer(view);
    expect(chosen).toEqual(["b"]);
    expect(first().export_settings).toEqual([{ suffix: "-wide" }]);
  });

  it("keeps a typed width", async () => {
    const view = await open();
    type(window.document.querySelector<HTMLElement>('[data-geometry-field="width"]')!, "123");
    pressOtherLayer(view);
    expect(chosen).toEqual(["b"]);
    expect(first().geometry.width).toBe(123);
  });

  // The field is committed between the press and the drag that starts with it.
  it("still moves the layer that the same press drags", async () => {
    const view = await open();
    type(window.document.querySelector<HTMLElement>('[data-geometry-field="width"]')!, "123");
    fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 90, clientY: 70, ctrlKey: true });
    fireEvent.pointerUp(view, { button: 0, pointerId: 1, clientX: 90, clientY: 70, ctrlKey: true });
    expect(first().geometry).toMatchObject({ x: 40, y: 20, width: 123 });
  });
});

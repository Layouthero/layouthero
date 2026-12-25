// A064 and A066: a gradient is edited with handles over the layer, by pointer and by keyboard, and reversed or
// turned from the inspector. Every gesture is one undo step.
import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, type Gradient, type Node } from "@layouthero/core";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { GradientHandles } from "./GradientHandles.tsx";
import { GradientEditContext, type GradientTarget } from "./gradientTarget.ts";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";

const RAMP: Gradient = { kind: "linear", x0: 0, y0: 0.5, x1: 1, y1: 0.5, stops: [{ id: "a", offset: 0, color: { r: 255, g: 0, b: 0, a: 255 } }, { id: "b", offset: 1, color: { r: 0, g: 0, b: 255, a: 255 } }] };

function Harness({ store, turned = 0 }: { store: DocumentStore; turned?: number }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [target, setTarget] = React.useState<GradientTarget | null>(null);
  const view = React.useRef<HTMLDivElement>(null);
  const command: React.ComponentProps<typeof InspectorPanel>["onCommand"] = (batch) => {
    const result = applyCanvasCommand(store, batch);
    if (result.ok) setDoc(store.getDocument());
    return result;
  };
  return (
    <GradientEditContext.Provider value={{ target, setTarget }}>
      <InspectorPanel document={doc} pageId="page-1" selection={["r1"]} onSelectionChange={() => {}} onPreview={(batch) => previewCanvasCommand(store, batch)} onCommand={command} />
      <div ref={view} tabIndex={0} aria-label="canvas">
        <GradientHandles
          enabled
          document={doc}
          pageId="page-1"
          selection={["r1"]}
          camera={{ x: 0, y: 0, zoom: 1 }}
          boxOf={() => ({ x: 0, y: 0, width: 200, height: 100 })}
          rotationOf={() => turned}
          snap={false}
          touch={false}
          viewRef={view}
          onCommand={command}
          report={() => {}}
        />
      </div>
    </GradientEditContext.Provider>
  );
}

function setup(gradient: Gradient = RAMP, turned = 0) {
  const node: Node = makeSurfaceNode("r1", { surface: { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient } }] } });
  const store = new DocumentStore({ document: makeSurfaceDocument([node]) });
  render(<Harness store={store} turned={turned} />);
  return store;
}
const gradientOf = (store: DocumentStore): Gradient => {
  const paint = store.getDocument().manifest.pages[0]!.nodes[0]!.surface!.fills![0]!.paint;
  if (paint.kind !== "gradient") throw new Error("no gradient");
  return paint.gradient;
};
const edit = () => fireEvent.click(screen.getByRole("button", { name: "Gradient 1: edytuj na płótnie" }));
const handle = (name: RegExp) => screen.getByRole("button", { name });
const press = (element: Element, key: string, extra: Record<string, unknown> = {}) => {
  fireEvent.keyDown(element, { key, ...extra });
  fireEvent.keyUp(element, { key, ...extra });
};

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("gradient handles", () => {
  it("appear on request, the first one in focus, and leave with Escape", () => {
    setup();
    expect(screen.queryByTestId("gradient-overlay")).toBeNull();
    edit();
    expect(document.activeElement).toBe(handle(/Początek gradientu/));
    expect(screen.getByRole("button", { name: "Gradient 1: edytuj na płótnie" }).getAttribute("aria-pressed")).toBe("true");
    for (const name of [/Koniec gradientu/, /Punkt koloru 1 z 2/, /Punkt koloru 2 z 2/]) handle(name);
    press(document.activeElement!, "Escape");
    expect(screen.queryByTestId("gradient-overlay")).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("canvas"));
  });

  it("move with the arrows by one px, ten with Shift, and a held key is one undo step", () => {
    const store = setup();
    edit();
    const end = handle(/Koniec gradientu/);
    const revision = store.getRevision();
    fireEvent.keyDown(end, { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyDown(end, { key: "ArrowLeft", shiftKey: true, repeat: true });
    expect(store.getRevision()).toBe(revision);
    fireEvent.keyUp(end, { key: "ArrowLeft" });
    expect(store.getRevision()).toBe(revision + 1);
    expect(gradientOf(store)).toMatchObject({ x1: 0.9, y1: 0.5 });
    act(() => void store.undo());
    expect(gradientOf(store)).toMatchObject({ x1: 1 });
  });

  it("follow a drag, stored once when the pointer is let go", () => {
    const store = setup();
    edit();
    const end = handle(/Koniec gradientu/);
    const revision = store.getRevision();
    fireEvent.pointerDown(end, { pointerId: 1, button: 0, buttons: 1, clientX: 200, clientY: 50 });
    fireEvent.pointerMove(end, { pointerId: 1, buttons: 1, clientX: 100, clientY: 100 });
    expect(store.getRevision()).toBe(revision);
    fireEvent.pointerUp(end, { pointerId: 1, clientX: 100, clientY: 100 });
    expect(store.getRevision()).toBe(revision + 1);
    expect(gradientOf(store)).toMatchObject({ x1: 0.5, y1: 1 });
  });

  it("follow the turned box of the layer", () => {
    const store = setup(RAMP, 90);
    edit();
    const end = handle(/Koniec gradientu/);
    // Turned by 90 degrees about (100, 50), the end that was at (200, 50) stands at (100, 150).
    fireEvent.pointerDown(end, { pointerId: 1, button: 0, buttons: 1, clientX: 100, clientY: 150 });
    fireEvent.pointerMove(end, { pointerId: 1, buttons: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(end, { pointerId: 1, clientX: 100, clientY: 100 });
    expect(gradientOf(store)).toMatchObject({ x1: 0.75, y1: 0.5 });
  });

  it("add a stop with Enter and remove one with Delete, never the last two", () => {
    const store = setup();
    edit();
    press(handle(/Punkt koloru 1 z 2/), "Enter");
    expect(gradientOf(store).stops.map((stop) => stop.offset)).toEqual([0, 0.5, 1]);
    expect(document.activeElement).toBe(handle(/Punkt koloru 2 z 3/));
    press(document.activeElement!, "Delete");
    expect(gradientOf(store).stops).toHaveLength(2);
    press(handle(/Punkt koloru 1 z 2/), "Delete");
    expect(gradientOf(store).stops).toHaveLength(2);
  });
});

describe("reverse and rotate", () => {
  it("are one click each and one undo step each", () => {
    const store = setup();
    const revision = store.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Gradient 1: odwróć" }));
    expect(gradientOf(store).stops.map((stop) => stop.id)).toEqual(["b", "a"]);
    fireEvent.click(screen.getByRole("button", { name: "Gradient 1: obróć o 90°" }));
    expect(gradientOf(store)).toMatchObject({ x0: 0.5, y0: 0, x1: 0.5, y1: 1 });
    expect(store.getRevision()).toBe(revision + 2);
  });

  it("offers no turn of a circle", () => {
    setup({ kind: "radial", cx: 0.5, cy: 0.5, r: 0.5, stops: RAMP.stops });
    expect(screen.queryByRole("button", { name: "Gradient 1: obróć o 90°" })).toBeNull();
  });
});

// V5-F07: what the handles of a shape leave behind for the rest of the canvas.
import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import * as React from "react";
import { ShapeHandles } from "./ShapeHandles.tsx";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import type { LayerShape } from "@layouthero/core";

function setup({ side = 200, touch = false, shape = { kind: "polygon", sides: 5 } as LayerShape, kind = "rect" as "rect" | "ellipse" } = {}) {
  const node = { ...makeSurfaceNode("r1"), kind, geometry: { x: 0, y: 0, width: side, height: side, rotation: 0 }, shape };
  const view = React.createRef<HTMLDivElement>();
  const commands: unknown[] = [];
  const screen = render(
    <div ref={view} tabIndex={0}>
      <ShapeHandles
        enabled
        document={makeSurfaceDocument([node])}
        pageId="page-1"
        selection={["r1"]}
        camera={{ x: 0, y: 0, zoom: 1 }}
        boxOf={() => node.geometry}
        rotationOf={() => 0}
        touch={touch}
        viewRef={view}
        onCommand={(batch) => {
          commands.push(batch);
          return { ok: true, value: { revision: 1, changed_ids: [], undo_ref: null } };
        }}
        report={() => {}}
      />
    </div>,
  );
  const handles = [...screen.container.querySelectorAll<HTMLButtonElement>("[data-shape-handle]")];
  return { view: view.current!, commands, handles, handle: screen.container.querySelector<HTMLButtonElement>('[data-shape-handle="sides"]')! };
}
const pointer = (target: Element, type: "pointerDown" | "pointerMove" | "pointerUp", clientY: number) =>
  fireEvent[type](target, { pointerId: 1, button: 0, clientX: 186, clientY });

describe("after a handle was dragged with the pointer", () => {
  // With the focus left on the handle, Delete and the tool letters do nothing and the arrows change the shape
  // where the person means to move the layer.
  it("gives the keys back to the canvas", () => {
    const { view, handle, commands } = setup();
    pointer(handle, "pointerDown", 100);
    pointer(handle, "pointerMove", 76);
    pointer(handle, "pointerUp", 76);
    expect(commands).toHaveLength(1);
    expect(document.activeElement).toBe(view);
  });

  it("keeps the focus after a press without a drag, for the keys", () => {
    const { handle } = setup();
    pointer(handle, "pointerDown", 100);
    pointer(handle, "pointerUp", 100);
    expect(document.activeElement).toBe(handle);
  });
});

describe("the middle of a layer stays free to move it", () => {
  // A press on the middle of a shape moves it. A handle lying there would change a value in its place.
  const cases = [
    ["a finger, the smallest box with handles", { side: 96, touch: true }],
    ["a finger, a star of the usual size", { side: 100, touch: true, shape: { kind: "star", points: 5, ratio: 0.382 } as LayerShape }],
    ["a finger, a large corner radius", { side: 200, touch: true, shape: { kind: "polygon", sides: 4, radius: 500 } as LayerShape }],
    ["a finger, a part of an ellipse", { side: 100, touch: true, kind: "ellipse" as const, shape: { kind: "arc", start: 0, sweep: 270, inner: 0.6 } as LayerShape }],
    ["a mouse, a small box", { side: 44 }],
    ["a mouse, the smallest box with handles", { side: 56 }],
    ["a mouse, a large corner radius", { side: 200, shape: { kind: "polygon", sides: 4, radius: 500 } as LayerShape }],
  ] as const;

  it.each(cases)("with %s", (_name, options) => {
    const { handles } = setup(options);
    const middle = ("side" in options ? options.side : 200) / 2;
    for (const handle of handles) {
      // The hit area is a circle: as large as set on the button, else as the style sheet makes it.
      const across = parseFloat(handle.style.width) || ("touch" in options ? 44 : 24);
      // Every control is 44 px for a finger: a handle moves out of the way or is left out, never shrunk.
      expect(across).toBe("touch" in options ? 44 : 24);
      const away = Math.hypot(parseFloat(handle.style.left) - middle, parseFloat(handle.style.top) - middle);
      expect(away, handle.dataset.shapeHandle).toBeGreaterThan(across / 2);
    }
  });

  it("keeps the handles of a shape of the usual size under a finger", () => {
    expect(setup({ side: 100, touch: true }).handles.map((handle) => handle.dataset.shapeHandle)).toEqual(["sides", "radius"]);
  });

  it("moves a handle out of the middle and drags from where it belongs", () => {
    const { handles, commands } = setup({ side: 100, touch: true, shape: { kind: "polygon", sides: 4, radius: 500 } as LayerShape });
    const radius = handles.find((handle) => handle.dataset.shapeHandle === "radius")!;
    expect([parseFloat(radius.style.left), parseFloat(radius.style.top)]).toEqual([50, 24]);
    // Its own place is the middle, 20 px of radius below the inset of 30: 10 px up from there reads as 10.
    fireEvent.pointerDown(radius, { pointerId: 1, button: 0, clientX: 50, clientY: 24 });
    fireEvent.pointerMove(radius, { pointerId: 1, button: 0, clientX: 50, clientY: 14 });
    fireEvent.pointerUp(radius, { pointerId: 1, button: 0, clientX: 50, clientY: 14 });
    expect(commands).toHaveLength(1);
    expect(JSON.stringify(commands[0])).toContain('"radius":10');
  });

  // Of two handles whose middles are closer than a handle is wide by half, the one drawn later takes the press.
  it.each([
    ["a finger, a new star", 100, true, 5, 0.5],
    ["a finger, a star with many points", 120, true, 12, 0.5],
    ["a mouse, a star with many points", 200, false, 30, 0.86],
    ["a finger, a star with three points", 100, true, 3, 0.5],
  ])("leaves the middle of every handle free with %s", (_name, side, touch, points, ratio) => {
    const { handles } = setup({ side, touch, shape: { kind: "star", points, ratio } as LayerShape });
    const places = handles.map((handle) => ({ id: handle.dataset.shapeHandle, x: parseFloat(handle.style.left), y: parseFloat(handle.style.top) }));
    expect(places.map((place) => place.id)).toEqual(["points", "ratio", "radius"]);
    for (const [index, place] of places.entries()) {
      for (const other of places.slice(index + 1)) expect(Math.hypot(place.x - other.x, place.y - other.y), `${place.id} under ${other.id}`).toBeGreaterThanOrEqual(touch ? 22 : 12);
    }
  });
});

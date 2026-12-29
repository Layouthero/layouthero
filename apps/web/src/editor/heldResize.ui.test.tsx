// V5-F08: a Mac sends no keyup for an arrow while Cmd is held, so the repeats of a held key still wait when the
// person reaches for the pointer. They belong to the layers that were chosen while the key was down.
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { EditorChrome } from "./EditorChrome.tsx";
import type { CanvasActions } from "../canvas/CanvasViewport.tsx";

describe("Cmd or Ctrl and the arrows with nothing to resize", () => {
  it.each([
    ["nothing is chosen", { canEdit: true, selectionCount: 0 }],
    ["the person may not edit", { canEdit: false, selectionCount: 1 }],
  ])("are left to the browser when %s: Back, Forward and scrolling still work", (_when, state) => {
    const ref = { current: { resize: vi.fn() } as unknown as CanvasActions };
    render(<EditorChrome editor={null} {...state} canvasReady tool="select" onTool={() => {}} canvasActions={ref} />);
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
      // False when somebody prevented the default.
      expect(fireEvent.keyDown(document.body, { key, ctrlKey: true }), key).toBe(true);
      expect(fireEvent.keyDown(document.body, { key, metaKey: true }), key).toBe(true);
    }
  });
});

describe("a held resize key and the pointer", () => {
  it("applies what was repeated before the press can change the selection", () => {
    const resize = vi.fn();
    const ref = { current: { resize } as unknown as CanvasActions };
    render(<EditorChrome editor={null} canEdit selectionCount={1} canvasReady tool="select" onTool={() => {}} canvasActions={ref} />);
    const key = { key: "ArrowRight", ctrlKey: true };
    fireEvent.keyDown(document.body, key);
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(document.body, { ...key, repeat: true });
    expect(resize).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(document.body);
    // Marked as the rest of the press, so that it joins its step of undo.
    expect(resize).toHaveBeenLastCalledWith(3, 0, true);
    expect(resize).toHaveBeenCalledTimes(2);
  });
});

describe("Cmd or Ctrl and an arrow that a control has already taken", () => {
  it("do not resize the layer as well: a slider, tabs or a menu act once", () => {
    const resize = vi.fn();
    const ref = { current: { resize } as unknown as CanvasActions };
    render(<EditorChrome editor={null} canEdit selectionCount={1} canvasReady tool="select" onTool={() => {}} canvasActions={ref} />);
    const slider = document.body.appendChild(document.createElement("div"));
    slider.addEventListener("keydown", (event) => event.preventDefault());
    fireEvent.keyDown(slider, { key: "ArrowRight", ctrlKey: true });
    fireEvent.keyDown(slider, { key: "ArrowRight", ctrlKey: true, repeat: true });
    fireEvent.keyUp(slider, { key: "Control" });
    expect(resize).not.toHaveBeenCalled();
    slider.remove();
  });
});

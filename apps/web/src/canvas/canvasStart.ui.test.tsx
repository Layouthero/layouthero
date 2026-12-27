// The canvas before the engine is there: it says so, takes no drawing, and puts no outline in a wrong place.
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { RustRenderer } from "@layouthero/renderer";
import { documentOf, layer } from "../test/realDoc.ts";
import { CanvasLoadingNote } from "./CanvasLoading.tsx";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { boundsForIds } from "./selection.ts";

afterEach(cleanup);

const nested = () =>
  documentOf("Start", [[
    layer("frame", "Outer", [-252, -158, 600, 500]),
    layer("frame", "Inner", [100, 60, 300, 200], { inside: "Outer" }),
    layer("rect", "Box", [40, 40, 120, 80], { inside: "Inner" }),
  ]]);

function mount(loadRenderer: (signal?: AbortSignal) => Promise<RustRenderer>, tool: "select" | "rect", selection: string[] = []) {
  const document = nested();
  const onCommand = vi.fn(() => ({ ok: true as const, value: { revision: 2 } }));
  const onSelectionChange = vi.fn();
  const onMenu = vi.fn();
  render(
    <CanvasViewport
      document={document}
      pageId={document.manifest.pages[0]!.id.value}
      tool={tool}
      onToolChange={() => {}}
      selection={selection}
      onSelectionChange={onSelectionChange}
      initialCamera={{ x: 0, y: 0, zoom: 1 }}
      loadRenderer={loadRenderer}
      onCommand={onCommand as never}
      onMenu={onMenu}
    />,
  );
  return { document, onCommand, onSelectionChange, onMenu, view: screen.getByRole("application", { name: "Płótno projektu" }) };
}

const drag = (view: HTMLElement) => {
  fireEvent.pointerDown(view, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(view, { pointerId: 1, clientX: 220, clientY: 180 });
  fireEvent.pointerUp(view, { pointerId: 1, clientX: 220, clientY: 180 });
};

const idOf = (name: string) => nested().manifest.pages[0]!.nodes.find((node) => node.name === name)!.id.value;

describe("the canvas while its engine loads", () => {
  it("says that it loads and takes neither a drawing nor the selection away", () => {
    const { view, onCommand, onSelectionChange, onMenu } = mount(() => new Promise(() => {}), "rect", [idOf("Box")]);
    expect(screen.getByTestId("canvas-loading")).toHaveTextContent("Wczytywanie płótna…");
    expect(view).toHaveAttribute("aria-busy", "true");
    drag(view);
    fireEvent.contextMenu(view, { clientX: 10, clientY: 10 });
    expect(onCommand).not.toHaveBeenCalled();
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(onMenu).not.toHaveBeenCalled();
    // Where the layers stand is not known yet, so no outline is shown.
    expect(view.querySelector("[data-selection-id]")).toBeNull();
  });

  it("leaves the words to a card that covers the middle", () => {
    const document = nested();
    render(
      <CanvasViewport
        document={document}
        pageId={document.manifest.pages[0]!.id.value}
        tool="select"
        onToolChange={() => {}}
        selection={[]}
        onSelectionChange={() => {}}
        initialCamera={{ x: 0, y: 0, zoom: 1 }}
        loadRenderer={() => new Promise(() => {})}
        onCommand={(() => ({ ok: true, value: { revision: 2 } })) as never}
        overlaySaysLoading
        overlay={<section data-testid="card"><CanvasLoadingNote /></section>}
      />,
    );
    expect(screen.getByTestId("card")).toContainElement(screen.getByTestId("canvas-loading"));
  });

  it("draws again when the engine could not be started, and outlines a layer in frames where it stands", async () => {
    let fail: (error: Error) => void = () => {};
    const { view, onCommand } = mount(() => new Promise((_, reject) => { fail = reject; }), "rect", [idOf("Box")]);
    await act(async () => fail(new Error("no engine")));
    expect(screen.queryByTestId("canvas-loading")).toBeNull();
    expect(view).not.toHaveAttribute("aria-busy");
    expect(view.querySelector("[data-selection-id]")).toHaveAttribute("data-selection-bounds", "-112,-58,120,80");
    drag(view);
    expect(onCommand).toHaveBeenCalledTimes(1);
  });

  it("knows the box of a layer in frames without a picture", () => {
    expect(boundsForIds(nested().manifest.pages[0]!, null, [idOf("Box")])).toMatchObject({ x: -112, y: -58, width: 120, height: 80 });
  });
});

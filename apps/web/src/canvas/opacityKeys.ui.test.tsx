// A110: number keys set the opacity of the selected layers; with nothing selected 1 to 4 keep choosing the width.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, fromJson } from "@layouthero/core";
import { EditorChrome } from "../editor/EditorChrome.tsx";
import { CanvasViewport, type CanvasActions } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import type { CanvasTool } from "./types.ts";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests } from "../preferences.ts";

function reset() {
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  resetPreferencesCacheForTests();
}
beforeEach(reset);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  reset();
});

function mountChrome({ selectionCount = 1, canEdit = true } = {}) {
  const actions = { typeOpacity: vi.fn(() => true), setPreviewWidth: vi.fn() };
  render(
    <>
      <input aria-label="field" />
      <EditorChrome editor={null} canEdit={canEdit} selectionCount={selectionCount} canvasReady tool="select" onTool={() => {}} canvasActions={{ current: actions as unknown as CanvasActions }} />
    </>,
  );
  return actions;
}
const press = (key: string, extra: KeyboardEventInit = {}, target: Element = document.body) => fireEvent.keyDown(target, { key, ...extra });

describe("number keys", () => {
  it("set opacity while layers are selected, also the keys of the preview widths", () => {
    const actions = mountChrome();
    for (const key of ["1", "4", "7", "0"]) press(key);
    expect(actions.typeOpacity.mock.calls.map((call) => (call as unknown[])[0])).toEqual([1, 4, 7, 0]);
    expect(actions.setPreviewWidth).not.toHaveBeenCalled();
  });

  it("choose the preview width with nothing selected", () => {
    const actions = mountChrome({ selectionCount: 0 });
    press("2");
    press("7");
    expect(actions.setPreviewWidth).toHaveBeenCalledWith(390);
    expect(actions.typeOpacity).not.toHaveBeenCalled();
  });

  it("do nothing while a text is typed, on a held key, or where nothing may change", () => {
    const actions = mountChrome();
    press("5", {}, document.querySelector('[aria-label="field"]')!);
    press("5", { repeat: true });
    expect(actions.typeOpacity).not.toHaveBeenCalled();
    cleanup();
    const view = mountChrome({ canEdit: false });
    press("5");
    expect(view.typeOpacity).not.toHaveBeenCalled();
  });
});

describe("opacity typed on the canvas", () => {
  const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json");

  function mount(selection: string[]) {
    const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixture, "utf8")) });
    const held: { actions: CanvasActions | null; refresh: () => void } = { actions: null, refresh: () => {} };
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const [tool, setTool] = React.useState<CanvasTool>("select");
      held.refresh = () => setDoc(store.getDocument());
      return (
        <CanvasViewport
          document={doc}
          pageId={doc.manifest.pages[0]!.id.value}
          tool={tool}
          onToolChange={setTool}
          selection={selection}
          onSelectionChange={() => {}}
          loadRenderer={async () => {
            throw new Error("no renderer in this test");
          }}
          bindCommands={(actions) => (held.actions = actions)}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }
    render(<Harness />);
    const undo = () => {
      store.undo();
      held.refresh();
    };
    const type = (digit: number) => act(() => void held.actions!.typeOpacity(digit, undo));
    const opacity = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === id)!.opacity;
    return { store, type, opacity };
  }

  it("sets every selected layer in one step, and two quick digits are one step too", () => {
    const { store, type, opacity } = mount(["card", "orbit"]);
    type(5);
    expect([opacity("card"), opacity("orbit")]).toEqual([0.5, 0.5]);
    type(5);
    expect([opacity("card"), opacity("orbit")]).toEqual([0.55, 0.55]);
    act(() => void store.undo());
    expect([opacity("card"), opacity("orbit")]).toEqual([undefined, undefined]);
  });

  it("takes a digit typed later as a new value", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const { type, opacity } = mount(["card"]);
    type(3);
    now.mockReturnValue(2000);
    type(4);
    expect(opacity("card")).toBe(0.4);
    now.mockReturnValue(3000);
    type(0);
    expect(opacity("card")).toBeUndefined();
  });

  it("undoes nothing when the first digit changed nothing", () => {
    const { store, type, opacity } = mount(["card"]);
    type(9);
    const made = store.getRevision();
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + 5000);
    type(9);
    expect(store.getRevision()).toBe(made);
    type(5);
    expect(opacity("card")).toBe(0.95);
    act(() => void store.undo());
    expect(opacity("card")).toBe(0.9);
  });
});

describe("Shift+X", () => {
  it("swaps the fill and the stroke of the selection from anywhere in the editor", () => {
    const swapPaint = vi.fn();
    render(<EditorChrome editor={null} canEdit selectionCount={1} canvasReady tool="select" onTool={() => {}} canvasActions={{ current: { swapPaint } as unknown as CanvasActions }} />);
    fireEvent.keyDown(document.body, { key: "X", shiftKey: true });
    expect(swapPaint).toHaveBeenCalledTimes(1);
  });
});

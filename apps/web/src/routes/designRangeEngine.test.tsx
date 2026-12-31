/**
 * A project with width ranges, before the engine that keeps sizes at every width has loaded: an edit that needs it is
 * not written, since it would change other widths without a word.
 */
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, parseId, type Operation } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { Design } from "./Design.tsx";
import * as F from "../canvas/lookTruth.fixture.ts";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas.ts";

function fakeRenderer(): RustRenderer {
  const sceneFor: RustRenderer["projectShapes"] = (document, width, height) => ({
    revision: document.manifest.revision,
    width,
    height,
    layoutContentHash: `engine-${width}`,
    nodes: document.manifest.pages[0]!.nodes.map((node) => ({ id: node.id.value, kind: node.kind, ...node.geometry, painted: true })),
    diagnostics: [],
    png: new Uint8Array(0),
    rgba: new Uint8Array(width * height * 4),
  });
  return { project: sceneFor, projectWire: () => { throw new Error("unused"); }, projectShapes: sceneFor, projectShapesWire: () => { throw new Error("unused"); }, hitTest: () => null, dispose: () => {} };
}

function design(): DocumentStore {
  const empty = F.emptyDocument();
  const store = F.storeOf({ ...empty, manifest: { ...empty.manifest, breakpoints: [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 500 }] } });
  const add = (node: ReturnType<typeof F.leaf>): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [
    add(F.leaf("screen", "frame", null, [0, 0, 800, 600])),
    add(F.leaf("a", "rect", "screen", [20, 20, 60, 30])),
    add(F.leaf("b", "rect", "screen", [20, 120, 40, 20])),
  ] });
  if (!made.ok) throw new Error(made.error.message);
  return store;
}

describe("a layout edit before the engine of the width ranges has loaded", () => {
  it("is not written, says why, and goes through once the engine is there", async () => {
    const store = design();
    // The canvas gets its engine at once; the second one, which keeps sizes, is held back.
    let arrive: (renderer: RustRenderer) => void = () => {};
    let loads = 0;
    const loadRenderer = () => (++loads === 1 ? Promise.resolve(fakeRenderer()) : new Promise<RustRenderer>((resolve) => { arrive = resolve; }));
    const sent = vi.fn();
    function Harness() {
      const [document, setDocument] = React.useState(store.getDocument());
      return (
        <Design
          document={document}
          pageId="pg"
          initialSelection={["a", "b"]}
          loadRenderer={loadRenderer}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            sent(batch);
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
        />
      );
    }
    render(<Harness />);
    const canvas = await screen.findByRole("application", { name: "Płótno projektu" });
    await waitFor(() => expect(loads).toBe(2));
    fireEvent.keyDown(canvas, { key: "g", ctrlKey: true });
    expect(sent).not.toHaveBeenCalled();
    expect((await screen.findAllByText(/Silnik układu jeszcze się wczytuje/)).length).toBeGreaterThan(0);
    await act(async () => { arrive(fakeRenderer()); });
    fireEvent.keyDown(canvas, { key: "g", ctrlKey: true });
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
  });

  it("is not run for a held arrow key: the engine that keeps sizes draws nothing", async () => {
    const store = design();
    const keeper = fakeRenderer();
    const drawn = vi.spyOn(keeper, "projectShapes");
    let loads = 0;
    const loadRenderer = () => Promise.resolve(++loads === 1 ? fakeRenderer() : keeper);
    const sent = vi.fn();
    function Harness() {
      const [document, setDocument] = React.useState(store.getDocument());
      return (
        <Design
          document={document}
          pageId="pg"
          initialSelection={["a", "b"]}
          loadRenderer={loadRenderer}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            sent(batch);
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
        />
      );
    }
    render(<Harness />);
    const canvas = await screen.findByRole("application", { name: "Płótno projektu" });
    await waitFor(() => expect(loads).toBe(2));
    for (let press = 0; press < 5; press += 1) fireEvent.keyDown(canvas, { key: "ArrowRight", repeat: press > 0 });
    fireEvent.keyUp(canvas, { key: "ArrowRight" });
    await waitFor(() => expect(sent).toHaveBeenCalled());
    expect(drawn).not.toHaveBeenCalled();
  });
});

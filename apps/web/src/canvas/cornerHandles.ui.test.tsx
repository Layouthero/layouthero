// P2-B-02: the corner handles of a chosen layer stay while the pointer is still on the canvas.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Document } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { setLocale } from "../i18n/index.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

const sceneFor = (doc: Document, width: number, height: number): RendererScene => ({
  revision: doc.manifest.revision,
  width,
  height,
  layoutContentHash: String(doc.manifest.revision),
  nodes: doc.manifest.pages[0]!.nodes.map((node) => ({ id: node.id.value, kind: node.kind, ...node.geometry, painted: true })),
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

beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  setLocale("en");
});

describe("P2-B-02: the pointer that did not leave the canvas", () => {
  const rounds = () => window.document.querySelectorAll("[data-round]").length;
  /** The pointer rests there, with nothing pressed. */
  const over = (view: HTMLElement) => fireEvent.pointerMove(view, { pointerId: 1, clientX: 100, clientY: 50 });

  it("keeps the corner handles when a drag ends and the browser says the pointer left, though it is still there", async () => {
    const box = boxNode("a", null, [], { kind: "rect", geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 } });
    const document = boxDocument([box]);
    document.manifest.pages[0]!.ordered_root_ids = [box.id];
    render(
      <CanvasViewport
        document={document}
        pageId={document.manifest.pages[0]!.id.value}
        tool="select"
        onToolChange={() => {}}
        selection={["a"]}
        onSelectionChange={() => {}}
        initialCamera={{ x: 0, y: 0, zoom: 1 }}
        loadRenderer={fake}
        onCommand={() => ({ ok: true }) as never}
      />,
    );
    const view = screen.getByRole("application", { name: "Design canvas" });
    view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 1500, width: 2000, height: 1500, toJSON: () => ({}) }) as DOMRect;
    await waitFor(() => expect(window.document.querySelector("[data-handle]")).not.toBeNull());
    over(view);
    expect(rounds()).toBe(4);
    // WebKit says this after it releases a captured pointer: gone to nothing, from a point inside the canvas.
    fireEvent.pointerOut(view, { pointerId: 1, clientX: 100, clientY: 50, relatedTarget: null });
    expect(rounds()).toBe(4);
    // Onto something that lies over the canvas, and out of the window, it has left.
    fireEvent.pointerOut(view, { pointerId: 1, clientX: 100, clientY: 50, relatedTarget: window.document.body });
    expect(rounds()).toBe(0);
    over(view);
    fireEvent.pointerOut(view, { pointerId: 1, clientX: -5, clientY: 50, relatedTarget: null });
    expect(rounds()).toBe(0);
  });
});

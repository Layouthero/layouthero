/** The frames of hundreds of chosen layers are one drawing, not an element for each of them. */
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import type { Document, Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { setLocale } from "../i18n/index.ts";
import { resetPreferencesCacheForTests } from "../preferences.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

const sceneFor = (doc: Document, width: number, height: number): RendererScene => ({
  revision: doc.manifest.revision, width, height, layoutContentHash: String(doc.manifest.revision),
  nodes: doc.manifest.pages[0]!.nodes.map((n) => ({ id: n.id.value, kind: n.kind, ...n.geometry, painted: true })),
  diagnostics: [], png: new Uint8Array(0), rgba: new Uint8Array(width * height * 4),
});
const fake = async (): Promise<RustRenderer> => ({
  project: sceneFor, projectShapes: sceneFor,
  projectWire: () => { throw new Error("unused"); }, projectShapesWire: () => { throw new Error("unused"); },
  hitTest: () => null, dispose: () => {},
});

beforeEach(() => {
  window.localStorage.clear();
  resetPreferencesCacheForTests();
  setLocale("en");
  cleanup();
});

describe("a large selection on the canvas", () => {
  it("draws all frames at once when there are hundreds of them", async () => {
    const count = 300;
    const nodes: Node[] = Array.from({ length: count }, (_, i) => boxNode(`n${i}`, null, [], { kind: "rect", name: `Box ${i}`, geometry: { x: (i % 20) * 30, y: Math.floor(i / 20) * 30, width: 20, height: 20, rotation: i === 0 ? 90 : 0 } }));
    const document = boxDocument(nodes);
    document.manifest.pages[0]!.ordered_root_ids = nodes.map((node) => node.id);
    render(
      <CanvasViewport
        document={document}
        pageId={document.manifest.pages[0]!.id.value}
        tool="select"
        onToolChange={() => {}}
        selection={nodes.map((node) => node.id.value)}
        onSelectionChange={() => {}}
        initialCamera={{ x: 0, y: 0, zoom: 1 }}
        loadRenderer={fake}
        onCommand={() => ({ ok: true, value: { revision: 2, changed_ids: [], undo_ref: 1 } })}
      />,
    );
    await waitFor(() => expect(window.document.querySelector("[data-selection-common]")).not.toBeNull());
    const frames = window.document.querySelectorAll(".lh-canvas-selection").length;
    expect(frames).toBe(1);
    const drawn = window.document.querySelector(".lh-canvas-outlines > path")!.getAttribute("d")!;
    expect(drawn.match(/M/g)).toHaveLength(count);
    expect(drawn).toContain("M30 0h20v20h-20z");
    // The turned one goes by its corners: 20 × 20 around (10, 10), turned by 90 degrees.
    expect(drawn.startsWith("M20 0L20 20L0 20L0 0z")).toBe(true);
  });
});

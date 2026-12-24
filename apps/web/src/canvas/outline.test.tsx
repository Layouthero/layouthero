import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import {
  DocumentStore,
  FORMAT_VERSION,
  parseId,
  toJson,
  type Document,
  type Node,
} from "@layouthero/core";
import { exportHtml, exportReact } from "@layouthero/export";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { buildOutlineSceneNodes, collectOutlineShapes, pickOutlineStrokeHit } from "./outline.ts";
import type { CanvasBatch } from "./types.ts";

function makeNode(id: string, parent: string | null, children: string[], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: extra.kind ?? "rect",
    name: extra.name ?? id,
    parent_id: parent ? parseId(parent) : null,
    children: children.map((c) => parseId(c)),
    visible: extra.visible ?? true,
    locked: extra.locked ?? false,
    geometry: extra.geometry ?? { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: extra.paint ?? { kind: "solid", r: 60, g: 80, b: 200, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: extra.overrides ?? {},
    semantic_role: null,
  };
}

function makeOutlineDoc(): Document {
  const occluded = makeNode("occluded", null, [], {
    name: "Occluded Box",
    geometry: { x: 40, y: 40, width: 60, height: 40, rotation: 0 },
    paint: { kind: "solid", r: 220, g: 38, b: 38, a: 255 },
  });
  const hiddenLayer = makeNode("hidden-layer", null, [], {
    name: "Hidden Layer",
    visible: false,
    geometry: { x: 120, y: 40, width: 50, height: 40, rotation: 0 },
  });
  const hiddenParent = makeNode("hidden-parent", null, ["hidden-child"], {
    name: "Hidden Group",
    kind: "group",
    visible: false,
    geometry: { x: 10, y: 120, width: 80, height: 60, rotation: 0 },
  });
  const hiddenChild = makeNode("hidden-child", "hidden-parent", [], {
    name: "Visible Child Under Hidden",
    visible: true,
    geometry: { x: 20, y: 130, width: 40, height: 30, rotation: 0 },
  });
  const cover = makeNode("cover", null, [], {
    name: "Top Cover",
    geometry: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-outline"),
      project_id: parseId("proj-outline"),
      title: "Outline Mode",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [occluded, hiddenLayer, hiddenParent, hiddenChild, cover],
          ordered_root_ids: [occluded.id, hiddenLayer.id, hiddenParent.id, cover.id],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function fakeRenderer(): RustRenderer {
  const sceneFor = (doc: Document, width: number, height: number): RendererScene => {
    const page = doc.manifest.pages[0]!;
    return {
      revision: doc.manifest.revision,
      width,
      height,
      layoutContentHash: `outline-${doc.manifest.revision}`,
      nodes: page.nodes.map((node) => ({
        id: node.id.value,
        kind: node.kind,
        x: node.geometry.x,
        y: node.geometry.y,
        width: node.geometry.width,
        height: node.geometry.height,
        painted: node.visible,
      })),
      diagnostics: [],
      png: new Uint8Array(),
      rgba: new Uint8Array(width * height * 4),
    };
  };
  return {
    project: sceneFor,
    projectWire: () => {
      throw new Error("unused");
    },
    projectShapes: sceneFor,
    projectShapesWire: () => {
      throw new Error("unused");
    },
    hitTest: () => null,
    dispose: () => {},
  };
}

function mockViewRect(view: HTMLElement, width: number, height: number) {
  view.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      width,
      height,
      toJSON() {
        return {};
      },
    }) as DOMRect;
}

describe("ED15 outline view", () => {
  it("collects unfilled outlines excluding hidden layers/ancestors and hits occluded strokes", () => {
    const doc = makeOutlineDoc();
    const page = doc.manifest.pages[0]!;
    const sceneNodes = page.nodes.map((n) => ({
      id: n.id.value,
      kind: n.kind,
      x: n.geometry.x,
      y: n.geometry.y,
      width: n.geometry.width,
      height: n.geometry.height,
      painted: n.visible,
    }));

    const shapes = collectOutlineShapes(page, sceneNodes);
    expect(shapes.map((s) => s.id)).toEqual(["occluded", "cover"]);

    const outlineBoxes = buildOutlineSceneNodes(page, sceneNodes);
    expect(outlineBoxes.find((b) => b.id === "hidden-layer")?.painted).toBe(false);
    expect(outlineBoxes.find((b) => b.id === "hidden-child")?.painted).toBe(false);
    expect(outlineBoxes.find((b) => b.id === "occluded")?.painted).toBe(true);

    // Stroke click on occluded border (x=40, y=60) inside cover's unfilled interior picks occluded!
    expect(pickOutlineStrokeHit(page, sceneNodes, 40, 60, 1)?.id).toBe("occluded");
    // Stroke click inside hidden layer edge (x=120, y=50) never hits hidden layer.
    expect(pickOutlineStrokeHit(page, sceneNodes, 120, 50, 1)).toBeNull();
  });

  it("selects an occluded layer in outline view, keeps selection when returning to full view, hides hidden layers, and never leaks into exports", async () => {
    const doc = makeOutlineDoc();
    const store = new DocumentStore({ document: doc });
    const beforeHtml = exportHtml(doc, { format: "html" });
    const beforeReact = exportReact(doc, { format: "react" });
    const beforeJson = toJson(doc);

    const Harness = () => {
      const [currentDoc, setCurrentDoc] = React.useState(() => store.getDocument());
      const [selection, setSelection] = React.useState<string[]>([]);
      const loadTestRenderer = React.useCallback(async () => fakeRenderer(), []);
      return (
        <CanvasViewport
          document={currentDoc}
          pageId="page-1"
          tool="select"
          onToolChange={() => {}}
          selection={selection}
          onSelectionChange={setSelection}
          initialCamera={{ x: 0, y: 0, zoom: 1 }}
          loadRenderer={loadTestRenderer}
          onCommand={(batch: CanvasBatch) => {
            const res = applyCanvasCommand(store, batch);
            if (res.ok) setCurrentDoc(store.getDocument());
            return res;
          }}
        />
      );
    };

    const rendered = render(<Harness />);
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    mockViewRect(view, 800, 500);

    // In full view, clicking (40, 60) selects covering layer on top ("cover").
    fireEvent.pointerDown(view, { button: 0, clientX: 40, clientY: 60, pointerId: 1 });
    fireEvent.pointerUp(view, { clientX: 40, clientY: 60, pointerId: 1 });
    expect(view.querySelector('[data-selection-id="cover"]')).not.toBeNull();

    // Enable outline view.
    fireEvent.click(screen.getByRole("button", { name: "Kontury" }));
    expect(screen.getByRole("button", { name: "Kontury" })).toHaveAttribute("aria-pressed", "true");
    expect(view.getAttribute("data-outline-mode")).toBe("on");
    const bitmap = rendered.container.querySelector("canvas.lh-canvas-bitmap") as HTMLCanvasElement;
    expect(bitmap.style.visibility).toBe("hidden");

    const outlineLayer = view.querySelector(".lh-canvas-outline-layer")!;
    expect(outlineLayer.querySelector('[data-outline-id="occluded"]')?.getAttribute("fill")).toBe("none");
    expect(outlineLayer.querySelector('[data-outline-id="cover"]')?.getAttribute("fill")).toBe("none");

    // Negative: hidden layers and children of hidden groups are never revealed or selectable.
    expect(outlineLayer.querySelector('[data-outline-id="hidden-layer"]')).toBeNull();
    expect(outlineLayer.querySelector('[data-outline-id="hidden-parent"]')).toBeNull();
    expect(outlineLayer.querySelector('[data-outline-id="hidden-child"]')).toBeNull();

    fireEvent.pointerDown(view, { button: 0, clientX: 120, clientY: 50, altKey: true, pointerId: 2 });
    fireEvent.pointerUp(view, { clientX: 120, clientY: 50, altKey: true, pointerId: 2 });
    expect(view.querySelector('[data-selection-id="hidden-layer"]')).toBeNull();

    // Click occluded layer wireframe border at (40, 60) -> selects "occluded"!
    fireEvent.pointerDown(view, { button: 0, clientX: 40, clientY: 60, pointerId: 3 });
    fireEvent.pointerUp(view, { clientX: 40, clientY: 60, pointerId: 3 });
    expect(view.querySelector('[data-selection-id="occluded"]')).not.toBeNull();

    // Exports remain byte-identical with zero outline leakage while outline mode is active.
    const activeDoc = store.getDocument();
    expect(store.getRevision()).toBe(1);
    expect(toJson(activeDoc)).toBe(beforeJson);
    expect(exportHtml(activeDoc, { format: "html" }).files).toEqual(beforeHtml.files);
    expect(exportReact(activeDoc, { format: "react" }).files).toEqual(beforeReact.files);

    // Return to full view (Shift+O shortcut or toggle): selection stays on occluded layer!
    view.focus();
    fireEvent.keyDown(view, { key: "O", shiftKey: true });
    expect(screen.getByRole("button", { name: "Kontury" })).toHaveAttribute("aria-pressed", "false");
    expect(view.getAttribute("data-outline-mode")).toBe("off");
    expect(bitmap.style.visibility).toBe("");
    expect(view.querySelector(".lh-canvas-outline-layer")).toBeNull();
    expect(view.querySelector('[data-selection-id="occluded"]')).not.toBeNull();
  });
});

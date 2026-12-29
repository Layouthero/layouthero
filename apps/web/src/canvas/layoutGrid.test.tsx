import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import * as React from "react";
import {
  DocumentStore,
  FORMAT_VERSION,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import { exportHtml, exportReact } from "@layouthero/export";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { computeFrameColumnTracks } from "./layoutGrid.ts";
import { updateNodeCommand } from "./nodeCommand.ts";
import type { CanvasBatch } from "./types.ts";

function makeFrameDoc(width = 1200): Document {
  const frame: Node = {
    id: parseId("frame-1"),
    kind: "frame",
    name: "Desktop Frame",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 10, y: 20, width, height: 600, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-grid-ui"),
      project_id: parseId("proj-grid-ui"),
      title: "Grid UI",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [frame],
          ordered_root_ids: [frame.id],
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
    // Assert layout_grids is stripped before Rust WASM projection.
    for (const node of page.nodes) {
      expect(node.layout_grids).toBeUndefined();
    }
    return {
      revision: doc.manifest.revision,
      width,
      height,
      layoutContentHash: `grid-${doc.manifest.revision}`,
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

describe("grids of a frame that became too small for them", () => {
  const wide = { id: parseId("c"), kind: "columns" as const, count: 4, margin: 16, gutter: 8, visible: true };
  const other = { ...wide, id: parseId("r"), count: 6 };

  /** 40 wide: neither grid fits any more. */
  function save(layout_grids: NonNullable<Node["layout_grids"]>) {
    const document = makeFrameDoc(40);
    document.manifest.pages[0]!.nodes[0]!.layout_grids = [wide, other];
    return updateNodeCommand({ document, pageId: "page-1", id: "frame-1", patch: { layout_grids } });
  }

  it("lets each of them be removed or hidden", () => {
    expect(save([other]).ok).toBe(true);
    expect(save([wide]).ok).toBe(true);
    expect(save([{ ...wide, visible: false }, other]).ok).toBe(true);
  });

  it("still refuses a grid that is new or gets numbers that do not fit", () => {
    expect(save([{ ...wide, count: 5 }, other]).ok).toBe(false);
    expect(save([wide, { ...other, gutter: 9 }]).ok).toBe(false);
    expect(save([wide, other, { ...wide, id: parseId("new") }]).ok).toBe(false);
    expect(save([{ ...wide, count: 2, margin: 0 }, other]).ok).toBe(true);
  });
});

describe("ED16 layout grids UI and exports", () => {
  it("computes exact 79 px column tracks on a 1200 px frame, rejects negative width before saving, and keeps exports clean", () => {
    const tracks = computeFrameColumnTracks(
      { x: 10, y: 20, width: 1200, height: 600 },
      { id: parseId("g1"), kind: "columns", count: 12, margin: 60, gutter: 12, visible: true },
    );
    expect(tracks).toHaveLength(12);
    expect(tracks[0]).toEqual({ index: 0, x: 70, y: 20, width: 79, height: 600 });
    expect(tracks[1]!.x).toBe(161);
    expect(tracks[11]!.x + tracks[11]!.width).toBe(1150);

    // Command validator rejects negative column width before building batch.
    const narrowDoc = makeFrameDoc(200);
    const badCmd = updateNodeCommand({
      document: narrowDoc,
      pageId: "page-1",
      id: "frame-1",
      patch: {
        layout_grids: [
          { id: parseId("g1"), kind: "columns", count: 12, margin: 60, gutter: 12, visible: true },
        ],
      },
    });
    expect(badCmd.ok).toBe(false);

    // Exports (HTML/CSS + React) remain byte-identical when layout_grids are attached.
    const doc = makeFrameDoc(1200);
    const htmlBefore = exportHtml(doc, { format: "html" });
    const reactBefore = exportReact(doc, { format: "react" });
    const store = new DocumentStore({ document: doc });
    const built = updateNodeCommand({
      document: store.getDocument(),
      pageId: "page-1",
      id: "frame-1",
      patch: {
        layout_grids: [
          { id: parseId("g1"), kind: "columns", count: 12, margin: 60, gutter: 12, visible: true },
        ],
      },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    expect(exportHtml(store.getDocument(), { format: "html" }).files).toEqual(htmlBefore.files);
    expect(exportReact(store.getDocument(), { format: "react" }).files).toEqual(reactBefore.files);
  });

  it("saves 1200 px 12-col/60-margin/12-gutter (79 px) grid, renders column guides, blocks negative width before saving, and undoes", async () => {
    const store = new DocumentStore({ document: makeFrameDoc(1200) });
    const onCommandSpy = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));

    const Harness = () => {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const loadTestRenderer = React.useCallback(async () => fakeRenderer(), []);
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              if (store.undo().ok) setDoc(store.getDocument());
            }}
          >
            Cofnij ED16
          </button>
          <CanvasViewport
            document={doc}
            pageId="page-1"
            tool="select"
            onToolChange={() => {}}
            selection={["frame-1"]}
            onSelectionChange={() => {}}
            initialCamera={{ x: 0, y: 0, zoom: 1 }}
            loadRenderer={loadTestRenderer}
            onCommand={(batch) => {
              const res = onCommandSpy(batch);
              if (res.ok) setDoc(store.getDocument());
              return res;
            }}
          />
          <InspectorPanel
            document={doc}
            pageId="page-1"
            selection={["frame-1"]}
            onCommand={(batch) => {
              const res = onCommandSpy(batch);
              if (res.ok) setDoc(store.getDocument());
              return res;
            }}
          />
        </div>
      );
    };

    const rendered = render(<Harness />);
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());

    const gridsSection = screen.getByRole("region", { name: "Siatki układu" });
    expect(within(gridsSection).getByTestId("layout-grid-column-preview")).toHaveTextContent("79 px / kol.");

    fireEvent.click(within(gridsSection).getByRole("button", { name: "Zapisz siatkę układu" }));
    expect(onCommandSpy).toHaveBeenCalledTimes(1);
    expect(within(gridsSection).getByText("Kolumna: 79 px")).toBeInTheDocument();
    // Named by its place, never by its id.
    expect(within(gridsSection).getByRole("button", { name: "Usuń siatkę 1" })).toBeInTheDocument();

    const overlayGrid = rendered.container.querySelector('[data-layout-grid-id="grid-1"]');
    expect(overlayGrid?.getAttribute("data-layout-grid-col-width")).toBe("79");
    expect(overlayGrid?.querySelectorAll("[data-layout-grid-col]")).toHaveLength(12);

    // Negative check before saving: huge margin -> negative column width -> alert shown, NO command sent!
    fireEvent.change(within(gridsSection).getByLabelText("Marginesy (px)"), {
      target: { value: "700" },
    });
    expect(within(gridsSection).getByTestId("layout-grid-column-preview")).toHaveTextContent(/Błąd: -/);
    fireEvent.click(within(gridsSection).getByRole("button", { name: "Zapisz siatkę układu" }));
    expect(within(gridsSection).getByRole("alert")).toHaveTextContent(/Szerokość kolumny wynosi -/);
    expect(onCommandSpy).toHaveBeenCalledTimes(1);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout_grids).toHaveLength(1);

    // Undo restores frame without layout grid and removes column overlays.
    fireEvent.click(screen.getByRole("button", { name: "Cofnij ED16" }));
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout_grids).toBeUndefined();
    expect(rendered.container.querySelector("[data-layout-grid-id]")).toBeNull();
  });
});

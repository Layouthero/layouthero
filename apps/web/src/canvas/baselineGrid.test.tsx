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
import { computeFrameBaselinePositions, evaluateBaselineFontStatus } from "./baselineGrid.ts";
import { updateNodeCommand } from "./nodeCommand.ts";
import type { CanvasBatch } from "./types.ts";

function makeBaselineUiDoc(): Document {
  const frame: Node = {
    id: parseId("frame-1"),
    kind: "frame",
    name: "Article Frame",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 800, height: 100, rotation: 0 },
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
      document_id: parseId("doc-baseline-ui"),
      project_id: parseId("proj-baseline-ui"),
      title: "Baseline UI",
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
    tokens: [
      {
        id: parseId("tok-inter"),
        name: "type.interBody",
        kind: { kind: "typography" },
        value: { font_family: "Inter", font_size: 16, line_height: 24, font_weight: 400 },
        alias: null,
      },
      {
        id: parseId("tok-missing-font"),
        name: "type.customSerif",
        kind: { kind: "typography" },
        value: { font_family: "MissingCustomSerif", font_size: 16, line_height: 24, font_weight: 400 },
        alias: null,
      },
    ],
    components: [],
  };
}

function fakeRenderer(): RustRenderer {
  const sceneFor = (doc: Document, width: number, height: number): RendererScene => {
    const page = doc.manifest.pages[0]!;
    // Assert baseline_grid is stripped before Rust WASM projection.
    for (const node of page.nodes) {
      expect(node.baseline_grid).toBeUndefined();
    }
    return {
      revision: doc.manifest.revision,
      width,
      height,
      layoutContentHash: `baseline-${doc.manifest.revision}`,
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

describe("ED17 baseline grids UI, zoom scaling, font fallback, and export isolation", () => {
  it("computes guide positions 4, 12, 20, flags missing fonts as fallback measurements, and keeps exports clean", () => {
    expect(computeFrameBaselinePositions(28, { offset: 4, step: 8 })).toEqual([4, 12, 20]);

    const doc = makeBaselineUiDoc();
    expect(
      evaluateBaselineFontStatus(doc, { typography_token_id: parseId("tok-inter") })
        .isFallbackMeasurement,
    ).toBe(false);

    const missingFont = evaluateBaselineFontStatus(doc, {
      typography_token_id: parseId("tok-missing-font"),
    });
    expect(missingFont.isFallbackMeasurement).toBe(true);
    expect(missingFont.reason).toMatch(/pomiar zastępczy/i);

    const missingToken = evaluateBaselineFontStatus(doc, {
      typography_token_id: parseId("tok-nonexistent"),
    });
    expect(missingToken.isFallbackMeasurement).toBe(true);
    expect(missingToken.reason).toMatch(/pomiar zastępczy/i);

    // Export HTML/CSS and React remain byte-identical when baseline_grid is attached.
    const htmlBefore = exportHtml(doc, { format: "html" });
    const reactBefore = exportReact(doc, { format: "react" });
    const store = new DocumentStore({ document: doc });
    const built = updateNodeCommand({
      document: store.getDocument(),
      pageId: "page-1",
      id: "frame-1",
      patch: {
        baseline_grid: {
          offset: 4,
          step: 8,
          visible: true,
          typography_token_id: parseId("tok-inter"),
        },
      },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    expect(exportHtml(store.getDocument(), { format: "html" }).files).toEqual(htmlBefore.files);
    expect(exportReact(store.getDocument(), { format: "react" }).files).toEqual(reactBefore.files);
  });

  it("renders baseline guides 4, 12, 20 after zoom change, marks missing font as fallback measurement, and supports undo", async () => {
    const store = new DocumentStore({ document: makeBaselineUiDoc() });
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
            Cofnij ED17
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

    const baselineSection = screen.getByRole("region", { name: "Siatka linii bazowych" });
    expect(within(baselineSection).getByTestId("baseline-grid-preview")).toHaveTextContent(
      "Prowadnice: 4, 12, 20, 28, 36, 44 px",
    );

    fireEvent.change(within(baselineSection).getByLabelText("Styl tekstu dla linii bazowych"), {
      target: { value: "tok-inter" },
    });
    fireEvent.click(within(baselineSection).getByRole("button", { name: "Zastosuj linie bazowe" }));
    expect(onCommandSpy).toHaveBeenCalledTimes(1);

    const gridBeforeZoom = rendered.container.querySelector('[data-baseline-grid-node="frame-1"]');
    expect(gridBeforeZoom?.getAttribute("data-baseline-fallback")).toBe("false");
    expect(gridBeforeZoom?.querySelector('[data-baseline-local-y="4"]')?.getAttribute("data-baseline-screen-y")).toBe("4");
    expect(gridBeforeZoom?.querySelector('[data-baseline-local-y="12"]')?.getAttribute("data-baseline-screen-y")).toBe("12");
    expect(gridBeforeZoom?.querySelector('[data-baseline-local-y="20"]')?.getAttribute("data-baseline-screen-y")).toBe("20");

    // Change zoom (Zoom in twice: 1 -> 1.25 -> 1.5) and confirm guides at 4, 12, 20 remain accurately scaled.
    fireEvent.click(screen.getByRole("button", { name: "Powiększ" }));
    fireEvent.click(screen.getByRole("button", { name: "Powiększ" }));

    const gridAfterZoom = rendered.container.querySelector('[data-baseline-grid-node="frame-1"]');
    expect(Number(gridAfterZoom?.getAttribute("data-baseline-zoom"))).toBeCloseTo(1.5, 5);
    const localYs = Array.from(
      gridAfterZoom?.querySelectorAll("[data-baseline-local-y]") ?? [],
    ).map((el) => el.getAttribute("data-baseline-local-y"));
    expect(localYs.slice(0, 3)).toEqual(["4", "12", "20"]);
    const screenY4 = Number(
      gridAfterZoom?.querySelector('[data-baseline-local-y="4"]')?.getAttribute("data-baseline-screen-y"),
    );
    const screenY12 = Number(
      gridAfterZoom?.querySelector('[data-baseline-local-y="12"]')?.getAttribute("data-baseline-screen-y"),
    );
    const screenY20 = Number(
      gridAfterZoom?.querySelector('[data-baseline-local-y="20"]')?.getAttribute("data-baseline-screen-y"),
    );
    expect(screenY12 - screenY4).toBeCloseTo(screenY20 - screenY12, 1);

    // Negative check: link a style referencing a missing/non-bundled font -> marked as "Fallback measurement".
    fireEvent.change(within(baselineSection).getByLabelText("Styl tekstu dla linii bazowych"), {
      target: { value: "tok-missing-font" },
    });
    fireEvent.click(within(baselineSection).getByRole("button", { name: "Zastosuj linie bazowe" }));
    expect(onCommandSpy).toHaveBeenCalledTimes(2);
    expect(within(baselineSection).getByTestId("baseline-fallback-indicator")).toHaveTextContent(
      /Pomiar zastępczy/i,
    );
    expect(
      rendered.container
        .querySelector('[data-baseline-grid-node="frame-1"]')
        ?.getAttribute("data-baseline-fallback"),
    ).toBe("true");
    expect(
      rendered.container.querySelectorAll(".lh-canvas-baseline-line--fallback").length,
    ).toBeGreaterThan(0);

    // Undo restores previous valid Inter-linked grid; second undo removes baseline grid.
    fireEvent.click(screen.getByRole("button", { name: "Cofnij ED17" }));
    expect(
      rendered.container
        .querySelector('[data-baseline-grid-node="frame-1"]')
        ?.getAttribute("data-baseline-fallback"),
    ).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Cofnij ED17" }));
    expect(rendered.container.querySelector('[data-baseline-grid-node="frame-1"]')).toBeNull();
  });
});

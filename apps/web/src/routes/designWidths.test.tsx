import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, type Document } from "@layouthero/core";
import type { RustRenderer, RendererScene } from "@layouthero/renderer";
import { Design, type DesignAssetPersistence } from "./Design.tsx";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas.ts";
import { setInstanceVariantCommand } from "../canvas/componentCommand.ts";

function fakeRenderer(): RustRenderer {
  const sceneFor = (doc: Document, width: number, height: number): RendererScene => {
    const page = doc.manifest.pages[0]!;
    return {
      revision: doc.manifest.revision,
      width,
      height,
      layoutContentHash: `pf21-${width}`,
      nodes: page.nodes.map((node) => ({
        id: node.id.value,
        kind: node.kind,
        x: node.geometry.x,
        y: node.geometry.y,
        width: node.geometry.width,
        height: node.geometry.height,
        painted: node.kind !== "image",
      })),
      diagnostics: [],
      png: new Uint8Array(0),
      rgba: new Uint8Array(width * height * 4),
    };
  };
  return {
    project: sceneFor,
    projectWire: (_wire, width, height) =>
      sceneFor(instantiateStarterKit("kit-saas"), width, height),
    projectShapes: sceneFor,
    projectShapesWire: (_wire, width, height) =>
      sceneFor(instantiateStarterKit("kit-saas"), width, height),
    hitTest: () => null,
    dispose: () => {},
  };
}

const emptyAssets: DesignAssetPersistence = {
  load: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
  save: async () => ({ ok: false, error: { code: "VALIDATION", message: "not used" } }),
  remove: async () => ({ ok: false, error: { code: "VALIDATION", message: "not used" } }),
};

describe("PF21 three widths after import", () => {
  it("switches 390/768/1440 preview by keyboard without changing the base revision", async () => {
    const initialDocument = instantiateStarterKit("kit-saas", "PF21 Widths");
    const pageId = initialDocument.manifest.pages[0]!.id.value;
    const store = new DocumentStore({ document: initialDocument });
    const baseRevision = store.getRevision();

    function Harness() {
      const [document, setDocument] = React.useState(store.getDocument());
      return (
        <Design
          document={document}
          pageId={pageId}
          loadRenderer={async () => fakeRenderer()}
          assetPersistence={emptyAssets}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
        />
      );
    }

    const view = render(<Harness />);
    const canvas = await screen.findByRole("application", { name: "Płótno projektu" });
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());

    for (const [key, width] of [
      ["2", "390"],
      ["3", "768"],
      ["4", "Ramki"],
    ] as const) {
      fireEvent.keyDown(canvas, { key });
      await waitFor(() =>
        expect(screen.getByRole("button", { name: width, exact: true })).toHaveAttribute(
          "aria-pressed",
          "true",
        ),
      );
      expect(store.getRevision()).toBe(baseRevision);
      expect(store.getDocument().manifest.revision).toBe(baseRevision);
    }

    // A preview of a variant change does not move the base revision either.
    const instance = store
      .getDocument()
      .manifest.pages[0]!
      .nodes.find((node) => node.kind === "instance")!;
    const built = setInstanceVariantCommand({
      document: store.getDocument(),
      pageId,
      instanceId: instance.id.value,
      variant: { tone: "secondary" },
    });
    expect(built.ok).toBe(true);
    if (built.ok) {
      const preview = previewCanvasCommand(store, built.batch);
      expect(preview.ok).toBe(true);
      if (preview.ok) expect(preview.value.base_revision).toBe(baseRevision);
    }
    expect(store.getRevision()).toBe(baseRevision);
    expect(
      store
        .getDocument()
        .manifest.pages[0]!
        .nodes.find((node) => node.id.value === instance.id.value)!.variant?.tone,
    ).toBe("primary");
    view.unmount();
  });
});

import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  DocumentStore,
  sanitizeSvg,
  sha256Hex,
  type Document,
} from "@layouthero/core";
import type { RustRenderer, RendererScene } from "@layouthero/renderer";
import { Design, type DesignAssetPersistence } from "./Design.tsx";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import type { CanvasBatch } from "../canvas/types.ts";
import type { LoadedAsset, ProjectAssetDraft } from "../storage/index.ts";

function fakeRenderer(): RustRenderer {
  const sceneFor = (doc: Document, width: number, height: number): RendererScene => {
    const page = doc.manifest.pages[0]!;
    return {
      revision: doc.manifest.revision,
      width,
      height,
      layoutContentHash: "pf20-test",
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

describe("PF20 render image assets in Design", () => {
  it("shows a missing-asset layer with a reattach action and saves the replacement asset", async () => {
    const initialDocument = instantiateStarterKit("kit-saas", "PF20 Missing");
    const pageId = initialDocument.manifest.pages[0]!.id.value;
    const imageNodeId = initialDocument.manifest.pages[0]!.nodes.find(
      (item) => item.kind === "image",
    )!.id.value;
    const store = new DocumentStore({ document: initialDocument });
    const savedDrafts: ProjectAssetDraft[] = [];
    const batches: CanvasBatch[] = [];
    const persistence: DesignAssetPersistence = {
      load: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
      save: async (draft): Promise<{ ok: true; value: LoadedAsset }> => {
        savedDrafts.push(draft);
        const digest = draft.sha256 ?? (await sha256Hex(draft.bytes));
        return {
          ok: true,
          value: {
            projectId: "proj-pf20",
            sha256: digest,
            mimeType: (draft.mimeType ?? "image/svg+xml") as LoadedAsset["mimeType"],
            byteSize: draft.bytes.byteLength,
            width: draft.width ?? null,
            height: draft.height ?? null,
            license: draft.license ?? null,
            source: draft.source ?? null,
            bytes: draft.bytes,
            createdAt: "2026-12-19T12:00:00.000Z",
            updatedAt: "2026-12-19T12:00:00.000Z",
          },
        };
      },
      remove: async () => ({ ok: true, value: { sha256: "x" } }),
    };

    function Harness() {
      const [document, setDocument] = React.useState(store.getDocument());
      return (
        <Design
          document={document}
          pageId={pageId}
          loadRenderer={async () => fakeRenderer()}
          assetPersistence={persistence}
          onCommand={(batch) => {
            batches.push(batch);
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
        />
      );
    }

    const view = render(<Harness />);
    const missing = await screen.findByRole("group", {
      name: /Brak zasobu dla warstwy Brand Logo/,
    });
    expect(missing).toHaveAttribute("data-missing-asset", "1ec0647eef89c8d27c72390f32c2966fd504c06ede55de04af68247f42ea05be");
    expect(missing).toHaveAttribute("data-node-id", imageNodeId);
    const button = screen.getByRole("button", { name: "Podepnij zasób" });
    expect(button).toBeInTheDocument();
    fireEvent.click(button);

    const replacement = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#123456"/><script>alert(1)</script></svg>`;
    const input = screen.getByLabelText("Plik zasobu do ponownego podpięcia", {
      selector: "input",
    });
    fireEvent.change(input, {
      target: {
        files: [new File([replacement], "replacement.svg", { type: "image/svg+xml" })],
      },
    });

    // M2-02.01: an active SVG is refused; nothing is saved or written.
    await waitFor(() => expect(screen.getAllByText(/Plik SVG odrzucony/).length).toBeGreaterThan(0));
    expect(savedDrafts).toHaveLength(0);
    expect(batches).toHaveLength(0);

    const safe = replacement.replace("<script>alert(1)</script>", "");
    fireEvent.click(screen.getByRole("button", { name: "Podepnij zasób" }));
    fireEvent.change(input, {
      target: { files: [new File([safe], "replacement.svg", { type: "image/svg+xml" })] },
    });
    const expectedSha = await sha256Hex(new TextEncoder().encode(sanitizeSvg(safe).svg ?? ""));
    await waitFor(() => {
      expect(savedDrafts).toHaveLength(1);
      expect(savedDrafts[0]!.sha256).toBe(expectedSha);
      expect(new TextDecoder().decode(savedDrafts[0]!.bytes)).not.toContain("<script");
      expect(
        batches.some((batch) =>
          batch.operations.some(
            (operation) =>
              operation.kind === "UpdateNode" &&
              operation.id.value === imageNodeId &&
              operation.patch.asset_ref === expectedSha,
          ),
        ),
      ).toBe(true);
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("group", { name: /Brak zasobu dla warstwy Brand Logo/ }),
      ).not.toBeInTheDocument();
    });
    const node = store
      .getDocument()
      .manifest.pages[0]!
      .nodes.find((item) => item.id.value === imageNodeId)!;
    expect(node.asset_ref).toBe(expectedSha);
    view.unmount();
  });
});

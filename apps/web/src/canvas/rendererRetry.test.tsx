// Forma stage 8: a failed renderer load shows a Polish message, a real retry and the developer
// text behind a disclosure. Retry loads a fresh renderer and the canvas paints.

import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DocumentStore, createOwnerActor, type Document } from "@layouthero/core";
import type { RustRenderer, RendererScene } from "@layouthero/renderer";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Design } from "../routes/Design";
import { instantiateStarterKit } from "../kits/starterKits";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas";
import { pl } from "../i18n/pl.ts";

function fakeRenderer(doc: Document, onDispose: () => void): RustRenderer {
  const sceneFor = (source: Document, width: number, height: number): RendererScene => ({
    revision: source.manifest.revision,
    width,
    height,
    layoutContentHash: `retry-${width}`,
    nodes: source.manifest.pages[0]!.nodes.map((node) => ({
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
  });
  return {
    project: sceneFor,
    projectWire: (_wire, width, height) => sceneFor(doc, width, height),
    projectShapes: sceneFor,
    projectShapesWire: (_wire, width, height) => sceneFor(doc, width, height),
    hitTest: () => null,
    dispose: onDispose,
  };
}

describe("renderer load failure (Forma stage 8)", () => {
  it("shows a Polish alert, keeps the developer text in a disclosure, and retry opens the renderer", async () => {
    const document = instantiateStarterKit("kit-saas", "Retry");
    const pageId = document.manifest.pages[0]!.id.value;
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-retry") });
    const project = {
      opened: { projectId: document.manifest.project_id.value, title: document.manifest.title },
      commands: store,
      session: {
        getNamedPoints: () => [],
        markDirty: () => undefined,
        save: async () => ({ ok: true }),
        listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
      },
    } as unknown as LocalProject;
    let calls = 0;
    let disposed = 0;
    const loadRenderer = async () => {
      calls += 1;
      if (calls === 1) throw new Error("Rust renderer WASM is unavailable (HTTP 404). Build lh-adapter.");
      return fakeRenderer(store.getDocument(), () => {
        disposed += 1;
      });
    };
    const Harness = () => {
      const [doc, setDoc] = React.useState(store.getDocument());
      return (
        <Design
          document={doc}
          pageId={pageId}
          loadRenderer={loadRenderer}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    };
    render(
      <LocalProjectContext.Provider value={project}>
        <MemoryRouter initialEntries={[`/p/p1/design/${pageId}`]}>
          <Routes>
            <Route path="/p/:projectId/design/:pageId" element={<Harness />} />
          </Routes>
        </MemoryRouter>
      </LocalProjectContext.Provider>,
    );

    const alert = await screen.findByTestId("renderer-failed");
    expect(alert).toHaveAttribute("role", "alert");
    // User text is Polish; the English developer message is only inside the closed disclosure.
    expect(within(alert).getByText(pl["viewport.rendererFailed"])).toBeInTheDocument();
    const details = alert.querySelector("details")!;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(within(alert).getByText(pl["state.technicalDetails"]).tagName).toBe("SUMMARY");
    expect(details.querySelector("pre")!.textContent).toContain("WASM is unavailable (HTTP 404)");
    const visibleHeadline = alert.querySelector(".lh-canvas-alert-text")!.textContent!;
    expect(visibleHeadline).not.toMatch(/WASM|lh-adapter/);
    expect(screen.queryByText("Płótno gotowe.")).toBeNull();

    fireEvent.click(within(alert).getByRole("button", { name: "Spróbuj ponownie" }));
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
    expect(screen.queryByTestId("renderer-failed")).toBeNull();
    expect(calls).toBe(2);
    expect(disposed).toBe(0);
  }, 20_000);
});

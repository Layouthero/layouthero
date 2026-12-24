// GO08 — first 15 minutes path honesty and automated stage flow (no hosted AI).

import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  DocumentStore,
  createOwnerActor,
  validateStrict,
  type Document,
} from "@layouthero/core";
import type { RustRenderer, RendererScene } from "@layouthero/renderer";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Design, type DesignAssetPersistence } from "../routes/Design";
import { Review } from "../routes/Review";
import { Deliver } from "../routes/Deliver";
import { instantiateStarterKit, starterKitAssetDrafts } from "../kits/starterKits";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas";
import { attemptWorkspaceAction } from "./attemptWorkspaceAction";
import {
  FIRST_FIFTEEN_STEPS,
  GO08_STARTER_KIT_ID,
  firstFifteenManualSteps,
  helpPointForStep,
  validateFirstFifteenHonesty,
} from "./firstFifteenMinutes";
import { findWorkspaceAction } from "./workspaceFeatureMap";

function makeProject(document: Document): LocalProject {
  const commands = new DocumentStore({
    document: structuredClone(document),
    defaultActor: createOwnerActor("owner-go08"),
  });
  return {
    opened: {
      projectId: document.manifest.project_id.value,
      title: document.manifest.title,
    } as LocalProject["opened"],
    commands,
    session: {
      getNamedPoints: () => [],
      markDirty: () => undefined,
      save: async () => ({ ok: true }),
      listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
    } as unknown as LocalProject["session"],
  };
}

function stageShell(path: string, project: LocalProject, children: React.ReactNode) {
  return (
    <LocalProjectContext.Provider value={project}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/p/:projectId/design/:pageId" element={children} />
          <Route path="/p/:projectId/review" element={children} />
          <Route path="/p/:projectId/deliver" element={children} />
        </Routes>
      </MemoryRouter>
    </LocalProjectContext.Provider>
  );
}

function fakeRenderer(doc: Document): RustRenderer {
  const sceneFor = (source: Document, width: number, height: number): RendererScene => {
    const page = source.manifest.pages[0]!;
    return {
      revision: source.manifest.revision,
      width,
      height,
      layoutContentHash: `go08-${width}`,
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
    projectWire: (_wire, width, height) => sceneFor(doc, width, height),
    projectShapes: sceneFor,
    projectShapesWire: (_wire, width, height) => sceneFor(doc, width, height),
    hitTest: () => null,
    registerAsset: () => ({ ok: true, width: 1, height: 1 }),
    registerAssetRgba: () => ({ ok: true, width: 1, height: 1 }),
    removeAsset: () => {},
    dispose: () => {},
  };
}

const kitAssets: DesignAssetPersistence = {
  load: async () => ({
    ok: true,
    value: { assets: starterKitAssetDrafts(GO08_STARTER_KIT_ID).map((asset) => ({ ...asset, byteSize: asset.bytes.byteLength, createdAt: "2026-12-22T12:00:00.000Z" })), rejected: [] },
  }),
  save: async () => ({ ok: false, error: { code: "VALIDATION", message: "not used" } }),
  remove: async () => ({ ok: false, error: { code: "VALIDATION", message: "not used" } }),
};

describe("GO08 first fifteen minutes", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("GO08 starter kit is valid Forma fixture", () => {
    const doc = instantiateStarterKit(GO08_STARTER_KIT_ID);
    expect(validateStrict(doc).ok).toBe(true);
    expect(doc.manifest.pages[0]!.nodes.some((n) => n.name === "Nagłówek")).toBe(true);
  });

  it("path uses only active workspace actions and defines help points", () => {
    expect(validateFirstFifteenHonesty()).toEqual([]);
    for (const step of FIRST_FIFTEEN_STEPS) {
      expect(helpPointForStep(step)).toBeDefined();
    }
  });

  it("Negative test: manual path omits hosted AI and still reaches export actions", () => {
    const manual = firstFifteenManualSteps();
    expect(manual.length).toBe(FIRST_FIFTEEN_STEPS.length);
    expect(manual.every((step) => !step.requiresHostedAi)).toBe(true);
    const aiPropose = findWorkspaceAction("review-ai-propose");
    expect(aiPropose?.rollout).toBe("experimental");
    expect(manual.some((step) => step.actionIds.includes("review-ai-propose"))).toBe(false);
    const exportStep = manual.find((step) => step.id === "local-export");
    expect(exportStep?.actionIds).toContain("deliver-generate-export");
    expect(attemptWorkspaceAction("deliver-generate-export").ok).toBe(true);
    expect(attemptWorkspaceAction("deliver-publish-hosted").ok).toBe(false);
  });

  it(
    "Acceptance: responsive preview widths do not change base revision",
    async () => {
    const initialDocument = instantiateStarterKit(GO08_STARTER_KIT_ID, "GO08 Harness");
    const pageId = initialDocument.manifest.pages[0]!.id.value;
    const store = new DocumentStore({ document: initialDocument });
    const baseRevision = store.getRevision();

    function Harness() {
      const [document, setDocument] = React.useState(store.getDocument());
      return (
        <Design
          document={document}
          pageId={pageId}
          loadRenderer={async () => fakeRenderer(store.getDocument())}
          assetPersistence={kitAssets}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
        />
      );
    }

    render(
      stageShell(`/p/proj-go08/design/${pageId}`, makeProject(initialDocument), <Harness />),
    );
    const canvas = await screen.findByRole("application", { name: "Płótno projektu" });
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
    for (const width of [320, 390, 768, 1440] as const) {
      fireEvent.click(screen.getByRole("button", { name: width === 1440 ? "Ramki" : String(width), exact: true }));
    }
    expect(store.getRevision()).toBe(baseRevision);
    expect(canvas).toBeInTheDocument();
  },
    20_000,
  );

  it("Acceptance: quality audit runs without cloud AI", async () => {
    const document = instantiateStarterKit(GO08_STARTER_KIT_ID, "GO08 Flow");
  const project = makeProject(document);

    render(stageShell("/p/proj-go08/review", project, <Review />));
    await screen.findByTestId("quality-summary");
    fireEvent.click(screen.getByTestId("quality-audit-run"));
    await waitFor(() => {
      expect(screen.getByTestId("quality-summary")).toBeInTheDocument();
    });
  });

  it("Acceptance: local export generates files", async () => {
    const document = instantiateStarterKit(GO08_STARTER_KIT_ID, "GO08 Flow");
    const project = makeProject(document);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:go08-test");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    render(stageShell("/p/proj-go08/deliver", project, <Deliver />));
    await waitFor(() => {
      expect(screen.getByTestId("deliver-status")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("deliver-generate-export"));
    await waitFor(() => {
      expect(screen.getByTestId("export-files")).toBeInTheDocument();
    });
  });
});
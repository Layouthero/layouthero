import { fromProjectMenu } from "../test/designBar.ts";
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, matchPath } from "react-router-dom";
import {
  DocumentStore,
  packArchive,
  type AssetManifest,
} from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext.ts";
import { ProjectDesign } from "./ProjectDesign.tsx";
import {
  createCheckpointRepository,
  createProjectSession,
  type IndexedDbCheckpointRepository,
  type ProjectStorageSession,
} from "../storage/index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "../storage/__tests__/mockIndexedDb.ts";
import { instantiateStarterKit, starterKitAssetDrafts } from "../kits/starterKits.ts";

function createRepo(env: MockIndexedDbEnvironment): IndexedDbCheckpointRepository {
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-rs07-design-ui",
    tabId: "tab-rs07-design",
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 19, 12, 0, tick++)),
  });
}

function TestHost({ repository }: { repository: IndexedDbCheckpointRepository }) {
  const location = useLocation();
  const projectId = matchPath("/p/:projectId/design/:pageId", location.pathname)?.params.projectId;
  const [project, setProject] = React.useState<LocalProject | null>(null);

  React.useEffect(() => {
    if (!projectId) return;
    let active = true;
    let session: ProjectStorageSession | null = null;
    setProject(null);
    void repository.open(projectId).then((opened) => {
      if (!active || !opened.ok) return;
      session = createProjectSession({
        repository,
        projectId,
        initialProject: opened.value,
        autosaveDebounceMs: null,
      });
      setProject({
        opened: opened.value,
        commands: new DocumentStore({
          document: opened.value.document,
          history: opened.value.history ?? undefined,
        }),
        session,
      });
    });
    return () => {
      active = false;
      session?.dispose();
    };
  }, [projectId, repository]);

  if (!project || project.opened.projectId !== projectId) {
    return <p role="status">Otwieranie projektu…</p>;
  }
  return (
    <LocalProjectContext.Provider value={project}>
      <Routes>
        <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
      </Routes>
    </LocalProjectContext.Provider>
  );
}

describe("Design .lhproj import persistence (RS07)", () => {
  it("imports into a new persisted project, navigates to it and shows the imported layers", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const target = await repo.createProject({ title: "Target blank" });
    expect(target.ok).toBe(true);
    if (!target.ok) return;
    const targetPageId = target.value.document.manifest.pages[0]!.id.value;

    const source = await repo.createProject({
      projectId: "proj-rs07-design-source",
      documentId: "doc-rs07-design-source",
      title: "RS07 Import",
      initialDocument: instantiateStarterKit("kit-saas", "RS07 Import"),
      initialAssets: starterKitAssetDrafts("kit-saas"),
    });
    expect(source.ok).toBe(true);
    if (!source.ok) return;
    const openedSource = await repo.open(source.value.projectId);
    const listed = await repo.listProjectAssets(source.value.projectId);
    expect(openedSource.ok && listed.ok).toBe(true);
    if (!openedSource.ok || !listed.ok) return;
    const assetBytes: Record<string, Uint8Array> = {};
    const manifest: AssetManifest = { assets: {} };
    for (const asset of listed.value.assets) {
      assetBytes[asset.sha256] = asset.bytes;
      manifest.assets[asset.sha256] = {
        sha256: asset.sha256,
        mime_type: asset.mimeType,
        byte_size: asset.byteSize,
        dimensions: { width: asset.width ?? 0, height: asset.height ?? 0 },
        license: asset.license ?? undefined,
        source: asset.source ?? undefined,
      };
    }
    const packed = await packArchive({
      document: openedSource.value.document,
      assets: assetBytes,
      manifest,
    });
    expect(packed.ok && packed.bytes).toBeTruthy();
    if (!packed.ok || !packed.bytes) return;
    const assetCount = listed.value.assets.length;
    await repo.deleteProject({
      projectId: source.value.projectId,
      expectedRevision: source.value.revision,
    });

    render(
      <MemoryRouter initialEntries={[`/p/${target.value.projectId}/design/${targetPageId}`]}>
        <TestHost repository={repo} />
      </MemoryRouter>,
    );
    await screen.findByRole("application", { name: "Płótno projektu" });
    fromProjectMenu("Importuj…");
    const input = screen.getByLabelText(/wybierz plik svg/i);
    fireEvent.change(input, {
      target: {
        files: [new File([packed.bytes], "rs07-design.lhproj", { type: "application/octet-stream" })],
      },
    });
    const confirm = await screen.findByRole("button", { name: /potwierdź import/i });
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(screen.getByText(`Zaimportowano .lhproj: RS07 Import (zasobów: ${assetCount})`)).toBeInTheDocument();
      expect(screen.getAllByRole("treeitem").length).toBeGreaterThan(0);
    });

    const projects = await repo.listProjects();
    expect(projects.ok).toBe(true);
    if (!projects.ok) return;
    expect(projects.value).toHaveLength(2);
    const importedSummary = projects.value.find(
      (summary) => summary.projectId !== target.value.projectId,
    );
    expect(importedSummary).toBeDefined();
    if (!importedSummary) return;
    expect(importedSummary.title).toBe("RS07 Import");

    const targetAfter = await repo.open(target.value.projectId);
    expect(targetAfter.ok).toBe(true);
    if (targetAfter.ok) {
      expect(targetAfter.value.document.manifest.revision).toBe(1);
      expect(targetAfter.value.document.manifest.title).toBe("Target blank");
    }
    const imported = await repo.open(importedSummary.projectId);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.value.document.manifest.pages[0]!.nodes.length).toBeGreaterThan(0);
    expect(imported.value.document.components.length).toBeGreaterThan(0);
    const importedAssets = await repo.listProjectAssets(importedSummary.projectId);
    expect(importedAssets.ok).toBe(true);
    if (importedAssets.ok) {
      expect(importedAssets.value.assets).toHaveLength(assetCount);
    }
  });
});

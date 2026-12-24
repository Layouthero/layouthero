import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import {
  packArchive,
  sha256Hex,
  type AssetManifest,
} from "@layouthero/core";
import {
  createCheckpointRepository,
  type IndexedDbCheckpointRepository,
} from "../storage/index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "../storage/__tests__/mockIndexedDb.ts";
import { instantiateStarterKit, starterKitAssetDrafts } from "../kits/starterKits.ts";
import { Projects } from "./Projects";

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/core/src/__fixtures__",
);

function readFixture(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(fixturesDir, name)));
}

function createRepo(env: MockIndexedDbEnvironment): IndexedDbCheckpointRepository {
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-rs07-projects-ui",
    tabId: "tab-rs07-ui",
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 19, 12, 0, tick++)),
  });
}

function renderProjects(repository: IndexedDbCheckpointRepository) {
  const router = createMemoryRouter(
    [
      { path: "/projects", element: <Projects repository={repository} /> },
      // D36: a clean import now opens the project in Design.
      { path: "/p/:projectId/design/:pageId", element: <output data-testid="design-landing">Design</output> },
    ],
    { initialEntries: ["/projects"] },
  );
  return render(<RouterProvider router={router} />);
}

async function buildArchive(repo: IndexedDbCheckpointRepository): Promise<{
  bytes: Uint8Array;
  assetBytes: Record<string, Uint8Array>;
}> {
  const created = await repo.createProject({
    projectId: "proj-rs07-ui-source",
    documentId: "doc-rs07-ui-source",
    title: "RS07 Roundtrip",
    initialDocument: instantiateStarterKit("kit-saas", "RS07 Roundtrip"),
    initialAssets: starterKitAssetDrafts("kit-saas"),
  });
  if (!created.ok) throw new Error(created.error.message);
  const listed = await repo.listProjectAssets(created.value.projectId);
  if (!listed.ok) throw new Error(listed.error.message);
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
    document: created.value.document,
    assets: assetBytes,
    manifest,
  });
  if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));
  const deleted = await repo.deleteProject({
    projectId: created.value.projectId,
    expectedRevision: created.value.revision,
  });
  if (!deleted.ok) throw new Error(deleted.error.message);
  return { bytes: packed.bytes, assetBytes };
}

describe("Projects route RS07 .lhproj import", () => {
  it("imports an archive after local data was cleared, keeps the project and asset hashes", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const archive = await buildArchive(repo);
    const view = renderProjects(repo);
    await waitFor(() => {
      expect(screen.getByText(/Nie masz jeszcze lokalnych projektów/i)).toBeInTheDocument();
    });

    const input = screen.getByLabelText("Plik archiwum .lhproj", { selector: "input" });
    const file = new File([archive.bytes], "rs07.lhproj", {
      type: "application/octet-stream",
    });
    fireEvent.change(input, { target: { files: [file] } });

    // D36: a clean import leaves the list and opens Design (it used to stay on the list with a notice).
    await waitFor(() => {
      expect(screen.getByTestId("design-landing")).toBeInTheDocument();
    });

    const projects = await repo.listProjects();
    expect(projects.ok).toBe(true);
    if (!projects.ok) return;
    expect(projects.value).toHaveLength(1);
    const importedId = projects.value[0]!.projectId;
    const opened = await repo.open(importedId);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.value.document.manifest.title).toBe("RS07 Roundtrip");
    expect(opened.value.document.manifest.pages[0]!.nodes.length).toBeGreaterThan(0);
    expect(opened.value.document.components.length).toBeGreaterThan(0);

    const assets = await repo.listProjectAssets(importedId);
    expect(assets.ok).toBe(true);
    if (!assets.ok) return;
    expect(assets.value.assets).toHaveLength(Object.keys(archive.assetBytes).length);
    for (const asset of assets.value.assets) {
      expect(asset.bytes).toEqual(archive.assetBytes[asset.sha256]);
      expect(await sha256Hex(asset.bytes)).toBe(asset.sha256);
    }
    view.unmount();
  });

  it("imports the oldest v0 fixture through the Projects route and shows the migrated project", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const view = renderProjects(repo);
    await waitFor(() => {
      expect(screen.getByText(/Nie masz jeszcze lokalnych projektów/i)).toBeInTheDocument();
    });
    const input = screen.getByLabelText("Plik archiwum .lhproj", { selector: "input" });
    const bytes = readFixture("archive-v0-doc-v0.lhproj");
    const file = new File([bytes], "archive-v0-doc-v0.lhproj", {
      type: "application/octet-stream",
    });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByTestId("project-title")).toHaveTextContent("RS08 Fixture");
    });
    expect(screen.getByTestId("projects-notice")).toHaveTextContent(
      /Zaimportowano projekt „RS08 Fixture” z archiwum \.lhproj/,
    );
    const projects = await repo.listProjects();
    expect(projects.ok).toBe(true);
    if (!projects.ok) return;
    expect(projects.value).toHaveLength(1);
    const opened = await repo.open(projects.value[0]!.projectId);
    expect(opened.ok).toBe(true);
    if (opened.ok) {
      expect(opened.value.document.manifest.format_version).toBe(1);
      expect(opened.value.document.manifest.revision).toBe(2);
      expect(opened.value.document.manifest.pages[0]!.nodes[0]!.asset_ref).toMatch(
        /^[0-9a-f]{64}$/,
      );
    }
    const assets = await repo.listProjectAssets(projects.value[0]!.projectId);
    expect(assets.ok).toBe(true);
    if (assets.ok) expect(assets.value.assets).toHaveLength(1);
    view.unmount();
  });

  it("refuses a newer-format archive with an update message and keeps the original file available", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const bytes = readFixture("archive-v2-doc-v2.lhproj");
    const snapshot = Buffer.from(bytes);
    const view = renderProjects(repo);
    await waitFor(() => {
      expect(screen.getByText(/Nie masz jeszcze lokalnych projektów/i)).toBeInTheDocument();
    });

    const originalCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const originalRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    let capturedBlob: Blob | null = null;
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: (blob: Blob) => {
        capturedBlob = blob;
        return "blob:rs09-preserved";
      },
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: () => undefined,
    });
    const clicks: HTMLAnchorElement[] = [];
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function () {
        clicks.push(this as HTMLAnchorElement);
      });

    try {
      const input = screen.getByLabelText("Plik archiwum .lhproj", { selector: "input" });
      const file = new File([bytes], "archive-v2-doc-v2.lhproj", {
        type: "application/octet-stream",
      });
      fireEvent.change(input, { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByRole("alert")).toHaveTextContent(/nowszej wersji LayoutHero/);
      });
      expect(screen.getByRole("alert")).toHaveTextContent(/Zaktualizuj aplikację/);
      expect(screen.getByRole("alert")).toHaveTextContent(/Oryginalny plik nie został zmieniony/);
      expect(screen.queryByTestId("project-card")).not.toBeInTheDocument();
      const keepButton = screen.getByRole("button", {
        name: /Zachowaj oryginalny plik \(archive-v2-doc-v2\.lhproj\)/,
      });
      fireEvent.click(keepButton);
      await waitFor(() => {
        expect(clicks.length).toBe(1);
      });
      expect(clicks[0]!.download).toBe("archive-v2-doc-v2.lhproj");
      expect(capturedBlob).not.toBeNull();
      expect(capturedBlob!.size).toBe(bytes.byteLength);
      const capturedBytes = new Uint8Array(await capturedBlob!.arrayBuffer());
      expect(Buffer.from(capturedBytes).equals(snapshot)).toBe(true);
      await waitFor(() => {
        expect(
          screen.queryByRole("button", { name: /Zachowaj oryginalny plik/ }),
        ).not.toBeInTheDocument();
      });

      const projects = await repo.listProjects();
      expect(projects.ok).toBe(true);
      if (projects.ok) expect(projects.value).toEqual([]);
      const trash = await repo.listTrash();
      expect(trash.ok).toBe(true);
      if (trash.ok) expect(trash.value).toEqual([]);
      expect(Buffer.from(readFixture("archive-v2-doc-v2.lhproj")).equals(snapshot)).toBe(true);
    } finally {
      clickSpy.mockRestore();
      if (originalCreate) Object.defineProperty(URL, "createObjectURL", originalCreate);
      else Reflect.deleteProperty(URL, "createObjectURL");
      if (originalRevoke) Object.defineProperty(URL, "revokeObjectURL", originalRevoke);
      else Reflect.deleteProperty(URL, "revokeObjectURL");
      view.unmount();
    }
  });

  it("shows an error and creates no project for an invalid archive", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const view = renderProjects(repo);
    await waitFor(() => {
      expect(screen.getByText(/Nie masz jeszcze lokalnych projektów/i)).toBeInTheDocument();
    });
    const input = screen.getByLabelText("Plik archiwum .lhproj", { selector: "input" });
    const broken = new File([new Uint8Array([1, 2, 3, 4])], "broken.lhproj", {
      type: "application/octet-stream",
    });
    fireEvent.change(input, { target: { files: [broken] } });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Nie otwarto pliku „broken.lhproj”: nie jest projektem LayoutHero albo jest uszkodzony. Twoje projekty są bez zmian.");
    });
    expect(screen.queryByTestId("project-card")).not.toBeInTheDocument();
    const projects = await repo.listProjects();
    expect(projects.ok).toBe(true);
    if (projects.ok) expect(projects.value).toEqual([]);
    view.unmount();
  });
});

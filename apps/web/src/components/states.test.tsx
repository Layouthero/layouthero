import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { packArchive, type AssetManifest } from "@layouthero/core";
import { StatePanel } from "./StatePanel.tsx";
import { ProjectNotFound, ProjectOpenFailed, ProjectOpening } from "./ProjectUnavailable.tsx";
import { StorageCompatibilityBanner, StorageEditingGate } from "./StorageCompatibilityBanner.tsx";
import { StatusBar } from "./StatusBar.tsx";
import { StorageCapabilityStore } from "../storage/storageCapabilityStore.ts";
import { createCheckpointRepository, type IndexedDbCheckpointRepository } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { instantiateStarterKit, starterKitAssetDrafts } from "../kits/starterKits.ts";
import { pl } from "../i18n/index.ts";

afterEach(() => cleanup());

function createRepo(env: MockIndexedDbEnvironment): IndexedDbCheckpointRepository {
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-forma7-states",
    tabId: "tab-forma7",
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 21, 12, 0, tick++)),
  });
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}|${JSON.stringify(location.state)}`}</output>;
}

function renderAt(element: React.ReactElement) {
  const router = createMemoryRouter(
    [
      { path: "/projects", element: <LocationProbe /> },
      { path: "/p/:projectId", element: <LocationProbe /> },
      { path: "/p/:projectId/design/:pageId", element: element },
    ],
    { initialEntries: ["/p/missing-id/design/x"] },
  );
  return { router, ...render(<RouterProvider router={router} />) };
}

describe("Forma stage 7: StatePanel", () => {
  it("names the section by its heading, hides the decorative mark and honours the live role", () => {
    render(
      <StatePanel kind="error" role="alert" title="Something went wrong" actions={<button type="button">Spróbuj</button>} testId="panel">
        <p>Przyczyna.</p>
      </StatePanel>,
    );
    const panel = screen.getByTestId("panel");
    expect(panel).toHaveAttribute("role", "alert");
    expect(screen.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeInTheDocument();
    expect(panel).toHaveAccessibleName("Something went wrong");
    expect(panel.querySelector(".lh-state__mark")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("button", { name: "Spróbuj" })).toBeInTheDocument();
  });

  it("is not a live region unless asked, and marks loading as busy", () => {
    render(<StatePanel kind="loading" headingLevel={2} title="Wczytuję" testId="busy" />);
    const panel = screen.getByTestId("busy");
    expect(panel).not.toHaveAttribute("role");
    expect(panel).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("heading", { level: 2, name: "Wczytuję" })).toBeInTheDocument();
  });
});

describe("Forma stage 7: project not found", () => {
  it("states what is wrong, shows the id and offers the way back and the two recovery loads", async () => {
    const env = new MockIndexedDbEnvironment();
    renderAt(<ProjectNotFound projectId="missing-id" repository={createRepo(env)} />);
    const panel = await screen.findByTestId("project-not-found");
    expect(panel).toHaveAttribute("role", "alert");
    expect(screen.getByRole("heading", { level: 1, name: pl["app.notFound.title"] })).toBeInTheDocument();
    expect(panel).toHaveTextContent("missing-id");
    expect(screen.getByRole("link", { name: pl["app.backToProjects"] })).toHaveAttribute("href", "/projects");
    expect(screen.getByRole("button", { name: pl["app.notFound.restoreCopy"] })).toBeEnabled();
    expect(screen.getByRole("button", { name: pl["app.notFound.importArchive"] })).toBeEnabled();
  });

  it("recovers a project from a .lhproj archive and opens it", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const created = await repo.createProject({
      projectId: "proj-forma7-source",
      documentId: "doc-forma7-source",
      title: "Odzyskany projekt",
      initialDocument: instantiateStarterKit("kit-saas", "Odzyskany projekt"),
      initialAssets: starterKitAssetDrafts("kit-saas"),
    });
    if (!created.ok) throw new Error(created.error.message);
    const listed = await repo.listProjectAssets(created.value.projectId);
    if (!listed.ok) throw new Error(listed.error.message);
    const assets: Record<string, Uint8Array> = {};
    const manifest: AssetManifest = { assets: {} };
    for (const asset of listed.value.assets) {
      assets[asset.sha256] = asset.bytes;
      manifest.assets[asset.sha256] = {
        sha256: asset.sha256,
        mime_type: asset.mimeType,
        byte_size: asset.byteSize,
        dimensions: { width: asset.width ?? 0, height: asset.height ?? 0 },
        license: asset.license ?? undefined,
        source: asset.source ?? undefined,
      };
    }
    const packed = await packArchive({ document: created.value.document, assets, manifest });
    if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));
    const deleted = await repo.deleteProject({ projectId: created.value.projectId, expectedRevision: created.value.revision });
    if (!deleted.ok) throw new Error(deleted.error.message);

    renderAt(<ProjectNotFound projectId="missing-id" repository={repo} />);
    const input = await screen.findByLabelText(pl["projects.archiveFileAria"], { selector: "input" });
    fireEvent.change(input, { target: { files: [new File([packed.bytes], "a.lhproj")] } });
    await waitFor(() => expect(screen.getByTestId("location").textContent).toMatch(/^\/p\/[^|]+\|/));
    const opened = await repo.listProjects();
    if (!opened.ok) throw new Error(opened.error.message);
    expect(opened.value.map((project) => project.title)).toContain("Odzyskany projekt");
  });

  it("restores a recovery copy and returns to the gallery with a notice", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const created = await repo.createProject({
      projectId: "proj-forma7-copy",
      documentId: "doc-forma7-copy",
      title: "Kopia odzyskiwania",
      initialDocument: instantiateStarterKit("kit-saas", "Kopia odzyskiwania"),
      initialAssets: starterKitAssetDrafts("kit-saas"),
    });
    if (!created.ok) throw new Error(created.error.message);
    const backup = await repo.exportBackup({ projectId: created.value.projectId });
    if (!backup.ok) throw new Error(backup.error.message);

    renderAt(<ProjectNotFound projectId="missing-id" repository={repo} />);
    const input = await screen.findByLabelText(pl["projects.recoveryFileAria"], { selector: "input" });
    fireEvent.change(input, { target: { files: [new File([backup.value.json], "kopia.json")] } });
    await waitFor(() => expect(screen.getByTestId("location").textContent).toContain("/projects"));
    expect(screen.getByTestId("location").textContent).toContain(pl["app.notFound.restored"]);
  });

  it("keeps the page and shows an alert when the file is not a recovery copy", async () => {
    const env = new MockIndexedDbEnvironment();
    renderAt(<ProjectNotFound projectId="missing-id" repository={createRepo(env)} />);
    const input = await screen.findByLabelText(pl["projects.recoveryFileAria"], { selector: "input" });
    fireEvent.change(input, { target: { files: [new File(["{ nie json"], "zly.json")] } });
    const alert = await screen.findByTestId("not-found-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(screen.getByTestId("project-not-found")).toBeInTheDocument();
  });
});

describe("Forma stage 7: open failed and opening", () => {
  it("offers a retry and the way back", () => {
    const retry = vi.fn();
    renderAt(<ProjectOpenFailed onRetry={retry} />);
    expect(screen.getByTestId("project-open-failed")).toHaveAttribute("role", "alert");
    fireEvent.click(screen.getByRole("button", { name: pl["app.openFailed.retry"] }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: pl["app.backToProjects"] })).toHaveAttribute("href", "/projects");
  });

  it("announces opening once, as a status", () => {
    renderAt(<ProjectOpening />);
    const panel = screen.getByTestId("project-opening");
    expect(panel).toHaveAttribute("role", "status");
    expect(panel).toHaveAttribute("aria-busy", "true");
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });
});

describe("Forma stage 7: storage gate has no duplicate live region", () => {
  async function blockedStore() {
    const store = new StorageCapabilityStore({
      probe: async () => ({
        checkedAt: "2026-12-21T00:00:00.000Z",
        indexedDb: "unavailable",
        persisted: null,
        durable: null,
        temporaryModeAvailable: true,
        warning: "storage.deniedMessage",
      }),
      isTemporaryMode: () => false,
      setTemporaryMode: () => {},
    });
    await store.start();
    return store;
  }

  it("blocked: the banner is the single alert, the gate panel explains and links back", async () => {
    const store = await blockedStore();
    renderAt(
      <>
        <StorageCompatibilityBanner store={store} reload={() => {}} />
        <StorageEditingGate store={store} />
      </>,
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByTestId("storage-unavailable")).toBeInTheDocument();
    const panel = screen.getByTestId("storage-edit-blocked");
    expect(panel).not.toHaveAttribute("role");
    expect(screen.getByRole("heading", { level: 1, name: pl["storage.gate.blockedTitle"] })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: pl["app.backToProjects"] })).toHaveAttribute("href", "/projects");
    expect(screen.getAllByRole("button", { name: pl["storage.enableTemporary"] })).toHaveLength(1);
  });

  it("pending: one status (the banner), the gate panel is only busy", async () => {
    const store = new StorageCapabilityStore({ probe: () => new Promise(() => {}), isTemporaryMode: () => false });
    void store.start();
    renderAt(
      <>
        <StorageCompatibilityBanner store={store} />
        <StorageEditingGate store={store} />
      </>,
    );
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByTestId("storage-edit-pending")).toHaveAttribute("aria-busy", "true");
  });
});

describe("Forma stage 7: offline indicator", () => {
  it("appears with text when the browser goes offline and disappears when it returns", async () => {
    const onLine = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
    const router = createMemoryRouter([{ path: "/projects", element: <StatusBar slotRef={() => {}} /> }], { initialEntries: ["/projects"] });
    render(<RouterProvider router={router} />);
    expect(screen.queryByTestId("offline-indicator")).toBeNull();
    onLine.mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
    const indicator = await screen.findByTestId("offline-indicator");
    expect(indicator).toHaveTextContent(pl["statusbar.offline"]);
    expect(indicator).toHaveAttribute("role", "status");
    onLine.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await waitFor(() => expect(screen.queryByTestId("offline-indicator")).toBeNull());
    onLine.mockRestore();
  });
});

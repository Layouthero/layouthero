import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { StorageCompatibilityBanner } from "./StorageCompatibilityBanner.tsx";
import { LocalProjectContext, type LocalProject } from "./LocalProjectContext.ts";
import { pl } from "../i18n/index.ts";
import { STORAGE_DURABILITY_WARNING } from "../storage/compatibility.ts";
import { StorageCapabilityStore } from "../storage/storageCapabilityStore.ts";
import { downloadLhproj } from "../editor/lhprojDownload.ts";
import * as exportBundle from "../export/exportBundle.ts";

async function durabilityStore(): Promise<StorageCapabilityStore> {
  const store = new StorageCapabilityStore({
    probe: async () => ({
      checkedAt: "2026-12-20T00:00:00.000Z",
      indexedDb: "available",
      persisted: false,
      durable: false,
      temporaryModeAvailable: true,
      warning: STORAGE_DURABILITY_WARNING,
    }),
    isTemporaryMode: () => false,
    setTemporaryMode: () => {},
  });
  await store.start();
  return store;
}

const fakeDocument = { manifest: { title: "Demo" } };
const fakeProject = {
  opened: { projectId: "p1" },
  commands: { getDocument: () => fakeDocument, getSnapshot: () => fakeDocument },
  session: {},
} as unknown as LocalProject;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Forma stage 2 storage notice: .lhproj export", () => {
  it("offers the export action only when a project is open", async () => {
    const store = await durabilityStore();
    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <StorageCompatibilityBanner store={store} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId("storage-export-lhproj")).toBeNull();
    cleanup();
    render(
      <MemoryRouter initialEntries={["/p/p1/design/x"]}>
        <LocalProjectContext.Provider value={fakeProject}>
          <StorageCompatibilityBanner store={store} />
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: pl["storage.notice.exportLhproj"] })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: pl["storage.notice.downloadRecovery"] })).toBeInTheDocument();
  });

  it("packs through the Deliver export path and downloads the archive entry", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const build = vi.spyOn(exportBundle, "buildExportBundle").mockResolvedValue({
      ok: true,
      value: {
        files: [{ path: "Demo.lhproj", kind: "lhproj", mimeType: "application/octet-stream", size: 3, bytes }],
        diagnostics: [],
      },
    } as unknown as Awaited<ReturnType<typeof exportBundle.buildExportBundle>>);
    const create = vi.fn(() => "blob:x");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    expect(await downloadLhproj(fakeProject)).toBe(true);
    expect(build).toHaveBeenCalledWith(fakeDocument, fakeProject.session);
    expect(create).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("reports a failed export with an alert", async () => {
    vi.spyOn(exportBundle, "buildExportBundle").mockResolvedValue({ ok: false, error: "boom" });
    const store = await durabilityStore();
    render(
      <MemoryRouter initialEntries={["/p/p1/design/x"]}>
        <LocalProjectContext.Provider value={fakeProject}>
          <StorageCompatibilityBanner store={store} />
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId("storage-export-lhproj"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(pl["storage.notice.exportFailed"]));
  });
});

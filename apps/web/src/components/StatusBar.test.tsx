import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { StorageCompatibilityBanner } from "./StorageCompatibilityBanner.tsx";
import { Shell } from "./Shell.tsx";
import { pl } from "../i18n/index.ts";
import { STORAGE_DURABILITY_WARNING } from "../storage/compatibility.ts";
import { offerProjectCopies } from "../projects/projectCopies.ts";
import { StorageCapabilityStore } from "../storage/storageCapabilityStore.ts";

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

describe("Forma stage 1 shell", () => {
  it("shows the durability warning as a dismissible, non-page-wide notice with the recovery action", async () => {
    const store = await durabilityStore();
    // The project list offers its copies while it is open.
    const download = vi.fn();
    const withdraw = offerProjectCopies({ projects: [{ id: "p1", title: "Sklep" }], download });
    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <StorageCompatibilityBanner store={store} />
      </MemoryRouter>,
    );
    const notice = screen.getByTestId("storage-warning");
    expect(notice).toHaveTextContent(pl[STORAGE_DURABILITY_WARNING]);
    expect(notice).not.toHaveClass("lh-projects-banner");
    // On the list itself a link to the list would lead nowhere: the notice hands out the copy.
    expect(screen.queryByRole("link", { name: pl["storage.notice.openProjects"] })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: pl["storage.notice.downloadRecovery"] }));
    expect(download).toHaveBeenCalledWith("p1");
    cleanup();
    // With more projects the button opens their names.
    withdraw();
    const withdrawBoth = offerProjectCopies({ projects: [{ id: "p1", title: "Sklep" }, { id: "p2", title: "Blog" }], download });
    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <StorageCompatibilityBanner store={store} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: `${pl["storage.notice.downloadRecovery"]}…` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Blog" }));
    expect(download).toHaveBeenLastCalledWith("p2");
    cleanup();
    withdrawBoth();
    render(
      <MemoryRouter initialEntries={["/settings/preferences"]}>
        <StorageCompatibilityBanner store={store} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: pl["storage.notice.openProjects"] })).toHaveAttribute("href", "/projects");
    fireEvent.click(screen.getByRole("button", { name: pl["storage.notice.dismiss"] }));
    expect(screen.queryByTestId("storage-warning")).toBeNull();
    cleanup();
    // dismissal is remembered for this store and warning
    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <StorageCompatibilityBanner store={store} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId("storage-warning")).toBeNull();
  });

  it("offers stage links only inside a project", () => {
    const shell = (path: string, project: { id?: string; name: string; branch: string; unavailable?: boolean }) => {
      cleanup();
      render(
        <MemoryRouter initialEntries={[path]}>
          <Shell project={project} theme="light" onThemeToggle={() => {}}>
            <h1>Test</h1>
          </Shell>
        </MemoryRouter>,
      );
      return screen.queryByRole("navigation", { name: pl["nav.stagesAria"] });
    };
    const none = { name: "", branch: "main" };
    for (const path of ["/projects", "/projects/new", "/settings/preferences", "/settings/connections", "/starter-materials", "/product"]) {
      expect(shell(path, none), path).toBeNull();
    }
    expect(shell("/p/p1/plan", { id: "p1", name: "Sklep", branch: "main" })).not.toBeNull();
    expect(screen.getByRole("link", { name: pl["nav.stage.design"] })).toHaveAttribute("href", "/p/p1/design/overview");
    expect(shell("/p/p1/plan", { ...none, unavailable: true }), "a project that did not open").toBeNull();
  });

  it("renders a status bar landmark in the shell, with no save text when no project is open", () => {
    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <Shell project={{ name: "Project", branch: "main" }} theme="light" onThemeToggle={() => {}}>
          <h1>Projekty</h1>
        </Shell>
      </MemoryRouter>,
    );
    const bar = screen.getByRole("contentinfo", { name: pl["statusbar.aria"] });
    expect(bar).toHaveAttribute("data-testid", "status-bar");
    expect(bar).toHaveTextContent("");
  });

});

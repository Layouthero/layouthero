// Forma stage 7: the new state screens pass the same DOM accessibility scan as the release screens.
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Shell } from "../components/Shell.tsx";
import { ProjectNotFound, ProjectOpenFailed, ProjectOpening } from "../components/ProjectUnavailable.tsx";
import { StorageCompatibilityBanner, StorageEditingGate } from "../components/StorageCompatibilityBanner.tsx";
import { ViewErrorBoundary } from "../components/ViewErrorBoundary.tsx";
import { StorageCapabilityStore } from "../storage/storageCapabilityStore.ts";
import { createCheckpointRepository } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { scanDomAccessibility } from "./scanner.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const project = { name: "Projekt", branch: "main" };
const shell = (children: React.ReactNode, route = "/p/x/design/y", notices?: React.ReactNode) => (
  <MemoryRouter initialEntries={[route]}>
    <Shell project={project} theme="light" onThemeToggle={() => {}} notices={notices}>
      {children}
    </Shell>
  </MemoryRouter>
);

describe("Forma stage 7 state screens: DOM accessibility scan", () => {
  it("project not found, open failed and opening have no findings", () => {
    const env = new MockIndexedDbEnvironment();
    const repository = createCheckpointRepository({
      dbName: "layouthero-forma7-scan",
      tabId: "tab-scan",
      indexedDB: env.factory,
      broadcastChannelFactory: createMockBroadcastChannelBus(),
    });
    for (const [label, node] of [
      ["ProjectNotFound", <ProjectNotFound key="a" projectId="abc" repository={repository} />],
      ["ProjectOpenFailed", <ProjectOpenFailed key="b" onRetry={() => {}} />],
      ["ProjectOpening", <ProjectOpening key="c" />],
    ] as const) {
      const { container } = render(shell(node));
      expect(scanDomAccessibility(container, label).findings, label).toEqual([]);
      cleanup();
    }
  });

  it("blocked editing (banner + panel) has no findings and exactly one alert", async () => {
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
    });
    await store.start();
    const { container } = render(
      shell(<StorageEditingGate store={store} />, "/p/x/plan", <StorageCompatibilityBanner store={store} />),
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(scanDomAccessibility(container, "StorageBlocked").findings).toEqual([]);
  });

  it("view error state has no findings", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    function Boom(): React.ReactElement {
      throw new Error("the view failed");
    }
    // a panel boundary lives inside a route that owns the h1 (Design)
    const { container } = render(
      shell(
        <>
          <h1>Design</h1>
          <ViewErrorBoundary scope="panel" label="Warstwy" onDownloadRecovery={async () => true}>
            <Boom />
          </ViewErrorBoundary>
        </>,
      ),
    );
    expect(scanDomAccessibility(container, "ViewError").findings).toEqual([]);
  });
});

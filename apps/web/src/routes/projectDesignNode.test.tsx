import * as React from "react";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, matchPath, useLocation } from "react-router-dom";
import { DocumentStore } from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { ProjectDesign } from "./ProjectDesign";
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
import { instantiateStarterKit } from "../kits/starterKits.ts";

function createRepo(env: MockIndexedDbEnvironment): IndexedDbCheckpointRepository {
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-review-jump-design",
    tabId: "tab-review-jump",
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

describe("ProjectDesign node deep link (M4-01.03)", () => {
  it("selects the node from ?node= so the inspector and layer tree reflect the Review finding", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const created = await repo.createProject({
      projectId: "proj-review-jump",
      title: "Review jump",
      initialDocument: instantiateStarterKit("kit-saas", "Review jump"),
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const page = created.value.document.manifest.pages[0]!;
    const target = page.nodes.find((node) => node.parent_id === null)!;

    render(
      <MemoryRouter
        initialEntries={[`/p/${created.value.projectId}/design/${page.id.value}?node=${target.id.value}`]}
      >
        <TestHost repository={repo} />
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(screen.getByText(`Zaznaczono ${target.name} (ramka).`)).toBeInTheDocument(),
    );
    const treeitem = screen.getByRole("treeitem", {
      name: new RegExp(`${target.name}, ramka`),
    });
    expect(treeitem).toHaveAttribute("data-node-id", target.id.value);
    expect(treeitem).toHaveAttribute("aria-selected", "true");
  });
});

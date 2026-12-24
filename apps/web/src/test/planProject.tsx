// Test kit for the Plan route (D21): a real project session over the in-memory IndexedDB mock,
// so the brief is stored in the project exactly as in the app.

import { expect } from "vitest";
import { render, screen, waitFor, type RenderResult } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DocumentStore } from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Plan } from "../routes/Plan";
import {
  createCheckpointRepository,
  createProjectSession,
  type IndexedDbCheckpointRepository,
  type ProjectStorageSession,
} from "../storage/index";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb";

export interface PlanTestProject {
  projectId: string;
  project: LocalProject;
  session: ProjectStorageSession;
}

export interface PlanTestKit {
  env: MockIndexedDbEnvironment;
  repository: IndexedDbCheckpointRepository;
  /** Create (once per id) the project, optionally seeding its stored brief, and return it. */
  project(projectId: string, options?: { title?: string; storedBrief?: unknown }): Promise<PlanTestProject>;
  /** Render the Plan route for a project and wait until its brief is loaded. */
  render(
    projectId: string,
    options?: { title?: string; storedBrief?: unknown; waitForLoad?: boolean },
  ): Promise<RenderResult>;
  /** Session of a project created through this kit. */
  session(projectId: string): ProjectStorageSession;
  dispose(): Promise<void>;
}

export function createPlanTestKit(dbName = "layouthero-plan-test"): PlanTestKit {
  const env = new MockIndexedDbEnvironment();
  let tick = 0;
  const repository = createCheckpointRepository({
    dbName,
    tabId: "tab-plan-test",
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 20, 12, 0, tick++)),
  });
  const projects = new Map<string, PlanTestProject>();
  const sessions: ProjectStorageSession[] = [];

  const kit: PlanTestKit = {
    env,
    repository,
    async project(projectId, options = {}) {
      const existing = projects.get(projectId);
      if (existing) return existing;
      const created = await repository.createProject({
        projectId,
        documentId: `doc-${projectId}`,
        title: options.title ?? "Projekt",
      });
      if (!created.ok) throw new Error(created.error.message);
      if (options.storedBrief !== undefined) {
        const put = await repository.putProjectBrief({ projectId, brief: options.storedBrief });
        if (!put.ok) throw new Error(put.error.message);
      }
      const session = createProjectSession({
        repository,
        projectId,
        initialProject: created.value,
        autosaveDebounceMs: 0,
      });
      sessions.push(session);
      const entry: PlanTestProject = {
        projectId,
        session,
        project: {
          opened: created.value,
          commands: new DocumentStore({ document: created.value.document }),
          session,
        },
      };
      projects.set(projectId, entry);
      return entry;
    },
    async render(projectId, options = {}) {
      const entry = await kit.project(projectId, options);
      const view = render(
        <LocalProjectContext.Provider value={entry.project}>
          <MemoryRouter initialEntries={[`/p/${projectId}/plan`]}>
            <Routes>
              <Route path="/p/:projectId/plan" element={<Plan />} />
            </Routes>
          </MemoryRouter>
        </LocalProjectContext.Provider>,
      );
      if (options.waitForLoad !== false) {
        await waitFor(() => expect(screen.queryByTestId("brief-loading")).not.toBeInTheDocument());
      }
      return view;
    },
    session(projectId) {
      const entry = projects.get(projectId);
      if (!entry) throw new Error(`Unknown test project ${projectId}`);
      return entry.session;
    },
    async dispose() {
      for (const session of sessions) session.dispose();
      sessions.length = 0;
      projects.clear();
      await repository.close();
    },
  };
  return kit;
}

/** Wait for in-flight brief writes (they are queued after each committed edit). */
export async function waitForStoredBrief(
  repository: IndexedDbCheckpointRepository,
  projectId: string,
  predicate: (brief: unknown) => boolean,
): Promise<unknown> {
  return waitFor(async () => {
    const stored = await repository.getProjectBrief(projectId);
    if (!stored.ok || stored.value === null || !predicate(stored.value.brief)) throw new Error("the brief is not stored yet");
    return stored.value.brief;
  });
}


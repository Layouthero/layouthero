// GO20 — moderation is named in one line as not available (no community backend).
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  DocumentStore,
  createStarterBrief,
  validateStrict,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { CommunityPublishCard } from "../routes/CommunityPublishCard";
import type { LoadedProject, ProjectStorageSession } from "../storage/index";

afterEach(() => cleanup());

function makeDocument(): Document {
  const root: Node = {
    id: parseId("root"),
    kind: "frame",
    name: "root",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: { kind: "solid", r: 200, g: 200, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-ui-go20"),
      project_id: parseId("proj-ui-go20"),
      title: "GO20 UI",
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [{ id: parseId("page-1"), name: "Page", nodes: [root], ordered_root_ids: [parseId("root")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function mockProject(): LocalProject {
  const validated = validateStrict(makeDocument());
  if (!validated.ok) throw new Error(validated.error.message);
  const store = new DocumentStore({ document: validated.value });
  const opened = {
    projectId: "proj-ui-go20",
    title: "GO20 UI",
    documentId: "doc-ui-go20",
    brief: createStarterBrief("GO20"),
  } as LoadedProject;
  const session = { projectId: opened.projectId, revision: 1 } as ProjectStorageSession;
  return { opened, commands: store, session };
}

describe("GO20 moderation card (no community backend)", () => {
  it("shows an honest unavailable state and drives no fixture moderation scenario", () => {
    const project = mockProject();
    render(
      <LocalProjectContext.Provider value={project}>
        <CommunityPublishCard project={project} />
      </LocalProjectContext.Provider>,
    );
    expect(screen.getByTestId("community-unavailable")).toHaveTextContent(
      "Publikowanie i moderacja w społeczności wymagają usługi online, która nie jest jeszcze dostępna",
    );
    expect(screen.queryByTestId("moderation-takedown")).not.toBeInTheDocument();
    expect(screen.queryByTestId("moderation-appeal")).not.toBeInTheDocument();
    expect(screen.queryByTestId("moderation-index")).not.toBeInTheDocument();
  });

  it("preparing a local check does not create a fake moderation case", async () => {
    const project = mockProject();
    render(
      <LocalProjectContext.Provider value={project}>
        <CommunityPublishCard project={project} />
      </LocalProjectContext.Provider>,
    );
    fireEvent.click(screen.getByTestId("community-rights-confirm"));
    fireEvent.click(screen.getByTestId("community-prepare"));
    await waitFor(() => expect(screen.getByTestId("community-ready")).toBeInTheDocument());
    expect(screen.queryByTestId("moderation-takedown")).not.toBeInTheDocument();
    expect(screen.getByTestId("community-unavailable")).toBeInTheDocument();
  });
});

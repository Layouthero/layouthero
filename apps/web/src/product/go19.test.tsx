// GO19 — Deliver community publication UI (Testing Library).
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
    geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-ui-go19"),
      project_id: parseId("proj-ui-go19"),
      title: "GO19 UI",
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
    projectId: "proj-ui-go19",
    title: "GO19 UI",
    documentId: "doc-ui-go19",
    brief: createStarterBrief("GO19"),
  } as LoadedProject;
  const session = {
    projectId: opened.projectId,
    revision: 1,
  } as ProjectStorageSession;
  return { opened, commands: store, session };
}

function renderCards() {
  const project = mockProject();
  return render(
    <LocalProjectContext.Provider value={project}>
      <CommunityPublishCard project={project} />
    </LocalProjectContext.Provider>,
  );
}

describe("GO19 community publication UI", () => {
  it("blocks prepare until rights are confirmed", async () => {
    renderCards();
    fireEvent.click(screen.getByTestId("community-prepare"));
    expect(await screen.findByTestId("community-blocked")).toHaveTextContent(/Potwierdź prawa/);
  });

  it("states honestly that community publishing needs an online service that does not exist yet", () => {
    renderCards();
    expect(screen.getByTestId("community-unavailable")).toHaveTextContent(
      "Publikowanie i moderacja w społeczności wymagają usługi online, która nie jest jeszcze dostępna",
    );
    // The line that is seen first names what works, not what is missing.
    expect(screen.getByTestId("community").querySelector("summary")).toHaveTextContent(/^Sprawdź licencję i prawa do grafik$/);
  });

  it("Acceptance: local check runs on the real document, shows comparison and no staged upload/comment rows", async () => {
    renderCards();
    fireEvent.click(screen.getByTestId("community-rights-confirm"));
    fireEvent.click(screen.getByTestId("community-prepare"));
    const ready = await screen.findByTestId("community-ready");
    expect(ready.textContent).toContain("Porównanie paczek");
    expect(ready.textContent).toContain("zgodne");
    expect(ready.textContent).toContain("fmt1-rev1");
    expect(ready.textContent).not.toContain("Usunięte komentarze prywatne");
    expect(ready.textContent).not.toContain("Upload");
  });

  it("refuses to run the local check when the document uses assets whose rights cannot be verified", async () => {
    const project = mockProject();
    const document = project.commands.getDocument();
    const withAsset = {
      ...document,
      manifest: {
        ...document.manifest,
        pages: document.manifest.pages.map((page) => ({
          ...page,
          nodes: page.nodes.map((n) => ({ ...n, asset_ref: "a".repeat(64) as never })),
        })),
      },
    };
    const stub = { ...project, commands: { getDocument: () => withAsset, getSnapshot: () => withAsset } as never };
    render(<CommunityPublishCard project={stub} />);
    fireEvent.click(screen.getByTestId("community-rights-confirm"));
    fireEvent.click(screen.getByTestId("community-prepare"));
    expect(await screen.findByTestId("community-blocked")).toHaveTextContent(/nie potrafi zweryfikować/);
    expect(screen.queryByTestId("community-ready")).not.toBeInTheDocument();
  });

  it("Negative test: incompatible license shows block reason", async () => {
    renderCards();
    fireEvent.change(screen.getByTestId("community-license"), { target: { value: "GPL-2.0-only" } });
    fireEvent.click(screen.getByTestId("community-rights-confirm"));
    fireEvent.click(screen.getByTestId("community-prepare"));
    const alert = await screen.findByTestId("community-blocked");
    expect(alert.textContent).toMatch(/PROJECT_LICENSE_UNRESOLVED|license not on distribution/);
  });
});
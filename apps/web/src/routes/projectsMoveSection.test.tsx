// Stage 3 / ED19: moving a section to another project from the project list (jsdom + mock IndexedDB).
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { FORMAT_VERSION, parseId, sha256Hex, type Document, type Node } from "@layouthero/core";
import { createCheckpointRepository, type IndexedDbCheckpointRepository } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { Shell } from "../components/Shell";
import { Projects } from "./Projects";

const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

function node(id: string, name: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: extra.kind ?? "rect",
    name,
    parent_id: extra.parent_id ?? null,
    children: extra.children ?? [],
    visible: true,
    locked: false,
    geometry: { x: 10, y: 10, width: 200, height: 100, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100000, 100000],
    paint: { kind: "solid", r: 20, g: 120, b: 240, a: 255 },
    asset_ref: extra.asset_ref ?? null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function doc(projectId: string, pageId: string, nodes: Node[], withSection: boolean): Document {
  const iso = "2026-12-21T09:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId(`doc-${projectId}`),
      project_id: parseId(projectId),
      title: projectId,
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId(pageId),
          name: "Strona 1",
          nodes,
          ordered_root_ids: nodes.filter((n) => n.parent_id === null).map((n) => n.id),
          ...(withSection ? { sections: [{ id: parseId("sec-hero"), name: "Hero", frame_ids: [parseId("frame-hero")] }] } : {}),
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

async function setup() {
  const env = new MockIndexedDbEnvironment();
  let tick = 0;
  const repo: IndexedDbCheckpointRepository = createCheckpointRepository({
    dbName: "layouthero-ed19-ui",
    tabId: "tab-ed19-ui",
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 21, 12, 0, tick++)),
  });
  const sha = await sha256Hex(PNG);
  const photo = node("img-hero", "Zdjęcie", { kind: "image", asset_ref: sha, parent_id: parseId("frame-hero") });
  const frame = node("frame-hero", "Hero ramka", { kind: "frame", children: [parseId("img-hero")] });
  const keep = node("keep-src", "Zostaje");
  const src = await repo.createProject({
    projectId: "p-src",
    documentId: "d-src",
    title: "Źródło",
    initialDocument: doc("p-src", "pg-src", [frame, photo, keep], true),
    initialAssets: [{ bytes: PNG, sha256: sha, mimeType: "image/png", width: 1, height: 1 }],
  });
  const dst = await repo.createProject({
    projectId: "p-dst",
    documentId: "d-dst",
    title: "Cel",
    initialDocument: doc("p-dst", "pg-dst", [node("keep-dst", "Istniejąca")], false),
  });
  const bare = await repo.createProject({ projectId: "p-bare", documentId: "d-bare", title: "Bez sekcji" });
  if (!src.ok || !dst.ok || !bare.ok) throw new Error("seed failed");
  return { repo, sha };
}

function renderProjects(repository: IndexedDbCheckpointRepository) {
  const router = createMemoryRouter(
    [
      {
        path: "/projects",
        element: (
          <Shell project={{ name: "Project", branch: "main" }} theme="light" onThemeToggle={vi.fn()}>
            <Projects repository={repository} />
          </Shell>
        ),
      },
    ],
    { initialEntries: ["/projects"] },
  );
  return render(<RouterProvider router={router} />);
}

async function openMoveSection(projectTitle: string) {
  await waitFor(() => expect(screen.getAllByTestId("project-card")).toHaveLength(3));
  const card = screen
    .getAllByTestId("project-card")
    .find((c) => within(c).getByTestId("project-title").textContent === projectTitle)!;
  fireEvent.click(within(card).getByTestId("project-menu-button"));
  fireEvent.click(await screen.findByTestId("move-section-button"));
  return await screen.findByTestId("move-section-dialog");
}

describe("ED19 UI: move a section to another project", () => {
  it("moves the section (with its image), reports it, and both stored projects are right", async () => {
    const { repo, sha } = await setup();
    renderProjects(repo);
    const dialog = await openMoveSection("Źródło");
    await within(dialog).findByLabelText("Sekcja do przeniesienia");
    expect(within(dialog).getByRole("option", { name: /Hero — strona „Strona 1”, ramek: 1/ })).toBeInTheDocument();
    const confirm = screen.getByTestId("move-section-confirm");
    expect(confirm).toBeDisabled(); // no target yet
    fireEvent.change(within(dialog).getByLabelText("Projekt docelowy"), { target: { value: "p-dst" } });
    await within(dialog).findByLabelText("Strona docelowa");
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);

    const notice = await screen.findByTestId("projects-notice");
    expect(notice).toHaveTextContent("Przeniesiono sekcję „Hero” z „Źródło” do „Cel” (obrazów: 1).");

    const src = await repo.open("p-src");
    const dst = await repo.open("p-dst");
    if (!src.ok || !dst.ok) throw new Error("open failed");
    expect(src.value.document.manifest.pages[0]!.sections ?? []).toEqual([]);
    expect(src.value.document.manifest.pages[0]!.nodes.map((n) => n.name)).toEqual(["Zostaje"]);
    const target = dst.value.document.manifest.pages[0]!;
    expect(target.sections?.map((s) => s.name)).toEqual(["Hero"]);
    expect(target.nodes.some((n) => n.asset_ref === sha)).toBe(true);
    const assets = await repo.listProjectAssets("p-dst");
    expect(assets.ok && assets.value.assets.map((a) => a.sha256)).toEqual([sha]);
  });

  it("a project without sections says so and offers no move", async () => {
    const { repo } = await setup();
    renderProjects(repo);
    const dialog = await openMoveSection("Bez sekcji");
    expect(await within(dialog).findByTestId("move-section-none")).toBeInTheDocument();
    expect(screen.getByTestId("move-section-confirm")).toBeDisabled();
  });

  it("a failed move shows the stage, says the source is unchanged and keeps both projects as they were", async () => {
    const { repo } = await setup();
    renderProjects(repo);
    const dialog = await openMoveSection("Źródło");
    await within(dialog).findByLabelText("Sekcja do przeniesienia");
    fireEvent.change(within(dialog).getByLabelText("Projekt docelowy"), { target: { value: "p-dst" } });
    await within(dialog).findByLabelText("Strona docelowa");
    // The target page disappears between choosing and confirming (e.g. another tab removed it).
    fireEvent.change(within(dialog).getByLabelText("Strona docelowa"), { target: { value: "pg-dst" } });
    const spy = vi.spyOn(repo, "open").mockImplementation(async (projectId: string) => {
      if (projectId === "p-dst") return { ok: false, error: new Error("boom") } as never;
      return Object.getPrototypeOf(repo).open.call(repo, projectId);
    });
    fireEvent.click(screen.getByTestId("move-section-confirm"));
    const error = await screen.findByTestId("move-section-error");
    expect(error).toHaveTextContent("Nie udało się odczytać projektu docelowego.");
    expect(error).toHaveTextContent("Projekt źródłowy nie został zmieniony.");
    spy.mockRestore();
    const src = await repo.open("p-src");
    if (!src.ok) throw new Error("open failed");
    expect(src.value.document.manifest.pages[0]!.sections?.map((s) => s.name)).toEqual(["Hero"]);
  });
});

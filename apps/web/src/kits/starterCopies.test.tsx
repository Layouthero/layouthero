// M2-05.03 — two copies of a starter template made offline on the New project screen, stored in
// the real repository: editing one changes neither the other nor the template, and each set shows
// its licence.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { canonicalJson, createOwnerActor, DocumentStore } from "@layouthero/core";
import { createCheckpointRepository, type LoadedProject } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { NewProject } from "../routes/Projects";
import { EXAMPLE_KITS, type StarterKit } from "./starterKits.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The parts a person can edit: pages, tokens and components (not the copy's own identifiers). */
const content = (project: LoadedProject) =>
  canonicalJson({
    pages: project.document.manifest.pages,
    tokens: project.document.tokens,
    components: project.document.components,
  });

async function makeTwoCopies(kit: StarterKit) {
  const env = new MockIndexedDbEnvironment();
  let tick = 0;
  const repository = createCheckpointRepository({
    dbName: `starter-copies-${kit.id}`,
    tabId: "tab-copies",
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 22, 10, 0, tick++)),
  });
  const router = createMemoryRouter(
    [
      { path: "/projects/new", element: <NewProject repository={repository} /> },
      { path: "*", element: <p>created</p> },
    ],
    { initialEntries: ["/projects/new"] },
  );
  render(<RouterProvider router={router} />);
  const ids: string[] = [];
  for (const title of ["Copy one", "Copy two"]) {
    await router.navigate("/projects/new");
    const option = await screen.findByTestId(`starter-option-${kit.id}`);
    fireEvent.click(option);
    // The author and the licence are shown with the picture before anything is created.
    const preview = screen.getByTestId("starter-preview-panel").textContent;
    expect(preview).toContain(kit.license);
    expect(preview).toContain(kit.attribution);
    const name = screen.getByLabelText(/Nazwa projektu/i);
    fireEvent.change(name, { target: { value: title } });
    fireEvent.submit(name.closest("form")!);
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/p\//));
    ids.push(decodeURIComponent(router.state.location.pathname.split("/")[2]!));
  }
  return { repository, first: ids[0]!, second: ids[1]! };
}

describe("starter template copies, offline", () => {
  for (const kit of EXAMPLE_KITS) {
    it(`${kit.id}: editing one copy changes neither the other nor the template`, async () => {
      const fetch = vi.fn(() => Promise.reject(new TypeError("offline")));
      vi.stubGlobal("fetch", fetch);
      vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
      const templateBefore = canonicalJson(kit.document);

      const { repository, first, second } = await makeTwoCopies(kit);
      const open = async (projectId: string) => {
        const loaded = await repository.open(projectId);
        if (!loaded.ok) throw new Error(loaded.error.message);
        return loaded.value;
      };
      const edit = async (projectId: string, name: string) => {
        const loaded = await open(projectId);
        const store = new DocumentStore({ document: loaded.document, defaultActor: createOwnerActor("owner-1") });
        const layer = loaded.document.manifest.pages[0]!.nodes[0]!;
        const applied = store.applyBatch({
          expected_revision: store.getRevision(),
          operations: [{ kind: "UpdateNode", id: layer.id, patch: { name } }],
          actor: createOwnerActor("owner-1"),
        });
        expect(applied).toMatchObject({ ok: true });
        const saved = await repository.save({ projectId, expectedRevision: loaded.revision, document: store.getDocument() });
        expect(saved).toMatchObject({ ok: true });
      };

      const secondBefore = content(await open(second));
      await edit(first, "Edited in copy one");
      expect(content(await open(second))).toBe(secondBefore);
      const firstAfter = content(await open(first));
      expect(firstAfter).toContain("Edited in copy one");
      await edit(second, "Edited in copy two");
      expect(content(await open(first))).toBe(firstAfter);
      expect(content(await open(second))).not.toContain("Edited in copy one");
      expect(canonicalJson(kit.document)).toBe(templateBefore);

      // Every stored picture of each copy keeps its licence and source.
      for (const projectId of [first, second]) {
        const assets = await repository.listProjectAssets(projectId);
        if (!assets.ok) throw new Error(assets.error.message);
        const rights = (list: readonly { sha256: string; license: string; source: string }[]) => list.map((asset) => [asset.sha256, asset.license, asset.source].join(" ")).sort();
        expect(rights(assets.value.assets)).toEqual(rights(kit.assets));
      }
      // The pictures of the cards ask for the drawing engine of the app itself, and for nothing else.
      expect(new Set(fetch.mock.calls.map((call) => String((call as unknown[])[0]).split("?")[0]))).toEqual(new Set(["/lh_adapter.wasm"]));
    });
  }
});

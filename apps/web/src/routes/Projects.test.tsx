import fs from "node:fs";
import path from "node:path";
import { translate } from "../i18n/index.ts";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { DocumentStore } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import {
  createCheckpointRepository,
  createBlankDocument,
  type IndexedDbCheckpointRepository,
} from "../storage/index.ts";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { createEllipseCommand } from "../canvas/frameCommand.ts";
import { projectThumbnailKey } from "../projects/useProjectThumbnails.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "../storage/__tests__/mockIndexedDb.ts";
import { PREFERENCES_STORAGE_KEY } from "../preferences";
import * as React from "react";
import { SidebarSectionsContext } from "../components/shellSlots.ts";
import { Projects, NewProject } from "./Projects";
import { Plan } from "./Plan";
import { useLocation } from "react-router-dom";

function createTestRepository(): IndexedDbCheckpointRepository {
  const idbEnv = new MockIndexedDbEnvironment();
  const bus = createMockBroadcastChannelBus();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 11, 17, 12, 0, tick++));
  return createCheckpointRepository({
    dbName: "layouthero-components-test",
    tabId: "tab-components",
    indexedDB: idbEnv.factory,
    broadcastChannelFactory: bus,
    now,
  });
}

/** Stage 3: Duplicate / Rename / Recovery export / Delete live in the row's "More" menu. */
function openProjectMenu(scope: HTMLElement | Document = document.body) {
  fireEvent.click(within(scope as HTMLElement).getByTestId("project-menu-button"));
}

/** The list with the left bar that the app puts it in: sections, folders and the bin. */
function WithLeftBar({ children }: { children: React.ReactNode }) {
  const [desktop, setDesktop] = React.useState<HTMLElement | null>(null);
  const slots = React.useMemo(() => ({ desktop, drawer: null }), [desktop]);
  return (
    <SidebarSectionsContext.Provider value={slots}>
      <aside ref={setDesktop} />
      {children}
    </SidebarSectionsContext.Provider>
  );
}

function renderApp(
  repository: IndexedDbCheckpointRepository,
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>,
) {
  const router = createMemoryRouter(
    [
      {
        path: "/projects",
        element: <WithLeftBar><Projects repository={repository} loadRenderer={loadRenderer} /></WithLeftBar>,
      },
      { path: "/projects/new", element: <NewProject repository={repository} /> },
      { path: "/p/:projectId/plan", element: <Plan /> },
      { path: "/p/:projectId/design/:pageId", element: <DesignLanding /> },
    ],
    { initialEntries: ["/projects"] },
  );
  return { ...render(<RouterProvider router={router} />), router };
}

async function seedProject(repository: IndexedDbCheckpointRepository, title: string) {
  const created = await repository.createProject({ title });
  if (!created.ok) throw new Error(created.error.message);
  return created.value;
}

function documentWithEllipse(): ReturnType<typeof createBlankDocument> & { ok: true } {
  const blank = createBlankDocument({ title: "Miniatura" });
  if (!blank.ok) throw new Error(blank.error.message);
  const store = new DocumentStore({ document: blank.value });
  const ellipse = createEllipseCommand({
    document: store.getDocument(),
    pageId: store.getDocument().manifest.pages[0]!.id.value,
    name: "Elipsa 1",
    geometry: { x: 24, y: 24, width: 96, height: 96 },
  });
  if (!ellipse.ok) throw new Error(ellipse.message);
  const applied = applyCanvasCommand(store, ellipse.batch);
  if (!applied.ok) throw new Error(applied.error.message);
  return { ok: true, value: store.getDocument() };
}

const SAMPLE_PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 7]);

function fakeThumbnailRenderer() {
  const projectShapes = vi.fn((_document: unknown, width: number, height: number): RendererScene => ({
    revision: 1,
    width,
    height,
    layoutContentHash: "hash-thumbnail",
    nodes: [],
    diagnostics: [],
    png: SAMPLE_PNG,
    rgba: new Uint8Array(width * height * 4),
  }));
  const dispose = vi.fn();
  const renderer = {
    project: vi.fn(),
    projectWire: vi.fn(),
    projectShapes,
    projectShapesWire: vi.fn(),
    hitTest: vi.fn(() => null),
    dispose,
  } as unknown as RustRenderer;
  return { renderer, projectShapes, dispose };
}

/** UX01: stands in for the Design route so these tests only assert where creation navigates. */
function DesignLanding() {
  const location = useLocation();
  return (
    <>
      <h1>Widok Design</h1>
      <output data-testid="landing-path">{location.pathname}</output>
    </>
  );
}

describe("Projects route (M1-07)", () => {
  it("shows an empty state without fake sample projects", async () => {
    renderApp(createTestRepository());
    expect(screen.getByRole("heading", { name: /^Projekty$/i })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/Nie masz jeszcze lokalnych projektów/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Sample projects/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Forma/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Atlas/i)).not.toBeInTheDocument();
  });

  it("creates a real project and navigates to it", async () => {
    const repository = createTestRepository();
    renderApp(repository);

    fireEvent.click(screen.getByRole("link", { name: /Utwórz projekt/i }));
    const input = screen.getByLabelText(/Nazwa projektu/i);
    fireEvent.change(input, { target: { value: "Projekt alfa" } });
    expect(screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i })).not.toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Widok Design/i })).toBeInTheDocument();
    });
    const summaries = await act(async () => {
      return await repository.listProjects();
    });
    expect(summaries.value).toHaveLength(1);
    expect(summaries.value[0].title).toBe("Projekt alfa");
    expect(typeof summaries.value[0].projectId).toBe("string");
    expect(summaries.value[0].projectId).not.toBe("Projekt alfa");

    // UX01: blank project opens Design on its created page, not Plan.
    const opened = await repository.open(summaries.value[0].projectId);
    if (!opened.ok) throw new Error(opened.error.message);
    const pageId = opened.value.document.manifest.pages[0]!.id.value;
    expect(screen.getByTestId("landing-path")).toHaveTextContent(
      `/p/${summaries.value[0].projectId}/design/${pageId}`,
    );
  });

  // P2-B-10: the button works at once; an empty name is explained at the field instead of a button that does nothing.
  it("explains an empty title at the field, which takes the focus, and creates nothing", () => {
    const repository = createTestRepository();
    renderApp(repository);
    fireEvent.click(screen.getByRole("link", { name: /Utwórz projekt/i }));
    const button = screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i });
    const name = screen.getByLabelText(/Nazwa projektu/i);
    expect(name).toHaveAccessibleDescription(/^Wpisz własną nazwę albo zostaw tę\./);
    fireEvent.change(name, { target: { value: " " } });
    fireEvent.click(button);
    expect(name).toBeInvalid();
    expect(name).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(translate("pl", "projects.new.nameReason"));
    expect(screen.queryByTestId("project-card")).not.toBeInTheDocument();

    fireEvent.change(name, { target: { value: "Nazwa" } });
    expect(name).toBeValid();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("lists seeded projects after reload (new repository, same database)", async () => {
    const idbEnv = new MockIndexedDbEnvironment();
    const bus = createMockBroadcastChannelBus();
    const now = () => new Date("2026-12-17T12:00:00.000Z");
    const repoA = createCheckpointRepository({
      dbName: "layouthero-reload-ui",
      tabId: "tab-a",
      indexedDB: idbEnv.factory,
      broadcastChannelFactory: bus,
      now,
    });
    await seedProject(repoA, "Przed przeładowaniem");

    renderApp(
      createCheckpointRepository({
        dbName: "layouthero-reload-ui",
        tabId: "tab-b",
        indexedDB: idbEnv.factory,
        broadcastChannelFactory: bus,
        now,
      }),
    );
    await waitFor(() => {
      expect(screen.getByTestId("project-title")).toHaveTextContent("Przed przeładowaniem");
    });
    expect(screen.getByTestId("project-card")).toHaveAttribute("data-document-revision", "1");
    expect(screen.getByText(/^Zmienione \S/)).toHaveAttribute("dateTime");
  });

  it("opens a project by id after reload", async () => {
    const idbEnv = new MockIndexedDbEnvironment();
    const bus = createMockBroadcastChannelBus();
    const now = () => new Date("2026-12-17T12:00:00.000Z");
    const repoA = createCheckpointRepository({
      dbName: "layouthero-open-reload",
      tabId: "tab-a",
      indexedDB: idbEnv.factory,
      broadcastChannelFactory: bus,
      now,
    });
    const created = await seedProject(repoA, "Do otwarcia");

    renderApp(
      createCheckpointRepository({
        dbName: "layouthero-open-reload",
        tabId: "tab-b",
        indexedDB: idbEnv.factory,
        broadcastChannelFactory: bus,
        now,
      }),
    );
    await waitFor(() => {
      expect(screen.getByTestId("project-title")).toHaveTextContent("Do otwarcia");
    });
    const link = screen.getByRole("link", { name: "Do otwarcia" });
    expect(link).toHaveAttribute("href", `/p/${encodeURIComponent(created.projectId)}`);
  });

  it("renames a project through the dialog; Escape cancels", async () => {
    const repository = createTestRepository();
    await seedProject(repository, "Do zmiany");
    renderApp(repository);
    await waitFor(() => {
      expect(screen.getByTestId("project-title")).toHaveTextContent("Do zmiany");
    });

    openProjectMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /Zmień nazwę/i }));
    expect(screen.queryByTestId("rename-input")).not.toBeInTheDocument();
    const dialogInput = screen.getByTestId("rename-dialog-input");
    expect(dialogInput).toHaveFocus();
    fireEvent.change(dialogInput, { target: { value: "Zmieniona nazwa" } });

    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: /Zmień nazwę projektu/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("project-title")).toHaveTextContent("Do zmiany");

    openProjectMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /Zmień nazwę/i }));
    fireEvent.change(screen.getByTestId("rename-dialog-input"), {
      target: { value: "Ostateczna nazwa" },
    });
    const dialog = screen.getByRole("dialog", { name: /Zmień nazwę projektu/i });
    fireEvent.click(within(dialog).getByTestId("rename-dialog-save"));
    await waitFor(() => {
      expect(screen.getByTestId("project-title")).toHaveTextContent("Ostateczna nazwa");
    });
  });

  it("asked by the editor, opens the form of that project and goes back when it is closed or saved", async () => {
    const repository = createTestRepository();
    const created = await seedProject(repository, "Z edytora");
    await seedProject(repository, "Inny");
    const { router } = renderApp(repository);
    const back = `/p/${created.projectId}/design/overview`;
    const ask = () => React.act(() => router.navigate("/projects", { state: { rename: created.projectId, returnTo: back } }));
    await ask();
    expect(await screen.findByTestId("rename-dialog-input")).toHaveValue("Z edytora");
    fireEvent.click(screen.getByTestId("rename-dialog-cancel"));
    await waitFor(() => expect(router.state.location.pathname).toBe(back));

    await ask();
    fireEvent.change(await screen.findByTestId("rename-dialog-input"), { target: { value: "Nowa z edytora" } });
    fireEvent.click(screen.getByTestId("rename-dialog-save"));
    await waitFor(() => expect(router.state.location.pathname).toBe(back));
    const stored = await repository.open(created.projectId);
    expect(stored.ok && stored.value.title).toBe("Nowa z edytora");

    // The list itself does not ask again.
    await React.act(() => router.navigate("/projects"));
    await waitFor(() => expect(screen.getAllByTestId("project-title")).toHaveLength(2));
    expect(screen.queryByTestId("rename-dialog-input")).not.toBeInTheDocument();
  });

  it("deletes a project only after explicit confirmation", async () => {
    const repository = createTestRepository();
    await seedProject(repository, "Do usunięcia");
    renderApp(repository);
    await waitFor(() => {
      expect(screen.getByTestId("project-title")).toHaveTextContent("Do usunięcia");
    });

    openProjectMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /Przenieś do kosza/i }));
    fireEvent.click(screen.getByRole("button", { name: /Anuluj/ }));
    expect(screen.getByTestId("project-title")).toHaveTextContent("Do usunięcia");

    openProjectMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /Przenieś do kosza/i }));
    const dialog = screen.getByRole("dialog", { name: /Przenieś do kosza/ });
    fireEvent.click(within(dialog).getByTestId("delete-confirm"));
    await waitFor(() => {
      expect(screen.queryByTestId("project-card")).not.toBeInTheDocument();
    });
    expect(screen.getByText(/Nie masz jeszcze lokalnych projektów/i)).toBeInTheDocument();
  });

  it("duplicates from the Projects UI, restores a trashed copy under an occupied name, and leaves original settings alone", async () => {
    const repository = createTestRepository();
    const sourceDoc = documentWithEllipse();
    const source = await repository.createProject({
      title: "Projekt źródłowy",
      initialDocument: sourceDoc.value,
    });
    if (!source.ok) throw new Error(source.error.message);
    const prefKey = PREFERENCES_STORAGE_KEY;
    const prefsBefore = window.localStorage.getItem(prefKey);
    window.localStorage.setItem(
      prefKey,
      JSON.stringify({ theme: "dark", density: "compact", custom: "keep" }),
    );
    const prefsRaw = window.localStorage.getItem(prefKey);

    try {
      const { router } = renderApp(repository);
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(1);
      });
      const sourceCardBefore = screen.getByTestId("project-card");
      const originalAttrs = { ...sourceCardBefore.dataset };
      expect(sourceCardBefore).toHaveAttribute("data-project-id", source.value.projectId);
      expect(sourceCardBefore).toHaveAttribute("data-document-id", source.value.documentId);
      expect(sourceCardBefore).toHaveAttribute("data-storage-revision", "1");
      expect(within(sourceCardBefore).getByTestId("project-title")).toHaveTextContent(
        "Projekt źródłowy",
      );

      openProjectMenu(sourceCardBefore);
      fireEvent.click(within(sourceCardBefore).getByTestId("duplicate-project-button"));
      const duplicateDialog = screen.getByRole("dialog", { name: /Duplikuj projekt/i });
      const duplicateInput = screen.getByTestId("duplicate-dialog-input");
      expect(duplicateInput).toHaveFocus();
      expect(duplicateInput).toHaveValue("Projekt źródłowy (kopia)");
      fireEvent.click(within(duplicateDialog).getByTestId("duplicate-dialog-save"));
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(2);
      });
      expect(screen.getByTestId("projects-notice")).toHaveTextContent(/Utworzono kopię/);

      const copyCard = screen
        .getAllByTestId("project-card")
        .find((card) => card.getAttribute("data-project-id") !== source.value.projectId);
      expect(copyCard).toBeDefined();
      const copyId = copyCard!.getAttribute("data-project-id")!;
      expect(copyId).not.toBe(source.value.projectId);
      expect(copyCard).toHaveAttribute("data-document-revision", "1");
      expect(within(copyCard!).getByTestId("project-title")).toHaveTextContent(
        "Projekt źródłowy (kopia)",
      );
      const originalAfterDuplicate = screen
        .getAllByTestId("project-card")
        .find((card) => card.getAttribute("data-project-id") === source.value.projectId)!;
      expect({ ...originalAfterDuplicate.dataset }).toEqual(originalAttrs);
      expect(window.localStorage.getItem(prefKey)).toBe(prefsRaw);

      openProjectMenu(copyCard!);
      fireEvent.click(within(copyCard!).getByTestId("delete-project-button"));
      const deleteDialog = screen.getByRole("dialog", { name: /Przenieś do kosza/i });
      fireEvent.click(within(deleteDialog).getByTestId("delete-confirm"));
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(1);
        expect(screen.getByTestId("library-trash")).toHaveTextContent("Kosz1");
      });
      fireEvent.click(within(screen.getByTestId("projects-notice")).getByRole("link", { name: "Otwórz kosz" }));
      const trashItem = screen.getByTestId("trash-item");
      expect(trashItem).toHaveAttribute("data-project-id", copyId);
      expect(within(trashItem).getByTestId("trash-title")).toHaveTextContent(
        "Projekt źródłowy (kopia)",
      );

      fireEvent.click(screen.getByRole("link", { name: /Utwórz projekt/i }));
      fireEvent.change(screen.getByLabelText(/Nazwa projektu/i), {
        target: { value: "Projekt źródłowy (kopia)" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i }));
      await waitFor(() => {
        expect(screen.getByRole("heading", { name: /Widok Design/i })).toBeInTheDocument();
      });
      await act(async () => {
        await router.navigate("/projects");
      });
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(2);
        expect(screen.getByTestId("library-trash")).toHaveTextContent("Kosz1");
      });
      const occupierCard = screen
        .getAllByTestId("project-card")
        .find(
          (card) =>
            within(card).getByTestId("project-title").textContent ===
            "Projekt źródłowy (kopia)",
        )!;
      const occupierId = occupierCard.getAttribute("data-project-id")!;
      const occupierAttrs = { ...occupierCard.dataset };

      fireEvent.click(screen.getByTestId("library-trash"));
      fireEvent.click(
        within(screen.getByTestId("trash-item")).getByTestId("restore-trash-button"),
      );
      await waitFor(() => {
        expect(screen.queryByTestId("trash-item")).not.toBeInTheDocument();
      });
      await act(async () => {
        await router.navigate("/projects");
      });
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(3);
      });
      const restoredCard = screen
        .getAllByTestId("project-card")
        .find((card) => card.getAttribute("data-project-id") === copyId)!;
      expect(within(restoredCard).getByTestId("project-title")).toHaveTextContent(
        "Projekt źródłowy (kopia) (przywrócony)",
      );
      expect(screen.getByTestId("projects-notice")).toHaveTextContent(
        /Nazwa „Projekt źródłowy \(kopia\)” była zajęta/,
      );
      const occupierAfter = screen
        .getAllByTestId("project-card")
        .find((card) => card.getAttribute("data-project-id") === occupierId)!;
      expect({ ...occupierAfter.dataset }).toEqual(occupierAttrs);
      const originalAfterAll = screen
        .getAllByTestId("project-card")
        .find((card) => card.getAttribute("data-project-id") === source.value.projectId)!;
      expect({ ...originalAfterAll.dataset }).toEqual(originalAttrs);
      expect(window.localStorage.getItem(prefKey)).toBe(prefsRaw);

      const restoredLoaded = await repository.open(copyId);
      expect(restoredLoaded.ok).toBe(true);
      if (restoredLoaded.ok) {
        expect(restoredLoaded.value.title).toBe("Projekt źródłowy (kopia) (przywrócony)");
        expect(restoredLoaded.value.documentRevision).toBe(2);
        expect(restoredLoaded.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
          "Elipsa 1",
        ]);
      }

      // Permanent removal from trash is still behind an explicit confirmation.
      openProjectMenu(restoredCard);
      fireEvent.click(within(restoredCard).getByTestId("delete-project-button"));
      const secondDeleteDialog = screen.getByRole("dialog", { name: /Przenieś do kosza/i });
      fireEvent.click(within(secondDeleteDialog).getByTestId("delete-confirm"));
      fireEvent.click(await screen.findByTestId("library-trash"));
      fireEvent.click(within(screen.getByTestId("trash-item")).getByTestId("delete-trash-button"));
      const permanentDialog = screen.getByRole("dialog", {
        name: /Usuń bezpowrotnie z kosza/i,
      });
      fireEvent.click(within(permanentDialog).getByTestId("trash-delete-confirm"));
      await waitFor(() => {
        expect(screen.queryByTestId("trash-item")).not.toBeInTheDocument();
      });
      expect(screen.getByTestId("projects-trash-empty")).toBeInTheDocument();
      await act(async () => {
        await router.navigate("/projects");
      });
      expect(screen.getAllByTestId("project-card")).toHaveLength(2);
      expect(await repository.open(copyId).then((res) => (res.ok ? "found" : res.error.code))).toBe(
        "NOT_FOUND",
      );
    } finally {
      if (prefsBefore === null) window.localStorage.removeItem(prefKey);
      else window.localStorage.setItem(prefKey, prefsBefore);
    }
  });

  it("says both when a duplicated project loses its site address and its name is taken", async () => {
    const repository = createTestRepository();
    const sourceDoc = documentWithEllipse();
    const withSite = structuredClone(sourceDoc.value);
    withSite.manifest.site = { url: "https://example.com" };
    const source = await repository.createProject({ title: "Projekt z adresem", initialDocument: withSite });
    if (!source.ok) throw new Error(source.error.message);
    renderApp(repository);
    await waitFor(() => expect(screen.getAllByTestId("project-card")).toHaveLength(1));
    const duplicate = async () => {
      const card = screen.getAllByTestId("project-card").find((item) => item.getAttribute("data-project-id") === source.value.projectId)!;
      openProjectMenu(card);
      fireEvent.click(within(card).getByTestId("duplicate-project-button"));
      const dialog = screen.getByRole("dialog", { name: /Duplikuj projekt/i });
      fireEvent.click(within(dialog).getByTestId("duplicate-dialog-save"));
    };
    await duplicate();
    await waitFor(() => expect(screen.getAllByTestId("project-card")).toHaveLength(2));
    expect(screen.getByTestId("projects-notice")).toHaveTextContent(/adresu witryny oryginału/);
    await duplicate();
    await waitFor(() => expect(screen.getAllByTestId("project-card")).toHaveLength(3));
    expect(screen.getByTestId("projects-notice")).toHaveTextContent(/unikalny numer/);
    expect(screen.getByTestId("projects-notice")).toHaveTextContent(/adresu witryny oryginału/);
  });

  it("edits project title and artwork theme in the Projects settings drawer, keeps copy settings independent, and preserves them through reload, trash and occupied-name restore", async () => {
    const repository = createTestRepository();
    const sourceDoc = documentWithEllipse();
    const source = await repository.createProject({
      title: "Projekt z motywem",
      initialDocument: sourceDoc.value,
    });
    if (!source.ok) throw new Error(source.error.message);
    const sourceId = source.value.projectId;
    const prefKey = PREFERENCES_STORAGE_KEY;
    const prefsBefore = window.localStorage.getItem(prefKey);
    window.localStorage.setItem(
      prefKey,
      JSON.stringify({ theme: "dark", density: "compact", custom: "keep" }),
    );
    const prefsRaw = window.localStorage.getItem(prefKey);

    const openSettings = async (card: HTMLElement) => {
      openProjectMenu(card);
      fireEvent.click(within(card).getByTestId("project-settings-button"));
      const dialog = await screen.findByRole("dialog", { name: "Ustawienia projektu" });
      const titleInput = within(dialog).getByTestId("project-settings-title");
      await waitFor(() => expect(titleInput).toHaveFocus());
      return dialog;
    };
    const cardById = (projectId: string) =>
      screen
        .getAllByTestId("project-card")
        .find((card) => card.getAttribute("data-project-id") === projectId)!;

    try {
      let view = renderApp(repository);
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(1);
      });

      // Cancel and Escape discard draft changes and leave the project untouched.
      let dialog = await openSettings(cardById(sourceId));
      expect(within(dialog).getByTestId("project-settings-title")).toHaveValue(
        "Projekt z motywem",
      );
      expect(within(dialog).getByTestId("project-settings-theme")).toHaveValue("light");
      expect(within(dialog).getByTestId("project-settings-save")).toBeDisabled();
      fireEvent.change(within(dialog).getByTestId("project-settings-title"), {
        target: { value: "Niezapisana nazwa" },
      });
      fireEvent.change(within(dialog).getByTestId("project-settings-theme"), {
        target: { value: "dark" },
      });
      fireEvent.click(within(dialog).getByTestId("project-settings-cancel"));
      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Ustawienia projektu" }),
        ).not.toBeInTheDocument();
      });
      expect(cardById(sourceId)).toHaveAttribute("data-storage-revision", "1");
      expect(within(cardById(sourceId)).getByTestId("project-title")).toHaveTextContent(
        "Projekt z motywem",
      );

      dialog = await openSettings(cardById(sourceId));
      fireEvent.change(within(dialog).getByTestId("project-settings-title"), {
        target: { value: "Projekt ciemny" },
      });
      fireEvent.change(within(dialog).getByTestId("project-settings-theme"), {
        target: { value: "dark" },
      });
      fireEvent.keyDown(document, { key: "Escape" });
      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Ustawienia projektu" }),
        ).not.toBeInTheDocument();
      });
      const untouchedSource = await repository.open(sourceId);
      expect(untouchedSource.ok).toBe(true);
      if (!untouchedSource.ok) return;
      expect(untouchedSource.value.title).toBe("Projekt z motywem");
      expect(untouchedSource.value.document.manifest.artwork_theme).toBeUndefined();
      expect(untouchedSource.value.revision).toBe(1);

      // Save real project settings through the drawer; only the project changes, not chrome prefs.
      dialog = await openSettings(cardById(sourceId));
      fireEvent.change(within(dialog).getByTestId("project-settings-title"), {
        target: { value: "Projekt ciemny" },
      });
      fireEvent.change(within(dialog).getByTestId("project-settings-theme"), {
        target: { value: "dark" },
      });
      fireEvent.click(within(dialog).getByTestId("project-settings-save"));
      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Ustawienia projektu" }),
        ).not.toBeInTheDocument();
        expect(within(cardById(sourceId)).getByTestId("project-title")).toHaveTextContent(
          "Projekt ciemny",
        );
      });
      expect(screen.getByTestId("projects-notice")).toHaveTextContent(
        /Zapisano ustawienia projektu „Projekt ciemny”/,
      );
      expect(cardById(sourceId)).toHaveAttribute("data-storage-revision", "2");
      expect(cardById(sourceId)).toHaveAttribute("data-document-revision", "3");
      expect(window.localStorage.getItem(prefKey)).toBe(prefsRaw);
      const sourceLoaded = await repository.open(sourceId);
      expect(sourceLoaded.ok).toBe(true);
      if (!sourceLoaded.ok) return;
      expect(sourceLoaded.value.title).toBe("Projekt ciemny");
      expect(sourceLoaded.value.document.manifest.title).toBe("Projekt ciemny");
      expect(sourceLoaded.value.document.manifest.artwork_theme).toBe("dark");
      expect(sourceLoaded.value.revision).toBe(2);
      expect(sourceLoaded.value.documentRevision).toBe(3);

      // Reload the Projects page with a fresh render and verify settings persisted.
      view.unmount();
      view = renderApp(repository);
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(1);
      });
      dialog = await openSettings(cardById(sourceId));
      expect(within(dialog).getByTestId("project-settings-title")).toHaveValue(
        "Projekt ciemny",
      );
      expect(within(dialog).getByTestId("project-settings-theme")).toHaveValue("dark");
      fireEvent.click(within(dialog).getByTestId("project-settings-cancel"));
      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Ustawienia projektu" }),
        ).not.toBeInTheDocument();
      });

      // Duplicate copies settings, then editing the copy leaves the source untouched.
      openProjectMenu(cardById(sourceId));
      fireEvent.click(within(cardById(sourceId)).getByTestId("duplicate-project-button"));
      const duplicateDialog = screen.getByRole("dialog", { name: /Duplikuj projekt/i });
      fireEvent.click(within(duplicateDialog).getByTestId("duplicate-dialog-save"));
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(2);
      });
      const copyCard = screen
        .getAllByTestId("project-card")
        .find((card) => card.getAttribute("data-project-id") !== sourceId)!;
      const copyId = copyCard.getAttribute("data-project-id")!;
      expect(within(copyCard).getByTestId("project-title")).toHaveTextContent(
        "Projekt ciemny (kopia)",
      );
      const copiedLoaded = await repository.open(copyId);
      expect(copiedLoaded.ok).toBe(true);
      if (!copiedLoaded.ok) return;
      expect(copiedLoaded.value.document.manifest.artwork_theme).toBe("dark");
      expect(copiedLoaded.value.revision).toBe(1);
      const sourceRawBeforeCopyEdit = JSON.stringify(sourceLoaded.value);

      dialog = await openSettings(copyCard);
      expect(within(dialog).getByTestId("project-settings-title")).toHaveValue(
        "Projekt ciemny (kopia)",
      );
      expect(within(dialog).getByTestId("project-settings-theme")).toHaveValue("dark");
      fireEvent.change(within(dialog).getByTestId("project-settings-title"), {
        target: { value: "Kopia jasna" },
      });
      fireEvent.change(within(dialog).getByTestId("project-settings-theme"), {
        target: { value: "light" },
      });
      fireEvent.click(within(dialog).getByTestId("project-settings-save"));
      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Ustawienia projektu" }),
        ).not.toBeInTheDocument();
        expect(within(cardById(copyId)).getByTestId("project-title")).toHaveTextContent(
          "Kopia jasna",
        );
      });
      const copyLoaded = await repository.open(copyId);
      expect(copyLoaded.ok).toBe(true);
      if (!copyLoaded.ok) return;
      expect(copyLoaded.value.title).toBe("Kopia jasna");
      expect(copyLoaded.value.document.manifest.artwork_theme).toBe("light");
      expect(copyLoaded.value.documentRevision).toBe(2);
      const sourceAfterCopyEdit = await repository.open(sourceId);
      expect(sourceAfterCopyEdit.ok).toBe(true);
      if (!sourceAfterCopyEdit.ok) return;
      expect(JSON.stringify(sourceAfterCopyEdit.value)).toBe(sourceRawBeforeCopyEdit);
      expect(sourceAfterCopyEdit.value.document.manifest.artwork_theme).toBe("dark");
      expect(window.localStorage.getItem(prefKey)).toBe(prefsRaw);

      // Trash the copy and occupy its name with a new blank project.
      openProjectMenu(cardById(copyId));
      fireEvent.click(within(cardById(copyId)).getByTestId("delete-project-button"));
      const moveDialog = screen.getByRole("dialog", { name: /Przenieś do kosza/i });
      fireEvent.click(within(moveDialog).getByTestId("delete-confirm"));
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(1);
        expect(screen.getByTestId("library-trash")).toHaveTextContent("Kosz1");
      });
      fireEvent.click(screen.getByRole("link", { name: /Utwórz projekt/i }));
      fireEvent.change(screen.getByLabelText(/Nazwa projektu/i), {
        target: { value: "Kopia jasna" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i }));
      await waitFor(() => {
        expect(screen.getByRole("heading", { name: /Widok Design/i })).toBeInTheDocument();
      });
      await act(async () => {
        await view.router.navigate("/projects");
      });
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(2);
        expect(screen.getByTestId("library-trash")).toHaveTextContent("Kosz1");
      });
      const occupierCard = screen
        .getAllByTestId("project-card")
        .find(
          (card) =>
            within(card).getByTestId("project-title").textContent === "Kopia jasna",
        )!;
      const occupierId = occupierCard.getAttribute("data-project-id")!;
      expect(occupierId).not.toBe(copyId);
      expect(occupierId).not.toBe(sourceId);
      const occupierBefore = await repository.open(occupierId);
      expect(occupierBefore.ok).toBe(true);
      if (!occupierBefore.ok) return;

      fireEvent.click(screen.getByTestId("library-trash"));
      fireEvent.click(
        within(screen.getByTestId("trash-item")).getByTestId("restore-trash-button"),
      );
      await waitFor(() => {
        expect(screen.queryByTestId("trash-item")).not.toBeInTheDocument();
      });
      await act(async () => {
        await view.router.navigate("/projects");
      });
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(3);
      });
      const restoredCard = cardById(copyId);
      expect(within(restoredCard).getByTestId("project-title")).toHaveTextContent(
        "Kopia jasna (przywrócony)",
      );
      expect(restoredCard).toHaveAttribute("data-storage-revision", "3");
      expect(restoredCard).toHaveAttribute("data-document-revision", "3");
      const restoredLoaded = await repository.open(copyId);
      expect(restoredLoaded.ok).toBe(true);
      if (!restoredLoaded.ok) return;
      expect(restoredLoaded.value.title).toBe("Kopia jasna (przywrócony)");
      expect(restoredLoaded.value.document.manifest.artwork_theme).toBe("light");
      expect(restoredLoaded.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
        "Elipsa 1",
      ]);
      expect(restoredLoaded.value.journal).toEqual({
        baseDocumentRevision: 3,
        baseStorageRevision: 3,
        entryCount: 0,
        discardedEntries: 0,
        replayed: true,
        lastOrder: null,
      });
      const sourceAfterRestore = await repository.open(sourceId);
      expect(sourceAfterRestore.ok).toBe(true);
      if (sourceAfterRestore.ok) {
        expect(sourceAfterRestore.value.title).toBe("Projekt ciemny");
        expect(sourceAfterRestore.value.document.manifest.artwork_theme).toBe("dark");
        expect(sourceAfterRestore.value.revision).toBe(2);
      }
      const occupierAfter = await repository.open(occupierId);
      expect(occupierAfter.ok).toBe(true);
      if (occupierAfter.ok) {
        expect(occupierAfter.value.title).toBe("Kopia jasna");
        expect(occupierAfter.value.document.manifest.artwork_theme).toBeUndefined();
        expect(occupierAfter.value.revision).toBe(1);
      }
      expect(window.localStorage.getItem(prefKey)).toBe(prefsRaw);

      // Reload again and confirm the restored settings are shown by the real drawer.
      view.unmount();
      view = renderApp(repository);
      await waitFor(() => {
        expect(screen.getAllByTestId("project-card")).toHaveLength(3);
      });
      dialog = await openSettings(cardById(copyId));
      expect(within(dialog).getByTestId("project-settings-title")).toHaveValue(
        "Kopia jasna (przywrócony)",
      );
      expect(within(dialog).getByTestId("project-settings-theme")).toHaveValue("light");
      fireEvent.click(within(dialog).getByTestId("project-settings-cancel"));
      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Ustawienia projektu" }),
        ).not.toBeInTheDocument();
      });
      expect(window.localStorage.getItem(prefKey)).toBe(prefsRaw);
    } finally {
      if (prefsBefore === null) window.localStorage.removeItem(prefKey);
      else window.localStorage.setItem(prefKey, prefsBefore);
    }
  });

  it("filters projects by title and sorts the local list", async () => {
    const repository = createTestRepository();
    await seedProject(repository, "Alfa");
    await seedProject(repository, "Żółty żółw");
    await seedProject(repository, "Beta");
    renderApp(repository);
    await waitFor(() => {
      expect(screen.getAllByTestId("project-title")).toHaveLength(3);
    });
    const titles = () => screen.getAllByTestId("project-title").map((node) => node.textContent);
    expect(titles()).toEqual(["Beta", "Żółty żółw", "Alfa"]);
    expect(screen.getByTestId("projects-result-count")).toHaveTextContent("Liczba projektów: 3");

    const search = screen.getByRole("searchbox", { name: "Szukaj projektów" });
    fireEvent.change(search, { target: { value: "zolw" } });
    expect(titles()).toEqual(["Żółty żółw"]);
    expect(screen.getByTestId("projects-result-count")).toHaveTextContent("1 z 3");

    fireEvent.change(search, { target: { value: "nie-ma-takiego" } });
    expect(screen.getByTestId("projects-no-results")).toHaveTextContent(/Nic nie znaleziono.*nie pasuje/);
    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveValue("");
    expect(titles()).toHaveLength(3);

    const sort = screen.getByRole("combobox", { name: "Sortowanie projektów" });
    fireEvent.change(sort, { target: { value: "title-asc" } });
    expect(titles()).toEqual(["Alfa", "Beta", "Żółty żółw"]);
    fireEvent.change(sort, { target: { value: "title-desc" } });
    expect(titles()).toEqual(["Żółty żółw", "Beta", "Alfa"]);

    fireEvent.change(search, { target: { value: "alfa" } });
    fireEvent.click(screen.getByTestId("projects-search-clear"));
    expect(search).toHaveValue("");
    expect(titles()).toHaveLength(3);
  });

  it("renders a first-page thumbnail and refreshes it after rename", async () => {
    const repository = createTestRepository();
    const doc = documentWithEllipse().value;
    const created = await repository.createProject({
      title: "Projekt z miniaturą",
      initialDocument: doc,
    });
    if (!created.ok) throw new Error(created.error.message);
    const { renderer, projectShapes } = fakeThumbnailRenderer();
    const loadRenderer = vi.fn(async () => renderer);
    renderApp(repository, loadRenderer);

    const card = await screen.findByTestId("project-card");
    expect(card).toHaveAttribute("data-document-revision", String(doc.manifest.revision));
    expect(card).toHaveAttribute("data-storage-revision", "1");
    const firstKey = card.getAttribute("data-thumbnail-key");
    await waitFor(() => {
      expect(within(card).getByTestId("project-thumbnail"))
        .toHaveAttribute("data-thumbnail-status", "ready");
    });
    const firstImage = within(card).getByTestId("project-thumbnail-image");
    expect(firstImage.getAttribute("alt")).toMatch(
      new RegExp(`Projekt z miniaturą.*wersja ${doc.manifest.revision}`),
    );
    expect(firstImage.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    expect(projectShapes).toHaveBeenCalledTimes(1);
    expect(projectShapes.mock.calls[0]![0].manifest.pages).toHaveLength(1);

    openProjectMenu(card);
    fireEvent.click(within(card).getByTestId("rename-project-button"));
    const input = screen.getByTestId("rename-dialog-input");
    fireEvent.change(input, { target: { value: "Nowa nazwa miniatury" } });
    fireEvent.click(screen.getByTestId("rename-dialog-save"));
    await waitFor(() => {
      expect(screen.getByTestId("project-title")).toHaveTextContent("Nowa nazwa miniatury");
      expect(screen.getByTestId("project-card")).toHaveAttribute(
        "data-document-revision",
        String(doc.manifest.revision + 1),
      );
    });
    const renamedCard = screen.getByTestId("project-card");
    expect(renamedCard).toHaveAttribute("data-storage-revision", "2");
    expect(renamedCard.getAttribute("data-thumbnail-key")).not.toBe(firstKey);
    const renamedSummary = (await repository.listProjects()).value[0]!;
    expect(renamedCard).toHaveAttribute("data-thumbnail-key", projectThumbnailKey(renamedSummary));
    await waitFor(() => {
      expect(within(renamedCard).getByTestId("project-thumbnail"))
        .toHaveAttribute("data-thumbnail-status", "ready");
    });
    expect(projectShapes).toHaveBeenCalledTimes(2);
  });

  it("shows an honest unavailable preview when WASM fails and keeps project actions", async () => {
    const repository = createTestRepository();
    await repository.createProject({
      title: "Awaria miniatur",
      initialDocument: documentWithEllipse().value,
    });
    const loadRenderer = vi.fn(async () => {
      throw new Error("HTTP 500 /lh_adapter.wasm");
    });
    renderApp(repository, loadRenderer);

    const card = await screen.findByTestId("project-card");
    await waitFor(() => {
      const preview = within(card).getByTestId("project-thumbnail");
      expect(preview).toHaveAttribute("data-thumbnail-status", "unavailable");
      expect(preview).toHaveAttribute("data-thumbnail-reason", "renderer-unavailable");
    });
    expect(within(card).getByTestId("project-thumbnail-unavailable")).toHaveTextContent("Podgląd niedostępny");
    expect(within(card).queryByTestId("project-thumbnail-image")).not.toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Awaria miniatur" })).toBeInTheDocument();
    openProjectMenu(card);
    expect(within(card).getByRole("menuitem", { name: /Zmień nazwę/i })).toBeInTheDocument();
  });

  it("shows an honest empty preview without loading WASM for a blank first page", async () => {
    const repository = createTestRepository();
    await seedProject(repository, "Pusty projekt");
    const loadRenderer = vi.fn(async () => fakeThumbnailRenderer().renderer);
    renderApp(repository, loadRenderer);

    const card = await screen.findByTestId("project-card");
    await waitFor(() => {
      expect(within(card).getByTestId("project-thumbnail"))
        .toHaveAttribute("data-thumbnail-status", "unavailable");
      expect(within(card).getByTestId("project-thumbnail"))
        .toHaveAttribute("data-thumbnail-reason", "empty");
    });
    expect(within(card).getByTestId("project-thumbnail-unavailable")).toHaveTextContent("Pusta strona");
    expect(loadRenderer).not.toHaveBeenCalled();
  });

  it("exports recovery json as a download", async () => {
    const repository = createTestRepository();
    await seedProject(repository, "Eksport");
    renderApp(repository);
    await waitFor(() => {
      expect(screen.getByTestId("project-title")).toHaveTextContent("Eksport");
    });

    const clicks: HTMLAnchorElement[] = [];
    const spy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      clicks.push(this as HTMLAnchorElement);
    });

    openProjectMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /Pobierz kopię odzyskiwania/i }));
    await waitFor(() => {
      expect(clicks.length).toBeGreaterThan(0);
    });
    const anchor = clicks[clicks.length - 1];
    expect(anchor.download).toContain("layouthero-recovery");
    expect(anchor.download).toMatch(/\.json$/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    spy.mockRestore();
  });
});

describe("NewProject route (M1-07)", () => {
  it("renders an enabled form and creates a project on submit", async () => {
    const repository = createTestRepository();
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            { path: "/projects/new", element: <NewProject repository={repository} /> },
            { path: "/p/:projectId/plan", element: <Plan /> },
            { path: "/p/:projectId/design/:pageId", element: <DesignLanding /> },
          ],
          { initialEntries: ["/projects/new"] },
        )}
      />,
    );
    expect(screen.getByRole("heading", { name: /Nowy projekt/i })).toBeInTheDocument();
    expect(screen.getByText(/Konto i AI nie są potrzebne/i)).toBeInTheDocument();

    const button = screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i });
    const input = screen.getByLabelText(/Nazwa projektu/i);
    fireEvent.change(input, { target: { value: "Nowy pusty projekt" } });

    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Widok Design/i })).toBeInTheDocument();
    });
    const summaries = await act(async () => {
      return await repository.listProjects();
    });
    expect(summaries.value).toHaveLength(1);
    expect(summaries.value[0].title).toBe("Nowy pusty projekt");
  });

  it("creates a project from the website example and preserves document structure", async () => {
    const idbEnv = new MockIndexedDbEnvironment();
    const bus = createMockBroadcastChannelBus();
    let tick = 0;
    const now = () => new Date(Date.UTC(2026, 11, 17, 12, 0, tick++));
    const repository = createCheckpointRepository({
      dbName: "layouthero-components-test",
      tabId: "tab-components",
      indexedDB: idbEnv.factory,
      broadcastChannelFactory: bus,
      now,
    });
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            { path: "/projects/new", element: <NewProject repository={repository} /> },
            { path: "/p/:projectId/plan", element: <Plan /> },
            { path: "/p/:projectId/design/:pageId", element: <DesignLanding /> },
          ],
          { initialEntries: ["/projects/new"] },
        )}
      />,
    );

    const input = screen.getByLabelText(/Nazwa projektu/i);
    fireEvent.change(input, { target: { value: "Moja strona" } });

    // Select the example with pictures
    fireEvent.click(screen.getByTestId("starter-option-example-landing"));

    fireEvent.click(screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Widok Design/i })).toBeInTheDocument();
    });

    const summaries = await act(async () => {
      return await repository.listProjects();
    });
    expect(summaries.value).toHaveLength(1);
    expect(summaries.value[0].title).toBe("Moja strona");
    // The plan of the example comes with it, under the name the person gave.
    const plan = await repository.getProjectBrief(summaries.value[0].projectId);
    expect(plan.ok && (plan.value?.brief as { title: string; requirements: unknown[] })).toMatchObject({ title: "Moja strona", requirements: [{}, {}] });

    // Reopen with new repository instance (simulate reload)
    const repoB = createCheckpointRepository({
      dbName: "layouthero-components-test",
      tabId: "tab-reload",
      indexedDB: idbEnv.factory,
      broadcastChannelFactory: bus,
      now,
    });

    const reopened = await act(async () => {
      return await repoB.open(summaries.value[0].projectId);
    });
    expect(reopened.ok).toBe(true);
    if (reopened.ok) {
      const doc = reopened.value.document;
      expect(doc.manifest.title).toBe("Moja strona");
      expect(doc.manifest.pages).toHaveLength(1);
      const page = doc.manifest.pages[0]!;
      expect(page.name).toBe("Strona główna");
      expect(page.nodes.length).toBeGreaterThan(0);
      // Verify asset references are preserved
      const assetRefs = page.nodes.filter((n) => n.asset_ref).map((n) => n.asset_ref);
      expect(assetRefs.length).toBeGreaterThan(0);
      const stored = await repoB.listProjectAssets(reopened.value.projectId);
      expect(stored.ok).toBe(true);
      if (stored.ok) {
        expect(stored.value.rejected).toEqual([]);
        expect(new Set(stored.value.assets.map((asset) => asset.sha256))).toEqual(
          new Set(assetRefs.filter((ref): ref is string => typeof ref === "string")),
        );
        expect(new TextDecoder().decode(stored.value.assets[0]!.bytes)).toContain("<svg");
        expect(stored.value.assets[0]!.license).toBe("CC0-1.0");
      }
    }
  });

  it("creates a project from the dashboard example and preserves component instances", async () => {
    const repository = createTestRepository();
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            { path: "/projects/new", element: <NewProject repository={repository} /> },
            { path: "/p/:projectId/plan", element: <Plan /> },
            { path: "/p/:projectId/design/:pageId", element: <DesignLanding /> },
          ],
          { initialEntries: ["/projects/new"] },
        )}
      />,
    );

    const input = screen.getByLabelText(/Nazwa projektu/i);
    fireEvent.change(input, { target: { value: "Mój Sklep" } });

    fireEvent.click(screen.getByTestId("starter-option-example-dashboard"));
    fireEvent.click(screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Widok Design/i })).toBeInTheDocument();
    });

    const summaries = await act(async () => {
      return await repository.listProjects();
    });
    expect(summaries.value[0].title).toBe("Mój Sklep");

    const reopened = await act(async () => {
      return await repository.open(summaries.value[0].projectId);
    });
    expect(reopened.ok).toBe(true);
    if (reopened.ok) {
      const doc = reopened.value.document;
      expect(doc.manifest.pages[0]!.name).toBe("Przegląd");
      // Verify component instances exist
      const instances = doc.manifest.pages[0]!.nodes.filter((n) => n.kind === "instance");
      expect(instances.length).toBeGreaterThan(0);
      expect(doc.components).toHaveLength(1);
      expect(doc.components[0]!.name).toBe("Przycisk");
    }
  });

  it("creates a project from the phone example with mobile breakpoint", async () => {
    const repository = createTestRepository();
    render(
      <RouterProvider
        router={createMemoryRouter(
          [
            { path: "/projects/new", element: <NewProject repository={repository} /> },
            { path: "/p/:projectId/plan", element: <Plan /> },
            { path: "/p/:projectId/design/:pageId", element: <DesignLanding /> },
          ],
          { initialEntries: ["/projects/new"] },
        )}
      />,
    );

    const input = screen.getByLabelText(/Nazwa projektu/i);
    fireEvent.change(input, { target: { value: "Moja Apka" } });

    fireEvent.click(screen.getByTestId("starter-option-example-mobile"));
    fireEvent.click(screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Widok Design/i })).toBeInTheDocument();
    });

    const summaries = await act(async () => {
      return await repository.listProjects();
    });
    expect(summaries.value[0].title).toBe("Moja Apka");

    const reopened = await act(async () => {
      return await repository.open(summaries.value[0].projectId);
    });
    expect(reopened.ok).toBe(true);
    if (reopened.ok) {
      const doc = reopened.value.document;
      expect(doc.manifest.pages[0]!.name).toBe("Wędrówka");
      const rootFrame = doc.manifest.pages[0]!.nodes.find((n) => n.id.value === doc.manifest.pages[0]!.ordered_root_ids[0]!.value);
      expect(rootFrame).toBeDefined();
      expect(rootFrame!.geometry.width).toBe(390); // Mobile breakpoint width
    }
  });
});

describe("D36 Home .lhproj import lands in Design (UX01)", () => {
  const fixturesDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../../packages/core/src/__fixtures__",
  );
  function archiveFile(name: string): File {
    const bytes = new Uint8Array(fs.readFileSync(path.join(fixturesDir, name)));
    const file = new File([bytes], name, { type: "application/octet-stream" });
    // jsdom's File may not implement arrayBuffer(); the hook only needs the bytes.
    if (typeof file.arrayBuffer !== "function") {
      Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer.slice(0) });
    }
    return file;
  }
  async function importFile(file: File) {
    const input = screen.getByLabelText("Plik archiwum .lhproj") as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });
  }

  it("opens the imported project in Design on its first page when the import is clean", async () => {
    const repository = createTestRepository();
    renderApp(repository);
    await waitFor(() => expect(screen.getByText(/Nie masz jeszcze lokalnych projektów/i)).toBeInTheDocument());
    await importFile(archiveFile("archive-v1-doc-v1.lhproj"));
    const landing = await screen.findByTestId("landing-path");
    const summaries = await repository.listProjects();
    if (!summaries.ok) throw new Error(summaries.error.message);
    expect(summaries.value).toHaveLength(1);
    const opened = await repository.open(summaries.value[0]!.projectId);
    if (!opened.ok) throw new Error(opened.error.message);
    expect(landing.textContent).toBe(
      `/p/${opened.value.projectId}/design/${opened.value.document.manifest.pages[0]!.id.value}`,
    );
  });

  it("shows the importer's diagnostics in Polish first, then opens Design with one action", async () => {
    const repository = createTestRepository();
    renderApp(repository);
    await waitFor(() => expect(screen.getByText(/Nie masz jeszcze lokalnych projektów/i)).toBeInTheDocument());
    await importFile(archiveFile("archive-v0-doc-v0.lhproj"));
    const report = await screen.findByTestId("import-report");
    expect(screen.queryByTestId("landing-path")).toBeNull();
    expect(report.textContent).toContain("starszym formacie");
    expect(report.textContent).toContain("archive:verify-v0, document:0->1, archive:0->1");
    const open = within(report).getByRole("button", { name: "Otwórz w Design" });
    expect(document.activeElement).toBe(open);
    fireEvent.click(open);
    const landing = await screen.findByTestId("landing-path");
    expect(landing.textContent).toMatch(/^\/p\/[^/]+\/design\/[^/]+$/);
  });

  it("can stay on the list after the report, and the project is listed", async () => {
    renderApp(createTestRepository());
    await waitFor(() => expect(screen.getByText(/Nie masz jeszcze lokalnych projektów/i)).toBeInTheDocument());
    await importFile(archiveFile("archive-v0-doc-v0.lhproj"));
    const report = await screen.findByTestId("import-report");
    fireEvent.click(within(report).getByRole("button", { name: "Zostań na liście projektów" }));
    expect(screen.queryByTestId("import-report")).toBeNull();
    expect(screen.queryByTestId("landing-path")).toBeNull();
    expect(screen.getByTestId("projects-notice").textContent).toContain("Zaimportowano projekt");
  });

  it("a failed import keeps the error banner, stays on Home and creates nothing", async () => {
    const repository = createTestRepository();
    renderApp(repository);
    await waitFor(() => expect(screen.getByText(/Nie masz jeszcze lokalnych projektów/i)).toBeInTheDocument());
    await importFile(new File([new Uint8Array([1, 2, 3, 4])], "zly.lhproj"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/\S/);
    expect(screen.queryByTestId("landing-path")).toBeNull();
    expect(screen.queryByTestId("import-report")).toBeNull();
    const summaries = await repository.listProjects();
    expect(summaries.ok && summaries.value.length).toBe(0);
  });
});

it("opens no menu that would close by itself: until the list is read, Import cannot be pressed", async () => {
  const repository = createTestRepository();
  const list = repository.listProjects.bind(repository);
  let read = (): void => undefined;
  const asked = new Promise<void>((done) => (read = done));
  repository.listProjects = async () => {
    await asked;
    return list();
  };
  renderApp(repository);
  expect(await screen.findByTestId("projects-loading")).toBeVisible();
  // It keeps its place in the header, unseen.
  expect(screen.getByTestId("projects-import")).not.toBeVisible();
  await act(async () => read());
  await waitFor(() => expect(screen.getByTestId("projects-import")).toBeVisible());
  expect(screen.getByTestId("projects-import").closest(".lh-projects-empty")).not.toBeNull();
});

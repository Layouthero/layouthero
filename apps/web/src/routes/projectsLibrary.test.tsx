// UX03: project organisation on /projects: stars, folders, moving, search and URL state (jsdom).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { StorageError, createCheckpointRepository, type IndexedDbCheckpointRepository } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { Shell } from "../components/Shell";
import { Projects } from "./Projects";

function createTestRepository(): IndexedDbCheckpointRepository {
  const env = new MockIndexedDbEnvironment();
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-ux03-ui",
    tabId: "tab-ux03-ui",
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 17, 12, 0, tick++)),
  });
}

async function seed(repository: IndexedDbCheckpointRepository, ...titles: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const title of titles) {
    const created = await repository.createProject({ title });
    if (!created.ok) throw new Error(created.error.message);
    ids.push(created.value.projectId);
  }
  return ids;
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

function renderProjects(repository: IndexedDbCheckpointRepository, entry = "/projects") {
  const router = createMemoryRouter(
    [
      {
        path: "/projects",
        element: (
          <Shell project={{ name: "Project", branch: "main" }} theme="light" onThemeToggle={vi.fn()}>
            <LocationProbe />
            <Projects repository={repository} />
          </Shell>
        ),
      },
    ],
    { initialEntries: [entry] },
  );
  return { ...render(<RouterProvider router={router} />), router };
}

const sidebar = () => screen.getByRole("complementary", { name: "Panel boczny projektów" });
const cards = () => screen.queryAllByTestId("project-card");
const titles = () => cards().map((card) => within(card).getByTestId("project-title").textContent);
const cardFor = (title: string) => {
  const card = cards().find((item) => within(item).getByTestId("project-title").textContent === title);
  if (!card) throw new Error(`no card ${title}`);
  return card;
};
const location = () => screen.getByTestId("location").textContent;

async function waitForProjects(count: number) {
  await waitFor(() => expect(cards()).toHaveLength(count));
  await waitFor(() => expect(within(sidebar()).getByTestId("folder-new")).toBeEnabled());
}

async function createFolderInline(name: string) {
  fireEvent.click(within(sidebar()).getByTestId("folder-new"));
  const input = await within(sidebar()).findByTestId("folder-name-input");
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: name } });
  fireEvent.submit(input.closest("form")!);
  return await within(sidebar()).findByRole("link", { name: new RegExp(`^${name}`) });
}

afterEach(() => vi.restoreAllMocks());

describe("stars", () => {
  it("toggles with aria-pressed, counts under Ulubione, filters the section and persists", async () => {
    const repository = createTestRepository();
    await seed(repository, "Baner wiosna", "Cennik");
    renderProjects(repository);
    await waitForProjects(2);

    const star = within(cardFor("Cennik")).getByTestId("project-star");
    expect(star).toHaveAttribute("aria-pressed", "false");
    expect(star).toHaveAccessibleName("Ulubiony: Cennik");
    star.focus();
    fireEvent.click(star);
    await waitFor(() => expect(within(cardFor("Cennik")).getByTestId("project-star")).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByTestId("projects-announce")).toHaveTextContent("Dodano „Cennik” do ulubionych.");
    // The toggle keeps focus (the list is not reloaded under the user).
    expect(within(cardFor("Cennik")).getByTestId("project-star")).toHaveFocus();
    expect(within(sidebar()).getByRole("link", { name: /^Ulubione/ })).toHaveTextContent("1");

    fireEvent.click(within(sidebar()).getByRole("link", { name: /^Ulubione/ }));
    await waitFor(() => expect(titles()).toEqual(["Cennik"]));
    expect(location()).toBe("/projects?view=starred");
    expect(within(sidebar()).getByRole("link", { name: /^Ulubione/ })).toHaveAttribute("aria-current", "page");
    expect(within(sidebar()).getByRole("link", { name: "Wszystkie projekty" })).not.toHaveAttribute("aria-current");

    const stored = await repository.listLibrary();
    expect(stored.ok && Object.values(stored.value.meta).filter((row) => row.starred).length).toBe(1);

    fireEvent.click(within(cardFor("Cennik")).getByTestId("project-star"));
    await screen.findByTestId("projects-empty-starred");
    expect(screen.getByText("Nie masz jeszcze ulubionych projektów.")).toBeInTheDocument();
    expect(screen.getByTestId("projects-announce")).toHaveTextContent("Usunięto „Cennik” z ulubionych.");
  });

  it("reports a storage failure with the existing storage message and leaves the star as it was", async () => {
    const repository = createTestRepository();
    await seed(repository, "Cennik");
    vi.spyOn(repository, "setProjectStarred").mockResolvedValue({
      ok: false,
      error: new StorageError("QUOTA_EXCEEDED", "quota"),
    });
    renderProjects(repository);
    await waitForProjects(1);
    fireEvent.click(within(cardFor("Cennik")).getByTestId("project-star"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/limit/i);
    expect(within(cardFor("Cennik")).getByTestId("project-star")).toHaveAttribute("aria-pressed", "false");
  });
});

describe("folders", () => {
  it("creates a folder inline: focus goes to the field, then to the new folder; names are validated", async () => {
    const repository = createTestRepository();
    await seed(repository, "Baner wiosna");
    renderProjects(repository);
    await waitForProjects(1);
    expect(within(sidebar()).getByTestId("folders-empty")).toBeInTheDocument();

    const link = await createFolderInline("Klienci");
    await waitFor(() => expect(link).toHaveFocus());
    expect(link).toHaveTextContent("0");
    expect(screen.getByTestId("projects-announce")).toHaveTextContent("Utworzono folder „Klienci”.");

    // Empty, duplicate (case-insensitive) and too long names are refused in place, with an alert.
    fireEvent.click(within(sidebar()).getByTestId("folder-new"));
    const input = await within(sidebar()).findByTestId("folder-name-input");
    fireEvent.submit(input.closest("form")!);
    expect(await within(sidebar()).findByTestId("folder-name-error")).toHaveTextContent("Podaj nazwę folderu.");
    expect(input).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(input, { target: { value: "klienci" } });
    expect(within(sidebar()).queryByTestId("folder-name-error")).not.toBeInTheDocument();
    fireEvent.submit(input.closest("form")!);
    expect(await within(sidebar()).findByTestId("folder-name-error")).toHaveTextContent("Folder o takiej nazwie już istnieje.");
    fireEvent.change(input, { target: { value: "x".repeat(65) } });
    fireEvent.submit(input.closest("form")!);
    expect(await within(sidebar()).findByTestId("folder-name-error")).toHaveTextContent("najwyżej 64 znaków");

    // Esc cancels and returns focus to "Nowy folder".
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(within(sidebar()).getByTestId("folder-new")).toHaveFocus());
    expect(within(sidebar()).queryByTestId("folder-name-input")).not.toBeInTheDocument();
    const library = await repository.listLibrary();
    expect(library.ok && library.value.folders.map((folder) => folder.name)).toEqual(["Klienci"]);
  });

  it("renames a folder from its menu, inline, and keeps focus on the folder", async () => {
    const repository = createTestRepository();
    await seed(repository, "Baner wiosna");
    renderProjects(repository);
    await waitForProjects(1);
    await createFolderInline("Klienci");

    fireEvent.click(within(sidebar()).getByTestId("folder-menu-button"));
    expect(screen.getByRole("menu", { name: "Akcje folderu „Klienci”" })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("folder-rename"));
    const input = await within(sidebar()).findByTestId("folder-name-input");
    expect(input).toHaveValue("Klienci");
    expect(input).toHaveAccessibleName("Nowa nazwa folderu „Klienci”");
    fireEvent.change(input, { target: { value: "Klienci 2027" } });
    fireEvent.submit(input.closest("form")!);
    const renamed = await within(sidebar()).findByRole("link", { name: /^Klienci 2027/ });
    await waitFor(() => expect(renamed).toHaveFocus());
    expect(screen.getByTestId("projects-announce")).toHaveTextContent("Zmieniono nazwę folderu na „Klienci 2027”.");
  });

  it("deleting a folder confirms first and moves its projects back to no folder; it never deletes projects", async () => {
    const repository = createTestRepository();
    const [a, b] = await seed(repository, "Baner wiosna", "Cennik");
    const folder = await repository.createFolder("Klienci");
    if (!folder.ok) throw new Error("folder");
    await repository.setProjectFolder(a!, folder.value.id);
    await repository.setProjectFolder(b!, folder.value.id);
    renderProjects(repository);
    await waitForProjects(2);
    expect(within(sidebar()).getByTestId("folder-link")).toHaveTextContent("2");
    fireEvent.click(within(sidebar()).getByTestId("folder-menu-button"));
    fireEvent.click(screen.getByTestId("folder-delete"));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Usunąć folder?");
    // Nothing is deleted before the confirmation; Cancel is the focused, safe action.
    expect((await repository.listLibrary()).ok).toBe(true);
    await waitFor(() => expect(screen.getByTestId("folder-delete-cancel")).toHaveFocus());
    fireEvent.click(screen.getByTestId("folder-delete-cancel"));
    expect(within(sidebar()).getByTestId("folder-link")).toBeInTheDocument();

    fireEvent.click(within(sidebar()).getByTestId("folder-menu-button"));
    fireEvent.click(screen.getByTestId("folder-delete"));
    const body = await screen.findByTestId("folder-delete-body");
    expect(body).toHaveTextContent("Projekty z tego folderu (2) wrócą do widoku „Bez folderu”.");
    expect(body).toHaveTextContent("Żaden projekt nie zostanie usunięty.");
    fireEvent.click(screen.getByTestId("folder-delete-confirm"));

    await waitFor(() => expect(within(sidebar()).queryByTestId("folder-link")).not.toBeInTheDocument());
    expect(titles().sort()).toEqual(["Baner wiosna", "Cennik"]);
    const projects = await repository.listProjects();
    expect(projects.ok && projects.value).toHaveLength(2);
    const library = await repository.listLibrary();
    expect(library.ok && Object.values(library.value.meta).every((row) => row.folderId === null)).toBe(true);
    await waitFor(() => expect(within(sidebar()).getByTestId("folder-new")).toHaveFocus());
    expect(screen.getByTestId("projects-announce")).toHaveTextContent("Usunięto folder „Klienci”. Projekty (2) wróciły do widoku „Bez folderu”.");
  });
});

describe("moving a project", () => {
  it("moves via the card menu with the keyboard: a list that moves with the arrows and Enter", async () => {
    const repository = createTestRepository();
    await seed(repository, "Baner wiosna", "Cennik");
    renderProjects(repository);
    await waitForProjects(2);
    await createFolderInline("Klienci");
    await createFolderInline("Wewnętrzne");

    fireEvent.click(within(cardFor("Cennik")).getByTestId("project-menu-button"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Przenieś do folderu…" }));
    const list = await screen.findByRole("listbox", { name: "Foldery docelowe" });
    await waitFor(() => expect(list).toHaveFocus());
    const options = within(list).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["Bez folderu(obecny)", "Klienci", "Wewnętrzne"]);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(list, { key: "ArrowDown" });
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(list.getAttribute("aria-activedescendant")).toBe(options[2]!.id);
    fireEvent.keyDown(list, { key: "Enter" });

    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(screen.getByTestId("projects-announce")).toHaveTextContent("Przeniesiono „Cennik” do folderu „Wewnętrzne”.");
    expect(within(cardFor("Cennik")).getByTestId("project-folder")).toHaveTextContent("Folder: Wewnętrzne");
    expect(within(sidebar()).getByRole("link", { name: /^Wewnętrzne/ })).toHaveTextContent("1");

    fireEvent.click(within(sidebar()).getByRole("link", { name: /^Wewnętrzne/ }));
    await waitFor(() => expect(titles()).toEqual(["Cennik"]));
    fireEvent.click(within(sidebar()).getByRole("link", { name: /^Klienci/ }));
    await screen.findByTestId("projects-empty-folder");
    expect(screen.getByText("Ten folder jest pusty.")).toBeInTheDocument();

    // Back out of the folder: "Bez folderu" is the first target and Escape cancels without moving.
    fireEvent.click(within(sidebar()).getByRole("link", { name: /^Wewnętrzne/ }));
    await waitFor(() => expect(titles()).toEqual(["Cennik"]));
    fireEvent.click(within(cardFor("Cennik")).getByTestId("project-menu-button"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Przenieś do folderu…" }));
    const second = await screen.findByRole("listbox");
    fireEvent.keyDown(second, { key: "Home" });
    fireEvent.keyDown(second, { key: "Enter" });
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    await screen.findByTestId("projects-empty-folder");
    const library = await repository.listLibrary();
    expect(library.ok && Object.values(library.value.meta).filter((row) => row.folderId !== null)).toHaveLength(0);
  });

  it("accepts a card dropped on a folder, and ignores other drags", async () => {
    const repository = createTestRepository();
    const [, cennik] = await seed(repository, "Baner wiosna", "Cennik");
    renderProjects(repository);
    await waitForProjects(2);
    const folder = await createFolderInline("Klienci");
    const item = folder.closest("li")!;

    const store: Record<string, string> = {};
    const transfer = {
      types: ["Files"],
      setData: (type: string, value: string) => {
        store[type] = value;
        transfer.types = [type];
      },
      getData: (type: string) => store[type] ?? "",
      dropEffect: "none",
      effectAllowed: "all",
    };
    fireEvent.dragStart(cardFor("Cennik"), { dataTransfer: transfer });
    expect(cardFor("Cennik")).toHaveAttribute("data-dragging", "true");
    fireEvent.dragOver(item, { dataTransfer: transfer });
    expect(item).toHaveAttribute("data-drop-active", "true");
    fireEvent.drop(item, { dataTransfer: transfer });
    await waitFor(() => expect(within(cardFor("Cennik")).getByTestId("project-folder")).toHaveTextContent("Klienci"));
    const library = await repository.listLibrary();
    expect(library.ok && library.value.meta[cennik!]?.folderId).toBe(library.ok ? library.value.folders[0]!.id : "");

    // A foreign drag (files, text) is not a project and must not move anything.
    const foreign = { types: ["Files"], getData: () => "", dropEffect: "none" };
    fireEvent.drop(item, { dataTransfer: foreign });
    expect(item).not.toHaveAttribute("data-drop-active");
    expect(await repository.listLibrary()).toEqual(library);
  });
});

describe("search and URL state", () => {
  it("filters names across all projects, keeps ?q= in the URL and clears it", async () => {
    const repository = createTestRepository();
    const [, cennik] = await seed(repository, "Baner wiosna", "Cennik", "Baner lato");
    await repository.setProjectStarred(cennik!, true);
    renderProjects(repository, "/projects?view=starred");
    await waitFor(() => expect(titles()).toEqual(["Cennik"]));

    const search = screen.getByTestId("projects-search");
    fireEvent.change(search, { target: { value: "baner" } });
    // The search box is global: it finds projects outside the selected section.
    await waitFor(() => expect(titles().sort()).toEqual(["Baner lato", "Baner wiosna"]));
    expect(location()).toBe("/projects?view=starred&q=baner");
    expect(screen.getByTestId("projects-result-count")).toHaveTextContent("Wyświetlane projekty: 2 z 3 dla „baner”");

    fireEvent.change(search, { target: { value: "xyz" } });
    await screen.findByTestId("projects-no-results");
    fireEvent.keyDown(search, { key: "Escape" });
    await waitFor(() => expect(location()).toBe("/projects?view=starred"));
    await waitFor(() => expect(titles()).toEqual(["Cennik"]));
  });

  it("restores the search and the section from the URL (linkable views)", async () => {
    const repository = createTestRepository();
    const [a, b] = await seed(repository, "Baner wiosna", "Cennik");
    const folder = await repository.createFolder("Klienci");
    if (!folder.ok) throw new Error("folder");
    await repository.setProjectFolder(b!, folder.value.id);
    void a;

    renderProjects(repository, `/projects?view=${encodeURIComponent(`folder:${folder.value.id}`)}`);
    await waitFor(() => expect(titles()).toEqual(["Cennik"]));
    expect(screen.getByTestId("projects-view-title")).toHaveTextContent("Klienci");
    expect(within(sidebar()).getByTestId("folder-link")).toHaveAttribute("aria-current", "page");
  });

  it("opens the search with q from the URL, and falls back to all projects for a folder that no longer exists", async () => {
    const repository = createTestRepository();
    await seed(repository, "Baner wiosna", "Cennik");
    renderProjects(repository, "/projects?view=folder:gone&q=cen");
    await waitFor(() => expect(titles()).toEqual(["Cennik"]));
    expect(screen.getByTestId("projects-search")).toHaveValue("cen");
    expect(screen.getByTestId("projects-view-title")).toHaveTextContent("Wszystkie projekty");
  });

  it("the registry shortcut (/) focuses the search, and typing a slash in a text field does not", async () => {
    const repository = createTestRepository();
    await seed(repository, "Baner wiosna");
    renderProjects(repository);
    await waitForProjects(1);
    const search = screen.getByTestId("projects-search");
    expect(search).toHaveAttribute("aria-keyshortcuts", "/");
    expect(search).not.toHaveFocus();
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }));
    });
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: "a" } });
    fireEvent.keyDown(search, { key: "/" });
    expect(search).toHaveValue("a");
  });
});

describe("Ostatnie", () => {
  it("lists the 8 most recently opened projects, newest first", async () => {
    const repository = createTestRepository();
    const ids = await seed(repository, ...Array.from({ length: 10 }, (_, i) => `Projekt ${i}`));
    for (const [index, id] of ids.entries()) {
      await repository.markProjectOpened(id, new Date(Date.UTC(2026, 11, 20, 12, index)));
    }
    renderProjects(repository, "/projects?view=recent");
    await waitFor(() => expect(cards()).toHaveLength(8));
    expect(titles()).toEqual(["Projekt 9", "Projekt 8", "Projekt 7", "Projekt 6", "Projekt 5", "Projekt 4", "Projekt 3", "Projekt 2"]);
    expect(within(sidebar()).getByRole("link", { name: /^Ostatnie/ })).toHaveTextContent("8");
  });
});

describe("sidebar on a narrow screen", () => {
  it("the mobile drawer carries the same sections and closes when one is chosen", async () => {
    const repository = createTestRepository();
    await seed(repository, "Baner wiosna");
    renderProjects(repository);
    await waitForProjects(1);
    await createFolderInline("Klienci");

    fireEvent.click(screen.getByRole("button", { name: "Otwórz menu" }));
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByRole("link", { name: /^Ostatnie/ })).toBeInTheDocument();
    expect(within(drawer).getByRole("link", { name: /^Ulubione/ })).toBeInTheDocument();
    const folderLink = within(drawer).getByRole("link", { name: /^Klienci/ });
    fireEvent.click(folderLink);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(location()).toMatch(/^\/projects\?view=folder%3A/);
  });
});

describe("Kosz in the left bar (OCENA1 no. 25)", () => {
  const trashRow = () => within(sidebar()).getByTestId("library-trash");

  it("the notice about a moved project takes it back at once; the bin has its own title and a picture of each project", async () => {
    const repository = createTestRepository();
    const [, second] = await seed(repository, "Baner wiosna", "Cennik");
    renderProjects(repository);
    await waitForProjects(2);
    const remove = async () => {
      fireEvent.click(within(cardFor("Cennik")).getByTestId("project-menu-button"));
      fireEvent.click(await screen.findByTestId("delete-project-button"));
      fireEvent.click(screen.getByTestId("delete-confirm"));
      await waitFor(() => expect(trashRow()).toHaveTextContent(/^Kosz1$/));
    };
    await remove();
    const notice = screen.getByTestId("projects-notice");
    fireEvent.click(within(notice).getByRole("button", { name: "Cofnij" }));
    await waitForProjects(2);
    expect((await repository.open(second!)).ok).toBe(true);
    expect(screen.queryByTestId("undo-trash-button")).toBeNull();

    await remove();
    fireEvent.click(trashRow());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Kosz");
    expect(within(screen.getByTestId("trash-item")).getByTestId("project-thumbnail")).toBeInTheDocument();
    // Still there, on the page where the project now is.
    expect(screen.getByTestId("undo-trash-button")).toBeEnabled();
    const read = await repository.readTrashedProject(second!);
    expect(read.ok && read.value.document.manifest.title).toBe("Cennik");
    expect((await repository.listTrash())).toMatchObject({ ok: true, value: [{ projectId: second, trashRevision: 1 }] });
  });

  it("a command that needs another project says so", async () => {
    const repository = createTestRepository();
    await seed(repository, "Sam");
    renderProjects(repository);
    await waitForProjects(1);
    fireEvent.click(within(cardFor("Sam")).getByTestId("project-menu-button"));
    expect(await screen.findByTestId("move-section-button")).toHaveTextContent("Przenieś sekcję (potrzebny drugi projekt)");
  });

  it("counts the projects in the bin, opens them, and a project given back is on the list again", async () => {
    const repository = createTestRepository();
    const [, second] = await seed(repository, "Baner wiosna", "Cennik");
    renderProjects(repository);
    await waitForProjects(2);
    expect(trashRow()).toHaveTextContent(/^Kosz0$/);

    const card = cardFor("Cennik");
    fireEvent.click(within(card).getByTestId("project-menu-button"));
    fireEvent.click(within(card).getByTestId("delete-project-button"));
    fireEvent.click(screen.getByTestId("delete-confirm"));
    await waitFor(() => expect(trashRow()).toHaveTextContent(/^Kosz1$/));

    fireEvent.click(trashRow());
    expect(location()).toBe("/projects?view=trash");
    expect(trashRow()).toHaveAttribute("aria-current", "page");
    expect(screen.getByTestId("projects-view-title")).toHaveTextContent("Kosz");
    expect(cards()).toHaveLength(0);
    expect(screen.queryByTestId("projects-search")).toBeNull();
    const item = screen.getByTestId("trash-item");
    expect(item).toHaveAttribute("data-project-id", second);
    fireEvent.click(within(item).getByTestId("restore-trash-button"));
    await waitFor(() => expect(screen.getByTestId("projects-trash-empty")).toHaveTextContent("Kosz jest pusty."));
    expect(trashRow()).toHaveTextContent(/^Kosz0$/);
    expect((await repository.open(second!)).ok).toBe(true);
    fireEvent.click(within(sidebar()).getByRole("link", { name: "Wszystkie projekty" }));
    await waitFor(() => expect(titles().sort()).toEqual(["Baner wiosna", "Cennik"]));
  });

  it("the last project in the bin can be reached when the list has no other project", async () => {
    const repository = createTestRepository();
    const [only] = await seed(repository, "Cennik");
    const stored = await repository.listProjects();
    if (!stored.ok) throw new Error(stored.error.message);
    await repository.moveProjectToTrash({ projectId: only!, expectedRevision: stored.value[0]!.revision });
    renderProjects(repository, "/projects?view=trash");
    expect(await screen.findByTestId("trash-item")).toHaveTextContent("Cennik");
    expect(screen.queryByText("Nie masz jeszcze projektów")).toBeNull();
  });

  it("a list that could not be read is not shown as an empty bin", async () => {
    const repository = createTestRepository();
    vi.spyOn(repository, "listProjects").mockResolvedValue({ ok: false, error: new StorageError("UNAVAILABLE", "no database") } as never);
    renderProjects(repository, "/projects?view=trash");
    expect(await screen.findByTestId("projects-unread")).toBeInTheDocument();
    expect(screen.queryByText("Kosz jest pusty.")).toBeNull();
  });
});

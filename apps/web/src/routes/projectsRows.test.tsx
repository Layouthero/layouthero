// Z8: row layout of /projects (?layout=rows): table, star, actions menu, keyboard open, drag to folder, URL state.
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { createCheckpointRepository, type IndexedDbCheckpointRepository } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { Shell } from "../components/Shell";
import { Projects } from "./Projects";

function createTestRepository(): IndexedDbCheckpointRepository {
  const env = new MockIndexedDbEnvironment();
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-z8-rows",
    tabId: "tab-z8-rows",
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 21, 12, 0, tick++)),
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
  const shell = (children: React.ReactNode) => (
    <Shell project={{ name: "Project", branch: "main" }} theme="light" onThemeToggle={vi.fn()}>
      <LocationProbe />
      {children}
    </Shell>
  );
  const router = createMemoryRouter(
    [
      { path: "/projects", element: shell(<Projects repository={repository} />) },
      { path: "/p/:projectId", element: shell(<div data-testid="opened">otwarty</div>) },
    ],
    { initialEntries: [entry] },
  );
  const view = render(<RouterProvider router={router} />);
  return { ...view, router };
}

const sidebar = () => screen.getByRole("complementary", { name: "Panel boczny projektów" });
const rows = () => screen.queryAllByTestId("project-row");
const rowFor = (title: string) => {
  const row = rows().find((item) => within(item).getByTestId("project-title").textContent === title);
  if (!row) throw new Error(`no row ${title}`);
  return row;
};
const location = () => screen.getByTestId("location").textContent;

afterEach(() => vi.restoreAllMocks());

describe("row layout", () => {
  it("defaults to tiles, switches to a table with ?layout=rows and back, and Back restores the previous layout", async () => {
    const repository = createTestRepository();
    await seed(repository, "Baner wiosna", "Cennik");
    const { router } = renderProjects(repository);
    await waitFor(() => expect(screen.getAllByTestId("project-card")).toHaveLength(2));
    const group = screen.getByRole("group", { name: "Układ listy projektów" });
    expect(within(group).getByRole("button", { name: "Kafelki" })).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getByRole("button", { name: "Wiersze" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("table")).toBeNull();

    fireEvent.click(within(group).getByRole("button", { name: "Wiersze" }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.queryAllByTestId("project-card")).toHaveLength(0);
    expect(location()).toBe("/projects?layout=rows");
    expect(within(group).getByRole("button", { name: "Wiersze" })).toHaveAttribute("aria-pressed", "true");

    const table = screen.getByRole("table", { name: "Lista projektów" });
    const headers = within(table).getAllByRole("columnheader").map((header) => header.textContent);
    expect(headers).toEqual(["Nazwa", "Folder", "Ostatnia zmiana", "Ostatnio otwarty", "Ulubiony", "Akcje"]);

    // Back returns to tiles (the toggle is a history entry); Forward returns to rows.
    await router.navigate(-1);
    await waitFor(() => expect(screen.getAllByTestId("project-card")).toHaveLength(2));
    expect(location()).toBe("/projects");
    await router.navigate(1);
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it("a row shows the picture of its project, as a tile does", async () => {
    const repository = createTestRepository();
    const [id] = await seed(repository, "Cennik");
    renderProjects(repository, "/projects?layout=rows");
    await waitFor(() => expect(rows()).toHaveLength(1));
    const picture = within(rows()[0]!).getByTestId("project-thumbnail");
    expect(picture.closest("th")).toContainElement(within(rows()[0]!).getByTestId("open-project-link"));
    fireEvent.click(picture);
    await waitFor(() => expect(location()).toBe(`/p/${id}`));
  });

  it("restores rows from the URL (reload), and keeps the layout when a section or search changes", async () => {
    const repository = createTestRepository();
    const [, cennik] = await seed(repository, "Baner wiosna", "Cennik");
    await repository.setProjectStarred(cennik!, true);
    renderProjects(repository, "/projects?layout=rows");
    await waitFor(() => expect(rows()).toHaveLength(2));

    fireEvent.click(within(sidebar()).getByRole("link", { name: /^Ulubione/ }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(location()).toBe("/projects?view=starred&layout=rows");
    expect(within(rows()[0]!).getByTestId("project-title")).toHaveTextContent("Cennik");

    fireEvent.change(screen.getByTestId("projects-search"), { target: { value: "Baner" } });
    await waitFor(() => expect(location()).toContain("q=Baner"));
    expect(location()).toContain("layout=rows");
    await waitFor(() => expect(within(rows()[0]!).getByTestId("project-title")).toHaveTextContent("Baner wiosna"));
  });

  it("shows search-empty and section-empty states like tiles", async () => {
    const repository = createTestRepository();
    await seed(repository, "Baner wiosna");
    renderProjects(repository, "/projects?layout=rows");
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.change(screen.getByTestId("projects-search"), { target: { value: "zzz" } });
    await screen.findByTestId("projects-no-results");
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByTestId("projects-search-clear"));
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(within(sidebar()).getByRole("link", { name: /^Ulubione/ }));
    await screen.findByTestId("projects-empty-starred");
  });

  it("row stars, opens by keyboard and carries the card actions menu", async () => {
    const repository = createTestRepository();
    const [, cennik] = await seed(repository, "Baner wiosna", "Cennik");
    renderProjects(repository, "/projects?layout=rows");
    await waitFor(() => expect(rows()).toHaveLength(2));

    const star = within(rowFor("Cennik")).getByTestId("project-star");
    expect(star).toHaveAttribute("aria-pressed", "false");
    star.focus();
    fireEvent.click(star);
    await waitFor(() => expect(within(rowFor("Cennik")).getByTestId("project-star")).toHaveAttribute("aria-pressed", "true"));
    expect(within(rowFor("Cennik")).getByTestId("project-star")).toHaveFocus();
    expect(screen.getByTestId("projects-announce")).toHaveTextContent("Dodano „Cennik” do ulubionych.");

    // Same items as the card menu.
    const menuButton = within(rowFor("Cennik")).getByTestId("project-menu-button");
    expect(menuButton).toHaveAccessibleName("Więcej akcji: Cennik");
    fireEvent.click(menuButton);
    const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
    expect(items).toHaveLength(7);
    expect(items).toContain("Przenieś sekcję do innego projektu…");
    fireEvent.click(await screen.findByTestId("delete-project-button"));
    expect(await screen.findByTestId("delete-confirm")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("delete-cancel"));

    // Enter on the row itself opens the project; Enter on the star only toggles.
    const row = rowFor("Cennik");
    expect(row).toHaveAttribute("tabindex", "0");
    row.focus();
    expect(row).toHaveFocus();
    fireEvent.keyDown(within(row).getByTestId("project-star"), { key: "Enter" });
    expect(screen.queryByTestId("opened")).toBeNull();
    fireEvent.keyDown(row, { key: "Enter" });
    expect(await screen.findByTestId("opened")).toBeInTheDocument();
    expect(location()).toBe(`/p/${encodeURIComponent(cennik!)}`);
  });

  it("opens from the name link", async () => {
    const repository = createTestRepository();
    const [id] = await seed(repository, "Baner wiosna");
    renderProjects(repository, "/projects?layout=rows");
    await waitFor(() => expect(rows()).toHaveLength(1));
    const link = within(rowFor("Baner wiosna")).getByRole("link", { name: "Baner wiosna" });
    expect(link).toHaveAttribute("href", `/p/${encodeURIComponent(id!)}`);
  });

  it("drags a row onto a sidebar folder like a card, and shows the folder column", async () => {
    const repository = createTestRepository();
    const [, cennik] = await seed(repository, "Baner wiosna", "Cennik");
    renderProjects(repository, "/projects?layout=rows");
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(within(sidebar()).getByTestId("folder-new"));
    const input = await within(sidebar()).findByTestId("folder-name-input");
    fireEvent.change(input, { target: { value: "Klienci" } });
    fireEvent.submit(input.closest("form")!);
    const item = (await within(sidebar()).findByRole("link", { name: /^Klienci/ })).closest("li")!;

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
    expect(rowFor("Cennik")).toHaveAttribute("draggable", "true");
    fireEvent.dragStart(rowFor("Cennik"), { dataTransfer: transfer });
    expect(rowFor("Cennik")).toHaveAttribute("data-dragging", "true");
    fireEvent.dragOver(item, { dataTransfer: transfer });
    expect(item).toHaveAttribute("data-drop-active", "true");
    fireEvent.drop(item, { dataTransfer: transfer });
    await waitFor(() => expect(within(rowFor("Cennik")).getByTestId("project-folder")).toHaveTextContent("Klienci"));
    const library = await repository.listLibrary();
    expect(library.ok && library.value.meta[cennik!]?.folderId).toBe(library.ok ? library.value.folders[0]!.id : "");
    expect(within(rowFor("Baner wiosna")).getByTestId("project-folder")).toHaveTextContent("Bez folderu");
  });
});

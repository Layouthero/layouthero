// /projects/new lives inside the regular shell (owner decision 2026-12-21): header, sidebar, library sections.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { createCheckpointRepository, type IndexedDbCheckpointRepository } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { Shell } from "../components/Shell";
import { NewProject, Projects } from "./Projects";

function createTestRepository(): IndexedDbCheckpointRepository {
  const env = new MockIndexedDbEnvironment();
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-z8-new",
    tabId: "tab-z8-new",
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 21, 12, 0, tick++)),
  });
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

function renderNew(repository: IndexedDbCheckpointRepository, initialEntry = "/projects/new") {
  const shell = (children: React.ReactNode) => (
    <Shell project={{ name: "Project", branch: "main" }} theme="light" onThemeToggle={vi.fn()}>
      <LocationProbe />
      {children}
    </Shell>
  );
  const router = createMemoryRouter(
    [
      { path: "/projects", element: shell(<Projects repository={repository} />) },
      { path: "/projects/new", element: shell(<NewProject repository={repository} />) },
      { path: "/p/:projectId/design/:pageId", element: <div data-testid="editor" /> },
    ],
    { initialEntries: [initialEntry] },
  );
  return render(<RouterProvider router={router} />);
}

describe("/projects/new in the shell", () => {
  it("keeps the row layout through Nowy projekt, Anuluj and Wszystkie projekty", async () => {
    const repository = createTestRepository();
    const created = await repository.createProject({ title: "Cennik" });
    if (!created.ok) throw new Error(created.error.message);

    renderNew(repository, "/projects?layout=rows");
    const sidebar = screen.getByRole("complementary", { name: "Panel boczny projektów" });
    expect(within(sidebar).getByRole("link", { name: "Wszystkie projekty" })).toHaveAttribute(
      "href",
      "/projects?layout=rows",
    );
    fireEvent.click(await screen.findByRole("link", { name: "Utwórz projekt" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/projects/new?layout=rows"));
    expect(screen.getByRole("link", { name: "Anuluj" })).toHaveAttribute("href", "/projects?layout=rows");
    const wizardSidebar = screen.getByRole("complementary", { name: "Panel boczny projektów" });
    expect(within(wizardSidebar).getByRole("link", { name: /^Ostatnie/ })).toHaveAttribute(
      "href",
      "/projects?view=recent&layout=rows",
    );
    fireEvent.click(within(wizardSidebar).getByRole("link", { name: "Wszystkie projekty" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/projects?layout=rows"));
    expect(await screen.findByRole("table", { name: "Lista projektów" })).toBeInTheDocument();
  });

  it("shows header and sidebar with one h1, and the library sections link back to /projects", async () => {
    const repository = createTestRepository();
    const created = await repository.createProject({ title: "Cennik" });
    if (!created.ok) throw new Error(created.error.message);
    const folder = await repository.createFolder("Klienci");
    if (!folder.ok) throw new Error(folder.error.message);

    renderNew(repository);
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Nowy projekt" })).toBeInTheDocument();
    const sidebar = screen.getByRole("complementary", { name: "Panel boczny projektów" });

    const recent = await within(sidebar).findByRole("link", { name: /^Ostatnie/ });
    expect(within(sidebar).getByRole("link", { name: /^Ulubione/ })).toBeInTheDocument();
    expect(within(sidebar).getByRole("link", { name: /^Klienci/ })).toBeInTheDocument();
    // No project cards here: no menu of a folder and no drop targets. A new folder can be made as on the list.
    expect(within(sidebar).queryByTestId("folder-menu-button")).toBeNull();
    // Form is unchanged.
    expect(screen.getByRole("link", { name: "Anuluj" })).toHaveAttribute("href", "/projects");

    fireEvent.click(recent);
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/projects?view=recent"));
    expect(await screen.findByTestId("projects-view-title")).toHaveTextContent("Ostatnie");
  });

  it("a folder made here is kept, and the form keeps what was written", async () => {
    const repository = createTestRepository();
    renderNew(repository);
    const sidebar = screen.getByRole("complementary", { name: "Panel boczny projektów" });
    fireEvent.change(screen.getByLabelText("Nazwa projektu"), { target: { value: "Moja strona" } });
    await waitFor(() => expect(within(sidebar).getByTestId("folder-new")).toBeEnabled());
    fireEvent.click(within(sidebar).getByTestId("folder-new"));
    const field = await within(sidebar).findByTestId("folder-name-input");
    fireEvent.change(field, { target: { value: "Klienci" } });
    fireEvent.submit(field.closest("form")!);
    expect(await within(sidebar).findByRole("link", { name: /^Klienci/ })).toBeInTheDocument();
    const stored = await repository.listLibrary();
    expect(stored.ok && stored.value.folders.map((folder) => folder.name)).toEqual(["Klienci"]);
    expect(screen.getByLabelText("Nazwa projektu")).toHaveValue("Moja strona");
    expect(screen.getByTestId("location")).toHaveTextContent("/projects/new");
  });

  it("the name follows the chosen example until the person writes one", async () => {
    renderNew(createTestRepository());
    const name = screen.getByLabelText("Nazwa projektu");
    const choose = (id: string) => fireEvent.click(screen.getByTestId(`starter-option-${id}`));
    choose("example-landing");
    expect(name).toHaveValue("Strona pracowni ceramiki");
    choose("example-dashboard");
    expect(name).toHaveValue("Panel sprzedaży");
    choose("blank");
    expect(name).toHaveValue("Nowy projekt");
    fireEvent.change(name, { target: { value: "Sklep" } });
    choose("example-mobile");
    expect(name).toHaveValue("Sklep");
  });

  it("a new project has a name at once, one that no other project has, and it is ready to be written over", async () => {
    const repository = createTestRepository();
    for (const title of ["Nowy projekt", "Nowy projekt 2"]) expect((await repository.createProject({ title })).ok).toBe(true);
    renderNew(repository);
    const name = screen.getByLabelText<HTMLInputElement>("Nazwa projektu");
    await waitFor(() => expect(name).toHaveValue("Nowy projekt 3"));
    expect(name).toHaveFocus();
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, "Nowy projekt 3".length]);
  });

  it("the size of the first frame is chosen here and is in the stored project", async () => {
    const repository = createTestRepository();
    renderNew(repository);
    const phone = screen.getByRole("radio", { name: /^Telefon/ });
    expect(phone).toHaveTextContent(/390.×.844/);
    fireEvent.click(phone);
    expect(phone).toBeChecked();
    expect(screen.getByLabelText("Nazwa projektu")).toHaveValue("Nowy projekt");
    fireEvent.click(screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i }));
    await screen.findByTestId("editor");
    const listed = await repository.listProjects();
    if (!listed.ok) throw new Error(listed.error.message);
    const opened = await repository.open(listed.value[0]!.projectId);
    if (!opened.ok) throw new Error(opened.error.message);
    const page = opened.value.document.manifest.pages[0]!;
    expect(page.nodes.map(({ kind, name, geometry }) => [kind, name, geometry.width, geometry.height])).toEqual([["frame", "Telefon", 390, 844]]);
    expect(opened.value.document.manifest.title).toBe("Nowy projekt");
  });

  it("offers finished examples only", async () => {
    renderNew(createTestRepository());
    const offered = screen.getAllByRole("radio").map((option) => option.getAttribute("data-testid")!.replace("starter-option-", ""));
    expect(offered).toEqual(["blank", "frame-phone", "frame-tablet", "frame-desktop", "example-landing", "example-dashboard", "example-mobile", "example-first"]);
  });

  it("the mobile drawer carries the same sections and closes when one is chosen", async () => {
    const repository = createTestRepository();
    await repository.createProject({ title: "Cennik" });
    renderNew(repository);
    await within(screen.getByRole("complementary", { name: "Panel boczny projektów" })).findByRole("link", { name: /^Ulubione/ });

    fireEvent.click(screen.getByRole("button", { name: "Otwórz menu" }));
    const drawer = await screen.findByRole("dialog");
    const starred = await within(drawer).findByRole("link", { name: /^Ulubione/ });
    fireEvent.click(starred);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByTestId("location")).toHaveTextContent("/projects?view=starred");
  });
});

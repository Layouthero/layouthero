import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DocumentStore, createStarterBrief } from "@layouthero/core";
import { InspectorPanel } from "../canvas/InspectorPanel.tsx";
import { ImportWizard } from "../components/ImportWizard.tsx";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject.tsx";
import { SettingsConnections } from "../routes/Connections.tsx";
import { Review } from "../routes/Review.tsx";
import { NewProject, Projects } from "../routes/Projects.tsx";
import { createCheckpointRepository } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { Sidebar } from "../components/Sidebar.tsx";
import { OnboardingHints } from "../components/OnboardingHints.tsx";
import { LayerTree } from "../canvas/LayerTree.tsx";
import { Deliver } from "../routes/Deliver.tsx";
import { CanvasViewport } from "../canvas/CanvasViewport.tsx";
import { Design } from "../routes/Design.tsx";
import { LibraryPanel } from "../canvas/LibraryPanel.tsx";
import { ComponentLibrarySection } from "../canvas/ComponentLibrarySection.tsx";
import { AssetPanel } from "../components/AssetPanel.tsx";
import { HistoryDialog } from "../editor/HistoryDialog.tsx";
import { ProductPage } from "../routes/ProductPage.tsx";
import { PageBar } from "../editor/PageBar.tsx";
import { ViewErrorBoundary } from "../components/ViewErrorBoundary.tsx";
import { ExportAreasCard } from "../routes/ExportAreasCard.tsx";
import { FindReplaceDialog } from "../canvas/FindReplaceDialog.tsx";
import { BatchRenameDialog } from "../canvas/BatchRenameDialog.tsx";
import { StarterTemplatePicker } from "../components/StarterTemplatePicker.tsx";
import { ComponentInstanceInspector } from "../canvas/ComponentInstanceInspector.tsx";
import { StoreHarness, createApi, instanceOf, makeDsDoc, textCard } from "../canvas/dsUi.fixture.tsx";
import { useEditorClipboard } from "../editor/useClipboard.tsx";
import { Explore } from "../routes/Explore.tsx";
import { CommunityPublishCard } from "../routes/CommunityPublishCard.tsx";
import { InstanceSwapPanel } from "../canvas/InstanceSwapPanel.tsx";
import { ComponentMatrixSection } from "../canvas/ComponentMatrixSection.tsx";
import { StarterMaterials } from "../routes/StarterMaterials.tsx";
import { ProjectDesign } from "../routes/ProjectDesign.tsx";
import { LocalProjectContext } from "../components/LocalProjectContext.ts";
import { createProjectSession } from "../storage/index.ts";
import { InlineTextEditor } from "../canvas/InlineTextEditor.tsx";
import { ProjectThumbnail } from "../projects/ProjectThumbnail.tsx";
import { StageNavigation } from "../components/StageNavigation.tsx";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { en, pl, resetLocaleCacheForTests, setLocale } from "./index.ts";

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetLocaleCacheForTests();
});

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]!).sort();
}

describe("i18n catalog completeness", () => {
  it("has the same keys in pl and en", () => {
    const plKeys = Object.keys(pl).sort();
    const enKeys = Object.keys(en).sort();
    expect(plKeys.filter((key) => !(key in en))).toEqual([]);
    expect(enKeys.filter((key) => !(key in pl))).toEqual([]);
  });

  it("uses the same {placeholders} in pl and en for every key", () => {
    const mismatched = Object.keys(pl).filter(
      (key) =>
        JSON.stringify(placeholders((pl as Record<string, string>)[key]!)) !==
        JSON.stringify(placeholders((en as Record<string, string>)[key] ?? "")),
    );
    expect(mismatched).toEqual([]);
  });
});

describe("migrated hard-coded strings follow the locale", () => {
  function renderInspector() {
    const document = instantiateStarterKit("kit-saas", "i18n");
    const store = new DocumentStore({ document });
    const page = store.getDocument().manifest.pages[0]!;
    const node = page.nodes.find((item) => item.kind === "rect" || item.kind === "frame")!;
    render(
      <InspectorPanel
        document={store.getDocument()}
        pageId={page.id.value}
        selection={[node.id.value]}
        onCommand={() => ({ ok: false, error: { code: "x", message: "x" } }) as never}
        onSelectionChange={() => {}}
      />,
    );
  }

  it("InspectorPanel: Polish default, English after switch", () => {
    setLocale("pl");
    renderInspector();
    expect(screen.getByLabelText("Nazwa")).toBeInTheDocument();
    expect(screen.getByText("Zablokowana")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Usuń warstwę" })).toBeInTheDocument();
    cleanup();

    setLocale("en");
    renderInspector();
    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    expect(screen.getByText("Locked")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete layer" })).toBeInTheDocument();
    expect(screen.getByText("Size limits")).toBeInTheDocument();
    expect(screen.queryByText("Zablokowana")).not.toBeInTheDocument();
  });

  const planKits: PlanTestKit[] = [];
  afterEach(async () => {
    await Promise.all(planKits.splice(0).map((kit) => kit.dispose()));
  });
  async function renderPlan() {
    // New projects start with an empty brief (D20); this test needs populated brief labels (stored in the project, D21).
    const kit = createPlanTestKit("layouthero-i18n-plan");
    planKits.push(kit);
    const rendered = await kit.render("i18n", { storedBrief: createStarterBrief("i18n") });
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read; these labels are in Edit
    return rendered;
  }

  it("Plan: Polish default, English after switch", async () => {
    setLocale("pl");
    await renderPlan();
    expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 1");
    expect(screen.getByText("Dodaj przejście")).toBeInTheDocument();
    expect(screen.getByText("Plan bez błędów: ekrany są połączone, a wymagania mają swoje ekrany.")).toBeInTheDocument();
    cleanup();

    setLocale("en");
    await renderPlan();
    expect(screen.getByTestId("brief-version")).toHaveTextContent("Brief version: 1");
    expect(screen.getByText("Add transition")).toBeInTheDocument();
    expect(screen.getByText("No errors in the plan: the screens are connected and the requirements have their screens.")).toBeInTheDocument();
    expect(screen.getByLabelText("Requirement title #1")).toBeInTheDocument();
    expect(screen.queryByText("Dodaj przejście")).not.toBeInTheDocument();
  });

  it("ImportWizard: labels come from the catalog (Polish and English)", () => {
    for (const locale of ["pl", "en"] as const) {
      cleanup();
      setLocale(locale);
      render(<ImportWizard isOpen onClose={() => {}} onImport={() => {}} />);
      expect(
        screen.getByText(
          locale === "pl"
            ? "Wybierz plik SVG, obraz (PNG, JPEG, WebP, AVIF, GIF) lub archiwum .lhproj."
            : "Choose an SVG file, a picture (PNG, JPEG, WebP, AVIF, GIF), or an .lhproj archive.",
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: locale === "pl" ? "Anuluj" : "Cancel" })).toBeInTheDocument();
    }
  });

  it("Sidebar: Polish default, English after switch", () => {
    const view = () =>
      render(
        <MemoryRouter>
          <Sidebar />
        </MemoryRouter>,
      );
    setLocale("pl");
    view();
    expect(screen.getByRole("navigation", { name: "Nawigacja projektu" })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    view();
    expect(screen.getByRole("complementary", { name: "Projects sidebar" })).toBeInTheDocument();
    expect(screen.getByText("Settings")).toBeInTheDocument();
  });

  it("OnboardingHints (tutorial and welcome): Polish default, English after switch", () => {
    const tutorial = {
      step: 0,
      totalSteps: 3,
      title: "t",
      body: "b",
      onNext: () => {},
      onPause: () => {},
      onSkip: () => {},
    };
    setLocale("pl");
    render(<OnboardingHints platform="Linux" onDismiss={() => {}} tutorial={tutorial} />);
    expect(screen.getByText("Krok 1 z 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pomiń samouczek" })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    render(<OnboardingHints platform="Linux" onDismiss={() => {}} tutorial={tutorial} />);
    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skip tutorial" })).toBeInTheDocument();
  });

  it("LayerTree: sections block follows the locale", () => {
    const document = instantiateStarterKit("kit-saas", "i18n");
    const pageId = document.manifest.pages[0]!.id.value;
    const view = () =>
      render(
        <LayerTree
          document={document}
          pageId={pageId}
          selection={[document.manifest.pages[0]!.nodes.find((node) => node.kind === "frame")!.id.value]}
          onSelectionChange={() => {}}
          onCommand={() => ({ ok: true }) as never}
        />,
      );
    setLocale("pl");
    view();
    expect(screen.getByRole("button", { name: "Nowa sekcja" })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    view();
    expect(screen.getByRole("button", { name: "New section" })).toHaveAccessibleDescription("A section keeps the selected frames under one name.");
  });

  it("Review (no project) and Connections: Polish default, English after switch", () => {
    setLocale("pl");
    render(<Review />);
    expect(screen.getByText("Otwórz projekt, aby uruchomić audyt, wyświetlić wyniki i przejść do warstwy.")).toBeInTheDocument();
    cleanup();
    render(<SettingsConnections />);
    expect(screen.getByLabelText("Dozwolone adresy (po przecinku)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" })).toBeInTheDocument();
    cleanup();

    setLocale("en");
    render(<Review />);
    expect(screen.getByText("Open a project to run the audit, view findings and jump to a layer.")).toBeInTheDocument();
    expect(screen.queryByText("Wyniki audytu pojawią się po otwarciu projektu.")).not.toBeInTheDocument();
    cleanup();
    render(<SettingsConnections />);
    expect(screen.getByLabelText("Allowed addresses (comma-separated)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add the model and test the connection" })).toBeInTheDocument();
    expect(screen.getByText("Cloud AI provider")).toBeInTheDocument();
  });

  function projectsRepository() {
    return createCheckpointRepository({
      dbName: "i18n-projects",
      tabId: "tab-i18n",
      indexedDB: new MockIndexedDbEnvironment().factory,
      broadcastChannelFactory: createMockBroadcastChannelBus(),
    });
  }

  it("Projects and NewProject: Polish default, English after switch", async () => {
    setLocale("pl");
    const plView = render(<MemoryRouter><Projects repository={projectsRepository()} /></MemoryRouter>);
    expect(await screen.findByText("Nie masz jeszcze lokalnych projektów.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Projekty" })).toBeInTheDocument();
    expect(screen.getByLabelText("Plik archiwum .lhproj", { selector: "input" })).toBeInTheDocument();
    plView.unmount();
    const plNew = render(<MemoryRouter><NewProject repository={projectsRepository()} /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "Nowy projekt" })).toBeInTheDocument();
    expect(screen.getByText(/^Wpisz własną nazwę albo zostaw tę\./)).toBeInTheDocument();
    plNew.unmount();

    setLocale("en");
    const enView = render(<MemoryRouter><Projects repository={projectsRepository()} /></MemoryRouter>);
    expect(await screen.findByText("You have no local projects yet.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Projects" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Import .lhproj", "Restore copy as a new project"]);
    expect(screen.queryByText("Nie masz jeszcze lokalnych projektów.")).not.toBeInTheDocument();
    enView.unmount();
    render(<MemoryRouter><NewProject repository={projectsRepository()} /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "New project" })).toBeInTheDocument();
    expect(screen.getByText(/^Type your own name or keep this one\./)).toBeInTheDocument();
  });

  it("LibraryPanel: Polish default, English after switch", () => {
    const document = instantiateStarterKit("kit-saas", "i18n");
    const pageId = document.manifest.pages[0]!.id.value;
    const view = () =>
      render(
        <LibraryPanel
          document={document}
          pageId={pageId}
          selection={[]}
          onCommand={() => ({ ok: true }) as never}
        />,
      );
    setLocale("pl");
    view();
    expect(screen.getByRole("combobox", { name: "Sekcja biblioteki" })).toBeInTheDocument();
    expect(screen.getByText("Tokeny kolorów")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Pokaż plik do wymiany/ })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    view();
    expect(screen.getByRole("combobox", { name: "Library section" })).toBeInTheDocument();
    expect(screen.getByText("Color tokens")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Show the exchange file/ })).toBeInTheDocument();
    expect(screen.getByLabelText("Paste an exchange file (DTCG format)")).toBeInTheDocument();
    expect(screen.queryByText("Tokeny kolorów")).not.toBeInTheDocument();
  });

  it("Design (no document): Polish default, English after switch", () => {
    setLocale("pl");
    render(<Design />);
    expect(screen.getByRole("complementary", { name: "Warstwy" })).toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "Panel lewy" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Prostokąt (R)" })).toBeInTheDocument();
    expect(screen.getByText("Puste płótno. Narzędzia edycji nie są jeszcze dostępne.")).toBeInTheDocument();
    cleanup();
    setLocale("en");
    render(<Design />);
    expect(screen.getByRole("tablist", { name: "Left panel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rectangle (R)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Prostokąt (R)" })).not.toBeInTheDocument();
  });

  it("Deliver (no project): Polish default, English after switch", () => {
    setLocale("pl");
    render(<Deliver />);
    expect(screen.getByText("Pliki HTML, CSS, TSX i .lhproj pojawią się po otwarciu projektu.")).toBeInTheDocument();
    expect(screen.getByText("Inspekcja i kod")).toBeInTheDocument();
    cleanup();
    setLocale("en");
    render(<Deliver />);
    expect(screen.getByText("HTML, CSS, TSX and .lhproj files appear once a project is open.")).toBeInTheDocument();
    expect(screen.getByText("Export notes are shown in an open project.")).toBeInTheDocument();
    expect(screen.queryByText("Uwagi do eksportu zobaczysz w otwartym projekcie.")).not.toBeInTheDocument();
  });

  it("CanvasViewport toolbar: Polish default, English after switch", () => {
    const document = instantiateStarterKit("kit-saas", "i18n");
    const pageId = document.manifest.pages[0]!.id.value;
    const view = () =>
      render(
        <CanvasViewport
          document={document}
          pageId={pageId}
          tool="select"
          onToolChange={() => {}}
          selection={[]}
          onSelectionChange={() => {}}
          loadRenderer={() => new Promise(() => {})}
        />,
      );
    setLocale("pl");
    view();
    expect(screen.getByRole("button", { name: "Kontury" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Podgląd pikselowy" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Powiększ" })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    view();
    expect(screen.getByRole("button", { name: "Outlines" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Pixel preview" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pixel preview: Off" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Kontury" })).not.toBeInTheDocument();
  });

  it("status/error strings outside JSX follow the locale (Connections, CanvasViewport report, project sort)", async () => {
    const connect = () => {
      render(<SettingsConnections />);
      fireEvent.change(screen.getByLabelText(/Model server address|Adres serwera modelu/), { target: { value: "http://127.0.0.1:11434" } });
      fireEvent.change(screen.getByTestId("local-model").querySelector("#local-allowlist")!, { target: { value: "127.0.0.1:11434" } });
      fireEvent.submit(screen.getByTestId("local-model").querySelector("form")!);
    };
    setLocale("pl");
    connect();
    expect(await screen.findByText(/Podaj nazwę modelu lokalnego\./)).toBeInTheDocument();
    cleanup();
    setLocale("en");
    connect();
    expect(await screen.findByText(/Enter a local model name\./)).toBeInTheDocument();
    cleanup();

    const document = instantiateStarterKit("kit-saas", "i18n");
    const pageId = document.manifest.pages[0]!.id.value;
    const viewport = () =>
      render(
        <CanvasViewport
          document={document}
          pageId={pageId}
          tool="select"
          onToolChange={() => {}}
          selection={[]}
          onSelectionChange={() => {}}
          loadRenderer={() => new Promise(() => {})}
        />,
      );
    setLocale("pl");
    viewport();
    fireEvent.click(screen.getByRole("button", { name: "Kontury" }));
    expect(screen.getAllByText("Widok konturów włączony.").length).toBeGreaterThan(0);
    cleanup();
    setLocale("en");
    viewport();
    fireEvent.click(screen.getByRole("button", { name: "Outlines" }));
    expect(screen.getAllByText("Outline view turned on.").length).toBeGreaterThan(0);
    expect(screen.queryByText("Widok konturów włączony.")).not.toBeInTheDocument();
    cleanup();

    const sortRepository = projectsRepository();
    await sortRepository.createProject({ title: "Sort probe" });
    setLocale("pl");
    const plList = render(<MemoryRouter><Projects repository={sortRepository} /></MemoryRouter>);
    expect(await screen.findByRole("option", { name: "Ostatnio zmienione" })).toBeInTheDocument();
    plList.unmount();
    setLocale("en");
    render(<MemoryRouter><Projects repository={sortRepository} /></MemoryRouter>);
    expect(await screen.findByRole("option", { name: "Recently updated" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Name: Z–A" })).toBeInTheDocument();
  });

  it("ComponentLibrarySection: Polish default, English after switch", () => {
    const document = instantiateStarterKit("kit-saas", "i18n");
    // The filter is there when groups can tell components apart.
    const [first] = document.components;
    document.components.push({ ...structuredClone(first!), id: { value: "comp-other" } as never, name: "Other", group: "Cards" });
    const pageId = document.manifest.pages[0]!.id.value;
    const view = () =>
      render(
        <ComponentLibrarySection
          document={document}
          pageId={pageId}
          selectedNode={null}
          onCommand={() => ({ ok: true }) as never}
          report={() => {}}
        />,
      );
    setLocale("pl");
    view();
    expect(screen.getByLabelText("Szukaj komponentów", { selector: "input" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Szukaj…")).toBeInTheDocument();
    expect(screen.getByText("Wszystkie")).toBeInTheDocument();
    cleanup();
    setLocale("en");
    view();
    expect(screen.getByLabelText("Search components", { selector: "input" })).toBeInTheDocument();
    expect(screen.getByLabelText("Filter component group", { selector: "select" })).toBeInTheDocument();
    expect(screen.getByText("All")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Szukaj…")).not.toBeInTheDocument();
  });

  it("AssetPanel: labels come from the catalog (Polish and English)", () => {
    const asset = { id: "asset-1", sha256: "a".repeat(64), mime_type: "image/png", byte_size: 2048, url: "data:," };
    for (const locale of ["pl", "en"] as const) {
      cleanup();
      setLocale(locale);
      render(
        <AssetPanel isOpen onClose={() => {}} assets={[asset]} onPlace={() => {}} onImport={() => {}} onRemove={() => {}} />,
      );
      expect(screen.getByLabelText(locale === "pl" ? "Szukaj zasobów" : "Search assets")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: locale === "pl" ? "Umieść Obraz 1" : "Place Picture 1" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: locale === "pl" ? "Usuń Obraz 1" : "Remove Picture 1" })).toBeInTheDocument();
    }
  });

  it("HistoryDialog: Polish default, English after switch", () => {
    const editor = {
      conflict: null,
      notice: null,
      historyUnavailable: false,
      canUndo: false,
      canRedo: false,
      undoTarget: null,
      history: [{ id: "h1", revision: 3, kind: "edit", label: "Edit", at: "2020-01-02T12:00:00.000Z", name: null, nodeCount: 4 }],
      namedPoints: [],
      compareRevision: () => null,
      nameCheckpoint: () => null,
      restore: () => {},
      copyNamedPoint: async () => ({ ok: false, message: "x" }),
    };
    const view = () => render(<HistoryDialog open editor={editor as never} onClose={() => {}} />);
    setLocale("pl");
    view();
    expect(screen.getByText("To jest bieżący stan projektu. Nadaj mu nazwę, a jego kopia zostanie w historii na stałe.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Wersja 3: Edit, teraz, 02\.01\.2020, \d\d:\d\d \(4 warstwy\)$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nazwij bieżący punkt" })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    view();
    expect(screen.getByText("This is the project as it is now. Give it a name and a copy of it stays in the history for good.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Version 3: Edit, now, 01\/02\/2020, \d\d:\d\d \(4 layers\)$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close history" })).toBeInTheDocument();
    expect(screen.getByLabelText("Point name")).toBeInTheDocument();
    expect(screen.queryByText(/bieżący/)).not.toBeInTheDocument();
  });

  it("ProductPage: Polish default, English after switch", () => {
    const view = () => render(<MemoryRouter><ProductPage download={{ kind: "none", reason: "r" } as never} /></MemoryRouter>);
    setLocale("pl");
    view();
    expect(screen.getByRole("heading", { name: "Pierwsza sesja" })).toBeInTheDocument();
    expect(screen.getByText("Brak gotowego instalatora.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Wróć do projektów" })).toBeInTheDocument();
    expect(screen.getByTestId("product-feature-counts").textContent).toMatch(/^Działające lub eksperymentalne: \d+\. Planowane: \d+\.$/);
    cleanup();
    setLocale("en");
    view();
    expect(screen.getByRole("heading", { name: "First session" })).toBeInTheDocument();
    expect(screen.getByText("No ready-made installer.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to projects" })).toBeInTheDocument();
    expect(screen.getByTestId("product-feature-counts").textContent).toMatch(/^Working or experimental: \d+\. Planned: \d+\.$/);
    expect(screen.queryByRole("heading", { name: "Pierwsza sesja" })).not.toBeInTheDocument();
  });

  it("PageBar: Polish default, English after switch", () => {
    const document = instantiateStarterKit("kit-saas", "i18n");
    const activePageId = document.manifest.pages[0]!.id.value;
    const view = () =>
      render(
        <PageBar
          document={document}
          activePageId={activePageId}
          canEdit
          onSelectPage={() => {}}
          onApply={() => ({ ok: true }) as never}
        />,
      );
    setLocale("pl");
    view();
    expect(screen.getByRole("group", { name: "Przełączanie stron" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nowa strona" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Akcje strony" }));
    expect(screen.getByRole("menuitem", { name: /^Przesuń stronę wyżej/ })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    view();
    expect(screen.getByRole("group", { name: "Switch pages" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New page" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Page actions" }));
    expect(screen.getByRole("menuitem", { name: /^Move page up/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^Rename/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Nowa strona" })).not.toBeInTheDocument();
  });

  it("ViewErrorBoundary (class component): Polish default, follows a locale switch without a hook", () => {
    function Boom(): React.ReactElement {
      throw new Error("");
    }
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      setLocale("pl");
      render(
        <ViewErrorBoundary scope="inspector" label="Inspektor">
          <Boom />
        </ViewErrorBoundary>,
      );
      expect(screen.getByRole("heading", { name: "Widok „Inspektor” napotkał błąd." })).toBeInTheDocument();
      expect(screen.getByText("Szczegóły: Nieznany błąd widoku.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Spróbuj ponownie" })).toBeInTheDocument();
      act(() => setLocale("en"));
      expect(screen.getByRole("heading", { name: "The “Inspektor” view hit an error." })).toBeInTheDocument();
      expect(screen.getByText("Details: Unknown view error.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Go to projects and download a recovery copy" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Spróbuj ponownie" })).not.toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });

  it("ExportAreasCard: Polish default, English after switch", () => {
    const document = instantiateStarterKit("kit-saas", "i18n");
    const project = { opened: null, commands: new DocumentStore({ document }), session: null } as never;
    setLocale("pl");
    render(<ExportAreasCard project={project} />);
    expect(screen.getByRole("heading", { name: "Obrazy i PDF" })).toBeInTheDocument();
    expect(screen.getByLabelText("Nazwa obszaru")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dodaj obszar" })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    render(<ExportAreasCard project={project} />);
    expect(screen.getByRole("heading", { name: "Images and PDF" })).toBeInTheDocument();
    expect(screen.getByLabelText("Area name")).toBeInTheDocument();
    expect(screen.getByLabelText("Width")).toBeInTheDocument();
    expect(screen.getByText("Choose a frame or add your own part of the page, then you can download the files.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download PNG files" })).toBeInTheDocument();
    expect(screen.queryByText("Zaznacz ramkę albo dodaj własny wycinek strony, a pobierzesz pliki.")).not.toBeInTheDocument();
  });

  it("FindReplaceDialog and BatchRenameDialog: labels come from the catalog (Polish and English)", () => {
    const document = instantiateStarterKit("kit-saas", "i18n");
    const pageId = document.manifest.pages[0]!.id.value;
    for (const locale of ["pl", "en"] as const) {
      cleanup();
      setLocale(locale);
      render(
        <FindReplaceDialog open document={document} pageId={pageId} selection={[]} onCommand={() => ({ ok: true }) as never} onClose={() => {}} />,
      );
      expect(screen.getByRole("button", { name: locale === "pl" ? "Zamień wszystko" : "Replace all" })).toBeInTheDocument();
      expect(
        screen.getByText(
          locale === "pl"
            ? /^Dopasowania: \d+; do zamiany: \d+; zablokowane: \d+$/
            : /^Matches: \d+; replaceable: \d+; blocked: \d+$/,
        ),
      ).toBeInTheDocument();
      cleanup();
      render(
        <BatchRenameDialog open document={document} pageId={pageId} selection={[]} onCommand={() => ({ ok: true }) as never} onClose={() => {}} />,
      );
      expect(screen.getByRole("button", { name: locale === "pl" ? "Zastosuj zmianę nazw" : "Apply rename" })).toBeInTheDocument();
      expect(screen.getByLabelText(locale === "pl" ? "Dopełnienie zerami" : "Zero padding")).toBeInTheDocument();
    }
  });

  it("StarterTemplatePicker: Polish default, English after switch", () => {
    setLocale("pl");
    render(<StarterTemplatePicker selected="example-dashboard" onSelect={() => {}} />);
    expect(screen.getByRole("heading", { name: "Od czego zaczynasz" })).toBeInTheDocument();
    expect(screen.getByText("Przykład ma wszystko, czego potrzebuje. Działa także bez internetu.")).toBeInTheDocument();
    cleanup();
    setLocale("en");
    render(<StarterTemplatePicker selected="example-dashboard" onSelect={() => {}} />);
    expect(screen.getByRole("heading", { name: "What you start from" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Template choice" })).toBeInTheDocument();
    expect(screen.getByText("The example has everything it needs. It also works without the internet.")).toBeInTheDocument();
    expect(screen.queryByText("Pusty projekt")).not.toBeInTheDocument();
  });

  it("Component library panels and instance inspector: Polish default, English after switch", () => {
    const api = () =>
      createApi(
        makeDsDoc({
          components: [textCard("comp-old", "Old card", "Old card"), textCard("comp-new", "New card", "New card")],
          nodes: [instanceOf("inst-old", "comp-old")],
        }),
      );
    const library = () =>
      render(
        <StoreHarness api={api()}>
          {(p) => (
            <ComponentLibrarySection
              document={p.document}
              pageId="page-1"
              selectedNode={null}
              onCommand={p.onCommand}
              onPreview={p.onPreview}
              report={() => {}}
            />
          )}
        </StoreHarness>,
      );
    const inspector = () =>
      render(
        <StoreHarness api={api()}>
          {(p) => (
            <ComponentInstanceInspector
              document={p.document}
              pageId="page-1"
              node={p.document.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-old")!}
              disabled={false}
              onCommand={p.onCommand}
              onPreview={p.onPreview}
              onError={p.onError}
              onInfo={p.onInfo}
            />
          )}
        </StoreHarness>,
      );
    setLocale("pl");
    library();
    expect(screen.getByRole("group", { name: "Wycofanie komponentu" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Przenieś instancje" })).toBeInTheDocument();
    expect(screen.getByLabelText("Komunikat wycofania")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Wpływ zmiany komponentu" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Wycofaj komponent" })).toBeInTheDocument();
    cleanup();
    inspector();
    expect(screen.getByText("Instancja komponentu")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Odłącz instancję" })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    library();
    expect(screen.getByRole("group", { name: "Component deprecation" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Move instances" })).toBeInTheDocument();
    expect(screen.getByLabelText("Deprecation message")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Component change impact" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deprecate component" })).toBeInTheDocument();
    expect(screen.getByLabelText("New component")).toBeInTheDocument();
    cleanup();
    inspector();
    expect(screen.getByText("Component instance")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Detach instance" })).toBeInTheDocument();
    expect(screen.getByTestId("instance-source-info")).toHaveTextContent(/^Old card · /);
    expect(screen.queryByText("Instancja komponentu")).not.toBeInTheDocument();
  });

  it("useEditorClipboard notifications use the locale active at call time", async () => {
    const document = instantiateStarterKit("kit-saas", "i18n");
    const notify = vi.fn();
    function ClipboardProbe() {
      const { actions } = useEditorClipboard({
        document,
        pageId: document.manifest.pages[0]!.id.value,
        selection: [],
        setSelection: () => {},
        canEdit: true,
        notify,
        assets: [],
        assetBytes: {},
        rememberAsset: () => {},
      });
      return <button type="button" onClick={actions.copy}>probe</button>;
    }
    setLocale("pl");
    render(<ClipboardProbe />);
    fireEvent.click(screen.getByRole("button", { name: "probe" }));
    await waitFor(() => expect(notify).toHaveBeenLastCalledWith("Zaznacz warstwę do skopiowania.", "info"));
    act(() => setLocale("en"));
    fireEvent.click(screen.getByRole("button", { name: "probe" }));
    await waitFor(() => expect(notify).toHaveBeenLastCalledWith("Select a layer to copy.", "info"));
  });

  it("Explore and community cards: Polish default, English after switch", () => {
    const document = instantiateStarterKit("kit-saas", "i18n");
    const project = { opened: null, commands: new DocumentStore({ document }), session: null } as never;
    setLocale("pl");
    render(<MemoryRouter><Explore /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "Explore" })).toBeInTheDocument();
    cleanup();
    render(<CommunityPublishCard project={project} />);
    expect(screen.getByLabelText("Licencja publikacji (SPDX)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Przygotuj paczkę" })).toBeInTheDocument();
    expect(screen.getByTestId("community-unavailable")).toHaveTextContent("wymagają usługi online");
    cleanup();

    setLocale("en");
    render(<CommunityPublishCard project={project} />);
    expect(screen.getByLabelText("Publication license (SPDX)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Prepare package" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Confirm the rights to all assets before preparing the package.");
    expect(screen.queryByText("Przygotuj paczkę")).not.toBeInTheDocument();
    expect(screen.getByTestId("community-unavailable")).toHaveTextContent("need an online service");
  });

  it("InstanceSwapPanel, LibraryDuplicatesPanel, ComponentMatrixSection: Polish default, English after switch", () => {
    const api = () =>
      createApi(
        makeDsDoc({
          components: [textCard("comp-old", "Old card", "Old card"), textCard("comp-new", "New card", "New card")],
          nodes: [instanceOf("inst-old", "comp-old")],
        }),
      );
    const view = () =>
      render(
        <StoreHarness api={api()}>
          {(p) => {
            const component = p.document.components[0]!;
            const node = p.document.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-old")!;
            return (
              <>
                <InstanceSwapPanel document={p.document} node={node} component={component} disabled={false} run={() => true} />
                <ComponentMatrixSection document={p.document} component={component} onInsertExample={() => true} />
              </>
            );
          }}
        </StoreHarness>,
      );
    setLocale("pl");
    view();
    expect(screen.getByRole("group", { name: "Zamiana instancji" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Warianty i stany" })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    view();
    expect(screen.getByRole("group", { name: "Instance swap" })).toBeInTheDocument();
    expect(screen.getByLabelText("Swap for")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Variants and states" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Variants and states" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Warianty i stany" })).not.toBeInTheDocument();
  });

  it("StarterMaterials: Polish default, English after switch", () => {
    const view = () => render(<MemoryRouter><StarterMaterials /></MemoryRouter>);
    setLocale("pl");
    view();
    expect(screen.getByRole("heading", { name: "Materiały startowe" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Wróć do projektów" })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    view();
    expect(screen.getByRole("heading", { name: "Starter materials" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "On this page" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to projects" })).toBeInTheDocument();
  });

  it("ProjectDesign save bar: Polish default, English after switch", async () => {
    const repo = projectsRepository();
    const created = await repo.createProject({ title: "Save bar probe" });
    if (!created.ok) throw new Error(created.error.message);
    const projectId = created.value.projectId;
    const opened = await repo.open(projectId);
    if (!opened.ok) throw new Error(opened.error.message);
    const commands = new DocumentStore({ document: opened.value.document });
    const session = createProjectSession({ repository: repo, projectId, initialProject: opened.value, autosaveDebounceMs: 0 });
    const pageId = opened.value.document.manifest.pages[0]!.id.value;
    const view = () =>
      render(
        <LocalProjectContext.Provider value={{ opened: opened.value, commands, session }}>
          <MemoryRouter initialEntries={[`/p/${projectId}/design/${pageId}`]}>
            <Routes>
              <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
            </Routes>
          </MemoryRouter>
        </LocalProjectContext.Provider>,
      );
    setLocale("pl");
    view();
    expect(await screen.findByRole("button", { name: "Zapisz" })).toBeInTheDocument();
    expect(screen.getByText("Zapisana wersja:", { exact: false })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    view();
    expect(await screen.findByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByText("Saved version:", { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Zapisz" })).not.toBeInTheDocument();
    cleanup();
    session.dispose?.();
  });

  it("InlineTextEditor, ProjectThumbnail, StageNavigation: Polish default, English after switch", () => {
    const summary = { projectId: "p1", title: "Probe", documentRevision: 3 } as never;
    const view = () => {
      render(
        <InlineTextEditor
          nodeId="n1"
          nodeName="Title"
          pageId="page-1"
          initialText="hello"
          fontSize={14}
          rect={{ x: 0, y: 0, width: 100, height: 20 }}
          camera={{ x: 0, y: 0, zoom: 1 } as never}
          onCommit={() => {}}
          onLeave={() => {}}
          onPause={() => {}}
          onCancel={() => {}}
        />,
      );
      render(<ProjectThumbnail summary={summary} state={{ status: "unavailable", reason: "empty", message: "m" } as never} />);
      render(<MemoryRouter><StageNavigation projectId="p1" /></MemoryRouter>);
    };
    setLocale("pl");
    view();
    expect(screen.getByRole("button", { name: "Zatwierdź tekst" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Pusta strona — projektu Probe, wersja 3: m" })).toBeInTheDocument();
    cleanup();
    setLocale("en");
    view();
    expect(screen.getByRole("button", { name: "Commit text" })).toBeInTheDocument();
    expect(screen.getByLabelText("Edit text: Title")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Empty page — of project Probe, version 3: m" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Workspace stages" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Zatwierdź tekst" })).not.toBeInTheDocument();
  });
});

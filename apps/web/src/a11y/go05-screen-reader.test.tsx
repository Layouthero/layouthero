import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import * as React from "react";
import App from "../App.tsx";
import { AssetPanel, type Asset } from "../components/AssetPanel.tsx";
import { LocalProjectContext } from "../components/LocalProjectContext.ts";
import { Shell } from "../components/Shell.tsx";
import { StarterTemplatePicker, type StarterSelection } from "../components/StarterTemplatePicker.tsx";
import { CanvasViewport } from "../canvas/CanvasViewport.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas.ts";
import { LibraryPanel } from "../canvas/LibraryPanel.tsx";
import { CommandPalette } from "../editor/CommandPalette.tsx";
import { buildEditorCommands } from "../editor/commands.ts";
import { Deliver } from "../routes/Deliver.tsx";
import { Design } from "../routes/Design.tsx";
import { ProjectDesign } from "../routes/ProjectDesign.tsx";
import {
  createCheckpointRepository,
  createProjectSession,
} from "../storage/index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "../storage/__tests__/mockIndexedDb.ts";
import { evaluateGo05Readiness } from "./screenReaderGate.ts";

const missingWasm = () => Promise.reject(new Error("WASM is unavailable in unit test"));

function makeTestNode(
  id: string,
  name: string,
  kind: Node["kind"] = "rect",
  opts: { locked?: boolean; visible?: boolean; x?: number; y?: number } = {},
): Node {
  return {
    id: parseId(id),
    kind,
    name,
    parent_id: null,
    children: [],
    visible: opts.visible ?? true,
    locked: opts.locked ?? false,
    geometry: {
      x: opts.x ?? 20,
      y: opts.y ?? 30,
      width: 140,
      height: 80,
      rotation: 0,
    },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [2000, 2000],
    paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

async function setupProjectHarness() {
  const idbEnv = new MockIndexedDbEnvironment();
  const bus = createMockBroadcastChannelBus();
  const repository = createCheckpointRepository({
    dbName: `layouthero-go05-${Math.random().toString(36).slice(2)}`,
    tabId: "tab-go05",
    indexedDB: idbEnv.factory,
    broadcastChannelFactory: bus,
  });
  const created = await repository.createProject({ title: "GO05 Test Project" });
  if (!created.ok) throw new Error(created.error.message);
  const session = createProjectSession({
    repository,
    projectId: created.value.projectId,
    initialProject: created.value,
    autosaveDebounceMs: null,
  });
  const commands = new DocumentStore({ document: created.value.document });
  const pageId = created.value.document.manifest.pages[0]!.id.value;
  return {
    project: { opened: created.value, commands, session },
    repository,
    session,
    commands,
    pageId,
  };
}

describe("GO05 — Screen readers K10", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("Acceptance: executes Create -> Move -> Undo -> Export via keyboard without a mouse and announces selection", async () => {
    const { project, commands, pageId, session, repository } = await setupProjectHarness();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:mock-export");
    URL.revokeObjectURL = vi.fn();

    try {
      const designView = render(
        <LocalProjectContext.Provider value={project}>
          <MemoryRouter initialEntries={[`/p/${project.opened.projectId}/design/${pageId}`]}>
            <Routes>
              <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
            </Routes>
          </MemoryRouter>
        </LocalProjectContext.Provider>,
      );

      const canvas = await screen.findByRole("application", { name: "Płótno projektu" });
      const summary = screen.getByTestId("canvas-selection-summary");
      expect(summary).toHaveTextContent(/Brak zaznaczenia na płótnie.*na liście warstw/);
      expect(canvas.getAttribute("aria-describedby")).toContain(summary.id);

      // 1. Create a frame using keyboard only (F selects Frame tool, Enter creates at revision 2).
      canvas.focus();
      fireEvent.keyDown(canvas, { key: "f" });
      fireEvent.keyDown(canvas, { key: "Enter" });

      expect(commands.getRevision()).toBe(2);
      expect(summary).toHaveTextContent("Zaznaczenie płótna: Ramka 1 (ramka), x 24, y 24, 160 na 120.");
      expect(screen.getByRole("treeitem", { name: /Ramka 1, ramka/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );

      // 2. Move the selected frame using keyboard arrows (Shift+ArrowRight = +10px).
      fireEvent.keyDown(canvas, { key: "ArrowRight", shiftKey: true });
      expect(commands.getRevision()).toBe(3);
      expect(summary).toHaveTextContent("Zaznaczenie płótna: Ramka 1 (ramka), x 34, y 24, 160 na 120.");
      expect(screen.getByText(/Przesunięto Ramka 1 o 10 px w prawo\./)).toBeInTheDocument();

      // 3. Undo the move via Ctrl+Z keyboard shortcut.
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      await waitFor(() => {
        expect(commands.getRevision()).toBe(4);
      });
      expect(summary).toHaveTextContent("Zaznaczenie płótna: Ramka 1 (ramka), x 24, y 24, 160 na 120.");
      expect(screen.getByText(/Cofnięto\. Nowa wersja 4\./)).toBeInTheDocument();

      designView.unmount();

      // 4. Export via Deliver stage using keyboard / accessible controls.
      render(
        <LocalProjectContext.Provider value={project}>
          <MemoryRouter initialEntries={[`/p/${project.opened.projectId}/deliver`]}>
            <Routes>
              <Route path="/p/:projectId/deliver" element={<Deliver />} />
            </Routes>
          </MemoryRouter>
        </LocalProjectContext.Provider>,
      );

      const exportList = await screen.findByTestId("export-files");
      const downloadBtn = within(exportList).getByRole("button", { name: /Pobierz .*\.html/i });
      downloadBtn.focus();
      expect(downloadBtn).toHaveFocus();
      fireEvent.click(downloadBtn);
      expect(clickSpy).toHaveBeenCalled();
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      session.dispose();
      await repository.close();
    }
  }, 15_000);

  it("Acceptance: LayerTree keyboard alternative updates canvas selection description and flags locked/hidden nodes", () => {
    const unlocked = makeTestNode("n-1", "Hero Card", "rect", { x: 10, y: 20 });
    const locked = makeTestNode("n-2", "Locked Badge", "rect", { locked: true });
    const hidden = makeTestNode("n-3", "Hidden Note", "text", { visible: false });
    const doc: Document = {
      manifest: {
        format_version: FORMAT_VERSION,
        project_id: parseId("proj-tree"),
        document_id: parseId("doc-tree"),
        title: "Tree Test",
        active_branch: null,
        revision: 1,
        created_at: "2026-12-19T00:00:00.000Z",
        updated_at: "2026-12-19T00:00:00.000Z",
        pages: [
          {
            id: parseId("page-1"),
            name: "Page 1",
            nodes: [unlocked, locked, hidden],
            ordered_root_ids: [parseId("n-1"), parseId("n-2"), parseId("n-3")],
          },
        ],
      },
      tokens: [],
      components: [],
    };
    const store = new DocumentStore({ document: doc });

    render(
      <Design
        document={doc}
        pageId="page-1"
        loadRenderer={missingWasm}
        onPreview={(b) => previewCanvasCommand(store, b)}
        onCommand={(b) => applyCanvasCommand(store, b)}
      />,
    );

    const tree = screen.getByRole("tree", { name: "Warstwy" });
    const summary = screen.getByTestId("canvas-selection-summary");

    // Select the layer at the back, the last row, via keyboard in LayerTree
    tree.focus();
    fireEvent.keyDown(tree, { key: "End" });
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(summary).toHaveTextContent("Zaznaczenie płótna: Hero Card (prostokąt), x 10, y 20, 140 na 80.");

    // Attempt to select locked node -> refused with status announcement and selection preserved
    fireEvent.keyDown(tree, { key: "ArrowUp" });
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(screen.getByText("Locked Badge jest zablokowana.")).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: /Locked Badge, prostokąt, zablokowana/ })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(summary).toHaveTextContent("Zaznaczenie płótna: Hero Card (prostokąt)");

    // Attempt to select hidden node -> refused with status announcement
    fireEvent.keyDown(tree, { key: "Home" });
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(screen.getByText("Hidden Note jest ukryta.")).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: /Hidden Note, tekst, ukryta/ })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  it("Acceptance: regression checks for skip link, document title, CommandPalette activedescendant, tablists, radiogroup, and AssetPanel", () => {
    // 1. Skip link in Shell
    render(
      <MemoryRouter initialEntries={["/p/proj-1/plan"]}>
        <Shell
          project={{ id: "proj-1", name: "Forma", branch: "main" }}
          theme="light"
          onThemeToggle={vi.fn()}
          onOpenHelp={vi.fn()}
          isHelpOpen={false}
        >
          <div>Content</div>
        </Shell>
      </MemoryRouter>,
    );
    const skip = screen.getByRole("link", { name: "Przejdź do treści głównej" });
    expect(skip).toHaveAttribute("href", "#main");
    const helpBtn = screen.getByRole("button", { name: "Otwórz pomoc i skróty" });
    expect(helpBtn).toHaveAttribute("aria-haspopup", "dialog");
    expect(helpBtn).toHaveAttribute("aria-expanded", "false");

    // 2. CommandPalette aria-activedescendant tracks ArrowDown/ArrowUp
    const commands = buildEditorCommands(
      {
        canEdit: true,
        canUndo: false,
        canRedo: false,
        dirty: false,
        saving: false,
        selectionCount: 0,
        canvasReady: true,
        tool: "select",
      },
      {
        setTool: vi.fn(),
        undo: vi.fn(),
        redo: vi.fn(),
        save: vi.fn(),
        openHistory: vi.fn(),
        openPalette: vi.fn(),
        deleteSelection: vi.fn(),
        zoomIn: vi.fn(),
        zoomOut: vi.fn(),
        fitPage: vi.fn(),
        fitSelection: vi.fn(),
        focusLayers: vi.fn(),
        focusInspector: vi.fn(),
      },
    );
    render(<CommandPalette open={true} commands={commands} onClose={vi.fn()} />);
    const searchbox = screen.getByRole("searchbox", { name: "Szukaj polecenia" });
    const firstActive = searchbox.getAttribute("aria-activedescendant");
    expect(firstActive).toBeTruthy();
    fireEvent.keyDown(searchbox, { key: "ArrowDown" });
    const secondActive = searchbox.getAttribute("aria-activedescendant");
    expect(secondActive).toBeTruthy();
    expect(secondActive).not.toBe(firstActive);

    // 3. StarterTemplatePicker radiogroup arrow keys + roving tabIndex
    function PickerHarness() {
      const [sel, setSel] = React.useState<StarterSelection>("blank");
      return <StarterTemplatePicker selected={sel} onSelect={setSel} />;
    }
    render(<PickerHarness />);
    const blankRadio = screen.getByTestId("starter-option-blank");
    expect(blankRadio).toHaveAttribute("tabindex", "0");
    blankRadio.focus();
    fireEvent.keyDown(blankRadio, { key: "ArrowRight" });
    const firstKit = screen.getAllByRole("radio")[1]!;
    expect(firstKit).toHaveAttribute("aria-checked", "true");
    expect(firstKit).toHaveAttribute("tabindex", "0");
    expect(firstKit).toHaveFocus();

    // 4. AssetPanel unique Place/Remove accessible names
    const assets: Asset[] = [
      { id: "hero.png", sha256: "aaa111", mime_type: "image/png", byte_size: 128, url: "data:image/png;base64," },
      { id: "logo.svg", sha256: "bbb222", mime_type: "image/svg+xml", byte_size: 64, url: "data:image/svg+xml;base64," },
    ];
    render(
      <AssetPanel
        isOpen={true}
        onClose={vi.fn()}
        assets={assets}
        onPlace={vi.fn()}
        onImport={vi.fn()}
        onRemove={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Umieść Obraz 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Umieść Obraz 2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Usuń Obraz 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Usuń Obraz 2" })).toBeInTheDocument();
  });

  it("Acceptance: Design and LibraryPanel tablists support arrow-key navigation and aria-controls/aria-labelledby", () => {
    const doc: Document = {
      manifest: {
        format_version: FORMAT_VERSION,
        project_id: parseId("proj-tabs"),
        document_id: parseId("doc-tabs"),
        title: "Tabs",
        active_branch: null,
        revision: 1,
        created_at: "2026-12-19T00:00:00.000Z",
        updated_at: "2026-12-19T00:00:00.000Z",
        pages: [
          {
            id: parseId("page-1"),
            name: "Page 1",
            nodes: [],
            ordered_root_ids: [],
          },
        ],
      },
      tokens: [],
      components: [],
    };
    const store = new DocumentStore({ document: doc });

    const { unmount } = render(
      <Design
        document={doc}
        pageId="page-1"
        loadRenderer={missingWasm}
        onCommand={(b) => applyCanvasCommand(store, b)}
      />,
    );

    const layersTab = screen.getByRole("tab", { name: "Warstwy" });
    const libraryTab = screen.getByRole("tab", { name: "Biblioteka" });
    expect(layersTab).toHaveAttribute("aria-controls");
    expect(layersTab).toHaveAttribute("tabindex", "0");
    expect(libraryTab).toHaveAttribute("tabindex", "-1");

    layersTab.focus();
    fireEvent.keyDown(layersTab, { key: "ArrowRight" });
    expect(libraryTab).toHaveAttribute("aria-selected", "true");
    expect(libraryTab).toHaveFocus();
    const libPanel = screen.getByRole("tabpanel", { name: "Biblioteka" });
    expect(libPanel.id).toBe(libraryTab.getAttribute("aria-controls"));

    unmount();

    // The sections of the library are one list
    render(
      <LibraryPanel
        document={doc}
        pageId="page-1"
        selection={[]}
        onCommand={(b) => applyCanvasCommand(store, b)}
      />,
    );
    const sections = screen.getByRole("combobox", { name: "Sekcja biblioteki" });
    expect(sections).toHaveDisplayValue("Przegląd");
    fireEvent.change(sections, { target: { value: "components" } });
    expect(sections).toHaveDisplayValue("Komponenty");
    const nextPanel = screen.getByRole("region", { name: "Komponenty" });
    expect(nextPanel.id).toBe(sections.getAttribute("aria-controls"));
  });

  it("Acceptance: App updates document.title for route context", async () => {
    window.history.pushState({}, "", "/projects");
    render(<App />);
    await waitFor(() => {
      expect(document.title).toBe("LayoutHero — Projekty");
    });
  });

  it("Negative test: unavailable VoiceOver+Safari or NVDA+Firefox keeps GO05 OPEN / NOT_MEASURED even when Chromium passes", () => {
    const result = evaluateGo05Readiness([
      {
        id: "chromium-a11y-tree",
        platform: "Linux (headless)",
        browser: "Chromium 140",
        assistiveTech: "Playwright Accessibility Snapshot + Keyboard",
        status: "PASS",
        reason: "Automated keyboard flow and ARIA tree verified.",
      },
      {
        id: "voiceover-safari",
        platform: "macOS/iOS",
        browser: "Safari",
        assistiveTech: "VoiceOver",
        status: "NOT_MEASURED",
        reason: "No macOS/Safari/VoiceOver on a Linux host.",
      },
      {
        id: "nvda-firefox",
        platform: "Windows",
        browser: "Firefox",
        assistiveTech: "NVDA",
        status: "NOT_MEASURED",
        reason: "No Windows/NVDA on a Linux host.",
      },
    ]);

    expect(result.gate).toBe("OPEN");
    expect(result.overall).toBe("NOT_MEASURED");
    expect(result.automatedChromiumStatus).toBe("PASS");
    expect(result.openReasons).toHaveLength(2);
    expect(result.openReasons[0]).toContain("VoiceOver");
    expect(result.openReasons[1]).toContain("NVDA");
  });

  it("Negative test: unavailable command in CommandPalette stays inert on Enter and exposes disabled reason", () => {
    const undoFn = vi.fn();
    const commands = buildEditorCommands(
      {
        canEdit: true,
        canUndo: false,
        canRedo: false,
        dirty: false,
        saving: false,
        selectionCount: 0,
        canvasReady: true,
        tool: "select",
      },
      {
        setTool: vi.fn(),
        undo: undoFn,
        redo: vi.fn(),
        save: vi.fn(),
        openHistory: vi.fn(),
        openPalette: vi.fn(),
        deleteSelection: vi.fn(),
        zoomIn: vi.fn(),
        zoomOut: vi.fn(),
        fitPage: vi.fn(),
        fitSelection: vi.fn(),
        focusLayers: vi.fn(),
        focusInspector: vi.fn(),
      },
    );
    render(<CommandPalette open={true} commands={commands} onClose={vi.fn()} />);
    const searchbox = screen.getByRole("searchbox", { name: "Szukaj polecenia" });
    fireEvent.change(searchbox, { target: { value: "Cofnij" } });
    const undoOption = screen.getByRole("option", { name: /Cofnij/ });
    expect(undoOption).toHaveAttribute("aria-disabled", "true");
    expect(undoOption).toHaveAccessibleDescription("Nie ma nic do cofnięcia.");
    fireEvent.keyDown(searchbox, { key: "Enter" });
    expect(undoFn).not.toHaveBeenCalled();
  });

  it("Acceptance: CanvasViewport exposes selection summary even when standalone", () => {
    const rect = makeTestNode("n-standalone", "Hero Banner", "rect", { x: 40, y: 50 });
    const doc: Document = {
      manifest: {
        format_version: FORMAT_VERSION,
        project_id: parseId("proj-cv"),
        document_id: parseId("doc-cv"),
        title: "Canvas Standalone",
        active_branch: null,
        revision: 1,
        created_at: "2026-12-19T00:00:00.000Z",
        updated_at: "2026-12-19T00:00:00.000Z",
        pages: [
          {
            id: parseId("page-1"),
            name: "Page 1",
            nodes: [rect],
            ordered_root_ids: [parseId("n-standalone")],
          },
        ],
      },
      tokens: [],
      components: [],
    };
    render(
      <CanvasViewport
        document={doc}
        pageId="page-1"
        tool="select"
        onToolChange={vi.fn()}
        selection={["n-standalone"]}
        onSelectionChange={vi.fn()}
        onCommand={() => ({ ok: true, value: { revision: 1, events: [] } }) as never}
        loadRenderer={missingWasm}
      />,
    );
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    expect(canvas).toHaveAccessibleDescription(/Zaznaczenie płótna: Hero Banner \(prostokąt\), x 40, y 50, 140 na 80\./);
  });
});

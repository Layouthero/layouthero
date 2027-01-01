import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  toJson,
  type Document,
  type Node,
} from "@layouthero/core";
import { LocalProjectContext } from "../components/LocalProjectContext.ts";
import { ProjectDesign } from "../routes/ProjectDesign.tsx";
import {
  createCheckpointRepository,
  createProjectSession,
  replayJournalRecord,
  type IndexedDbCheckpointRepository,
  type LoadedProject,
  type ProjectStorageSession,
} from "../storage/index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "../storage/__tests__/mockIndexedDb.ts";
import {
  annotateShortcutConflicts,
  buildEditorCommands,
  commandForShortcut,
  matchEditorShortcut,
  searchCommands,
  type EditorCommand,
} from "./commands.ts";
import {
  compareRevisionDocuments,
  nameRevision,
  openHistory,
  planRestore,
  upsertNamedPoint,
} from "./history.ts";
import { isIsolatedKeyEvent } from "./inputGuard.ts";

const readyContext = {
  canEdit: true,
  canUndo: true,
  canRedo: false,
  dirty: false,
  saving: false,
  selectionCount: 0,
  canvasReady: true,
  tool: "select" as const,
};

/** A command of the open page, from the menu on its row. */
function pageCommand(name: string): void {
  fireEvent.click(screen.getByRole("button", { name: "Akcje strony" }));
  fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(`^${name}`) }));
}

function catalog(): EditorCommand[] {
  return buildEditorCommands(readyContext, {
    setTool: () => undefined,
    undo: () => undefined,
    redo: () => undefined,
    save: () => undefined,
    openHistory: () => undefined,
    openPalette: () => undefined,
    deleteSelection: () => undefined,
    zoomIn: () => undefined,
    zoomOut: () => undefined,
    fitPage: () => undefined,
    fitSelection: () => undefined,
    focusLayers: () => undefined,
    focusInspector: () => undefined,
  });
}

describe("editor command search and history plans", () => {
  it("searches working commands by label and shortcut and reports no match", () => {
    const commands = catalog();
    expect(searchCommands(commands, "").map((command) => command.id)).toContain("undo");
    expect(searchCommands(commands, "cof").map((command) => command.id)).toEqual(["undo"]);
    expect(searchCommands(commands, "Ctrl+Shift+Z").map((command) => command.id)).toEqual(["redo"]);
    expect(searchCommands(commands, "brak-xyz")).toEqual([]);
    const redo = searchCommands(commands, "ponów")[0];
    expect(redo?.available).toBe(false);
    expect(redo?.unavailableReason).toBe("Nie ma nic do ponowienia.");
    // Every tool that makes a layer is found by what the person wants to do.
    expect(searchCommands(commands, "dodaj").map((command) => command.id)).toEqual(["frame", "rect", "ellipse", "line", "arrow", "polygon", "star", "text", "pen", "pencil"]);
    const pen = searchCommands(commands, "pióro")[0];
    expect(pen?.available).toBe(true); // D64: the pen tool exists, bound to P
    expect(pen?.shortcut).toBe("P");
  });

  it("blocks a shortcut shared by two available commands", () => {
    const commands = annotateShortcutConflicts([
      { id: "a", shortcut: "Mod+K", available: true },
      { id: "b", shortcut: "Mod+K", available: true },
      { id: "c", shortcut: "Mod+K", available: false },
    ]);
    expect(commands.filter((command) => command.shortcutConflict).map((command) => command.id)).toEqual(["a", "b"]);
    expect(commandForShortcut(commands as EditorCommand[], "Mod+K")).toBe("conflict");
    expect(matchEditorShortcut({ key: "z", ctrlKey: true, metaKey: false, shiftKey: true, altKey: false })).toBe(
      "Mod+Shift+Z",
    );
    expect(matchEditorShortcut({ key: "k", ctrlKey: false, metaKey: true, shiftKey: false, altKey: false })).toBe(
      "Mod+K",
    );
  });

  it("plans restore for any available older revision and names the current revision", () => {
    const log = openHistory({
      manifest: { revision: 1, pages: [{ nodes: [] }] },
      components: [],
    } as never);
    expect(planRestore({ currentRevision: 1, selected: log[0] ?? null, availableRevisions: [] }).ok).toBe(false);
    const named = nameRevision(log, 1, "  Start  ");
    expect(named.ok).toBe(true);
    if (!named.ok) return;
    expect(named.name).toBe("Start");
    expect(nameRevision(log, 1, "   ").ok).toBe(false);
    const selected = { ...named.log[0]!, revision: 2 };
    expect(planRestore({ currentRevision: 4, selected, availableRevisions: [1, 2, 3] })).toEqual({
      ok: true,
      targetRevision: 2,
    });
    const missing = planRestore({ currentRevision: 4, selected, availableRevisions: [1, 3] });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.message).toMatch(/dostępnej historii/);
    expect(planRestore({ currentRevision: 2, selected, availableRevisions: [1, 2] }).ok).toBe(false);
  });

  it("opens history with durable stored snapshots and compares actual revision content", () => {
    const page = { id: { type: "uuid", value: "page-1" }, name: "Strona 1" };
    const frame = {
      id: { type: "uuid", value: "node-1" },
      kind: "frame",
      name: "Ramka 1",
      parent_id: null,
      children: [],
      visible: true,
      locked: false,
    };
    const docA = {
      manifest: {
        revision: 1,
        title: "Historia",
        pages: [{ ...page, nodes: [], ordered_root_ids: [] }],
      },
      tokens: [],
      components: [],
    } as unknown as Document;
    const docB = {
      manifest: {
        revision: 2,
        title: "Historia",
        pages: [{ ...page, nodes: [frame], ordered_root_ids: [frame.id] }],
      },
      tokens: [],
      components: [],
    } as unknown as Document;
    const renamedB = {
      ...docB,
      manifest: {
        ...docB.manifest,
        revision: 3,
        pages: [{ ...page, nodes: [{ ...frame, name: "Ramka 2" }], ordered_root_ids: [frame.id] }],
      },
    } as unknown as Document;

    const opened = openHistory(docB, {
      past: [{ target_revision: 1, document: docA, changed_ids: [] }],
      future: [{ target_revision: 3, document: renamedB, changed_ids: [] }],
    });
    expect(opened.map((entry) => [entry.revision, entry.kind, entry.nodeCount])).toEqual([
      [1, "stored", 0],
      [2, "open", 1],
      [3, "stored", 1],
    ]);

    const added = compareRevisionDocuments(
      { revision: 2, document: docB },
      { revision: 1, document: docA },
    );
    expect(added.sameContent).toBe(false);
    expect(added.onlyCurrent).toEqual(["Ramka 1"]);
    expect(added.onlySelected).toEqual([]);
    expect(added.changed).toEqual([]);
    expect(added.summary).toMatch(/Porównanie: bieżąca wersja 2/);
    expect(added.summary).toMatch(/Tylko w bieżącej: Ramka 1/);

    const sameCountChanged = compareRevisionDocuments(
      { revision: 3, document: renamedB },
      { revision: 2, document: docB },
    );
    expect(sameCountChanged.sameContent).toBe(false);
    expect(sameCountChanged.onlyCurrent).toEqual([]);
    expect(sameCountChanged.onlySelected).toEqual([]);
    expect(sameCountChanged.changed).toHaveLength(1);
    expect(sameCountChanged.summary).toMatch(/Zmienione w obu:/);

    const sameContent = compareRevisionDocuments(
      { revision: 5, document: docB },
      { revision: 2, document: docB },
    );
    expect(sameContent.sameContent).toBe(true);
    expect(sameContent.summary).toMatch(/Zawartość identyczna/);
  });

  describe("history compares page and project settings", () => {
    const id = (value: string) => ({ value });
    const section = (identity: string, name: string) => ({ id: id(identity), name, frame_ids: [id("one"), id("two")] });
    const compare = (edit: (page: Document["manifest"]["pages"][number], document: Document) => unknown) => {
      const current = {
        manifest: {
          revision: 1, title: "Test", pages: [
            { id: id("page"), name: "One", nodes: [], ordered_root_ids: [id("one"), id("two")], sections: [section("a", "Alpha"), section("b", "Beta")] },
            { id: id("other"), name: "Two", nodes: [], ordered_root_ids: [] },
          ],
        }, tokens: [{ id: id("red"), name: "red" }, { id: id("blue"), name: "blue" }], components: [],
      } as unknown as Document;
      const selected = structuredClone(current);
      edit(selected.manifest.pages[0]!, selected);
      return compareRevisionDocuments({ revision: 1, document: current }, { revision: 2, document: selected });
    };

    it("names added, removed and renamed sections by their identities", () => {
      const outcome = compare((page) => {
        page.sections![0]!.name = "Renamed";
        page.sections!.splice(1, 1, section("c", "New"));
      });
      expect(outcome.sameContent).toBe(false);
      expect(outcome.changed).toEqual([expect.stringMatching(/Alpha.*Renamed/)]);
      expect(outcome.onlyCurrent).toEqual([expect.stringContaining("Beta")]);
      expect(outcome.onlySelected).toEqual([expect.stringContaining("New")]);
    });

    it.each([
      ["section order", (page) => page.sections!.reverse()],
      ["section member order", (page) => page.sections![0]!.frame_ids.reverse()],
      ["section members", (page) => page.sections![0]!.frame_ids.pop()],
      ["root order", (page) => page.ordered_root_ids.reverse()],
      ["token order", (_page, doc) => doc.tokens.reverse()],
      ["site settings", (_page, doc) => Object.assign(doc.manifest, { site: { url: "https://example.com" } })],
      ["page settings", (page) => Object.assign(page, { web: { title: "Another title" } })],
      ["page order", (_page, doc) => doc.manifest.pages.reverse()],
      ["page canvas color", (page) => Object.assign(page, { canvas_color: { r: 0, g: 0, b: 0, a: 255 } })],
      ["page guides", (page) => Object.assign(page, { guides: [{ id: id("guide"), axis: "x", position: 15 }] })],
      ["export areas", (page) => Object.assign(page, { export_areas: [{ id: id("area"), rect: { x: 1, y: 1, width: 20, height: 20 } }] })],
      ["prototype", (page) => Object.assign(page, { prototype: { start_frame_id: id("one"), links: [] } })],
      ["page modes", (page) => Object.assign(page, { modes: { collection: "night" } })],
      ["breakpoints", (_page, doc) => Object.assign(doc.manifest, { breakpoints: [{ id: id("phone"), name: "Phone", min_width: 0, max_width: 400 }] })],
      ...(["library", "quality_reviews", "fonts", "token_collections", "styles", "component_sets", "script_fonts", "animated_pictures", "export_presets"] as const)
        .map((key): [string, (page: Document["manifest"]["pages"][number], doc: Document) => unknown] =>
          [key, (_page, doc) => Object.assign(doc, { [key]: key === "script_fonts" || key === "library" ? { marker: true } : [{ id: id("new"), name: "New" }] })]),
    ] as [string, (page: Document["manifest"]["pages"][number], doc: Document) => unknown][])("detects an isolated %s change", (_label, edit) => {
      expect(compare(edit).sameContent).toBe(false);
    });

    it("ignores changing revision and storage timestamps", () => {
      expect(compare((_page, doc) => Object.assign(doc.manifest, { revision: 2, updated_at: "later" })).sameContent).toBe(true);
    });
  });

  it("upserts bounded named point snapshots with stable ids and validation", () => {
    const doc2 = {
      manifest: { revision: 2, pages: [{ nodes: [] }], components: [] },
      components: [],
    } as unknown as Document;
    const doc3 = {
      manifest: { revision: 3, pages: [{ nodes: [] }], components: [] },
      components: [],
    } as unknown as Document;
    const created = upsertNamedPoint([], {
      name: "  B  ",
      document: doc2,
      revision: 2,
      createdAt: "2026-12-18T10:00:00.000Z",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.point).toMatchObject({
      id: "point-2",
      name: "B",
      revision: 2,
      createdAt: "2026-12-18T10:00:00.000Z",
    });
    expect(created.point.document).not.toBe(doc2);
    expect(created.points).toHaveLength(1);

    const renamed = upsertNamedPoint(created.points, {
      name: "B po zmianie",
      document: doc2,
      revision: 2,
      createdAt: "2026-12-19T10:00:00.000Z",
    });
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.point.id).toBe("point-2");
    expect(renamed.point.createdAt).toBe("2026-12-18T10:00:00.000Z");
    expect(renamed.point.name).toBe("B po zmianie");

    expect(
      upsertNamedPoint(renamed.points, {
        name: "   ",
        document: doc2,
        revision: 2,
        createdAt: "2026-12-18T10:00:00.000Z",
      }).ok,
    ).toBe(false);
    expect(
      upsertNamedPoint(renamed.points, {
        name: "x".repeat(81),
        document: doc2,
        revision: 2,
        createdAt: "2026-12-18T10:00:00.000Z",
      }).ok,
    ).toBe(false);
    expect(
      upsertNamedPoint(renamed.points, {
        name: "Mismatch",
        document: doc3,
        revision: 2,
        createdAt: "2026-12-18T10:00:00.000Z",
      }).ok,
    ).toBe(false);
    const limited = upsertNamedPoint(renamed.points, {
      name: "C",
      document: doc3,
      revision: 3,
      createdAt: "2026-12-18T10:00:00.000Z",
      maxPoints: 1,
    });
    expect(limited.ok).toBe(false);
    if (!limited.ok) expect(limited.message).toMatch(/limit nazwanych punktów/);
    const updateAtLimit = upsertNamedPoint(renamed.points, {
      name: "B2",
      document: doc2,
      revision: 2,
      createdAt: "2026-12-18T10:00:00.000Z",
      maxPoints: 1,
    });
    expect(updateAtLimit.ok).toBe(true);
  });

  it("isolates text fields and IME from editor shortcuts", () => {
    const input = document.createElement("input");
    const field = document.createElement("textarea");
    const plain = document.createElement("div");
    const inlineRoot = document.createElement("div");
    inlineRoot.setAttribute("data-inline-editor", "true");
    const inlineButton = document.createElement("button");
    inlineRoot.appendChild(inlineButton);
    expect(isIsolatedKeyEvent({ target: input, isComposing: false, keyCode: 0 })).toBe(true);
    expect(isIsolatedKeyEvent({ target: field, isComposing: false, keyCode: 0 })).toBe(true);
    expect(isIsolatedKeyEvent({ target: inlineButton, isComposing: false, keyCode: 0 })).toBe(true);
    expect(isIsolatedKeyEvent({ target: plain, isComposing: true, keyCode: 0 })).toBe(true);
    expect(isIsolatedKeyEvent({ target: plain, isComposing: false, keyCode: 229 })).toBe(true);
    expect(isIsolatedKeyEvent({ target: plain, isComposing: false, keyCode: 0 })).toBe(false);
  });
});

interface Harness {
  idbEnv: MockIndexedDbEnvironment;
  dbName: string;
  repository: IndexedDbCheckpointRepository;
  other: IndexedDbCheckpointRepository;
  session: ProjectStorageSession;
  commands: DocumentStore;
  created: LoadedProject;
  unmount: () => void;
}

function RouteLocationProbe() {
  const location = useLocation();
  return (
    <span data-testid="route-location" hidden>
      {location.pathname}
    </span>
  );
}

async function renderProject(
  maxHistoryEntries?: number,
  autosaveDebounceMs: number | null = 0,
): Promise<Harness> {
  const idbEnv = new MockIndexedDbEnvironment();
  const dbName = "layouthero-m1-10";
  const bus = createMockBroadcastChannelBus();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 11, 17, 12, 0, tick++));
  const repository = createCheckpointRepository({
    dbName,
    tabId: "tab-editor",
    indexedDB: idbEnv.factory,
    broadcastChannelFactory: bus,
    now,
  });
  const other = createCheckpointRepository({
    dbName,
    tabId: "tab-other",
    indexedDB: idbEnv.factory,
    broadcastChannelFactory: bus,
    now,
  });
  const created = await repository.createProject({ title: "Historia" });
  if (!created.ok) throw new Error(created.error.message);
  const session = createProjectSession({
    repository,
    projectId: created.value.projectId,
    initialProject: created.value,
    autosaveDebounceMs,
  });
  const commands = new DocumentStore({ document: created.value.document, ...(maxHistoryEntries === undefined ? {} : { maxHistoryEntries }) });
  const pageId = created.value.document.manifest.pages[0]!.id.value;
  const view = render(
    <LocalProjectContext.Provider value={{ opened: created.value, commands, session }}>
      <MemoryRouter initialEntries={[`/p/${created.value.projectId}/design/${pageId}`]}>
        <RouteLocationProbe />
        <Routes>
          <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
        </Routes>
      </MemoryRouter>
    </LocalProjectContext.Provider>,
  );
  await screen.findByRole("application", { name: "Płótno projektu" });
  return {
    idbEnv,
    dbName,
    repository,
    other,
    session,
    commands,
    created: created.value,
    unmount: view.unmount,
  };
}

async function createWithTool(label: string) {
  fireEvent.click(screen.getByRole("button", { name: label, exact: true }));
  fireEvent.keyDown(screen.getByRole("application", { name: "Płótno projektu" }), { key: "Enter" });
  if (label === "Tekst (T)") writeNewText("Tekst");
}

/** The text tool opens the editor at once; the layer comes with its text (P1-B-07). */
function writeNewText(characters: string) {
  const inline = screen.getByLabelText(/Edytuj tekst/);
  expect(inline).toHaveFocus();
  fireEvent.change(inline, { target: { value: characters } });
  fireEvent.keyDown(inline, { key: "Enter", ctrlKey: true });
}

function testRectNode(id: string, name: string): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 10, y: 20, width: 120, height: 80, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "solid", r: 45, g: 120, b: 240, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

describe("project route history, shortcuts and conflicts", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("wasm unavailable in test")));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("disables undo when the last retained entry is consumed", async () => {
    const harness = await renderProject(1);
    try {
      await createWithTool("Ramka (F)");
      await createWithTool("Ramka (F)");
      expect(harness.commands.getRevision()).toBe(3);
      const undo = screen.getByRole("button", { name: "Cofnij" });
      fireEvent.click(undo);
      expect(harness.commands.getRevision()).toBe(4);
      expect(undo).toBeDisabled();
      expect(screen.getByRole("button", { name: "Ponów" })).toBeEnabled();
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("undo and redo publish new revisions and the undone document is what IndexedDB reopens", async () => {
    const harness = await renderProject();
    try {
      expect(screen.getByRole("button", { name: "Cofnij" })).toBeDisabled();
      expect(screen.getByText("Wersja 1")).toBeInTheDocument();
      await createWithTool("Ramka (F)");
      expect(await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      expect(await screen.findByText("Cofnięto. Nowa wersja 3.")).toBeInTheDocument();
      expect(screen.getByText("Wersja 3")).toBeInTheDocument();
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();
      expect(harness.commands.getRevision()).toBe(3);

      fireEvent.click(screen.getByRole("button", { name: "Ponów" }));
      expect(await screen.findByText("Ponowiono. Nowa wersja 4.")).toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      await screen.findByText("Cofnięto. Nowa wersja 5.");
      await waitFor(async () => {
        const reopened = await harness.repository.open(harness.created.projectId);
        expect(reopened.ok).toBe(true);
        if (!reopened.ok) return;
        expect(reopened.value.document.manifest.revision).toBe(5);
        expect(reopened.value.document.manifest.pages[0]!.nodes).toHaveLength(0);
      });
      const reopened = await harness.repository.open(harness.created.projectId);
      expect(reopened.ok).toBe(true);
      if (!reopened.ok) return;
      expect(reopened.value.history).not.toBeNull();
      const fresh = new DocumentStore({
        document: reopened.value.document,
        history: reopened.value.history ?? undefined,
      });
      expect(fresh.getRevision()).toBe(5);
      expect(fresh.undo().ok).toBe(false);
      const redone = fresh.redo();
      expect(redone.ok).toBe(true);
      expect(fresh.getRevision()).toBe(6);
      expect(fresh.getDocument().manifest.format_version).toBe(FORMAT_VERSION);
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("undoes and redoes saved history after reopening the normal editor route", async () => {
    const harness = await renderProject();
    let firstMounted = true;
    let remounted: { unmount: () => void; session: ProjectStorageSession } | null = null;
    try {
      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        expect(saved.value.document.manifest.revision).toBe(2);
        expect(saved.value.history?.past).toHaveLength(1);
      });

      harness.unmount();
      firstMounted = false;
      harness.session.dispose();
      const reopened = await harness.repository.reopen(harness.created.projectId);
      expect(reopened.ok).toBe(true);
      if (!reopened.ok) return;
      expect(reopened.value.history?.past).toHaveLength(1);

      const commands = new DocumentStore({
        document: reopened.value.document,
        history: reopened.value.history ?? undefined,
      });
      const session = createProjectSession({
        repository: harness.repository,
        projectId: reopened.value.projectId,
        initialProject: reopened.value,
        autosaveDebounceMs: 0,
      });
      const pageId = reopened.value.document.manifest.pages[0]!.id.value;
      const view = render(
        <LocalProjectContext.Provider value={{ opened: reopened.value, commands, session }}>
          <MemoryRouter initialEntries={[`/p/${reopened.value.projectId}/design/${pageId}`]}>
            <Routes>
              <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
            </Routes>
          </MemoryRouter>
        </LocalProjectContext.Provider>,
      );
      remounted = { unmount: view.unmount, session };
      await screen.findByRole("application", { name: "Płótno projektu" });
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Ponów" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Cofnij" })).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      expect(screen.queryByText(/Historia sprzed ponownego otwarcia/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Zamknij historię" }));

      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      expect(await screen.findByText("Cofnięto. Nowa wersja 3.")).toBeInTheDocument();
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        expect(saved.value.document.manifest.revision).toBe(3);
        expect(saved.value.document.manifest.pages[0]!.nodes).toHaveLength(0);
        expect(saved.value.history?.future).toHaveLength(1);
        expect(remounted?.session.getState()?.status).toBe("clean");
      });

      fireEvent.click(screen.getByRole("button", { name: "Ponów" }));
      expect(await screen.findByText("Ponowiono. Nowa wersja 4.")).toBeInTheDocument();
      expect(await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        expect(saved.value.document.manifest.revision).toBe(4);
        expect(saved.value.document.manifest.pages[0]!.nodes).toHaveLength(1);
        expect(saved.value.history?.past).toHaveLength(1);
        expect(saved.value.history?.future).toHaveLength(0);
      });
    } finally {
      remounted?.unmount();
      remounted?.session.dispose();
      if (firstMounted) harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("shows the explicit undo boundary for legacy data without saved history", async () => {
    const harness = await renderProject();
    let firstMounted = true;
    let reloaded: { unmount: () => void; session: ProjectStorageSession } | null = null;
    try {
      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        expect(saved.value.document.manifest.revision).toBe(2);
        expect(saved.value.history).not.toBeNull();
      });
      harness.unmount();
      firstMounted = false;
      harness.session.dispose();
      // Simulate a legacy project record that has no persisted history entry.
      harness.idbEnv.deleteRawStoreRecord(
        harness.dbName,
        "history",
        harness.created.projectId,
      );
      const reopened = await harness.repository.open(harness.created.projectId);
      expect(reopened.ok).toBe(true);
      if (!reopened.ok) return;
      expect(reopened.value.history).toBeNull();
      const commands = new DocumentStore({
        document: reopened.value.document,
        history: reopened.value.history ?? undefined,
      });
      const session = createProjectSession({
        repository: harness.repository,
        projectId: reopened.value.projectId,
        initialProject: reopened.value,
        autosaveDebounceMs: 0,
      });
      const pageId = reopened.value.document.manifest.pages[0]!.id.value;
      const view = render(
        <LocalProjectContext.Provider value={{ opened: reopened.value, commands, session }}>
          <MemoryRouter initialEntries={[`/p/${reopened.value.projectId}/design/${pageId}`]}>
            <Routes>
              <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
            </Routes>
          </MemoryRouter>
        </LocalProjectContext.Provider>,
      );
      reloaded = { unmount: view.unmount, session };
      await screen.findByRole("application", { name: "Płótno projektu" });
      expect(screen.getByRole("button", { name: "Cofnij" })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      expect(
        screen.getByText("Historia sprzed ponownego otwarcia jest niedostępna. Zostaje bieżąca wersja."),
      ).toBeInTheDocument();
      expect(commands.getDocument().manifest.format_version).toBe(FORMAT_VERSION);
      expect(commands.undo().ok).toBe(false);
    } finally {
      if (firstMounted) harness.unmount();
      reloaded?.unmount();
      reloaded?.session.dispose();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("restores a named checkpoint as a new revision and that restore can be redone", async () => {
    const harness = await renderProject();
    try {
      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      const name = screen.getByLabelText("Nazwa punktu");
      fireEvent.change(name, { target: { value: "   " } });
      fireEvent.click(screen.getByRole("button", { name: "Nazwij bieżący punkt" }));
      expect(screen.getByText("Nazwa punktu nie może być pusta.")).toBeInTheDocument();
      fireEvent.change(name, { target: { value: "Po ramce" } });
      fireEvent.keyDown(name, { key: "z", ctrlKey: true });
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Nazwij bieżący punkt" }));
      expect(await screen.findByText(/Nazwano punkt „Po ramce” przy wersji 2/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Zamknij historię" }));

      await createWithTool("Tekst (T)");
      expect(await screen.findByRole("treeitem", { name: /Tekst 1, tekst/i })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      fireEvent.click(screen.getByRole("button", { name: /Po ramce/ }));
      expect(screen.getByRole("status", { name: "Porównanie wersji" })).toHaveTextContent(/Po przywróceniu.*Znikną: Tekst 1/);
      fireEvent.click(screen.getByRole("button", { name: "Przywróć zaznaczony punkt" }));
      expect(await screen.findByText("Przywrócono wersję 2 jako nową wersję 4.")).toBeInTheDocument();
      expect(screen.queryByRole("treeitem", { name: /Tekst 1, tekst/i })).not.toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Wersja 3:/ })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Zamknij historię" }));
      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      expect(await screen.findByText("Cofnięto. Nowa wersja 5.")).toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Tekst 1, tekst/i })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Ponów" }));
      expect(await screen.findByText("Ponowiono. Nowa wersja 6.")).toBeInTheDocument();
      expect(screen.queryByRole("treeitem", { name: /Tekst 1, tekst/i })).not.toBeInTheDocument();
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("keeps named point B after undo and C, reloads it, and opens B as a separate project copy without changing C", async () => {
    const harness = await renderProject();
    let firstMounted = true;
    let remounted: { unmount: () => void; session: ProjectStorageSession } | null = null;
    try {
      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      fireEvent.change(screen.getByLabelText("Nazwa punktu"), { target: { value: "B" } });
      fireEvent.click(screen.getByRole("button", { name: "Nazwij bieżący punkt" }));
      expect(await screen.findByText(/Nazwano punkt „B” przy wersji 2/)).toBeInTheDocument();
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        expect(saved.value.namedPoints).toHaveLength(1);
        expect(saved.value.namedPoints[0]).toMatchObject({ id: "point-2", name: "B", revision: 2 });
        expect(saved.value.namedPoints[0]!.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
          "Ramka 1",
        ]);
      });
      fireEvent.click(screen.getByRole("button", { name: "Zamknij historię" }));

      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      expect(await screen.findByText("Cofnięto. Nowa wersja 3.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Ponów" })).toBeEnabled();
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();
      await createWithTool("Tekst (T)");
      expect(await screen.findByRole("treeitem", { name: /Tekst 1, tekst/i })).toBeInTheDocument();
      expect(screen.getByText("Wersja 4")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Ponów" })).toBeDisabled();
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();

      let originalBeforeCopy: LoadedProject | null = null;
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        originalBeforeCopy = saved.value;
        expect(saved.value.document.manifest.revision).toBe(4);
        expect(saved.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
          "Tekst 1",
        ]);
        expect(saved.value.history?.future).toEqual([]);
        expect(saved.value.namedPoints).toHaveLength(1);
        expect(saved.value.namedPoints[0]?.name).toBe("B");
        expect(saved.value.namedPoints[0]?.revision).toBe(2);
        expect(saved.value.namedPoints[0]?.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
          "Ramka 1",
        ]);
      });
      expect(originalBeforeCopy).not.toBeNull();
      if (!originalBeforeCopy) return;
      const bNodeId = originalBeforeCopy.namedPoints[0]!.document.manifest.pages[0]!.nodes[0]!.id.value;

      // Remount from IndexedDB as the normal editor route does after reload.
      harness.unmount();
      firstMounted = false;
      harness.session.dispose();
      const reopened = await harness.repository.reopen(harness.created.projectId);
      expect(reopened.ok).toBe(true);
      if (!reopened.ok) return;
      expect(reopened.value.document.manifest.revision).toBe(4);
      expect(reopened.value.namedPoints).toHaveLength(1);
      expect(reopened.value.history?.future).toEqual([]);
      const commands = new DocumentStore({
        document: reopened.value.document,
        history: reopened.value.history ?? undefined,
      });
      const session = createProjectSession({
        repository: harness.repository,
        projectId: reopened.value.projectId,
        initialProject: reopened.value,
        autosaveDebounceMs: 0,
      });
      const pageId = reopened.value.document.manifest.pages[0]!.id.value;
      const view = render(
        <LocalProjectContext.Provider value={{ opened: reopened.value, commands, session }}>
          <MemoryRouter initialEntries={[`/p/${reopened.value.projectId}/design/${pageId}`]}>
            <RouteLocationProbe />
            <Routes>
              <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
            </Routes>
          </MemoryRouter>
        </LocalProjectContext.Provider>,
      );
      remounted = { unmount: view.unmount, session };
      await screen.findByRole("application", { name: "Płótno projektu" });
      expect(screen.getByText("Wersja 4")).toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Tekst 1, tekst/i })).toBeInTheDocument();
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Ponów" })).toBeDisabled();

      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      // Undo no longer reaches B: it stays on the list as a named point, to be opened as a copy.
      fireEvent.click(screen.getByRole("button", { name: "Nazwane: 1" }));
      expect(within(screen.getByRole("list", { name: "Wersje" })).getAllByRole("button")).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: /^Wersja 2: B, / }));
      expect(screen.getByRole("button", { name: "Przywróć zaznaczony punkt" })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Otwórz jako kopię projektu" }));
      await waitFor(() => {
        const pathname = screen.getByTestId("route-location").textContent ?? "";
        expect(pathname).toMatch(/^\/p\/[^/]+\/design\/[^/]+$/);
        expect(pathname).not.toBe(`/p/${harness.created.projectId}/design/${pageId}`);
      });
      const copyPath = screen.getByTestId("route-location").textContent ?? "";
      const copiedProjectId = copyPath.split("/")[2]!;
      expect(copiedProjectId).not.toBe(harness.created.projectId);

      const copied = await harness.repository.open(copiedProjectId);
      expect(copied.ok).toBe(true);
      if (!copied.ok) return;
      expect(copied.value.projectId).toBe(copiedProjectId);
      expect(copied.value.documentId).not.toBe(reopened.value.documentId);
      expect(copied.value.title).toBe("Historia — B");
      expect(copied.value.revision).toBe(1);
      expect(copied.value.documentRevision).toBe(1);
      expect(copied.value.document.manifest.revision).toBe(1);
      expect(copied.value.history).toBeNull();
      expect(copied.value.namedPoints).toEqual([]);
      expect(copied.value.document.manifest.pages[0]!.id.value).toBe(pageId);
      expect(copied.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
        "Ramka 1",
      ]);
      expect(copied.value.document.manifest.pages[0]!.nodes[0]!.id.value).toBe(bNodeId);

      const originalAfterCopy = await harness.repository.open(harness.created.projectId);
      expect(originalAfterCopy.ok).toBe(true);
      if (!originalAfterCopy.ok) return;
      expect(originalAfterCopy.value.revision).toBe(originalBeforeCopy.revision);
      expect(originalAfterCopy.value.document.manifest.revision).toBe(4);
      expect(originalAfterCopy.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
        "Tekst 1",
      ]);
      expect(originalAfterCopy.value.namedPoints).toHaveLength(1);
      expect(originalAfterCopy.value.namedPoints[0]?.name).toBe("B");
      expect(originalAfterCopy.value.namedPoints[0]?.revision).toBe(2);
    } finally {
      remounted?.unmount();
      remounted?.session.dispose();
      if (firstMounted) harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("restores an older named point as one revision, keeps history, and undoes that restore once", async () => {
    const harness = await renderProject();
    try {
      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      fireEvent.change(screen.getByLabelText("Nazwa punktu"), { target: { value: "Po ramce" } });
      fireEvent.click(screen.getByRole("button", { name: "Nazwij bieżący punkt" }));
      fireEvent.click(screen.getByRole("button", { name: "Zamknij historię" }));
      await createWithTool("Tekst (T)");
      await screen.findByRole("treeitem", { name: /Tekst 1, tekst/i });
      await createWithTool("Elipsa (O)");
      await screen.findByRole("treeitem", { name: /Elipsa 1, elipsa/i });
      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      expect(screen.getByRole("button", { name: /Wersja 3:/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Wersja 4:/ })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /Po ramce/ }));
      fireEvent.click(screen.getByRole("button", { name: "Przywróć zaznaczony punkt" }));
      expect(await screen.findByText("Przywrócono wersję 2 jako nową wersję 5.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Wersja 3:/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Wersja 4:/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Po ramce/ })).toBeInTheDocument();
      expect(screen.queryByRole("treeitem", { name: /Tekst 1, tekst/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("treeitem", { name: /Elipsa 1, elipsa/i })).not.toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(harness.commands.getDocument().manifest.format_version).toBe(FORMAT_VERSION);
      fireEvent.click(screen.getByRole("button", { name: "Zamknij historię" }));
      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      expect(await screen.findByText("Cofnięto. Nowa wersja 6.")).toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Tekst 1, tekst/i })).toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Elipsa 1, elipsa/i })).toBeInTheDocument();
      expect(harness.commands.getRevision()).toBe(6);
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("compares stored snapshots read-only, restores A as C, and keeps B reachable after reopen", async () => {
    const harness = await renderProject();
    let firstMounted = true;
    let remounted: { unmount: () => void; session: ProjectStorageSession } | null = null;
    try {
      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        expect(saved.value.document.manifest.revision).toBe(2);
        expect(saved.value.history?.past.map((entry) => entry.target_revision)).toEqual([1]);
        expect(harness.session.getState()?.status).toBe("clean");
      });
      const beforePreview = await harness.repository.open(harness.created.projectId);
      expect(beforePreview.ok).toBe(true);
      if (!beforePreview.ok) return;
      const bNodeId = beforePreview.value.document.manifest.pages[0]!.nodes[0]!.id.value;

      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      fireEvent.click(screen.getByRole("button", { name: /Wersja 1:/ }));
      const dialog = screen.getByRole("dialog", { name: "Historia" });
      const compare = within(dialog).getByLabelText("Porównanie wersji");
      expect(compare).toHaveTextContent(/Znikną: Ramka 1$/);
      expect(harness.commands.getRevision()).toBe(2);
      expect(harness.session.getState()?.dirty).toBe(false);
      const afterPreview = await harness.repository.open(harness.created.projectId);
      expect(afterPreview.ok).toBe(true);
      if (!afterPreview.ok) return;
      expect(afterPreview.value.revision).toBe(beforePreview.value.revision);
      expect(afterPreview.value.document.manifest.revision).toBe(2);
      expect(afterPreview.value.history).toEqual(beforePreview.value.history);
      expect(afterPreview.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
        "Ramka 1",
      ]);

      fireEvent.click(screen.getByRole("button", { name: "Przywróć zaznaczony punkt" }));
      expect(await screen.findByText("Przywrócono wersję 1 jako nową wersję 3.")).toBeInTheDocument();
      expect(screen.getByText("Wersja 3")).toBeInTheDocument();
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        expect(saved.value.document.manifest.revision).toBe(3);
        expect(saved.value.document.manifest.pages[0]!.nodes).toHaveLength(0);
        expect(saved.value.history?.past.map((entry) => entry.target_revision)).toEqual([1, 2]);
        const bEntry = saved.value.history?.past.find((entry) => entry.target_revision === 2);
        expect(bEntry?.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual(["Ramka 1"]);
        expect(bEntry?.document.manifest.pages[0]!.nodes[0]!.id.value).toBe(bNodeId);
      });
      fireEvent.click(screen.getByRole("button", { name: "Zamknij historię" }));

      // Reopen the normal editor route from durable IndexedDB state as after reload/restart.
      harness.unmount();
      firstMounted = false;
      harness.session.dispose();
      const reopened = await harness.repository.reopen(harness.created.projectId);
      expect(reopened.ok).toBe(true);
      if (!reopened.ok) return;
      expect(reopened.value.document.manifest.revision).toBe(3);
      expect(reopened.value.history?.past.map((entry) => entry.target_revision)).toEqual([1, 2]);
      const commands = new DocumentStore({
        document: reopened.value.document,
        history: reopened.value.history ?? undefined,
      });
      const session = createProjectSession({
        repository: harness.repository,
        projectId: reopened.value.projectId,
        initialProject: reopened.value,
        autosaveDebounceMs: 0,
      });
      const pageId = reopened.value.document.manifest.pages[0]!.id.value;
      const view = render(
        <LocalProjectContext.Provider value={{ opened: reopened.value, commands, session }}>
          <MemoryRouter initialEntries={[`/p/${reopened.value.projectId}/design/${pageId}`]}>
            <Routes>
              <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
            </Routes>
          </MemoryRouter>
        </LocalProjectContext.Provider>,
      );
      remounted = { unmount: view.unmount, session };
      await screen.findByRole("application", { name: "Płótno projektu" });
      expect(screen.getByText("Wersja 3")).toBeInTheDocument();
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      expect(screen.getByRole("button", { name: /Wersja 1:/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Wersja 2:/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Wersja 3:/ })).toBeInTheDocument();
      const reopenedDialog = screen.getByRole("dialog", { name: "Historia" });
      const storedBeforePreview = await harness.repository.open(harness.created.projectId);
      expect(storedBeforePreview.ok).toBe(true);
      if (!storedBeforePreview.ok) return;
      fireEvent.click(screen.getByRole("button", { name: /Wersja 2:/ }));
      expect(within(reopenedDialog).getByLabelText("Porównanie wersji")).toHaveTextContent(
        /Wrócą: Ramka 1$/,
      );
      expect(session.getState()?.dirty).toBe(false);
      expect(commands.getRevision()).toBe(3);
      const storedAfterPreview = await harness.repository.open(harness.created.projectId);
      expect(storedAfterPreview.ok).toBe(true);
      if (!storedAfterPreview.ok) return;
      expect(storedAfterPreview.value.revision).toBe(storedBeforePreview.value.revision);
      expect(storedAfterPreview.value.history).toEqual(storedBeforePreview.value.history);

      fireEvent.click(screen.getByRole("button", { name: "Przywróć zaznaczony punkt" }));
      expect(screen.getByText("Wersja 4")).toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        expect(saved.value.document.manifest.revision).toBe(4);
        expect(saved.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual(["Ramka 1"]);
        expect(saved.value.document.manifest.pages[0]!.nodes[0]!.id.value).toBe(bNodeId);
        expect(saved.value.history?.past.map((entry) => entry.target_revision)).toEqual([1, 2, 3]);
      });
      fireEvent.click(screen.getByRole("button", { name: "Zamknij historię" }));
      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      expect(await screen.findByText("Cofnięto. Nowa wersja 5.")).toBeInTheDocument();
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();
      expect(commands.getRevision()).toBe(5);
    } finally {
      remounted?.unmount();
      remounted?.session.dispose();
      if (firstMounted) harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("keeps history preview read-only and blocks restore when the permission hook denies undo", async () => {
    const harness = await renderProject();
    try {
      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        expect(saved.value.history?.past).toHaveLength(1);
        expect(harness.session.getState()?.status).toBe("clean");
      });
      const before = await harness.repository.open(harness.created.projectId);
      expect(before.ok).toBe(true);
      if (!before.ok) return;
      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      fireEvent.click(screen.getByRole("button", { name: /Wersja 1:/ }));
      const dialog = screen.getByRole("dialog", { name: "Historia" });
      expect(within(dialog).getByLabelText("Porównanie wersji")).toHaveTextContent(
        /Znikną: Ramka 1$/,
      );
      expect(harness.commands.getRevision()).toBe(2);
      expect(harness.session.getState()?.dirty).toBe(false);
      const afterPreview = await harness.repository.open(harness.created.projectId);
      expect(afterPreview.ok).toBe(true);
      if (!afterPreview.ok) return;
      expect(afterPreview.value.revision).toBe(before.value.revision);
      expect(afterPreview.value.history).toEqual(before.value.history);
      expect(afterPreview.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
        "Ramka 1",
      ]);
      expect(harness.commands.getDocument().manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
        "Ramka 1",
      ]);

      harness.commands.setPermissionHook(() => ({ ok: false, reason: "undo_redo denied in test" }));
      fireEvent.click(screen.getByRole("button", { name: "Przywróć zaznaczony punkt" }));
      expect(
        await within(dialog).findByText("To polecenie jest zablokowane dla bieżącej roli."),
      ).toBeInTheDocument();
      expect(harness.commands.getRevision()).toBe(2);
      expect(screen.getByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(harness.session.getState()?.dirty).toBe(false);
      const afterDenied = await harness.repository.open(harness.created.projectId);
      expect(afterDenied.ok).toBe(true);
      if (!afterDenied.ok) return;
      expect(afterDenied.value.revision).toBe(before.value.revision);
      expect(afterDenied.value.history).toEqual(before.value.history);
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("refuses restore while an IndexedDB tab conflict is open and keeps the local document", async () => {
    const harness = await renderProject();
    try {
      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      fireEvent.change(screen.getByLabelText("Nazwa punktu"), { target: { value: "Po ramce" } });
      fireEvent.click(screen.getByRole("button", { name: "Nazwij bieżący punkt" }));
      fireEvent.click(screen.getByRole("button", { name: "Zamknij historię" }));
      await createWithTool("Tekst (T)");
      await screen.findByRole("treeitem", { name: /Tekst 1, tekst/i });
      await waitFor(() => {
        const state = harness.session.getState();
        expect(state?.status).toBe("clean");
        expect(state?.documentRevision).toBe(3);
      });
      const saved = harness.session.getState();
      const rival = structuredClone(harness.commands.getDocument());
      rival.manifest.title = "Inna karta";
      const committed = await harness.other.commit({
        projectId: harness.created.projectId,
        expectedRevision: saved?.revision ?? harness.created.revision,
        document: rival,
      });
      expect(committed.ok).toBe(true);
      expect(
        await screen.findByText("Inna karta zapisała nowszą wersję tego projektu."),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      fireEvent.click(screen.getByRole("button", { name: /Po ramce/ }));
      fireEvent.click(screen.getByRole("button", { name: "Przywróć zaznaczony punkt" }));
      const dialog = screen.getByRole("dialog", { name: "Historia" });
      expect(
        await within(dialog).findByText("Inna karta zapisała nowszą wersję tego projektu."),
      ).toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Tekst 1, tekst/i })).toBeInTheDocument();
      expect(harness.commands.getRevision()).toBe(3);
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("searches and runs commands from the keyboard, then restores focus", async () => {
    const harness = await renderProject();
    try {
      const canvas = screen.getByRole("application", { name: "Płótno projektu" });
      canvas.focus();
      fireEvent.keyDown(canvas, { key: "z", ctrlKey: true });
      expect(await screen.findByText("Nie ma nic do cofnięcia.")).toBeInTheDocument();
      expect(screen.getByText("Wersja 1")).toBeInTheDocument();

      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      const commands = screen.getByRole("button", { name: "Polecenia" });
      commands.focus();
      fireEvent.click(commands);
      const search = await screen.findByRole("searchbox", { name: "Szukaj polecenia" });
      expect(search).toHaveFocus();
      fireEvent.change(search, { target: { value: "zzzz-brak" } });
      expect(screen.getByText(/Brak poleceń dla „zzzz-brak”/)).toBeInTheDocument();
      fireEvent.change(search, { target: { value: "ponów" } });
      expect(within(screen.getByRole("dialog", { name: "Polecenia" })).getByText("Nie ma nic do ponowienia.")).toBeInTheDocument();
      fireEvent.keyDown(search, { key: "Enter" });
      expect(screen.getByRole("dialog", { name: "Polecenia" })).toBeInTheDocument();
      fireEvent.change(search, { target: { value: "ctrl+z" } });
      const option = screen.getByRole("option", { name: /Cofnij/ });
      expect(option).toHaveAttribute("aria-selected", "true");
      fireEvent.keyDown(search, { key: "Enter" });
      expect(await screen.findByText("Cofnięto. Nowa wersja 3.")).toBeInTheDocument();
      expect(screen.queryByRole("dialog", { name: "Polecenia" })).not.toBeInTheDocument();
      expect(commands).toHaveFocus();
      fireEvent.keyDown(canvas, { key: "y", ctrlKey: true });
      expect(await screen.findByText("Ponowiono. Nowa wersja 4.")).toBeInTheDocument();

      fireEvent.click(commands);
      const zoomSearch = await screen.findByRole("searchbox", { name: "Szukaj polecenia" });
      const beforeZoom = Number(canvas.getAttribute("data-camera")?.split(",")[2]);
      fireEvent.change(zoomSearch, { target: { value: "powiększ" } });
      fireEvent.keyDown(zoomSearch, { key: "Enter" });
      const afterZoom = Number(canvas.getAttribute("data-camera")?.split(",")[2]);
      expect(afterZoom).toBeCloseTo(beforeZoom * 1.25, 2);
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("does not steal undo or palette shortcuts from text fields or IME composition", async () => {
    const harness = await renderProject();
    try {
      await createWithTool("Tekst (T)");
      const item = await screen.findByRole("treeitem", { name: /Tekst 1, tekst/i });
      fireEvent.click(item);
      const textarea = screen.getByLabelText(/Treść tekstu/);
      textarea.focus();
      fireEvent.keyDown(textarea, { key: "t" });
      fireEvent.keyDown(textarea, { key: "z", ctrlKey: true });
      fireEvent.keyDown(textarea, { key: "k", ctrlKey: true });
      fireEvent.compositionStart(textarea);
      fireEvent.keyDown(textarea, { key: "k", ctrlKey: true, isComposing: true });
      fireEvent.keyDown(textarea, { key: "Process", keyCode: 229, ctrlKey: true });
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Tekst 1, tekst/i })).toBeInTheDocument();
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("restores palette focus on Escape while unavailable commands stay inert", async () => {
    const harness = await renderProject();
    try {
      const canvas = screen.getByRole("application", { name: "Płótno projektu" });
      const commands = screen.getByRole("button", { name: "Polecenia" });
      commands.focus();
      fireEvent.click(commands);
      const search = await screen.findByRole("searchbox", { name: "Szukaj polecenia" });
      expect(search).toHaveFocus();
      fireEvent.keyDown(search, { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "Polecenia" })).not.toBeInTheDocument();
      expect(commands).toHaveFocus();

      canvas.focus();
      fireEvent.keyDown(canvas, { key: "k", ctrlKey: true });
      const searchFromCanvas = await screen.findByRole("searchbox", { name: "Szukaj polecenia" });
      expect(searchFromCanvas).toHaveFocus();
      fireEvent.change(searchFromCanvas, { target: { value: "ponów" } });
      const redo = screen.getByRole("option", { name: /Ponów/ });
      expect(redo).toHaveAttribute("aria-disabled", "true");
      expect(within(screen.getByRole("dialog", { name: "Polecenia" })).getByText("Nie ma nic do ponowienia.")).toBeInTheDocument();
      fireEvent.click(redo);
      fireEvent.keyDown(searchFromCanvas, { key: "Enter" });
      expect(screen.getByRole("dialog", { name: "Polecenia" })).toBeInTheDocument();
      expect(searchFromCanvas).toHaveFocus();
      expect(screen.getByText("Wersja 1")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Tekst (T)" })).toHaveAttribute("aria-pressed", "false");

      fireEvent.keyDown(searchFromCanvas, { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "Polecenia" })).not.toBeInTheDocument();
      expect(canvas).toHaveFocus();
      fireEvent.keyDown(canvas, { key: "t" });
      expect(screen.getByRole("button", { name: "Tekst (T)" })).toHaveAttribute("aria-pressed", "true");
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("keeps T and IME inside inline and inspector text fields, then restores canvas focus and selects Text with T", async () => {
    const harness = await renderProject();
    try {
      await createWithTool("Tekst (T)");
      const item = await screen.findByRole("treeitem", { name: /Tekst 1, tekst/i });
      expect(screen.getByRole("button", { name: "Tekst (T)" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();
      const canvas = screen.getByRole("application", { name: "Płótno projektu" });
      fireEvent.click(item);
      canvas.focus();
      fireEvent.keyDown(canvas, { key: "v" });
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      fireEvent.keyDown(canvas, { key: "Enter" });
      const inline = screen.getByLabelText(/Edytuj tekst: Tekst 1/);
      expect(inline).toHaveFocus();

      fireEvent.change(inline, { target: { value: "t" } });
      fireEvent.keyDown(inline, { key: "t" });
      fireEvent.keyDown(inline, { key: "k", ctrlKey: true });
      expect(inline).toHaveValue("t");
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Tekst (T)" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.queryByRole("dialog", { name: "Polecenia" })).not.toBeInTheDocument();
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();

      fireEvent.compositionStart(inline);
      fireEvent.change(inline, { target: { value: "tにほん" } });
      fireEvent.keyDown(inline, { key: "k", ctrlKey: true, isComposing: true });
      expect(inline).toHaveValue("tにほん");
      expect(screen.queryByRole("dialog", { name: "Polecenia" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();
      fireEvent.compositionEnd(inline, { target: { value: "t日本" } });
      expect(inline).toHaveValue("t日本");

      fireEvent.keyDown(inline, { key: "Escape" });
      expect(screen.queryByLabelText(/Edytuj tekst: Tekst 1/)).not.toBeInTheDocument();
      expect(canvas).toHaveFocus();
      expect(screen.getByLabelText(/Treść tekstu/)).toHaveValue("Tekst");
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();
      fireEvent.keyDown(canvas, { key: "t" });
      expect(screen.getByRole("button", { name: "Tekst (T)" })).toHaveAttribute("aria-pressed", "true");
      fireEvent.keyDown(canvas, { key: "v" });

      const inspectorText = screen.getByLabelText(/Treść tekstu/);
      inspectorText.focus();
      expect(inspectorText).toHaveFocus();
      fireEvent.change(inspectorText, { target: { value: "t" } });
      fireEvent.keyDown(inspectorText, { key: "t" });
      fireEvent.keyDown(inspectorText, { key: "k", ctrlKey: true });
      expect(inspectorText).toHaveValue("t");
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Tekst (T)" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.queryByRole("dialog", { name: "Polecenia" })).not.toBeInTheDocument();
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();

      fireEvent.compositionStart(inspectorText);
      fireEvent.change(inspectorText, { target: { value: "tにほん" } });
      fireEvent.keyDown(inspectorText, { key: "k", ctrlKey: true, isComposing: true });
      expect(inspectorText).toHaveValue("tにほん");
      expect(screen.queryByRole("dialog", { name: "Polecenia" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Tekst (T)" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();
      fireEvent.compositionEnd(inspectorText, { target: { value: "t日本" } });
      expect(inspectorText).toHaveValue("t日本");
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();

      fireEvent.keyDown(inspectorText, { key: "Escape" });
      expect(inspectorText).toHaveValue("Tekst");
      expect(inspectorText).toHaveFocus();
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Tekst (T)" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.queryByRole("dialog", { name: "Polecenia" })).not.toBeInTheDocument();
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();
      canvas.focus();
      fireEvent.keyDown(canvas, { key: "t" });
      expect(screen.getByRole("button", { name: "Tekst (T)" })).toHaveAttribute("aria-pressed", "true");
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("ED34: cancelling IME composition does not start a tool, write a command or save; commit applies grapheme Backspace", async () => {
    const harness = await renderProject(undefined, null);
    try {
      await createWithTool("Tekst (T)");
      await screen.findByRole("treeitem", { name: /Tekst 1, tekst/i });
      const saveButton = screen.getByRole("button", { name: "Zapisz" });
      fireEvent.click(saveButton);
      await waitFor(() => expect(harness.session.getState()?.status).toBe("clean"));
      expect(harness.session.getState()?.dirty).toBe(false);
      const markDirtySpy = vi.spyOn(harness.session, "markDirty");

      const canvas = screen.getByRole("application", { name: "Płótno projektu" });
      fireEvent.click(screen.getByRole("treeitem", { name: /Tekst 1, tekst/i }));
      canvas.focus();
      fireEvent.keyDown(canvas, { key: "v" });
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      fireEvent.keyDown(canvas, { key: "Enter" });
      const inline = screen.getByLabelText(/Edytuj tekst: Tekst 1/) as HTMLTextAreaElement;
      expect(inline).toHaveFocus();

      // Composition in progress: Escape goes to the IME, not to editor cancel/tool shortcuts.
      fireEvent.compositionStart(inline);
      fireEvent.change(inline, { target: { value: "にほ" } });
      fireEvent.keyDown(inline, { key: "Escape" });
      fireEvent.compositionEnd(inline, { target: { value: "" } });
      expect(screen.getByLabelText(/Edytuj tekst: Tekst 1/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Tekst (T)" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(harness.commands.getRevision()).toBe(2);
      expect(screen.getByText("Wersja 2")).toBeInTheDocument();
      expect(markDirtySpy).not.toHaveBeenCalled();
      expect(harness.session.getState()?.status).toBe("clean");
      expect(screen.getByRole("button", { name: "Zapisz" })).toHaveAccessibleDescription(
        "Brak niezapisanych zmian do zapisania.",
      );
      const beforeSave = await harness.repository.open(harness.created.projectId);
      expect(beforeSave.ok).toBe(true);
      if (beforeSave.ok) expect(beforeSave.value.revision).toBe(2);

      // Japanese + Polish + family emoji: Backspace removes the whole grapheme, then one commit writes the text.
      const composed = `こんにちは Zażółć gęślą jaźń 👨‍👩‍👧‍👦`;
      inline.focus();
      fireEvent.change(inline, { target: { value: composed } });
      inline.setSelectionRange(composed.length, composed.length);
      fireEvent.keyDown(inline, { key: "Backspace" });
      expect(inline).toHaveValue("こんにちは Zażółć gęślą jaźń ");
      fireEvent.keyDown(inline, { key: "Enter", ctrlKey: true });
      await waitFor(() => expect(harness.commands.getRevision()).toBe(3));
      expect(screen.queryByLabelText(/Edytuj tekst: Tekst 1/)).not.toBeInTheDocument();
      expect(
        harness.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.kind === "text")?.text?.characters,
      ).toBe("こんにちは Zażółć gęślą jaźń ");
      expect(markDirtySpy).toHaveBeenCalled();
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("does not save immediately after an edit and flushes explicit manual save when autosave is disabled", async () => {
    const harness = await renderProject(undefined, null);
    try {
      const saveButtonBeforeEdit = screen.getByRole("button", { name: "Zapisz" });
      expect(saveButtonBeforeEdit).toBeDisabled();
      expect(saveButtonBeforeEdit).toHaveAccessibleDescription("Brak niezapisanych zmian do zapisania.");

      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      expect(harness.session.getState()?.status).toBe("dirty");
      expect(harness.session.getState()?.dirty).toBe(true);
      const beforeManual = await harness.repository.open(harness.created.projectId);
      expect(beforeManual.ok).toBe(true);
      if (!beforeManual.ok) return;
      expect(beforeManual.value.revision).toBe(1);
      expect(beforeManual.value.document.manifest.pages[0]!.nodes).toHaveLength(0);

      const saveButton = screen.getByRole("button", { name: "Zapisz" });
      expect(saveButton).toBeEnabled();
      expect(saveButton).not.toHaveAttribute("aria-describedby");
      fireEvent.click(saveButton);
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok).toBe(true);
        if (!saved.ok) return;
        expect(saved.value.revision).toBe(2);
        expect(saved.value.document.manifest.revision).toBe(2);
        expect(saved.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual(["Ramka 1"]);
        expect(saved.value.history?.past).toHaveLength(1);
      });
      await waitFor(() => {
        expect(harness.session.getState()?.status).toBe("clean");
        expect(harness.session.getState()?.dirty).toBe(false);
        expect(screen.getByRole("button", { name: "Zapisz" })).toHaveAccessibleDescription(
          "Brak niezapisanych zmian do zapisania.",
        );
      });
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("reports a two-tab save conflict without dropping the local edit", async () => {
    const harness = await renderProject();
    try {
      const rival = structuredClone(harness.created.document);
      rival.manifest.title = "Inna karta";
      const committed = await harness.other.commit({
        projectId: harness.created.projectId,
        expectedRevision: harness.created.revision,
        document: rival,
      });
      expect(committed.ok).toBe(true);
      expect(await screen.findByText("Inna karta zapisała nowszą wersję tego projektu.")).toBeInTheDocument();
      await createWithTool("Ramka (F)");
      expect(await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(
        await screen.findByText("Konflikt kart: inna karta zapisała ten projekt. Lokalne zmiany są nadal otwarte."),
      ).toBeInTheDocument();
      const layers = screen.getByRole("tree", { name: "Warstwy" });
      expect(within(layers).getByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("shows differences from the current durable version and offers recovery download in a two-tab conflict", async () => {
    const harness = await renderProject(undefined, null);
    try {
      const winnerStore = new DocumentStore({
        document: harness.created.document,
        defaultActor: createOwnerActor("other-tab"),
      });
      expect(
        winnerStore.applyBatch({
          expected_revision: 1,
          operations: [{ kind: "CreateNode", node: testRectNode("frame-winner", "Ramka 1") }],
        }).ok,
      ).toBe(true);
      const committed = await harness.other.commit({
        projectId: harness.created.projectId,
        expectedRevision: harness.created.revision,
        document: winnerStore.getDocument(),
        history: winnerStore.exportHistory(),
      });
      expect(committed.ok).toBe(true);

      await createWithTool("Tekst (T)");
      await screen.findByRole("treeitem", { name: /Tekst 1, tekst/i });
      fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
      const problem = await screen.findByTestId("save-failed");
      expect(problem).toHaveTextContent("Inna karta zapisała ten projekt. Twoje zmiany są tylko w tej karcie.");
      expect(screen.queryByRole("region", { name: "Porównanie z wersją aktywną" })).toBeNull();
      fireEvent.click(within(problem).getByRole("button", { name: "Szczegóły" }));
      const comparison = await screen.findByRole("region", {
        name: "Porównanie z wersją aktywną",
      });
      expect(
        await within(comparison).findByText("Tylko w aktywnej wersji: Ramka 1"),
      ).toBeInTheDocument();
      expect(
        within(comparison).getByText("Tylko w Twojej kopii: Tekst 1"),
      ).toBeInTheDocument();
      expect(
        within(comparison).getByText(/Aktywna wersja: zapis 2, dokument 2/),
      ).toBeInTheDocument();
      expect(
        within(comparison).getByText(/Twoja kopia: od zapisu 1, dokument 2/),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Pobierz kopię odzyskiwania" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Tekst 1, tekst/i })).toBeInTheDocument();
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();
      expect(harness.session.getState()?.status).toBe("conflict");
      expect(harness.session.getState()?.conflictComparison).not.toBeNull();
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("UX13: stale tab offers Save as copy and Load latest without overwriting or dropping local edits", async () => {
    const harness = await renderProject(undefined, null);
    try {
      const winnerStore = new DocumentStore({
        document: harness.created.document,
        defaultActor: createOwnerActor("other-tab"),
      });
      expect(
        winnerStore.applyBatch({
          expected_revision: 1,
          operations: [{ kind: "CreateNode", node: testRectNode("frame-winner", "Ramka 1") }],
        }).ok,
      ).toBe(true);
      const committed = await harness.other.commit({
        projectId: harness.created.projectId,
        expectedRevision: harness.created.revision,
        document: winnerStore.getDocument(),
        history: winnerStore.exportHistory(),
      });
      expect(committed.ok).toBe(true);

      await createWithTool("Tekst (T)");
      await screen.findByRole("treeitem", { name: /Tekst 1, tekst/i });
      fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
      await screen.findByTestId("save-failed");

      // "Load latest" never discards silently: it warns first and can be cancelled.
      fireEvent.click(screen.getByRole("button", { name: "Wczytaj najnowszą" }));
      expect(screen.getByText(/odrzuci lokalne niezapisane zmiany/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Zostaw moje zmiany" }));
      expect(screen.queryByText(/odrzuci lokalne niezapisane zmiany/)).not.toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Tekst 1, tekst/i })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Zapisz jako kopię" }));
      await screen.findByText(/Zapisano lokalne zmiany jako osobną kopię projektu/);
      expect(screen.getByRole("button", { name: "Otwórz kopię" })).toBeInTheDocument();
      // Local edits stay open and unsaved; the newer durable revision is untouched.
      expect(screen.getByRole("treeitem", { name: /Tekst 1, tekst/i })).toBeInTheDocument();
      expect(harness.session.getState()?.status).toBe("conflict");
      expect(harness.session.getState()?.dirty).toBe(true);
      const durable = await harness.other.open(harness.created.projectId);
      expect(durable.ok).toBe(true);
      if (durable.ok) expect(durable.value.revision).toBe(2);
      const projects = await harness.other.listProjects();
      expect(projects.ok && projects.value.length).toBe(2);
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("creates, renames and switches pages, saves and reopens them, and undoes/redoes page edits", async () => {
    const harness = await renderProject(undefined, null);
    let firstMounted = true;
    let reloaded: {
      unmount: () => void;
      session: ProjectStorageSession;
      commands: DocumentStore;
    } | null = null;
    try {
      const page1Id = harness.created.document.manifest.pages[0]!.id.value;
      const page1Tab = screen.getByRole("button", { name: "Strona 1" });
      expect(page1Tab).toHaveAttribute("aria-current", "page");
      expect(screen.queryByRole("button", { name: /Strona 2/ })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Nowa strona" }));
      const page2Tab = await screen.findByRole("button", { name: "Strona 2" });
      expect(page2Tab).toHaveAttribute("aria-current", "page");
      expect(page1Tab).not.toHaveAttribute("aria-current");
      const page2Id = harness.commands.getDocument().manifest.pages[1]!.id.value;
      expect(screen.getByTestId("route-location").textContent).toBe(
        `/p/${harness.created.projectId}/design/${page2Id}`,
      );

      await createWithTool("Ramka (F)");
      expect(await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(harness.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(0);
      expect(harness.commands.getDocument().manifest.pages[1]!.nodes).toHaveLength(1);
      expect(harness.commands.getDocument().manifest.pages[1]!.ordered_root_ids).toHaveLength(1);

      pageCommand("Zmień nazwę");
      const nameInput = screen.getByLabelText("Nazwa strony");
      expect(nameInput).toHaveValue("Strona 2");
      fireEvent.change(nameInput, { target: { value: "  Landing  " } });
      fireEvent.click(screen.getByRole("button", { name: "Zapisz nazwę" }));
      const landingTab = await screen.findByRole("button", { name: "Landing" });
      expect(landingTab).toHaveAttribute("aria-current", "page");
      expect(harness.commands.getDocument().manifest.pages[1]!.name).toBe("Landing");

      fireEvent.click(screen.getByRole("button", { name: "Strona 1" }));
      expect(screen.getByTestId("route-location").textContent).toBe(
        `/p/${harness.created.projectId}/design/${page1Id}`,
      );
      expect(screen.getByRole("button", { name: "Strona 1" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Landing" }));
      expect(await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(screen.getByTestId("route-location").textContent).toBe(
        `/p/${harness.created.projectId}/design/${page2Id}`,
      );

      fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok && saved.value.document.manifest.revision).toBe(4);
      });
      const saved = await harness.repository.open(harness.created.projectId);
      expect(saved.ok).toBe(true);
      if (!saved.ok) return;
      expect(
        saved.value.document.manifest.pages.map((page) => ({
          id: page.id.value,
          name: page.name,
          nodes: page.nodes.length,
        })),
      ).toEqual([
        { id: page1Id, name: "Strona 1", nodes: 0 },
        { id: page2Id, name: "Landing", nodes: 1 },
      ]);

      const rawJournal = harness.idbEnv.readRawRecord(
        harness.dbName,
        "journal",
        harness.created.projectId,
      );
      expect(rawJournal).toBeDefined();
      const replayed = await replayJournalRecord(rawJournal, harness.created.projectId);
      expect(replayed.ok).toBe(true);
      if (!replayed.ok) return;
      expect(replayed.value.corruptTail).toBe(false);
      expect(replayed.value.record.entries).toHaveLength(3);
      expect(replayed.value.record.entries.map((entry) => entry.idempotencyKey)).toEqual([
        expect.stringMatching(/^create-page:/),
        expect.stringMatching(/^create-frame:/),
        expect.stringMatching(/^rename-page:/),
      ]);
      expect(toJson(replayed.value.document)).toBe(toJson(saved.value.document));

      harness.unmount();
      firstMounted = false;
      harness.session.dispose();
      const reopened = await harness.repository.reopen(harness.created.projectId);
      expect(reopened.ok).toBe(true);
      if (!reopened.ok) return;
      const commands = new DocumentStore({
        document: reopened.value.document,
        history: reopened.value.history ?? undefined,
      });
      const session = createProjectSession({
        repository: harness.repository,
        projectId: reopened.value.projectId,
        initialProject: reopened.value,
        autosaveDebounceMs: null,
      });
      const view = render(
        <LocalProjectContext.Provider value={{ opened: reopened.value, commands, session }}>
          <MemoryRouter initialEntries={[`/p/${reopened.value.projectId}/design/overview`]}>
            <RouteLocationProbe />
            <Routes>
              <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
            </Routes>
          </MemoryRouter>
        </LocalProjectContext.Provider>,
      );
      reloaded = { unmount: view.unmount, session, commands };
      await screen.findByRole("application", { name: "Płótno projektu" });
      expect(screen.getByRole("button", { name: "Strona 1" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Landing" }));
      expect(await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(commands.getRevision()).toBe(4);

      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      expect(await screen.findByRole("button", { name: "Strona 2" })).toBeInTheDocument();
      expect(commands.getDocument().manifest.pages[1]!.name).toBe("Strona 2");
      expect(screen.getByTestId("route-location").textContent).toBe(
        `/p/${reopened.value.projectId}/design/${page2Id}`,
      );
      fireEvent.click(screen.getByRole("button", { name: "Ponów" }));
      expect(await screen.findByRole("button", { name: "Landing" })).toBeInTheDocument();
      expect(commands.getDocument().manifest.pages[1]!.name).toBe("Landing");

      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      expect(screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      // The undo took the open page away: the page seen before it opens, by its own address.
      await waitFor(() => {
        expect(screen.getByTestId("route-location").textContent).toBe(
          `/p/${reopened.value.projectId}/design/${commands.getDocument().manifest.pages[0]!.id.value}`,
        );
      });
      expect(commands.getDocument().manifest.pages).toHaveLength(1);
      expect(await screen.findByRole("button", { name: "Strona 1" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(screen.getByRole("application", { name: "Płótno projektu" })).toBeInTheDocument();
    } finally {
      if (firstMounted) harness.unmount();
      reloaded?.unmount();
      reloaded?.session.dispose();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("validates page renames in the page bar and cancels with Escape or Cancel", async () => {
    const harness = await renderProject();
    try {
      pageCommand("Zmień nazwę");
      const input = screen.getByLabelText("Nazwa strony");
      expect(input).toHaveValue("Strona 1");
      fireEvent.change(input, { target: { value: "   " } });
      fireEvent.click(screen.getByRole("button", { name: "Zapisz nazwę" }));
      const pageBar = screen.getByRole("region", { name: "Strony projektu" });
      expect(await within(pageBar).findByRole("alert")).toHaveTextContent(
        "Nazwa strony nie może być pusta.",
      );
      expect(harness.commands.getRevision()).toBe(1);
      expect(harness.commands.getDocument().manifest.pages[0]!.name).toBe("Strona 1");

      fireEvent.change(input, { target: { value: "Home" } });
      fireEvent.keyDown(input, { key: "Escape" });
      expect(screen.queryByLabelText("Nazwa strony")).not.toBeInTheDocument();
      expect(harness.commands.getDocument().manifest.pages[0]!.name).toBe("Strona 1");
      expect(screen.getByRole("button", { name: "Strona 1" })).toBeInTheDocument();

      pageCommand("Zmień nazwę");
      const secondInput = screen.getByLabelText("Nazwa strony");
      fireEvent.change(secondInput, { target: { value: "Home" } });
      fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
      expect(screen.queryByLabelText("Nazwa strony")).not.toBeInTheDocument();
      expect(harness.commands.getDocument().manifest.pages[0]!.name).toBe("Strona 1");

      pageCommand("Zmień nazwę");
      const thirdInput = screen.getByLabelText("Nazwa strony");
      fireEvent.change(thirdInput, { target: { value: "Home" } });
      fireEvent.click(screen.getByRole("button", { name: "Zapisz nazwę" }));
      expect(await screen.findByRole("button", { name: "Home" })).toBeInTheDocument();
      expect(harness.commands.getDocument().manifest.pages[0]!.name).toBe("Home");
      expect(harness.commands.getRevision()).toBe(2);
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("journals a real editor batch and replays it to the committed canonical document", async () => {
    const harness = await renderProject(undefined, null);
    try {
      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok && saved.value.revision).toBe(2);
      });
      const saved = await harness.repository.open(harness.created.projectId);
      expect(saved.ok).toBe(true);
      if (!saved.ok) return;
      const rawJournal = harness.idbEnv.readRawRecord(
        harness.dbName,
        "journal",
        harness.created.projectId,
      );
      expect(rawJournal).toBeDefined();
      const replayed = await replayJournalRecord(rawJournal, harness.created.projectId);
      expect(replayed.ok).toBe(true);
      if (!replayed.ok) return;
      expect(replayed.value.corruptTail).toBe(false);
      expect(replayed.value.record.entries).toHaveLength(1);
      expect(replayed.value.record.entries[0]).toMatchObject({
        order: 1,
        baseRevision: 1,
        resultRevision: 2,
        storageRevision: 2,
      });
      expect(replayed.value.record.entries[0]?.idempotencyKey).toMatch(/^create-frame:/);
      expect(replayed.value.record.entries[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);
      expect(toJson(replayed.value.document)).toBe(toJson(saved.value.document));
      expect(saved.value.journal).toMatchObject({ entryCount: 1, replayed: true });
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("keeps quota-failed edits when recovery download fails and retries the same edit after space is freed", async () => {
    const originalStorage = Object.getOwnPropertyDescriptor(window.navigator, "storage");
    const originalCreateObjectUrl = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const originalRevokeObjectUrl = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    Object.defineProperty(window.navigator, "storage", {
      configurable: true,
      value: {
        estimate: vi.fn().mockResolvedValue({
          usage: 2 * 1024 * 1024,
          quota: 100 * 1024 * 1024,
        }),
      },
    });
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => {
        throw new Error("download blocked");
      }),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
    let harness: Harness | null = null;
    let clickSpy: ReturnType<typeof vi.spyOn> | null = null;
    try {
      harness = await renderProject(undefined, null);
      expect(
        await screen.findByText("Szacowane użycie magazynu: 2 MB z 100 MB (2%)."),
      ).toBeInTheDocument();
      expect(screen.getByText("Zapisana wersja: 1")).toBeInTheDocument();
      await createWithTool("Ramka (F)");
      expect(await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();

      harness.idbEnv.maxBytes = 1;
      fireEvent.click(screen.getByRole("button", { name: "Historia" }));
      fireEvent.change(screen.getByLabelText("Nazwa punktu"), {
        target: { value: "Punkt RS12" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Nazwij bieżący punkt" }));
      expect(
        await screen.findByText(/Brak miejsca w magazynie lokalnym/),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Zamknij historię" }));
      await waitFor(() => {
        expect(harness!.session.getState()).toMatchObject({
          status: "error",
          dirty: true,
          revision: 1,
          documentRevision: 2,
        });
        expect(harness!.session.getState()?.lastError?.code).toBe("QUOTA_EXCEEDED");
      });
      expect(screen.getByRole("button", { name: "Ponów zapis" })).toBeEnabled();
      expect(screen.getByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(screen.getByText("Zapisana wersja: 1")).toBeInTheDocument();
      expect(harness.session.getNamedPoints().map((point) => point.name)).toEqual(["Punkt RS12"]);
      const rawProjectBefore = harness.idbEnv.readRawRecord(
        harness.dbName,
        "projects",
        harness.created.projectId,
      ) as { storageRevision: number };
      expect(rawProjectBefore.storageRevision).toBe(1);
      expect(
        harness.idbEnv.readRawRecord(harness.dbName, "journal", harness.created.projectId),
      ).toBeUndefined();

      fireEvent.click(screen.getByRole("button", { name: "Pobierz kopię odzyskiwania" }));
      expect(
        await screen.findByText(
          "Nie udało się pobrać kopii odzyskiwania. Niezapisane zmiany pozostają w edytorze.",
        ),
      ).toBeInTheDocument();
      expect(harness.session.getState()).toMatchObject({
        status: "error",
        dirty: true,
        revision: 1,
        documentRevision: 2,
      });
      expect(screen.getByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();

      // A non-throwing download (for example canceled by the user) must also leave edits open.
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        value: vi.fn(() => "blob:rs12-recovery"),
      });
      clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
      fireEvent.click(screen.getByRole("button", { name: "Pobierz kopię odzyskiwania" }));
      await waitFor(() => {
        expect(
          screen.queryByText(
            "Nie udało się pobrać kopii odzyskiwania. Niezapisane zmiany pozostają w edytorze.",
          ),
        ).not.toBeInTheDocument();
      });
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(harness.session.getState()?.dirty).toBe(true);
      expect(screen.getByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      clickSpy.mockRestore();
      clickSpy = null;

      harness.idbEnv.maxBytes = null;
      fireEvent.click(screen.getByRole("button", { name: "Ponów zapis" }));
      await waitFor(() => {
        expect(harness!.session.getState()).toMatchObject({
          status: "clean",
          dirty: false,
          revision: 2,
          documentRevision: 2,
          lastError: null,
        });
      });
      expect(await screen.findByText("Zapisana wersja: 2")).toBeInTheDocument();
      expect(await screen.findByText("Zapisano lokalnie")).toBeInTheDocument();
      expect(
        await screen.findByText("Szacowane użycie magazynu: 2 MB z 100 MB (2%)."),
      ).toBeInTheDocument();
      expect(screen.getByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(harness.commands.getRevision()).toBe(2);

      const saved = await harness.repository.open(harness.created.projectId);
      expect(saved.ok).toBe(true);
      if (!saved.ok) return;
      expect(saved.value.revision).toBe(2);
      expect(saved.value.documentRevision).toBe(2);
      expect(saved.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
        "Ramka 1",
      ]);
      expect(saved.value.history?.past).toHaveLength(1);
      expect(saved.value.namedPoints?.map((point) => point.name)).toEqual(["Punkt RS12"]);
      expect(saved.value.journal).toMatchObject({
        entryCount: 1,
        discardedEntries: 0,
        replayed: true,
      });
      const rawJournal = harness.idbEnv.readRawRecord(
        harness.dbName,
        "journal",
        harness.created.projectId,
      );
      const replayed = await replayJournalRecord(rawJournal, harness.created.projectId);
      expect(replayed.ok).toBe(true);
      if (!replayed.ok) return;
      expect(replayed.value.record.entries[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);
      expect(toJson(replayed.value.document)).toBe(toJson(saved.value.document));
    } finally {
      clickSpy?.mockRestore();
      if (harness) {
        harness.idbEnv.maxBytes = null;
        harness.unmount();
        harness.session.dispose();
        await harness.repository.close();
        await harness.other.close();
      }
      if (originalStorage) {
        Object.defineProperty(window.navigator, "storage", originalStorage);
      } else {
        Reflect.deleteProperty(window.navigator, "storage");
      }
      if (originalCreateObjectUrl) {
        Object.defineProperty(URL, "createObjectURL", originalCreateObjectUrl);
      } else {
        Reflect.deleteProperty(URL, "createObjectURL");
      }
      if (originalRevokeObjectUrl) {
        Object.defineProperty(URL, "revokeObjectURL", originalRevokeObjectUrl);
      } else {
        Reflect.deleteProperty(URL, "revokeObjectURL");
      }
    }
  });

  it("creates all four node types once on the active page and cancels pointer drafts without undo (M1-09.04)", async () => {
    const harness = await renderProject();
    try {
      const canvas = screen.getByRole("application", { name: "Płótno projektu" });
      // The canvas takes no drawing until it knows whether the engine is there.
      await waitFor(() => expect(canvas).not.toHaveAttribute("aria-busy"));
      Object.defineProperty(canvas, "getBoundingClientRect", {
        configurable: true,
        value: () => ({
          x: 0,
          y: 0,
          left: 0,
          top: 0,
          right: 640,
          bottom: 400,
          width: 640,
          height: 400,
          toJSON: () => ({}),
        }),
      });
      const undo = screen.getByRole("button", { name: "Cofnij" });
      expect(undo).toBeDisabled();
      const tools = [
        { label: "Ramka (F)", key: "f", kind: "frame", row: /Ramka 1, ramka/i },
        { label: "Prostokąt (R)", key: "r", kind: "rect", row: /Prostokąt 1, prostokąt/i },
        { label: "Elipsa (O)", key: "o", kind: "ellipse", row: /Elipsa 1, elipsa/i },
        { label: "Tekst (T)", key: "t", kind: "text", row: /Tekst 1, tekst/i },
      ];
      const kindLabel: Record<string, string> = {
        frame: "ramkę",
        rect: "prostokąt",
        ellipse: "elipsę",
        text: "tekst",
      };
      let pointerId = 1;

      // Toolbar activation + Escape during the pointer draft leaves no node, revision or undo entry.
      for (const tool of tools) {
        const button = screen.getByRole("button", { name: tool.label, exact: true });
        fireEvent.click(button);
        expect(button).toHaveAttribute("aria-pressed", "true");
        const dragId = pointerId++;
        fireEvent.pointerDown(canvas, { button: 0, clientX: 10, clientY: 10, pointerId: dragId });
        fireEvent.pointerMove(canvas, { clientX: 100, clientY: 90, pointerId: dragId });
        expect(document.querySelector(".lh-canvas-draft")).not.toBeNull();
        fireEvent.keyDown(canvas, { key: "Escape" });
        expect(document.querySelector(".lh-canvas-draft")).toBeNull();
        fireEvent.pointerUp(canvas, { clientX: 100, clientY: 90, pointerId: dragId });
        expect(screen.getByText("Anulowano podgląd.")).toBeInTheDocument();
        expect(button).toHaveAttribute("aria-pressed", "true");
        expect(harness.commands.getRevision()).toBe(1);
        expect(undo).toBeDisabled();
        expect(screen.queryAllByRole("treeitem")).toHaveLength(0);
      }

      // Shortcut activation + pointer drag commits once for each type on Strona 1.
      canvas.focus();
      for (const [index, tool] of tools.entries()) {
        fireEvent.keyDown(canvas, { key: tool.key });
        expect(screen.getByRole("button", { name: tool.label, exact: true })).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        const dragId = pointerId++;
        fireEvent.pointerDown(canvas, { button: 0, clientX: 20 + index * 5, clientY: 20, pointerId: dragId });
        fireEvent.pointerMove(canvas, { clientX: 120 + index * 5, clientY: 90, pointerId: dragId });
        expect(document.querySelector(".lh-canvas-draft")).not.toBeNull();
        fireEvent.pointerUp(canvas, { clientX: 120 + index * 5, clientY: 90, pointerId: dragId });
        if (tool.kind === "text") writeNewText("Tekst");
        await screen.findByRole("treeitem", { name: tool.row });
        // One use, then back to selecting (P1-B-07).
        expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
        expect(harness.commands.getRevision()).toBe(index + 2);
        expect(
          screen.getByText(`Utworzono ${kindLabel[tool.kind]} w wersji ${index + 2}.`),
        ).toBeInTheDocument();
      }
      expect(screen.getAllByRole("treeitem")).toHaveLength(4);
      expect(undo).toBeEnabled();
      const page1Id = harness.created.document.manifest.pages[0]!.id.value;
      const page1Nodes = harness.commands
        .getDocument()
        .manifest.pages[0]!.nodes.map((item) => ({ id: item.id.value, name: item.name }));
      expect(page1Nodes).toHaveLength(4);

      // Strona 2 routes creations to Strona 2 and leaves Strona 1 unchanged.
      fireEvent.click(screen.getByRole("button", { name: "Nowa strona" }));
      const page2Tab = await screen.findByRole("button", { name: "Strona 2" });
      expect(page2Tab).toHaveAttribute("aria-current", "page");
      const page2Id = harness.commands.getDocument().manifest.pages[1]!.id.value;
      expect(screen.getByTestId("route-location").textContent).toBe(
        `/p/${harness.created.projectId}/design/${page2Id}`,
      );
      for (const tool of tools) {
        await createWithTool(tool.label);
        await screen.findByRole("treeitem", { name: tool.row });
      }
      const page2Nodes = harness.commands.getDocument().manifest.pages[1]!.nodes;
      expect(page2Nodes).toHaveLength(4);
      expect(page2Nodes.every((item) => !page1Nodes.some((p1) => p1.id === item.id.value))).toBe(true);
      expect(harness.commands.getRevision()).toBe(10);
      expect(
        harness.commands
          .getDocument()
          .manifest.pages[0]!.nodes.map((item) => ({ id: item.id.value, name: item.name })),
      ).toEqual(page1Nodes);

      const page1Ids = page1Nodes.map((item) => item.id);
      const page2Ids = page2Nodes.map((item) => item.id.value);
      fireEvent.click(screen.getByRole("button", { name: "Strona 1" }));
      expect(screen.getByTestId("route-location").textContent).toBe(
        `/p/${harness.created.projectId}/design/${page1Id}`,
      );
      await waitFor(() => {
        expect(
          screen.getAllByRole("treeitem").map((item) => item.getAttribute("data-node-id")).sort(),
        ).toEqual([...page1Ids].sort());
      });
      fireEvent.click(screen.getByRole("button", { name: "Strona 2" }));
      expect(screen.getByTestId("route-location").textContent).toBe(
        `/p/${harness.created.projectId}/design/${page2Id}`,
      );
      await waitFor(() => {
        expect(
          screen.getAllByRole("treeitem").map((item) => item.getAttribute("data-node-id")).sort(),
        ).toEqual([...page2Ids].sort());
      });
      expect(harness.commands.getRevision()).toBe(10);
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });

  it("shows unavailable storage estimate cleanly when the browser API is missing", async () => {
    const originalStorage = Object.getOwnPropertyDescriptor(window.navigator, "storage");
    Object.defineProperty(window.navigator, "storage", { configurable: true, value: undefined });
    const harness = await renderProject(undefined, null);
    try {
      expect(
        await screen.findByText(
          "Szacowane użycie magazynu jest niedostępne w tej przeglądarce.",
        ),
      ).toBeInTheDocument();
      expect(screen.getByText("Zapisana wersja: 1")).toBeInTheDocument();
      expect(screen.getByRole("application", { name: "Płótno projektu" })).toBeInTheDocument();
      await waitFor(() => expect(harness.session.getState()?.status).toBe("clean"));
    } finally {
      harness.unmount();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
      if (originalStorage) {
        Object.defineProperty(window.navigator, "storage", originalStorage);
      } else {
        Reflect.deleteProperty(window.navigator, "storage");
      }
    }
  });

  it("ED18: reorders pages keeping active page ID after reopen, replaces deleted last page with safe empty page, and manages sections", async () => {
    const harness = await renderProject(undefined, null);
    let firstMounted = true;
    let reloaded: { unmount: () => void; session: ProjectStorageSession; commands: DocumentStore } | null = null;
    try {
      const page1Id = harness.created.document.manifest.pages[0]!.id.value;

      // Create Ramka 1 on Strona 1 and group it in a section.
      await createWithTool("Ramka (F)");
      await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
      fireEvent.click(screen.getByRole("button", { name: "Nowa sekcja" }));
      const sectionsRegion = screen.getByRole("region", { name: "Sekcje strony" });
      expect(within(sectionsRegion).getByRole("button", { name: "Wybierz ramki sekcji Sekcja 1" })).toBeInTheDocument();
      fireEvent.click(within(sectionsRegion).getByRole("button", { name: "Zmień nazwę sekcji Sekcja 1" }));
      const secInput = within(sectionsRegion).getByLabelText("Nazwa sekcji");
      fireEvent.change(secInput, { target: { value: "Sekcja Hero" } });
      fireEvent.click(within(sectionsRegion).getByRole("button", { name: "Zapisz sekcję" }));
      expect(within(sectionsRegion).getByRole("button", { name: "Wybierz ramki sekcji Sekcja Hero" })).toBeInTheDocument();

      // Create Strona 2, switch back to Strona 1 (active ID = page1Id), then reorder Strona 1 after Strona 2.
      fireEvent.click(screen.getByRole("button", { name: "Nowa strona" }));
      await screen.findByRole("button", { name: "Strona 2" });
      const page2Id = harness.commands.getDocument().manifest.pages[1]!.id.value;
      fireEvent.click(screen.getByRole("button", { name: "Strona 1" }));
      expect(screen.getByRole("button", { name: "Strona 1" })).toHaveAttribute("aria-current", "page");

      pageCommand("Przesuń stronę niżej");
      expect(harness.commands.getDocument().manifest.pages.map((p) => p.id.value)).toEqual([page2Id, page1Id]);
      expect(screen.getByRole("button", { name: "Strona 1" })).toHaveAttribute("aria-current", "page");
      expect(screen.getByTestId("route-location").textContent).toBe(
        `/p/${harness.created.projectId}/design/${page1Id}`,
      );

      // Save and reopen at the active page URL -> still resolves the same page ID (now at index 1) and section!
      fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
      await waitFor(async () => {
        const saved = await harness.repository.open(harness.created.projectId);
        expect(saved.ok && saved.value.document.manifest.pages.map((p) => p.id.value)).toEqual([page2Id, page1Id]);
      });

      harness.unmount();
      firstMounted = false;
      harness.session.dispose();

      const reopened = await harness.repository.reopen(harness.created.projectId);
      expect(reopened.ok).toBe(true);
      if (!reopened.ok) return;
      const commands = new DocumentStore({
        document: reopened.value.document,
        history: reopened.value.history ?? undefined,
      });
      const session = createProjectSession({
        repository: harness.repository,
        projectId: reopened.value.projectId,
        initialProject: reopened.value,
        autosaveDebounceMs: null,
      });
      const view = render(
        <LocalProjectContext.Provider value={{ opened: reopened.value, commands, session }}>
          <MemoryRouter initialEntries={[`/p/${reopened.value.projectId}/design/${page1Id}`]}>
            <RouteLocationProbe />
            <Routes>
              <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
            </Routes>
          </MemoryRouter>
        </LocalProjectContext.Provider>,
      );
      reloaded = { unmount: view.unmount, session, commands };
      await screen.findByRole("application", { name: "Płótno projektu" });
      expect(screen.getByRole("button", { name: "Strona 1" })).toHaveAttribute("aria-current", "page");
      expect(await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Wybierz ramki sekcji Sekcja Hero" })).toBeInTheDocument();

      // Delete Strona 1 -> Strona 2 remains; delete Strona 2 (last page) -> replaced with a safe empty page.
      pageCommand("Usuń stronę");
      expect(commands.getDocument().manifest.pages.map((p) => p.id.value)).toEqual([page2Id]);
      expect(screen.getByRole("button", { name: "Strona 2" })).toHaveAttribute("aria-current", "page");

      pageCommand("Usuń stronę");
      const pagesAfterLastDelete = commands.getDocument().manifest.pages;
      expect(pagesAfterLastDelete).toHaveLength(1);
      expect(pagesAfterLastDelete[0]!.id.value).not.toBe(page2Id);
      expect(pagesAfterLastDelete[0]!.name).toBe("Strona 1");
      expect(pagesAfterLastDelete[0]!.nodes).toHaveLength(0);
      expect(screen.getByRole("button", { name: "Strona 1" })).toHaveAttribute("aria-current", "page");
      expect(await screen.findAllByText(/utworzono bezpieczną pustą stronę \(Strona 1\)/i)).toHaveLength(1);

      // Undo restores Strona 2.
      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      expect(commands.getDocument().manifest.pages.map((p) => p.id.value)).toEqual([page2Id]);
    } finally {
      if (firstMounted) harness.unmount();
      reloaded?.unmount();
      reloaded?.session.dispose();
      harness.session.dispose();
      await harness.repository.close();
      await harness.other.close();
    }
  });
});

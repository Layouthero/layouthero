import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  DocumentStore,
  FORMAT_VERSION,
  PINNED_FONT_ID,
  packArchive,
  componentLayerId,
  componentLayersFrom,
  parseId,
  sha256Hex,
  type Component,
  type Document,
  type Node,
  type Page,
  type Token,
} from "@layouthero/core";
import { LocalProjectContext } from "../components/LocalProjectContext.ts";
import { ProjectDesign } from "../routes/ProjectDesign.tsx";
import {
  createCheckpointRepository,
  createProjectSession,
  type IndexedDbCheckpointRepository,
  type ProjectStorageSession,
} from "../storage/index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "../storage/__tests__/mockIndexedDb.ts";
import { resetSessionClipboardForTests } from "./clipboardSession.ts";
import {
  CLIPBOARD_SHARE_DB,
  setClipboardShareEnvForTests,
} from "./clipboardAssetShare.ts";

function makeNode(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? `rect-${idValue}`,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [1000, 1000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
    ...(overrides.token_bindings !== undefined ? { token_bindings: overrides.token_bindings } : {}),
  };
}

function makePage(idValue: string, nodes: Node[], orderedRootIds: string[]): Page {
  return {
    id: parseId(idValue),
    name: `page-${idValue}`,
    nodes,
    ordered_root_ids: orderedRootIds.map((value) => parseId(value)),
  };
}

function makeDocument(
  pages: Page[],
  options: {
    docId?: string;
    projectId?: string;
    title?: string;
    tokens?: Token[];
    components?: Component[];
  } = {},
): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId(options.docId ?? "doc-clip"),
      project_id: parseId(options.projectId ?? "proj-clip"),
      title: options.title ?? "Clipboard test",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages,
      active_branch: null,
      revision: 1,
    },
    tokens: options.tokens ?? [],
    components: options.components ?? [],
  };
}

const repos: IndexedDbCheckpointRepository[] = [];
const sessions: ProjectStorageSession[] = [];

let dbCounter = 0;
function makeRepo(): IndexedDbCheckpointRepository {
  dbCounter += 1;
  const env = new MockIndexedDbEnvironment();
  const bus = createMockBroadcastChannelBus();
  let tick = 0;
  const repo = createCheckpointRepository({
    dbName: `layouthero-ed-clipboard-${dbCounter}`,
    tabId: `tab-ed-clipboard-${dbCounter}`,
    indexedDB: env.factory,
    broadcastChannelFactory: bus,
    now: () => new Date(Date.UTC(2026, 11, 19, 12, 0, tick++)),
  });
  repos.push(repo);
  return repo;
}

interface MountedProject {
  view: ReturnType<typeof render>;
  commands: DocumentStore;
  session: ProjectStorageSession;
  document: Document;
}

async function mountProject(
  repo: IndexedDbCheckpointRepository,
  projectId: string,
): Promise<MountedProject> {
  const opened = await repo.open(projectId);
  if (!opened.ok) throw new Error(opened.error.message);
  const commands = new DocumentStore({
    document: opened.value.document,
    ...(opened.value.history ? { history: opened.value.history } : {}),
  });
  const session = createProjectSession({
    repository: repo,
    projectId,
    initialProject: opened.value,
    autosaveDebounceMs: 0,
  });
  sessions.push(session);
  const pageId = opened.value.document.manifest.pages[0]!.id.value;
  const view = render(
    <LocalProjectContext.Provider value={{ opened: opened.value, commands, session }}>
      <MemoryRouter initialEntries={[`/p/${projectId}/design/${pageId}`]}>
        <Routes>
          <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
        </Routes>
      </MemoryRouter>
    </LocalProjectContext.Provider>,
  );
  await screen.findByRole("application", { name: "Płótno projektu" });
  return { view, commands, session, document: commands.getDocument() };
}

function unmountProject(mounted: MountedProject): void {
  mounted.view.unmount();
  mounted.session.dispose();
}

function denySystemClipboard(): void {
  const denied = () => Promise.reject(new Error("clipboard denied in test"));
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: vi.fn(denied),
      readText: vi.fn(denied),
      read: vi.fn(denied),
    },
    configurable: true,
  });
}

function allowTextSystemClipboard(text = ""): void {
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: vi.fn(() => Promise.resolve()),
      readText: vi.fn(() => Promise.resolve(text)),
    },
    configurable: true,
  });
}

function selectLayer(name: RegExp): HTMLElement {
  const row = screen.getByRole("treeitem", { name });
  fireEvent.click(row);
  return row;
}

async function runPaletteCommand(label: string): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "Polecenia" }));
  const options = await screen.findAllByRole("option");
  const target = options.find((option) => option.querySelector("span")?.textContent === label);
  if (!target) throw new Error(`Palette command not found: ${label}`);
  fireEvent.click(target);
}

interface ClipboardItemSpec {
  kind: "string" | "file";
  type: string;
  text?: string;
  file?: { name: string; type: string; bytes: Uint8Array };
}

function makeClipboardData(specs: readonly ClipboardItemSpec[]): DataTransfer {
  const getData = (mime: string) => {
    const found = specs.find(
      (spec) =>
        spec.kind === "string" &&
        (spec.type === mime || (mime === "text/plain" && spec.type === "text")),
    );
    return found?.text ?? "";
  };
  const items = specs.map((spec) => ({
    kind: spec.kind,
    type: spec.type,
    getData: (mime: string) =>
      spec.kind === "string" &&
      (spec.type === mime || (mime === "text/plain" && spec.type === "text"))
        ? (spec.text ?? "")
        : "",
    getAsFile: () =>
      spec.kind === "file" && spec.file
        ? {
            name: spec.file.name,
            type: spec.file.type,
            arrayBuffer: async () => spec.file!.bytes.slice().buffer,
          }
        : null,
  }));
  return { items, files: [], getData } as unknown as DataTransfer;
}

function dispatchPasteEvent(data: DataTransfer): void {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: data });
  window.dispatchEvent(event);
}

const parsedName = (text: string): string => (JSON.parse(text) as { subtrees: Array<{ root: { name: string } }> }).subtrees[0]!.root.name;

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makePng(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array([
    0, 0, 0, 13,
    0x49, 0x48, 0x44, 0x52,
    width >>> 24, (width >>> 16) & 0xff, (width >>> 8) & 0xff, width & 0xff,
    height >>> 24, (height >>> 16) & 0xff, (height >>> 8) & 0xff, height & 0xff,
    8, 6, 0, 0, 0,
  ]);
  return new Uint8Array([...PNG_SIGNATURE, ...ihdr, 0, 0, 0, 0]);
}

function treeShape(nodes: Node[], id: string): unknown {
  const node = nodes.find((item) => item.id.value === id)!;
  return {
    kind: node.kind,
    name: node.name,
    geometry: node.geometry,
    paint: node.paint,
    text: node.text ?? null,
    children: node.children.map((child) => treeShape(nodes, child.value)),
  };
}

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchSpy = vi.fn(() => Promise.reject(new Error("wasm unavailable in test")));
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(async () => {
  try {
    delete (navigator as unknown as { clipboard?: unknown }).clipboard;
  } catch {
    // ignore
  }
  vi.unstubAllGlobals();
  resetSessionClipboardForTests();
  for (const session of sessions.splice(0)) session.dispose();
  for (const repo of repos.splice(0)) await repo.close();
});

describe("editor clipboard wiring (ED01–ED05)", () => {
  it("ED01: copies a group with three children and pastes it with new ids after system clipboard denial", async () => {
    const children = [
      makeNode("child-1", {
        parent_id: parseId("group-1"),
        name: "Child 1",
        geometry: { x: 12, y: 24, width: 40, height: 20, rotation: 0 },
      }),
      makeNode("child-2", {
        parent_id: parseId("group-1"),
        name: "Child 2",
        kind: "ellipse",
        geometry: { x: 60, y: 24, width: 30, height: 30, rotation: 0 },
        paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
      }),
      makeNode("child-3", {
        parent_id: parseId("group-1"),
        name: "Child 3",
        kind: "text",
        geometry: { x: 12, y: 60, width: 120, height: 24, rotation: 0 },
        text: { characters: "Hello", font_size: 18, font_id: PINNED_FONT_ID },
      }),
    ];
    const group = makeNode("group-1", {
      kind: "group",
      name: "Group 1",
      children: [parseId("child-1"), parseId("child-2"), parseId("child-3")],
      geometry: { x: 10, y: 10, width: 160, height: 80, rotation: 0 },
    });
    const doc = makeDocument([makePage("page-1", [group, ...children], ["group-1"])], {
      docId: "doc-ed01",
      projectId: "proj-ed01",
    });
    const repo = makeRepo();
    const created = await repo.createProject({
      title: "ED01",
      projectId: "proj-ed01",
      documentId: "doc-ed01",
      initialDocument: doc,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    denySystemClipboard();
    const mounted = await mountProject(repo, "proj-ed01");
    try {
      await selectLayer(/Group 1, grupa/i);
      fireEvent.keyDown(window, { key: "c", ctrlKey: true });
      expect(
        await screen.findByText("Systemowy schowek jest niedostępny. Kopia pozostała w schowku tej sesji."),
      ).toBeInTheDocument();
      expect(mounted.commands.getRevision()).toBe(1);

      await runPaletteCommand("Wklej");
      await waitFor(() => expect(mounted.commands.getRevision()).toBe(2));
      const after = mounted.commands.getDocument();
      const nodes = after.manifest.pages[0]!.nodes;
      expect(nodes).toHaveLength(8);
      const groups = nodes.filter((node) => node.name === "Group 1");
      expect(groups).toHaveLength(2);
      const pasted = groups.find((node) => node.id.value !== "group-1")!;
      const original = nodes.find((node) => node.id.value === "group-1")!;
      expect(pasted).toBeTruthy();
      expect(pasted.geometry).toEqual(original.geometry);
      expect(pasted.children).toHaveLength(3);
      expect(pasted.children.map((id) => nodes.find((node) => node.id.value === id.value)!.name)).toEqual([
        "Child 1",
        "Child 2",
        "Child 3",
      ]);
      expect(treeShape(nodes, pasted.id.value)).toEqual(treeShape(nodes, "group-1"));
      const originalIds = new Set(["group-1", "child-1", "child-2", "child-3"]);
      expect(nodes.slice(4).every((node) => !originalIds.has(node.id.value))).toBe(true);

      fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
      await waitFor(() => expect(mounted.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(4));
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  /** A page with two rectangles, the first of them selected. */
  const mountTwo = async (key: string) => {
    const doc = makeDocument([makePage("page-1", [makeNode("rect-1", { name: "First" }), makeNode("rect-2", { name: "Second" })], ["rect-1", "rect-2"])], {
      docId: `doc-${key}`,
      projectId: `proj-${key}`,
    });
    const repo = makeRepo();
    const created = await repo.createProject({ title: key, projectId: `proj-${key}`, documentId: `doc-${key}`, initialDocument: doc });
    if (!created.ok) throw new Error(created.error.message);
    const mounted = await mountProject(repo, `proj-${key}`);
    selectLayer(/First, prostokąt/i);
    const names = () => mounted.commands.getDocument().manifest.pages[0]!.nodes.map((node) => node.name);
    return { mounted, names };
  };

  it("P2-B-02: cuts in one step that undo gives back, and pastes what was cut", async () => {
    allowTextSystemClipboard();
    const { mounted, names } = await mountTwo("cut");
    try {
      fireEvent.keyDown(window, { key: "x", ctrlKey: true });
      expect(await screen.findByText("Wycięto: 1 warstwa.")).toBeInTheDocument();
      expect(names()).toEqual(["Second"]);
      expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
      const [text] = vi.mocked(navigator.clipboard.writeText).mock.calls[0]!;
      dispatchPasteEvent(makeClipboardData([{ kind: "string", type: "text/plain", text }]));
      await waitFor(() => expect(names()).toEqual(["Second", "First"]));
      mounted.commands.undo();
      mounted.commands.undo();
      expect(names()).toEqual(["First", "Second"]);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  /** A system clipboard that takes a text only after a while, and gives back what it holds at that moment. */
  const slowClipboard = (holds: string) => {
    const state = { text: holds, open: () => undefined as void };
    const gate = new Promise<void>((next) => { state.open = () => next(); });
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: vi.fn(async (text: string) => { await gate; state.text = text; }),
        readText: vi.fn(async () => state.text),
      },
      configurable: true,
    });
    const pressPaste = () => dispatchPasteEvent(makeClipboardData(state.text ? [{ kind: "string", type: "text/plain", text: state.text }] : []));
    return { state, pressPaste };
  };
  const press = (key: string) => fireEvent.keyDown(window, { key, ctrlKey: true });
  /** The text a copy of the first layer gives to the system. */
  const copyOfFirst = async (mounted: MountedProject): Promise<string> => {
    allowTextSystemClipboard();
    press("c");
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1));
    await screen.findByText("Skopiowano do schowka.");
    expect(mounted.commands.getRevision()).toBe(1);
    return vi.mocked(navigator.clipboard.writeText).mock.calls[0]![0];
  };

  it("a paste pressed before the copy has ended gives the new copy, by the key and from a command", async () => {
    const { mounted, names } = await mountTwo("at-once");
    try {
      const { state, pressPaste } = slowClipboard(await copyOfFirst(mounted));
      selectLayer(/Second, prostokąt/i);
      press("c");
      pressPaste();
      pressPaste();
      await runPaletteCommand("Wklej");
      await runPaletteCommand("Wklej w miejscu");
      expect(names()).toEqual(["First", "Second"]);
      state.open();
      await waitFor(() => expect(names()).toHaveLength(6));
      expect(names().slice(2).every((name) => name.startsWith("Second"))).toBe(true);
      expect(mounted.commands.getRevision()).toBe(5);
      // Afterwards the system clipboard counts again: something may have been copied elsewhere.
      dispatchPasteEvent(makeClipboardData([{ kind: "string", type: "text/plain", text: "Words from outside" }]));
      await waitFor(() => expect(mounted.commands.getDocument().manifest.pages[0]!.nodes.at(-1)!.text?.characters).toBe("Words from outside"));
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("a paste pressed before the cut has ended comes after it, and a cut pressed twice is one", async () => {
    const { mounted, names } = await mountTwo("cut-at-once");
    try {
      const { state, pressPaste } = slowClipboard("");
      press("x");
      press("x");
      pressPaste();
      state.open();
      await waitFor(() => expect(names()).toEqual(["Second", "First"]));
      expect(mounted.commands.getRevision()).toBe(3);
      // The only message is that of the canvas, which has no engine here.
      expect(screen.getAllByRole("alert").map((alert) => alert.className)).toEqual([expect.stringContaining("canvas")]);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("of two copies pressed one after the other the later one stays, and a copied style is not taken for layers", async () => {
    const { mounted, names } = await mountTwo("two-copies");
    try {
      const { state, pressPaste } = slowClipboard("");
      press("c");
      selectLayer(/Second, prostokąt/i);
      press("c");
      pressPaste();
      state.open();
      await waitFor(() => expect(names()).toHaveLength(3));
      expect(names()[2]).toMatch(/^Second/);
      await waitFor(() => expect(parsedName(state.text)).toBe("Second"));
      const again = slowClipboard(state.text);
      await runPaletteCommand("Kopiuj styl");
      again.pressPaste();
      again.state.open();
      expect(await screen.findByText(/Schowek zawiera styl/)).toBeInTheDocument();
      expect(names()).toHaveLength(3);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("a copy that fails leaves what was copied before for the paste that follows", async () => {
    const { mounted, names } = await mountTwo("empty-copy");
    try {
      const { state, pressPaste } = slowClipboard("");
      press("c");
      fireEvent.keyDown(window, { key: "Escape" });
      press("c");
      pressPaste();
      state.open();
      await waitFor(() => expect(names()).toHaveLength(3));
      expect(names()[2]).toMatch(/^First/);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("P2-B-02: a cut that the clipboard refuses leaves the original, and says so", async () => {
    denySystemClipboard();
    const { mounted, names } = await mountTwo("cut-refused");
    try {
      fireEvent.keyDown(window, { key: "x", ctrlKey: true });
      expect(await screen.findByText(/nie dała dostępu do schowka, więc nic nie zostało wycięte/)).toBeInTheDocument();
      expect(names()).toEqual(["First", "Second"]);
      expect(mounted.commands.getRevision()).toBe(1);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("P2-B-02: a refused clipboard is not called an empty one", async () => {
    denySystemClipboard();
    const { mounted } = await mountTwo("refused");
    try {
      await runPaletteCommand("Wklej");
      expect(await screen.findByText(/Przeglądarka nie dała dostępu do schowka. Naciśnij Ctrl\+V/)).toBeInTheDocument();
      // Each command says what helps it: the key alone pastes a layer, not in place and not a style.
      await runPaletteCommand("Wklej w miejscu");
      expect(await screen.findByText(/Skopiuj warstwy jeszcze raz w tym oknie/)).toBeInTheDocument();
      await runPaletteCommand("Wklej styl");
      expect(await screen.findByText(/naciśnij Ctrl\+V, a potem wklej styl jeszcze raz/)).toBeInTheDocument();
      allowTextSystemClipboard("");
      await runPaletteCommand("Wklej");
      expect(await screen.findByText("Schowek jest pusty.")).toBeInTheDocument();
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("P2-B-02: selects everything on the page with the key, but leaves the key to a field that is being written in", async () => {
    const { mounted } = await mountTwo("all");
    try {
      const field = document.createElement("input");
      document.body.append(field);
      const inField = new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true });
      field.dispatchEvent(inField);
      expect(inField.defaultPrevented).toBe(false);
      expect(screen.getAllByRole("treeitem", { selected: true })).toHaveLength(1);
      field.remove();
      fireEvent.keyDown(window, { key: "a", ctrlKey: true });
      await waitFor(() => expect(screen.getAllByRole("treeitem", { selected: true })).toHaveLength(2));
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("ED05: asks for a parent choice when the target frame is locked and pastes into the chosen root", async () => {
    const pointInFrame = makeNode("point-in-frame", {
      parent_id: parseId("frame-a"),
      name: "Point",
      geometry: { x: 12, y: 24, width: 20, height: 20, rotation: 0 },
    });
    const frameA = makeNode("frame-a", {
      kind: "frame",
      name: "Frame A",
      children: [parseId("point-in-frame")],
      geometry: { x: 100, y: 50, width: 200, height: 150, rotation: 0 },
    });
    const frameTarget = makeNode("frame-target", {
      kind: "frame",
      name: "Target Frame",
      geometry: { x: 300, y: 200, width: 200, height: 150, rotation: 0 },
    });
    const doc = makeDocument(
      [makePage("page-1", [frameA, pointInFrame, frameTarget], ["frame-a", "frame-target"])],
      { docId: "doc-ed05", projectId: "proj-ed05" },
    );
    const repo = makeRepo();
    const created = await repo.createProject({
      title: "ED05",
      projectId: "proj-ed05",
      documentId: "doc-ed05",
      initialDocument: doc,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    denySystemClipboard();
    const mounted = await mountProject(repo, "proj-ed05");
    try {
      await selectLayer(/Point, prostokąt/i);
      fireEvent.keyDown(window, { key: "c", ctrlKey: true });
      expect(
        await screen.findByText("Systemowy schowek jest niedostępny. Kopia pozostała w schowku tej sesji."),
      ).toBeInTheDocument();

      await selectLayer(/Target Frame, ramka/i);
      fireEvent.click(screen.getByLabelText("Zablokowana"));
      await waitFor(() => expect(mounted.commands.getRevision()).toBe(2));

      fireEvent.keyDown(window, { key: "v", ctrlKey: true, shiftKey: true });
      const dialog = await screen.findByRole("dialog", { name: "Wybierz rodzica" });
      expect(dialog).toHaveTextContent(/Cel jest zablokowany/);
      const rootChoice = screen.getByRole("button", { name: "Strona (root)" });
      expect(rootChoice).toBeInTheDocument();
      fireEvent.click(rootChoice);
      await waitFor(() => expect(mounted.commands.getRevision()).toBe(3));
      const after = mounted.commands.getDocument();
      const pasted = after.manifest.pages[0]!.nodes.find((node) => node.name === "Point" && node.id.value !== "point-in-frame")!;
      expect(pasted.parent_id).toBeNull();
      // "In place" on the page is where the layer was drawn: 12,24 in a frame at 100,50.
      expect(pasted.geometry).toMatchObject({ x: 112, y: 74 });
      expect(screen.queryByRole("dialog", { name: "Wybierz rodzica" })).not.toBeInTheDocument();
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("ED03: pastes external PNG and SVG in order with dimensions and rejects disallowed SVG with no network request", async () => {
    const doc = makeDocument([makePage("page-1", [], [])], {
      docId: "doc-ed03",
      projectId: "proj-ed03",
    });
    const repo = makeRepo();
    const created = await repo.createProject({
      title: "ED03",
      projectId: "proj-ed03",
      documentId: "doc-ed03",
      initialDocument: doc,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    denySystemClipboard();
    const mounted = await mountProject(repo, "proj-ed03");
    try {
      const png = makePng(64, 32);
      const sha = await sha256Hex(png);
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24" viewBox="0 0 48 24"><rect width="48" height="24" fill="#336699"/></svg>';
      dispatchPasteEvent(
        makeClipboardData([
          { kind: "file", type: "image/png", file: { name: "shot.png", type: "image/png", bytes: png } },
          { kind: "string", type: "text/plain", text: svg },
        ]),
      );
      await waitFor(() => expect(mounted.commands.getRevision()).toBe(2));
      expect(await screen.findByText("Wklejono z systemowego schowka: bitmapa, SVG.")).toBeInTheDocument();
      const nodes = mounted.commands.getDocument().manifest.pages[0]!.nodes;
      expect(nodes).toHaveLength(2);
      expect(nodes.map((node) => node.name)).toEqual(["shot.png", "SVG"]);
      expect(nodes.map((node) => [node.geometry.width, node.geometry.height])).toEqual([
        [64, 32],
        [48, 24],
      ]);
      expect(nodes[0]!.asset_ref).toBe(sha);
      expect(nodes[1]!.asset_ref).toMatch(/^[0-9a-f]{64}$/);
      expect(nodes[1]!.asset_ref).not.toBe(sha);
      await waitFor(async () => {
        const assets = await repo.listProjectAssets("proj-ed03");
        expect(assets.ok).toBe(true);
        if (assets.ok) expect(assets.value.assets).toHaveLength(2);
      });

      const callsBefore = fetchSpy.mock.calls.length;
      const scriptSvg =
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>';
      const externalSvg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><image href="https://evil.example/tracker.png" width="10" height="10"/></svg>';
      dispatchPasteEvent(
        makeClipboardData([
          { kind: "string", type: "text/plain", text: scriptSvg },
          { kind: "string", type: "image/svg+xml", text: externalSvg },
        ]),
      );
      expect(await screen.findByText(/^Odrzucono dane ze schowka: Plik SVG odrzucony/)).toBeInTheDocument();
      expect(mounted.commands.getRevision()).toBe(2);
      expect(mounted.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(2);
      expect(fetchSpy.mock.calls.length).toBe(callsBefore);
      expect(document.querySelector('img[src^="http"]')).toBeNull();

      // A photo of a phone, which this browser cannot open: the sentence of the import, in the language of the app.
      const heic = new Uint8Array([0, 0, 0, 28, ...new TextEncoder().encode("ftypheic"), 0, 0, 0, 0]);
      dispatchPasteEvent(makeClipboardData([{ kind: "file", type: "image/heic", file: { name: "IMG_1.heic", type: "image/heic", bytes: heic } }]));
      expect(await screen.findByText("Odrzucono dane ze schowka: Ta przeglądarka nie umie otworzyć plików HEIC. Zapisz obraz jako PNG albo JPEG i dodaj go jeszcze raz.")).toBeInTheDocument();
      expect(mounted.commands.getRevision()).toBe(2);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("ED04: copies text style to two other texts without changing words or positions and lists skipped fields on a rect", async () => {
    const colorToken: Token = {
      id: parseId("tok-color"),
      name: "Color/Primary",
      kind: { kind: "color" },
      value: { r: 10, g: 20, b: 30, a: 255 },
      alias: null,
    };
    const source = makeNode("text-source", {
      kind: "text",
      name: "Source",
      geometry: { x: 10, y: 20, width: 100, height: 30, rotation: 0 },
      paint: { kind: "solid", r: 200, g: 10, b: 10, a: 255 },
      layout: {
        kind: "column",
        gap: 4,
        padding: { top: 1, right: 1, bottom: 1, left: 1 },
        align: "start",
      },
      text: { characters: "Source words", font_size: 28, font_id: "inter-bold-4.0" },
      token_bindings: { fill: parseId("tok-color") },
    });
    const targetA = makeNode("text-a", {
      kind: "text",
      name: "Target A",
      geometry: { x: 110, y: 220, width: 140, height: 40, rotation: 15 },
      paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
      text: { characters: "Pierwszy napis", font_size: 12, font_id: PINNED_FONT_ID },
    });
    const targetB = makeNode("text-b", {
      kind: "text",
      name: "Target B",
      geometry: { x: 400, y: 500, width: 160, height: 44, rotation: 0 },
      paint: { kind: "none" },
      text: { characters: "Drugi napis", font_size: 12, font_id: PINNED_FONT_ID },
    });
    const rect = makeNode("rect-target", {
      kind: "rect",
      name: "Rect target",
      geometry: { x: 20, y: 30, width: 50, height: 60, rotation: 0 },
      paint: { kind: "none" },
    });
    const doc = makeDocument(
      [makePage("page-1", [source, targetA, targetB, rect], ["text-source", "text-a", "text-b", "rect-target"])],
      { docId: "doc-ed04", projectId: "proj-ed04", tokens: [colorToken] },
    );
    const repo = makeRepo();
    const created = await repo.createProject({
      title: "ED04",
      projectId: "proj-ed04",
      documentId: "doc-ed04",
      initialDocument: doc,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    allowTextSystemClipboard();
    const mounted = await mountProject(repo, "proj-ed04");
    try {
      await selectLayer(/Source, tekst/i);
      fireEvent.keyDown(window, { key: "c", ctrlKey: true, altKey: true });
      expect(await screen.findByText("Skopiowano styl.")).toBeInTheDocument();

      await selectLayer(/Target A, tekst/i);
      fireEvent.keyDown(window, { key: "v", ctrlKey: true, altKey: true });
      await waitFor(() => expect(mounted.commands.getRevision()).toBe(2));
      let nodes = mounted.commands.getDocument().manifest.pages[0]!.nodes;
      let a = nodes.find((node) => node.id.value === "text-a")!;
      expect(a.text?.characters).toBe("Pierwszy napis");
      expect(a.geometry).toEqual({ x: 110, y: 220, width: 140, height: 40, rotation: 15 });
      expect(a.name).toBe("Target A");
      expect(a.paint).toEqual(source.paint);
      // Layout and sizes are not a part of the look (0.4.10).
      expect(a.layout).toEqual({ kind: "none" });
      expect(a.text?.font_size).toBe(28);
      expect(a.text?.font_id).toBe("inter-bold-4.0");
      expect(a.token_bindings).toEqual({ fill: parseId("tok-color") });

      await selectLayer(/Target B, tekst/i);
      fireEvent.keyDown(window, { key: "v", ctrlKey: true, altKey: true });
      await waitFor(() => expect(mounted.commands.getRevision()).toBe(3));
      nodes = mounted.commands.getDocument().manifest.pages[0]!.nodes;
      const b = nodes.find((node) => node.id.value === "text-b")!;
      expect(b.text?.characters).toBe("Drugi napis");
      expect(b.geometry).toEqual({ x: 400, y: 500, width: 160, height: 44, rotation: 0 });
      expect(b.paint).toEqual(source.paint);
      expect(b.text?.font_size).toBe(28);

      await selectLayer(/Rect target, prostokąt/i);
      fireEvent.keyDown(window, { key: "v", ctrlKey: true, altKey: true });
      expect(
        await screen.findByText("Wklejono styl. Bez: styl tekstu."),
      ).toBeInTheDocument();
      await waitFor(() => expect(mounted.commands.getRevision()).toBe(4));
      const rectAfter = mounted.commands
        .getDocument()
        .manifest.pages[0]!.nodes.find((node) => node.id.value === "rect-target")!;
      expect(rectAfter.geometry).toEqual({ x: 20, y: 30, width: 50, height: 60, rotation: 0 });
      expect(rectAfter.text ?? null).toBeNull();
      expect(rectAfter.paint).toEqual(source.paint);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("Paste parts lists what was copied, says what the layer cannot hold, and pastes the ticked parts", async () => {
    const source = makeNode("from", {
      kind: "rect",
      name: "Source",
      paint: { kind: "solid", r: 200, g: 10, b: 10, a: 255 },
      size_mode: ["hug", "fixed"],
    });
    source.opacity = 0.5;
    source.surface = { corners: { radii: [8, 8, 8, 8], smooth: 0, proportion_lock: true } };
    const target = makeNode("to", { kind: "ellipse", name: "Target" });
    const doc = makeDocument([makePage("page-1", [source, target], ["from", "to"])], { docId: "doc-parts", projectId: "proj-parts" });
    const repo = makeRepo();
    const created = await repo.createProject({ title: "Parts", projectId: "proj-parts", documentId: "doc-parts", initialDocument: doc });
    if (!created.ok) throw new Error(created.error.message);
    allowTextSystemClipboard();
    const mounted = await mountProject(repo, "proj-parts");
    try {
      await selectLayer(/Source, prostokąt/i);
      fireEvent.keyDown(window, { key: "c", ctrlKey: true, altKey: true });
      expect(await screen.findByText("Skopiowano styl.")).toBeInTheDocument();
      await selectLayer(/Target, elipsa/i);
      await runPaletteCommand("Wklej części…");
      const dialog = await screen.findByRole("dialog", { name: "Wklej części" });
      const boxes = [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
      expect(boxes.map((box) => [box.getAttribute("aria-label"), box.checked])).toEqual([
        ["Wypełnienie", true],
        ["Narożniki", true],
        ["Krycie", true],
        ["Układ i rozmiary", false],
      ]);
      expect(dialog).toHaveTextContent("Ta warstwa tego nie przyjmie.");
      expect(mounted.commands.getRevision()).toBe(1);
      fireEvent.click(screen.getByRole("checkbox", { name: "Wypełnienie" }));
      fireEvent.click(screen.getByRole("button", { name: "Wklej" }));
      await waitFor(() => expect(mounted.commands.getRevision()).toBe(2));
      const after = mounted.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "to")!;
      expect(after.opacity).toBe(0.5);
      expect(after.paint).toEqual({ kind: "none" });
      expect(after.size_mode).toEqual(["fixed", "fixed"]);
      expect(screen.queryByRole("dialog", { name: "Wklej części" })).toBeNull();
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("copies one shadow and the corners from the inspector, and Paste style puts them on another layer", async () => {
    const source = makeNode("from", { kind: "rect", name: "Source" });
    source.surface = {
      shadows: [{ id: "d", visible: true, kind: "outer", blur: 8, spread: 0, offset_x: 0, offset_y: 4, color: { r: 0, g: 0, b: 0, a: 64 } }],
      corners: { radii: [8, 8, 8, 8], smooth: 0, proportion_lock: true },
    };
    const target = makeNode("to", { kind: "rect", name: "Target" });
    target.surface = { shadows: [{ ...source.surface.shadows![0]!, id: "old", blur: 2 }] };
    const doc = makeDocument([makePage("page-1", [source, target], ["from", "to"])], { docId: "doc-piece", projectId: "proj-piece" });
    const repo = makeRepo();
    const created = await repo.createProject({ title: "Piece", projectId: "proj-piece", documentId: "doc-piece", initialDocument: doc });
    if (!created.ok) throw new Error(created.error.message);
    allowTextSystemClipboard();
    const mounted = await mountProject(repo, "proj-piece");
    const after = () => mounted.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "to")!.surface!;
    try {
      await selectLayer(/Source, prostokąt/i);
      fireEvent.click(await screen.findByRole("button", { name: "Kopiuj cień 1" }));
      expect(await screen.findByText("Skopiowano. Użyj polecenia „Wklej styl”.")).toBeInTheDocument();
      await selectLayer(/Target, prostokąt/i);
      fireEvent.keyDown(window, { key: "v", ctrlKey: true, altKey: true });
      await waitFor(() => expect(mounted.commands.getRevision()).toBe(2));
      expect(after().shadows!.map((shadow) => shadow.id)).toEqual(["old", "d"]);

      await selectLayer(/Source, prostokąt/i);
      fireEvent.click(await screen.findByRole("button", { name: "Kopiuj narożniki" }));
      await selectLayer(/Target, prostokąt/i);
      fireEvent.keyDown(window, { key: "v", ctrlKey: true, altKey: true });
      await waitFor(() => expect(mounted.commands.getRevision()).toBe(3));
      expect(after().corners).toEqual(source.surface.corners);
      expect(after().shadows).toHaveLength(2);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("ED02: pastes two image layers from another document, adds one asset file, and leaves the source unchanged", async () => {
    const png = makePng(80, 60);
    const sha = await sha256Hex(png);
    const sourceDoc = makeDocument(
      [
        makePage(
          "page-src",
          [
            makeNode("layer-a", {
              kind: "image",
              name: "Photo A",
              asset_ref: sha,
              geometry: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
            }),
            makeNode("layer-b", {
              kind: "image",
              name: "Photo B",
              asset_ref: sha,
              geometry: { x: 100, y: 0, width: 40, height: 30, rotation: 0 },
            }),
          ],
          ["layer-a", "layer-b"],
        ),
      ],
      { docId: "doc-src", projectId: "proj-src", title: "Source" },
    );
    const targetDoc = makeDocument([makePage("page-dst", [], [])], {
      docId: "doc-dst",
      projectId: "proj-dst",
      title: "Target",
    });
    const repo = makeRepo();
    const sourceCreated = await repo.createProject({
      title: "Source",
      projectId: "proj-src",
      documentId: "doc-src",
      initialDocument: sourceDoc,
      initialAssets: [{ bytes: png, sha256: sha, mimeType: "image/png" }],
    });
    const targetCreated = await repo.createProject({
      title: "Target",
      projectId: "proj-dst",
      documentId: "doc-dst",
      initialDocument: targetDoc,
    });
    expect(sourceCreated.ok).toBe(true);
    expect(targetCreated.ok).toBe(true);
    if (!sourceCreated.ok || !targetCreated.ok) return;
    denySystemClipboard();

    // Copy layer A from the source project.
    let sourceMount = await mountProject(repo, "proj-src");
    try {
      await selectLayer(/Photo A, obraz/i);
      fireEvent.keyDown(window, { key: "c", ctrlKey: true });
      expect(
        await screen.findByText("Systemowy schowek jest niedostępny. Kopia pozostała w schowku tej sesji."),
      ).toBeInTheDocument();
    } finally {
      unmountProject(sourceMount);
    }

    // Paste it into the target project; one asset file is added.
    let targetMount = await mountProject(repo, "proj-dst");
    try {
      await runPaletteCommand("Wklej");
      await waitFor(() => expect(targetMount.commands.getRevision()).toBe(2));
      await waitFor(async () => {
        const saved = await repo.open("proj-dst");
        expect(saved.ok).toBe(true);
        if (saved.ok) expect(saved.value.document.manifest.pages[0]!.nodes).toHaveLength(1);
      });
    } finally {
      unmountProject(targetMount);
    }
    const targetAssetsOnce = await repo.listProjectAssets("proj-dst");
    expect(targetAssetsOnce.ok).toBe(true);
    if (targetAssetsOnce.ok) expect(targetAssetsOnce.value.assets).toHaveLength(1);

    // Copy layer B (same image) instead of layer A.
    sourceMount = await mountProject(repo, "proj-src");
    try {
      await selectLayer(/Photo B, obraz/i);
      fireEvent.keyDown(window, { key: "c", ctrlKey: true });
      expect(
        await screen.findByText("Systemowy schowek jest niedostępny. Kopia pozostała w schowku tej sesji."),
      ).toBeInTheDocument();
    } finally {
      unmountProject(sourceMount);
    }

    targetMount = await mountProject(repo, "proj-dst");
    try {
      await runPaletteCommand("Wklej");
      await waitFor(() => expect(targetMount.commands.getRevision()).toBe(3));
      await waitFor(async () => {
        const saved = await repo.open("proj-dst");
        expect(saved.ok).toBe(true);
        if (saved.ok) expect(saved.value.document.manifest.pages[0]!.nodes).toHaveLength(2);
      });
    } finally {
      unmountProject(targetMount);
    }

    const targetOpened = await repo.open("proj-dst");
    expect(targetOpened.ok).toBe(true);
    if (targetOpened.ok) {
      const nodes = targetOpened.value.document.manifest.pages[0]!.nodes;
      expect(nodes.map((node) => node.name)).toEqual(["Photo A", "Photo B"]);
      expect(nodes.map((node) => node.asset_ref)).toEqual([sha, sha]);
    }
    const targetAssets = await repo.listProjectAssets("proj-dst");
    expect(targetAssets.ok).toBe(true);
    if (targetAssets.ok) expect(targetAssets.value.assets).toHaveLength(1);
    const sourceAssets = await repo.listProjectAssets("proj-src");
    expect(sourceAssets.ok).toBe(true);
    if (sourceAssets.ok) expect(sourceAssets.value.assets).toHaveLength(1);
    const sourceOpened = await repo.open("proj-src");
    expect(sourceOpened.ok).toBe(true);
    if (sourceOpened.ok) {
      expect(sourceOpened.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
        "Photo A",
        "Photo B",
      ]);
      expect(sourceOpened.value.document.manifest.pages[0]!.nodes.every((node) => node.asset_ref === sha)).toBe(true);
    }
  }, 30_000);

  it("ED02: shows a component name collision choice and never replaces the foreign component", async () => {
    const makeComponent = (idValue: string, color: number): Component => ({
      id: parseId(idValue),
      name: "Card",
      root_node_id: parseId(`${idValue}-root`),
      nodes: [
        makeNode(`${idValue}-root`, {
          kind: "rect",
          name: "Card",
          paint: { kind: "solid", r: color, g: 0, b: 0, a: 255 },
          geometry: { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
        }),
      ],
      overrides_whitelist: [],
    });
    const sourceComponent = makeComponent("comp-src", 1);
    const foreignComponent = makeComponent("comp-foreign", 200);
    const sourceDoc = makeDocument(
      [
        makePage(
          "page-src",
          [
            makeNode("inst-src", {
              kind: "instance",
              name: "Card instance",
              component_ref: parseId("comp-src"),
              geometry: { x: 40, y: 40, width: 120, height: 60, rotation: 0 },
            }),
          ],
          ["inst-src"],
        ),
      ],
      { docId: "doc-comp-src", projectId: "proj-comp-src", components: [sourceComponent] },
    );
    const targetDoc = makeDocument([makePage("page-dst", [], [])], {
      docId: "doc-comp-dst",
      projectId: "proj-comp-dst",
      components: [foreignComponent],
    });
    const repo = makeRepo();
    const sourceCreated = await repo.createProject({
      title: "Source",
      projectId: "proj-comp-src",
      documentId: "doc-comp-src",
      initialDocument: sourceDoc,
    });
    const targetCreated = await repo.createProject({
      title: "Target",
      projectId: "proj-comp-dst",
      documentId: "doc-comp-dst",
      initialDocument: targetDoc,
    });
    expect(sourceCreated.ok).toBe(true);
    expect(targetCreated.ok).toBe(true);
    if (!sourceCreated.ok || !targetCreated.ok) return;
    denySystemClipboard();

    const sourceMount = await mountProject(repo, "proj-comp-src");
    try {
      await selectLayer(/Card instance, instancja/i);
      fireEvent.keyDown(window, { key: "c", ctrlKey: true });
      expect(
        await screen.findByText("Systemowy schowek jest niedostępny. Kopia pozostała w schowku tej sesji."),
      ).toBeInTheDocument();
    } finally {
      unmountProject(sourceMount);
    }

    const targetMount = await mountProject(repo, "proj-comp-dst");
    try {
      await runPaletteCommand("Wklej");
      const dialog = await screen.findByRole("dialog", { name: "Kolizja komponentów" });
      expect(dialog).toHaveTextContent(/Nie zostanie nadpisany/);
      expect(dialog).toHaveTextContent(/„Card”/);
      const foreignBefore = structuredClone(mountedForeignComponent(targetMount));
      fireEvent.click(screen.getByRole("button", { name: "Zachowaj obie kopie: Card" }));
      await waitFor(() => expect(targetMount.commands.getRevision()).toBe(2));
      const after = targetMount.commands.getDocument();
      expect(after.components).toHaveLength(2);
      const foreign = after.components.find((component) => component.id.value === "comp-foreign");
      expect(foreign).toEqual(foreignBefore);
      const copy = after.components.find((component) => component.id.value !== "comp-foreign")!;
      expect(copy.name).toBe("Card (kopia)");
      const instance = after.manifest.pages[0]!.nodes[0]!;
      expect(instance.kind).toBe("instance");
      expect(instance.component_ref?.value).toBe(copy.id.value);
      expect(instance.component_ref?.value).not.toBe("comp-foreign");
    } finally {
      unmountProject(targetMount);
    }
  }, 30_000);
});

function mountedForeignComponent(mounted: MountedProject): Component {
  return mounted.commands.getDocument().components.find((component) => component.id.value === "comp-foreign")!;
}

describe("UX06 cross-document group paste", () => {
  async function setup(): Promise<{ repo: IndexedDbCheckpointRepository; sha: string }> {
    const png = makePng(80, 60);
    const sha = await sha256Hex(png);
    const sourceDoc = makeDocument(
      [
        makePage(
          "page-src",
          [
            makeNode("grp-1", {
              kind: "group",
              name: "Card group",
              children: [parseId("img-1"), parseId("rect-1")],
              geometry: { x: 10, y: 10, width: 200, height: 100, rotation: 0 },
            }),
            makeNode("img-1", {
              kind: "image",
              name: "Photo",
              parent_id: parseId("grp-1"),
              asset_ref: sha,
              geometry: { x: 10, y: 10, width: 80, height: 60, rotation: 0 },
            }),
            makeNode("rect-1", {
              kind: "rect",
              name: "Badge",
              parent_id: parseId("grp-1"),
              geometry: { x: 120, y: 10, width: 40, height: 40, rotation: 0 },
            }),
          ],
          ["grp-1"],
        ),
      ],
      { docId: "doc-src", projectId: "proj-src", title: "Source" },
    );
    const targetDoc = makeDocument([makePage("page-dst", [], [])], {
      docId: "doc-dst",
      projectId: "proj-dst",
      title: "Target",
    });
    const repo = makeRepo();
    const a = await repo.createProject({
      title: "Source",
      projectId: "proj-src",
      documentId: "doc-src",
      initialDocument: sourceDoc,
      initialAssets: [{ bytes: png, sha256: sha, mimeType: "image/png" }],
    });
    const b = await repo.createProject({ title: "Target", projectId: "proj-dst", documentId: "doc-dst", initialDocument: targetDoc });
    expect(a.ok && b.ok).toBe(true);
    denySystemClipboard();
    return { repo, sha };
  }

  async function copyGroup(repo: IndexedDbCheckpointRepository): Promise<void> {
    const sourceMount = await mountProject(repo, "proj-src");
    try {
      await selectLayer(/Card group, grupa/i);
      fireEvent.keyDown(window, { key: "c", ctrlKey: true });
      expect(
        await screen.findByText("Systemowy schowek jest niedostępny. Kopia pozostała w schowku tej sesji."),
      ).toBeInTheDocument();
    } finally {
      unmountProject(sourceMount);
    }
  }

  it("remaps ids, copies the asset once and undoes in one step", async () => {
    const { repo, sha } = await setup();
    await copyGroup(repo);
    const targetMount = await mountProject(repo, "proj-dst");
    try {
      const before = targetMount.commands.getRevision();
      await runPaletteCommand("Wklej");
      await waitFor(() => expect(targetMount.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(3));
      const nodes = targetMount.commands.getDocument().manifest.pages[0]!.nodes;
      const sourceIds = new Set(["grp-1", "img-1", "rect-1"]);
      expect(nodes.every((node) => !sourceIds.has(node.id.value))).toBe(true);
      const group = nodes.find((node) => node.kind === "group")!;
      expect(group.parent_id).toBeNull();
      expect(group.children).toHaveLength(2);
      for (const child of group.children) {
        const node = nodes.find((item) => item.id.value === child.value)!;
        expect(node.parent_id?.value).toBe(group.id.value);
      }
      expect(nodes.find((node) => node.kind === "image")!.asset_ref).toBe(sha);
      expect(targetMount.commands.getRevision()).toBe(before + 1);
      await waitFor(async () => {
        const assets = await repo.listProjectAssets("proj-dst");
        expect(assets.ok && assets.value.assets.length).toBe(1);
      });
      // One undo removes the whole group, its children and nothing else.
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      await waitFor(() => expect(targetMount.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(0));
    } finally {
      unmountProject(targetMount);
    }
    const source = await repo.open("proj-src");
    expect(source.ok && source.value.document.manifest.pages[0]!.nodes).toHaveLength(3);
  }, 30_000);

  it("does not read all files of the project again for a copy, with or without a picture", async () => {
    const { repo, sha } = await setup();
    const mounted = await mountProject(repo, "proj-src");
    try {
      await screen.findByText("Card group");
      const list = vi.spyOn(mounted.session, "listAssets");
      const { getSessionStructureClipboard } = await import("./clipboardSession.ts");
      // The files come with the editor; until they are here, a copy of the picture reads them itself.
      await waitFor(async () => {
        list.mockClear();
        selectLayer(/Card group, grupa/i);
        fireEvent.keyDown(window, { key: "c", ctrlKey: true });
        await waitFor(() => expect(getSessionStructureClipboard()?.asset_bytes[sha]).toBeDefined());
        expect(list).not.toHaveBeenCalled();
      });
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("rejects a payload whose asset bytes are missing and leaves the target unchanged", async () => {
    const { repo } = await setup();
    await copyGroup(repo);
    const { getSessionStructureClipboard } = await import("./clipboardSession.ts");
    const session = getSessionStructureClipboard()!;
    expect(session).not.toBeNull();
    session.asset_bytes = {};
    const targetMount = await mountProject(repo, "proj-dst");
    try {
      const before = targetMount.commands.getRevision();
      await runPaletteCommand("Wklej");
      await screen.findByText(/Brakuje pliku obrazu/);
      expect(targetMount.commands.getRevision()).toBe(before);
      expect(targetMount.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(0);
    } finally {
      unmountProject(targetMount);
    }
    const assets = await repo.listProjectAssets("proj-dst");
    expect(assets.ok && assets.value.assets.length).toBe(0);
  }, 30_000);
});

describe("D28 cross-tab image paste (asset bytes via same-origin share)", () => {
  let idb: MockIndexedDbEnvironment;
  beforeEach(() => {
    idb = new MockIndexedDbEnvironment();
    setClipboardShareEnvForTests({ indexedDB: idb.factory });
  });
  afterEach(() => setClipboardShareEnvForTests(null));

  async function setup(): Promise<{ repo: IndexedDbCheckpointRepository; sha: string }> {
    const png = makePng(80, 60);
    const sha = await sha256Hex(png);
    const sourceDoc = makeDocument(
      [
        makePage(
          "page-src",
          [
            makeNode("img-1", {
              kind: "image",
              name: "Photo",
              asset_ref: sha,
              geometry: { x: 10, y: 10, width: 80, height: 60, rotation: 0 },
            }),
          ],
          ["img-1"],
        ),
      ],
      { docId: "doc-src", projectId: "proj-src", title: "Source" },
    );
    const targetDoc = makeDocument([makePage("page-dst", [], [])], {
      docId: "doc-dst",
      projectId: "proj-dst",
      title: "Target",
    });
    const repo = makeRepo();
    const a = await repo.createProject({
      title: "Source",
      projectId: "proj-src",
      documentId: "doc-src",
      initialDocument: sourceDoc,
      initialAssets: [{ bytes: png, sha256: sha, mimeType: "image/png" }],
    });
    const b = await repo.createProject({ title: "Target", projectId: "proj-dst", documentId: "doc-dst", initialDocument: targetDoc });
    expect(a.ok && b.ok).toBe(true);
    // Shared OS clipboard text, like two tabs of one browser see it.
    let osText = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: vi.fn((text: string) => {
          osText = text;
          return Promise.resolve();
        }),
        readText: vi.fn(() => Promise.resolve(osText)),
      },
      configurable: true,
    });
    return { repo, sha };
  }

  /** Copy in the "source tab", then forget this tab's session memory like a fresh tab would. */
  async function copyInSourceTab(repo: IndexedDbCheckpointRepository): Promise<void> {
    const sourceMount = await mountProject(repo, "proj-src");
    try {
      await selectLayer(/Photo, obraz/i);
      fireEvent.keyDown(window, { key: "c", ctrlKey: true });
      await screen.findByText(/Skopiowano|schowek/i);
      await waitFor(() => expect(idb.readRawStoreKeys(CLIPBOARD_SHARE_DB, "assets").length).toBeGreaterThan(0));
    } finally {
      unmountProject(sourceMount);
    }
    resetSessionClipboardForTests();
  }

  it("pastes an image layer copied in another tab and stores the verified asset once", async () => {
    const { repo, sha } = await setup();
    await copyInSourceTab(repo);
    const targetMount = await mountProject(repo, "proj-dst");
    try {
      await runPaletteCommand("Wklej");
      await waitFor(() => expect(targetMount.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(1));
      expect(targetMount.commands.getDocument().manifest.pages[0]!.nodes[0]!.asset_ref).toBe(sha);
      await waitFor(async () => {
        const assets = await repo.listProjectAssets("proj-dst");
        expect(assets.ok && assets.value.assets.map((asset) => asset.sha256)).toEqual([sha]);
      });
    } finally {
      unmountProject(targetMount);
    }
  }, 30_000);

  it("refuses bytes that do not match the sha256 and leaves the target unchanged", async () => {
    const { repo, sha } = await setup();
    await copyInSourceTab(repo);
    // Another page tampers with the shared record: same key, different bytes.
    const raw = idb.readRawRecord(CLIPBOARD_SHARE_DB, "assets", sha) as { bytes: Uint8Array };
    idb.corruptRawRecord(CLIPBOARD_SHARE_DB, "assets", sha, { ...raw, bytes: new Uint8Array(raw.bytes).fill(7) });
    const targetMount = await mountProject(repo, "proj-dst");
    try {
      const before = targetMount.commands.getRevision();
      await runPaletteCommand("Wklej");
      await screen.findByText(/Plik obrazu jest uszkodzony/);
      expect(targetMount.commands.getRevision()).toBe(before);
      expect(targetMount.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(0);
    } finally {
      unmountProject(targetMount);
    }
    const assets = await repo.listProjectAssets("proj-dst");
    expect(assets.ok && assets.value.assets.length).toBe(0);
  }, 30_000);

  it("says the bytes are missing when the share is empty", async () => {
    const { repo, sha } = await setup();
    await copyInSourceTab(repo);
    idb.deleteRawStoreRecord(CLIPBOARD_SHARE_DB, "assets", sha);
    const targetMount = await mountProject(repo, "proj-dst");
    try {
      await runPaletteCommand("Wklej");
      await screen.findByText(/Brakuje pliku obrazu/);
      expect(targetMount.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(0);
    } finally {
      unmountProject(targetMount);
    }
  }, 30_000);

  it("explains an over-limit image instead of a generic failure", async () => {
    const { repo, sha } = await setup();
    await copyInSourceTab(repo);
    idb.corruptRawRecord(CLIPBOARD_SHARE_DB, "assets", sha, {
      sha256: sha,
      state: "too-large",
      mime_type: "image/png",
      byte_size: 11 * 1024 * 1024,
      saved_at: Date.now(),
    });
    const targetMount = await mountProject(repo, "proj-dst");
    try {
      await runPaletteCommand("Wklej");
      await screen.findByText(/jest większy niż 10 MB/);
      expect(targetMount.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(0);
    } finally {
      unmountProject(targetMount);
    }
  }, 30_000);
});

describe("picture fills pasted into another project", () => {
  let idb: MockIndexedDbEnvironment;
  beforeEach(() => {
    idb = new MockIndexedDbEnvironment();
    setClipboardShareEnvForTests({ indexedDB: idb.factory });
  });
  afterEach(() => setClipboardShareEnvForTests(null));

  const filled = (node: Node, sha: string): Node => ({
    ...node,
    surface: { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: sha, status: "ok" } }] },
  });

  /** A project with a layer filled by one picture and an instance of a component that holds another. */
  async function setup() {
    const [own, inside] = [makePng(80, 60), makePng(40, 30)];
    const [ownSha, insideSha] = [await sha256Hex(own), await sha256Hex(inside)];
    const root = makeNode("c-root", { kind: "frame", name: "Card", children: [parseId("c-fill")] });
    const component: Component = {
      id: parseId("comp-card"),
      name: "Card",
      root_node_id: parseId("c-root"),
      nodes: [root, filled(makeNode("c-fill", { name: "Art", parent_id: parseId("c-root") }), insideSha)],
      overrides_whitelist: [],
    };
    const source = makeDocument(
      [makePage("page-src", [filled(makeNode("tile", { name: "Tile" }), ownSha), makeNode("use", { kind: "instance", name: "Use", component_ref: parseId("comp-card") })], ["tile", "use"])],
      { docId: "doc-src", projectId: "proj-src", title: "Source", components: [component] },
    );
    const repo = makeRepo();
    const a = await repo.createProject({
      title: "Source",
      projectId: "proj-src",
      documentId: "doc-src",
      initialDocument: source,
      initialAssets: [{ bytes: own, sha256: ownSha, mimeType: "image/png" }, { bytes: inside, sha256: insideSha, mimeType: "image/png" }],
    });
    const b = await repo.createProject({
      title: "Target",
      projectId: "proj-dst",
      documentId: "doc-dst",
      initialDocument: makeDocument([makePage("page-dst", [], [])], { docId: "doc-dst", projectId: "proj-dst", title: "Target" }),
    });
    if (!a.ok || !b.ok) throw new Error("the projects were not made");
    return { repo, hashes: [ownSha, insideSha].sort() };
  }

  async function copyBoth(repo: IndexedDbCheckpointRepository): Promise<void> {
    const mounted = await mountProject(repo, "proj-src");
    try {
      await selectLayer(/Tile, /i);
      fireEvent.click(screen.getByRole("treeitem", { name: /Use, /i }), { ctrlKey: true });
      fireEvent.keyDown(window, { key: "c", ctrlKey: true });
      await screen.findByText(/Skopiowano|schowek/i);
    } finally {
      unmountProject(mounted);
    }
  }

  /** The target as it opens again: its layers, its component and the files it holds, packed as a project file. */
  async function reopened(repo: IndexedDbCheckpointRepository): Promise<string[]> {
    const opened = await repo.open("proj-dst");
    const listed = await repo.listProjectAssets("proj-dst");
    if (!opened.ok || !listed.ok) throw new Error("the target does not open");
    const document = opened.value.document;
    expect(document.manifest.pages[0]!.nodes.map((node) => node.name).sort()).toEqual(["Tile", "Use"]);
    expect(document.components.map((entry) => entry.name)).toEqual(["Card"]);
    const assets = Object.fromEntries(listed.value.assets.map((asset) => [asset.sha256, asset.bytes]));
    const manifest = Object.fromEntries(
      listed.value.assets.map((asset) => [asset.sha256, { sha256: asset.sha256, mime_type: asset.mimeType, byte_size: asset.byteSize, dimensions: { width: asset.width ?? 0, height: asset.height ?? 0 } }]),
    );
    const packed = await packArchive({ document, assets, manifest: { assets: manifest } });
    expect(packed.ok ? [] : packed.errors).toEqual([]);
    return Object.keys(assets).sort();
  }

  async function paste(repo: IndexedDbCheckpointRepository): Promise<void> {
    const mounted = await mountProject(repo, "proj-dst");
    try {
      await runPaletteCommand("Wklej");
      await waitFor(() => expect(mounted.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(2));
      await waitFor(async () => {
        const saved = await repo.open("proj-dst");
        expect(saved.ok && saved.value.document.manifest.pages[0]!.nodes).toHaveLength(2);
      });
    } finally {
      unmountProject(mounted);
    }
  }

  it("says which layers came without their picture when the files cannot be had", async () => {
    const { repo } = await setup();
    let osText = "";
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn((text: string) => Promise.resolve(void (osText = text))), readText: vi.fn(() => Promise.resolve(osText)) },
      configurable: true,
    });
    await copyBoth(repo);
    // Another browser: it has the text of the copy and none of the files.
    resetSessionClipboardForTests();
    setClipboardShareEnvForTests({ indexedDB: new MockIndexedDbEnvironment().factory });
    const mounted = await mountProject(repo, "proj-dst");
    try {
      await runPaletteCommand("Wklej");
      expect(await screen.findByText("Wklejono ze schowka. Nie skopiowano obrazów warstw Art, Tile: brakuje ich plików.")).toBeInTheDocument();
      expect(mounted.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(2);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("brings the files along within one window", async () => {
    const { repo, hashes } = await setup();
    denySystemClipboard();
    await copyBoth(repo);
    await paste(repo);
    expect(await reopened(repo)).toEqual(hashes);
  }, 30_000);

  it("brings the files along from another tab", async () => {
    const { repo, hashes } = await setup();
    let osText = "";
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn((text: string) => Promise.resolve(void (osText = text))), readText: vi.fn(() => Promise.resolve(osText)) },
      configurable: true,
    });
    await copyBoth(repo);
    await waitFor(() => expect(idb.readRawStoreKeys(CLIPBOARD_SHARE_DB, "assets")).toHaveLength(2));
    resetSessionClipboardForTests();
    await paste(repo);
    expect(await reopened(repo)).toEqual(hashes);
  });
});

describe("V5-F11 paste into place", () => {
  /** Frames `One`, `Two` and `Three`; `Badge` lies in the first, `Old` in the second. */
  const mountFrames = async (key: string, components: (page: Page) => Component[] = () => []) => {
    const frame = (id: string, name: string, x: number, child?: string) =>
      makeNode(id, { kind: "frame", name, children: child ? [parseId(child)] : [], geometry: { x, y: 0, width: 200, height: 200, rotation: 0 } });
    const page = makePage("page-1", [
      frame("one", "One", 0, "badge"),
      frame("two", "Two", 300, "old"),
      frame("three", "Three", 600),
      makeNode("badge", { name: "Badge", parent_id: parseId("one"), geometry: { x: 12, y: 16, width: 40, height: 20, rotation: 0 } }),
      makeNode("old", { name: "Old", parent_id: parseId("two"), geometry: { x: 50, y: 60, width: 90, height: 90, rotation: 0 } }),
    ], ["one", "two", "three"]);
    const doc = makeDocument([page], { docId: `doc-${key}`, projectId: `proj-${key}`, components: components(page) });
    const repo = makeRepo();
    const created = await repo.createProject({ title: key, projectId: `proj-${key}`, documentId: `doc-${key}`, initialDocument: doc });
    if (!created.ok) throw new Error(created.error.message);
    denySystemClipboard();
    const mounted = await mountProject(repo, `proj-${key}`);
    const nodes = () => mounted.commands.getDocument().manifest.pages[0]!.nodes;
    const inside = (id: string) => nodes().filter((node) => node.parent_id?.value === id).map((node) => [node.name, node.geometry.x, node.geometry.y]);
    selectLayer(/^Badge,/);
    fireEvent.keyDown(window, { key: "c", ctrlKey: true });
    await screen.findByText(/Kopia pozostała w schowku tej sesji/);
    return { mounted, nodes, inside };
  };

  it("puts a copy into each of several chosen frames, at the same place, in one step", async () => {
    const { mounted, inside } = await mountFrames("into");
    try {
      selectLayer(/^Two,/);
      fireEvent.click(screen.getByRole("treeitem", { name: /^Three,/ }), { ctrlKey: true });
      await runPaletteCommand("Wklej");
      expect(await screen.findByText("Wklejono do 2 ramek.")).toBeInTheDocument();
      expect(inside("two")).toEqual([["Old", 50, 60], ["Badge", 12, 16]]);
      expect(inside("three")).toEqual([["Badge", 12, 16]]);
      expect(mounted.commands.getRevision()).toBe(2);
      mounted.commands.undo();
      expect([inside("two").length, inside("three").length]).toEqual([1, 0]);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("replaces the chosen layer and says what went", async () => {
    const { mounted, inside } = await mountFrames("replace");
    try {
      selectLayer(/^Old,/);
      await runPaletteCommand("Wklej w miejsce zaznaczonych");
      expect(await screen.findByText("Zastąpiono: 1 warstwa.")).toBeInTheDocument();
      expect(inside("two")).toEqual([["Badge", 50, 60]]);
      mounted.commands.undo();
      expect(inside("two")).toEqual([["Old", 50, 60]]);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("asks before it replaces what a component is made from", async () => {
    const { mounted, inside } = await mountFrames("source", (page) => {
      const old = page.nodes.find((node) => node.id.value === "old")!;
      return [{ id: parseId("cmp"), name: "Card", root_node_id: parseId(componentLayerId("cmp", "old")), nodes: componentLayersFrom("cmp", page, old), overrides_whitelist: [] }];
    });
    try {
      selectLayer(/^Old,/);
      await runPaletteCommand("Wklej w miejsce zaznaczonych");
      expect(await screen.findByText("Card powstał z tej warstwy. Instancje: 0.")).toBeInTheDocument();
      expect(mounted.commands.getRevision()).toBe(1);
      fireEvent.click(screen.getByRole("button", { name: "Zastąp" }));
      await waitFor(() => expect(inside("two")).toEqual([["Badge", 50, 60]]));
      expect(mounted.commands.getDocument().components[0]!.nodes).toHaveLength(1);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);

  it("does not write copied layers it cannot read into a text layer", async () => {
    const { mounted, nodes } = await mountFrames("unreadable");
    try {
      resetSessionClipboardForTests();
      dispatchPasteEvent(makeClipboardData([{ kind: "string", type: "text/plain", text: JSON.stringify({ kind: "layouthero.clipboard", format_version: 999 }) }]));
      expect(await screen.findByText(/^Nie wklejono skopiowanych warstw/)).toBeInTheDocument();
      expect(mounted.commands.getRevision()).toBe(1);
      expect(nodes()).toHaveLength(5);
    } finally {
      unmountProject(mounted);
    }
  }, 30_000);
});

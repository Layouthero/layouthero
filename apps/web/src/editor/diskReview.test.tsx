/**
 * Review of 0.4.3 disk files: each test states the behaviour a person should get; a red test proves a fault.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { DocumentStore, createOwnerActor, parseId, unpackArchiveBytes, type Node, type Operation } from "@layouthero/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditorSession } from "./useEditorSession.ts";
import { buildLhprojBytes } from "./lhprojDownload.ts";
import { StorageError, createCheckpointRepository, createProjectSession } from "../storage/index.ts";
import {
  DISK_FILES_DB_NAME,
  deleteDiskConnection,
  loadDiskConnection,
  overwriteDiskFile,
  sha256Hex,
  type DiskFileHandle,
} from "../storage/diskFile.ts";
import { HOST_OBJECT, MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";

/** One file on the computer; two handles picked at different times point to it. */
class Entry {
  bytes: Uint8Array | null;
  writes = 0;
  constructor(readonly name = "landing.lhproj", initial: Uint8Array | null = null) {
    this.bytes = initial;
  }
}

class TestHandle implements DiskFileHandle {
  readonly [HOST_OBJECT] = true;
  readonly kind = "file";
  permission: PermissionState;
  requestResult: PermissionState = "granted";
  /** The browser refuses reads while readwrite permission is not granted (a stored handle after a restart). */
  readNeedsPermission = false;
  writeFault: string | null = null;
  gone = false;
  /** A write waits here before it replaces the file. */
  hold: Promise<void> | null = null;
  asked = vi.fn();
  constructor(readonly entry: Entry, permission: PermissionState = "granted") {
    this.permission = permission;
  }
  get name(): string {
    return this.entry.name;
  }
  async getFile(): Promise<File> {
    if (this.readNeedsPermission && this.permission !== "granted") {
      throw new DOMException("read permission is not granted", "NotAllowedError");
    }
    if (this.gone || this.entry.bytes === null) throw new DOMException("gone", "NotFoundError");
    return new File([this.entry.bytes as BlobPart], this.entry.name);
  }
  async createWritable() {
    if (this.gone) throw new DOMException("gone", "NotFoundError");
    let pending: Uint8Array | null = null;
    const entry = this.entry;
    return {
      write: async (data: Uint8Array) => {
        if (this.writeFault) throw new DOMException("fault", this.writeFault);
        pending = new Uint8Array(data);
      },
      close: async () => {
        await this.hold;
        entry.bytes = pending;
        entry.writes += 1;
      },
      abort: async () => {
        pending = null;
      },
    };
  }
  async queryPermission() {
    return this.permission;
  }
  requestPermission() {
    this.asked();
    if (this.permission !== "granted") this.permission = this.requestResult;
    return Promise.resolve(this.permission);
  }
  async isSameEntry(other: DiskFileHandle) {
    return other instanceof TestHandle && other.entry === this.entry;
  }
}

const rect = (id: string): Node => ({
  id: parseId(id),
  kind: "rect",
  name: id,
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
});

let env: MockIndexedDbEnvironment;
let entry: Entry;
let handle: TestHandle;
let picker: TestHandle;
const showOpen = vi.fn(async () => [picker]);
/** As Chrome: a file picked in the save window is empty by the time the page gets it. */
const showSave = vi.fn(async (_options?: unknown) => {
  if (picker.entry.bytes) picker.entry.bytes = new Uint8Array(0);
  return picker;
});
let bus: ReturnType<typeof createMockBroadcastChannelBus>;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("layouthero:locale-v1", "en");
  resetLocaleCacheForTests();
  env = new MockIndexedDbEnvironment();
  bus = createMockBroadcastChannelBus();
  entry = new Entry("landing.lhproj");
  handle = new TestHandle(entry);
  picker = handle;
  showOpen.mockClear();
  showSave.mockClear();
  vi.stubGlobal("indexedDB", env.factory);
  vi.stubGlobal("showOpenFilePicker", showOpen);
  vi.stubGlobal("showSaveFilePicker", showSave);
});
afterEach(() => vi.unstubAllGlobals());

const repository = () =>
  createCheckpointRepository({ indexedDB: env.factory, dbName: "disk-hook", tabId: "tab-a", broadcastChannelFactory: bus });

async function project(title = "Landing") {
  const repo = repository();
  const created = await repo.createProject({ title });
  if (!created.ok) throw new Error(created.error.message);
  return { repo, loaded: created.value, projectId: created.value.projectId };
}

async function openEditor(projectId: string, repo = repository()) {
  const loaded = await repo.open(projectId);
  if (!loaded.ok) throw new Error(loaded.error.message);
  const session = createProjectSession({ repository: repo, projectId, initialProject: loaded.value, autosaveDebounceMs: null });
  const store = new DocumentStore({ document: loaded.value.document, history: loaded.value.history ?? undefined, defaultActor: createOwnerActor("local-owner") });
  const hook = renderHook(() => useEditorSession(store, session, () => {}));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return { repo, session, store, hook, editor: () => hook.result.current, projectId };
}
type Editor = Awaited<ReturnType<typeof openEditor>>;

async function newEditor(title?: string) {
  const { repo, projectId } = await project(title);
  return openEditor(projectId, repo);
}

function edit(editor: Editor, id: string) {
  act(() => {
    const operations: Operation[] = [{ kind: "CreateNode", node: rect(id) }];
    const result = editor.editor().apply({ expected_revision: editor.store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
  });
}

async function saveAs(editor: Editor) {
  act(() => editor.editor().saveAs());
  await waitFor(() => expect(editor.editor().diskState.kind).toBe("saved"));
}

async function editAndAutosave(editor: Editor, id: string) {
  edit(editor, id);
  await act(async () => {
    await editor.session.save();
  });
}

const layersOf = (editor: Editor) =>
  editor.store.getSnapshot().manifest.pages.flatMap((page) => page.nodes.map((node) => node.name));

async function layersIn(bytes: Uint8Array): Promise<string[]> {
  const imported = await repository().importProjectArchive({ bytes });
  if (!imported.ok) throw new Error(imported.error.message);
  return imported.value.document.manifest.pages.flatMap((page) => page.nodes.map((node) => node.name));
}

async function archiveOf(title: string, layer: string): Promise<Uint8Array> {
  const editor = await newEditor(title);
  edit(editor, layer);
  const built = await buildLhprojBytes({ commands: editor.store, session: editor.session });
  editor.hook.unmount();
  return built!.bytes;
}

async function reload(editor: Editor) {
  editor.hook.unmount();
  return openEditor(editor.projectId, editor.repo);
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 200)));

const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

describe("1. Save as to the connected file after it changed outside", () => {
  it("writes the project the person chose to save there instead of failing with Try again", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    entry.bytes = await archiveOf("Changed", "changed-outside");
    picker = handle;
    act(() => editor.editor().dismissNotice?.());
    act(() => editor.editor().saveAs());
    await waitFor(() => expect(editor.editor().noticeLevel).not.toBe("info"));
    expect(editor.editor().notice).not.toMatch(/Try again, or choose “Save as…”/);
    expect(await layersIn(entry.bytes!)).toEqual(["one"]);
  });
});

describe("2. A slow save and Save as to another file", () => {
  it("keeps the connection on the file the person chose last", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    await editAndAutosave(editor, "two");
    let release!: () => void;
    const listAssets = editor.session.listAssets.bind(editor.session);
    const spy = vi.spyOn(editor.session, "listAssets").mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return listAssets();
    });
    act(() => editor.editor().save());
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    const copyEntry = new Entry("copy.lhproj");
    picker = new TestHandle(copyEntry);
    act(() => editor.editor().saveAs());
    // Corrected: all writes go through one chain, so "Save as…" waits for the older save instead of passing it.
    await settle();
    expect(copyEntry.writes).toBe(0);
    await act(async () => release());
    await waitFor(() => expect(copyEntry.writes).toBe(1));
    await settle();
    expect((await loadDiskConnection(editor.projectId))?.fileName).toBe("copy.lhproj");
    expect(editor.editor().diskState).toEqual({ kind: "saved", fileName: "copy.lhproj" });
  });
});

describe("3. A picture added to the project after the last write", () => {
  it("leaves the file behind instead of still saying saved", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    const put = await act(async () => editor.session.putAsset({ bytes: PNG, mimeType: "image/png" }));
    expect(put.ok).toBe(true);
    const inFile = await unpackArchiveBytes(entry.bytes!);
    expect(Object.keys(inFile.archive!.assets)).toHaveLength(0);
    await settle();
    expect(editor.editor().diskState.kind).toBe("notWritten");
  });
});

describe("4. Open the disk version when the file changes behind the open question", () => {
  it("asks about the new version instead of replacing the browser with one the person never saw", async () => {
    const editor = await newEditor("Mine");
    await saveAs(editor);
    edit(editor, "from-browser");
    entry.bytes = await archiveOf("Theirs", "from-disk");
    act(() => editor.editor().save());
    await waitFor(() => expect(editor.editor().diskConflict).not.toBeNull());
    entry.bytes = await archiveOf("Third", "third-layer");
    act(() => editor.editor().resolveDiskConflict("openDisk"));
    await settle();
    expect(editor.editor().diskConflictSides?.file?.title).toBe("Third");
    expect(layersOf(editor)).toEqual(["from-browser"]);
  });
});

describe("5. The changed-on-disk question and a stored handle waiting for permission", () => {
  /** After a browser restart the stored handle waits for permission, and A sync folder changed the file. */
  async function restartedAndChanged() {
    const editor = await newEditor();
    edit(editor, "mine");
    await saveAs(editor);
    handle.permission = "prompt";
    handle.readNeedsPermission = true;
    entry.bytes = await archiveOf("Changed", "changed-outside");
    // The picker gives a fresh handle to the same file, with permission to read it (useDiskFile.ts says it may be read).
    picker = new TestHandle(entry, "granted");
    act(() => editor.editor().openFile());
    await waitFor(() => expect(editor.editor().diskConflict).not.toBeNull());
    return editor;
  }

  it("shows what the picked file holds, not that it cannot be read", async () => {
    const editor = await restartedAndChanged();
    expect(editor.editor().diskConflictSides?.file?.title).toBe("Changed");
  });

  it("writes on the first press of Keep mine", async () => {
    const editor = await restartedAndChanged();
    act(() => editor.editor().resolveDiskConflict("keepMine"));
    await settle();
    expect(editor.editor().diskConflict).toBeNull();
    expect(await layersIn(entry.bytes!)).toEqual(["mine"]);
  });
});

describe("6. Open file… when the connections database refuses a write", () => {
  it("says the project is open but not connected, not that the file was not written", async () => {
    env.faultInjector = (ctx) => (ctx.dbName === DISK_FILES_DB_NAME && ctx.operation === "put" ? new DOMException("refused", "UnknownError") : null);
    const editor = await newEditor("Here");
    entry.bytes = await archiveOf("From disk", "from-disk");
    picker = handle;
    act(() => editor.editor().openFile());
    await waitFor(() => expect(editor.editor().noticeLevel).toBe("error"));
    expect(editor.editor().diskOpenedProjectId).toBeTruthy();
    expect(editor.editor().notice).not.toMatch(/was not written|Try again, or choose “Save as…”/);
  });

  // The page goes to the new project at once, and its editor is a new one: the words have to be said there.
  it("is said by the editor of the project that opened", async () => {
    env.faultInjector = (ctx) => (ctx.dbName === DISK_FILES_DB_NAME && ctx.operation === "put" ? new DOMException("refused", "UnknownError") : null);
    const editor = await newEditor("Here");
    entry.bytes = await archiveOf("From disk", "from-disk");
    picker = handle;
    act(() => editor.editor().openFile());
    await waitFor(() => expect(editor.editor().diskOpenedProjectId).toBeTruthy());
    const opened = editor.editor().diskOpenedProjectId!;
    editor.hook.unmount();
    const there = await openEditor(opened, editor.repo);
    expect(there.editor().notice).toBe("landing.lhproj is open, but this browser could not remember the connection. You may have to choose “Save as…” and pick the file again.");
    expect(there.editor().noticeLevel).toBe("error");
  });
});

describe("7. A failed bookkeeping write after the file was written", () => {
  it("does not say not written to the file after a reload", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    edit(editor, "two");
    env.faultInjector = (ctx) => (ctx.dbName === DISK_FILES_DB_NAME && ctx.operation === "put" ? new DOMException("refused", "UnknownError") : null);
    act(() => editor.editor().save());
    await waitFor(() => expect(entry.writes).toBe(2));
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("saved"));
    await settle();
    expect(editor.editor().notice).toMatch(/^landing\.lhproj is written, but this browser could not remember/);
    env.faultInjector = null;
    const second = await reload(editor);
    await settle();
    expect(layersOf(second)).toEqual(["one", "two"]);
    expect(second.editor().diskState.kind).toBe("saved");
    // No question about its own bytes at the next save either.
    edit(second, "three");
    act(() => second.editor().save());
    await waitFor(() => expect(entry.writes).toBe(3));
    expect(second.editor().diskConflict).toBeNull();
  });

  // Corrected: a browser that refuses to store the connection cannot remember it. What is right is to say so, in
  // plain words, and not to claim a connection after the reload.
  it("Save as with refused bookkeeping says that the file is written and will not be remembered", async () => {
    env.faultInjector = (ctx) => (ctx.dbName === DISK_FILES_DB_NAME && ctx.operation === "put" ? new DOMException("refused", "UnknownError") : null);
    const editor = await newEditor();
    edit(editor, "one");
    const copyEntry = new Entry("copy.lhproj");
    picker = new TestHandle(copyEntry);
    act(() => editor.editor().saveAs());
    await waitFor(() => expect(editor.editor().notice).toBe("copy.lhproj is written, but this browser could not remember the connection. After a reload you may have to choose “Save as…” and pick the file again."));
    expect(editor.editor().noticeLevel).toBe("error");
    expect(editor.editor().diskState).toEqual({ kind: "saved", fileName: "copy.lhproj" });
    expect(await layersIn(copyEntry.bytes!)).toEqual(["one"]);
    env.faultInjector = null;
    const second = await reload(editor);
    await settle();
    expect(second.editor().diskState).toEqual({ kind: "unconnected" });
    expect(second.editor().diskConflict).toBeNull();
  });
});

describe("8. Bytes of an abandoned write after a disk version was opened", () => {
  it("do not make the bar say saved when the file holds another version", async () => {
    const editor = await newEditor("Mine");
    edit(editor, "one");
    await saveAs(editor);
    edit(editor, "two");
    await act(async () => {
      await editor.session.save();
    });
    const twoBytes = (await buildLhprojBytes({ commands: editor.store, session: editor.session }))!.bytes;
    handle.writeFault = "QuotaExceededError";
    act(() => editor.editor().save());
    await waitFor(() => expect(editor.editor().noticeLevel).toBe("error"));
    handle.writeFault = null;
    const second = await reload(editor);
    await settle();
    const stored = (await loadDiskConnection(second.projectId))!;
    expect(stored.pendingHash).toBe(await sha256Hex(twoBytes));
    // Another program changed the file; Save asks, and Open the disk version takes what is in it.
    entry.bytes = await archiveOf("Third", "third-layer");
    act(() => second.editor().save());
    await waitFor(() => expect(second.editor().diskConflict).not.toBeNull());
    act(() => second.editor().resolveDiskConflict("openDisk"));
    await waitFor(() => expect(second.editor().diskState.kind).toBe("saved"));
    // A sync folder puts the bytes of the abandoned write back into the file.
    entry.bytes = twoBytes;
    act(() => void window.dispatchEvent(new Event("focus")));
    await settle();
    await expect(layersIn(entry.bytes!)).resolves.toEqual(["one", "two"]);
    expect(second.editor().diskState.kind).toBe("notWritten");
  });
});

describe("9. Another tab writes exactly what this tab shows", () => {
  it("ends as saved instead of staying not written", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    const savedBytes = entry.bytes!;
    const document = editor.store.getSnapshot();
    const stamp = `${document.manifest.revision}|${document.manifest.updated_at}|0`;
    entry.bytes = new TextEncoder().encode("changed outside");
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("notWritten"));
    const connection = (await loadDiskConnection(editor.projectId))!;
    await act(async () => {
      const written = await overwriteDiskFile(connection, savedBytes, {
        writerId: "tab-b",
        documentRevision: document.manifest.revision,
        stamp,
      });
      expect(written.ok).toBe(true);
    });
    await settle();
    expect(editor.editor().diskState.kind).toBe("saved");
  });
});

describe("10. A handle in the database that cannot be read", () => {
  it("says what happened when Allow is pressed instead of doing nothing", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    handle.queryPermission = async () => {
      throw new DOMException("handle is gone", "NotFoundError");
    };
    handle.requestPermission = async () => {
      throw new DOMException("handle is gone", "NotFoundError");
    };
    const second = await reload(editor);
    await waitFor(() => expect(second.editor().diskState.kind).toBe("notConnected"));
    act(() => second.editor().allowDiskFile());
    await settle();
    expect(second.editor().notice).not.toBeNull();
  });
});

// ---- The reviewer's suspicions and two faults of the same family, each with its own proof. ----

/** A connected project whose file somebody else changed, opened from a second project of the same browser. */
async function connectedElsewhereAndChanged() {
  const first = await newEditor("Spring page");
  edit(first, "spring");
  await saveAs(first);
  const asLeft = entry.bytes!;
  first.hook.unmount();
  entry.bytes = await archiveOf("Changed", "changed-outside");
  const { projectId } = await project("Autumn page");
  const here = await openEditor(projectId, first.repo);
  act(() => here.editor().openFile());
  await waitFor(() => expect(here.editor().diskOpenedProjectId).toBe(first.projectId));
  here.hook.unmount();
  return { first, asLeft };
}

async function trash(repo: ReturnType<typeof repository>, projectId: string) {
  const list = await repo.listProjects();
  const revision = list.ok ? list.value.find((each) => each.projectId === projectId)!.revision : 0;
  const moved = await repo.moveProjectToTrash({ projectId, expectedRevision: revision });
  expect(moved.ok).toBe(true);
}

describe("suspicions", () => {
  it("says that nothing was written when the browser refuses the lock of the file", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    edit(editor, "two");
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: () => Promise.reject(new DOMException("refused", "SecurityError")) },
    });
    try {
      act(() => editor.editor().save());
      await waitFor(() => expect(editor.editor().notice).toBe("landing.lhproj was not written. Try again, or choose “Save as…”."));
    } finally {
      Reflect.deleteProperty(navigator, "locks");
    }
  });

  it("does not ask when the file was put back before its project opened", async () => {
    const { first, asLeft } = await connectedElsewhereAndChanged();
    entry.bytes = asLeft;
    const there = await reload(first);
    await settle();
    expect(there.editor().diskConflict).toBeNull();
    expect(there.editor().diskState.kind).toBe("saved");
  });

  it("leaves one project with the file when another took it from the trash", async () => {
    const first = await newEditor("Spring page");
    edit(first, "spring");
    await saveAs(first);
    first.hook.unmount();
    await trash(first.repo, first.projectId);
    const { projectId } = await project("Autumn page");
    const second = await openEditor(projectId, first.repo);
    await saveAs(second);
    expect(await loadDiskConnection(first.projectId)).toBeNull();
    expect((await loadDiskConnection(projectId))?.fileName).toBe("landing.lhproj");
  });

  it("moves the bar when the permission is taken away while the tab is open", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    handle.permission = "prompt";
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("notConnected"));
  });

  it("says that the project was deleted in another tab, and writes nothing", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    const writes = entry.writes;
    const other = createCheckpointRepository({ indexedDB: env.factory, dbName: "disk-hook", tabId: "tab-b", broadcastChannelFactory: bus });
    await act(async () => {
      await trash(other, editor.projectId);
      await deleteDiskConnection(editor.projectId);
    });
    await settle();
    act(() => editor.editor().save());
    await waitFor(() => expect(editor.editor().notice).toBe("This project was deleted in another tab, so landing.lhproj was not written."));
    expect(entry.writes).toBe(writes);
  });

  it("Save as after a failed save in the browser writes the file and says the browser did not keep it", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    edit(editor, "two");
    vi.spyOn(editor.session, "save").mockResolvedValue({ ok: false, error: new StorageError("QUOTA_EXCEEDED", "full") });
    picker = new TestHandle(new Entry("copy.lhproj"));
    act(() => editor.editor().saveAs());
    await waitFor(() => expect(editor.editor().notice).toBe("Saved to copy.lhproj, but this browser could not save the project."));
    expect(editor.editor().noticeLevel).toBe("error");
    expect(await layersIn(picker.entry.bytes!)).toEqual(["one", "two"]);
  });

  it("undo after Open the disk version marks the file as not written", async () => {
    const editor = await newEditor("Mine");
    await saveAs(editor);
    edit(editor, "from-browser");
    entry.bytes = await archiveOf("Theirs", "from-disk");
    act(() => editor.editor().save());
    await waitFor(() => expect(editor.editor().diskConflict).not.toBeNull());
    act(() => editor.editor().resolveDiskConflict("openDisk"));
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("saved"));
    act(() => void editor.editor().undo());
    await settle();
    expect(layersOf(editor)).toEqual(["from-browser"]);
    expect(editor.editor().diskState.kind).toBe("notWritten");
  });

  it("a plan changed in this tab leaves the file behind", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    await act(async () => {
      expect((await editor.session.saveBrief({ schema: "lh-brief-v1", goal: "new" })).ok).toBe(true);
    });
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("notWritten"));
  });

  it("Keep mine writes in one press when the question could not read the file and the press gave the permission", async () => {
    const editor = await newEditor();
    edit(editor, "mine");
    await saveAs(editor);
    handle.permission = "prompt";
    handle.readNeedsPermission = true;
    entry.bytes = await archiveOf("Changed", "changed-outside");
    picker = new TestHandle(entry, "prompt");
    picker.readNeedsPermission = true;
    act(() => editor.editor().openFile());
    await waitFor(() => expect(editor.editor().diskConflict).not.toBeNull());
    expect(editor.editor().diskConflictSides).toMatchObject({ file: null, read: false });
    act(() => editor.editor().resolveDiskConflict("keepMine"));
    await waitFor(() => expect(editor.editor().diskConflict).toBeNull());
    expect(await layersIn(entry.bytes!)).toEqual(["mine"]);
  });
});

describe("the rules hold between two steps too", () => {
  it("a Mod+S waiting behind Save as writes to the newly picked file", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    const copyEntry = new Entry("copy.lhproj");
    picker = new TestHandle(copyEntry);
    let release!: () => void;
    (picker as TestHandle).hold = new Promise((resolve) => (release = resolve));
    act(() => editor.editor().saveAs());
    await settle();
    await editAndAutosave(editor, "two");
    act(() => editor.editor().save());
    await settle();
    await act(async () => release());
    await waitFor(() => expect(copyEntry.writes).toBe(2));
    expect(entry.writes).toBe(1);
    expect(await layersIn(copyEntry.bytes!)).toEqual(["one", "two"]);
  });

  it("a change after the pick of Save as is asked about, not overwritten", async () => {
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    const theirs = await archiveOf("Changed", "changed-outside");
    const late = await archiveOf("Later", "later-layer");
    entry.bytes = theirs;
    const listAssets = editor.session.listAssets.bind(editor.session);
    vi.spyOn(editor.session, "listAssets").mockImplementationOnce(async () => {
      entry.bytes = late;
      return listAssets();
    });
    act(() => editor.editor().saveAs());
    await waitFor(() => expect(editor.editor().diskConflict).not.toBeNull());
    expect(entry.bytes).toBe(late);
    expect(editor.editor().diskConflictSides?.file?.title).toBe("Later");
  });
});

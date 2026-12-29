/**
 * The disk file in the editor: the real editor session, document store and project storage (on the stand-in
 * database), with a stand-in for the two pickers and for the handle of a file that keeps its bytes in memory.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { DocumentStore, createOwnerActor, parseId, sha256Hex, unpackArchiveBytes, type Node, type Operation } from "@layouthero/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditorSession } from "./useEditorSession.ts";
import { useProjects } from "../hooks/useProjects.ts";
import { buildLhprojBytes } from "./lhprojDownload.ts";
import { StorageError, createCheckpointRepository, createProjectSession } from "../storage/index.ts";
import { loadDiskConnection, overwriteDiskFile, type DiskFileHandle } from "../storage/diskFile.ts";
import { HOST_OBJECT, MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";

class StandInHandle implements DiskFileHandle {
  readonly [HOST_OBJECT] = true;
  readonly kind = "file";
  bytes: Uint8Array | null;
  permission: PermissionState = "granted";
  requestResult: PermissionState = "granted";
  writeFault: string | null = null;
  gone = false;
  writes = 0;
  /** A write waits here before it replaces the file. */
  hold: Promise<void> | null = null;
  asked = vi.fn();
  constructor(readonly name = "a.lhproj", initial: Uint8Array | null = null) {
    this.bytes = initial;
  }
  async getFile(): Promise<File> {
    if (this.gone) throw new DOMException("gone", "NotFoundError");
    return new File([(this.bytes ?? new Uint8Array()) as BlobPart], this.name);
  }
  async createWritable() {
    if (this.gone) throw new DOMException("gone", "NotFoundError");
    let pending: Uint8Array | null = null;
    return {
      write: async (data: Uint8Array) => {
        if (this.writeFault) throw new DOMException("fault", this.writeFault);
        pending = new Uint8Array(data);
      },
      close: async () => {
        await this.hold;
        this.bytes = pending;
        this.writes += 1;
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
    return other === this;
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
let picker: StandInHandle;
const showOpen = vi.fn(async () => [picker]);
/** As Chrome: a file picked in the save window is empty by the time the page gets it. */
const showSave = vi.fn(async (_options?: unknown) => {
  if (picker.bytes) picker.bytes = new Uint8Array(0);
  return picker;
});
let bus: ReturnType<typeof createMockBroadcastChannelBus>;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("layouthero:locale-v1", "en");
  resetLocaleCacheForTests();
  env = new MockIndexedDbEnvironment();
  bus = createMockBroadcastChannelBus();
  picker = new StandInHandle("landing.lhproj");
  showOpen.mockClear();
  showSave.mockClear();
  vi.stubGlobal("indexedDB", env.factory);
  vi.stubGlobal("showOpenFilePicker", showOpen);
  vi.stubGlobal("showSaveFilePicker", showSave);
});
afterEach(() => vi.unstubAllGlobals());

const repository = () =>
  createCheckpointRepository({ indexedDB: env.factory, dbName: "disk-hook", tabId: "tab-a", broadcastChannelFactory: bus });

async function project(title = "Landing", repo = repository()) {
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

/** The layers of the project in a file's bytes, read with the app's own import. */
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

describe("Open file…", () => {
  it("opens a file that no project has yet and connects the new project to it", async () => {
    const editor = await newEditor("Here");
    picker.bytes = await archiveOf("From disk", "from-disk");
    act(() => editor.editor().openFile());
    await waitFor(() => expect(editor.editor().diskOpenedProjectId).toBeTruthy());
    const opened = editor.editor().diskOpenedProjectId!;
    expect(opened).not.toBe(editor.projectId);
    expect((await loadDiskConnection(opened))?.fileName).toBe("landing.lhproj");
  });
});

/** A change that reaches the browser storage but not the file, as autosave leaves it. */
async function editAndAutosave(editor: Editor, id: string) {
  edit(editor, id);
  await act(async () => {
    await editor.session.save();
  });
}

/** The tab is loaded again: the same project, a new editor, the handle from the database. */
async function reload(editor: Editor) {
  editor.hook.unmount();
  return openEditor(editor.projectId, editor.repo);
}

describe("saved means: this is what the file holds", () => {
  it("after a reload, a project changed since the last write is not saved", async () => {
    const first = await newEditor();
    await saveAs(first);
    await editAndAutosave(first, "later");
    const second = await reload(first);
    await waitFor(() => expect(second.editor().diskState.kind).not.toBe("unconnected"));
    await waitFor(() => expect(second.editor().diskState.kind).toBe("notWritten"));
  });

  it("after a reload, an unchanged project is still saved", async () => {
    const first = await newEditor();
    await saveAs(first);
    const second = await reload(first);
    await waitFor(() => expect(second.editor().diskState.kind).toBe("saved"));
  });

  it("Allow gives the permission, it does not say the file is saved", async () => {
    const first = await newEditor();
    await saveAs(first);
    await editAndAutosave(first, "later");
    picker.permission = "prompt";
    const second = await reload(first);
    await waitFor(() => expect(second.editor().diskState.kind).toBe("notConnected"));
    await act(async () => second.editor().allowDiskFile());
    await waitFor(() => expect(second.editor().diskState.kind).toBe("notWritten"));
  });

  it("an edit made while the file is written leaves the file behind", async () => {
    const editor = await newEditor();
    await saveAs(editor);
    let release!: () => void;
    picker.hold = new Promise((resolve) => (release = resolve));
    await editAndAutosave(editor, "first");
    act(() => editor.editor().save());
    await new Promise((resolve) => setTimeout(resolve, 50));
    await editAndAutosave(editor, "during");
    await act(async () => release());
    await waitFor(() => expect(picker.writes).toBe(2));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(await layersIn(picker.bytes!)).not.toContain("during");
    expect(editor.editor().diskState.kind).toBe("notWritten");
  });

  it("a file changed while the tab was closed is not shown as saved", async () => {
    const first = await newEditor();
    await saveAs(first);
    picker.bytes = new TextEncoder().encode("changed outside");
    const second = await reload(first);
    await waitFor(() => expect(second.editor().diskState.kind).toBe("notWritten"));
  });

  it("a changed plan leaves the file behind too", async () => {
    const first = await newEditor();
    await saveAs(first);
    const brief = await first.repo.putProjectBrief({ projectId: first.projectId, brief: { schema: "lh-brief-v1", goal: "new" } });
    expect(brief.ok).toBe(true);
    const second = await reload(first);
    await waitFor(() => expect(second.editor().diskState.kind).toBe("notWritten"));
  });

  it("a project just opened from a file is saved in it", async () => {
    const editor = await newEditor("Here");
    picker.bytes = await archiveOf("From disk", "from-disk");
    act(() => editor.editor().openFile());
    await waitFor(() => expect(editor.editor().diskOpenedProjectId).toBeTruthy());
    const opened = await openEditor(editor.editor().diskOpenedProjectId!, editor.repo);
    await waitFor(() => expect(opened.editor().diskState.kind).toBe("saved"));
  });
});

describe("Mod+S writes the file", () => {
  it("when it is pressed while the browser is still saving", async () => {
    const editor = await newEditor();
    await saveAs(editor);
    edit(editor, "while-saving");
    let saving!: Promise<unknown>;
    act(() => {
      saving = editor.session.save();
    });
    act(() => editor.editor().save());
    await act(async () => {
      await saving;
    });
    await waitFor(() => expect(picker.writes).toBe(2));
    expect(await layersIn(picker.bytes!)).toContain("while-saving");
  });
});

// The browser shows a picker or a permission question only shortly after a press: nothing may be awaited first.
describe("the press asks first, then the work is done", () => {
  it("Save as opens the picker at once, before anything is saved or built", async () => {
    const editor = await newEditor("Big project");
    edit(editor, "unsaved");
    act(() => {
      editor.editor().saveAs();
      expect(showSave).toHaveBeenCalledOnce();
    });
    expect(showSave.mock.calls[0]![0]).toMatchObject({ suggestedName: "Big-project.lhproj" });
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("saved"));
    expect(await layersIn(picker.bytes!)).toContain("unsaved");
  });

  it("Mod+S asks for the permission at once and writes when it is given", async () => {
    const first = await newEditor();
    await saveAs(first);
    picker.permission = "prompt";
    const editor = await reload(first);
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("notConnected"));
    edit(editor, "after-reload");
    picker.asked.mockClear();
    act(() => {
      editor.editor().save();
      expect(picker.asked).toHaveBeenCalledOnce();
    });
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("saved"));
    expect(await layersIn(picker.bytes!)).toContain("after-reload");
  });

  it("Mod+S without the permission says that the file was not written", async () => {
    const first = await newEditor();
    await saveAs(first);
    picker.permission = "prompt";
    picker.requestResult = "prompt";
    const editor = await reload(first);
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("notConnected"));
    const before = picker.bytes;
    edit(editor, "not-in-file");
    act(() => editor.editor().save());
    await waitFor(() => expect(editor.editor().notice).toBe("Saved in this browser, not written to landing.lhproj"));
    expect(picker.bytes).toBe(before);
    expect(editor.editor().diskState.kind).toBe("notConnected");
  });

  it("Keep mine asks for the permission at once", async () => {
    const editor = await newEditor();
    await saveAs(editor);
    picker.bytes = new TextEncoder().encode("changed outside");
    edit(editor, "mine");
    act(() => editor.editor().save());
    await waitFor(() => expect(editor.editor().diskConflict).not.toBeNull());
    picker.asked.mockClear();
    act(() => {
      editor.editor().resolveDiskConflict("keepMine");
      expect(picker.asked).toHaveBeenCalledOnce();
    });
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("saved"));
    expect(await layersIn(picker.bytes!)).toContain("mine");
  });
});

describe("no failure is silent", () => {
  async function connectedAndEdited() {
    const editor = await newEditor();
    await saveAs(editor);
    edit(editor, "new-layer");
    return editor;
  }
  const noticeOf = async (editor: Editor) => {
    await waitFor(() => expect(editor.editor().noticeLevel).toBe("error"));
    return editor.editor().notice;
  };

  it("says that the file was moved or deleted and how to go on", async () => {
    const editor = await connectedAndEdited();
    picker.gone = true;
    act(() => editor.editor().save());
    expect(await noticeOf(editor)).toBe("landing.lhproj was moved or deleted, so nothing was written. Choose “Save as…” to write a new file.");
    expect(editor.editor().diskState.kind).toBe("notWritten");
  });

  it("says that the disk is full", async () => {
    const editor = await connectedAndEdited();
    picker.writeFault = "QuotaExceededError";
    act(() => editor.editor().save());
    expect(await noticeOf(editor)).toBe("There is not enough space on the disk for landing.lhproj. Free some space, or choose “Save as…” and another disk.");
  });

  it("says that the write failed", async () => {
    const editor = await connectedAndEdited();
    picker.writeFault = "UnknownError";
    act(() => editor.editor().save());
    expect(await noticeOf(editor)).toBe("landing.lhproj was not written. Try again, or choose “Save as…”.");
  });

  it("says so in Polish too", async () => {
    localStorage.setItem("layouthero:locale-v1", "pl");
    resetLocaleCacheForTests();
    const editor = await connectedAndEdited();
    picker.writeFault = "UnknownError";
    act(() => editor.editor().save());
    expect(await noticeOf(editor)).toBe("Nie zapisano do landing.lhproj. Spróbuj ponownie albo wybierz „Zapisz jako…”.");
  });

  it("says that Keep mine did not write", async () => {
    const editor = await connectedAndEdited();
    picker.bytes = new TextEncoder().encode("changed outside");
    act(() => editor.editor().save());
    await waitFor(() => expect(editor.editor().diskConflict).not.toBeNull());
    picker.writeFault = "UnknownError";
    act(() => editor.editor().resolveDiskConflict("keepMine"));
    expect(await noticeOf(editor)).toContain("was not written");
    expect(new TextDecoder().decode(picker.bytes!)).toBe("changed outside");
    expect(editor.editor().diskConflict).toBeNull();
  });

  it("takes the file of another project and says that the other has none: the save window has emptied it already", async () => {
    const first = await newEditor("Spring page");
    await saveAs(first);
    const { projectId } = await project("Autumn page", first.repo);
    const second = await openEditor(projectId, first.repo);
    act(() => second.editor().saveAs());
    await waitFor(() => expect(second.editor().notice).toBe("Saved to landing.lhproj. The project “Spring page” no longer has a file."));
    expect(await layersIn(picker.bytes!)).toEqual([]);
    expect((await loadDiskConnection(projectId))?.fileName).toBe("landing.lhproj");
    expect(await loadDiskConnection(first.projectId)).toBeNull();
  });

  it("a Save as that fails leaves the project connected to the file it had", async () => {
    const editor = await connectedAndEdited();
    const old = picker;
    picker = new StandInHandle("copy.lhproj");
    picker.writeFault = "QuotaExceededError";
    act(() => editor.editor().saveAs());
    expect(await noticeOf(editor)).toContain("copy.lhproj");
    expect((await loadDiskConnection(editor.projectId))?.fileName).toBe(old.name);
  });

  it("Save as moves the connection to another file", async () => {
    const editor = await connectedAndEdited();
    picker = new StandInHandle("copy.lhproj", new TextEncoder().encode("something else"));
    act(() => editor.editor().saveAs());
    await waitFor(() => expect(editor.editor().notice).toBe("Saved to copy.lhproj"));
    expect((await loadDiskConnection(editor.projectId))?.fileName).toBe("copy.lhproj");
    expect(await layersIn(picker.bytes!)).toContain("new-layer");
  });

  it("says that the project could not be packed", async () => {
    const editor = await connectedAndEdited();
    vi.spyOn(editor.session, "listAssets").mockResolvedValue({ ok: false, error: new StorageError("CORRUPTED_DATA", "raw core words") });
    act(() => editor.editor().save());
    expect(await noticeOf(editor)).toBe("The project file could not be built, so nothing was written. Try again, or export the project from the export menu.");
  });

  it("says why a file was not opened, without the words of the core", async () => {
    const editor = await newEditor();
    picker.bytes = new TextEncoder().encode("not a project");
    act(() => editor.editor().openFile());
    const notice = await noticeOf(editor);
    expect(notice).toMatch(/^landing\.lhproj was not opened\. \S/);
    expect(notice).not.toMatch(/archive|zip|VALIDATION/);
    expect(editor.editor().diskOpenedProjectId).toBeNull();
  });
});

const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

describe("Open the disk version", () => {
  /** A connected project whose file was then written by somebody else, and the question on the screen. */
  async function asked(theirs: (other: Editor) => Promise<void> = async () => {}, instead?: Uint8Array) {
    const editor = await newEditor("Mine");
    await saveAs(editor);
    const other = await newEditor("Theirs");
    edit(other, "from-disk");
    await theirs(other);
    picker.bytes = instead ?? (await buildLhprojBytes({ commands: other.store, session: other.session }))!.bytes;
    other.hook.unmount();
    edit(editor, "from-browser");
    act(() => editor.editor().save());
    await waitFor(() => expect(editor.editor().diskConflict).not.toBeNull());
    return editor;
  }
  const layersOf = (editor: Editor) => editor.store.getSnapshot().manifest.pages.flatMap((page) => page.nodes.map((node) => node.name));
  const openDisk = (editor: Editor) => act(() => editor.editor().resolveDiskConflict("openDisk"));

  it("replaces the content of the open project and ends as saved, with the browser version in a named point", async () => {
    const editor = await asked();
    const onDisk = picker.bytes!;
    openDisk(editor);
    await waitFor(() => expect(layersOf(editor)).toEqual(["from-disk"]));
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("saved"));
    expect(editor.editor().diskConflict).toBeNull();
    expect(editor.editor().diskOpenedProjectId).toBeNull();
    expect(editor.store.getSnapshot().manifest.project_id.value).toBe(editor.projectId);
    const stored = await editor.repo.open(editor.projectId);
    if (!stored.ok) throw new Error(stored.error.message);
    expect(stored.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual(["from-disk"]);
    const point = stored.value.namedPoints!.find((entry) => entry.name === "Before opening the disk version");
    expect(point?.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual(["from-browser"]);
    // The question does not come back at the next save, and the file is still theirs until then.
    expect(picker.bytes).toBe(onDisk);
    act(() => editor.editor().save());
    await waitFor(() => expect(picker.bytes).not.toBe(onDisk));
    expect(editor.editor().diskConflict).toBeNull();
  });

  it("brings the pictures and the plan of the file with it", async () => {
    const editor = await asked(async (other) => {
      const put = await other.session.putAsset({ bytes: PNG, mimeType: "image/png" });
      expect(put.ok).toBe(true);
      expect((await other.session.saveBrief({ schema: "lh-brief-v1", goal: "their plan" })).ok).toBe(true);
    });
    openDisk(editor);
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("saved"));
    const assets = await editor.session.listAssets();
    expect(assets.ok && assets.value.assets.map((asset) => asset.bytes.byteLength)).toEqual([PNG.byteLength]);
    const brief = await editor.session.loadBrief();
    expect(brief.ok && brief.value?.brief).toMatchObject({ goal: "their plan" });
    expect(editor.editor().diskReloads).toBe(1);
  });

  it("refuses a file that is not a project and changes nothing", async () => {
    // The question is about this file: one swapped behind an open question is asked about again, not judged.
    const editor = await asked(undefined, new TextEncoder().encode("changed outside"));
    openDisk(editor);
    await waitFor(() => expect(editor.editor().notice).toMatch(/^landing\.lhproj was not opened\. /));
    expect(layersOf(editor)).toEqual(["from-browser"]);
    expect(editor.editor().namedPoints).toEqual([]);
    expect(editor.editor().diskState.kind).toBe("notWritten");
    expect(editor.editor().diskConflict).toBeNull();
  });

  it("stops and says so when the named point cannot be stored", async () => {
    const editor = await asked();
    env.failNextCommitWith = "QuotaExceededError";
    openDisk(editor);
    await waitFor(() => expect(editor.editor().notice).toBe("The version in the browser could not be kept as a named point, so the disk version was not opened."));
    expect(layersOf(editor)).toEqual(["from-browser"]);
    expect(editor.editor().diskConflict).toBeNull();
  });
});

describe("Open file… on a file a project is connected to", () => {
  const openFile = async (editor: Editor) => {
    act(() => editor.editor().openFile());
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  };

  /** "Spring page" is connected to the file; the editor on the screen shows another project. */
  async function connectedElsewhere() {
    const first = await newEditor("Spring page");
    edit(first, "spring");
    await saveAs(first);
    first.hook.unmount();
    const { projectId } = await project("Autumn page", first.repo);
    return { first, here: await openEditor(projectId, first.repo) };
  }

  it("opens that project when the file is as it was left", async () => {
    const { first, here } = await connectedElsewhere();
    await openFile(here);
    expect(here.editor().diskOpenedProjectId).toBe(first.projectId);
    const there = await reload(first);
    await waitFor(() => expect(there.editor().diskState.kind).toBe("saved"));
    expect(there.editor().diskConflict).toBeNull();
  });

  it("asks in that project when the file was changed, and Keep mine writes what the project holds", async () => {
    const { first, here } = await connectedElsewhere();
    picker.bytes = await archiveOf("Changed", "changed-outside");
    await openFile(here);
    expect(here.editor().diskOpenedProjectId).toBe(first.projectId);
    here.hook.unmount();
    const there = await reload(first);
    await waitFor(() => expect(there.editor().diskConflict).toEqual({ fileName: "landing.lhproj" }));
    act(() => there.editor().resolveDiskConflict("keepMine"));
    await waitFor(() => expect(there.editor().diskState.kind).toBe("saved"));
    expect(await layersIn(picker.bytes!)).toEqual(["spring"]);
  });

  it("asks at once when it is the open project", async () => {
    const editor = await newEditor();
    await saveAs(editor);
    picker.bytes = await archiveOf("Changed", "changed-outside");
    await openFile(editor);
    expect(editor.editor().diskConflict).toEqual({ fileName: "landing.lhproj" });
  });

  it("says that the open project is the one, when nothing changed", async () => {
    const editor = await newEditor();
    await saveAs(editor);
    await openFile(editor);
    expect(editor.editor().notice).toBe("landing.lhproj is the file of this project.");
    expect(editor.editor().diskConflict).toBeNull();
  });

  it.each(["in the trash", "deleted for good"])("opens the file as a new project when its project is %s", async (where) => {
    const { first, here } = await connectedElsewhere();
    const summary = await first.repo.listProjects();
    const revision = summary.ok ? summary.value.find((entry) => entry.projectId === first.projectId)!.revision : 0;
    const removed = where === "in the trash"
      ? await first.repo.moveProjectToTrash({ projectId: first.projectId, expectedRevision: revision })
      : await first.repo.deleteProject({ projectId: first.projectId, expectedRevision: revision });
    expect(removed.ok).toBe(true);
    await openFile(here);
    await waitFor(() => expect(here.editor().diskOpenedProjectId).toBeTruthy());
    const opened = here.editor().diskOpenedProjectId!;
    expect(opened).not.toBe(first.projectId);
    expect((await loadDiskConnection(opened))?.fileName).toBe("landing.lhproj");
  });

  it("Save as may take the file of a project that is in the trash", async () => {
    const { first, here } = await connectedElsewhere();
    const list = await first.repo.listProjects();
    const revision = list.ok ? list.value.find((entry) => entry.projectId === first.projectId)!.revision : 0;
    expect((await first.repo.moveProjectToTrash({ projectId: first.projectId, expectedRevision: revision })).ok).toBe(true);
    await saveAs(here);
    expect(here.editor().diskState).toEqual({ kind: "saved", fileName: "landing.lhproj" });
  });
});

describe("the connection of a deleted project", () => {
  async function connectedInList() {
    const editor = await newEditor();
    await saveAs(editor);
    editor.hook.unmount();
    const list = renderHook(() => useProjects({ repository: editor.repo }));
    await waitFor(() => expect(list.result.current.summaries).toHaveLength(1));
    return { editor, list, revision: list.result.current.summaries[0]!.revision };
  }

  it("stays while the project is in the trash and goes when it is deleted for good", async () => {
    const { editor, list, revision } = await connectedInList();
    await act(async () => {
      await list.result.current.moveProjectToTrash(editor.projectId, revision);
    });
    expect(await loadDiskConnection(editor.projectId)).not.toBeNull();
    await waitFor(() => expect(list.result.current.trash).toHaveLength(1));
    await act(async () => {
      expect(await list.result.current.deleteTrashedProject(editor.projectId, list.result.current.trash[0]!.trashRevision)).toBe(true);
    });
    await waitFor(async () => expect(await loadDiskConnection(editor.projectId)).toBeNull());
  });

  it("goes when the project is deleted without the trash", async () => {
    const { editor, list, revision } = await connectedInList();
    await act(async () => {
      expect(await list.result.current.deleteProject(editor.projectId, revision)).toBe(true);
    });
    await waitFor(async () => expect(await loadDiskConnection(editor.projectId)).toBeNull());
  });
});

describe("another project in the same tab", () => {
  it("does not keep the file, the state or the question of the one before", async () => {
    const first = await newEditor("First");
    await saveAs(first);
    picker.bytes = new TextEncoder().encode("changed outside");
    edit(first, "one");
    act(() => first.editor().save());
    await waitFor(() => expect(first.editor().diskConflict).not.toBeNull());
    first.hook.unmount();

    const loaded = await first.repo.open(first.projectId);
    if (!loaded.ok) throw new Error(loaded.error.message);
    const { projectId } = await project("Second", first.repo);
    const next = await openEditor(projectId, first.repo);
    const hook = renderHook(({ target }) => useEditorSession(target.store, target.session, () => {}), {
      initialProps: { target: first },
    });
    await waitFor(() => expect(hook.result.current.diskState.kind).not.toBe("unconnected"));
    hook.rerender({ target: next });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(hook.result.current.diskState).toEqual({ kind: "unconnected" });
    expect(hook.result.current.diskConflict).toBeNull();
    expect(hook.result.current.diskOpenedProjectId).toBeNull();
  });
});

describe("one project in two tabs", () => {
  /** What a write of the same file by another tab leaves behind: new bytes, its record, its word to the others. */
  async function otherTabWrites(projectId: string, text: string) {
    const connection = (await loadDiskConnection(projectId))!;
    await act(async () => {
      const written = await overwriteDiskFile(connection, new TextEncoder().encode(text), {
        writerId: "tab-b",
        documentRevision: 99,
        stamp: "99|later|0",
      });
      expect(written.ok).toBe(true);
    });
  }

  it("shows that the file no longer holds what this tab shows", async () => {
    const editor = await newEditor();
    await saveAs(editor);
    await otherTabWrites(editor.projectId, "from the other tab");
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("notWritten"));
  });

  it("asks before it writes over what the other tab wrote", async () => {
    const editor = await newEditor();
    await saveAs(editor);
    await otherTabWrites(editor.projectId, "from the other tab");
    act(() => editor.editor().save());
    await waitFor(() => expect(editor.editor().diskConflict).not.toBeNull());
    expect(new TextDecoder().decode(picker.bytes!)).toBe("from the other tab");
  });

  it("writes nothing from a tab that is behind the browser storage", async () => {
    const editor = await newEditor();
    await saveAs(editor);
    const other = await openEditor(editor.projectId, createCheckpointRepository({ indexedDB: env.factory, dbName: "disk-hook", tabId: "tab-b", broadcastChannelFactory: bus }));
    await editAndAutosave(other, "newer");
    await waitFor(() => expect(editor.session.getState()?.status).toBe("conflict"));
    const before = picker.writes;
    act(() => editor.editor().save());
    await waitFor(() => expect(editor.editor().notice).toBe("This project was changed in another tab, so landing.lhproj was not written."));
    expect(picker.writes).toBe(before);
  });
});

describe("the question and what is behind it", () => {
  /** A connected project, and a file that somebody else changed; Mod+S has asked. */
  async function asked(theirs?: Uint8Array) {
    const file = theirs ?? (await archiveOf("Theirs", "their-layer"));
    const editor = await newEditor("Mine");
    await saveAs(editor);
    edit(editor, "one");
    edit(editor, "two");
    picker.bytes = file;
    act(() => editor.editor().save());
    await waitFor(() => expect(editor.editor().diskConflict).not.toBeNull());
    return editor;
  }

  it("holds what is in the file and what is in the browser", async () => {
    const editor = await asked();
    expect(editor.editor().diskConflictSides).toMatchObject({
      file: { title: "Theirs", pages: 1, layers: 1 },
      browser: { title: "Mine", pages: 1, layers: 2 },
      anotherTab: false,
    });
    expect(Number.isNaN(Date.parse(editor.editor().diskConflictSides!.file!.updatedAt))).toBe(false);
  });

  it("says when the file is no project that can be read", async () => {
    const editor = await asked(new TextEncoder().encode("changed outside"));
    expect(editor.editor().diskConflictSides).toMatchObject({ file: null, browser: { layers: 2 } });
  });

  it("asks again when the file changed behind the open question, and overwrites nothing", async () => {
    const editor = await asked();
    const third = await archiveOf("Third", "third-layer");
    picker.bytes = third;
    act(() => editor.editor().resolveDiskConflict("keepMine"));
    await waitFor(() => expect(editor.editor().diskConflictSides?.file?.title).toBe("Third"));
    expect(editor.editor().diskConflict).not.toBeNull();
    expect(picker.bytes).toBe(third);
    await waitFor(() => expect(editor.editor().diskBusy).toBe(false));
    act(() => editor.editor().resolveDiskConflict("keepMine"));
    await waitFor(() => expect(editor.editor().diskConflict).toBeNull());
    expect(await layersIn(picker.bytes!)).toEqual(["one", "two"]);
  });

  it("Keep mine writes nothing from a tab that fell behind while the question was open", async () => {
    const editor = await asked();
    const before = picker.writes;
    const other = await openEditor(editor.projectId, createCheckpointRepository({ indexedDB: env.factory, dbName: "disk-hook", tabId: "tab-b", broadcastChannelFactory: bus }));
    await editAndAutosave(other, "newer");
    await waitFor(() => expect(editor.session.getState()?.status).toBe("conflict"));
    act(() => editor.editor().resolveDiskConflict("keepMine"));
    await waitFor(() => expect(editor.editor().diskConflict).toBeNull());
    expect(picker.writes).toBe(before);
    expect(editor.editor().notice).toBe("This project was changed in another tab, so landing.lhproj was not written.");
  });
});

describe("Open file… and a file that changes right after it was read", () => {
  it("remembers the bytes it read, so the next save asks", async () => {
    const editor = await newEditor("Here");
    const read = await archiveOf("From disk", "from-disk");
    const synced = await archiveOf("Synced", "synced-layer");
    picker.bytes = read;
    const getFile = picker.getFile.bind(picker);
    // The import reads the file; a sync folder replaces it at once after.
    vi.spyOn(picker, "getFile").mockImplementationOnce(async () => {
      const file = await getFile();
      picker.bytes = synced;
      return file;
    });
    act(() => editor.editor().openFile());
    await waitFor(() => expect(editor.editor().diskOpenedProjectId).toBeTruthy());
    const connection = (await loadDiskConnection(editor.editor().diskOpenedProjectId!))!;
    expect(connection.lastHash).toBe(await sha256Hex(read));
  });
});

describe("a file changed while the tab is open", () => {
  it("is not shown as saved when the person comes back to the window", async () => {
    const editor = await newEditor();
    await saveAs(editor);
    picker.bytes = new TextEncoder().encode("changed outside");
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(editor.editor().diskState.kind).toBe("notWritten"));
  });
});

describe("two presses of Mod+S", () => {
  it("leave the newest project in the file, also when the first one is slow to pack", async () => {
    const editor = await newEditor();
    await saveAs(editor);
    let release = () => {};
    const listAssets = editor.session.listAssets.bind(editor.session);
    const spy = vi.spyOn(editor.session, "listAssets").mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return listAssets();
    });
    await editAndAutosave(editor, "first");
    act(() => editor.editor().save());
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    await editAndAutosave(editor, "second");
    act(() => editor.editor().save());
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    release();
    await waitFor(async () => expect(await layersIn(picker.bytes!)).toEqual(["first", "second"]));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(await layersIn(picker.bytes!)).toEqual(["first", "second"]);
    expect(editor.editor().diskState.kind).toBe("saved");
  });
});

describe("the file stays this browser's own affair", () => {
  it("neither its name nor anything of the connection is in the project file", async () => {
    picker = new StandInHandle("kept-to-this-computer.lhproj");
    const editor = await newEditor();
    edit(editor, "one");
    await saveAs(editor);
    const unpacked = await unpackArchiveBytes(picker.bytes!);
    const carried = JSON.stringify([unpacked.archive!.document, unpacked.archive!.manifest, unpacked.archive!.brief ?? null]);
    expect(carried).not.toContain("kept-to-this-computer");
    expect(new TextDecoder().decode(picker.bytes!)).not.toContain("kept-to-this-computer");
  });

  it("one tab writes; the other hears of it and writes nothing by itself", async () => {
    const editor = await newEditor();
    await saveAs(editor);
    const other = await openEditor(editor.projectId, createCheckpointRepository({ indexedDB: env.factory, dbName: "disk-hook", tabId: "tab-b", broadcastChannelFactory: bus }));
    const before = picker.writes;
    await editAndAutosave(editor, "from-the-first");
    act(() => editor.editor().save());
    await waitFor(() => expect(picker.writes).toBe(before + 1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(picker.writes).toBe(before + 1);
    expect(other.editor().diskConflict).toBeNull();
    expect(await layersIn(picker.bytes!)).toEqual(["from-the-first"]);
  });
});

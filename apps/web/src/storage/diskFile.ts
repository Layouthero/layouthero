/**
 * Connection of a project to a file on the person's computer (File System Access API).
 *
 * Everything that touches `showOpenFilePicker`, `showSaveFilePicker` and
 * `FileSystemFileHandle` lives here. The project database is untouched: connections
 * are kept in a database of their own (`layouthero-disk-files`), one record per
 * project id, holding the handle, the file's name, the SHA-256 and size of the
 * bytes last read or written, and the document revision written.
 *
 * Permission is queried, never requested, by a write: `requestPermission` runs only
 * from a press (`requestDiskPermission`, the "Allow" button). A write reads the
 * file on disk before it starts and again before it replaces it, and refuses when
 * it holds bytes that are neither the last known ones nor the ones being written.
 * A file is replaced only when a writable completes (`close()`); a fault aborts
 * the writable so the old bytes stay.
 */

export const DISK_FILES_DB_NAME = "layouthero-disk-files";
const STORE = "connections";
const LHPROJ_MIME = "application/octet-stream";

export interface DiskFileWritable {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export interface DiskFileHandle {
  readonly kind: string;
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(options?: { create?: boolean }): Promise<DiskFileWritable>;
  queryPermission(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
  isSameEntry(other: DiskFileHandle): Promise<boolean>;
}

export interface DiskFileConnection {
  projectId: string;
  fileName: string;
  /** SHA-256 of the bytes last read or written; `null` for a fresh, not yet written handle. */
  lastHash: string | null;
  lastSize: number | null;
  documentRevision: number | null;
  /** What the bytes of the file were made of (see {@link diskStamp}); `null` when nothing was written or read. */
  stamp: string | null;
  handle: DiskFileHandle;
  /**
   * SHA-256 of bytes whose write began and was not recorded as ended: a tab can end between the replacement of
   * the file and the storing of the record, and the file then has these bytes.
   */
  pendingHash?: string;
  /** The tab that stored this record. */
  writerId?: string;
}

/** This tab, among the tabs of this browser. */
const TAB_ID = globalThis.crypto.randomUUID();
const WRITES_CHANNEL = "layouthero-disk-files";

/** Calls `onWrite` when another tab wrote or read the file of this project. Returns the way to stop. */
export function subscribeDiskWrites(projectId: string, onWrite: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(WRITES_CHANNEL);
  channel.onmessage = (event: MessageEvent<{ projectId: string; writerId: string }>) => {
    if (event.data.projectId === projectId && event.data.writerId !== TAB_ID) onWrite();
  };
  return () => channel.close();
}

function announceWrite(projectId: string, writerId: string): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(WRITES_CHANNEL);
  channel.postMessage({ projectId, writerId });
  channel.close();
}

/**
 * The state of a project that its file holds: everything the archive packs that can change. The document's
 * revision and time, the revision of the plan and the hashes of the pictures: the plan and the pictures change
 * without the document.
 */
export function diskStamp(
  document: { manifest: { revision: number; updated_at: string } },
  briefRevision: number,
  assetHashes: readonly string[],
): string {
  return `${document.manifest.revision}|${document.manifest.updated_at}|${briefRevision}|${[...assetHashes].sort().join(",")}`;
}

/** Whether the file on disk still has the bytes last read or written. Reads it; asks for nothing. */
export async function diskFileMatches(connection: DiskFileConnection): Promise<boolean> {
  if (connection.lastHash === null) return false;
  const current = await readCurrentHash(connection.handle);
  return !("error" in current) && (current.hash === connection.lastHash || current.hash === connection.pendingHash);
}

export type DiskFileErrorCode =
  | "not_connected"
  | "denied"
  | "gone"
  | "changed_on_disk"
  | "quota"
  | "failed"
  | "cancelled";

export type DiskFileResult<T> =
  /** `otherProjectId`: the project that had the file until now. */
  | { ok: true; code: "connected"; value: T; otherProjectId?: string }
  | { ok: false; code: DiskFileErrorCode };

export type DiskFileWriteResult =
  /** `remembered: false`: the file is written, but the browser refused to store the connection. */
  | { ok: true; connection: DiskFileConnection; remembered?: boolean }
  | { ok: false; code: DiskFileErrorCode };

export interface DiskFileOptions {
  indexedDB?: IDBFactory;
  /** For tests: a write as another tab makes it. */
  writerId?: string;
  /**
   * Whether a project is still in the list. A connection of one that is in the trash or gone keeps its record
   * (the project may come back) but holds nobody off the file; it goes when another project takes the file.
   */
  isLive?: (projectId: string) => Promise<boolean>;
}

type PickerWindow = {
  showOpenFilePicker?: (options?: unknown) => Promise<DiskFileHandle[]>;
  showSaveFilePicker?: (options?: unknown) => Promise<DiskFileHandle>;
  navigator?: { userAgent?: string; userAgentData?: { mobile?: boolean } };
  matchMedia?: (query: string) => { matches: boolean };
};

function pickerWindow(win?: unknown): PickerWindow {
  return (win ?? globalThis) as PickerWindow;
}

/**
 * True only on a computer whose browser has both pickers (Chrome, Edge). Chrome on a phone or a tablet may have
 * them too; there "Save as…" downloads, as in the other browsers.
 */
export function diskFilesSupported(win?: unknown): boolean {
  const w = pickerWindow(win);
  if (typeof w.showOpenFilePicker !== "function" || typeof w.showSaveFilePicker !== "function") return false;
  const agent = w.navigator;
  if (agent?.userAgentData?.mobile || /Android|iPhone|iPad/.test(agent?.userAgent ?? "")) return false;
  return !w.matchMedia?.("(hover: none) and (pointer: coarse)").matches;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDb(indexedDB: IDBFactory | undefined): Promise<IDBDatabase> {
  const factory = indexedDB ?? (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (!factory) return Promise.reject(new Error("IndexedDB unavailable"));
  return new Promise((resolve, reject) => {
    const request = factory.open(DISK_FILES_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE, { keyPath: "projectId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(
  indexedDB: IDBFactory | undefined,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const db = await openDb(indexedDB);
  try {
    const tx = db.transaction(STORE, mode);
    const result = await run(tx.objectStore(STORE));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    });
    return result;
  } finally {
    db.close();
  }
}

export async function loadDiskConnection(projectId: string, options: DiskFileOptions = {}): Promise<DiskFileConnection | null> {
  try {
    const record = await withStore(options.indexedDB, "readonly", (store) =>
      requestToPromise(store.get(projectId) as IDBRequest<DiskFileConnection | undefined>),
    );
    return record ?? null;
  } catch {
    return null;
  }
}

async function saveDiskConnection(connection: DiskFileConnection, options: DiskFileOptions = {}): Promise<void> {
  const writerId = options.writerId ?? TAB_ID;
  await withStore(options.indexedDB, "readwrite", (store) => requestToPromise(store.put({ ...connection, writerId })));
  announceWrite(connection.projectId, writerId);
}

/** Stores the record and says whether the browser took it. */
async function remember(connection: DiskFileConnection, options: DiskFileOptions): Promise<boolean> {
  try {
    await saveDiskConnection(connection, options);
  } catch {
    return false;
  }
  // A file belongs to one project: what another one still remembers of it (a project in the trash) is over.
  for (const other of await listDiskConnections(options)) {
    if (other.projectId !== connection.projectId && (await sameFile(other.handle, connection.handle))) {
      await deleteDiskConnection(other.projectId, options);
    }
  }
  return true;
}

/** Whether these bytes of the file were written by another tab of LayoutHero. */
export async function writtenByAnotherTab(projectId: string, hash: string, options: DiskFileOptions = {}): Promise<boolean> {
  const record = await loadDiskConnection(projectId, options);
  return record !== null && record.lastHash === hash && record.writerId !== (options.writerId ?? TAB_ID);
}

/** Permanent deletion of a project removes its connection. Duplicates create none. */
export async function deleteDiskConnection(projectId: string, options: DiskFileOptions = {}): Promise<void> {
  try {
    await withStore(options.indexedDB, "readwrite", (store) => requestToPromise(store.delete(projectId)));
  } catch {
    // Best effort: the project itself is gone; a stale connection is cleaned up on next connect checks.
  }
}

async function listDiskConnections(options: DiskFileOptions = {}): Promise<DiskFileConnection[]> {
  try {
    return await withStore(options.indexedDB, "readonly", (store) =>
      requestToPromise(store.getAll() as IDBRequest<DiskFileConnection[]>),
    );
  } catch {
    return [];
  }
}

/** The connection of a project that is still there to this file; the one of `preferred` first. */
export async function findDiskConnectionByHandle(
  handle: DiskFileHandle,
  options: DiskFileOptions = {},
  preferred?: string,
): Promise<DiskFileConnection | null> {
  const connections = await listDiskConnections(options);
  connections.sort((a, b) => Number(b.projectId === preferred) - Number(a.projectId === preferred));
  for (const connection of connections) {
    if (!(await sameFile(connection.handle, handle))) continue;
    if (options.isLive && !(await options.isLive(connection.projectId))) continue;
    return connection;
  }
  return null;
}

async function sameFile(a: DiskFileHandle, b: DiskFileHandle): Promise<boolean> {
  try {
    return await a.isSameEntry(b);
  } catch {
    return false;
  }
}

function errorCode(error: unknown): DiskFileErrorCode {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotFoundError") return "gone";
  if (name === "QuotaExceededError") return "quota";
  if (name === "AbortError") return "cancelled";
  return "failed";
}

async function permissionState(handle: DiskFileHandle): Promise<PermissionState | "failed"> {
  try {
    return await handle.queryPermission({ mode: "readwrite" });
  } catch {
    return "failed";
  }
}

/**
 * The only place `requestPermission` is called: from a press (the "Allow" button / a command). Nothing is awaited
 * before the browser is asked, because it only shows its question shortly after a press. A handle that has the
 * permission already answers "granted" without a question.
 */
export async function requestDiskPermission(
  connection: DiskFileConnection,
): Promise<DiskFileResult<DiskFileConnection>> {
  try {
    const next = await connection.handle.requestPermission({ mode: "readwrite" });
    if (next === "granted") return { ok: true, code: "connected", value: connection };
    return { ok: false, code: next === "denied" ? "denied" : "not_connected" };
  } catch (error) {
    return { ok: false, code: errorCode(error) };
  }
}

export async function openDiskFilePicker(win?: unknown): Promise<DiskFileResult<DiskFileHandle>> {
  const w = pickerWindow(win);
  if (typeof w.showOpenFilePicker !== "function") return { ok: false, code: "failed" };
  try {
    const handles = await w.showOpenFilePicker({
      types: [{ description: "LayoutHero project", accept: { [LHPROJ_MIME]: [".lhproj"] } }],
      multiple: false,
    });
    const handle = handles[0];
    return handle ? { ok: true, code: "connected", value: handle } : { ok: false, code: "cancelled" };
  } catch (error) {
    return { ok: false, code: errorCode(error) };
  }
}

export async function saveDiskFilePicker(suggestedName: string, win?: unknown): Promise<DiskFileResult<DiskFileHandle>> {
  const w = pickerWindow(win);
  if (typeof w.showSaveFilePicker !== "function") return { ok: false, code: "failed" };
  try {
    const handle = await w.showSaveFilePicker({
      suggestedName,
      types: [{ description: "LayoutHero project", accept: { [LHPROJ_MIME]: [".lhproj"] } }],
    });
    return handle ? { ok: true, code: "connected", value: handle } : { ok: false, code: "cancelled" };
  } catch (error) {
    return { ok: false, code: errorCode(error) };
  }
}

export interface ReadFromDisk {
  stamp: string;
  documentRevision: number;
  bytes?: Uint8Array;
}

/**
 * A connection of a project to a handle, not stored yet: a successful write stores it, so a "Save as…" that fails
 * leaves the project with the file it had. A file of another project goes over to this one, and the caller says so:
 * Chrome empties a file picked in its save window before the page gets it, so a refusal here would leave it empty.
 */
export async function prepareDiskConnection(
  projectId: string,
  handle: DiskFileHandle,
  options: DiskFileOptions = {},
  /** For a file that was just read into the project: what of the project it holds, and the bytes that were read. */
  written?: ReadFromDisk,
): Promise<DiskFileResult<DiskFileConnection>> {
  const existing = await findDiskConnectionByHandle(handle, options, projectId);
  const otherProjectId = existing && existing.projectId !== projectId ? existing.projectId : undefined;
  let lastHash: string | null = null;
  let lastSize: number | null = null;
  try {
    // The bytes that were read, not the file a moment later: a sync folder may have replaced it since.
    const bytes = written?.bytes ?? new Uint8Array(await (await handle.getFile()).arrayBuffer());
    lastHash = await sha256Hex(bytes);
    lastSize = bytes.byteLength;
  } catch (error) {
    // A fresh handle from the save picker has no file yet: connect with no known bytes.
    if (error instanceof DOMException && error.name === "NotFoundError") {
      lastHash = null;
      lastSize = null;
    } else {
      return { ok: false, code: errorCode(error) };
    }
  }
  const connection: DiskFileConnection = {
    projectId,
    fileName: handle.name,
    lastHash,
    lastSize,
    documentRevision: written?.documentRevision ?? null,
    stamp: written?.stamp ?? null,
    handle,
  };
  return { ok: true, code: "connected", value: connection, ...(otherProjectId ? { otherProjectId } : {}) };
}

/** {@link prepareDiskConnection}, stored at once: for a file that was just read into the project. */
export async function connectDiskFile(
  projectId: string,
  handle: DiskFileHandle,
  options: DiskFileOptions = {},
  written?: ReadFromDisk,
): Promise<DiskFileResult<DiskFileConnection>> {
  const prepared = await prepareDiskConnection(projectId, handle, options, written);
  if (!prepared.ok) return prepared;
  return (await remember(prepared.value, options)) ? prepared : { ok: false, code: "failed" };
}

const writeChains = new Map<string, Promise<unknown>>();

function enqueueWrite<T>(projectId: string, run: () => Promise<T>): Promise<T> {
  // Across tabs too, where the browser can: between the check of the file and its replacement nobody else writes.
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  const locked = locks ? () => locks.request(`layouthero-disk-file:${projectId}`, run) as Promise<T> : run;
  const previous = writeChains.get(projectId) ?? Promise.resolve();
  const next = previous.then(locked, locked);
  writeChains.set(projectId, next.catch(() => undefined));
  return next;
}

/** A write always answers: what throws (a refused lock or hash) is "not written". */
function enqueueAnswered(projectId: string, run: () => Promise<DiskFileWriteResult>): Promise<DiskFileWriteResult> {
  return enqueueWrite(projectId, run).catch((error: unknown) => ({ ok: false, code: errorCode(error) }));
}

async function readCurrentHash(handle: DiskFileHandle): Promise<{ hash: string; size: number } | { error: DiskFileErrorCode }> {
  try {
    const file = await handle.getFile();
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { hash: await sha256Hex(bytes), size: bytes.byteLength };
  } catch (error) {
    return { error: errorCode(error) };
  }
}

async function abort(writable: DiskFileWritable): Promise<void> {
  try {
    await writable.abort();
  } catch {
    // Abort is best effort; the old bytes stay either way.
  }
}

async function doWrite(
  connection: DiskFileConnection,
  bytes: Uint8Array,
  options: { force?: boolean; seen?: string; documentRevision?: number | null; stamp?: string | null } & DiskFileOptions,
): Promise<DiskFileWriteResult> {
  const state = await permissionState(connection.handle);
  if (state === "prompt") return { ok: false, code: "not_connected" };
  if (state === "denied") return { ok: false, code: "denied" };
  if (state === "failed") return { ok: false, code: "failed" };

  // Queued writes re-read the freshest bookkeeping so a second write checks against
  // what the first just wrote, not the stale connection it was called with.
  const record = await loadDiskConnection(connection.projectId, options);
  // A record of another file (the one before a "Save as…") says nothing about this one.
  const fresh = record && (await sameFile(record.handle, connection.handle)) ? record : null;
  // Only this tab's own earlier write moves what it knows about the file: after another tab's, it asks.
  const own = fresh?.writerId === (options.writerId ?? TAB_ID) ? fresh : null;
  const knownHash = own?.lastHash ?? connection.lastHash;
  const hash = await sha256Hex(bytes);
  // The bytes the file may hold and be replaced; `null`: whatever it holds, or a new file with nothing in it.
  // The bytes being written are among them: replacing a file with itself loses nothing.
  const expected = options.force
    ? options.seen === undefined ? null : [options.seen, hash]
    : knownHash === null ? null : [knownHash, connection.pendingHash, hash];
  const changed = async (): Promise<DiskFileErrorCode | null> => {
    if (!expected) return null;
    const current = await readCurrentHash(connection.handle);
    if ("error" in current) return current.error;
    return expected.includes(current.hash) ? null : "changed_on_disk";
  };
  const before = await changed();
  if (before) return { ok: false, code: before };

  if (fresh) {
    // Only for the file the record is about: a "Save as…" that fails keeps the record it had.
    try {
      await withStore(options.indexedDB, "readwrite", (store) => requestToPromise(store.put({ ...fresh, pendingHash: hash })));
    } catch {
      // Without the note a tab that ends at the worst moment is asked about its own bytes; nothing is lost.
    }
  }

  let writable: DiskFileWritable;
  try {
    writable = await connection.handle.createWritable({ create: true });
  } catch (error) {
    return { ok: false, code: errorCode(error) };
  }
  try {
    await writable.write(new Uint8Array(bytes));
    // A large file takes a while: a sync folder or another program may have replaced it meanwhile.
    const since = await changed();
    if (since) {
      await abort(writable);
      return { ok: false, code: since };
    }
    await writable.close();
  } catch (error) {
    await abort(writable);
    return { ok: false, code: errorCode(error) };
  }

  const updated: DiskFileConnection = {
    ...connection,
    fileName: connection.handle.name,
    lastHash: hash,
    pendingHash: undefined,
    lastSize: bytes.byteLength,
    documentRevision: options.documentRevision ?? connection.documentRevision,
    stamp: options.stamp ?? null,
  };
  return { ok: true, connection: updated, remembered: await remember(updated, options) };
}

/**
 * The project took the content of these bytes from the file: remember them, so the next save does not ask again.
 */
export async function recordDiskRead(
  connection: DiskFileConnection,
  bytes: Uint8Array,
  written: { stamp: string | null; documentRevision: number },
  options: DiskFileOptions = {},
): Promise<{ connection: DiskFileConnection; remembered: boolean }> {
  const updated: DiskFileConnection = {
    ...connection,
    stamp: written.stamp,
    documentRevision: written.documentRevision,
    lastHash: await sha256Hex(bytes),
    lastSize: bytes.byteLength,
    // What an abandoned write was about to put there is not this project any more.
    pendingHash: undefined,
  };
  return { connection: updated, remembered: await remember(updated, options) };
}

export function writeDiskFile(
  connection: DiskFileConnection,
  bytes: Uint8Array,
  options: { documentRevision?: number | null; stamp?: string | null } & DiskFileOptions = {},
): Promise<DiskFileWriteResult> {
  return enqueueAnswered(connection.projectId, () => doWrite(connection, bytes, options));
}

/**
 * A write over a file the person chose to replace: "Keep mine" in the changed-on-disk question, or "Save as…".
 * `seen` is the hash of the file they chose about: when it holds something else by now, nothing is written.
 */
export function overwriteDiskFile(
  connection: DiskFileConnection,
  bytes: Uint8Array,
  options: { seen?: string; documentRevision?: number | null; stamp?: string | null } & DiskFileOptions = {},
): Promise<DiskFileWriteResult> {
  return enqueueAnswered(connection.projectId, () => doWrite(connection, bytes, { ...options, force: true }));
}

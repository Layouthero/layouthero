/**
 * What the editor does with a disk-file connection, kept apart from the storage module
 * (`storage/diskFile.ts`) so the decisions can be tested with stand-ins. The browser
 * save always happens first; the file is written only after it, and only when the
 * person asked (Mod+S / Save as). Nothing here ever reports the file as saved when
 * the write did not happen.
 */
import { getLocaleSnapshot, translateNow, type MessageKey } from "../i18n/index.ts";
import { formatBytes } from "../components/formatBytes.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import {
  connectDiskFile,
  loadDiskConnection,
  prepareDiskConnection,
  saveDiskFilePicker,
  writeDiskFile,
  type DiskFileConnection,
  type DiskFileErrorCode,
  type DiskFileHandle,
  type DiskFileWriteResult,
} from "../storage/diskFile.ts";

export type DiskFileUiState =
  | { kind: "unsupported" }
  | { kind: "unconnected" }
  | { kind: "saved"; fileName: string }
  | { kind: "notWritten"; fileName: string }
  | { kind: "notConnected"; fileName: string };

export function diskFileUiState(input: {
  supported: boolean;
  connection: DiskFileConnection | null;
  dirtySinceWrite: boolean;
  permission?: PermissionState;
}): DiskFileUiState {
  if (!input.supported) return { kind: "unsupported" };
  if (!input.connection) return { kind: "unconnected" };
  if (input.permission === "prompt" || input.permission === "denied") {
    return { kind: "notConnected", fileName: input.connection.fileName };
  }
  if (input.dirtySinceWrite) return { kind: "notWritten", fileName: input.connection.fileName };
  return { kind: "saved", fileName: input.connection.fileName };
}

const FAILURE_KEYS: Partial<Record<DiskFileErrorCode, MessageKey>> = {
  not_connected: "diskFile.savedInBrowserNotWritten",
  denied: "diskFile.permissionDenied",
  gone: "diskFile.gone",
  quota: "diskFile.quota",
};

/** What to tell the person when a file was not written. */
export function diskFailureText(code: string, name: string): string {
  return translateNow(FAILURE_KEYS[code as DiskFileErrorCode] ?? "diskFile.writeFailed", { name });
}

/** The refusal of a file over the limit, in the words and units of the import window. */
export function tooLargeText(size: number, max: number): string {
  const locale = getLocaleSnapshot();
  return translateNow("import.tooLarge", { size: formatBytes(size, locale), max: formatBytes(max, locale) });
}

export type SaveToDiskOutcome =
  | { kind: "unconnected" }
  | { kind: "written"; connection: DiskFileConnection; remembered: boolean }
  | { kind: "notConnected"; fileName: string }
  | { kind: "changedOnDisk"; fileName: string; connection: DiskFileConnection; bytes: Uint8Array }
  | { kind: "failed" };

export async function saveToDiskFile(deps: {
  projectId: string;
  loadConnection?: (projectId: string) => Promise<DiskFileConnection | null>;
  buildBytes: () => Promise<{ bytes: Uint8Array; fileName: string } | null>;
  write?: (
    connection: DiskFileConnection,
    bytes: Uint8Array,
    options: { documentRevision?: number | null },
  ) => Promise<DiskFileWriteResult>;
  documentRevision?: number | null;
  notify: (message: string, level?: "info" | "done" | "error") => void;
}): Promise<SaveToDiskOutcome> {
  const load = deps.loadConnection ?? loadDiskConnection;
  const write = deps.write ?? writeDiskFile;
  const connection = await load(deps.projectId);
  if (!connection) return { kind: "unconnected" };
  const built = await deps.buildBytes();
  if (!built) {
    deps.notify(translateNow("diskFile.buildFailed"), "error");
    return { kind: "failed" };
  }
  const result = await write(connection, built.bytes, { documentRevision: deps.documentRevision ?? null });
  if (result.ok) return { kind: "written", connection: result.connection, remembered: result.remembered !== false };
  if (result.code === "changed_on_disk") return { kind: "changedOnDisk", fileName: connection.fileName, connection, bytes: built.bytes };
  deps.notify(diskFailureText(result.code, connection.fileName), "error");
  if (result.code === "not_connected" || result.code === "denied") return { kind: "notConnected", fileName: connection.fileName };
  return { kind: "failed" };
}

export type SaveAsOutcome =
  | { kind: "downloaded" }
  | { kind: "written"; connection: DiskFileConnection; remembered: boolean }
  /** The file took other bytes after it was picked: the caller asks. */
  | { kind: "changedOnDisk"; connection: DiskFileConnection }
  | { kind: "cancelled" }
  | { kind: "failed" };

export async function saveAsDiskFile(deps: {
  projectId: string;
  supported: boolean;
  buildBytes: () => Promise<{ bytes: Uint8Array; fileName: string } | null>;
  download: () => Promise<boolean>;
  /** The name the picker offers: the picker opens before the bytes are built. */
  suggestedName?: string;
  /** What has to happen after the pick and before the bytes are built (the browser's own save). */
  beforeBuild?: () => Promise<void>;
  pickHandle?: (suggestedName: string) => Promise<{ ok: true; value: DiskFileHandle } | { ok: false; code: string }>;
  connect?: (projectId: string, handle: DiskFileHandle) => Promise<{ ok: boolean; code?: string; otherProjectId?: string; value?: DiskFileConnection }>;
  /** The title of a project, for the message that it no longer has the file. */
  projectTitle?: (projectId: string) => Promise<string>;
  write?: (
    connection: DiskFileConnection,
    bytes: Uint8Array,
    options: { documentRevision?: number | null },
  ) => Promise<DiskFileWriteResult>;
  documentRevision?: number | null;
  /** The turn of this save among the other work on the file: everything after the picker waits for it. */
  inTurn?: <T>(run: () => Promise<T>) => Promise<T>;
  /** Takes the outcome in while the turn lasts, so that what waits behind it sees the new connection. */
  settle?: (outcome: SaveAsOutcome) => Promise<void>;
  notify: (message: string, level?: "info" | "done" | "error") => void;
}): Promise<SaveAsOutcome> {
  // Elsewhere: "Save as…" downloads a .lhproj, said in the menu; never a connection.
  if (!deps.supported) {
    await deps.download();
    return { kind: "downloaded" };
  }
  // First the picker: the browser opens it only shortly after the press, and a large project takes long to build.
  const picked = await (deps.pickHandle ?? ((name) => saveDiskFilePicker(name)))(deps.suggestedName ?? "project.lhproj");
  if (!picked.ok) {
    if (picked.code === "cancelled") return { kind: "cancelled" };
    deps.notify(translateNow("diskFile.pickerFailed"), "error");
    return { kind: "failed" };
  }
  const handle = picked.value;
  const inTurn = deps.inTurn ?? (<T>(run: () => Promise<T>) => run());
  return inTurn(async () => {
    const outcome = await writeToPicked(deps, handle);
    await deps.settle?.(outcome);
    return outcome;
  });
}

async function writeToPicked(
  deps: Parameters<typeof saveAsDiskFile>[0],
  handle: DiskFileHandle,
): Promise<SaveAsOutcome> {
  const name = handle.name;
  await deps.beforeBuild?.();
  const connected = await (deps.connect ?? prepareDiskConnection)(deps.projectId, handle);
  if (!connected.ok || !connected.value) {
    deps.notify(diskFailureText(connected.ok ? "failed" : connected.code ?? "failed", name), "error");
    return { kind: "failed" };
  }
  const built = await deps.buildBytes();
  if (!built) {
    deps.notify(translateNow("diskFile.buildFailedPicked", { name }), "error");
    return { kind: "failed" };
  }
  const other = connected.otherProjectId ? (await deps.projectTitle?.(connected.otherProjectId)) ?? "" : null;
  const written = await (deps.write ?? writeDiskFile)(connected.value, built.bytes, { documentRevision: deps.documentRevision ?? null });
  if (!written.ok) {
    if (written.code === "changed_on_disk") return { kind: "changedOnDisk", connection: connected.value };
    deps.notify(diskFailureText(written.code, name), "error");
    return { kind: "failed" };
  }
  // Without a title (a project of another tab just deleted) there is nobody to name.
  deps.notify(other ? translateNow("diskFile.savedAndTaken", { name, project: other }) : translateNow("diskFile.savedToFile", { name }), "done");
  return { kind: "written", connection: written.connection, remembered: written.remembered !== false };
}

export async function openDiskFile(deps: {
  handle: DiskFileHandle;
  importArchive: (bytes: Uint8Array) => Promise<{ ok: true; value: { projectId: string } } | { ok: false; error: { code: string; details?: unknown } }>;
  loadExisting: (handle: DiskFileHandle) => Promise<DiskFileConnection | null>;
  connect?: (projectId: string, handle: DiskFileHandle) => Promise<{ ok: boolean; code?: string; value?: DiskFileConnection }>;
  maxBytes: number;
  notify: (message: string, level?: "info" | "done" | "error") => void;
}): Promise<{ kind: "opened"; projectId: string; alreadyConnected: boolean; existing?: DiskFileConnection } | { kind: "refused" } | { kind: "failed" }> {
  const existing = await deps.loadExisting(deps.handle);
  if (existing) return { kind: "opened", projectId: existing.projectId, alreadyConnected: true, existing };
  let bytes: Uint8Array;
  try {
    const file = await deps.handle.getFile();
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    deps.notify(translateNow("diskFile.unreadable", { name: deps.handle.name }), "error");
    return { kind: "failed" };
  }
  // Same refusals as the import window: the size limit first, then the archive checks.
  if (bytes.byteLength > deps.maxBytes) {
    deps.notify(tooLargeText(bytes.byteLength, deps.maxBytes), "error");
    return { kind: "refused" };
  }
  const imported = await deps.importArchive(bytes);
  if (!imported.ok) {
    deps.notify(translateNow("diskFile.notOpened", { name: deps.handle.name, reason: storageErrorMessage(imported.error) }), "error");
    return { kind: "refused" };
  }
  const { projectId } = imported.value;
  const connected = await (deps.connect ?? connectDiskFile)(projectId, deps.handle);
  // The project is here and whole; only its tie to the file is not.
  if (!connected.ok) deps.notify(translateNow("diskFile.connectionNotKept", { name: deps.handle.name }), "error");
  return { kind: "opened", projectId, alreadyConnected: false };
}

export type { MessageKey };

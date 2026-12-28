/**
 * The disk-file side of the editor session: the connection of the open project to a file on the computer, what the
 * top bar says about it, and the save, open and "changed on disk" paths.
 */
import * as React from "react";
import type { Document, DocumentStore } from "@layouthero/core";
import type { ProjectSessionState, ProjectStorageSession } from "../storage/index.ts";
import {
  diskFailureText,
  diskFileUiState,
  tooLargeText,
  openDiskFile,
  saveAsDiskFile,
  saveToDiskFile,
} from "./diskFileActions.ts";
import { buildLhprojBytes, downloadLhproj, holdSameProject } from "./lhprojDownload.ts";
import {
  diskFilesSupported,
  connectDiskFile,
  diskFileMatches,
  diskStamp,
  findDiskConnectionByHandle,
  loadDiskConnection,
  openDiskFilePicker,
  overwriteDiskFile,
  prepareDiskConnection,
  recordDiskRead,
  requestDiskPermission,
  sha256Hex,
  subscribeDiskWrites,
  writeDiskFile,
  type DiskFileConnection,
  type ReadFromDisk,
} from "../storage/diskFile.ts";
import { diskSide, readDiskVersion, type DiskConflictSides } from "./diskConflictSides.ts";
import { projectFileName } from "../export/fileName.ts";
import { readProjectArchive } from "../storage/indexedDbRepository.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { MAX_ARCHIVE_FILE_BYTES } from "../storage/assets.ts";
import { translateNow } from "../i18n/index.ts";
import type { NoticeLevel } from "./useEditorSession.ts";

/**
 * Projects whose file was found changed by "Open file…", with the handle just picked: their editor looks at the
 * file when it opens and asks, if it still holds something else.
 */
const askOnOpen = new Map<string, DiskFileConnection["handle"]>();
/** What is left to say about a project "Open file…" made, for its editor: the page goes there at once. */
const tellOnOpen = new Map<string, string>();

/**
 * What the file of a connection holds: the bytes last read or written, exactly the open project as it is now,
 * something else, or nothing the browser gives to read.
 */
interface Look {
  holds: "recorded" | "project" | "other" | "unread";
  connection: DiskFileConnection;
  remembered: boolean;
}

async function permissionOf(connection: DiskFileConnection): Promise<PermissionState> {
  try {
    return await connection.handle.queryPermission({ mode: "readwrite" });
  } catch {
    return "denied";
  }
}

export function useDiskFile({
  store,
  session,
  storage,
  setNotice,
  replaceContent,
}: {
  store: DocumentStore;
  session: ProjectStorageSession;
  storage: ProjectSessionState | null;
  setNotice: (text: string | null, level?: NoticeLevel) => void;
  /** Keeps the open project as a named point, then gives it the content of `document`. */
  replaceContent: (document: Document, pointName: string) => Promise<{ ok: true } | { ok: false; message: string }>;
}) {
  const [storedConnection, setDiskConnection] = React.useState<DiskFileConnection | null>(null);
  const projectId = storage?.projectId;
  // What was known about another project says nothing about this one.
  const diskConnection = storedConnection && storedConnection.projectId === projectId ? storedConnection : null;
  const connectionRef = React.useRef(diskConnection);
  connectionRef.current = diskConnection;
  const [diskPermission, setDiskPermission] = React.useState<PermissionState | undefined>(undefined);
  /** The file was read and does not hold what was last written to it. */
  const [diskOutOfStep, setDiskOutOfStep] = React.useState(false);
  /** The parts of the project's stamp that the document does not carry: the plan and the pictures. */
  const [briefRevision, setBriefRevision] = React.useState(0);
  const [assetHashes, setAssetHashes] = React.useState<readonly string[] | null>(null);
  /** An answer to the question is being carried out: a second one is not taken. */
  const resolvingRef = React.useRef(false);
  const [diskBusy, setDiskBusy] = React.useState(false);
  /** Grows when pictures of the project came from the disk file, so the editor reads them again. */
  const [diskReloads, setDiskReloads] = React.useState(0);
  const [diskConflict, setDiskConflict] = React.useState<{ fileName: string } | null>(null);
  const [diskConflictSides, setDiskConflictSides] = React.useState<DiskConflictSides | null>(null);
  const [diskOpenedProjectId, setDiskOpenedProjectId] = React.useState<string | null>(null);
  const pendingConflictRef = React.useRef<DiskFileConnection | null>(null);
  /** The hash of the file the question is about; `null` when the file could not be read for it. */
  const seenRef = React.useRef<string | null>(null);
  /** The question could not read the file and the browser had not yet given the permission. */
  const lockedRef = React.useRef(false);
  /** Grows when the tab takes another project: what was started for the one before says nothing any more. */
  const generationRef = React.useRef(0);
  /**
   * One thing at a time with the file, in the order it was asked for: saves, "Save as…", the answers of the
   * question and every look. An older save never lands after a newer one.
   */
  const chainRef = React.useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = React.useCallback(<T,>(run: () => Promise<T>): Promise<T> => {
    const next = chainRef.current.then(run);
    chainRef.current = next.catch(() => undefined);
    return next;
  }, []);
  /** The connection this tab works with from now on, also for what is already waiting in the chain. */
  const connect = React.useCallback((connection: DiskFileConnection) => {
    connectionRef.current = connection;
    setDiskConnection(connection);
  }, []);
  const isLive = React.useCallback(async (projectId: string) => (await session.projectTitle(projectId)) !== null, [session]);

  const readStampInputs = React.useCallback(async () => {
    const [brief, hashes] = await Promise.all([session.loadBrief(), session.listAssetHashes()]);
    setBriefRevision(brief.ok ? brief.value?.revision ?? 0 : 0);
    setAssetHashes(hashes.ok ? hashes.value : null);
  }, [session]);

  /**
   * Reads the file. When it holds bytes the record does not know, the open project is packed and compared: a file
   * that holds exactly this project is this project's, whoever wrote it and whether or not the browser could
   * note it then. The record takes that in.
   */
  const lookAtFile = React.useCallback(async (connection: DiskFileConnection): Promise<Look> => {
    try {
      const bytes = new Uint8Array(await (await connection.handle.getFile()).arrayBuffer());
      if ((await sha256Hex(bytes)) === connection.lastHash) return { holds: "recorded", connection, remembered: true };
      if (session.getState()?.projectId === connection.projectId) {
        const built = await buildLhprojBytes({ commands: store, session });
        if (built && holdSameProject(bytes, built.bytes)) {
          return { holds: "project", ...(await recordDiskRead(connection, bytes, built)) };
        }
      }
      return { holds: "other", connection, remembered: true };
    } catch {
      return { holds: "unread", connection, remembered: true };
    }
  }, [session, store]);

  /** Looks at the file and makes the bar say what is so now. Returns what the file holds, if it was read. */
  const refresh = React.useCallback(async (connection: DiskFileConnection): Promise<Look | null> => {
    const generation = generationRef.current;
    await readStampInputs();
    const permission = await permissionOf(connection);
    const look = permission === "granted" ? await lookAtFile(connection) : null;
    if (generation !== generationRef.current) return null;
    setDiskPermission(permission);
    setDiskOutOfStep(look?.holds === "other" || look?.holds === "unread");
    connect(look?.connection ?? connection);
    return look;
  }, [readStampInputs, lookAtFile, connect]);

  /** {@link refresh} of the file this tab has, when its turn comes. */
  const lookAgain = React.useCallback(() => inTurn(async () => {
    const connection = connectionRef.current;
    if (connection) await refresh(connection);
  }).catch(() => undefined), [inTurn, refresh]);

  /** Put the changed-on-disk question on the screen, with what each of the two versions holds. */
  const ask = React.useCallback(async (connection: DiskFileConnection) => {
    pendingConflictRef.current = connection;
    // The bar says what the file of this tab holds, which need not be the file asked about ("Save as…").
    void lookAgain();
    const locked = (await permissionOf(connection)) !== "granted";
    const { hash, ...shown } = await readDiskVersion(connection);
    // Closed or asked anew while the file was read, or the tab holds another project by now.
    if (pendingConflictRef.current !== connection || session.getState()?.projectId !== connection.projectId) return;
    seenRef.current = hash;
    lockedRef.current = !shown.read && locked;
    setDiskConflictSides({ ...shown, browser: diskSide(store.getSnapshot() as Document) });
    setDiskConflict({ fileName: connection.fileName });
  }, [session, store, lookAgain]);

  React.useEffect(() => {
    const projectId = session.getState()?.projectId;
    generationRef.current += 1;
    connectionRef.current = null;
    setDiskConnection(null);
    setDiskPermission(undefined);
    setDiskOutOfStep(false);
    setAssetHashes(null);
    setDiskConflict(null);
    setDiskConflictSides(null);
    setDiskOpenedProjectId(null);
    pendingConflictRef.current = null;
    resolvingRef.current = false;
    setDiskBusy(false);
    if (!projectId) return;
    let cancelled = false;
    const told = tellOnOpen.get(projectId);
    if (told) {
      tellOnOpen.delete(projectId);
      setNotice(told, "error");
    }
    const stopContent = session.subscribeContent(() => void readStampInputs());
    const stop = subscribeDiskWrites(projectId, () => {
      void inTurn(async () => {
        const record = await loadDiskConnection(projectId);
        if (cancelled || !record) return;
        // What another tab noted is not what this one knows about the file: the look decides, and the next
        // write asks first unless the file holds this very project.
        const known = connectionRef.current;
        await refresh(known ? { ...record, lastHash: known.lastHash, pendingHash: known.pendingHash, stamp: known.stamp, documentRevision: known.documentRevision } : record);
      }).catch(() => undefined);
    });
    void inTurn(async () => {
      const connection = await loadDiskConnection(projectId);
      if (cancelled || !connection) return;
      await refresh(connection);
      const picked = askOnOpen.get(projectId);
      askOnOpen.delete(projectId);
      if (cancelled || !picked) return;
      const asked = { ...(connectionRef.current ?? connection), handle: picked };
      const { holds } = await lookAtFile(asked);
      if (!cancelled && (holds === "other" || holds === "unread")) void ask(asked);
    }).catch(() => undefined);
    return () => { cancelled = true; generationRef.current += 1; stop(); stopContent(); };
  }, [session, inTurn, refresh, lookAtFile, readStampInputs, ask, setNotice]);

  // Back in the window: another program may have written the file meanwhile, or the permission may be gone.
  React.useEffect(() => {
    const look = () => {
      if (document.visibilityState !== "hidden") void lookAgain();
    };
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [lookAgain]);

  const currentStamp = storage && assetHashes ? diskStamp(storage.document, briefRevision, assetHashes) : null;
  const diskState = diskFileUiState({
    supported: diskFilesSupported(),
    connection: diskConnection,
    dirtySinceWrite: diskOutOfStep || !diskConnection?.stamp || diskConnection.stamp !== currentStamp,
    permission: diskPermission,
  });

  /** The file of the connection holds what the connection says. */
  const fileWritten = React.useCallback(async (connection: DiskFileConnection, remembered: boolean) => {
    connectionRef.current = connection;
    await readStampInputs();
    connect(connection);
    setDiskOutOfStep(false);
    setDiskPermission("granted");
    if (!remembered) setNotice(translateNow("diskFile.notRemembered", { name: connection.fileName }), "error");
  }, [readStampInputs, connect, setNotice]);

  /** Why the project of this tab must not go into a file at all, or `null`. */
  const refusal = React.useCallback(async (name: string): Promise<string | null> => {
    const state = session.getState();
    if (state && (await session.projectTitle(state.projectId)) === null) {
      return translateNow("diskFile.projectGone", { name });
    }
    // Another tab has the newer project: this one must not put its own into the file.
    return state?.status === "conflict" ? translateNow("diskFile.otherTab", { name }) : null;
  }, [session]);

  const writeDiskNow = React.useCallback(async () => {
    const projectId = session.getState()?.projectId;
    if (!projectId || !diskFilesSupported()) return;
    // What this tab knows about the file, not what another tab stored since.
    const connection = connectionRef.current ?? (await loadDiskConnection(projectId));
    if (!connection) return;
    let built: Awaited<ReturnType<typeof buildLhprojBytes>> = null;
    const outcome = await saveToDiskFile({
      projectId,
      loadConnection: async () => connection,
      buildBytes: async () => (built = await buildLhprojBytes({ commands: store, session })),
      write: (to, bytes) => writeDiskFile(to, bytes, { documentRevision: built!.documentRevision, stamp: built!.stamp }),
      notify: setNotice,
    });
    if (outcome.kind === "written") {
      await fileWritten(outcome.connection, outcome.remembered);
    } else if (outcome.kind === "changedOnDisk") {
      await ask(outcome.connection);
    } else if (outcome.kind === "notConnected") {
      setDiskPermission("prompt");
    }
  }, [session, store, setNotice, fileWritten, ask]);
  const writeDisk = React.useCallback(() => inTurn(writeDiskNow), [inTurn, writeDiskNow]);

  /** The answer of the browser to a permission question, asked from a press. */
  const askForPermission = React.useCallback(async (connection: DiskFileConnection) => {
    const result = await requestDiskPermission(connection);
    let unread = false;
    if (result.ok) {
      unread = await inTurn(async () => (await refresh(connectionRef.current ?? connection))?.holds === "unread");
    } else if (result.code === "denied") {
      setDiskPermission("denied");
    }
    return { ...result, unread };
  }, [inTurn, refresh]);

  const save = React.useCallback(() => {
    const state = session.getState();
    if (state?.status === "conflict" && diskConnection) {
      const name = diskConnection.fileName;
      void refusal(name).then((message) => setNotice(message ?? translateNow("diskFile.otherTab", { name }), "error"));
      return;
    }
    if (state?.status === "saving" && !diskConnection) {
      setNotice(translateNow("command.unavailable.saving"));
      return;
    }
    if (!state?.dirty && state?.status !== "saving") {
      // A clean document not yet in the file is still written.
      if (!diskConnection) {
        setNotice(translateNow("command.unavailable.clean"));
        return;
      }
    }
    // Asked here, in the press itself; a refusal shows at the write as "not written".
    const permission = diskConnection ? askForPermission(diskConnection) : null;
    void (async () => {
      const gone = diskConnection ? await refusal(diskConnection.fileName) : null;
      if (gone) return setNotice(gone, "error");
      if (state?.dirty || state?.status === "saving") {
        const saved = await session.save();
        if (!saved.ok) return;
      }
      await permission;
      await writeDisk();
    })();
  }, [session, diskConnection, askForPermission, writeDisk, refusal, setNotice]);

  const saveAs = React.useCallback(() => {
    void (async () => {
      const state = session.getState();
      let built: Awaited<ReturnType<typeof buildLhprojBytes>> = null;
      let kept = true;
      await saveAsDiskFile({
        projectId: state?.projectId ?? "",
        supported: diskFilesSupported(),
        suggestedName: `${projectFileName(store.getSnapshot().manifest.title)}.lhproj`,
        inTurn,
        settle: async (outcome) => {
          if (outcome.kind === "written") {
            if (!kept) setNotice(translateNow("diskFile.savedNotInBrowser", { name: outcome.connection.fileName }), "error");
            await fileWritten(outcome.connection, outcome.remembered);
          } else if (outcome.kind === "changedOnDisk") {
            await ask(outcome.connection);
          }
        },
        beforeBuild: async () => {
          // The file is written also when the browser cannot save: it may be the only place left for the work.
          if (session.getState()?.dirty) kept = (await session.save()).ok;
        },
        buildBytes: async () => (built = await buildLhprojBytes({ commands: store, session })),
        // The person picked this file and confirmed in the browser's own window: judged against what it held then.
        write: (connection, bytes) => overwriteDiskFile(connection, bytes, {
          seen: connection.lastHash ?? undefined,
          documentRevision: built!.documentRevision,
          stamp: built!.stamp,
        }),
        download: async () => {
          const done = await downloadLhproj({ commands: store, session });
          if (!done) setNotice(translateNow("diskFile.buildFailed"), "error");
          return done;
        },
        connect: (projectId, handle) => prepareDiskConnection(projectId, handle, { isLive }),
        projectTitle: async (projectId) => (await session.projectTitle(projectId)) ?? "",
        notify: setNotice,
      });
    })();
  }, [session, store, setNotice, inTurn, isLive, fileWritten, ask]);

  const openFile = React.useCallback(() => {
    void (async () => {
      const picked = await openDiskFilePicker();
      if (!picked.ok) {
        if (picked.code !== "cancelled") setNotice(translateNow("diskFile.pickerFailed"), "error");
        return;
      }
      let read: ReadFromDisk | undefined;
      const opened = await openDiskFile({
        handle: picked.value,
        importArchive: async (bytes) => {
          const imported = await session.importArchiveAsNewProject(bytes);
          if (imported.ok) {
            const { projectId, document, briefImport } = imported.value;
            const hashes = await session.listAssetHashes(projectId);
            if (hashes.ok) {
              read = { stamp: diskStamp(document, briefImport ? 1 : 0, hashes.value), documentRevision: document.manifest.revision, bytes };
            }
          }
          return imported;
        },
        connect: async (projectId, handle) => {
          const connected = await connectDiskFile(projectId, handle, { isLive }, read);
          if (!connected.ok) tellOnOpen.set(projectId, translateNow("diskFile.connectionNotKept", { name: handle.name }));
          return connected;
        },
        loadExisting: (handle) => findDiskConnectionByHandle(handle, { isLive }, session.getState()?.projectId),
        maxBytes: MAX_ARCHIVE_FILE_BYTES,
        notify: setNotice,
      });
      if (opened.kind !== "opened") return;
      const here = session.getState()?.projectId;
      if (opened.existing) {
        // The handle just picked may be read even where the stored one waits for a permission.
        const fresh = { ...opened.existing, handle: picked.value };
        if (opened.projectId === here) {
          const { holds } = await inTurn(() => lookAtFile({ ...(connectionRef.current ?? fresh), handle: picked.value }));
          if (holds === "other" || holds === "unread") void ask(fresh);
          else {
            setNotice(translateNow("diskFile.thisProject", { name: fresh.fileName }), "info");
            void lookAgain();
          }
        } else if (!(await diskFileMatches(fresh))) {
          askOnOpen.set(opened.projectId, picked.value);
        }
      }
      setDiskOpenedProjectId(opened.projectId);
    })();
  }, [session, setNotice, inTurn, isLive, lookAtFile, lookAgain, ask]);

  const allowDiskFile = React.useCallback(() => {
    if (!diskConnection) return;
    const name = diskConnection.fileName;
    void askForPermission(diskConnection).then((result) => {
      if (!result.ok && result.code === "denied") setNotice(diskFailureText("denied", name), "error");
      // The browser's question closed without an answer needs no word; a handle that leads nowhere does.
      else if (result.unread || (!result.ok && result.code !== "not_connected" && result.code !== "cancelled")) {
        setNotice(translateNow("diskFile.handleLost", { name }), "error");
      }
    });
  }, [diskConnection, askForPermission, setNotice]);

  const closeConflict = React.useCallback(() => {
    pendingConflictRef.current = null;
    resolvingRef.current = false;
    setDiskBusy(false);
    setDiskConflict(null);
    setDiskConflictSides(null);
  }, []);

  const dismissDiskConflict = React.useCallback(() => {
    if (!resolvingRef.current) closeConflict();
  }, [closeConflict]);

  /**
   * The open project takes the content of the file the question was about; when it holds something else by now,
   * "again" is returned. Nothing changes before the file has passed the checks of the import and the version in
   * the browser is stored as a named point.
   */
  const openDiskVersion = React.useCallback(async (connection: DiskFileConnection, permission: Promise<{ ok: boolean }>) => {
    const name = connection.fileName;
    const fail = (message: string) => setNotice(message, "error");
    if (!(await permission).ok) return fail(diskFailureText("not_connected", name));
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await (await connection.handle.getFile()).arrayBuffer());
    } catch {
      return fail(translateNow("diskFile.unreadable", { name }));
    }
    if ((await sha256Hex(bytes)) !== seenRef.current) return "again";
    if (bytes.byteLength > MAX_ARCHIVE_FILE_BYTES) return fail(tooLargeText(bytes.byteLength, MAX_ARCHIVE_FILE_BYTES));
    const read = await readProjectArchive(bytes);
    if (!read.ok) return fail(translateNow("diskFile.notOpened", { name, reason: storageErrorMessage(read.error) }));
    // The pictures first: they change nothing that is seen, and the new content needs them.
    const stored = await session.listAssets();
    if (!stored.ok) return fail(translateNow("diskFile.notOpened", { name, reason: storageErrorMessage(stored.error) }));
    const have = new Set(stored.value.assets.map((asset) => asset.sha256));
    let added = 0;
    for (const draft of read.value.assets) {
      if (draft.sha256 !== undefined && have.has(draft.sha256)) continue;
      const put = await session.putAsset(draft);
      if (!put.ok) return fail(translateNow("diskFile.notOpened", { name, reason: storageErrorMessage(put.error) }));
      added += 1;
    }
    const replaced = await replaceContent(read.value.document, translateNow("diskFile.beforeDiskVersionPoint"));
    if (!replaced.ok) return fail(replaced.message);
    if (added > 0) setDiskReloads((count) => count + 1);
    const { brief } = read.value;
    if (brief !== undefined) {
      const kept = await session.saveBrief(brief);
      if (!kept.ok) return fail(translateNow("diskFile.planNotStored", { name }));
    }
    const [plan, hashes] = await Promise.all([session.loadBrief(), session.listAssetHashes()]);
    const revision = plan.ok ? plan.value?.revision ?? 0 : 0;
    const document = store.getSnapshot();
    // A file without a plan does not hold the plan the project keeps.
    const stamp = !hashes.ok || (brief === undefined && revision > 0) ? null : diskStamp(document, revision, hashes.value);
    const recorded = await recordDiskRead(connection, bytes, { stamp, documentRevision: document.manifest.revision });
    await fileWritten(recorded.connection, true);
    if (!recorded.remembered) fail(translateNow("diskFile.connectionNotKept", { name }));
  }, [session, store, setNotice, replaceContent, fileWritten]);

  /**
   * The file takes what the project holds now, in place of the version the question was about. When it holds
   * something else by now, "again" is returned and nothing is written.
   */
  const keepMine = React.useCallback(async (connection: DiskFileConnection, permission: Promise<Awaited<ReturnType<typeof requestDiskPermission>>>) => {
    const permitted = await permission;
    if (!permitted.ok) return setNotice(diskFailureText(permitted.code, connection.fileName), "error");
    const refused = await refusal(connection.fileName);
    if (refused) return setNotice(refused, "error");
    const built = await buildLhprojBytes({ commands: store, session });
    if (!built) return setNotice(translateNow("diskFile.buildFailed"), "error");
    // The person chose to replace a file that nobody could read, and this press opened the way to it.
    const unread = seenRef.current === null && lockedRef.current;
    const result = await overwriteDiskFile(connection, built.bytes, {
      documentRevision: built.documentRevision,
      stamp: built.stamp,
      seen: unread ? undefined : seenRef.current ?? "",
    });
    if (result.ok) await fileWritten(result.connection, result.remembered !== false);
    else if (result.code === "changed_on_disk") return "again";
    else setNotice(diskFailureText(result.code, connection.fileName), "error");
  }, [session, store, setNotice, refusal, fileWritten]);

  const resolveDiskConflict = React.useCallback((action: "keepMine" | "saveAs" | "openDisk") => {
    const pending = pendingConflictRef.current;
    if (!pending || resolvingRef.current) return;
    if (action === "saveAs") {
      closeConflict();
      void saveAs();
      return;
    }
    resolvingRef.current = true;
    setDiskBusy(true);
    // Asked here, in the press itself.
    const permission = requestDiskPermission(pending);
    void (async () => {
      let again = false;
      try {
        again = (await inTurn(() => (action === "openDisk" ? openDiskVersion : keepMine)(pending, permission))) === "again";
        if (!again) return;
        await ask(pending);
        resolvingRef.current = false;
        setDiskBusy(false);
      } catch (error) {
        again = false;
        throw error;
      } finally {
        if (!again) closeConflict();
      }
    })();
  }, [closeConflict, saveAs, inTurn, openDiskVersion, keepMine, ask]);

  return {
    save,
    openFile,
    saveAs,
    diskState,
    allowDiskFile,
    diskConflict,
    diskConflictSides,
    resolveDiskConflict,
    dismissDiskConflict,
    diskOpenedProjectId,
    diskReloads,
    diskBusy,
  };
}

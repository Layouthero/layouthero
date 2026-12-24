import type { ProjectStorageSession } from "./projectSession.ts";
import { writeRecoveryCopy, type RecoveryStorage } from "./recoveryCopy.ts";

export interface FlushOnHideRecovery {
  storage: RecoveryStorage | null;
  /** Tab/session id that keys this tab's copy next to the project id. */
  sessionId: string;
  appVersion: string;
}

/**
 * Autosave is debounced, so an edit made just before a reload or tab close would be lost.
 * Flush the pending save (the normal atomic `session.save()` path) when the page is being
 * hidden or unloaded. Returns a function that removes the listeners.
 *
 * IndexedDB writes started while the page unloads are not guaranteed to finish, so with `recovery`
 * a synchronous localStorage copy of the unsaved state is written first (see `recoveryCopy.ts`).
 * It is cleared again by the session after the next successful durable save.
 */
export function installFlushOnHide(
  getSession: () => ProjectStorageSession | undefined,
  win: Window = window,
  doc: Document = document,
  recovery?: FlushOnHideRecovery,
): () => void {
  const flush = () => {
    const session = getSession();
    if (!session?.getState()?.dirty) return;
    if (recovery) {
      try {
        const snapshot = session.getRecoverySnapshot();
        if (snapshot) writeRecoveryCopy(snapshot, recovery);
      } catch {
        // Never block or crash unload.
      }
    }
    void session.save();
  };
  const onVisibility = () => {
    if (doc.visibilityState === "hidden") flush();
  };
  win.addEventListener("pagehide", flush);
  win.addEventListener("beforeunload", flush);
  doc.addEventListener("visibilitychange", onVisibility);
  return () => {
    win.removeEventListener("pagehide", flush);
    win.removeEventListener("beforeunload", flush);
    doc.removeEventListener("visibilitychange", onVisibility);
  };
}

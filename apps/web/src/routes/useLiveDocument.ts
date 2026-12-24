import * as React from "react";
import { snapshotView, type Document } from "@layouthero/core";
import type { LocalProject } from "../components/LocalProjectContext";

/** How often the live document revision is re-read; the store has no change event. */
const LIVE_DOCUMENT_POLL_MS = 250;

/**
 * D45: the document a route shows follows the store's revision, whatever changed it
 * (canvas edit, undo/redo, import, another panel). The store exposes no subscription, so the
 * revision (a number) is re-read on session events, focus, and a short interval.
 * Returns null while there is no project.
 */
export function useOptionalLiveDocument(project: LocalProject | null): [Document | null, () => void] {
  const commands = project?.commands ?? null;
  const session = project?.session ?? null;
  const [document, setDocument] = React.useState<Document | null>(() =>
    commands ? snapshotView(commands.getSnapshot()) : null,
  );
  const revisionRef = React.useRef(document?.manifest.revision ?? -1);
  const sync = React.useCallback(() => {
    if (!commands) return;
    const revision = commands.getRevision();
    if (revision === revisionRef.current) return;
    const next = snapshotView(commands.getSnapshot());
    revisionRef.current = next.manifest.revision;
    setDocument(next);
  }, [commands]);
  const force = React.useCallback(() => {
    if (!commands) return;
    const next = snapshotView(commands.getSnapshot());
    revisionRef.current = next.manifest.revision;
    setDocument(next);
  }, [commands]);
  React.useEffect(() => {
    if (!commands) return;
    sync();
    // Route tests mount with a partial session; the interval below still covers them.
    const unsubscribe = typeof session?.subscribe === "function" ? session.subscribe(sync) : () => {};
    const timer = window.setInterval(sync, LIVE_DOCUMENT_POLL_MS);
    window.addEventListener("focus", sync);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, [commands, session, sync]);
  return [document, force];
}

export function useLiveDocument(project: LocalProject): [Document, () => void] {
  const [document, force] = useOptionalLiveDocument(project);
  return [document as Document, force];
}

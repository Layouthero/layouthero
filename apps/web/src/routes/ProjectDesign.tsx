import * as React from "react";
import { snapshotView } from "@layouthero/core";
import { createPortal } from "react-dom";
import { ArrowLeft, Save, X } from "lucide-react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { previewCanvasCommand } from "../canvas/connectCanvas";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Button } from "../components/Button";
import { focusCanvas } from "../components/regions.ts";
import { PreviewButton, renameOnProjectList } from "../components/StageProjectBar.tsx";
import { StatePanel } from "../components/StatePanel.tsx";
import { PageBar } from "../editor/PageBar.tsx";
import { PageSettingsDialog } from "../site/PageSettingsDialog.tsx";
import { SiteSettingsDialog } from "../site/SiteSettingsDialog.tsx";
import { DeletePagesDialog, DuplicatePageDialog } from "../editor/PageDialogs.tsx";
import { duplicatePageCommand } from "../canvas/pageActions.ts";
import { StatusBarPortal } from "../components/StatusBar.tsx";
import { StorageStatusLine } from "../editor/StorageStatusLine.tsx";
import { useI18n } from "../i18n/index.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { useEditorSession } from "../editor/useEditorSession";
import {
  readStorageEstimate,
  storageEstimateText,
  type StorageEstimateSnapshot,
} from "../storage/storageEstimate.ts";
import { useAiDockSession } from "../ai/aiDockSession.ts";
import { Design, type DesignAssetPersistence } from "./Design";
import { offlineRuntime } from "../offline/registerOffline.ts";
import { downloadRecovery } from "../editor/recoveryDownload.ts";
import type { Camera } from "../canvas/types.ts";
import { readLastContext, restorableSelection, saveLastContext } from "../lastContext.ts";
import { frameForSelection } from "../play/framePreview.ts";
import { playPath } from "../play/playNavigation.ts";
import { clearEditorReturn, existingSelection, readEditorReturn, saveEditorReturn } from "../play/editorReturn.ts";
import { SaveDetails } from "../components/SaveDetails.tsx";
import { SaveProblemBar } from "../components/StorageRecovery.tsx";
import { DiskConflictDialog } from "../components/DiskConflictDialog.tsx";

const CAMERA_SAVE_DELAY_MS = 250;

export function ProjectDesign() {
  const project = React.useContext(LocalProjectContext);
  return project ? <ProjectCanvas key={project.opened.projectId} project={project} /> : null;
}

function ProjectCanvas({ project }: { project: LocalProject }) {
  const { pageId: routePage } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { commands, session } = project;
  const { t, locale } = useI18n();
  const assistant = useAiDockSession(project.opened.projectId, project.assistant);
  const [document, setDocument] = React.useState(() => snapshotView(commands.getSnapshot()));
  const editor = useEditorSession(commands, session, setDocument);
  const storageState = editor.storage;
  const durableRevision = storageState?.revision ?? null;
  const saveReasonId = React.useId();
  const [storageEstimate, setStorageEstimate] = React.useState<StorageEstimateSnapshot>({
    status: "loading",
  });

  React.useEffect(() => {
    let cancelled = false;
    // Keep showing the previous estimate while the next one is read. Resetting to "loading" on every
    // durable revision swapped a long line for a short one and back, shifting the canvas by a line
    // between pointerdown and pointerup, so a click on the Layers/Inspector buttons was lost.
    void readStorageEstimate().then((snapshot) => {
      if (!cancelled) setStorageEstimate(snapshot);
    });
    return () => {
      cancelled = true;
    };
  }, [durableRevision]);

  // The page list (PageBar) is rendered once, here, into a host element that Design places in its left panel.
  const pagesHost = React.useMemo(() => {
    const host = window.document.createElement("div");
    host.className = "lh-pages-host";
    return host;
  }, []);
  const pagesFocusRequest = React.useRef(false);
  // V5-F11: the window of a page action. The list and the commands of the palette open the same one.
  const [pageWindow, setPageWindow] = React.useState<{ remove: readonly string[] } | { copy: string; broken: readonly string[] } | null>(null);

  // The page whose "Page settings" are open.
  const [settingsPage, setSettingsPage] = React.useState<string | null>(null);
  const [siteSettings, setSiteSettings] = React.useState(false);

  const assetPersistence = React.useMemo<DesignAssetPersistence>(() => ({
    load: () => session.listAssets(),
    save: (draft) => session.putAsset(draft),
    remove: (sha256) => session.deleteAsset(sha256),
    loadBrief: () => session.loadBrief(),
  // A new object makes the editor read the pictures again, after a disk version brought some.
  }), [session, editor.diskReloads]);

  const shownNotice = React.useRef<string | null>(null);
  React.useEffect(() => {
    const stateNotice = (location.state as { notice?: string; done?: boolean } | null)?.notice;
    if (!stateNotice || shownNotice.current === stateNotice) return;
    shownNotice.current = stateNotice;
    editor.notify(stateNotice, (location.state as { done?: boolean }).done ? "done" : "info");
    navigate(location.pathname, { replace: true, state: null });
  }, [editor, location.pathname, location.state, navigate]);

  const pages = document.manifest.pages;
  const requestedNodeId = new URLSearchParams(location.search).get("node");
  const routed = routePage === "overview"
    ? pages[0]
    : pages.find((entry) => entry.id.value === routePage);
  // The open page can leave the project while it is shown: deleted here, by an undo of the step that added it, or by an
  // agent. That is no wrong address. The page asked for opens, else the one seen before, else its neighbor.
  const visited = React.useRef<{ ids: string[]; index: number; next: string | null }>({ ids: [], index: 0, next: null });
  // Asked for but never shown counts too: a copy that an undo took away before it opened. So does the way back of the
  // browser to a page that was here a while ago.
  const left = !routed && routePage !== undefined && [...visited.current.ids, visited.current.next].includes(routePage);
  const existing = (id: string | null | undefined) => pages.find((entry) => entry.id.value === id);
  const page = routed ?? (left
    ? existing(visited.current.next) ??
      existing(visited.current.ids.findLast((id) => existing(id))) ??
      pages[Math.min(visited.current.index, pages.length - 1)]
    : undefined);
  const missingPage = !page && pages.length > 0;
  const pageAfterLeft = left ? page?.id.value : undefined;
  const projectId = project.opened.projectId;

  // "Open file…" imports (or finds) a project: go to it once.
  React.useEffect(() => {
    if (!editor.diskOpenedProjectId || editor.diskOpenedProjectId === projectId) return;
    navigate(`/p/${encodeURIComponent(editor.diskOpenedProjectId)}/design`);
  }, [editor.diskOpenedProjectId, projectId, navigate]);
  const pageKey = page?.id.value ?? null;

  const routedIndex = routed ? pages.indexOf(routed) : -1;
  React.useEffect(() => {
    const id = pages[routedIndex]?.id.value;
    if (id === undefined) return;
    // What was asked for is kept until it is shown: the document changes before the address does.
    const { ids, next } = visited.current;
    visited.current = { ids: ids.at(-1) === id ? ids : [...ids.filter((entry) => entry !== id), id], index: routedIndex, next: next === id ? null : next };
  }, [pages, routedIndex]);
  React.useEffect(() => {
    if (pageAfterLeft) navigate(`/p/${projectId}/design/${pageAfterLeft}`, { replace: true });
  }, [navigate, pageAfterLeft, projectId]);

  React.useEffect(() => {
    if (!missingPage) return;
    const first = pages[0];
    navigate(`/p/${projectId}/design/overview`, {
      replace: true,
      state: first ? { notice: t("projectDesign.pageRecovered", { name: first.name }) } : null,
    });
  }, [missingPage, navigate, projectId, pages, t]);

  // UX02: remember stage/page/camera/selection as a device preference. Navigation-only: nothing
  // here touches the document store, its revision or history.
  const restored = React.useMemo(() => {
    if (!pageKey) return null;
    // Coming back from the prototype preview: the view as it was when the preview was opened.
    const back = readEditorReturn(projectId);
    if (back && back.pageId === pageKey && back.requestedNodeId === requestedNodeId) {
      return {
        fromPlay: true,
        camera: back.camera,
        selection: existingSelection(snapshotView(commands.getSnapshot()), pageKey, back.selection),
      };
    }
    const record = readLastContext(projectId);
    return {
      fromPlay: false,
      camera: record?.pageId === pageKey ? record.camera : undefined,
      selection: restorableSelection(snapshotView(commands.getSnapshot()), pageKey, record),
    };
    // Read once per page entry; later saves must not feed back into the mounted editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, pageKey]);

  // The button that ended the preview went away with it, and so does the panel of a phone in which a page was chosen:
  // the canvas takes the focus, unless something has it already.
  const shownPage = React.useRef(pageKey);
  React.useEffect(() => {
    const left = shownPage.current !== pageKey;
    shownPage.current = pageKey;
    const active = window.document.activeElement;
    if ((left || restored?.fromPlay) && (active === null || active === window.document.body)) focusCanvas();
  }, [restored, pageKey]);

  // Used once: any later visit of Design uses the last context again.
  React.useEffect(() => clearEditorReturn(projectId), [projectId, pageKey]);

  React.useEffect(() => {
    if (pageKey) saveLastContext(projectId, { stage: "design", pageId: pageKey });
  }, [projectId, pageKey]);

  const pendingCamera = React.useRef<{ pageId: string; camera: Camera } | null>(null);
  const cameraTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushCamera = React.useCallback(() => {
    if (cameraTimer.current) clearTimeout(cameraTimer.current);
    cameraTimer.current = null;
    const pending = pendingCamera.current;
    pendingCamera.current = null;
    if (pending) saveLastContext(projectId, { stage: "design", pageId: pending.pageId, camera: pending.camera });
  }, [projectId]);
  React.useEffect(() => flushCamera, [flushCamera, pageKey]);
  const rememberCamera = React.useCallback((camera: Camera) => {
    if (!pageKey) return;
    pendingCamera.current = { pageId: pageKey, camera };
    if (!cameraTimer.current) cameraTimer.current = setTimeout(flushCamera, CAMERA_SAVE_DELAY_MS);
  }, [flushCamera, pageKey]);
  const currentSelection = React.useRef<readonly string[]>([]);
  const shownCamera = React.useRef<Camera | null>(null);
  // A view opened at a layer (from a finding, a comment) is the view to come back to, moved by hand or not.
  React.useEffect(() => {
    if (!requestedNodeId || !pageKey) return;
    return () => {
      if (shownCamera.current) saveLastContext(projectId, { stage: "design", pageId: pageKey, camera: shownCamera.current });
    };
  }, [projectId, pageKey, requestedNodeId]);
  const rememberSelection = React.useCallback((selection: readonly string[]) => {
    currentSelection.current = selection;
    if (pageKey) saveLastContext(projectId, { stage: "design", pageId: pageKey, selection });
  }, [projectId, pageKey]);

  const dirtyForOffline = storageState?.dirty === true;
  React.useEffect(() => {
    offlineRuntime.setDirty(dirtyForOffline);
    return () => offlineRuntime.setDirty(false);
  }, [dirtyForOffline]);

  if (!page) {
    // Only reached when the document has no page at all (a missing id with pages redirects above).
    return (
      <div className="lh-route">
        <StatePanel
          kind="error"
          role="alert"
          title={t("projectDesign.pageMissing")}
          testId="project-page-missing"
          actions={
            <Link to="/projects" className="lh-button lh-button--primary lh-button--comfortable">
              {t("app.backToProjects")}
            </Link>
          }
        >
          <p>{t("projectDesign.pageMissingBody")}</p>
        </StatePanel>
      </div>
    );
  }

  const selectPage = (nextPageId: string) => {
    // The page list lives in Design, which remounts per page: ask it to restore focus to the active row.
    pagesFocusRequest.current = true;
    visited.current.next = nextPageId;
    // The address of a page that has just been deleted is not kept for the way back.
    const gone = routePage !== "overview" && !snapshotView(commands.getSnapshot()).manifest.pages.some((entry) => entry.id.value === routePage);
    navigate(`/p/${project.opened.projectId}/design/${nextPageId}`, { replace: gone });
    window.setTimeout(() => {
      pagesFocusRequest.current = false;
    }, 500);
  };

  // Both write from the stored document, not from what is shown.
  const makeCopy = (pageId: string, confirmed: boolean) => {
    const built = duplicatePageCommand({ document: snapshotView(commands.getSnapshot()), pageId });
    if (!built.ok) return editor.notify(built.message, "error");
    if (built.broken.length > 0 && !confirmed) return setPageWindow({ copy: pageId, broken: built.broken });
    setPageWindow(null);
    const result = editor.apply(built.batch);
    if (!result.ok) return editor.notify(result.error.message, "error");
    editor.notify(t("pages.duplicate.done", { name: built.name }), "done");
    selectPage(built.pageId);
  };
  const deletePages = (ids: readonly string[]) => setPageWindow({ remove: ids });

  // "Prototype preview": start from the selected frame (or the frame around the selection); without
  // one, the preview asks which linked frame to start from.
  const openPrototypePreview = () => {
    const frameId = frameForSelection(snapshotView(commands.getSnapshot()), page.id.value, currentSelection.current);
    saveEditorReturn(projectId, {
      pageId: page.id.value,
      requestedNodeId,
      ...(shownCamera.current ? { camera: shownCamera.current } : {}),
      selection: [...currentSelection.current],
    });
    navigate(playPath(projectId, frameId), { state: { returnTo: `${location.pathname}${location.search}` } });
  };

  const dirty = storageState?.dirty === true;
  const saving = storageState?.status === "saving";
  // In a conflict saving again cannot help: the bar above the work has the ways out.
  const conflict = storageState?.status === "conflict";
  // A file that does not hold the project yet is something to save, also when the browser has it all.
  const fileBehind = editor.diskState.kind === "notWritten" || editor.diskState.kind === "notConnected";
  const saveDisabled = (!dirty && !fileBehind) || saving || conflict;
  const saveDisabledReason = saving
    ? t("projectDesign.saveDisabled.saving")
    : conflict && dirty
      ? t("projectDesign.saveDisabled.conflict")
    : !dirty && !fileBehind
      ? t("projectDesign.saveDisabled.clean")
      : undefined;
  const failed = storageState?.status === "error" || storageState?.status === "conflict";
  const facts = (
    <span className="lh-storage-facts">
      <span>{t("projectDesign.lastRevision", { revision: durableRevision ?? t("projectDesign.none") })}</span>
      <span>{storageEstimateText(storageEstimate, locale)}</span>
    </span>
  );
  const saveButton = (
    <>
      <Button
        size="compact"
        variant="ghost"
        // The app saves by itself and the line at the bottom says so: the button shows only while something waits longer.
        className="lh-bar-save"
        disabled={saveDisabled}
        aria-describedby={saveDisabledReason ? saveReasonId : undefined}
        title={saveDisabledReason ?? t("projectDesign.save")}
        onClick={() => editor.save()}
      >
        <Save size={15} aria-hidden="true" />
        <span className="lh-sr-only">{t("projectDesign.save")}</span>
      </Button>
      {saveDisabledReason && (
        <span id={saveReasonId} className="lh-sr-only">
          {saveDisabledReason}
        </span>
      )}
    </>
  );
  const fromChecks = new URLSearchParams(location.search).get("from") === "checks";
  const leaveChecks = () => {
    const params = new URLSearchParams(location.search);
    params.delete("from");
    params.delete("check");
    navigate(`${location.pathname}${params.size ? `?${params}` : ""}`, { replace: true });
  };
  return (
    <>
      <DiskConflictDialog
        fileName={editor.diskConflict?.fileName ?? null}
        sides={editor.diskConflictSides}
        busy={editor.diskBusy}
        onKeepMine={() => editor.resolveDiskConflict("keepMine")}
        onSaveAs={() => editor.resolveDiskConflict("saveAs")}
        onOpenDisk={() => editor.resolveDiskConflict("openDisk")}
        onCancel={editor.dismissDiskConflict}
      />
      {fromChecks ? (
        // A row above the work, in the page itself: a repair by hand takes its time, so the way back stays, and nothing lies on it.
        <div data-testid="back-to-checks-bar" className="lh-back-bar">
          <Button variant="ghost" size="compact" data-testid="back-to-checks" onClick={() => navigate(`/p/${projectId}/deliver#site-checks-heading`)}>
            <ArrowLeft size={15} aria-hidden="true" />
            {t("siteChecks.back")}
          </Button>
          <button type="button" className="lh-icon-btn" aria-label={t("editor.closeNotice")} title={t("editor.closeNotice")} onClick={leaveChecks}>
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <StatusBarPortal>
        <StorageStatusLine state={storageState} />
        {failed ? null : <SaveDetails>{facts}</SaveDetails>}
      </StatusBarPortal>
      <SaveProblemBar
        session={session}
        projectId={project.opened.projectId}
        state={storageState}
        testId="save-failed"
        onRetry={editor.save}
        facts={facts}
      />
      {createPortal(
        <PageBar
          document={document}
          activePageId={page.id.value}
          canEdit={Boolean(page)}
          onSelectPage={selectPage}
          onApply={editor.apply}
          onNotify={editor.notify}
          onDuplicate={(pageId) => makeCopy(pageId, false)}
          onDeletePages={deletePages}
          onPageSettings={setSettingsPage}
        />,
        pagesHost,
      )}
      <PageSettingsDialog
        pageId={settingsPage}
        document={document}
        assets={assetPersistence}
        onApply={editor.apply}
        onClose={() => setSettingsPage(null)}
        onOpenSiteSettings={() => setSiteSettings(true)}
      />
      <SiteSettingsDialog open={siteSettings} document={document} assets={assetPersistence} onApply={editor.apply} onClose={() => setSiteSettings(false)} />
      <DeletePagesDialog
        open={pageWindow && "remove" in pageWindow ? pageWindow.remove : null}
        document={document}
        activePageId={page.id.value}
        onApply={editor.apply}
        onClose={() => setPageWindow(null)}
        onDone={(nextPageId, message) => {
          setPageWindow(null);
          editor.notify(message, "done");
          selectPage(nextPageId);
        }}
      />
      <DuplicatePageDialog
        broken={pageWindow && "copy" in pageWindow ? pageWindow.broken : null}
        onClose={() => setPageWindow(null)}
        onConfirm={() => pageWindow && "copy" in pageWindow && makeCopy(pageWindow.copy, true)}
      />
      <Design
        key={page.id.value}
        assistantSession={assistant}
        pagesHost={pagesHost}
        pageActions={{ duplicate: () => makeCopy(page.id.value, false), deletePages: () => deletePages([page.id.value]), settings: () => setSettingsPage(page.id.value) }}
        saveAction={{ button: saveButton, disabled: saveDisabled, run: () => editor.save() }}
        previewButton={<PreviewButton onClick={openPrototypePreview} />}
        pagesFocusRequest={pagesFocusRequest}
        document={document}
        pageId={page.id.value}
        initialSelection={requestedNodeId && !restored?.fromPlay ? [requestedNodeId] : restored?.selection}
        initialCamera={requestedNodeId && !restored?.fromPlay ? undefined : restored?.camera}
        cameraRef={shownCamera}
        onCameraChange={rememberCamera}
        onSelectionChange={rememberSelection}
        onPreview={(batch) => previewCanvasCommand(commands, batch)}
        onCommand={editor.apply}
        editor={editor}
        assetPersistence={assetPersistence}
        onNavigate={navigate}
        onOpenLayer={(nextPageId, nodeId) => navigate(`/p/${projectId}/design/${encodeURIComponent(nextPageId)}?node=${encodeURIComponent(nodeId)}`)}
        onDeliver={(part) => navigate(`/p/${projectId}/deliver${part === "images" ? "#deliver-export-areas-heading" : ""}`)}
        onSiteSettings={() => setSiteSettings(true)}
        onRenameProject={() => void renameOnProjectList(session, projectId, `${location.pathname}${location.search}`, navigate)}
        onOpenCopyProject={(projectId, pageId) => navigate(`/p/${projectId}/design/${pageId}`)}
        onDownloadRecovery={() => downloadRecovery(session, project.opened.projectId)}
        onImportLhproj={async (summary) => {
          if (!summary.document.manifest.pages[0]) {
            editor.notify?.(t("projectDesign.import.noPages"), "error");
            return;
          }
          const imported = await session.importArchiveAsNewProject(summary.archiveBytes);
          if (!imported.ok) {
            editor.notify?.(t("projectDesign.import.failed", { message: storageErrorMessage(imported.error) }), "error");
            return;
          }
          const targetPageId = imported.value.document.manifest.pages[0]?.id.value;
          if (!targetPageId) {
            editor.notify?.(t("projectDesign.import.noPages"), "error");
            return;
          }
          navigate(`/p/${imported.value.projectId}/design/${targetPageId}`, {
            state: {
              notice: t("projectDesign.import.done", { title: summary.title, count: summary.assetCount }),
              done: true,
            },
          });
        }}
      />
    </>
  );
}

import * as React from "react";
import { BrowserRouter, Routes, Route, Navigate, matchPath, useLocation, useParams } from "react-router-dom";
import { Shell } from "./components/Shell";
import { StageProjectBar } from "./components/StageProjectBar.tsx";
import { HelpDrawer, type HelpTutorialControls } from "./components/HelpDrawer";
import { StageStripContext } from "./components/shellSlots";
import { OnboardingHints, type TutorialPanelProps } from "./components/OnboardingHints";
import { Projects, NewProject } from "./routes/Projects";
import { Plan } from "./routes/Plan";
import { Play } from "./routes/Play";
import { Explore } from "./routes/Explore";
import { ProjectDesign } from "./routes/ProjectDesign";
import { closeAiDockSession, openAiDockSession, type AiDockSession } from "./ai/aiDockSession.ts";
import { Review } from "./routes/Review";
import { Deliver } from "./routes/Deliver";
import { SettingsConnections } from "./routes/Connections.tsx";
import { SettingsPreferences } from "./routes/Review";
import { InfoNav } from "./components/InfoNav.tsx";
import { useFileDropGuard } from "./components/useFileDropGuard.ts";
import { addOn } from "./extension/addOn";
import { StarterMaterials } from "./routes/StarterMaterials";
import { ProductPage } from "./routes/ProductPage";
import { DocumentStore, snapshotView } from "@layouthero/core";
import { createFollowingStore } from "@layouthero/core";
import { installFlushOnHide } from "./storage/flushOnHide";
import { clearRecoveryCopies, defaultRecoveryStorage, inspectRecovery, type RecoveryInspection } from "./storage/recoveryCopy";
import { RecoveryPrompt, type RecoveryPromptKind } from "./components/RecoveryPrompt";
import { readAppVersion } from "./offline/version";
import { createCheckpointRepository, createProjectSession, type ProjectStorageSession } from "./storage/index";
import { LocalProjectContext, type LocalProject } from "./components/LocalProjectContext";
import { UnsavedWorkBanner, type AbandonedProject } from "./components/UnsavedWorkBanner";
import { OfflineBanner } from "./components/OfflineBanner";
import { ProjectDamaged, ProjectNewerFormat, ProjectNotFound, ProjectOpenFailed, ProjectOpening } from "./components/ProjectUnavailable";
import { ViewErrorBoundary, ViewFaultProbe } from "./components/ViewErrorBoundary";
import { SupportDialog } from "./support/SupportDialog";
import { rememberProjectContent } from "./support/crashDiagnostics";
import { StorageCompatibilityBanner, StorageEditingGate, useStorageCapabilityState } from "./components/StorageCompatibilityBanner";
import { editingGate } from "./storage/storageCapabilityStore";
import { designStagePath, readLastContext, resolveGenericTarget, saveLastContext, STAGE_KEYS, type StageKey } from "./lastContext.ts";
import { resolveTheme, updatePreferences, usePreferences } from "./preferences";
import { useMarkProjectOpened } from "./projects/useMarkProjectOpened.ts";
import { translateNow, useI18n } from "./i18n/index.ts";
import { missingFeatures } from "./storage/serialization";
import {
  TUTORIAL_STEPS,
  advanceTutorialRecord,
  currentTutorialStep,
  isTutorialVisible,
  pauseTutorialRecord,
  readTutorialRecord,
  resumeTutorialRecord,
  saveTutorialRecord,
} from "./tutorial";

/** Opened project waiting for the owner to decide about a close-time recovery copy. */
interface RecoveryDecision {
  inspection: RecoveryPromptKind;
  restore: () => Promise<boolean>;
  discard: () => void;
}

type ProjectLoad =
  | { id: string; value: LocalProject }
  | { id: string; recovery: RecoveryDecision }
  | { id: string; error: "not-found" | "open-failed" | "newer-format" | "damaged"; features?: string[] };

/**
 * Generic `/p/:projectId` (UX02): restore the last valid stage/page for this device, or open Design
 * on the first page. One replace-navigation to an explicit route, so back never returns here.
 */
function ProjectEntry() {
  const project = React.useContext(LocalProjectContext);
  const { t } = useI18n();
  if (!project) return null;
  const { projectId } = project.opened;
  const document = snapshotView(project.commands.getSnapshot());
  const target = resolveGenericTarget(projectId, document, readLastContext(projectId));
  const first = document.manifest.pages[0];
  const notice = target.recovered && first
    ? t("projectDesign.pageRecovered", { name: first.name })
    : undefined;
  return <Navigate to={target.path} replace state={notice ? { notice } : null} />;
}

/** An address the app does not know: the project list, and a word about why. */
function UnknownAddress() {
  const { t } = useI18n();
  return <Navigate to="/projects" replace state={{ notice: t("app.unknownAddress"), info: true }} />;
}

/** A page the open project does not have: its Design, and a word about why. */
function UnknownProjectAddress() {
  const { projectId = "" } = useParams();
  const { t } = useI18n();
  return <Navigate to={designStagePath(projectId)} replace state={{ notice: t("app.unknownProjectAddress") }} />;
}

/** The short address of Design, like the other stages have: the page that was open last. */
function DesignEntry() {
  const { projectId = "" } = useParams();
  return <Navigate to={designStagePath(projectId)} replace />;
}

/** Remember the stage of explicit non-Design routes (Design records itself with its page). */
function useRememberStage(projectId: string | null, ready: boolean) {
  const pathname = useLocation().pathname;
  React.useEffect(() => {
    if (!projectId || !ready) return;
    const stage = matchPath("/p/:projectId/:stage", pathname)?.params.stage;
    if (stage && stage !== "design" && (STAGE_KEYS as readonly string[]).includes(stage)) {
      saveLastContext(projectId, { stage: stage as StageKey });
    }
  }, [projectId, ready, pathname]);
}

function Workspace({ theme, onThemeToggle, onOpenHelp, helpButtonRef, isHelpOpen, tutorial }: {
  theme: "light" | "dark";
  onThemeToggle: () => void;
  onOpenHelp?: () => void;
  helpButtonRef?: React.RefObject<HTMLButtonElement | null>;
  isHelpOpen?: boolean;
  tutorial?: TutorialPanelProps | null;
}) {
  const id = matchPath("/p/:projectId/*", useLocation().pathname)?.params.projectId;
  const capability = useStorageCapabilityState();
  const gate = editingGate(capability);
  const [load, setLoad] = React.useState<ProjectLoad | null>(null);
  // Bumped by "Try again" on the open-failed state: re-runs the open below.
  const [openAttempt, setOpenAttempt] = React.useState(0);
  // Bumped when the open project gets another store, so every view starts from it.
  const [viewGeneration, setViewGeneration] = React.useState(0);
  const [abandoned, setAbandoned] = React.useState<AbandonedProject[]>([]);
  const abandonedRef = React.useRef(abandoned);
  abandonedRef.current = abandoned;

  React.useEffect(() => {
    if (!id) {
      setLoad(null);
      return;
    }
    if (gate !== "ready") return;
    const repository = createCheckpointRepository();
    let active = true;
    let session: ProjectStorageSession | undefined;
    let assistant: AiDockSession | undefined;
    let title = id;
    const warnIfUnsaved = (event: BeforeUnloadEvent) => {
      if (!session?.getState()?.dirty && !session?.hasPendingBriefWrite()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnIfUnsaved);
    const recoveryStorage = defaultRecoveryStorage();
    const sessionId = repository.getTabId();
    const removeFlushOnHide = installFlushOnHide(() => session, window, document, {
      storage: recoveryStorage,
      sessionId,
      appVersion: readAppVersion(),
    });
    void repository.open(id).then((result) => {
      if (!active) return;
      if (!result.ok) {
        setLoad({
          id,
          features: missingFeatures(result.error.details),
          error:
            result.error.code === "NOT_FOUND"
              ? "not-found"
              : result.error.code === "UNSUPPORTED_NEWER_FORMAT" || result.error.code === "DB_NEWER"
                ? "newer-format"
                : result.error.code === "CORRUPTED_DATA"
                  ? "damaged"
                  : "open-failed",
        });
        return;
      }
      const opened = result.value;
      title = opened.title;
      // Mounts the editor. `restore` carries the store holding the recovered state; it is applied
      // as a normal unsaved edit and saved through the regular session path.
      const mount = (commands: DocumentStore, restoredFrom?: string) => {
        const created = createProjectSession({
          repository,
          projectId: id,
          initialProject: opened,
          // After a durable save the close-time copy of this tab is obsolete.
          onDurableSave: () => clearRecoveryCopies(recoveryStorage, id, sessionId),
        });
        session = created;
        assistant = openAiDockSession(id);
        if (restoredFrom !== undefined) {
          created.markDirty(commands.getDocument(), commands.exportHistory(), opened.namedPoints);
          void created.save().then((saved) => {
            if (saved.ok) {
              try {
                recoveryStorage?.removeItem(restoredFrom);
              } catch {
                // The copy is older than the durable revision now and is dropped on the next open.
              }
            }
          });
        }
        const replaceCommands = (next: DocumentStore) => {
          setLoad((now) => (now && "value" in now && now.value.session === created ? { id, value: { ...now.value, commands: next } } : now));
          setViewGeneration((count) => count + 1);
        };
        setLoad({ id, value: { opened, commands, session: created, assistant, replaceCommands } });
      };
      const openDurable = () =>
        mount(createFollowingStore({ document: opened.document, history: opened.history ?? undefined }));
      const inspection: RecoveryInspection = inspectRecovery(recoveryStorage, {
        projectId: id,
        revision: opened.revision,
        document: opened.document,
        history: opened.history,
      });
      if (inspection.status === "none") {
        openDurable();
        return;
      }
      const discard = () => {
        // A copy from a newer build is only acknowledged: it stays stored for that build.
        if (inspection.status !== "newer-format") clearRecoveryCopies(recoveryStorage, id);
        openDurable();
      };
      setLoad({
        id,
        recovery: {
          inspection,
          restore: async () => {
            if (inspection.status !== "offer") return false;
            try {
              mount(inspection.buildStore(), inspection.key);
              return true;
            } catch (cause) {
              // The durable version stays untouched; say so instead of failing silently.
              const reason = cause instanceof Error ? cause.message : String(cause);
              setLoad({
                id,
                recovery: { inspection: { status: "corrupt", reason }, restore: async () => false, discard },
              });
              return false;
            }
          },
          discard,
        },
      });
    });
    return () => {
      active = false;
      if (assistant) closeAiDockSession(id, assistant);
      window.removeEventListener("beforeunload", warnIfUnsaved);
      removeFlushOnHide();
      const closingSession = session;
      // An in-flight brief write must commit before the repository closes (it would be aborted).
      const closeFor = async (leftSession: ProjectStorageSession) => {
        await leftSession.whenBriefWritesSettled();
        leftSession.dispose();
        return repository.close();
      };
      if (closingSession?.getState()?.dirty) {
        // Never drop a pending write silently: a failed save keeps the session (and its unsaved
        // document) alive and visible in the "unsaved elsewhere" banner until retried.
        const keep = () =>
          setAbandoned((current) => [...current, { id, title, session: closingSession, close: () => closeFor(closingSession) }]);
        void closingSession.save().then((result) => (result.ok ? closeFor(closingSession) : keep()), keep);
      } else if (closingSession) {
        void closeFor(closingSession);
      } else {
        void repository.close();
      }
    };
  }, [id, gate, openAttempt]);

  // Abandoned work (left project, failed save): still warn on tab close and keep trying to flush it.
  React.useEffect(() => {
    if (abandoned.length === 0) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const flush = () => {
      for (const entry of abandonedRef.current) void entry.session.save();
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("pagehide", flush);
    };
  }, [abandoned.length]);

  const current = id && load?.id === id ? load : null;
  const opened = current && "value" in current ? current.value : null;
  const recovery = current && "recovery" in current ? current.recovery : null;
  // SE07/GO11: reports must be able to remove this project's names, also after the view has crashed.
  React.useEffect(() => {
    if (opened) rememberProjectContent(opened.opened.projectId, () => [opened.opened.title, snapshotView(opened.commands.getSnapshot())]);
  }, [opened]);
  useRememberStage(id ?? null, opened !== null);
  useMarkProjectOpened(id ?? null, opened !== null);

  // Stage switch: write the pending change now instead of after the autosave debounce, so the
  // next stage (and a reload right after it) starts from the stored revision. A failure stays on
  // the session (dirty + error) and is shown by the banner below.
  const pathname = useLocation().pathname;
  const openedSession = opened?.session ?? null;
  React.useEffect(
    () => () => {
      if (openedSession?.getState()?.dirty) void openedSession.save();
    },
    [pathname, openedSession],
  );
  const header = opened
    ? { id, name: opened.opened.title, branch: "main" }
    : { name: "", branch: "main", unavailable: (current !== null && "error" in current) || undefined };

  // The steps are a strip in the page, so they cover nothing: under the title of a stage, over the canvas of Design.
  // Play has nothing but the prototype.
  const stagePage = /\/(plan|explore|review|deliver)(\/|$)/.test(pathname);
  const steps = opened && tutorial && !/\/play(\/|$)/.test(pathname) ? <OnboardingHints onDismiss={() => {}} tutorial={tutorial} /> : null;

  return (
    <LocalProjectContext.Provider value={opened}>
      <StageStripContext.Provider value={stagePage ? steps : null}>
      <Shell
        project={header}
        theme={theme}
        onThemeToggle={onThemeToggle}
        onOpenHelp={onOpenHelp}
        helpButtonRef={helpButtonRef}
        isHelpOpen={isHelpOpen}
        notices={
          <>
            <StorageCompatibilityBanner />
            <OfflineBanner />
            <UnsavedWorkBanner
              current={openedSession}
              showCurrent={!/\/(design|plan)(\/|$)/.test(pathname)}
              abandoned={abandoned}
              onResolved={(entry) => setAbandoned((list) => list.filter((item) => item !== entry))}
            />
          </>
        }
      >
        {id ? null : <InfoNav />}
        <StageProjectBar />
        {stagePage ? null : steps}
        {id && gate !== "ready" ? (
          <StorageEditingGate />
        ) : id && !opened ? (
          recovery ? (
            <RecoveryPrompt
              inspection={recovery.inspection}
              onRestore={() => void recovery.restore()}
              onDiscard={recovery.discard}
              onAcknowledge={recovery.discard}
            />
          ) : current && "error" in current ? (
            current.error === "not-found" ? (
              <ProjectNotFound projectId={id} />
            ) : current.error === "newer-format" ? (
              <ProjectNewerFormat features={current.features} />
            ) : current.error === "damaged" ? (
              <ProjectDamaged projectId={id} />
            ) : (
              <ProjectOpenFailed
                onRetry={() => {
                  setLoad(null);
                  setOpenAttempt((count) => count + 1);
                }}
              />
            )
          ) : <ProjectOpening />
        ) : (
          <Routes key={viewGeneration}>
            <Route path="/" element={<Navigate to="/projects" replace />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/projects/new" element={<StorageEditingGate><NewProject /></StorageEditingGate>} />
            <Route path="/p/:projectId" element={<StorageEditingGate><ProjectEntry /></StorageEditingGate>} />
            <Route path="/p/:projectId/design" element={<DesignEntry />} />
            <Route path="/p/:projectId/plan" element={<StorageEditingGate><Plan /></StorageEditingGate>} />
            <Route path="/p/:projectId/play" element={<StorageEditingGate><Play /></StorageEditingGate>} />
            <Route path="/p/:projectId/explore" element={<StorageEditingGate><Explore /></StorageEditingGate>} />
            <Route path="/p/:projectId/design/:pageId" element={<StorageEditingGate><ProjectDesign /></StorageEditingGate>} />
            <Route path="/p/:projectId/review" element={<StorageEditingGate><Review /></StorageEditingGate>} />
            <Route path="/p/:projectId/deliver" element={<StorageEditingGate><Deliver /></StorageEditingGate>} />
            <Route path="/settings/connections" element={<SettingsConnections />} />
            <Route path="/settings/preferences" element={<SettingsPreferences />} />
            {addOn.page ? <Route path={addOn.page.path} element={<addOn.page.Page />} /> : null}
            <Route path="/starter-materials" element={<StarterMaterials />} />
            <Route path="/product" element={<ProductPage />} />
            <Route path="/p/:projectId/*" element={<UnknownProjectAddress />} />
            <Route path="*" element={<UnknownAddress />} />
          </Routes>
        )}
      </Shell>
      </StageStripContext.Provider>
    </LocalProjectContext.Provider>
  );
}

function titleForPath(pathname: string, projectName?: string): string {
  const prefix = projectName ? `${projectName} — ` : "";
  if (pathname === "/projects/new") return `LayoutHero — ${translateNow("title.newProject")}`;
  if (pathname === "/projects") return `LayoutHero — ${translateNow("title.projects")}`;
  if (pathname.includes("/plan")) return `LayoutHero — ${prefix}Plan`;
  if (pathname.includes("/explore")) return `LayoutHero — ${prefix}Explore`;
  if (pathname.includes("/design")) return `LayoutHero — ${prefix}Design`;
  if (pathname.includes("/review")) return `LayoutHero — ${prefix}Review`;
  if (pathname.includes("/deliver")) return `LayoutHero — ${prefix}Deliver`;
  if (pathname === "/settings/connections") return `LayoutHero — ${translateNow("title.connections")}`;
  if (pathname === "/settings/preferences") return `LayoutHero — ${translateNow("title.preferences")}`;
  if (addOn.page && pathname === addOn.page.path) return `LayoutHero — ${translateNow(addOn.page.label)}`;
  return "LayoutHero";
}

function AppContent() {
  const { t, locale } = useI18n();
  const preferences = usePreferences();
  const theme = resolveTheme(preferences.theme);
  const location = useLocation();
  const projectId = matchPath("/p/:projectId/*", location.pathname)?.params.projectId ?? null;
  const [helpDrawerOpen, setHelpDrawerOpen] = React.useState(false);
  const helpButtonRef = React.useRef<HTMLButtonElement>(null);
  const [supportOpen, setSupportOpen] = React.useState(false);
  const [, refreshTutorial] = React.useReducer((count: number) => count + 1, 0);

  React.useEffect(() => {
    document.title = titleForPath(location.pathname);
  }, [location.pathname, locale]);

  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.body.classList.toggle("dark", theme === "dark");
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.themePreference = preferences.theme;
    document.documentElement.dataset.density = preferences.density;
  }, [preferences, theme]);

  const onDesignStage = matchPath("/p/:projectId/design/*", location.pathname) !== null;
  const tutorialRecord = projectId ? readTutorialRecord(projectId) : null;
  const tutorialStepIndex = currentTutorialStep(tutorialRecord);
  const tutorialVisible = projectId !== null && isTutorialVisible(tutorialRecord);
  const activeStep = TUTORIAL_STEPS[tutorialStepIndex] ?? TUTORIAL_STEPS[0]!;

  const tutorialPanel = tutorialVisible && projectId
    ? {
        step: tutorialStepIndex,
        totalSteps: TUTORIAL_STEPS.length,
        title: t(activeStep.titleKey),
        body: t((onDesignStage && activeStep.bodyInDesignKey) || activeStep.bodyKey),
        onNext: () => {
          saveTutorialRecord(projectId, advanceTutorialRecord(tutorialRecord));
          refreshTutorial();
        },
        onSkip: () => {
          // Leaving keeps the step: Help goes on from there.
          saveTutorialRecord(projectId, pauseTutorialRecord(tutorialStepIndex));
          refreshTutorial();
        },
      }
    : null;

  const helpTutorial: HelpTutorialControls | null = projectId
    ? {
        status: tutorialRecord ? tutorialRecord.status : "not-started",
        step: tutorialStepIndex,
        totalSteps: TUTORIAL_STEPS.length,
        onResume: () => {
          saveTutorialRecord(projectId, resumeTutorialRecord(tutorialRecord));
          refreshTutorial();
          setHelpDrawerOpen(false);
        },
      }
    : null;

  const handleThemeToggle = () => {
    updatePreferences({ theme: theme === "dark" ? "light" : "dark" });
  };

  const alone = addOn.standalonePage?.(location.pathname);
  if (alone) return alone;
  return (
    <>
      <Workspace
        theme={theme}
        onThemeToggle={handleThemeToggle}
        onOpenHelp={() => setHelpDrawerOpen(true)}
        helpButtonRef={helpButtonRef}
        isHelpOpen={helpDrawerOpen}
        tutorial={tutorialPanel}
      />
      {helpDrawerOpen && (
        <HelpDrawer
          isOpen={helpDrawerOpen}
          onClose={() => setHelpDrawerOpen(false)}
          triggerRef={helpButtonRef}
          tutorial={helpTutorial}
          onReportProblem={() => {
            setHelpDrawerOpen(false);
            setSupportOpen(true);
          }}
        />
      )}
      {supportOpen ? <SupportDialog onClose={() => setSupportOpen(false)} /> : null}
    </>
  );
}

export default function App() {
  useFileDropGuard();
  return (
    <BrowserRouter>
      <ViewErrorBoundary scope="shell" label={translateNow("app.shellLabel")}>
        <ViewFaultProbe scope="shell" />
        <AppContent />
      </ViewErrorBoundary>
    </BrowserRouter>
  );
}

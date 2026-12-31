import * as React from "react";
import { useContext, useMemo, useState } from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { Link, useLocation, useParams } from "react-router-dom";
import { AppWindow, FileText, Layers, ListChecks, Play, Route, Scale, Users } from "lucide-react";
import {
  addAction,
  addAudience,
  addRequirement,
  addScenario,
  addScreenForRequirement,
  createEmptyBrief,
  currentAcceptedDecisions,
  isUntouchedStarterBrief,
  linkScreenFrame,
  removeAudience,
  removeRequirement,
  removeScenario,
  renameRequirement,
  updateBriefSummary,
  addStateException,
  removeStateException,
  resolveRequirementReview,
  supersedeDecision,
  addDecision,
  updateAudience,
  updateRequirementAcceptance,
  updateScenario,
  validateBriefGraph,
  type BriefDocument,
  type BriefPriority,
  snapshotView,
  type Document,
} from "@layouthero/core";
import { evaluateDocumentStateCoverage } from "@layouthero/quality";
import { Button } from "../components/Button";
import { StageLayout } from "../components/StageLayout";
import { StatePanel } from "../components/StatePanel";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { briefNumber } from "../i18n/engineMessages.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { TechnicalDetails } from "../components/TechnicalDetails";
import { createFrameCommand } from "../canvas/frameCommand.ts";
import { newFrameGrids } from "../canvas/viewPreferences.ts";
import type { CanvasBatch } from "../canvas/types.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { useFrameRenderer } from "../play/useFrameRenderer.ts";
import { PlanEmptyPart, PlanIssues, PlanReadView, decisionSource, isBlankBrief, type PlanPart } from "./PlanRead.tsx";
import { PlanStateCoverage } from "./PlanStateCoverage";
import { useOptionalLiveDocument } from "./useLiveDocument.ts";
import { playPath } from "../play/playNavigation.ts";
import { loadProjectBrief, type BriefStorage, type LoadedBrief } from "../storage/projectBrief.ts";
import type { StorageError, StorageResult } from "../storage/types.ts";

interface FrameOption {
  id: string;
  name: string;
}


function collectFrames(document: Document | null): FrameOption[] {
  if (!document) return [];
  const frames: FrameOption[] = [];
  const seen = new Set<string>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind === "frame" && !seen.has(node.id.value)) {
        seen.add(node.id.value);
        frames.push({ id: node.id.value, name: layerLabel(node.name) });
      }
    }
  }
  return frames;
}

function domKey(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "-");
}

interface RequirementTitleInputProps {
  id: string;
  testId: string;
  committed: string;
  onCommit: (title: string) => void;
}

/**
 * True once the plan is being left. The browser's "back" takes a field away without a blur, so a field that is
 * still being typed into keeps its words then.
 */
const PlanLeftContext = React.createContext<React.RefObject<boolean> | null>(null);

// Draft-while-typing, commit on blur/Enter, Escape reverts: one brief version per committed edit.
const RequirementTitleInput: React.FC<RequirementTitleInputProps> = ({ id, testId, committed, onCommit }) => {
  const [draft, setDraft] = useState(committed);
  // Re-sync only when the committed value really changed. A mount-time sync would overwrite a
  // draft typed before the first passive effects flushed (the editor now mounts after an async load).
  const seenCommitted = React.useRef(committed);
  React.useEffect(() => {
    if (seenCommitted.current === committed) return;
    seenCommitted.current = committed;
    setDraft(committed);
  }, [committed]);
  const commit = (value: string) => {
    if (value !== committed) onCommit(value);
  };
  const left = React.useContext(PlanLeftContext);
  const flush = React.useRef(() => {});
  flush.current = () => commit(draft);
  React.useEffect(
    () => () => {
      // Only then: a field that goes because its entry was removed has nothing left to write to.
      if (left?.current) flush.current();
    },
    [left],
  );
  return (
    <input
      id={id}
      className="lh-inspector-input"
      data-testid={testId}
      value={draft}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={(event) => commit(event.currentTarget.value)}
      onKeyDown={(event) => {
        // Enter and Escape that only end a composed character, as in Japanese, belong to the input method.
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") {
          event.preventDefault();
          commit(event.currentTarget.value);
        } else if (event.key === "Escape") {
          event.preventDefault();
          setDraft(committed);
        }
      }}
    />
  );
};

/**
 * The form that adds an entry. Open where the part is empty when the view opens, closed where it only
 * continues a list; after that the person decides, so adding several entries does not close it.
 */
const AddForm: React.FC<{ title: string; startOpen: boolean; onSubmit: (event: React.FormEvent<HTMLFormElement>) => void; children: React.ReactNode }> = ({ title, startOpen, onSubmit, children }) => {
  const [open] = useState(startOpen);
  return (
    <details className="lh-plan-add" open={open}>
      <summary>{title}</summary>
      <form className="lh-brief-form" onSubmit={onSubmit}>
        {children}
      </form>
    </details>
  );
};

/**
 * Loads the project brief from the project (IndexedDB, D21) before showing the editor, so an
 * edit can never race the first read. Without a project session (no storage) the brief is
 * in memory only.
 */
export const Plan: React.FC = () => {
  const { t } = useI18n();
  const { projectId } = useParams();
  const project = useContext(LocalProjectContext);
  const session: BriefStorage | null =
    project && typeof project.session?.loadBrief === "function" ? project.session : null;
  const title = project?.opened.title ?? t("projects.new.title");
  const [loaded, setLoaded] = useState<{ key: string; result: StorageResult<LoadedBrief> } | null>(null);
  const loadKey = `${projectId ?? "default"}`;
  const [loadAttempt, setLoadAttempt] = useState(0);

  React.useEffect(() => {
    if (!session) return;
    let cancelled = false;
    setLoaded(null);
    void loadProjectBrief(session, projectId ?? "default", title).then((result) => {
      if (!cancelled) setLoaded({ key: loadKey, result });
    });
    return () => {
      cancelled = true;
    };
    // The title only seeds a new empty brief; changing it must not reload an open editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, loadKey, loadAttempt]);

  if (!session) {
    return (
      <PlanEditor
        key={loadKey}
        session={null}
        initial={{ brief: createEmptyBrief(title), revision: null, readOnly: false, notice: null }}
      />
    );
  }
  if (!loaded || loaded.key !== loadKey) {
    return (
      <StageLayout name="plan" title={t("plan.title")} subtitle={t("plan.subtitle")}>
        <StatePanel kind="loading" headingLevel={2} role="status" title={t("plan.briefLoadingTitle")} testId="brief-loading">
          <p>{t("plan.briefLoading")}</p>
        </StatePanel>
      </StageLayout>
    );
  }
  if (!loaded.result.ok) {
    return (
      <StageLayout name="plan" title={t("plan.title")} subtitle={t("plan.subtitle")}>
        <StatePanel
          kind="error"
          headingLevel={2}
          role="alert"
          title={t("plan.briefLoadErrorTitle")}
          testId="brief-load-error"
          actions={
            <Button variant="primary" data-testid="brief-load-retry" onClick={() => setLoadAttempt((count) => count + 1)}>
              {t("plan.briefLoadRetry")}
            </Button>
          }
        >
          <p>{t("plan.briefLoadError", { message: storageErrorMessage(loaded.result.error) })}</p>
          <TechnicalDetails text={loaded.result.error.message} />
        </StatePanel>
      </StageLayout>
    );
  }
  return <PlanEditor key={loadKey} session={session} initial={loaded.result.value} />;
};

interface PlanEditorProps {
  session: BriefStorage | null;
  initial: LoadedBrief;
}

const PlanEditor: React.FC<PlanEditorProps> = ({ session, initial }) => {
  const { t } = useI18n();
  const project = useContext(LocalProjectContext);
  // The document is live: a frame created here or in Design shows up without reopening the route.
  const [document, refreshDocument] = useOptionalLiveDocument(project);
  const frames = useMemo(() => collectFrames(document), [document]);
  const { draw: drawFrame } = useFrameRenderer(project);
  const drawSmall = React.useCallback((frameId: string) => drawFrame(frameId, { maxScale: 1 }), [drawFrame]);
  const { projectId: routeProjectId } = useParams();
  const location = useLocation();
  const [brief, setBriefState] = useState<BriefDocument>(initial.brief);
  const [saveError, setSaveError] = useState<StorageError | null>(null);
  // What is durably stored. The version label shows this, never the unsaved edit, so it cannot
  // claim "Brief version: 2" before the write has committed (a reload right then would lose it).
  const [stored, setStored] = useState<{ version: number; title: string }>({
    version: initial.brief.version,
    title: initial.brief.title,
  });
  const [pendingWrites, setPendingWrites] = useState(0);
  const initialBriefRef = React.useRef(initial.brief);
  const revisionRef = React.useRef<number | null>(initial.revision);
  const writeQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const latestBriefRef = React.useRef(brief);
  latestBriefRef.current = brief;
  const readOnly = initial.readOnly;
  // Edit stays the default: a stored brief is a working document, and a read-only brief must still
  // show its disabled controls. Read is a presentation of the same state, never a copy of it.
  const [mode, setMode] = useState<"read" | "edit">("read");
  const [newDecision, setNewDecision] = useState("");
  const [newDecisionRationale, setNewDecisionRationale] = useState("");
  const [newActionFrom, setNewActionFrom] = useState("");
  const [newActionTo, setNewActionTo] = useState("");
  const [newActionName, setNewActionName] = useState("");
  const [newActionRequirement, setNewActionRequirement] = useState("");
  const [newReqTitle, setNewReqTitle] = useState("");
  const [newReqPriority, setNewReqPriority] = useState<BriefPriority>("should");
  const [newReqAcceptance, setNewReqAcceptance] = useState("");
  const [newAudienceName, setNewAudienceName] = useState("");
  const [newAudienceJobs, setNewAudienceJobs] = useState("");
  const [newScenarioTitle, setNewScenarioTitle] = useState("");
  const [newScenarioPersona, setNewScenarioPersona] = useState("");
  const reqTitleId = React.useId();
  const reqPriorityId = React.useId();
  const reqAcceptanceId = React.useId();
  const audienceNameId = React.useId();
  const audienceJobsId = React.useId();
  const scenarioTitleId = React.useId();
  const scenarioPersonaId = React.useId();
  const decisionInputId = React.useId();
  const rationaleInputId = React.useId();
  const actionFromId = React.useId();
  const actionToId = React.useId();
  const actionNameId = React.useId();
  const actionRequirementId = React.useId();

  // Writes are serialized so each one carries the revision returned by the previous one. A
  // failure stays visible (alert below and the session's save status) until a write succeeds.
  const persist = React.useCallback(
    (next: BriefDocument, force = false) => {
      if (!session || readOnly) return;
      setPendingWrites((count) => count + 1);
      writeQueueRef.current = writeQueueRef.current.then(async () => {
        const result = await session.saveBrief(next, force ? undefined : revisionRef.current);
        if (result.ok) {
          revisionRef.current = result.value.revision;
          setStored({ version: next.version, title: next.title });
          setSaveError(null);
        } else {
          setSaveError(result.error);
        }
        setPendingWrites((count) => count - 1);
      });
    },
    [session, readOnly],
  );
  React.useEffect(() => {
    if (brief === initialBriefRef.current) return;
    persist(brief);
  }, [brief, persist]);
  // An effect of the plan is taken down before those of its fields: what they still hold goes straight to storage.
  const left = React.useRef(false);
  React.useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  const setBrief = React.useCallback(
    (next: BriefDocument) => (left.current ? persist(next) : setBriefState(next)),
    [persist],
  );
  // A brief write that has not committed yet: closing the tab now would lose it, so ask first.
  React.useEffect(() => {
    if (pendingWrites <= 0 && !saveError) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pendingWrites, saveError]);
  const briefConflict = saveError?.code === "REVISION_CONFLICT" || saveError?.code === "TAB_CONFLICT";

  const validation = useMemo(
    () => validateBriefGraph(brief, { knownFrameIds: frames.map((frame) => frame.id) }),
    [brief, frames],
  );
  const stateOptions = useMemo(
    () =>
      brief.screens.flatMap((screen) =>
        screen.states.map((state) => ({
          id: state.id,
          label: `${screen.name}: ${state.name}`,
        })),
      ),
    [brief.screens],
  );
  const activeDecisions = currentAcceptedDecisions(brief);
  const activeDecision = activeDecisions[0] ?? null;
  const updateTitle = (requirementId: string, title: string) => setBrief(renameRequirement(brief, requirementId, title));
  const updateAcceptance = (requirementId: string, acceptance: string) =>
    setBrief(updateRequirementAcceptance(brief, requirementId, acceptance));
  const markReviewed = (requirementId: string) => setBrief(resolveRequirementReview(brief, requirementId));
  const updateFrame = (screenId: string, frameId: string | null) =>
    setBrief(linkScreenFrame(brief, screenId, frameId));
  // Repair never guesses a frame: it drops the dead link; a new frame or another one is chosen below.
  const unlinkFrame = (screenId: string) => updateFrame(screenId, null);
  const designPathOf = (frameId: string): string | null => {
    const page = document?.manifest.pages.find((entry) => entry.nodes.some((node) => node.id.value === frameId));
    return page && routeProjectId
      ? `/p/${routeProjectId}/design/${encodeURIComponent(page.id.value)}?node=${encodeURIComponent(frameId)}`
      : null;
  };
  const stateCoverage = useMemo(
    () => (document ? evaluateDocumentStateCoverage(brief, document) : null),
    [brief, document],
  );
  const declareStateException = (stateId: string, reason: string) =>
    setBrief(addStateException(brief, { stateId, reason, author: "local-owner" }));
  const dropStateException = (stateId: string) => setBrief(removeStateException(brief, stateId));
  const [frameNotice, setFrameNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const [stateNotice, setStateNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  /** Applies one frame batch (one revision, one undo step) and hands it to the save session. Returns the refusal, or null. */
  const commitFrame = (open: LocalProject, batch: CanvasBatch): string | null => {
    const applied = open.commands.applyBatch(batch);
    if (!applied.ok) return t("plan.createFrameError", { message: commandErrorText(applied.error) });
    const session = open.session;
    if (session && typeof session.markDirty === "function") {
      const points = typeof session.getNamedPoints === "function" ? session.getNamedPoints() : undefined;
      session.markDirty(snapshotView(open.commands.getSnapshot()), open.commands.exportHistory(), points);
    }
    refreshDocument();
    return null;
  };

  /**
   * M6-02.02: a missing state of a screen that has a frame gets its own frame "<frame> – <state>",
   * which coverage recognises as evidence. It reads the current snapshot, so a second press finds the
   * state covered and creates nothing.
   */
  const createStateFrame = (screenId: string, stateId: string) => {
    if (!project || readOnly) return;
    const current = snapshotView(project.commands.getSnapshot());
    const entry = evaluateDocumentStateCoverage(brief, current).frames.find((frame) => frame.screenId === screenId);
    const state = entry?.states.find((candidate) => candidate.stateId === stateId);
    if (!entry?.frameExists || !state) return;
    if (state.evidence) {
      setStateNotice({ kind: "ok", text: t("plan.createStateFrameExists", { state: state.stateName, name: state.evidence.name }) });
      return;
    }
    const page = current.manifest.pages.find((candidate) => candidate.nodes.some((node) => node.id.value === entry.frameId))!;
    const source = page.nodes.find((node) => node.id.value === entry.frameId)!;
    const right = page.nodes
      .filter((node) => node.parent_id === null)
      .reduce((max, node) => Math.max(max, node.geometry.x + node.geometry.width), 0);
    const name = `${entry.frameName} – ${state.stateName}`;
    const built = createFrameCommand({
      document: current,
      pageId: page.id.value,
      name,
      geometry: { x: right + 80, y: source.geometry.y, width: source.geometry.width, height: source.geometry.height },
      grids: newFrameGrids(source.geometry.width, source.geometry.height),
    });
    if (!built.ok) {
      setStateNotice({ kind: "error", text: t("plan.createFrameError", { message: built.message }) });
      return;
    }
    const refused = commitFrame(project, built.batch);
    setStateNotice(
      refused
        ? { kind: "error", text: refused }
        : { kind: "ok", text: t("plan.createStateFrameDone", { state: state.stateName, name }) },
    );
  };

  /**
   * M6-02.02: creates the requirement's frame in the real document (one command batch, so one undo
   * step) and links it to the requirement's screen. Idempotent: a requirement whose screen already
   * has an existing frame is left alone, so a retry never makes a second frame.
   */
  const createFrameFromRequirement = (requirementId: string) => {
    // A plan that can no longer be saved would leave the new frame with no link to it.
    if (!project || readOnly || briefConflict) return;
    const requirement = brief.requirements.find((entry) => entry.id === requirementId);
    if (!requirement) return;
    const current = snapshotView(project.commands.getSnapshot());
    const existingIds = new Set(collectFrames(current).map((frame) => frame.id));
    const withScreen = addScreenForRequirement(brief, requirementId, {
      states: [
        { key: "default", name: t("plan.newScreenState.default"), critical: true, required: true },
        { key: "empty", name: t("plan.newScreenState.empty"), critical: false, required: true },
        { key: "loading", name: t("plan.newScreenState.loading"), critical: false, required: true },
        { key: "error", name: t("plan.newScreenState.error"), critical: false, required: true },
      ],
    });
    const screen = withScreen.screens.find((entry) => entry.requirementId === requirementId)!;
    if (screen.frameId && existingIds.has(screen.frameId)) {
      const existing = collectFrames(current).find((frame) => frame.id === screen.frameId)!;
      if (withScreen !== brief) setBrief(withScreen);
      setFrameNotice({ kind: "ok", text: t("plan.createFrameExists", { id: briefNumber(requirementId), name: existing.name }) });
      return;
    }
    const page = current.manifest.pages[0];
    if (!page) {
      setFrameNotice({ kind: "error", text: t("plan.createFrameError", { message: t("plan.createFrameNoPage") }) });
      return;
    }
    // Next to the existing top-level frames, never on top of them.
    const roots = page.nodes.filter((node) => node.parent_id === null);
    const right = roots.reduce((max, node) => Math.max(max, node.geometry.x + node.geometry.width), 0);
    const built = createFrameCommand({
      document: current,
      pageId: page.id.value,
      name: screen.name,
      geometry: { x: roots.length === 0 ? 0 : right + 80, y: 0, width: 360, height: 640 },
      grids: newFrameGrids(360, 640),
    });
    if (!built.ok) {
      setFrameNotice({ kind: "error", text: t("plan.createFrameError", { message: built.message }) });
      return;
    }
    const refused = commitFrame(project, built.batch);
    if (refused) {
      setFrameNotice({ kind: "error", text: refused });
      return;
    }
    setBrief(linkScreenFrame(withScreen, screen.id, built.nodeId));
    setFrameNotice({ kind: "ok", text: t("plan.createFrameDone", { id: briefNumber(requirementId), name: screen.name }) });
  };

  const isStarter = useMemo(() => isUntouchedStarterBrief(brief), [brief]);
  const blank = isBlankBrief(brief);
  const isEmpty =
    brief.requirements.length === 0 && brief.audience.length === 0 && brief.scenarios.length === 0;

  /** What the requirement rests on: a superseded decision marks every requirement linked here for review. */
  const toggleLink = (id: string, key: "decisionIds" | "scenarioIds", target: string, on: boolean) =>
    setBrief({
      ...brief,
      version: brief.version + 1,
      updatedAt: new Date().toISOString(),
      requirements: brief.requirements.map((entry) =>
        entry.id === id ? { ...entry, [key]: [...entry[key].filter((item) => item !== target), ...(on ? [target] : [])] } : entry,
      ),
    });

  const submitRequirement = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newReqTitle.trim()) return;
    setBrief(
      addRequirement(brief, {
        title: newReqTitle.trim(),
        priority: newReqPriority,
        acceptance: newReqAcceptance.trim(),
      }),
    );
    setNewReqTitle("");
    setNewReqAcceptance("");
  };
  // From the read view into the edit view, straight to the field that comes next.
  // A layout effect: a plain one of the first render may still wait when the press comes, and would use the target up.
  const focusNext = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    const target = focusNext.current && window.document.getElementById(focusNext.current);
    focusNext.current = null;
    if (!target) return;
    target.scrollIntoView?.({ block: "center" });
    if (!target.matches("input, textarea, select, button")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }, [mode]);
  const openPart = (part: PlanPart) => {
    const waiting = project ? brief.requirements.find((entry) => !brief.screens.some((screen) => screen.requirementId === entry.id)) : undefined;
    focusNext.current = {
      requirements: reqTitleId,
      audience: audienceNameId,
      // A scenario belongs to a person, so without an audience the part only says that.
      scenarios: brief.audience.length > 0 ? scenarioTitleId : "brief-scenarios-heading",
      decisions: decisionInputId,
      // A screen is made from a requirement: at the first one without a screen, or at the field for a new one.
      screens: waiting ? `create-frame-${domKey(waiting.id)}` : reqTitleId,
    }[part];
    setMode("edit");
  };
  const openHeading = (headingId: string) => {
    focusNext.current = headingId;
    setMode("edit");
  };
  const addFirstRequirement = (title: string) => {
    const next = addRequirement(brief, { title, priority: "must", acceptance: "" });
    setBrief(next);
    focusNext.current = `brief-acceptance-${domKey(next.requirements.at(-1)!.id)}`;
    setMode("edit");
  };
  const submitAudience = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newAudienceName.trim()) return;
    setBrief(addAudience(brief, { name: newAudienceName.trim(), jobs: newAudienceJobs.trim() }));
    setNewAudienceName("");
    setNewAudienceJobs("");
  };
  // A choice in a form may be of an entry that was removed since; the first one that is there counts then.
  const chosenPersona = brief.audience.some((entry) => entry.id === newScenarioPersona) ? newScenarioPersona : (brief.audience[0]?.id ?? "");
  const submitScenario = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const personaId = chosenPersona;
    if (!newScenarioTitle.trim() || !personaId) return;
    setBrief(addScenario(brief, { personaId, title: newScenarioTitle.trim() }));
    setNewScenarioTitle("");
  };

  const submitDecision = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newDecision.trim() || !newDecisionRationale.trim()) return;
    const input = { decision: newDecision.trim(), rationale: newDecisionRationale.trim(), source: "owner" };
    // With no active decision yet (a new, empty brief) the form records the first one.
    setBrief(activeDecision ? supersedeDecision(brief, activeDecision.id, input) : addDecision(brief, input));
    setNewDecision("");
    setNewDecisionRationale("");
  };

  const stillState = (id: string) => (stateOptions.some((entry) => entry.id === id) ? id : (stateOptions[0]?.id ?? ""));
  const chosenFrom = stillState(newActionFrom);
  const chosenTo = stillState(newActionTo);
  const chosenRequirement = brief.requirements.some((entry) => entry.id === newActionRequirement) ? newActionRequirement : (brief.requirements[0]?.id ?? "");
  const submitAction = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const from = chosenFrom;
    const to = chosenTo;
    const requirementId = chosenRequirement;
    if (!from || !to || !requirementId) return;
    setBrief(
      addAction(brief, {
        from,
        to,
        action: newActionName.trim() || t("plan.defaultActionName"),
        requirementId,
        critical: false,
      }),
    );
    setNewActionName("");
  };

  const firstStep = blank && mode === "read" && !readOnly;
  const absent = (missing: boolean) => (missing ? { off: t("plan.nav.off") } : {});
  // In an empty plan no place says anything about its part: the two parts that are not drawn yet lead to where they start.
  const starts = (missing: boolean, at: string) => (!missing ? {} : blank && !readOnly ? { at } : { off: t("plan.nav.off") });
  return (
    <PlanLeftContext.Provider value={left}>
    <StageLayout
      name="plan"
      title={t("plan.title")}
      subtitle={t("plan.subtitle")}
      actions={
        <>
        <Link
          className="lh-button lh-button--ghost lh-button--comfortable lh-plan-play"
          to={playPath(routeProjectId ?? "")}
          state={{ returnTo: `${location.pathname}${location.search}` }}
          title={t("play.planEntryHint")}
          aria-label={t("play.planEntry")}
          data-testid="plan-open-prototype"
        >
          <Play size={14} aria-hidden="true" />
          {/* On a phone one word, so both actions stay beside the title; the name of the link is the whole one. */}
          <span className="lh-plan-play-long">{t("play.planEntry")}</span>
          <span className="lh-plan-play-short">{t("play.planEntryShort")}</span>
        </Link>
        {firstStep ? (
          // There is nothing to read yet: the page is the first step, and this is the way to the whole form.
          <Button
            variant="ghost"
            data-testid="plan-mode-edit"
            onClick={() => {
              focusNext.current = "brief-product-heading";
              setMode("edit");
            }}
          >
            {t("plan.fillAll")}
          </Button>
        ) : (
        <div className="lh-segmented" role="group" aria-label={t("plan.mode.aria")} data-testid="plan-mode">
          <button type="button" aria-pressed={mode === "read"} data-testid="plan-mode-read" onClick={() => setMode("read")}>
            {t("plan.mode.read")}
          </button>
          <button type="button" aria-pressed={mode === "edit"} data-testid="plan-mode-edit" onClick={() => setMode("edit")}>
            {t("plan.mode.edit")}
          </button>
        </div>
        )}
        </>
      }
      // Always the same seven places: a part that is not on the page stays in the menu and says why.
      nav={[
        { targetId: "brief-product-heading", label: t("plan.productBrief"), short: t("plan.productBrief.short"), icon: FileText, ...starts(blank && mode === "read", "brief-traceability-heading") },
        { targetId: "brief-traceability-heading", label: t("plan.traceability"), icon: ListChecks, ...absent(blank && mode === "read" && readOnly) },
        { targetId: "brief-inventory-heading", label: t("plan.screenInventory"), icon: AppWindow, ...absent(blank && mode === "read" && readOnly) },
        { targetId: "brief-coverage-heading", label: t("plan.coverage.title"), short: t("plan.coverage.short"), icon: Layers, ...starts(brief.screens.length === 0, "brief-inventory-heading") },
        { targetId: "brief-audience-heading", label: t("plan.audience"), icon: Users, ...absent(blank && mode === "read" && readOnly) },
        { targetId: "brief-scenarios-heading", label: t("plan.scenarios"), icon: Route, ...absent(blank && mode === "read" && readOnly) },
        { targetId: "brief-decisions-heading", label: t("plan.decisionMemory"), icon: Scale, ...absent(blank && mode === "read" && readOnly) },
      ]}
    >
      {initial.notice?.kind === "legacy-invalid" ? (
        <p className="lh-alert lh-alert--info" role="status" data-testid="brief-notice-legacy-invalid">
          {t("plan.briefLegacyInvalid")}
        </p>
      ) : null}
      {initial.notice?.kind === "legacy-move-failed" ? (
        <p className="lh-brief-error" role="alert" data-testid="brief-notice-legacy-move-failed">
          {t("plan.briefLegacyMoveFailed", { message: storageErrorMessage(initial.notice.error) })}
        </p>
      ) : null}
      {initial.notice?.kind === "unsupported-schema" ? (
        <p className="lh-alert lh-alert--warning" role="status" data-testid="brief-notice-unsupported">
          {t("plan.briefUnsupported", { schema: initial.notice.schema })}
        </p>
      ) : null}
      {saveError ? (
        <div className="lh-brief-error" role="alert" data-testid="brief-save-error">
          <p>
            {briefConflict
              ? t("plan.briefSaveConflict")
              : t("plan.briefSaveError", { message: storageErrorMessage(saveError) })}
          </p>
          {briefConflict ? null : (
            <Button
              variant="ghost"
              size="compact"
              data-testid="brief-save-retry"
              onClick={() => persist(latestBriefRef.current)}
            >
              {t("plan.briefSaveRetry")}
            </Button>
          )}
        </div>
      ) : null}

      {mode === "read" ? (
        <PlanReadView
          brief={brief}
          frames={frames}
          validation={validation}
          stateCoverage={stateCoverage}
          isStarter={isStarter}
          openPathOf={designPathOf}
          draw={drawSmall}
          onAdd={readOnly ? undefined : openPart}
          onEdit={readOnly ? undefined : openHeading}
          onFirstRequirement={readOnly ? undefined : addFirstRequirement}
        />
      ) : (
      <fieldset className="lh-brief-fieldset lh-plan-columns" disabled={readOnly}>
      <div className="lh-plan-column">
        <section className="lh-plan-card lh-brief-card" aria-labelledby="brief-product-heading">
          <h2 id="brief-product-heading">{t("plan.productBrief")}</h2>
          <div className="lh-inspector-field">
            <label htmlFor="brief-summary">{t("plan.summary")}</label>
            <textarea id="brief-summary" className="lh-inspector-input lh-brief-textarea" data-testid="brief-summary" value={brief.summary} onChange={(event) => setBrief(updateBriefSummary(brief, event.currentTarget.value))} />
          </div>
          {isStarter ? (
            <div className="lh-brief-error" role="status" data-testid="brief-starter-notice">
              <p>{t("plan.starterNotice")}</p>
              <Button
                variant="ghost"
                size="compact"
                data-testid="brief-clear"
                onClick={() => setBrief(createEmptyBrief(brief.title))}
              >
                {t("plan.starterClear")}
              </Button>
            </div>
          ) : null}
          {isEmpty ? (
            <p className="lh-hint" data-testid="brief-empty">
              {t("plan.emptyBrief")}
            </p>
          ) : null}
          {isEmpty && validation.ok ? null : <PlanIssues brief={brief} validation={validation} testId="brief-issues" />}
        </section>

        <section className="lh-plan-card lh-brief-card" aria-labelledby="brief-traceability-heading">
          <h2 id="brief-traceability-heading">{t("plan.traceability")}</h2>
          <p>{t("plan.hint.requirements")}</p>
          <div className="lh-brief-list" data-testid="requirement-list">
            {brief.requirements.map((requirement) => {
              const acceptanceError = !requirement.acceptance.trim();
              const titleId = `brief-title-${domKey(requirement.id)}`;
              const acceptanceId = `brief-acceptance-${domKey(requirement.id)}`;
              const linkedScreens = brief.screens.filter((screen) => requirement.screenIds.includes(screen.id));
              const linkedActions = brief.actions.filter((action) => requirement.actionIds.includes(action.id));
              const linkedFrame = linkedScreens
                .map((screen) => frames.find((frame) => frame.id === screen.frameId))
                .find((frame) => frame !== undefined);
              return (
                <article
                  key={requirement.id}
                  className="lh-brief-item"
                  data-testid={`requirement-${requirement.id}`}
                  data-requirement-id={requirement.id}
                >
                  <div className="lh-brief-item-head">
                    <code data-testid={`requirement-id-${requirement.id}`}>{briefNumber(requirement.id)}</code>
                    <span className="lh-brief-badge">{t(`plan.priority.${requirement.priority}`)}</span>
                    <Button
                      variant="ghost"
                      size="compact"
                      data-testid={`requirement-remove-${requirement.id}`}
                      onClick={() => setBrief(removeRequirement(brief, requirement.id))}
                    >
                      {t("plan.remove")}
                    </Button>
                    {requirement.reviewNeeded ? (
                      <span className="lh-brief-badge lh-brief-badge--review" data-testid={`review-needed-${requirement.id}`}>
                        {t("plan.reviewNeeded")}
                      </span>
                    ) : null}
                  </div>
                  <div className="lh-plan-fields">
                    <div className="lh-inspector-field">
                      <label htmlFor={titleId}>{t("plan.requirementTitle", { id: briefNumber(requirement.id) })}</label>
                      <RequirementTitleInput
                        id={titleId}
                        testId={`requirement-title-${requirement.id}`}
                        committed={requirement.title}
                        onCommit={(title) => updateTitle(requirement.id, title)}
                      />
                    </div>
                    <div className="lh-inspector-field">
                      <label htmlFor={acceptanceId}>{t("plan.acceptance", { id: briefNumber(requirement.id) })}</label>
                      <textarea
                        id={acceptanceId}
                        className="lh-inspector-input lh-brief-textarea"
                        data-testid={`requirement-acceptance-${requirement.id}`}
                        value={requirement.acceptance}
                        aria-invalid={acceptanceError}
                        aria-describedby={acceptanceError ? `${acceptanceId}-error` : undefined}
                        onChange={(event) => updateAcceptance(requirement.id, event.currentTarget.value)}
                      />
                    {acceptanceError ? (
                      <p
                        id={`${acceptanceId}-error`}
                        className="lh-brief-error"
                        role="alert"
                        data-testid={`requirement-acceptance-error-${requirement.id}`}
                      >
                        {t("plan.acceptanceEmpty", { id: briefNumber(requirement.id) })}
                      </p>
                    ) : null}
                    </div>
                  </div>
                  {requirement.reviewNeeded ? (
                    <Button
                      variant="ghost"
                      size="compact"
                      onClick={() => markReviewed(requirement.id)}
                      data-testid={`resolve-review-${requirement.id}`}
                    >
                      {t("plan.markReviewed")}
                    </Button>
                  ) : null}
                  {([
                    ["scenarioIds", t("plan.requirementScenarios", { id: briefNumber(requirement.id) }), brief.scenarios.map((entry) => ({ id: entry.id, text: entry.title }))],
                    [
                      "decisionIds",
                      t("plan.requirementDecisions", { id: briefNumber(requirement.id) }),
                      brief.decisions
                        .filter((entry) => entry.status === "accepted" || requirement.decisionIds.includes(entry.id))
                        .map((entry) => ({ id: entry.id, text: entry.status === "accepted" ? entry.decision : `${entry.decision} (${t("plan.decisionSuperseded")})` })),
                    ],
                  ] as const).map(([key, legend, options]) =>
                    options.length > 0 ? (
                      <Fieldset key={key} className="lh-explore-merge-set" data-testid={`requirement-${key}-${requirement.id}`}>
                        <legend>{legend}</legend>
                        {options.map((option) => (
                          <label key={option.id} className="lh-checkbox-row">
                            <input
                              type="checkbox"
                              checked={requirement[key].includes(option.id)}
                              onChange={(event) => toggleLink(requirement.id, key, option.id, event.currentTarget.checked)}
                            />
                            {option.text}
                          </label>
                        ))}
                      </Fieldset>
                    ) : null,
                  )}
                  <p className="lh-brief-trace" data-testid={`requirement-trace-${requirement.id}`}>
                    {t("plan.trace", {
                      screens: linkedScreens.map((screen) => screen.name).join(", ") || t("plan.none"),
                      states: requirement.stateIds.length,
                      actions: linkedActions.map((action) => action.action).join(", ") || t("plan.none"),
                      evidence: requirement.evidenceIds.join(", ") || t("plan.none"),
                    })}
                  </p>
                  {linkedFrame ? (
                    <p className="lh-brief-trace" data-testid={`requirement-frame-${requirement.id}`}>
                      <Link to={designPathOf(linkedFrame.id) ?? ""}>{t("plan.requirementFrame", { name: linkedFrame.name })}</Link>
                    </p>
                  ) : project ? (
                    <Button
                      variant="ghost"
                      size="compact"
                      id={`create-frame-${domKey(requirement.id)}`}
                      data-testid={`create-frame-${requirement.id}`}
                      disabled={briefConflict}
                      aria-label={t("plan.createFrameAria", { id: briefNumber(requirement.id), title: requirement.title })}
                      onClick={() => createFrameFromRequirement(requirement.id)}
                    >
                      {t("plan.createFrame")}
                    </Button>
                  ) : null}
                </article>
              );
            })}
          </div>
          {frameNotice ? (
            <p
              className={frameNotice.kind === "error" ? "lh-brief-error" : "lh-hint"}
              role={frameNotice.kind === "error" ? "alert" : "status"}
              data-testid="create-frame-notice"
            >
              {frameNotice.text}
            </p>
          ) : null}
          <AddForm title={t("plan.addRequirement")} startOpen={brief.requirements.length === 0} onSubmit={submitRequirement}>
            <div className="lh-inspector-field">
              <label htmlFor={reqTitleId}>{t("plan.newRequirementTitle")}</label>
              <input id={reqTitleId} className="lh-inspector-input" data-testid="requirement-new-title" value={newReqTitle} onChange={(event) => setNewReqTitle(event.currentTarget.value)} />
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={reqPriorityId}>{t("plan.newRequirementPriority")}</label>
              <select id={reqPriorityId} className="lh-inspector-input" data-testid="requirement-new-priority" value={newReqPriority} onChange={(event) => setNewReqPriority(event.currentTarget.value as BriefPriority)}>
                <option value="must">{t("plan.priority.must")}</option>
                <option value="should">{t("plan.priority.should")}</option>
                <option value="could">{t("plan.priority.could")}</option>
              </select>
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={reqAcceptanceId}>{t("plan.newRequirementAcceptance")}</label>
              <textarea id={reqAcceptanceId} className="lh-inspector-input lh-brief-textarea" data-testid="requirement-new-acceptance" value={newReqAcceptance} onChange={(event) => setNewReqAcceptance(event.currentTarget.value)} />
            </div>
            <Button variant="primary" size="compact" type="submit" data-testid="requirement-add">
              {t("plan.addRequirementAction")}
            </Button>
          </AddForm>
        </section>

        {brief.screens.length === 0 ? (
          <PlanEmptyPart headingId="brief-inventory-heading" title={t("plan.screenInventory")} hint={t("plan.hint.screens")} testId="plan-no-screens" />
        ) : (
          <>
            <section className="lh-plan-card lh-brief-card" aria-labelledby="brief-inventory-heading">
              <h2 id="brief-inventory-heading">{t("plan.screenInventory")}</h2>
              <div className="lh-brief-list">
                {brief.screens.map((screen) => {
                  const frameMissing =
                    Boolean(screen.frameId) && !frames.some((frame) => frame.id === screen.frameId);
                  const frameLabelId = `brief-frame-${domKey(screen.id)}`;
                  return (
                    <article key={screen.id} className="lh-brief-item" data-testid={`screen-${screen.id}`}>
                      <div className="lh-brief-item-head">
                        <strong>{screen.name}</strong>
                        <code>{briefNumber(screen.id)}</code>
                      </div>
                      <p className="lh-brief-trace">
                        {t("plan.screenFlow", { flow: briefNumber(screen.flowId), requirement: briefNumber(screen.requirementId) })}
                      </p>
                      <div className="lh-inspector-field">
                        <label htmlFor={frameLabelId}>{t("plan.frameForScreen", { name: screen.name })}</label>
                        <select
                          id={frameLabelId}
                          className="lh-inspector-input"
                          data-testid={`screen-frame-${screen.id}`}
                          value={screen.frameId ?? ""}
                          onChange={(event) => updateFrame(screen.id, event.currentTarget.value || null)}
                        >
                          <option value="">{t("plan.noFrame")}</option>
                          {frames.map((frame) => (
                            <option key={frame.id} value={frame.id}>
                              {frame.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      {screen.frameId && !frameMissing && designPathOf(screen.frameId) ? (
                        <p className="lh-brief-trace">
                          <Link to={designPathOf(screen.frameId)!} data-testid={`open-frame-${screen.id}`}>
                            {t("plan.openFrame", { name: frames.find((frame) => frame.id === screen.frameId)!.name })}
                          </Link>
                        </p>
                      ) : null}
                      {frameMissing ? (
                        <div className="lh-brief-error" role="alert" data-testid={`missing-frame-${screen.id}`}>
                          <p>{t("plan.frameMissing")}</p>
                          <Button
                            variant="primary"
                            size="compact"
                            onClick={() => unlinkFrame(screen.id)}
                            data-testid={`repair-frame-${screen.id}`}
                          >
                            {t("plan.repairFrame")}
                          </Button>
                          {project && brief.requirements.some((entry) => entry.id === screen.requirementId) ? (
                            <Button
                              variant="ghost"
                              size="compact"
                              onClick={() => createFrameFromRequirement(screen.requirementId)}
                              data-testid={`recreate-frame-${screen.id}`}
                            >
                              {t("plan.recreateFrame")}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                      <ul className="lh-brief-states">
                        {screen.states.map((state) => (
                          <li key={state.id}>
                            {state.name}{state.critical ? t("plan.stateCritical") : ""}
                            {state.required ? t("plan.stateRequired") : ""}
                          </li>
                        ))}
                      </ul>
                    </article>
                  );
                })}
              </div>
              <AddForm title={t("plan.addTransition")} startOpen={false} onSubmit={submitAction}>
                <div className="lh-inspector-field">
                  <label htmlFor={actionFromId}>{t("plan.fromState")}</label>
                  <select
                    id={actionFromId}
                    className="lh-inspector-input"
                    data-testid="action-from"
                    value={chosenFrom}
                    onChange={(event) => setNewActionFrom(event.currentTarget.value)}
                  >
                    {stateOptions.map((state) => (
                      <option key={state.id} value={state.id}>
                        {state.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lh-inspector-field">
                  <label htmlFor={actionToId}>{t("plan.toState")}</label>
                  <select
                    id={actionToId}
                    className="lh-inspector-input"
                    data-testid="action-to"
                    value={chosenTo}
                    onChange={(event) => setNewActionTo(event.currentTarget.value)}
                  >
                    {stateOptions.map((state) => (
                      <option key={state.id} value={state.id}>
                        {state.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lh-inspector-field">
                  <label htmlFor={actionNameId}>{t("plan.actionName")}</label>
                  <input
                    id={actionNameId}
                    className="lh-inspector-input"
                    data-testid="action-name"
                    value={newActionName}
                    onChange={(event) => setNewActionName(event.currentTarget.value)}
                  />
                </div>
                <div className="lh-inspector-field">
                  <label htmlFor={actionRequirementId}>{t("plan.actionRequirement")}</label>
                  <select
                    id={actionRequirementId}
                    className="lh-inspector-input"
                    data-testid="action-requirement"
                    value={chosenRequirement}
                    onChange={(event) => setNewActionRequirement(event.currentTarget.value)}
                  >
                    {brief.requirements.map((requirement) => (
                      <option key={requirement.id} value={requirement.id}>
                        {briefNumber(requirement.id)} — {requirement.title}
                      </option>
                    ))}
                  </select>
                </div>
                <Button variant="ghost" size="compact" type="submit" data-testid="action-add">
                  {t("plan.addAction")}
                </Button>
              </AddForm>
            </section>

            <PlanStateCoverage
              coverage={stateCoverage}
              onDeclareException={declareStateException}
              onRemoveException={dropStateException}
              onCreateStateFrame={project && !readOnly ? createStateFrame : undefined}
              openPathOf={designPathOf}
            />
            {stateNotice ? (
              <p
                className={stateNotice.kind === "error" ? "lh-brief-error" : "lh-hint"}
                role={stateNotice.kind === "error" ? "alert" : "status"}
                data-testid="create-state-frame-notice"
              >
                {stateNotice.text}
              </p>
            ) : null}
          </>
        )}
      </div>
      <div className="lh-plan-column">
        <section className="lh-plan-card lh-brief-card" aria-labelledby="brief-audience-heading">
          <h2 id="brief-audience-heading">{t("plan.audience")}</h2>
          {brief.audience.length === 0 ? <p>{t("plan.hint.audience")}</p> : null}
          <div className="lh-brief-list" data-testid="audience-list">
            {brief.audience.map((entry) => (
              <article key={entry.id} className="lh-brief-item" data-testid={`audience-${entry.id}`}>
                <div className="lh-brief-item-head">
                  <code>{briefNumber(entry.id)}</code>
                  <Button
                    variant="ghost"
                    size="compact"
                    data-testid={`audience-remove-${entry.id}`}
                    onClick={() => setBrief(removeAudience(brief, entry.id))}
                  >
                    {t("plan.remove")}
                  </Button>
                </div>
                <div className="lh-inspector-field">
                  <label htmlFor={`brief-aud-name-${domKey(entry.id)}`}>{t("plan.audienceName", { id: briefNumber(entry.id) })}</label>
                  <RequirementTitleInput
                    id={`brief-aud-name-${domKey(entry.id)}`}
                    testId={`audience-name-${entry.id}`}
                    committed={entry.name}
                    onCommit={(name) => setBrief(updateAudience(brief, entry.id, { name }))}
                  />
                </div>
                <div className="lh-inspector-field">
                  <label htmlFor={`brief-aud-jobs-${domKey(entry.id)}`}>{t("plan.audienceJobs", { id: briefNumber(entry.id) })}</label>
                  <RequirementTitleInput
                    id={`brief-aud-jobs-${domKey(entry.id)}`}
                    testId={`audience-jobs-${entry.id}`}
                    committed={entry.jobs}
                    onCommit={(jobs) => setBrief(updateAudience(brief, entry.id, { jobs }))}
                  />
                </div>
              </article>
            ))}
          </div>
          <AddForm title={t("plan.addAudience")} startOpen={brief.audience.length === 0} onSubmit={submitAudience}>
            <div className="lh-inspector-field">
              <label htmlFor={audienceNameId}>{t("plan.audienceNew")}</label>
              <input id={audienceNameId} className="lh-inspector-input" data-testid="audience-new-name" value={newAudienceName} onChange={(event) => setNewAudienceName(event.currentTarget.value)} />
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={audienceJobsId}>{t("plan.audienceNewJobs")}</label>
              <input id={audienceJobsId} className="lh-inspector-input" data-testid="audience-new-jobs" value={newAudienceJobs} onChange={(event) => setNewAudienceJobs(event.currentTarget.value)} />
            </div>
            <Button variant="ghost" size="compact" type="submit" data-testid="audience-add">
              {t("plan.addAudienceAction")}
            </Button>
          </AddForm>
        </section>

        <section className="lh-plan-card lh-brief-card" aria-labelledby="brief-scenarios-heading">
          <h2 id="brief-scenarios-heading">{t("plan.scenarios")}</h2>
          <div className="lh-brief-list" data-testid="scenario-list">
            {brief.scenarios.map((entry) => (
              <article key={entry.id} className="lh-brief-item" data-testid={`scenario-${entry.id}`}>
                <div className="lh-brief-item-head">
                  <code>{briefNumber(entry.id)}</code>
                  <span className="lh-brief-badge">
                    {brief.audience.find((a) => a.id === entry.personaId)?.name ?? entry.personaId}
                  </span>
                  <Button
                    variant="ghost"
                    size="compact"
                    data-testid={`scenario-remove-${entry.id}`}
                    onClick={() => setBrief(removeScenario(brief, entry.id))}
                  >
                    {t("plan.remove")}
                  </Button>
                </div>
                <div className="lh-inspector-field">
                  <label htmlFor={`brief-sc-title-${domKey(entry.id)}`}>{t("plan.scenarioTitle", { id: briefNumber(entry.id) })}</label>
                  <RequirementTitleInput
                    id={`brief-sc-title-${domKey(entry.id)}`}
                    testId={`scenario-title-${entry.id}`}
                    committed={entry.title}
                    onCommit={(title) => setBrief(updateScenario(brief, entry.id, { title }))}
                  />
                </div>
              </article>
            ))}
          </div>
          {brief.audience.length === 0 ? (
            <p className="lh-hint" data-testid="scenario-needs-audience">{t("plan.scenarioNeedsAudience")}</p>
          ) : (
            <AddForm title={t("plan.addScenario")} startOpen={brief.scenarios.length === 0} onSubmit={submitScenario}>
              <div className="lh-inspector-field">
                <label htmlFor={scenarioPersonaId}>{t("plan.scenarioAudience")}</label>
                <select id={scenarioPersonaId} className="lh-inspector-input" data-testid="scenario-new-persona" value={chosenPersona} onChange={(event) => setNewScenarioPersona(event.currentTarget.value)}>
                  {brief.audience.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.name}</option>
                  ))}
                </select>
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={scenarioTitleId}>{t("plan.scenarioNewTitle")}</label>
                <input id={scenarioTitleId} className="lh-inspector-input" data-testid="scenario-new-title" value={newScenarioTitle} onChange={(event) => setNewScenarioTitle(event.currentTarget.value)} />
              </div>
              <Button variant="ghost" size="compact" type="submit" data-testid="scenario-add">
                {t("plan.addScenarioAction")}
              </Button>
            </AddForm>
          )}
        </section>

        <section className="lh-plan-card lh-brief-card" aria-labelledby="brief-decisions-heading">
          <h2 id="brief-decisions-heading">{t("plan.decisionMemory")}</h2>
          <ul className="lh-brief-list" data-testid="decision-list">
            {brief.decisions.map((decision) => (
              <li
                key={decision.id}
                className="lh-brief-item"
                data-testid={`decision-${decision.id}`}
                data-decision-status={decision.status}
              >
                <div className="lh-brief-item-head">
                  <code>{briefNumber(decision.id)}</code>
                  <span className="lh-brief-badge">{decision.status === "accepted" ? t("plan.decisionActive") : t("plan.decisionSuperseded")}</span>
                </div>
                <p>{decision.decision}</p>
                <p className="lh-brief-trace">
                  {t("plan.decisionMeta", { rationale: decision.rationale })}
                </p>
                <p className="lh-brief-trace">
                  {t("plan.decisionFrom", { source: decisionSource(t, decision.source) })}
                  {decision.supersededBy ? t("plan.supersededBy", { id: briefNumber(decision.supersededBy) }) : ""}
                </p>
              </li>
            ))}
          </ul>
          {brief.decisions.length === 0 ? <p>{t("plan.hint.decisions")}</p> : !activeDecision ? <p role="status">{t("plan.noActiveDecision")}</p> : null}
          <AddForm title={activeDecision ? t("plan.supersedeHeading", { id: briefNumber(activeDecision.id) }) : t("plan.addDecisionHeading")} startOpen={!activeDecision} onSubmit={submitDecision}>
              <div className="lh-inspector-field">
                <label htmlFor={decisionInputId}>{t("plan.newDecision")}</label>
                <input
                  id={decisionInputId}
                  className="lh-inspector-input"
                  data-testid="decision-decision"
                  value={newDecision}
                  onChange={(event) => setNewDecision(event.currentTarget.value)}
                />
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={rationaleInputId}>{t("plan.newRationale")}</label>
                <input
                  id={rationaleInputId}
                  className="lh-inspector-input"
                  data-testid="decision-rationale"
                  value={newDecisionRationale}
                  onChange={(event) => setNewDecisionRationale(event.currentTarget.value)}
                />
              </div>
              <Button variant="ghost" size="compact" type="submit" data-testid="decision-submit">
                {activeDecision ? t("plan.supersedeAction") : t("plan.addDecisionAction")}
              </Button>
            </AddForm>
        </section>
      </div>
      </fieldset>
      )}
      {/* Where a plan has been changed, its version stands at the end, out of the way of the plan itself. */}
      {firstStep ? null : (
        <p className="lh-brief-version" data-testid="brief-version">
          {t("plan.briefVersion", session && !readOnly ? stored : { version: brief.version, title: brief.title })}
        </p>
      )}
    </StageLayout>
    </PlanLeftContext.Provider>
  );
};

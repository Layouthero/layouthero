// Structured brief and Product Map graph (C6-01 / M6-01, M6-02).
// Stable requirement/flow/screen/state IDs, editable acceptance, orphan and
// cycle checks, traceable mapping, and K01 critical-pair coverage.

export const BRIEF_SCHEMA = "layouthero-brief-v1" as const;

export type BriefPriority = "must" | "should" | "could";

export interface BriefAudience {
  id: string;
  name: string;
  jobs: string;
  source: string;
  assumption: boolean;
}

export interface BriefScenario {
  id: string;
  personaId: string;
  title: string;
  source: string;
  assumption: boolean;
}

export interface BriefDecision {
  id: string;
  decision: string;
  rationale: string;
  source: string;
  status: "accepted" | "superseded";
  supersededBy?: string;
  supersededAtVersion?: number;
}

export interface BriefRequirement {
  id: string;
  title: string;
  priority: BriefPriority;
  acceptance: string;
  decisionIds: string[];
  scenarioIds: string[];
  flowIds: string[];
  screenIds: string[];
  stateIds: string[];
  actionIds: string[];
  dependsOn: string[];
  evidenceIds: string[];
  reviewNeeded?: boolean;
}

export interface BriefFlow {
  id: string;
  title: string;
  requirementIds: string[];
  screenIds: string[];
}

export interface BriefState {
  id: string;
  name: string;
  critical: boolean;
  required: boolean;
}

export interface BriefScreen {
  id: string;
  name: string;
  flowId: string;
  requirementId: string;
  frameId: string | null;
  states: BriefState[];
}

export interface BriefAction {
  id: string;
  from: string;
  to: string;
  action: string;
  requirementId: string;
  critical: boolean;
}

/**
 * An owner-declared exception for a state that has no evidence in the document. It NEVER counts as
 * coverage: coverage reports keep the state missing and list the exception beside it with its reason.
 * `revision` is the brief `version` the exception was recorded at. Optional field, gated by the
 * archive required feature `brief.state-exceptions`.
 */
export interface BriefStateException {
  stateId: string;
  reason: string;
  author: string;
  revision: number;
}

export interface BriefDocument {
  schema: typeof BRIEF_SCHEMA;
  version: number;
  updatedAt: string;
  title: string;
  summary: string;
  audience: BriefAudience[];
  scenarios: BriefScenario[];
  decisions: BriefDecision[];
  requirements: BriefRequirement[];
  flows: BriefFlow[];
  screens: BriefScreen[];
  actions: BriefAction[];
  /** Optional. Absent in every brief written before `brief.state-exceptions`; kept absent when empty. */
  stateExceptions?: BriefStateException[];
}

export const BRIEF_STATE_EXCEPTIONS_FEATURE = "brief.state-exceptions" as const;

export type BriefIssueCode =
  | "DUPLICATE_ID"
  | "ORPHAN_REFERENCE"
  | "UNMAPPED_REQUIREMENT"
  | "TRACEABILITY_MISMATCH"
  | "DANGLING_TRANSITION"
  | "ACTION_CYCLE"
  | "REQUIREMENT_CYCLE"
  | "EMPTY_ACCEPTANCE"
  | "MISSING_FRAME";

export interface BriefIssue {
  code: BriefIssueCode;
  severity: "error" | "warning";
  message: string;
  entityId?: string;
  path?: string;
}

export interface BriefCoverage {
  totalRequirements: number;
  mappedRequirements: number;
  requirementsWithAcceptance: number;
  totalCriticalPairs: number;
  mappedCriticalPairs: number;
  criticalCoveragePct: number;
  totalStates: number;
  totalActions: number;
}

export interface BriefValidationResult {
  ok: boolean;
  issues: BriefIssue[];
  counts: {
    orphans: number;
    cycles: number;
    danglingTransitions: number;
    traceabilityMismatches: number;
    unmappedRequirements: number;
    emptyAcceptances: number;
    missingFrames: number;
  };
  coverage: BriefCoverage;
}

export interface BriefValidationOptions {
  knownFrameIds?: Iterable<string>;
}

export interface SupersedeDecisionInput {
  id?: string;
  decision: string;
  rationale: string;
  source: string;
}

export interface AddActionInput {
  id?: string;
  from: string;
  to: string;
  action: string;
  requirementId: string;
  critical?: boolean;
}

function nextId(prefix: string, existing: Set<string>): string {
  let index = 1;
  while (existing.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

function cloneBrief(brief: BriefDocument): BriefDocument {
  return {
    ...brief,
    audience: brief.audience.map((entry) => ({ ...entry })),
    scenarios: brief.scenarios.map((entry) => ({ ...entry })),
    decisions: brief.decisions.map((entry) => ({ ...entry })),
    requirements: brief.requirements.map((entry) => ({
      ...entry,
      decisionIds: [...entry.decisionIds],
      scenarioIds: [...entry.scenarioIds],
      flowIds: [...entry.flowIds],
      screenIds: [...entry.screenIds],
      stateIds: [...entry.stateIds],
      actionIds: [...entry.actionIds],
      dependsOn: [...entry.dependsOn],
      evidenceIds: [...entry.evidenceIds],
    })),
    flows: brief.flows.map((entry) => ({
      ...entry,
      requirementIds: [...entry.requirementIds],
      screenIds: [...entry.screenIds],
    })),
    screens: brief.screens.map((entry) => ({
      ...entry,
      states: entry.states.map((state) => ({ ...state })),
    })),
    actions: brief.actions.map((entry) => ({ ...entry })),
    ...(brief.stateExceptions ? { stateExceptions: brief.stateExceptions.map((entry) => ({ ...entry })) } : {}),
  };
}

function bumped(brief: BriefDocument): BriefDocument {
  return { ...brief, version: brief.version + 1, updatedAt: new Date().toISOString() };
}

export function createStarterBrief(title: string, frameIds: readonly string[] = []): BriefDocument {
  const now = new Date().toISOString();
  const frame1 = frameIds[0] ?? null;
  const frame2 = frameIds[1] ?? null;
  return {
    schema: BRIEF_SCHEMA,
    version: 1,
    updatedAt: now,
    title: title.trim() || "Nowy projekt",
    summary: "Lokalny brief produktu z mapą wymagań, ekranów, stanów i przejść.",
    audience: [
      {
        id: "aud-1",
        name: "Właściciel projektu",
        jobs: "Tworzy lokalny projekt i sprawdza jego strukturę bez konta.",
        source: "starter brief",
        assumption: true,
      },
    ],
    scenarios: [
      {
        id: "sc-1",
        personaId: "aud-1",
        title: "Od pustej listy projektów do zapisanego dokumentu",
        source: "starter brief",
        assumption: true,
      },
    ],
    decisions: [
      {
        id: "dec-1",
        decision: "Praca lokalna i deterministyczny eksport bez zewnętrznego dostawcy.",
        rationale: "Brak konta i sieci wymagany dla podstawowego przepływu.",
        source: "starter brief",
        status: "accepted",
      },
    ],
    requirements: [
      {
        id: "req-1",
        title: "Utwórz i otwórz projekt",
        priority: "must",
        acceptance: "Nowy projekt pojawia się na liście, otwiera się i przechodzi do stanu z projektem.",
        decisionIds: ["dec-1"],
        scenarioIds: ["sc-1"],
        flowIds: ["flow-1"],
        screenIds: ["screen-1"],
        stateIds: ["screen-1:empty", "screen-1:default"],
        actionIds: ["act-1"],
        dependsOn: [],
        evidenceIds: ["apps/web/src/routes/Projects.tsx"],
      },
      {
        id: "req-2",
        title: "Edytuj i zapisz dokument",
        priority: "must",
        acceptance: "Edycja tworzy nową wersję, zapis utrwala ją lokalnie, a cofnięcie wraca do poprzedniego stanu.",
        decisionIds: ["dec-1"],
        scenarioIds: ["sc-1"],
        flowIds: ["flow-2"],
        screenIds: ["screen-2"],
        stateIds: ["screen-2:default", "screen-2:edit"],
        actionIds: ["act-2"],
        dependsOn: ["req-1"],
        evidenceIds: ["apps/web/src/routes/Design.tsx"],
      },
    ],
    flows: [
      {
        id: "flow-1",
        title: "Utworzenie projektu",
        requirementIds: ["req-1"],
        screenIds: ["screen-1"],
      },
      {
        id: "flow-2",
        title: "Edycja dokumentu",
        requirementIds: ["req-2"],
        screenIds: ["screen-2"],
      },
    ],
    screens: [
      {
        id: "screen-1",
        name: "Lista projektów",
        flowId: "flow-1",
        requirementId: "req-1",
        frameId: frame1,
        states: [
          { id: "screen-1:empty", name: "Pusto", critical: false, required: true },
          { id: "screen-1:default", name: "Domyślny", critical: true, required: true },
        ],
      },
      {
        id: "screen-2",
        name: "Edytor projektu",
        flowId: "flow-2",
        requirementId: "req-2",
        frameId: frame2,
        states: [
          { id: "screen-2:default", name: "Domyślny", critical: true, required: true },
          { id: "screen-2:edit", name: "Edycja", critical: false, required: true },
        ],
      },
    ],
    actions: [
      {
        id: "act-1",
        from: "screen-1:empty",
        to: "screen-1:default",
        action: "Utwórz projekt",
        requirementId: "req-1",
        critical: true,
      },
      {
        id: "act-2",
        from: "screen-2:default",
        to: "screen-2:edit",
        action: "Edytuj",
        requirementId: "req-2",
        critical: false,
      },
    ],
  };
}

export function isBriefDocument(value: unknown): value is BriefDocument {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<BriefDocument>;
  return (
    candidate.schema === BRIEF_SCHEMA &&
    typeof candidate.version === "number" &&
    typeof candidate.title === "string" &&
    Array.isArray(candidate.audience) &&
    Array.isArray(candidate.scenarios) &&
    Array.isArray(candidate.decisions) &&
    Array.isArray(candidate.requirements) &&
    Array.isArray(candidate.flows) &&
    Array.isArray(candidate.screens) &&
    Array.isArray(candidate.actions) &&
    (candidate.stateExceptions === undefined || isStateExceptionList(candidate.stateExceptions))
  );
}

function isStateExceptionList(value: unknown): value is BriefStateException[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        !!entry &&
        typeof entry === "object" &&
        typeof (entry as BriefStateException).stateId === "string" &&
        typeof (entry as BriefStateException).reason === "string" &&
        typeof (entry as BriefStateException).author === "string" &&
        typeof (entry as BriefStateException).revision === "number",
    )
  );
}

/** True when the brief carries at least one state exception (and so needs `brief.state-exceptions`). */
export function briefUsesStateExceptions(brief: unknown): boolean {
  if (!brief || typeof brief !== "object") return false;
  const list = (brief as { stateExceptions?: unknown }).stateExceptions;
  return Array.isArray(list) && list.length > 0;
}

export interface AddStateExceptionInput {
  stateId: string;
  reason: string;
  author: string;
}

/** Records (or replaces) the exception for a state. The new entry carries the resulting brief version. */
export function addStateException(brief: BriefDocument, input: AddStateExceptionInput): BriefDocument {
  const reason = input.reason.trim();
  const author = input.author.trim();
  if (!reason) throw new Error("Exception reason is required");
  if (!author) throw new Error("Exception author is required");
  if (!brief.screens.some((screen) => screen.states.some((state) => state.id === input.stateId))) {
    throw new Error(`Unknown state: ${input.stateId}`);
  }
  const next = bumped(cloneBrief(brief));
  next.stateExceptions = [
    ...(next.stateExceptions ?? []).filter((entry) => entry.stateId !== input.stateId),
    { stateId: input.stateId, reason, author, revision: next.version },
  ];
  return next;
}

export function removeStateException(brief: BriefDocument, stateId: string): BriefDocument {
  if (!brief.stateExceptions?.some((entry) => entry.stateId === stateId)) {
    throw new Error(`No exception for state: ${stateId}`);
  }
  const next = bumped(cloneBrief(brief));
  const rest = (next.stateExceptions ?? []).filter((entry) => entry.stateId !== stateId);
  if (rest.length > 0) next.stateExceptions = rest;
  else delete next.stateExceptions;
  return next;
}

/** What the product is, in the words of the person. */
export function updateBriefSummary(brief: BriefDocument, summary: string): BriefDocument {
  return summary === brief.summary ? brief : bumped({ ...brief, summary });
}

export function renameRequirement(brief: BriefDocument, id: string, title: string): BriefDocument {
  if (!brief.requirements.some((entry) => entry.id === id)) {
    throw new Error(`Unknown requirement: ${id}`);
  }
  return bumped({
    ...brief,
    requirements: brief.requirements.map((entry) => (entry.id === id ? { ...entry, title } : { ...entry })),
  });
}

export function updateRequirementAcceptance(brief: BriefDocument, id: string, acceptance: string): BriefDocument {
  if (!brief.requirements.some((entry) => entry.id === id)) {
    throw new Error(`Unknown requirement: ${id}`);
  }
  return bumped({
    ...brief,
    requirements: brief.requirements.map((entry) =>
      entry.id === id ? { ...entry, acceptance } : { ...entry },
    ),
  });
}

export function resolveRequirementReview(brief: BriefDocument, id: string): BriefDocument {
  if (!brief.requirements.some((entry) => entry.id === id)) {
    throw new Error(`Unknown requirement: ${id}`);
  }
  return bumped({
    ...brief,
    requirements: brief.requirements.map((entry) =>
      entry.id === id ? { ...entry, reviewNeeded: false } : { ...entry },
    ),
  });
}

/** Records a decision when none is active yet (an empty brief has no decision to supersede). */
export function addDecision(brief: BriefDocument, input: SupersedeDecisionInput): BriefDocument {
  if (!input.decision.trim()) throw new Error("Decision text is required");
  const existing = new Set(brief.decisions.map((entry) => entry.id));
  const newId = input.id ?? nextId("dec", existing);
  if (existing.has(newId)) throw new Error(`Decision already exists: ${newId}`);
  const next = bumped(cloneBrief(brief));
  next.decisions = [
    ...brief.decisions.map((entry) => ({ ...entry })),
    { id: newId, decision: input.decision, rationale: input.rationale, source: input.source, status: "accepted" },
  ];
  return next;
}

export function supersedeDecision(
  brief: BriefDocument,
  oldDecisionId: string,
  input: SupersedeDecisionInput,
): BriefDocument {
  const old = brief.decisions.find((entry) => entry.id === oldDecisionId);
  if (!old) throw new Error(`Unknown decision: ${oldDecisionId}`);
  if (old.status !== "accepted") throw new Error(`Decision is not active: ${oldDecisionId}`);
  const existing = new Set(brief.decisions.map((entry) => entry.id));
  const newId = input.id ?? nextId("dec", existing);
  if (existing.has(newId)) throw new Error(`Decision already exists: ${newId}`);
  const nextVersion = brief.version + 1;
  const next = cloneBrief(brief);
  next.version = nextVersion;
  next.updatedAt = new Date().toISOString();
  next.decisions = brief.decisions.map((entry) =>
    entry.id === oldDecisionId
      ? { ...entry, status: "superseded", supersededBy: newId, supersededAtVersion: nextVersion }
      : { ...entry },
  );
  next.decisions.push({
    id: newId,
    decision: input.decision,
    rationale: input.rationale,
    source: input.source,
    status: "accepted",
  });
  next.requirements = brief.requirements.map((entry) =>
    entry.decisionIds.includes(oldDecisionId)
      ? { ...entry, decisionIds: [...entry.decisionIds], reviewNeeded: true }
      : { ...entry, decisionIds: [...entry.decisionIds] },
  );
  return next;
}

export function linkScreenFrame(brief: BriefDocument, screenId: string, frameId: string | null): BriefDocument {
  if (!brief.screens.some((entry) => entry.id === screenId)) {
    throw new Error(`Unknown screen: ${screenId}`);
  }
  const next = cloneBrief(brief);
  next.screens = brief.screens.map((entry) => (entry.id === screenId ? { ...entry, frameId } : entry));
  return bumped(next);
}

export interface AddScreenForRequirementInput {
  /** Display name of the new screen. Defaults to the requirement title. */
  screenName?: string;
  /** Title of the flow that owns the screen when the requirement has none. */
  flowTitle?: string;
  /** States of the new screen. `key` becomes the suffix of the state ID (`<screenId>:<key>`). */
  states: ReadonlyArray<{ key: string; name: string; critical: boolean; required: boolean }>;
}

/**
 * Inventory entry for a requirement (M6-02.02): gives the requirement one screen with its states,
 * creating a flow when it has none. Idempotent: a requirement that already has a screen is returned
 * unchanged (same object), so a retry never duplicates the screen.
 */
export function addScreenForRequirement(
  brief: BriefDocument,
  requirementId: string,
  input: AddScreenForRequirementInput,
): BriefDocument {
  const requirement = brief.requirements.find((entry) => entry.id === requirementId);
  if (!requirement) throw new Error(`Unknown requirement: ${requirementId}`);
  if (brief.screens.some((screen) => screen.requirementId === requirementId)) return brief;
  const next = bumped(cloneBrief(brief));
  const screenId = nextId("screen", new Set([...brief.screens.map((screen) => screen.id), ...brief.flows.map((flow) => flow.id)]));
  let flowId = requirement.flowIds.find((id) => brief.flows.some((flow) => flow.id === id));
  if (!flowId) {
    flowId = nextId("flow", new Set(brief.flows.map((flow) => flow.id)));
    next.flows.push({
      id: flowId,
      title: input.flowTitle?.trim() || requirement.title,
      requirementIds: [requirementId],
      screenIds: [],
    });
  }
  const flow = next.flows.find((entry) => entry.id === flowId)!;
  flow.screenIds.push(screenId);
  const states = input.states.map((state) => ({
    id: `${screenId}:${state.key}`,
    name: state.name,
    critical: state.critical,
    required: state.required,
  }));
  next.screens.push({
    id: screenId,
    name: input.screenName?.trim() || requirement.title,
    flowId,
    requirementId,
    frameId: null,
    states,
  });
  const target = next.requirements.find((entry) => entry.id === requirementId)!;
  if (!target.flowIds.includes(flowId)) target.flowIds.push(flowId);
  target.screenIds.push(screenId);
  for (const state of states) target.stateIds.push(state.id);
  return next;
}

export function addAction(brief: BriefDocument, input: AddActionInput): BriefDocument {
  const existingActions = new Set(brief.actions.map((entry) => entry.id));
  const id = input.id ?? nextId("act", existingActions);
  if (existingActions.has(id)) throw new Error(`Action already exists: ${id}`);
  const next = cloneBrief(brief);
  next.actions.push({
    id,
    from: input.from,
    to: input.to,
    action: input.action,
    requirementId: input.requirementId,
    critical: input.critical ?? false,
  });
  next.requirements = brief.requirements.map((entry) =>
    entry.id === input.requirementId && !entry.actionIds.includes(id)
      ? { ...entry, actionIds: [...entry.actionIds, id] }
      : { ...entry },
  );
  next.version = brief.version + 1;
  next.updatedAt = new Date().toISOString();
  return next;
}

export function currentAcceptedDecisions(brief: BriefDocument): BriefDecision[] {
  return brief.decisions.filter((entry) => entry.status === "accepted");
}

function detectCycles(edges: Map<string, string[]>): string[][] {
  const marks = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seen = new Set<string>();
  const visit = (node: string) => {
    marks.set(node, 1);
    stack.push(node);
    for (const next of edges.get(node) ?? []) {
      const mark = marks.get(next) ?? 0;
      if (mark === 0) {
        visit(next);
      } else if (mark === 1) {
        const start = stack.lastIndexOf(next);
        if (start >= 0) {
          const cycle = [...stack.slice(start), next];
          const key = cycle.join(" -> ");
          if (!seen.has(key)) {
            seen.add(key);
            cycles.push(cycle);
          }
        }
      }
    }
    stack.pop();
    marks.set(node, 2);
  };
  for (const node of edges.keys()) {
    if ((marks.get(node) ?? 0) === 0) visit(node);
  }
  return cycles;
}

export function validateBriefGraph(
  brief: BriefDocument,
  options: BriefValidationOptions = {},
): BriefValidationResult {
  const issues: BriefIssue[] = [];
  const add = (code: BriefIssueCode, message: string, entityId?: string, path?: string) => {
    issues.push({ code, severity: "error", message, entityId, path });
  };

  const audienceIds = new Set(brief.audience.map((entry) => entry.id));
  const scenarioIds = new Set(brief.scenarios.map((entry) => entry.id));
  const decisionIds = new Set(brief.decisions.map((entry) => entry.id));
  const requirementIds = new Set(brief.requirements.map((entry) => entry.id));
  const flowIds = new Set(brief.flows.map((entry) => entry.id));
  const screenIds = new Set(brief.screens.map((entry) => entry.id));
  const stateToScreen = new Map<string, BriefScreen>();
  const stateIds = new Set<string>();
  for (const screen of brief.screens) {
    for (const state of screen.states) {
      stateIds.add(state.id);
      stateToScreen.set(state.id, screen);
    }
  }
  const actionIds = new Set(brief.actions.map((entry) => entry.id));
  const knownFrames = options.knownFrameIds ? new Set(options.knownFrameIds) : null;

  const seenIds = new Map<string, string>();
  const registerId = (kind: string, id: string) => {
    const previous = seenIds.get(id);
    if (previous) {
      add("DUPLICATE_ID", `ID ${id} appears more than once (${previous} and ${kind}).`, id);
    } else {
      seenIds.set(id, kind);
    }
  };
  for (const entry of brief.audience) registerId("audience", entry.id);
  for (const entry of brief.scenarios) registerId("scenario", entry.id);
  for (const entry of brief.decisions) registerId("decision", entry.id);
  for (const entry of brief.requirements) registerId("requirement", entry.id);
  for (const entry of brief.flows) registerId("flow", entry.id);
  for (const entry of brief.screens) {
    registerId("screen", entry.id);
    for (const state of entry.states) registerId("state", state.id);
  }
  for (const entry of brief.actions) registerId("action", entry.id);

  for (const scenario of brief.scenarios) {
    if (!audienceIds.has(scenario.personaId)) {
      add(
        "ORPHAN_REFERENCE",
        `Scenario ${scenario.id} points to audience ${scenario.personaId}, which does not exist.`,
        scenario.id,
        `scenarios.${scenario.id}.personaId`,
      );
    }
  }

  const seenExceptions = new Set<string>();
  for (const exception of brief.stateExceptions ?? []) {
    if (!stateIds.has(exception.stateId)) {
      add(
        "ORPHAN_REFERENCE",
        `A state exception points to state ${exception.stateId}, which does not exist.`,
        exception.stateId,
        `stateExceptions.${exception.stateId}`,
      );
    }
    if (seenExceptions.has(exception.stateId)) {
      add("DUPLICATE_ID", `State ${exception.stateId} has more than one exception.`, exception.stateId);
    }
    seenExceptions.add(exception.stateId);
  }

  for (const decision of brief.decisions) {
    if (decision.status === "superseded" && decision.supersededBy && !decisionIds.has(decision.supersededBy)) {
      add(
        "ORPHAN_REFERENCE",
        `Decision ${decision.id} is superseded by ${decision.supersededBy}, which does not exist.`,
        decision.id,
        `decisions.${decision.id}.supersededBy`,
      );
    }
  }

  for (const requirement of brief.requirements) {
    if (!requirement.acceptance.trim()) {
      add(
        "EMPTY_ACCEPTANCE",
        `Requirement ${requirement.id} has empty acceptance criteria.`,
        requirement.id,
        `requirements.${requirement.id}.acceptance`,
      );
    }
    if (requirement.screenIds.length === 0 && requirement.flowIds.length === 0) {
      add(
        "UNMAPPED_REQUIREMENT",
        `Requirement ${requirement.id} has no linked screen or flow.`,
        requirement.id,
        `requirements.${requirement.id}`,
      );
    }
    const referenceGroups: Array<[string[], Set<string>, string]> = [
      [requirement.decisionIds, decisionIds, "decisions"],
      [requirement.scenarioIds, scenarioIds, "scenarios"],
      [requirement.flowIds, flowIds, "flows"],
      [requirement.screenIds, screenIds, "screens"],
      [requirement.stateIds, stateIds, "states"],
      [requirement.actionIds, actionIds, "actions"],
      [requirement.dependsOn, requirementIds, "requirements"],
    ];
    for (const [ids, target, label] of referenceGroups) {
      for (const id of ids) {
        if (!target.has(id)) {
          add(
            "ORPHAN_REFERENCE",
            `Requirement ${requirement.id} lists an id under ${label} that does not exist: ${id}.`,
            requirement.id,
            `requirements.${requirement.id}.${label}`,
          );
        }
      }
    }
    for (const screenId of requirement.screenIds) {
      const screen = brief.screens.find((entry) => entry.id === screenId);
      if (screen && screen.requirementId !== requirement.id) {
        add(
          "TRACEABILITY_MISMATCH",
          `Screen ${screen.id} points to another requirement than ${requirement.id}, which lists it.`,
          screen.id,
          `screens.${screen.id}.requirementId`,
        );
      }
    }
    for (const flowId of requirement.flowIds) {
      const flow = brief.flows.find((entry) => entry.id === flowId);
      if (flow && !flow.requirementIds.includes(requirement.id)) {
        add(
          "TRACEABILITY_MISMATCH",
          `Flow ${flow.id} does not list requirement ${requirement.id}.`,
          flow.id,
          `flows.${flow.id}.requirementIds`,
        );
      }
    }
    for (const actionId of requirement.actionIds) {
      const action = brief.actions.find((entry) => entry.id === actionId);
      if (action && action.requirementId !== requirement.id) {
        add(
          "TRACEABILITY_MISMATCH",
          `Action ${action.id} points to another requirement than ${requirement.id}.`,
          action.id,
          `actions.${action.id}.requirementId`,
        );
      }
    }
    for (const stateId of requirement.stateIds) {
      const owner = stateToScreen.get(stateId);
      if (owner && !requirement.screenIds.includes(owner.id)) {
        add(
          "TRACEABILITY_MISMATCH",
          `State ${stateId} belongs to screen ${owner.id}, which requirement ${requirement.id} does not list.`,
          requirement.id,
          `requirements.${requirement.id}.stateIds`,
        );
      }
    }
  }

  for (const flow of brief.flows) {
    for (const requirementId of flow.requirementIds) {
      if (!requirementIds.has(requirementId)) {
        add(
          "ORPHAN_REFERENCE",
          `Flow ${flow.id} points to requirement ${requirementId}, which does not exist.`,
          flow.id,
          `flows.${flow.id}.requirementIds`,
        );
      } else {
        const requirement = brief.requirements.find((entry) => entry.id === requirementId);
        if (requirement && !requirement.flowIds.includes(flow.id)) {
          add(
            "TRACEABILITY_MISMATCH",
            `Requirement ${requirement.id} does not list flow ${flow.id}.`,
            flow.id,
            `flows.${flow.id}.requirementIds`,
          );
        }
      }
    }
    for (const screenId of flow.screenIds) {
      if (!screenIds.has(screenId)) {
        add(
          "ORPHAN_REFERENCE",
          `Flow ${flow.id} points to screen ${screenId}, which does not exist.`,
          flow.id,
          `flows.${flow.id}.screenIds`,
        );
      } else {
        const screen = brief.screens.find((entry) => entry.id === screenId);
        if (screen && screen.flowId !== flow.id) {
          add(
            "TRACEABILITY_MISMATCH",
            `Screen ${screen.id} points to another flow than ${flow.id}.`,
            screen.id,
            `screens.${screen.id}.flowId`,
          );
        }
      }
    }
  }

  for (const screen of brief.screens) {
    if (!requirementIds.has(screen.requirementId)) {
      add(
        "ORPHAN_REFERENCE",
        `Screen ${screen.id} points to requirement ${screen.requirementId}, which does not exist.`,
        screen.id,
        `screens.${screen.id}.requirementId`,
      );
    } else {
      const requirement = brief.requirements.find((entry) => entry.id === screen.requirementId);
      if (requirement && !requirement.screenIds.includes(screen.id)) {
        add(
          "TRACEABILITY_MISMATCH",
          `Requirement ${requirement.id} does not list screen ${screen.id}.`,
          screen.id,
          `screens.${screen.id}.requirementId`,
        );
      }
      if (requirement) {
        for (const state of screen.states) {
          if (!requirement.stateIds.includes(state.id)) {
            add(
              "TRACEABILITY_MISMATCH",
              `State ${state.id} is not assigned to requirement ${requirement.id}.`,
              state.id,
              `screens.${screen.id}.states`,
            );
          }
        }
      }
    }
    if (!flowIds.has(screen.flowId)) {
      add(
        "ORPHAN_REFERENCE",
        `Screen ${screen.id} points to flow ${screen.flowId}, which does not exist.`,
        screen.id,
        `screens.${screen.id}.flowId`,
      );
    } else {
      const flow = brief.flows.find((entry) => entry.id === screen.flowId);
      if (flow && !flow.screenIds.includes(screen.id)) {
        add(
          "TRACEABILITY_MISMATCH",
          `Flow ${flow.id} does not list screen ${screen.id}.`,
          screen.id,
          `screens.${screen.id}.flowId`,
        );
      }
    }
    if (screen.frameId && knownFrames && !knownFrames.has(screen.frameId)) {
      add(
        "MISSING_FRAME",
        `Frame ${screen.frameId} linked to screen ${screen.name} does not exist in the project.`,
        screen.id,
        `screens.${screen.id}.frameId`,
      );
    }
  }

  for (const action of brief.actions) {
    if (!stateIds.has(action.from)) {
      add(
        "DANGLING_TRANSITION",
        `Action ${action.id} starts from state ${action.from}, which does not exist.`,
        action.id,
        `actions.${action.id}.from`,
      );
    }
    if (!stateIds.has(action.to)) {
      add(
        "DANGLING_TRANSITION",
        `Action ${action.id} leads to state ${action.to}, which does not exist.`,
        action.id,
        `actions.${action.id}.to`,
      );
    }
    if (!requirementIds.has(action.requirementId)) {
      add(
        "ORPHAN_REFERENCE",
        `Action ${action.id} points to requirement ${action.requirementId}, which does not exist.`,
        action.id,
        `actions.${action.id}.requirementId`,
      );
    } else {
      const requirement = brief.requirements.find((entry) => entry.id === action.requirementId);
      if (requirement && !requirement.actionIds.includes(action.id)) {
        add(
          "TRACEABILITY_MISMATCH",
          `Requirement ${requirement.id} does not list action ${action.id}.`,
          action.id,
          `actions.${action.id}.requirementId`,
        );
      }
    }
  }

  const actionEdges = new Map<string, string[]>();
  for (const stateId of stateIds) actionEdges.set(stateId, []);
  for (const action of brief.actions) {
    if (!actionEdges.has(action.from)) actionEdges.set(action.from, []);
    actionEdges.get(action.from)!.push(action.to);
  }
  const actionCycles = detectCycles(actionEdges);
  for (const cycle of actionCycles) {
    add("ACTION_CYCLE", `Cycle of transitions: ${cycle.join(" -> ")}.`, cycle[0]);
  }

  const requirementEdges = new Map<string, string[]>();
  for (const requirement of brief.requirements) {
    requirementEdges.set(requirement.id, requirement.dependsOn.filter((id) => requirementIds.has(id)));
  }
  const requirementCycles = detectCycles(requirementEdges);
  for (const cycle of requirementCycles) {
    add("REQUIREMENT_CYCLE", `Cycle of requirement dependencies: ${cycle.join(" -> ")}.`, cycle[0]);
  }

  let totalCriticalPairs = 0;
  let mappedCriticalPairs = 0;
  for (const screen of brief.screens) {
    const requirement = brief.requirements.find((entry) => entry.id === screen.requirementId);
    for (const state of screen.states) {
      if (!state.critical) continue;
      totalCriticalPairs += 1;
      if (
        requirement &&
        requirement.acceptance.trim().length > 0 &&
        requirement.screenIds.includes(screen.id) &&
        requirement.stateIds.includes(state.id)
      ) {
        mappedCriticalPairs += 1;
      }
    }
  }
  for (const action of brief.actions) {
    if (!action.critical) continue;
    totalCriticalPairs += 1;
    const requirement = brief.requirements.find((entry) => entry.id === action.requirementId);
    if (
      requirement &&
      requirement.acceptance.trim().length > 0 &&
      requirement.actionIds.includes(action.id) &&
      stateIds.has(action.from) &&
      stateIds.has(action.to)
    ) {
      mappedCriticalPairs += 1;
    }
  }

  const totalRequirements = brief.requirements.length;
  const mappedRequirements = brief.requirements.filter(
    (entry) =>
      entry.acceptance.trim().length > 0 &&
      entry.screenIds.length > 0 &&
      entry.screenIds.every((id) => screenIds.has(id)),
  ).length;
  const requirementsWithAcceptance = brief.requirements.filter((entry) => entry.acceptance.trim().length > 0).length;

  const counts = {
    orphans: issues.filter((issue) => issue.code === "ORPHAN_REFERENCE" || issue.code === "UNMAPPED_REQUIREMENT").length,
    cycles: issues.filter((issue) => issue.code === "ACTION_CYCLE" || issue.code === "REQUIREMENT_CYCLE").length,
    danglingTransitions: issues.filter((issue) => issue.code === "DANGLING_TRANSITION").length,
    traceabilityMismatches: issues.filter((issue) => issue.code === "TRACEABILITY_MISMATCH").length,
    unmappedRequirements: issues.filter((issue) => issue.code === "UNMAPPED_REQUIREMENT").length,
    emptyAcceptances: issues.filter((issue) => issue.code === "EMPTY_ACCEPTANCE").length,
    missingFrames: issues.filter((issue) => issue.code === "MISSING_FRAME").length,
  };

  return {
    ok: issues.every((issue) => issue.severity !== "error"),
    issues,
    counts,
    coverage: {
      totalRequirements,
      mappedRequirements,
      requirementsWithAcceptance,
      totalCriticalPairs,
      mappedCriticalPairs,
      criticalCoveragePct:
        totalCriticalPairs === 0 ? 100 : Math.round((mappedCriticalPairs / totalCriticalPairs) * 10000) / 100,
      totalStates: stateIds.size,
      totalActions: brief.actions.length,
    },
  };
}

/** A brief with no content: what a new project starts with. */
export function createEmptyBrief(title: string): BriefDocument {
  return {
    schema: BRIEF_SCHEMA,
    version: 1,
    updatedAt: new Date().toISOString(),
    title: title.trim() || "New project",
    summary: "",
    audience: [],
    scenarios: [],
    decisions: [],
    requirements: [],
    flows: [],
    screens: [],
    actions: [],
  };
}

/**
 * True when `brief` is still the generated starter brief (never edited): same content as
 * `createStarterBrief`, version 1, ignoring timestamps and screen→frame links.
 */
export function isUntouchedStarterBrief(brief: BriefDocument): boolean {
  if (brief.version !== 1) return false;
  const normalize = (value: BriefDocument) =>
    JSON.stringify({
      ...value,
      updatedAt: "",
      screens: value.screens.map((screen) => ({ ...screen, frameId: null })),
    });
  return normalize(brief) === normalize(createStarterBrief(brief.title));
}

export interface AddRequirementInput {
  id?: string;
  title: string;
  priority?: BriefPriority;
  acceptance?: string;
}

export function addRequirement(brief: BriefDocument, input: AddRequirementInput): BriefDocument {
  const existing = new Set(brief.requirements.map((entry) => entry.id));
  const id = input.id ?? nextId("req", existing);
  if (existing.has(id)) throw new Error(`Requirement already exists: ${id}`);
  const next = bumped(cloneBrief(brief));
  next.requirements.push({
    id,
    title: input.title,
    priority: input.priority ?? "should",
    acceptance: input.acceptance ?? "",
    decisionIds: [],
    scenarioIds: [],
    flowIds: [],
    screenIds: [],
    stateIds: [],
    actionIds: [],
    dependsOn: [],
    evidenceIds: [],
  });
  return next;
}

/** Removes a requirement and everything that exists only for it (its flows' links, screens, actions). */
export function removeRequirement(brief: BriefDocument, id: string): BriefDocument {
  if (!brief.requirements.some((entry) => entry.id === id)) throw new Error(`Unknown requirement: ${id}`);
  const next = bumped(cloneBrief(brief));
  const removedScreens = new Set(brief.screens.filter((s) => s.requirementId === id).map((s) => s.id));
  const removedStates = new Set(
    brief.screens.filter((s) => removedScreens.has(s.id)).flatMap((s) => s.states.map((st) => st.id)),
  );
  const removedActions = new Set(
    brief.actions
      .filter((a) => a.requirementId === id || removedStates.has(a.from) || removedStates.has(a.to))
      .map((a) => a.id),
  );
  next.requirements = next.requirements
    .filter((entry) => entry.id !== id)
    .map((entry) => ({
      ...entry,
      dependsOn: entry.dependsOn.filter((dep) => dep !== id),
      screenIds: entry.screenIds.filter((sid) => !removedScreens.has(sid)),
      stateIds: entry.stateIds.filter((sid) => !removedStates.has(sid)),
      actionIds: entry.actionIds.filter((aid) => !removedActions.has(aid)),
    }));
  next.screens = next.screens.filter((s) => !removedScreens.has(s.id));
  next.actions = next.actions.filter((a) => !removedActions.has(a.id));
  if (next.stateExceptions) {
    const kept = next.stateExceptions.filter((entry) => !removedStates.has(entry.stateId));
    if (kept.length > 0) next.stateExceptions = kept;
    else delete next.stateExceptions;
  }
  next.flows = next.flows
    .map((flow) => ({
      ...flow,
      requirementIds: flow.requirementIds.filter((rid) => rid !== id),
      screenIds: flow.screenIds.filter((sid) => !removedScreens.has(sid)),
    }))
    .filter((flow) => flow.requirementIds.length > 0);
  const liveFlows = new Set(next.flows.map((flow) => flow.id));
  next.requirements = next.requirements.map((entry) => ({
    ...entry,
    flowIds: entry.flowIds.filter((fid) => liveFlows.has(fid)),
  }));
  return next;
}

export function addAudience(brief: BriefDocument, input: { name: string; jobs?: string }): BriefDocument {
  const next = bumped(cloneBrief(brief));
  next.audience.push({
    id: nextId("aud", new Set(brief.audience.map((entry) => entry.id))),
    name: input.name,
    jobs: input.jobs ?? "",
    source: "owner",
    assumption: false,
  });
  return next;
}

export function updateAudience(
  brief: BriefDocument,
  id: string,
  patch: { name?: string; jobs?: string },
): BriefDocument {
  if (!brief.audience.some((entry) => entry.id === id)) throw new Error(`Unknown audience: ${id}`);
  const next = bumped(cloneBrief(brief));
  next.audience = next.audience.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry));
  return next;
}

/** Removes an audience entry and the scenarios that belong to it. */
export function removeAudience(brief: BriefDocument, id: string): BriefDocument {
  if (!brief.audience.some((entry) => entry.id === id)) throw new Error(`Unknown audience: ${id}`);
  const next = bumped(cloneBrief(brief));
  const dropped = new Set(brief.scenarios.filter((s) => s.personaId === id).map((s) => s.id));
  next.audience = next.audience.filter((entry) => entry.id !== id);
  next.scenarios = next.scenarios.filter((s) => !dropped.has(s.id));
  next.requirements = next.requirements.map((req) => ({
    ...req,
    scenarioIds: req.scenarioIds.filter((sid) => !dropped.has(sid)),
  }));
  return next;
}

export function addScenario(brief: BriefDocument, input: { personaId: string; title: string }): BriefDocument {
  if (!brief.audience.some((entry) => entry.id === input.personaId)) {
    throw new Error(`Unknown audience: ${input.personaId}`);
  }
  const next = bumped(cloneBrief(brief));
  next.scenarios.push({
    id: nextId("sc", new Set(brief.scenarios.map((entry) => entry.id))),
    personaId: input.personaId,
    title: input.title,
    source: "owner",
    assumption: false,
  });
  return next;
}

export function updateScenario(brief: BriefDocument, id: string, patch: { title: string }): BriefDocument {
  if (!brief.scenarios.some((entry) => entry.id === id)) throw new Error(`Unknown scenario: ${id}`);
  const next = bumped(cloneBrief(brief));
  next.scenarios = next.scenarios.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry));
  return next;
}

export function removeScenario(brief: BriefDocument, id: string): BriefDocument {
  if (!brief.scenarios.some((entry) => entry.id === id)) throw new Error(`Unknown scenario: ${id}`);
  const next = bumped(cloneBrief(brief));
  next.scenarios = next.scenarios.filter((entry) => entry.id !== id);
  next.requirements = next.requirements.map((req) => ({
    ...req,
    scenarioIds: req.scenarioIds.filter((sid) => sid !== id),
  }));
  return next;
}

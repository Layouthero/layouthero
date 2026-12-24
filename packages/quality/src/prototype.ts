// Prototype interactions and presentation — C6-03 (M6-05).
// Pure, read-only prototype graph derived from a BriefDocument: transition
// validation, unsupported interaction diagnostics, deterministic playback
// (play/back/reset), and approved prototype transition changes.
import { canonicalJson } from "@layouthero/core";
import type { BriefDocument } from "@layouthero/core";

export const PROTOTYPE_SCHEMA = "layouthero-prototype-v1" as const;
export const PROTOTYPE_CHANGE_SCHEMA = "layouthero-prototype-change-v1" as const;

export const SUPPORTED_PROTOTYPE_EVENTS = [
  "click",
  "submit",
  "change",
  "input",
  "hover",
  "press",
  "load",
] as const;
export type SupportedPrototypeEvent = (typeof SUPPORTED_PROTOTYPE_EVENTS)[number];

const SUPPORTED_EVENT_SET: ReadonlySet<string> = new Set(SUPPORTED_PROTOTYPE_EVENTS);

// Deterministic, synchronous canonical hash used for the read-only guarantee.
// The canonical JSON text itself is also compared where exact equality matters.
export function hashCanonicalValue(value: unknown): string {
  const text = canonicalJson(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a32:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export interface PrototypeState {
  id: string;
  screenId: string;
  name: string;
  critical: boolean;
  required: boolean;
  frameId: string | null;
}

export interface PrototypeTransition {
  id: string;
  from: string;
  to: string;
  event: string;
  action: string;
  critical: boolean;
}

export interface PrototypeDocument {
  schema: typeof PROTOTYPE_SCHEMA;
  version: number;
  title: string;
  startStateId: string | null;
  states: PrototypeState[];
  transitions: PrototypeTransition[];
}

export interface PrototypeFromBriefOptions {
  /** Explicit start state. Pass null to mark the prototype as having no start frame. */
  startStateId?: string | null;
  /** Trigger event assigned to brief actions. Defaults to "click". */
  defaultEvent?: string;
}

export function prototypeFromBrief(
  brief: BriefDocument,
  options: PrototypeFromBriefOptions = {},
): PrototypeDocument {
  const states: PrototypeState[] = [];
  for (const screen of brief.screens) {
    for (const state of screen.states) {
      states.push({
        id: state.id,
        screenId: screen.id,
        name: state.name,
        critical: state.critical,
        required: state.required,
        frameId: screen.frameId,
      });
    }
  }
  const transitions: PrototypeTransition[] = brief.actions.map((action) => ({
    id: action.id,
    from: action.from,
    to: action.to,
    event: options.defaultEvent ?? "click",
    action: action.action,
    critical: action.critical,
  }));
  const explicitStart = "startStateId" in options ? options.startStateId ?? null : undefined;
  const startStateId =
    explicitStart !== undefined ? explicitStart : brief.actions[0]?.from ?? states[0]?.id ?? null;
  return {
    schema: PROTOTYPE_SCHEMA,
    version: brief.version,
    title: brief.title,
    startStateId,
    states,
    transitions,
  };
}

export type PrototypeDiagnosticCode =
  | "DANGLING_EDGE"
  | "INVALID_EVENT"
  | "CIRCULAR_FLOW"
  | "NO_START_FRAME"
  | "MISSING_DESTINATION"
  | "UNREACHABLE_STATE"
  | "UNREACHABLE_ACTION"
  | "DUPLICATE_ID";

export interface PrototypeDiagnostic {
  code: PrototypeDiagnosticCode;
  severity: "error" | "warning";
  message: string;
  transitionId?: string;
  stateId?: string;
  path?: string;
}

export interface PrototypeDiagnosticCounts {
  danglingEdges: number;
  invalidEvents: number;
  circularFlows: number;
  noStartFrame: number;
  missingDestinations: number;
  unreachableStates: number;
  unreachableActions: number;
  duplicateIds: number;
}

export interface PrototypeValidationResult {
  ok: boolean;
  diagnostics: PrototypeDiagnostic[];
  counts: PrototypeDiagnosticCounts;
  reachableStateIds: string[];
  unreachableStateIds: string[];
  unreachableActionIds: string[];
  cycles: string[][];
}

export interface PrototypeValidationOptions {
  /** Known project frame IDs. When set, state frame links to other frames are flagged. */
  knownFrameIds?: Iterable<string>;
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

export function validatePrototype(
  prototype: PrototypeDocument,
  options: PrototypeValidationOptions = {},
): PrototypeValidationResult {
  const diagnostics: PrototypeDiagnostic[] = [];
  const add = (
    code: PrototypeDiagnosticCode,
    severity: "error" | "warning",
    message: string,
    extra: { transitionId?: string; stateId?: string; path?: string } = {},
  ) => {
    diagnostics.push({ code, severity, message, ...extra });
  };

  const stateIds = new Set<string>();
  for (const state of prototype.states) {
    if (stateIds.has(state.id)) {
      add("DUPLICATE_ID", "error", `Duplicate state ID ${state.id} in prototype.`, {
        stateId: state.id,
        path: `states.${state.id}`,
      });
    }
    stateIds.add(state.id);
  }

  const transitionIds = new Set<string>();
  for (const transition of prototype.transitions) {
    if (transitionIds.has(transition.id)) {
      add("DUPLICATE_ID", "error", `Duplicate transition ID ${transition.id} in prototype.`, {
        transitionId: transition.id,
        path: `transitions.${transition.id}`,
      });
    }
    transitionIds.add(transition.id);
  }

  const startStateId =
    prototype.startStateId !== null && stateIds.has(prototype.startStateId)
      ? prototype.startStateId
      : null;
  if (startStateId === null) {
    add(
      "NO_START_FRAME",
      "error",
      prototype.startStateId
        ? `Start frame ${prototype.startStateId} is not present in the prototype.`
        : "Prototype has no designated start frame.",
      { path: "startStateId", ...(prototype.startStateId ? { stateId: prototype.startStateId } : {}) },
    );
  }

  const knownFrames = options.knownFrameIds ? new Set(options.knownFrameIds) : null;
  if (knownFrames) {
    for (const state of prototype.states) {
      if (state.frameId !== null && !knownFrames.has(state.frameId)) {
        add(
          "MISSING_DESTINATION",
          "error",
          `Frame ${state.frameId} linked from state ${state.id} is absent from the project.`,
          { stateId: state.id, path: `states.${state.id}.frameId` },
        );
      }
    }
  }

  const graphEdges = new Map<string, string[]>();
  for (const stateId of stateIds) graphEdges.set(stateId, []);

  for (const transition of prototype.transitions) {
    const from = transition.from.trim();
    const to = transition.to.trim();
    if (from.length === 0 || to.length === 0) {
      add(
        "DANGLING_EDGE",
        "error",
        `Transition ${transition.id} has no valid ${from.length === 0 ? "source" : "destination"}.`,
        { transitionId: transition.id, path: `transitions.${transition.id}` },
      );
    } else {
      if (!stateIds.has(from)) {
        add(
          "DANGLING_EDGE",
          "error",
          `Transition ${transition.id} starts from missing state ${from}.`,
          { transitionId: transition.id, path: `transitions.${transition.id}.from` },
        );
      }
      if (!stateIds.has(to)) {
        add(
          "MISSING_DESTINATION",
          "error",
          `Transition ${transition.id} targets missing destination state ${to}.`,
          { transitionId: transition.id, path: `transitions.${transition.id}.to` },
        );
      }
      if (stateIds.has(from) && stateIds.has(to)) {
        graphEdges.get(from)!.push(to);
      }
    }
    if (!SUPPORTED_EVENT_SET.has(transition.event)) {
      add(
        "INVALID_EVENT",
        "error",
        `Transition ${transition.id} uses unsupported event type "${transition.event}".`,
        { transitionId: transition.id, path: `transitions.${transition.id}.event` },
      );
    }
  }

  const cycles = detectCycles(graphEdges);
  for (const cycle of cycles) {
    add("CIRCULAR_FLOW", "warning", `Circular flow: ${cycle.join(" -> ")}.`, {
      stateId: cycle[0],
      path: "transitions",
    });
  }

  const reachable = new Set<string>();
  if (startStateId !== null) {
    const queue: string[] = [startStateId];
    reachable.add(startStateId);
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const next of graphEdges.get(current) ?? []) {
        if (!reachable.has(next)) {
          reachable.add(next);
          queue.push(next);
        }
      }
    }
    for (const state of prototype.states) {
      if (!reachable.has(state.id)) {
        add(
          "UNREACHABLE_STATE",
          "warning",
          `State ${state.id} is not reachable from start frame ${startStateId}.`,
          { stateId: state.id, path: `states.${state.id}` },
        );
      }
    }
    for (const transition of prototype.transitions) {
      const from = transition.from.trim();
      if (from.length > 0 && stateIds.has(from) && !reachable.has(from)) {
        add(
          "UNREACHABLE_ACTION",
          "warning",
          `Transition ${transition.id} starts from unreachable state ${from}.`,
          { transitionId: transition.id, path: `transitions.${transition.id}.from` },
        );
      }
    }
  }

  const counts: PrototypeDiagnosticCounts = {
    danglingEdges: diagnostics.filter((entry) => entry.code === "DANGLING_EDGE").length,
    invalidEvents: diagnostics.filter((entry) => entry.code === "INVALID_EVENT").length,
    circularFlows: diagnostics.filter((entry) => entry.code === "CIRCULAR_FLOW").length,
    noStartFrame: diagnostics.filter((entry) => entry.code === "NO_START_FRAME").length,
    missingDestinations: diagnostics.filter((entry) => entry.code === "MISSING_DESTINATION").length,
    unreachableStates: diagnostics.filter((entry) => entry.code === "UNREACHABLE_STATE").length,
    unreachableActions: diagnostics.filter((entry) => entry.code === "UNREACHABLE_ACTION").length,
    duplicateIds: diagnostics.filter((entry) => entry.code === "DUPLICATE_ID").length,
  };

  return {
    ok: diagnostics.every((entry) => entry.severity !== "error"),
    diagnostics,
    counts,
    reachableStateIds: Array.from(reachable),
    unreachableStateIds: prototype.states.filter((state) => !reachable.has(state.id)).map((state) => state.id),
    unreachableActionIds: prototype.transitions
      .filter((transition) => {
        const from = transition.from.trim();
        return from.length > 0 && stateIds.has(from) && !reachable.has(from);
      })
      .map((transition) => transition.id),
    cycles,
  };
}

// --- Deterministic read-only click-through playback ---

export type PrototypePlaybackErrorCode =
  | PrototypeDiagnosticCode
  | "UNKNOWN_TRANSITION"
  | "TRANSITION_NOT_AVAILABLE";

export interface PrototypePlaybackError {
  code: PrototypePlaybackErrorCode;
  severity: "error";
  message: string;
  transitionId?: string;
  stateId?: string;
}

export interface PrototypePlaybackSession {
  prototypeVersion: number;
  startStateId: string | null;
  currentStateId: string | null;
  /** Visited states in order, including the current state. */
  history: string[];
  /** Transition IDs taken in order. */
  steps: string[];
  /** Hash of the canonical source captured at start; preserved by every step. */
  canonicalHash: string;
}

export interface PrototypePlaybackResult {
  ok: boolean;
  moved: boolean;
  session: PrototypePlaybackSession;
  transition?: PrototypeTransition;
  error?: PrototypePlaybackError;
}

function cloneSession(session: PrototypePlaybackSession): PrototypePlaybackSession {
  return {
    prototypeVersion: session.prototypeVersion,
    startStateId: session.startStateId,
    currentStateId: session.currentStateId,
    history: [...session.history],
    steps: [...session.steps],
    canonicalHash: session.canonicalHash,
  };
}

export function isPlaybackReadOnly(session: PrototypePlaybackSession, canonicalSource: unknown): boolean {
  return hashCanonicalValue(canonicalSource) === session.canonicalHash;
}

export function startPrototypePlayback(
  prototype: PrototypeDocument,
  canonicalSource: unknown = prototype,
): PrototypePlaybackResult {
  const stateIds = new Set(prototype.states.map((state) => state.id));
  const canonicalHash = hashCanonicalValue(canonicalSource);
  const startStateId =
    prototype.startStateId !== null && stateIds.has(prototype.startStateId)
      ? prototype.startStateId
      : null;
  if (startStateId === null) {
    return {
      ok: false,
      moved: false,
      session: {
        prototypeVersion: prototype.version,
        startStateId: null,
        currentStateId: null,
        history: [],
        steps: [],
        canonicalHash,
      },
      error: {
        code: "NO_START_FRAME",
        severity: "error",
        message: prototype.startStateId
          ? `Start frame ${prototype.startStateId} is not present in the prototype.`
          : "Prototype has no designated start frame.",
        ...(prototype.startStateId ? { stateId: prototype.startStateId } : {}),
      },
    };
  }
  return {
    ok: true,
    moved: false,
    session: {
      prototypeVersion: prototype.version,
      startStateId,
      currentStateId: startStateId,
      history: [startStateId],
      steps: [],
      canonicalHash,
    },
  };
}

export function stepPrototypePlayback(
  session: PrototypePlaybackSession,
  prototype: PrototypeDocument,
  transitionId: string,
): PrototypePlaybackResult {
  const next = cloneSession(session);
  if (session.currentStateId === null || session.startStateId === null) {
    return {
      ok: false,
      moved: false,
      session: next,
      error: {
        code: "NO_START_FRAME",
        severity: "error",
        message: "Playback has no start frame.",
      },
    };
  }
  const transition = prototype.transitions.find((entry) => entry.id === transitionId);
  if (!transition) {
    return {
      ok: false,
      moved: false,
      session: next,
      error: {
        code: "UNKNOWN_TRANSITION",
        severity: "error",
        message: `Transition ${transitionId} does not exist in the prototype.`,
        transitionId,
      },
    };
  }
  if (transition.from !== session.currentStateId) {
    return {
      ok: false,
      moved: false,
      session: next,
      transition,
      error: {
        code: "TRANSITION_NOT_AVAILABLE",
        severity: "error",
        message: `Transition ${transitionId} starts at ${transition.from}, not at current state ${session.currentStateId}.`,
        transitionId,
        stateId: session.currentStateId,
      },
    };
  }
  if (!SUPPORTED_EVENT_SET.has(transition.event)) {
    return {
      ok: false,
      moved: false,
      session: next,
      transition,
      error: {
        code: "INVALID_EVENT",
        severity: "error",
        message: `Transition ${transitionId} uses unsupported event type "${transition.event}".`,
        transitionId,
      },
    };
  }
  const stateIds = new Set(prototype.states.map((state) => state.id));
  if (!stateIds.has(transition.to)) {
    return {
      ok: false,
      moved: false,
      session: next,
      transition,
      error: {
        code: "MISSING_DESTINATION",
        severity: "error",
        message: `Transition ${transitionId} targets missing destination state ${transition.to}.`,
        transitionId,
        stateId: transition.to,
      },
    };
  }
  next.currentStateId = transition.to;
  next.history.push(transition.to);
  next.steps.push(transition.id);
  return { ok: true, moved: true, session: next, transition };
}

export function backPrototypePlayback(session: PrototypePlaybackSession): PrototypePlaybackResult {
  const next = cloneSession(session);
  if (next.history.length <= 1) {
    return { ok: true, moved: false, session: next };
  }
  next.history.pop();
  next.steps.pop();
  next.currentStateId = next.history[next.history.length - 1] ?? next.startStateId;
  return { ok: true, moved: true, session: next };
}

export function resetPrototypePlayback(
  session: PrototypePlaybackSession,
  prototype: PrototypeDocument,
): PrototypePlaybackResult {
  const stateIds = new Set(prototype.states.map((state) => state.id));
  if (session.startStateId === null || !stateIds.has(session.startStateId)) {
    return {
      ok: false,
      moved: false,
      session: cloneSession(session),
      error: {
        code: "NO_START_FRAME",
        severity: "error",
        message: "Playback has no start frame to reset to.",
      },
    };
  }
  const moved = session.currentStateId !== session.startStateId || session.history.length !== 1;
  return {
    ok: true,
    moved,
    session: {
      prototypeVersion: prototype.version,
      startStateId: session.startStateId,
      currentStateId: session.startStateId,
      history: [session.startStateId],
      steps: [],
      canonicalHash: session.canonicalHash,
    },
  };
}

// --- Approved prototype transition changes ---

export type PrototypeTransitionChange =
  | { kind: "add"; transition: PrototypeTransition }
  | { kind: "update"; transitionId: string; transition: PrototypeTransition }
  | { kind: "remove"; transitionId: string };

export interface PrototypeChangeProposal {
  schema: typeof PROTOTYPE_CHANGE_SCHEMA;
  id: string;
  baseVersion: number;
  status: "pending-approval";
  change: PrototypeTransitionChange;
  summary: string;
}

export function proposePrototypeChange(
  prototype: PrototypeDocument,
  change: PrototypeTransitionChange,
): PrototypeChangeProposal {
  const targetId = change.kind === "add" ? change.transition.id : change.transitionId;
  const summary =
    change.kind === "add"
      ? `Add transition ${change.transition.id} (${change.transition.from} -> ${change.transition.to}).`
      : change.kind === "update"
        ? `Update transition ${change.transitionId} (${change.transition.from} -> ${change.transition.to}).`
        : `Remove transition ${change.transitionId}.`;
  return {
    schema: PROTOTYPE_CHANGE_SCHEMA,
    id: `proto-change-${prototype.version}-${change.kind}-${targetId}`,
    baseVersion: prototype.version,
    status: "pending-approval",
    change,
    summary,
  };
}

export interface PrototypeChangeApproval {
  proposalId: string;
  baseVersion: number;
  approvedBy: string;
  status: "approved";
}

export type PrototypeApprovalResult =
  | { ok: true; approval: PrototypeChangeApproval }
  | { ok: false; code: "APPROVER_REQUIRED" | "REVISION_MISMATCH"; message: string };

export function approvePrototypeChange(
  proposal: PrototypeChangeProposal,
  approvedBy: string,
  currentVersion: number,
): PrototypeApprovalResult {
  if (approvedBy.trim().length === 0) {
    return { ok: false, code: "APPROVER_REQUIRED", message: "Approver identity is required." };
  }
  if (currentVersion !== proposal.baseVersion) {
    return {
      ok: false,
      code: "REVISION_MISMATCH",
      message: `Proposal base version ${proposal.baseVersion} does not match current version ${currentVersion}.`,
    };
  }
  return {
    ok: true,
    approval: {
      proposalId: proposal.id,
      baseVersion: proposal.baseVersion,
      approvedBy: approvedBy.trim(),
      status: "approved",
    },
  };
}

export type ApplyPrototypeChangeCode =
  | "APPROVAL_REQUIRED"
  | "APPROVAL_MISMATCH"
  | "REVISION_MISMATCH"
  | "INVALID_CHANGE";

export type ApplyPrototypeChangeResult =
  | { ok: true; prototype: PrototypeDocument; proposalId: string }
  | { ok: false; code: ApplyPrototypeChangeCode; message: string };

export function applyPrototypeChange(
  prototype: PrototypeDocument,
  proposal: PrototypeChangeProposal,
  approval?: PrototypeChangeApproval,
): ApplyPrototypeChangeResult {
  if (!approval || approval.status !== "approved" || approval.approvedBy.trim().length === 0) {
    return {
      ok: false,
      code: "APPROVAL_REQUIRED",
      message: `Proposal ${proposal.id} needs explicit approval before it can be applied.`,
    };
  }
  if (approval.proposalId !== proposal.id || approval.baseVersion !== proposal.baseVersion) {
    return {
      ok: false,
      code: "APPROVAL_MISMATCH",
      message: `Approval does not match proposal ${proposal.id} at base version ${proposal.baseVersion}.`,
    };
  }
  if (proposal.baseVersion !== prototype.version) {
    return {
      ok: false,
      code: "REVISION_MISMATCH",
      message: `Proposal base version ${proposal.baseVersion} is stale for prototype version ${prototype.version}.`,
    };
  }

  const change = proposal.change;
  let transitions: PrototypeTransition[];
  if (change.kind === "add") {
    if (prototype.transitions.some((entry) => entry.id === change.transition.id)) {
      return {
        ok: false,
        code: "INVALID_CHANGE",
        message: `Transition ${change.transition.id} already exists.`,
      };
    }
    transitions = [...prototype.transitions.map((entry) => ({ ...entry })), { ...change.transition }];
  } else if (change.kind === "update") {
    if (change.transition.id !== change.transitionId) {
      return {
        ok: false,
        code: "INVALID_CHANGE",
        message: `Updated transition ID ${change.transition.id} does not match ${change.transitionId}.`,
      };
    }
    if (!prototype.transitions.some((entry) => entry.id === change.transitionId)) {
      return {
        ok: false,
        code: "INVALID_CHANGE",
        message: `Transition ${change.transitionId} does not exist.`,
      };
    }
    transitions = prototype.transitions.map((entry) =>
      entry.id === change.transitionId ? { ...change.transition } : { ...entry },
    );
  } else {
    if (!prototype.transitions.some((entry) => entry.id === change.transitionId)) {
      return {
        ok: false,
        code: "INVALID_CHANGE",
        message: `Transition ${change.transitionId} does not exist.`,
      };
    }
    transitions = prototype.transitions
      .filter((entry) => entry.id !== change.transitionId)
      .map((entry) => ({ ...entry }));
  }

  return {
    ok: true,
    proposalId: proposal.id,
    prototype: {
      schema: prototype.schema,
      version: prototype.version + 1,
      title: prototype.title,
      startStateId: prototype.startStateId,
      states: prototype.states.map((state) => ({ ...state })),
      transitions,
    },
  };
}

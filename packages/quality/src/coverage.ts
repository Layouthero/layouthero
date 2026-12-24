// State coverage and frozen route/state IDs — C6-03 (M6-03).
// Pure analysis over a BriefDocument: frozen ID preservation, required/critical
// state coverage, action coverage, automatic missing-state rules, reachability
// and dangling transition checks, plus combined report generation.
import type { BriefDocument } from "@layouthero/core";
import { hashCanonicalValue } from "./prototype";

export const FROZEN_IDS_SCHEMA = "layouthero-frozen-route-state-ids-v1" as const;
export const COVERAGE_REPORT_SCHEMA = "layouthero-c6-03-coverage-report-v1" as const;

export interface FrozenRouteStateIds {
  schema: typeof FROZEN_IDS_SCHEMA;
  routes: string[];
  states: string[];
  stateRoutes: Record<string, string>;
  actions: string[];
  hash: string;
}

export type FrozenIdViolationCode =
  | "FROZEN_ROUTE_MISSING"
  | "FROZEN_STATE_MISSING"
  | "FROZEN_STATE_MOVED"
  | "FROZEN_ACTION_MISSING"
  | "DUPLICATE_ROUTE_ID"
  | "DUPLICATE_STATE_ID"
  | "DUPLICATE_ACTION_ID";

export interface FrozenIdViolation {
  code: FrozenIdViolationCode;
  severity: "error";
  message: string;
  entityId: string;
  path?: string;
}

export interface FrozenIdCheckResult {
  ok: boolean;
  violations: FrozenIdViolation[];
}

export function freezeRouteStateIds(brief: BriefDocument): FrozenRouteStateIds {
  const routes = Array.from(new Set(brief.screens.map((screen) => screen.id))).sort();
  const stateRoutes: Record<string, string> = {};
  const stateSet = new Set<string>();
  for (const screen of brief.screens) {
    for (const state of screen.states) {
      stateSet.add(state.id);
      if (!(state.id in stateRoutes)) stateRoutes[state.id] = screen.id;
    }
  }
  const states = Array.from(stateSet).sort();
  const sortedStateRoutes: Record<string, string> = {};
  for (const stateId of states) sortedStateRoutes[stateId] = stateRoutes[stateId]!;
  const actions = Array.from(new Set(brief.actions.map((action) => action.id))).sort();
  const hash = hashCanonicalValue({ routes, states, stateRoutes: sortedStateRoutes, actions });
  return {
    schema: FROZEN_IDS_SCHEMA,
    routes,
    states,
    stateRoutes: sortedStateRoutes,
    actions,
    hash,
  };
}

export function validateFrozenRouteStateIds(
  brief: BriefDocument,
  frozen: FrozenRouteStateIds,
): FrozenIdCheckResult {
  const violations: FrozenIdViolation[] = [];
  const add = (code: FrozenIdViolationCode, message: string, entityId: string, path?: string) => {
    violations.push({ code, severity: "error", message, entityId, ...(path ? { path } : {}) });
  };

  const routeIds = new Set<string>();
  for (const screen of brief.screens) {
    if (routeIds.has(screen.id)) {
      add("DUPLICATE_ROUTE_ID", `Duplicate route ID ${screen.id}.`, screen.id, `screens.${screen.id}`);
    }
    routeIds.add(screen.id);
  }

  const stateOwner = new Map<string, string>();
  for (const screen of brief.screens) {
    for (const state of screen.states) {
      if (stateOwner.has(state.id)) {
        add("DUPLICATE_STATE_ID", `Duplicate state ID ${state.id}.`, state.id, `screens.${screen.id}.states`);
      } else {
        stateOwner.set(state.id, screen.id);
      }
    }
  }

  const actionIds = new Set<string>();
  for (const action of brief.actions) {
    if (actionIds.has(action.id)) {
      add("DUPLICATE_ACTION_ID", `Duplicate action ID ${action.id}.`, action.id, `actions.${action.id}`);
    }
    actionIds.add(action.id);
  }

  for (const routeId of frozen.routes) {
    if (!routeIds.has(routeId)) {
      add("FROZEN_ROUTE_MISSING", `Frozen route ${routeId} is missing.`, routeId, "screens");
    }
  }
  for (const stateId of frozen.states) {
    const owner = stateOwner.get(stateId);
    if (!owner) {
      add("FROZEN_STATE_MISSING", `Frozen state ${stateId} is missing.`, stateId, "screens");
    } else if (frozen.stateRoutes[stateId] && owner !== frozen.stateRoutes[stateId]) {
      add(
        "FROZEN_STATE_MOVED",
        `Frozen state ${stateId} moved from route ${frozen.stateRoutes[stateId]} to ${owner}.`,
        stateId,
        `screens.${owner}.states`,
      );
    }
  }
  for (const actionId of frozen.actions) {
    if (!actionIds.has(actionId)) {
      add("FROZEN_ACTION_MISSING", `Frozen action ${actionId} is missing.`, actionId, "actions");
    }
  }

  return { ok: violations.length === 0, violations };
}

export type CoverageIssueCode =
  | "MISSING_CRITICAL_STATE"
  | "MISSING_REQUIRED_STATE"
  | "MISSING_CRITICAL_ACTION"
  | "MISSING_REQUIRED_ACTION"
  | "UNREACHABLE_STATE"
  | "UNREACHABLE_ACTION"
  | "DANGLING_TRANSITION"
  | "FROZEN_ID_VIOLATION";

export interface CoverageIssue {
  code: CoverageIssueCode;
  severity: "error" | "warning";
  message: string;
  entityId?: string;
  path?: string;
}

export interface StateCoverageEntry {
  id: string;
  screenId: string;
  critical: boolean;
  required: boolean;
  covered: boolean;
  reachable: boolean;
}

export interface ActionCoverageEntry {
  id: string;
  from: string;
  to: string;
  critical: boolean;
  covered: boolean;
  reachable: boolean;
}

export interface StateCoverageReport {
  briefTitle: string;
  version: number;
  frozenIds: FrozenIdCheckResult & { frozen: FrozenRouteStateIds | null };
  states: {
    total: number;
    covered: number;
    criticalTotal: number;
    criticalCovered: number;
    requiredTotal: number;
    requiredCovered: number;
    entries: StateCoverageEntry[];
  };
  actions: {
    total: number;
    covered: number;
    criticalTotal: number;
    criticalCovered: number;
    entries: ActionCoverageEntry[];
  };
  criticalCoveragePct: number;
  totalCoveragePct: number;
  unreachableStateIds: string[];
  unreachableActionIds: string[];
  issues: CoverageIssue[];
  ok: boolean;
}

export interface CoverageOptions {
  /** State IDs implemented by the target artifact. Defaults to all defined brief states. */
  implementedStateIds?: Iterable<string>;
  /** Action IDs implemented by the target artifact. Defaults to all defined brief actions. */
  implementedActionIds?: Iterable<string>;
  /** Explicit start state for reachability. Defaults to first action source, then first state. */
  startStateId?: string | null;
  /** Frozen route/state IDs that must be preserved. */
  frozenIds?: FrozenRouteStateIds;
}

function percent(covered: number, total: number): number {
  return total === 0 ? 100 : Math.round((covered / total) * 10000) / 100;
}

export function evaluateStateCoverage(brief: BriefDocument, options: CoverageOptions = {}): StateCoverageReport {
  const issues: CoverageIssue[] = [];
  const add = (
    code: CoverageIssueCode,
    severity: "error" | "warning",
    message: string,
    entityId?: string,
    path?: string,
  ) => {
    issues.push({ code, severity, message, ...(entityId !== undefined ? { entityId } : {}), ...(path ? { path } : {}) });
  };

  const stateMeta = new Map<string, { screenId: string; critical: boolean; required: boolean }>();
  const stateOrder: string[] = [];
  for (const screen of brief.screens) {
    for (const state of screen.states) {
      if (!stateMeta.has(state.id)) {
        stateMeta.set(state.id, { screenId: screen.id, critical: state.critical, required: state.required });
        stateOrder.push(state.id);
      }
    }
  }
  const definedStateIds = new Set(stateOrder);
  const definedActionIds = new Set(brief.actions.map((action) => action.id));
  const implementedStates = options.implementedStateIds
    ? new Set(options.implementedStateIds)
    : definedStateIds;
  const implementedActions = options.implementedActionIds
    ? new Set(options.implementedActionIds)
    : definedActionIds;

  // Reachability from a single deterministic start state.
  const startStateId =
    options.startStateId !== undefined
      ? options.startStateId
      : brief.actions[0]?.from ?? stateOrder[0] ?? null;
  const reachableStates = new Set<string>();
  const hasValidStart = startStateId !== null && definedStateIds.has(startStateId);
  if (hasValidStart) {
    const adjacency = new Map<string, string[]>();
    for (const stateId of stateOrder) adjacency.set(stateId, []);
    for (const action of brief.actions) {
      if (definedStateIds.has(action.from) && definedStateIds.has(action.to)) {
        adjacency.get(action.from)!.push(action.to);
      }
    }
    const queue: string[] = [startStateId];
    reachableStates.add(startStateId);
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const next of adjacency.get(current) ?? []) {
        if (!reachableStates.has(next)) {
          reachableStates.add(next);
          queue.push(next);
        }
      }
    }
  }

  const stateEntries: StateCoverageEntry[] = stateOrder.map((stateId) => {
    const meta = stateMeta.get(stateId)!;
    const covered = implementedStates.has(stateId);
    const reachable = reachableStates.has(stateId);
    if (!covered) {
      if (meta.critical) {
        add(
          "MISSING_CRITICAL_STATE",
          "error",
          `Critical state ${stateId} is required by screen ${meta.screenId} but is not covered.`,
          stateId,
          `screens.${meta.screenId}.states.${stateId}`,
        );
      } else if (meta.required) {
        add(
          "MISSING_REQUIRED_STATE",
          "error",
          `Required state ${stateId} on screen ${meta.screenId} is not covered.`,
          stateId,
          `screens.${meta.screenId}.states.${stateId}`,
        );
      }
    }
    if (hasValidStart && !reachable) {
      add(
        "UNREACHABLE_STATE",
        "warning",
        `State ${stateId} is not reachable from start state ${startStateId}.`,
        stateId,
        `screens.${meta.screenId}.states.${stateId}`,
      );
    }
    return {
      id: stateId,
      screenId: meta.screenId,
      critical: meta.critical,
      required: meta.required,
      covered,
      reachable,
    };
  });

  const actionEntries: ActionCoverageEntry[] = brief.actions.map((action) => {
    const endpointsValid = definedStateIds.has(action.from) && definedStateIds.has(action.to);
    const covered = endpointsValid && implementedActions.has(action.id);
    const reachable = hasValidStart && reachableStates.has(action.from) && endpointsValid;
    if (!endpointsValid) {
      add(
        "DANGLING_TRANSITION",
        "error",
        `Action ${action.id} has a dangling endpoint (${action.from} -> ${action.to}).`,
        action.id,
        `actions.${action.id}`,
      );
    }
    if (!covered) {
      add(
        action.critical ? "MISSING_CRITICAL_ACTION" : "MISSING_REQUIRED_ACTION",
        "error",
        `${action.critical ? "Critical" : "Required"} action ${action.id} (${action.from} -> ${action.to}) is not covered.`,
        action.id,
        `actions.${action.id}`,
      );
    }
    if (hasValidStart && endpointsValid && !reachable) {
      add(
        "UNREACHABLE_ACTION",
        "warning",
        `Action ${action.id} starts from unreachable state ${action.from}.`,
        action.id,
        `actions.${action.id}.from`,
      );
    }
    return {
      id: action.id,
      from: action.from,
      to: action.to,
      critical: action.critical,
      covered,
      reachable,
    };
  });

  // Requirements that declare state/action IDs absent from the brief graph.
  for (const requirement of brief.requirements) {
    for (const stateId of requirement.stateIds) {
      if (!definedStateIds.has(stateId)) {
        add(
          "MISSING_REQUIRED_STATE",
          "error",
          `Requirement ${requirement.id} declares state ${stateId} that no screen defines.`,
          stateId,
          `requirements.${requirement.id}.stateIds`,
        );
      }
    }
    for (const actionId of requirement.actionIds) {
      if (!definedActionIds.has(actionId)) {
        add(
          "MISSING_REQUIRED_ACTION",
          "error",
          `Requirement ${requirement.id} declares action ${actionId} that is not defined.`,
          actionId,
          `requirements.${requirement.id}.actionIds`,
        );
      }
    }
  }

  let frozenCheck: FrozenIdCheckResult = { ok: true, violations: [] };
  if (options.frozenIds) {
    frozenCheck = validateFrozenRouteStateIds(brief, options.frozenIds);
    for (const violation of frozenCheck.violations) {
      add(
        "FROZEN_ID_VIOLATION",
        "error",
        violation.message,
        violation.entityId,
        violation.path,
      );
    }
  }

  const criticalStatesTotal = stateEntries.filter((entry) => entry.critical).length;
  const criticalStatesCovered = stateEntries.filter((entry) => entry.critical && entry.covered).length;
  const criticalActionsTotal = actionEntries.filter((entry) => entry.critical).length;
  const criticalActionsCovered = actionEntries.filter((entry) => entry.critical && entry.covered).length;
  const allCovered = stateEntries.filter((entry) => entry.covered).length + actionEntries.filter((entry) => entry.covered).length;

  return {
    briefTitle: brief.title,
    version: brief.version,
    frozenIds: {
      ...(options.frozenIds ? frozenCheck : { ok: true, violations: [] }),
      frozen: options.frozenIds ?? null,
    },
    states: {
      total: stateEntries.length,
      covered: stateEntries.filter((entry) => entry.covered).length,
      criticalTotal: criticalStatesTotal,
      criticalCovered: criticalStatesCovered,
      requiredTotal: stateEntries.filter((entry) => entry.required).length,
      requiredCovered: stateEntries.filter((entry) => entry.required && entry.covered).length,
      entries: stateEntries,
    },
    actions: {
      total: actionEntries.length,
      covered: actionEntries.filter((entry) => entry.covered).length,
      criticalTotal: criticalActionsTotal,
      criticalCovered: criticalActionsCovered,
      entries: actionEntries,
    },
    criticalCoveragePct: percent(
      criticalStatesCovered + criticalActionsCovered,
      criticalStatesTotal + criticalActionsTotal,
    ),
    totalCoveragePct: percent(allCovered, stateEntries.length + actionEntries.length),
    unreachableStateIds: stateEntries.filter((entry) => !entry.reachable).map((entry) => entry.id),
    unreachableActionIds: actionEntries.filter((entry) => !entry.reachable).map((entry) => entry.id),
    issues,
    ok: issues.every((issue) => issue.severity !== "error"),
  };
}

export interface CoverageReportInput {
  id: string;
  fixture: string;
  brief: BriefDocument;
  frozenIds?: FrozenRouteStateIds;
  coverageOptions?: CoverageOptions;
}

export interface CombinedCoverageReport {
  schema: typeof COVERAGE_REPORT_SCHEMA;
  generatedAt: string;
  source: string;
  summary: {
    pilotCount: number;
    allFrozenIdsPreserved: boolean;
    allOk: boolean;
    totalStates: number;
    coveredStates: number;
    criticalStates: number;
    coveredCriticalStates: number;
    requiredStates: number;
    coveredRequiredStates: number;
    totalActions: number;
    coveredActions: number;
    criticalActions: number;
    coveredCriticalActions: number;
    criticalCoveragePct: number;
    totalCoveragePct: number;
    missingCriticalStates: number;
    missingRequiredStates: number;
    missingCriticalActions: number;
    missingRequiredActions: number;
    unreachableStates: number;
    unreachableActions: number;
    danglingTransitions: number;
    frozenIdViolations: number;
  };
  tasks: Array<{
    id: string;
    fixture: string;
    frozenIds: { hash: string; ok: boolean; routes: number; states: number; actions: number; violations: number };
    states: StateCoverageReport["states"];
    actions: StateCoverageReport["actions"];
    criticalCoveragePct: number;
    totalCoveragePct: number;
    unreachableStateIds: string[];
    unreachableActionIds: string[];
    issueCounts: Record<string, number>;
    issues: CoverageIssue[];
    ok: boolean;
  }>;
}

function countByCode(issues: CoverageIssue[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const issue of issues) counts[issue.code] = (counts[issue.code] ?? 0) + 1;
  return counts;
}

export function buildCoverageReport(
  inputs: readonly CoverageReportInput[],
  options: { generatedAt?: string; source?: string } = {},
): CombinedCoverageReport {
  const tasks = inputs.map((input) => {
    const frozen = input.frozenIds ?? freezeRouteStateIds(input.brief);
    const report = evaluateStateCoverage(input.brief, {
      ...input.coverageOptions,
      frozenIds: frozen,
    });
    return {
      id: input.id,
      fixture: input.fixture,
      frozenIds: {
        hash: frozen.hash,
        ok: report.frozenIds.ok,
        routes: frozen.routes.length,
        states: frozen.states.length,
        actions: frozen.actions.length,
        violations: report.frozenIds.violations.length,
      },
      states: report.states,
      actions: report.actions,
      criticalCoveragePct: report.criticalCoveragePct,
      totalCoveragePct: report.totalCoveragePct,
      unreachableStateIds: report.unreachableStateIds,
      unreachableActionIds: report.unreachableActionIds,
      issueCounts: countByCode(report.issues),
      issues: report.issues,
      ok: report.ok,
    };
  });

  const sum = (pick: (task: (typeof tasks)[number]) => number) =>
    tasks.reduce((total, task) => total + pick(task), 0);
  const totalStates = sum((task) => task.states.total);
  const coveredStates = sum((task) => task.states.covered);
  const criticalStates = sum((task) => task.states.criticalTotal);
  const coveredCriticalStates = sum((task) => task.states.criticalCovered);
  const requiredStates = sum((task) => task.states.requiredTotal);
  const coveredRequiredStates = sum((task) => task.states.requiredCovered);
  const totalActions = sum((task) => task.actions.total);
  const coveredActions = sum((task) => task.actions.covered);
  const criticalActions = sum((task) => task.actions.criticalTotal);
  const coveredCriticalActions = sum((task) => task.actions.criticalCovered);

  return {
    schema: COVERAGE_REPORT_SCHEMA,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    source: options.source ?? "docs/competitive/evidence/C6-01/fixtures/F01-1.brief.json..F06-1.brief.json",
    summary: {
      pilotCount: inputs.length,
      allFrozenIdsPreserved: tasks.every((task) => task.frozenIds.ok),
      allOk: tasks.every((task) => task.ok),
      totalStates,
      coveredStates,
      criticalStates,
      coveredCriticalStates,
      requiredStates,
      coveredRequiredStates,
      totalActions,
      coveredActions,
      criticalActions,
      coveredCriticalActions,
      criticalCoveragePct: percent(coveredCriticalStates + coveredCriticalActions, criticalStates + criticalActions),
      totalCoveragePct: percent(coveredStates + coveredActions, totalStates + totalActions),
      missingCriticalStates: sum((task) => task.issueCounts.MISSING_CRITICAL_STATE ?? 0),
      missingRequiredStates: sum((task) => task.issueCounts.MISSING_REQUIRED_STATE ?? 0),
      missingCriticalActions: sum((task) => task.issueCounts.MISSING_CRITICAL_ACTION ?? 0),
      missingRequiredActions: sum((task) => task.issueCounts.MISSING_REQUIRED_ACTION ?? 0),
      unreachableStates: sum((task) => task.unreachableStateIds.length),
      unreachableActions: sum((task) => task.unreachableActionIds.length),
      danglingTransitions: sum((task) => task.issueCounts.DANGLING_TRANSITION ?? 0),
      frozenIdViolations: sum((task) => task.frozenIds.violations),
    },
    tasks,
  };
}

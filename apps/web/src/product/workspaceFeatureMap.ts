// GO07 — map of workspace actions with honest rollout state (M5-01).
// Inventory is tied to real routes and tests; design/ mockups are not sources.

import { localizedFields } from "../i18n/index.ts";
import type { MessageKey } from "../i18n/pl.ts";

export type WorkspaceStage = "plan" | "explore" | "review" | "deliver";

export type RolloutState = "implemented" | "experimental" | "planned";

export interface WorkspaceActionEvidence {
  /** Primary implementation file (route or module). */
  impl: string;
  /** Automated test file exercising the action. */
  test: string;
}

export interface WorkspaceAction {
  id: string;
  stage: WorkspaceStage;
  /** Displayed text in the active locale (read at access time). */
  readonly label: string;
  readonly labelKey: MessageKey;
  rollout: RolloutState;
  evidence: WorkspaceActionEvidence;
  /**
   * Active actions appear in the UI as working controls (implemented or experimental).
   * Planned actions must stay disabled or absent; they never report success.
   */
  active: boolean;
  /** data-testid for the primary control, when present in the DOM. */
  testId?: string;
  /** Visible button/link name for testing-library queries. */
  controlName?: string;
}

type WorkspaceActionDef = Omit<WorkspaceAction, "active" | "label">;

function action(partial: WorkspaceActionDef): WorkspaceAction {
  const active = partial.rollout === "implemented" || partial.rollout === "experimental";
  const { labelKey, ...rest } = partial;
  return localizedFields({ ...rest, active }, { label: labelKey }) as WorkspaceAction;
}

/** Canonical inventory — extend only with matching route/test evidence. */
export const WORKSPACE_ACTION_INVENTORY: readonly WorkspaceAction[] = [
  // --- Plan (C6-01 structured brief) ---------------------------------------
  action({
    id: "plan-edit-requirement",
    stage: "plan",
    labelKey: "featureMap.plan-edit-requirement",
    rollout: "implemented",
    evidence: {
      impl: "apps/web/src/routes/Plan.tsx",
      test: "apps/web/src/routes/planBrief.test.tsx",
    },
    testId: "requirement-title-req-1",
  }),
  action({
    id: "plan-resolve-review",
    stage: "plan",
    labelKey: "featureMap.plan-resolve-review",
    rollout: "implemented",
    evidence: {
      impl: "apps/web/src/routes/Plan.tsx",
      test: "apps/web/src/routes/planBrief.test.tsx",
    },
    testId: "resolve-review-req-1",
  }),
  action({
    id: "plan-record-decision",
    stage: "plan",
    labelKey: "featureMap.plan-record-decision",
    rollout: "implemented",
    evidence: {
      impl: "apps/web/src/routes/Plan.tsx",
      test: "apps/web/src/routes/planBrief.test.tsx",
    },
    testId: "decision-submit",
  }),
  action({
    id: "plan-add-flow-action",
    stage: "plan",
    labelKey: "featureMap.plan-add-flow-action",
    rollout: "implemented",
    evidence: {
      impl: "apps/web/src/routes/Plan.tsx",
      test: "apps/web/src/routes/planBrief.test.tsx",
    },
    testId: "action-add",
  }),
  action({
    id: "plan-link-screen-frame",
    stage: "plan",
    labelKey: "featureMap.plan-link-screen-frame",
    rollout: "implemented",
    evidence: {
      impl: "apps/web/src/routes/Plan.tsx",
      test: "apps/web/src/routes/planBrief.test.tsx",
    },
    testId: "repair-frame-screen-1",
  }),
  action({
    id: "plan-export-brief-package",
    stage: "plan",
    labelKey: "featureMap.plan-export-brief-package",
    rollout: "planned",
    evidence: {
      impl: "apps/web/src/routes/Plan.tsx",
      test: "apps/web/src/product/go07.test.tsx",
    },
  }),

  // --- Explore (needs a local AI model) ---------------------------------------
  action({
    id: "explore-select-direction",
    stage: "explore",
    labelKey: "featureMap.explore-select-direction",
    rollout: "experimental",
    evidence: {
      impl: "apps/web/src/routes/Explore.tsx",
      test: "apps/web/src/routes/exploreDirections.test.tsx",
    },
  }),
  action({
    id: "explore-side-by-side-compare",
    stage: "explore",
    labelKey: "featureMap.explore-side-by-side-compare",
    rollout: "experimental",
    evidence: {
      impl: "apps/web/src/routes/Explore.tsx",
      test: "apps/web/src/routes/exploreDirections.test.tsx",
    },
  }),

  // --- Review ----------------------------------------------------------------
  action({
    id: "review-run-quality-audit",
    stage: "review",
    labelKey: "featureMap.review-run-quality-audit",
    rollout: "implemented",
    evidence: {
      impl: "apps/web/src/routes/Review.tsx",
      test: "apps/web/src/routes/reviewQuality.test.tsx",
    },
    testId: "quality-audit-run",
    controlName: "Uruchom audyt",
  }),
  action({
    id: "review-context-consent",
    stage: "review",
    labelKey: "featureMap.review-context-consent",
    rollout: "implemented",
    evidence: {
      impl: "apps/web/src/routes/Review.tsx",
      test: "apps/web/src/routes/reviewAi.test.tsx",
    },
    testId: "context-request",
    controlName: "Przygotuj żądanie",
  }),
  action({
    id: "review-ai-propose",
    stage: "review",
    labelKey: "featureMap.review-ai-propose",
    rollout: "experimental",
    evidence: {
      impl: "apps/web/src/routes/Review.tsx",
      test: "apps/web/src/routes/reviewProposals.test.tsx",
    },
    controlName: "Zaproponuj zmianę",
  }),
  action({
    id: "review-cloud-provider-configure",
    stage: "review",
    labelKey: "featureMap.review-cloud-provider-configure",
    rollout: "planned",
    evidence: {
      impl: "apps/web/src/routes/Review.tsx",
      test: "apps/web/src/routes/connections.test.tsx",
    },
  }),
  action({
    id: "review-mcp-manage",
    stage: "review",
    labelKey: "featureMap.review-mcp-manage",
    rollout: "implemented",
    evidence: {
      impl: "apps/web/src/mcp/McpServersCard.tsx",
      test: "apps/web/src/mcp/mcpServers.test.tsx",
    },
    testId: "mcp-servers",
    controlName: "Dodaj serwer",
  }),

  // --- Deliver ---------------------------------------------------------------
  action({
    id: "deliver-generate-export",
    stage: "deliver",
    labelKey: "featureMap.deliver-generate-export",
    rollout: "implemented",
    evidence: {
      impl: "apps/web/src/routes/Deliver.tsx",
      test: "apps/web/src/routes/deliver.test.tsx",
    },
    testId: "deliver-generate-export",
    controlName: "Generuj eksport",
  }),
  action({
    id: "deliver-download-bundle-file",
    stage: "deliver",
    labelKey: "featureMap.deliver-download-bundle-file",
    rollout: "implemented",
    evidence: {
      impl: "apps/web/src/routes/Deliver.tsx",
      test: "apps/web/src/routes/deliver.test.tsx",
    },
  }),
  action({
    id: "deliver-named-export-areas",
    stage: "deliver",
    labelKey: "featureMap.deliver-named-export-areas",
    rollout: "experimental",
    evidence: {
      impl: "apps/web/src/routes/ExportAreasCard.tsx",
      test: "apps/web/src/routes/deliverExportAreas.test.tsx",
    },
    testId: "export-areas-card",
  }),
  action({
    id: "deliver-publish-hosted",
    stage: "deliver",
    labelKey: "featureMap.deliver-publish-hosted",
    rollout: "planned",
    evidence: {
      impl: "apps/web/src/routes/Deliver.tsx",
      test: "apps/web/src/product/go07.test.tsx",
    },
  }),
] as const;

export function actionsForStage(stage: WorkspaceStage): WorkspaceAction[] {
  return WORKSPACE_ACTION_INVENTORY.filter((entry) => entry.stage === stage);
}

export function findWorkspaceAction(id: string): WorkspaceAction | undefined {
  return WORKSPACE_ACTION_INVENTORY.find((entry) => entry.id === id);
}

export function inventorySummary(): {
  total: number;
  byStage: Record<WorkspaceStage, number>;
  byRollout: Record<RolloutState, number>;
  active: number;
} {
  const byStage: Record<WorkspaceStage, number> = {
    plan: 0,
    explore: 0,
    review: 0,
    deliver: 0,
  };
  const byRollout: Record<RolloutState, number> = {
    implemented: 0,
    experimental: 0,
    planned: 0,
  };
  for (const entry of WORKSPACE_ACTION_INVENTORY) {
    byStage[entry.stage] += 1;
    byRollout[entry.rollout] += 1;
  }
  return {
    total: WORKSPACE_ACTION_INVENTORY.length,
    byStage,
    byRollout,
    active: WORKSPACE_ACTION_INVENTORY.filter((entry) => entry.active).length,
  };
}
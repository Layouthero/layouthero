// GO08 — guided first-15-minutes path (edit → responsive → audit → local export, no account).
// Steps may only reference workspace actions with rollout implemented or experimental.

import { localizedFields } from "../i18n/index.ts";
import type { MessageKey } from "../i18n/pl.ts";
import type { WorkspaceStage } from "./workspaceFeatureMap";
import { findWorkspaceAction } from "./workspaceFeatureMap";

/** Example used for the GO08 walkthrough. */
export const GO08_STARTER_KIT_ID = "example-first" as const;

export const GO08_DEFAULT_PROJECT_TITLE = "Pierwsze 15 minut" as const;

export type FirstFifteenRouteKind = "projects" | "workspace" | "design";

export interface FirstFifteenHelpPoint {
  id: string;
  /** Where the tester can get guidance (Polish, for facilitator notes). */
  location: string;
  detail: string;
}

export interface FirstFifteenStep {
  id: string;
  /** Displayed text in the active locale (read at access time). */
  readonly title: string;
  readonly titleKey: MessageKey;
  routeKind: FirstFifteenRouteKind;
  stage?: WorkspaceStage;
  /** Workspace action ids exercised in this step (must all be active). */
  actionIds: readonly string[];
  /** When true the step needs a hosted AI provider; GO08 manual path omits these. */
  requiresHostedAi: boolean;
  helpPointId: string;
}

type StepDef = Omit<FirstFifteenStep, "title">;

function step(def: StepDef): FirstFifteenStep {
  const { titleKey, ...rest } = def;
  return localizedFields(rest, { title: titleKey }) as FirstFifteenStep;
}

export const FIRST_FIFTEEN_HELP_POINTS: readonly FirstFifteenHelpPoint[] = [
  {
    id: "help-projects",
    location: "/projects — Podpowiedzi startowe",
    detail: "Wybór zestawu Forma (GO08) i utworzenie lokalnego projektu bez konta.",
  },
  {
    id: "help-design-edit",
    location: "Design — Pomoc (?) → skróty narzędzi",
    detail: "Edycja tytułu na płótnie; zmiany zapisują się lokalnie.",
  },
  {
    id: "help-design-widths",
    location: "Design — pasek podglądu szerokości",
    detail: "Przełącz 320 / 390 / 768 / 1440 px; dokument bazowy nie zmienia wersji.",
  },
  {
    id: "help-review-audit",
    location: "Review — Uruchom audyt",
    detail: "Audyt jakości bez konfiguracji dostawcy chmury ani MCP.",
  },
  {
    id: "help-deliver-export",
    location: "Deliver — Pobierz",
    detail: "Lokalny eksport HTML/CSS/TSX bez publikacji na hostingu.",
  },
] as const;

/** Canonical facilitator script steps; titles follow the active locale. */
export const FIRST_FIFTEEN_STEPS: readonly FirstFifteenStep[] = [
  step({
    id: "create-forma-project",
    titleKey: "firstFifteen.step.create-forma-project",
    routeKind: "projects",
    actionIds: [],
    requiresHostedAi: false,
    helpPointId: "help-projects",
  }),
  step({
    id: "edit-headline",
    titleKey: "firstFifteen.step.edit-headline",
    routeKind: "design",
    actionIds: [],
    requiresHostedAi: false,
    helpPointId: "help-design-edit",
  }),
  step({
    id: "responsive-preview",
    titleKey: "firstFifteen.step.responsive-preview",
    routeKind: "design",
    actionIds: [],
    requiresHostedAi: false,
    helpPointId: "help-design-widths",
  }),
  step({
    id: "quality-audit",
    titleKey: "firstFifteen.step.quality-audit",
    routeKind: "workspace",
    stage: "review",
    actionIds: ["review-run-quality-audit"],
    requiresHostedAi: false,
    helpPointId: "help-review-audit",
  }),
  step({
    id: "local-export",
    titleKey: "firstFifteen.step.local-export",
    routeKind: "workspace",
    stage: "deliver",
    actionIds: ["deliver-generate-export"],
    requiresHostedAi: false,
    helpPointId: "help-deliver-export",
  }),
] as const;

export interface FirstFifteenValidationIssue {
  stepId: string;
  actionId: string;
  message: string;
}

/** Ensures the published path never advertises planned actions as working. */
export function validateFirstFifteenHonesty(): FirstFifteenValidationIssue[] {
  const issues: FirstFifteenValidationIssue[] = [];
  for (const step of FIRST_FIFTEEN_STEPS) {
    for (const actionId of step.actionIds) {
      const action = findWorkspaceAction(actionId);
      if (!action) {
        issues.push({ stepId: step.id, actionId, message: "Brak wpisu w mapie funkcji (GO07)." });
        continue;
      }
      if (!action.active) {
        issues.push({
          stepId: step.id,
          actionId,
          message: `Akcja ma rollout ${action.rollout}; nie może być w ścieżce GO08.`,
        });
      }
    }
  }
  return issues;
}

/** Steps reachable without hosted AI (Próba negatywna GO08). */
export function firstFifteenManualSteps(): readonly FirstFifteenStep[] {
  return FIRST_FIFTEEN_STEPS.filter((step) => !step.requiresHostedAi);
}

export function helpPointForStep(step: FirstFifteenStep): FirstFifteenHelpPoint | undefined {
  return FIRST_FIFTEEN_HELP_POINTS.find((point) => point.id === step.helpPointId);
}
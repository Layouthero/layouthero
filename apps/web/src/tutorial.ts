import type { MessageKey } from "./i18n/index.ts";
import { safeStorageGet, safeStorageSet } from "./preferences";

export const TUTORIAL_STORAGE_KEY = "layouthero:tutorial-v1";

/** Message keys; the title and body are translated where the step is shown. */
export interface TutorialStep {
  titleKey: MessageKey;
  bodyKey: MessageKey;
  /** The same step for a person who already is in Design: it does not send them there. */
  bodyInDesignKey?: MessageKey;
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  { titleKey: "tutorial.step.stages.title", bodyKey: "tutorial.step.stages.body", bodyInDesignKey: "tutorial.step.stages.bodyInDesign" },
  { titleKey: "tutorial.step.first.title", bodyKey: "tutorial.step.first.body", bodyInDesignKey: "tutorial.step.first.bodyInDesign" },
  { titleKey: "tutorial.step.save.title", bodyKey: "tutorial.step.save.body" },
];

export type TutorialStatus = "active" | "paused" | "completed" | "skipped";

export interface TutorialRecord {
  status: TutorialStatus;
  /** Zero-based index of the step to show next. */
  step: number;
}

export type TutorialStore = Record<string, TutorialRecord>;

const STATUS_VALUES: readonly TutorialStatus[] = ["active", "paused", "completed", "skipped"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidStep(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < TUTORIAL_STEPS.length
  );
}

function isTutorialRecord(value: unknown): value is TutorialRecord {
  return (
    isRecord(value) &&
    typeof value.status === "string" &&
    (STATUS_VALUES as readonly string[]).includes(value.status) &&
    isValidStep(value.step)
  );
}

function parseTutorialStore(raw: string | null): TutorialStore {
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const clean: TutorialStore = {};
    for (const [projectId, record] of Object.entries(parsed)) {
      if (projectId.length > 0 && isTutorialRecord(record)) {
        clean[projectId] = { status: record.status, step: record.step };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function readTutorialStore(): TutorialStore {
  return parseTutorialStore(safeStorageGet(TUTORIAL_STORAGE_KEY));
}

export function writeTutorialStore(store: TutorialStore): boolean {
  return safeStorageSet(TUTORIAL_STORAGE_KEY, JSON.stringify(store));
}

/** Drops the tutorial progress of a permanently deleted project. */
export function forgetTutorialRecord(projectId: string): void {
  const store = readTutorialStore();
  if (!(projectId in store)) return;
  delete store[projectId];
  writeTutorialStore(store);
}

export function readTutorialRecord(projectId: string): TutorialRecord | null {
  const record = readTutorialStore()[projectId];
  return record ? { ...record } : null;
}

export function saveTutorialRecord(projectId: string, record: TutorialRecord): void {
  if (!projectId) return;
  const store = readTutorialStore();
  store[projectId] = { status: record.status, step: record.step };
  writeTutorialStore(store);
}

/** A project with no stored record starts the optional tutorial at step 1. */
export function isTutorialVisible(record: TutorialRecord | null): boolean {
  return record === null || record.status === "active";
}

export function currentTutorialStep(record: TutorialRecord | null): number {
  return record ? record.step : 0;
}

export function advanceTutorialRecord(record: TutorialRecord | null): TutorialRecord {
  const step = currentTutorialStep(record);
  if (step + 1 >= TUTORIAL_STEPS.length) {
    return { status: "completed", step: TUTORIAL_STEPS.length - 1 };
  }
  return { status: "active", step: step + 1 };
}

export function pauseTutorialRecord(step: number): TutorialRecord {
  return { status: "paused", step: isValidStep(step) ? step : 0 };
}

export function resumeTutorialRecord(record: TutorialRecord | null): TutorialRecord {
  if (record && record.status === "paused") {
    return { status: "active", step: record.step };
  }
  return { status: "active", step: 0 };
}

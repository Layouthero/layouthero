/** F232: how far the arrow keys go, alone and with Shift. A choice of this device, not of a project. */
export interface NudgeSteps {
  small: number;
  big: number;
}

export const DEFAULT_NUDGE: NudgeSteps = { small: 1, big: 10 };
export const MIN_NUDGE = 0.01;
export const MAX_NUDGE = 1000;

/** Two decimals, or `fallback` for what is not a step: stored text is read as it comes. */
function step(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const rounded = Math.round(value * 100) / 100;
  return rounded >= MIN_NUDGE && rounded <= MAX_NUDGE ? rounded : fallback;
}

export function sanitizeNudge(value: unknown): NudgeSteps {
  const given = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  return { small: step(given.small, DEFAULT_NUDGE.small), big: step(given.big, DEFAULT_NUDGE.big) };
}

export function isDefaultNudge(steps: NudgeSteps): boolean {
  return steps.small === DEFAULT_NUDGE.small && steps.big === DEFAULT_NUDGE.big;
}

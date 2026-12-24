/** The parts of the window F6 moves between, in reading order. A part that is hidden or missing is left out. */
const REGIONS = [
  ".lh-header",
  'aside[data-panel="layers"]',
  ".lh-design-canvas",
  'aside[data-panel="inspector"]',
  // On a wide window the assistant stands where the inspector was.
  "#lh-ai-dock[data-side] .lh-ai-dock",
  ".lh-statusbar",
] as const;

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"]):not([role="separator"])';

const shown = (element: HTMLElement) => element.getClientRects().length > 0;

/** The canvas of the Design view. */
const canvas = () => document.querySelector<HTMLElement>(".lh-design [role=application][data-camera]");

export function focusCanvas(): boolean {
  const target = canvas();
  target?.focus();
  return target !== null;
}

/** F6 and Shift+F6 in the Design view: the header, the layers, the canvas, the inspector, the status bar. */
export function moveToNextRegion(event: KeyboardEvent): void {
  if (event.key !== "F6" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  if (!canvas() || document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
  const regions = REGIONS.map((selector) => document.querySelector<HTMLElement>(selector)).filter((item): item is HTMLElement => item !== null && shown(item));
  const from = regions.findIndex((region) => region.contains(document.activeElement));
  const step = event.shiftKey ? -1 : 1;
  for (let i = 1; i <= regions.length; i += 1) {
    const start = from < 0 ? (step > 0 ? -1 : 0) : from;
    const region = regions[(start + step * i + regions.length * 2) % regions.length]!;
    const target = region.matches(".lh-design-canvas")
      ? canvas()
      : region.querySelector<HTMLElement>('[role="tree"][tabindex="0"], [role="tree"] [tabindex="0"]') ?? [...region.querySelectorAll<HTMLElement>(FOCUSABLE)].find(shown);
    if (!target) continue;
    event.preventDefault();
    target.focus();
    return;
  }
}

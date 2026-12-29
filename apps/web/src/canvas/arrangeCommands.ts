/** M6-10.04: the arrange actions shared by the inspector buttons and the command registry. */
import type { ArrangeAction } from "./arrange.ts";

export interface ArrangeCommandSpec {
  id: string;
  /** Message key of the button and command label. */
  label:
    | "arrange.alignLeft"
    | "arrange.alignHCenter"
    | "arrange.alignRight"
    | "arrange.alignTop"
    | "arrange.alignVCenter"
    | "arrange.alignBottom"
    | "arrange.distributeHorizontal"
    | "arrange.distributeVertical"
    | "arrange.rotateCcw"
    | "arrange.rotateCw"
    | "arrange.tidy"
    | "arrange.pack";
  shortcut: string;
  keywords: string;
  action: ArrangeAction;
}

export const ARRANGE_COMMANDS: readonly ArrangeCommandSpec[] = [
  { id: "align-left", label: "arrange.alignLeft", shortcut: "Alt+A", keywords: "align wyrównaj left lewej", action: { kind: "align", mode: "left" } },
  { id: "align-hcenter", label: "arrange.alignHCenter", shortcut: "Alt+H", keywords: "align wyrównaj center środek poziom", action: { kind: "align", mode: "hcenter" } },
  { id: "align-right", label: "arrange.alignRight", shortcut: "Alt+D", keywords: "align wyrównaj right prawej", action: { kind: "align", mode: "right" } },
  { id: "align-top", label: "arrange.alignTop", shortcut: "Alt+W", keywords: "align wyrównaj top góry", action: { kind: "align", mode: "top" } },
  { id: "align-vcenter", label: "arrange.alignVCenter", shortcut: "Alt+V", keywords: "align wyrównaj middle środek pion", action: { kind: "align", mode: "vcenter" } },
  { id: "align-bottom", label: "arrange.alignBottom", shortcut: "Alt+S", keywords: "align wyrównaj bottom dołu", action: { kind: "align", mode: "bottom" } },
  { id: "distribute-horizontal", label: "arrange.distributeHorizontal", shortcut: "Alt+Shift+H", keywords: "distribute rozłóż poziomo odstępy", action: { kind: "distribute", axis: "horizontal" } },
  { id: "distribute-vertical", label: "arrange.distributeVertical", shortcut: "Alt+Shift+V", keywords: "distribute rozłóż pionowo odstępy", action: { kind: "distribute", axis: "vertical" } },
  { id: "tidy-up", label: "arrange.tidy", shortcut: "Alt+Shift+T", keywords: "tidy grid rows columns uporządkuj siatka", action: { kind: "tidy" } },
  { id: "pack-layers", label: "arrange.pack", shortcut: "Alt+Shift+P", keywords: "pack spacing together ściśnij odstęp", action: { kind: "space", gap: 0 } },
  { id: "rotate-ccw", label: "arrange.rotateCcw", shortcut: "Alt+Shift+ArrowLeft", keywords: "rotate obróć lewo 90", action: { kind: "rotate", degrees: -90 } },
  { id: "rotate-cw", label: "arrange.rotateCw", shortcut: "Alt+Shift+ArrowRight", keywords: "rotate obróć prawo 90", action: { kind: "rotate", degrees: 90 } },
];

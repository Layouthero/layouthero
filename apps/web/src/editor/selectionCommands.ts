// V5-F11: the commands of "smart selection", for the command list, the keys and the menus.

import type { MessageKey } from "../i18n/index.ts";

export type SelectionCommandId =
  | "select-parent"
  | "select-children"
  | "select-siblings"
  | "select-next"
  | "select-previous"
  | "select-invert"
  | "select-matching"
  | "select-same-fill"
  | "select-same-stroke"
  | "select-same-font"
  | "select-same-component";

export interface SelectionCommandSpec {
  id: SelectionCommandId;
  label: MessageKey;
  shortcut: string | null;
  /** A key that another part handles (the canvas, "Select all"): shown beside the name, never bound here. */
  keyHint?: string;
  keywords: string;
  /** Without a chosen layer there is nothing to start from. */
  needsSelection: boolean;
}

export const SELECTION_COMMANDS: readonly SelectionCommandSpec[] = [
  { id: "select-parent", label: "command.selectParent", shortcut: null, keyHint: "Shift+Enter", keywords: "parent frame group up zaznacz", needsSelection: true },
  { id: "select-children", label: "command.selectChildren", shortcut: null, keyHint: "Enter", keywords: "children inside down zaznacz", needsSelection: true },
  { id: "select-siblings", label: "command.selectSiblings", shortcut: null, keyHint: "Mod+A", keywords: "siblings beside same level zaznacz", needsSelection: true },
  { id: "select-next", label: "command.selectNext", shortcut: ".", keywords: "next sibling zaznacz", needsSelection: true },
  { id: "select-previous", label: "command.selectPrevious", shortcut: ",", keywords: "previous sibling zaznacz", needsSelection: true },
  { id: "select-invert", label: "command.selectInvert", shortcut: "Alt+Shift+I", keywords: "invert inverse reverse zaznacz", needsSelection: false },
  { id: "select-matching", label: "command.selectMatching", shortcut: "Shift+M", keywords: "matching counterparts screens frames same name zaznacz", needsSelection: true },
  { id: "select-same-fill", label: "command.selectSameFill", shortcut: null, keywords: "same fill similar color zaznacz", needsSelection: true },
  { id: "select-same-stroke", label: "command.selectSameStroke", shortcut: null, keywords: "same stroke border similar zaznacz", needsSelection: true },
  { id: "select-same-font", label: "command.selectSameFont", shortcut: null, keywords: "same font typeface text size similar zaznacz", needsSelection: true },
  { id: "select-same-component", label: "command.selectSameComponent", shortcut: null, keywords: "same component instance similar zaznacz", needsSelection: true },
];

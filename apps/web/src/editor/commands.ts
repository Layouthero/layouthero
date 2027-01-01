import type { ArrangeAction } from "../canvas/arrange.ts";
import { ARRANGE_COMMANDS } from "../canvas/arrangeCommands.ts";
import { SELECTION_COMMANDS, type SelectionCommandId } from "./selectionCommands.ts";
import type { CanvasTool } from "../canvas/types.ts";
import type { StackMove } from "../canvas/hierarchyCommand.ts";
import type { SelectionSurfaceActionId } from "../canvas/selectionSurface.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { getLocaleSnapshot, translate, type MessageKey, type MessageParams } from "../i18n/index.ts";
import { getNudgeSnapshot } from "../preferences.ts";
import type { NudgeSteps } from "./nudgeSteps.ts";
import { DEFAULT_KEYMAP, reservedKind, resolveBinding, type KeymapPreference, type ReservedKind } from "./keymap.ts";

export interface EditorCommand {
  id: string;
  label: string;
  /** Active binding (default or user override). */
  shortcut: string | null;
  /** Built-in LayoutHero Default binding. */
  defaultShortcut: string | null;
  keywords: string;
  available: boolean;
  unavailableReason: string | null;
  shortcutConflict: boolean;
  /** Whether holding the key may fire the command again (zoom, undo/redo). Others ignore key-repeat. */
  repeatable: boolean;
  /** Present on nudge commands: key-repeat is coalesced into one transaction on keyup. */
  nudge?: { dx: number; dy: number };
  /** The same for resize commands. */
  resize?: { dw: number; dh: number };
  rebindable: boolean;
  /** It cannot run because all is done already: the label says so, and a menu shows it. */
  settled?: boolean;
  /** A key that another part handles: shown beside the name where `shortcut` is null. */
  keyHint?: string;
  run: () => void;
}

export interface EditorCommandContext {
  canEdit: boolean;
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
  saving: boolean;
  /** The project is connected to a file on the computer. */
  fileConnected?: boolean;
  selectionCount: number;
  canvasReady: boolean;
  tool: CanvasTool;
  /** ED28/ED29: reason an action cannot run on this selection (already translated), or null. */
  surfaceUnavailable?: Partial<Record<SelectionSurfaceActionId, string | null>>;
  /** UX05: false when no selected layer is a group. Omitted = unknown, command stays available. */
  selectionHasGroup?: boolean;
  /** What the hide and lock commands will do to the selection. Omitted = unknown, the commands name both ways. */
  selectionFlags?: { hidden: boolean; locked: boolean };
  /** The one selected layer is an instance: a component is made from drawn layers only. */
  selectionIsInstance?: boolean;
  /** The one selected layer is a text layer. Omitted = unknown, the reset command stays available. */
  selectionIsText?: boolean;
  /** The one selected layer is locked. Omitted = unknown. */
  selectionIsLocked?: boolean;
  /** The one selected layer stands inside an instance. Omitted = unknown. */
  selectionInsideInstance?: boolean;
  /** The selected layer as the source of a component: whether it has changes that the component does not have yet. */
  componentSource?: "same" | "differs" | null;
  /** V5-F11: "Show only selection" is on. */
  showingOnly?: boolean;
  /** V5-F11: why a selection command has nothing to do with these layers. Omitted = not asked, the command says so when run. */
  selectionUnavailable?: Partial<Record<SelectionCommandId, MessageKey>>;
}

export interface EditorCommandActions {
  setTool: (tool: CanvasTool) => void;
  /** V5-F07: a new arrow, polygon or star in the middle of the view. Omit to hide those commands. */
  insertShape?: (kind: "arrow" | "polygon" | "star") => void;
  undo: () => void;
  redo: () => void;
  save: () => void;
  openHistory: () => void;
  openPalette: () => void;
  deleteSelection: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  fitPage: () => void;
  fitSelection: () => void;
  /** UX09: keys that used to live only in the canvas handler. */
  duplicate?: () => void;
  nudge?: (dx: number, dy: number) => void;
  resize?: (dw: number, dh: number) => void;
  toggleOutline?: () => void;
  togglePixelSnap?: () => void;
  /** V5-F08: show or hide the grids, or the guides. */
  toggleGrids?: () => void;
  toggleGuides?: () => void;
  /** M6-10.04: align / distribute / rotate. Omit to hide those commands. */
  arrange?: (action: ArrangeAction) => void;
  /** V5-F08: the chosen layer closes around its content, or fills the layer it is in. */
  fitFill?: (how: "fit" | "fill") => void;
  arrangeByLinks?: () => void;
  setPreviewWidth?: (width: number) => void;
  focusLayers: () => void;
  focusInspector: () => void;
  copy?: () => void;
  /** V5-F05. Omit to hide the command. */
  openTokenValues?: () => void;
  /** V5-F14: the chosen layers as a picture, on the clipboard or in the export window. Omit to hide the commands. */
  copyPng?: () => void;
  copySvg?: () => void;
  exportPicture?: () => void;
  /** V5-F14: an export area around the chosen layers. Omit to hide the command. */
  areaFromSelection?: () => void;
  /** V5-F11: save the look of the one selected layer as a style, or reset it to its text style. Omit to hide. */
  saveAsStyle?: () => void;
  resetToTextStyle?: () => void;
  openSelectionValues?: () => void;
  /** P2-B-02. Omit to hide the command. */
  cut?: () => void;
  selectAll?: () => void;
  paste?: () => void;
  pasteInPlace?: () => void;
  /** V5-F11: the clipboard takes the place of the chosen layers. */
  pasteReplace?: () => void;
  copyStyle?: () => void;
  pasteStyle?: () => void;
  /** V5-F11: choose which parts of the copied style are pasted. */
  pasteStyleParts?: () => void;
  /** A087: the top fill and the top stroke of the selected layers change paints. */
  swapPaint?: () => void;
  /** V5-F11: choose other layers from the chosen ones. Omit to hide those commands. */
  showOnly?: () => void;
  select?: (id: SelectionCommandId) => void;
  /** UX05: group / ungroup the selection as one undoable transaction. */
  group?: () => void;
  ungroup?: () => void;
  /** Put the selection into a new frame, with an auto layout when asked. Omit to hide the commands. */
  frameSelection?: () => void;
  autoLayout?: () => void;
  /** Put the selected layer into the library as a component. Omit to hide the command. */
  createComponent?: () => void;
  /** Open the list of components to put onto the canvas. Omit to hide the command. */
  insertComponent?: () => void;
  /** Give the component the layers of its source, and lead from an instance to that source. Omit to hide the commands. */
  updateComponent?: () => void;
  editComponent?: () => void;
  /** Hide or lock the selection, or undo that. Omit to hide the commands. */
  toggleFlag?: (field: "locked" | "visible") => void;
  zoomToActualSize?: () => void;
  /** V5-F08: a zoom, the field for a value of one's own, and the frames of the page in reading order. */
  zoomTo?: (zoom: number) => void;
  openZoomValue?: () => void;
  showFrame?: (step: 1 | -1) => void;
  /** Move the selection in the paint order of its parent. Omit to hide the commands. */
  stack?: (move: StackMove) => void;
  /** ED28/ED29: mask and boolean actions on the selection. Omit to hide those commands. */
  surface?: (id: SelectionSurfaceActionId) => void;
  /** UX04: panel layout. Omit to hide those commands. They never touch the document. */
  toggleLeftPanel?: () => void;
  toggleRightPanel?: () => void;
  toggleFocus?: () => void;
  resetLayout?: () => void;
  /** UX14: open or close the optional AI assist dock. Omit to hide the command. */
  openAiAssist?: () => void;
  /** UX03: focus the project search on /projects. Omit (the editor) to hide the command. */
  searchProjects?: () => void;
  /** 0.4.3: open a .lhproj from the computer and connect it. Omit to hide the command. */
  openFile?: () => void;
  /** 0.4.3: write to a chosen file, or download a copy where the file interface is absent. */
  saveAs?: () => void;
}

const LAYOUT_COMMANDS: ReadonlyArray<{
  id: string;
  label: MessageKey;
  shortcut: string | null;
  keywords: string;
  action: "toggleLeftPanel" | "toggleRightPanel" | "toggleFocus" | "resetLayout";
}> = [
  { id: "toggle-left-panel", label: "command.toggleLeftPanel", shortcut: "Mod+Alt+1", keywords: "panel warstwy layers lewy left ukryj pokaż", action: "toggleLeftPanel" },
  { id: "toggle-right-panel", label: "command.toggleRightPanel", shortcut: "Mod+Alt+2", keywords: "panel inspektor inspector prawy right ukryj pokaż", action: "toggleRightPanel" },
  { id: "toggle-focus", label: "command.toggleFocus", shortcut: "Mod+\\", keywords: "focus skupienie tryb pełny ekran", action: "toggleFocus" },
  { id: "reset-layout", label: "command.resetLayout", shortcut: null, keywords: "układ layout domyślny reset przywróć panele", action: "resetLayout" },
];

const SURFACE_COMMANDS: ReadonlyArray<{ id: SelectionSurfaceActionId; label: MessageKey; keywords: string }> = [
  { id: "mask-make", label: "surface.cmd.maskMake", keywords: "mask maska utwórz make" },
  { id: "mask-make-vector", label: "surface.cmd.maskMakeVector", keywords: "mask maska wektorowa vector utwórz make" },
  { id: "mask-release", label: "surface.cmd.maskRelease", keywords: "mask maska zwolnij release" },
  { id: "bool-union", label: "surface.cmd.boolUnion", keywords: "boolean union suma logiczna" },
  { id: "bool-subtract", label: "surface.cmd.boolSubtract", keywords: "boolean subtract odejmij różnica" },
  { id: "bool-intersect", label: "surface.cmd.boolIntersect", keywords: "boolean intersect część wspólna przecięcie" },
  { id: "bool-xor", label: "surface.cmd.boolXor", keywords: "boolean xor wykluczenie" },
  { id: "bool-release", label: "surface.cmd.boolRelease", keywords: "boolean release zwolnij operację" },
  { id: "path-join", label: "surface.cmd.pathJoin", keywords: "join paths połącz ścieżki ścieżka path" },
  { id: "outline-stroke", label: "surface.cmd.outlineStroke", keywords: "outline stroke zamień obrys kształt" },
  { id: "flatten", label: "surface.cmd.flatten", keywords: "flatten spłaszcz" },
];

interface CommandSeed {
  id: string;
  label: MessageKey;
  /** A more exact label for this state of the editor; null keeps `label`. */
  labelFor?: (ctx: EditorCommandContext) => MessageKey | null;
  shortcut: string | null;
  keyHint?: string;
  keywords: string;
  /** Message key of the reason the command cannot run, or null. Translated in buildEditorCommands. */
  unavailable: (ctx: EditorCommandContext) => MessageKey | null;
  run: (actions: EditorCommandActions) => void;
  /** Values the label names, read when the commands are built. */
  labelParams?: () => MessageParams;
  repeatable?: boolean;
  nudge?: () => { dx: number; dy: number };
  resize?: () => { dw: number; dh: number };
  settled?: (ctx: EditorCommandContext) => boolean;
  rebindable?: boolean;
  /** The command exists only where the host supplies this action (it is hidden everywhere else). */
  requires?: keyof EditorCommandActions;
}

const EDITING: MessageKey = "command.unavailable.editing";
const CANVAS: MessageKey = "command.unavailable.canvas";

const PREVIEW_WIDTHS = [320, 390, 768, 1440] as const;

/** `x` and `y` give the direction; how far is the person's small or big step. */
const NUDGES: ReadonlyArray<{ id: string; label: MessageKey; shortcut: string; x: number; y: number; size: keyof NudgeSteps }> = [
  { id: "nudge-left", label: "command.nudgeLeft", shortcut: "ArrowLeft", x: -1, y: 0, size: "small" },
  { id: "nudge-right", label: "command.nudgeRight", shortcut: "ArrowRight", x: 1, y: 0, size: "small" },
  { id: "nudge-up", label: "command.nudgeUp", shortcut: "ArrowUp", x: 0, y: -1, size: "small" },
  { id: "nudge-down", label: "command.nudgeDown", shortcut: "ArrowDown", x: 0, y: 1, size: "small" },
  { id: "nudge-left-big", label: "command.nudgeLeftBig", shortcut: "Shift+ArrowLeft", x: -1, y: 0, size: "big" },
  { id: "nudge-right-big", label: "command.nudgeRightBig", shortcut: "Shift+ArrowRight", x: 1, y: 0, size: "big" },
  { id: "nudge-up-big", label: "command.nudgeUpBig", shortcut: "Shift+ArrowUp", x: 0, y: -1, size: "big" },
  { id: "nudge-down-big", label: "command.nudgeDownBig", shortcut: "Shift+ArrowDown", x: 0, y: 1, size: "big" },
];

/** Right and down grow, left and up shrink: the top left corner stays. */
const RESIZES: ReadonlyArray<{ id: string; label: MessageKey; shortcut: string; w: number; h: number; size: keyof NudgeSteps }> = [
  { id: "resize-narrower", label: "command.resizeNarrower", shortcut: "Mod+ArrowLeft", w: -1, h: 0, size: "small" },
  { id: "resize-wider", label: "command.resizeWider", shortcut: "Mod+ArrowRight", w: 1, h: 0, size: "small" },
  { id: "resize-shorter", label: "command.resizeShorter", shortcut: "Mod+ArrowUp", w: 0, h: -1, size: "small" },
  { id: "resize-taller", label: "command.resizeTaller", shortcut: "Mod+ArrowDown", w: 0, h: 1, size: "small" },
  { id: "resize-narrower-big", label: "command.resizeNarrowerBig", shortcut: "Mod+Shift+ArrowLeft", w: -1, h: 0, size: "big" },
  { id: "resize-wider-big", label: "command.resizeWiderBig", shortcut: "Mod+Shift+ArrowRight", w: 1, h: 0, size: "big" },
  { id: "resize-shorter-big", label: "command.resizeShorterBig", shortcut: "Mod+Shift+ArrowUp", w: 0, h: -1, size: "big" },
  { id: "resize-taller-big", label: "command.resizeTallerBig", shortcut: "Mod+Shift+ArrowDown", w: 0, h: 1, size: "big" },
];

/** The chosen step, written as the language of the editor writes a number. */
const stepParams = (size: keyof NudgeSteps) => (): MessageParams => ({ step: formatLocaleNumber(getNudgeSnapshot()[size], getLocaleSnapshot()) });

function selectionMutation(ctx: EditorCommandContext): MessageKey | null {
  if (!ctx.canEdit) return EDITING;
  if (!ctx.canvasReady) return CANVAS;
  if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
  return null;
}

const SEEDS: readonly CommandSeed[] = [
  {
    id: "select",
    label: "command.select",
    shortcut: "V",
    keywords: "wybierz select narzędzie",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("select"),
  },
  {
    id: "frame",
    label: "command.frame",
    shortcut: "F",
    keywords: "ramka frame dodaj wstaw add insert",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("frame"),
  },
  {
    id: "rect",
    label: "command.rect",
    shortcut: "R",
    keywords: "rectangle prostokat kształt dodaj wstaw add insert",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("rect"),
  },
  {
    id: "ellipse",
    label: "command.ellipse",
    shortcut: "O",
    keywords: "ellipse owal dodaj wstaw add insert",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("ellipse"),
  },
  {
    id: "line",
    label: "command.line",
    shortcut: "L",
    keywords: "linia kreska line dodaj wstaw add insert",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("line"),
  },
  {
    id: "arrow",
    label: "command.arrow",
    shortcut: null,
    keywords: "strzałka grot arrow kształt shape dodaj wstaw add insert",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("arrow"),
  },
  {
    id: "polygon",
    label: "command.polygon",
    shortcut: null,
    keywords: "wielokąt trójkąt polygon triangle kształt shape dodaj wstaw add insert",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("polygon"),
  },
  {
    id: "star",
    label: "command.star",
    shortcut: null,
    keywords: "gwiazda star kształt shape dodaj wstaw add insert",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("star"),
  },
  {
    id: "insert-arrow",
    label: "command.insert.arrow",
    shortcut: null,
    keywords: "strzałka arrow wstaw środek insert centre",
    requires: "insertShape",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.insertShape?.("arrow"),
  },
  {
    id: "insert-polygon",
    label: "command.insert.polygon",
    shortcut: null,
    keywords: "wielokąt polygon wstaw środek insert centre",
    requires: "insertShape",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.insertShape?.("polygon"),
  },
  {
    id: "insert-star",
    label: "command.insert.star",
    shortcut: null,
    keywords: "gwiazda star wstaw środek insert centre",
    requires: "insertShape",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.insertShape?.("star"),
  },
  {
    id: "text",
    label: "command.text",
    shortcut: "T",
    keywords: "tekst text dodaj wstaw add insert",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("text"),
  },
  {
    id: "hand",
    label: "command.hand",
    shortcut: "H",
    keywords: "ręka pan hand",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("hand"),
  },
  {
    id: "pen",
    label: "command.pen",
    shortcut: "P",
    keywords: "pen pióro ścieżka krzywa path dodaj wstaw add insert",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("pen"),
  },
  {
    id: "slice",
    label: "command.slice",
    shortcut: "S",
    keywords: "slice wycinek obszar eksportu export area",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("slice"),
  },
  {
    id: "zoom-tool",
    label: "command.zoomTool",
    shortcut: "Z",
    keywords: "zoom lupa powiększ obszar area magnify",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.setTool("zoom"),
    requires: "zoomTo",
  },
  {
    // Shift+P is the pixel snap, so the pencil takes no key: the toolbar button or the palette.
    id: "pencil",
    label: "command.pencil",
    shortcut: null,
    keywords: "pencil ołówek rysuj freehand draw wolna ręka ścieżka path dodaj wstaw add insert",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.setTool("pencil"),
  },
  {
    id: "undo",
    label: "command.undo",
    shortcut: "Mod+Z",
    keywords: "undo cofnij ctrl+z",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (!ctx.canUndo) return "command.unavailable.undoEmpty";
      return null;
    },
    run: (actions) => actions.undo(),
    repeatable: true,
  },
  {
    id: "redo",
    label: "command.redo",
    shortcut: "Mod+Shift+Z",
    keywords: "redo ponów ctrl+shift+z ctrl+y",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (!ctx.canRedo) return "command.unavailable.redoEmpty";
      return null;
    },
    run: (actions) => actions.redo(),
    repeatable: true,
  },
  {
    id: "save",
    label: "command.save",
    shortcut: "Mod+S",
    keywords: "save zapisz ctrl+s",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      // A connected file is written after the browser's own save, running or done: the key always has that to do.
      if (ctx.fileConnected) return null;
      if (ctx.saving) return "command.unavailable.saving";
      if (!ctx.dirty) return "command.unavailable.clean";
      return null;
    },
    run: (actions) => actions.save(),
  },
  {
    id: "open-file",
    label: "command.openFile",
    shortcut: null,
    keywords: "open file otwórz plik lhproj",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.openFile?.(),
    requires: "openFile",
  },
  {
    id: "save-as",
    label: "command.saveAs",
    shortcut: null,
    keywords: "save as zapisz jako plik file",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.saveAs?.(),
    requires: "saveAs",
  },
  {
    id: "palette",
    label: "command.palette",
    shortcut: "Mod+K",
    keywords: "command palette szukaj ctrl+k",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.openPalette(),
  },
  {
    id: "history",
    label: "command.history",
    shortcut: null,
    keywords: "history version wersja rewizja checkpoint punkt",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.openHistory(),
  },
  {
    id: "copy",
    label: "command.copy",
    shortcut: "Mod+C",
    keywords: "copy kopiuj schowek",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      return null;
    },
    run: (actions) => actions.copy?.(),
  },
  {
    id: "copy-png",
    label: "command.copyPng",
    shortcut: "Mod+Shift+C",
    keywords: "copy png picture image clipboard kopiuj obraz schowek",
    unavailable: (ctx) => (ctx.selectionCount === 0 ? "command.unavailable.noSelection" : null),
    run: (actions) => actions.copyPng?.(),
    requires: "copyPng",
  },
  {
    id: "copy-svg",
    label: "command.copySvg",
    shortcut: null,
    keywords: "copy svg vector code clipboard kopiuj wektor kod schowek",
    unavailable: (ctx) => (ctx.selectionCount === 0 ? "command.unavailable.noSelection" : null),
    run: (actions) => actions.copySvg?.(),
    requires: "copySvg",
  },
  {
    id: "export-picture",
    label: "command.exportPicture",
    shortcut: null,
    keywords: "export picture image png jpg jpeg webp avif save eksport eksportuj obraz zapisz",
    unavailable: (ctx) => (ctx.selectionCount === 0 ? "command.unavailable.noSelection" : null),
    run: (actions) => actions.exportPicture?.(),
    requires: "exportPicture",
  },
  {
    id: "area-from-selection",
    label: "command.areaFromSelection",
    shortcut: null,
    keywords: "area from selection slice export obszar z zaznaczenia wycinek eksport",
    unavailable: (ctx) => (!ctx.canEdit ? EDITING : ctx.selectionCount === 0 ? "command.unavailable.noSelection" : null),
    run: (actions) => actions.areaFromSelection?.(),
    requires: "areaFromSelection",
  },
  {
    id: "cut",
    label: "command.cut",
    shortcut: "Mod+X",
    keywords: "cut wytnij schowek",
    unavailable: selectionMutation,
    run: (actions) => actions.cut?.(),
    requires: "cut",
  },
  {
    id: "select-all",
    label: "command.selectAll",
    shortcut: "Mod+A",
    keywords: "select all zaznacz wszystko",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.selectAll?.(),
    requires: "selectAll",
  },
  {
    id: "paste",
    label: "command.paste",
    shortcut: "Mod+V",
    keywords: "paste wklej schowek",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.paste?.(),
  },
  {
    id: "paste-in-place",
    label: "command.pasteInPlace",
    shortcut: "Mod+Shift+V",
    keywords: "paste in place wklej w miejscu",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.pasteInPlace?.(),
  },
  {
    id: "paste-replace",
    label: "command.pasteReplace",
    shortcut: null,
    keywords: "paste to replace swap wklej zastap",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      return null;
    },
    run: (actions) => actions.pasteReplace?.(),
  },
  {
    id: "copy-style",
    label: "command.copyStyle",
    shortcut: "Mod+Alt+C",
    keywords: "copy style kopiuj styl",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      return null;
    },
    run: (actions) => actions.copyStyle?.(),
  },
  {
    id: "paste-style",
    label: "command.pasteStyle",
    shortcut: "Mod+Alt+V",
    keywords: "paste style wklej styl",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      return null;
    },
    run: (actions) => actions.pasteStyle?.(),
  },
  {
    id: "paste-style-parts",
    label: "command.pasteStyleParts",
    shortcut: null,
    keywords: "paste parts style wklej części stylu",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      return null;
    },
    run: (actions) => actions.pasteStyleParts?.(),
  },
  {
    id: "save-as-style",
    label: "command.saveAsStyle",
    shortcut: null,
    keywords: "save style zapisz styl wyglad appearance effects",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (ctx.selectionCount !== 1) return "command.unavailable.oneLayer";
      return null;
    },
    run: (actions) => actions.saveAsStyle?.(),
    requires: "saveAsStyle",
  },
  {
    id: "reset-to-text-style",
    label: "command.resetToTextStyle",
    shortcut: null,
    keywords: "reset text style przywroc styl tekstu",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (ctx.selectionCount !== 1) return "command.unavailable.oneLayer";
      if (ctx.selectionIsText === false) return "command.unavailable.notText";
      if (ctx.selectionIsLocked) return "command.unavailable.locked";
      if (ctx.selectionInsideInstance) return "command.unavailable.insideInstance";
      return null;
    },
    run: (actions) => actions.resetToTextStyle?.(),
    requires: "resetToTextStyle",
  },
  {
    id: "swap-paint",
    label: "command.swapPaint",
    shortcut: "Shift+X",
    keywords: "swap fill stroke zamień wypełnienie obrys",
    unavailable: selectionMutation,
    run: (actions) => actions.swapPaint?.(),
  },
  {
    id: "group",
    label: "command.group",
    shortcut: "Mod+G",
    keywords: "group grupuj zgrupuj ctrl+g",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (!ctx.canvasReady) return CANVAS;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      return null;
    },
    run: (actions) => actions.group?.(),
  },
  {
    id: "ungroup",
    label: "command.ungroup",
    shortcut: "Mod+Shift+G",
    keywords: "ungroup rozgrupuj ctrl+shift+g",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (!ctx.canvasReady) return CANVAS;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      if (ctx.selectionHasGroup === false) return "command.unavailable.noGroup";
      return null;
    },
    run: (actions) => actions.ungroup?.(),
  },
  {
    id: "frame-selection",
    label: "command.frameSelection",
    shortcut: "Mod+Alt+G",
    keywords: "frame selection wrap ramka z zaznaczenia obejmij",
    unavailable: selectionMutation,
    run: (actions) => actions.frameSelection?.(),
    requires: "frameSelection",
  },
  {
    id: "auto-layout",
    label: "command.autoLayout",
    shortcut: "Shift+A",
    keywords: "auto layout row column flex wiersz kolumna",
    unavailable: selectionMutation,
    run: (actions) => actions.autoLayout?.(),
    requires: "autoLayout",
  },
  {
    id: "create-component",
    label: "complib.create",
    shortcut: "Mod+Alt+K",
    keywords: "component komponent utwórz create symbol biblioteka library",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      if (ctx.selectionCount > 1) return "command.unavailable.oneLayer";
      return ctx.selectionIsInstance ? "cmd.component.nieMoznaUtworzycKomponentuBezposrednio" : null;
    },
    run: (actions) => actions.createComponent?.(),
    requires: "createComponent",
  },
  {
    id: "insert-component",
    label: "insert.title",
    shortcut: "Shift+I",
    keywords: "component komponent wstaw insert dodaj add instancja instance biblioteka library",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.insertComponent?.(),
    requires: "insertComponent",
  },
  {
    id: "update-component",
    label: "compsrc.update",
    labelFor: ({ componentSource }) => (componentSource === "same" ? "compsrc.upToDate" : null),
    shortcut: null,
    keywords: "component komponent wzór source main update zaktualizuj instancje instances",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      if (ctx.selectionCount > 1) return "command.unavailable.oneLayer";
      if (!ctx.componentSource) return "compsrc.unavailable.notSource";
      return ctx.componentSource === "same" ? "compsrc.same" : null;
    },
    settled: (ctx) => ctx.canEdit && ctx.componentSource === "same",
    run: (actions) => actions.updateComponent?.(),
    requires: "updateComponent",
  },
  {
    id: "edit-component",
    label: "compsrc.edit",
    shortcut: null,
    keywords: "component komponent wzór source main edit edytuj instancja instance",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      if (ctx.selectionCount > 1) return "command.unavailable.oneLayer";
      return ctx.selectionIsInstance ? null : "compsrc.unavailable.notInstance";
    },
    run: (actions) => actions.editComponent?.(),
    requires: "editComponent",
  },
  {
    id: "toggle-visible",
    label: "command.toggleVisible",
    labelFor: ({ selectionFlags }) => (selectionFlags ? (selectionFlags.hidden ? "command.show" : "command.hide") : null),
    shortcut: "Mod+Shift+H",
    keywords: "hide show ukryj",
    unavailable: selectionMutation,
    run: (actions) => actions.toggleFlag?.("visible"),
    requires: "toggleFlag",
  },
  {
    id: "toggle-locked",
    label: "command.toggleLocked",
    labelFor: ({ selectionFlags }) => (selectionFlags ? (selectionFlags.locked ? "command.unlock" : "command.lock") : null),
    shortcut: "Mod+Shift+L",
    keywords: "lock unlock zablokuj odblokuj",
    unavailable: selectionMutation,
    run: (actions) => actions.toggleFlag?.("locked"),
    requires: "toggleFlag",
  },
  // On a Polish keyboard Alt with a bracket writes a letter sign on a Mac, so these four use no Alt.
  ...(
    [
      ["front", "]", "bring to front na wierzch przód kolejność order"],
      ["forward", "Mod+]", "bring forward wyżej do przodu kolejność order"],
      ["backward", "Mod+[", "send backward niżej do tyłu kolejność order"],
      ["back", "[", "send to back na spód tył kolejność order"],
    ] as const
  ).map(([move, shortcut, keywords]): CommandSeed => ({
    id: `stack-${move}`,
    label: `command.stack.${move}`,
    shortcut,
    keywords,
    unavailable: selectionMutation,
    run: (actions) => actions.stack?.(move),
    requires: "stack",
  })),
  ...ARRANGE_COMMANDS.map((command): CommandSeed => ({
    id: command.id,
    label: command.label,
    shortcut: command.shortcut,
    keywords: command.keywords,
    unavailable: selectionMutation,
    run: (actions) => actions.arrange?.(command.action),
    requires: "arrange",
  })),
  ...(
    [
      ["fit", "hug-content", "fitFill.fitContent", "fit hug content dopasuj zawartość"],
      ["fill", "fill-parent", "fitFill.fillParent", "fill parent stretch wypełnij rodzica"],
    ] as const
  ).map(([how, id, label, keywords]): CommandSeed => ({
    id,
    label,
    shortcut: null,
    keywords,
    unavailable: selectionMutation,
    run: (actions) => actions.fitFill?.(how),
    requires: "fitFill",
  })),
  {
    id: "arrange-by-links",
    label: "arrange.byLinks",
    shortcut: null,
    keywords: "arrange links flow prototype tree rozmieść łącza linki prototyp przepływ",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.arrangeByLinks?.(),
    requires: "arrangeByLinks",
  },
  ...SELECTION_COMMANDS.map((command): CommandSeed => ({
    id: command.id,
    label: command.label,
    shortcut: command.shortcut,
    keyHint: command.keyHint,
    keywords: command.keywords,
    rebindable: command.keyHint === undefined,
    unavailable: (ctx) => {
      if (!ctx.canvasReady) return CANVAS;
      if (command.needsSelection && ctx.selectionCount === 0) return "command.unavailable.noSelection";
      return ctx.selectionUnavailable?.[command.id] ?? null;
    },
    run: (actions) => actions.select?.(command.id),
    requires: "select",
  })),
  {
    id: "show-only",
    label: "command.showOnly",
    labelFor: (ctx) => (ctx.showingOnly ? "command.showAll" : "command.showOnly"),
    shortcut: "Shift+F",
    keywords: "show only selection isolate solo hidden all layers pokaz tylko wszystkie",
    unavailable: (ctx) => {
      if (!ctx.canvasReady) return CANVAS;
      return !ctx.showingOnly && ctx.selectionCount === 0 ? "command.unavailable.noSelection" : null;
    },
    run: (actions) => actions.showOnly?.(),
    requires: "showOnly",
  },
  {
    id: "duplicate",
    label: "command.duplicate",
    shortcut: "Mod+D",
    keywords: "duplicate duplikuj powiel ctrl+d",
    unavailable: selectionMutation,
    run: (actions) => actions.duplicate?.(),
  },
  {
    id: "outline",
    label: "command.outline",
    shortcut: "Shift+O",
    keywords: "outline kontury tryb konturów",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.toggleOutline?.(),
  },
  {
    id: "pixel-snap",
    label: "command.pixelSnap",
    shortcut: "Shift+P",
    keywords: "pixel snap piksele siatka przyciąganie",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.togglePixelSnap?.(),
  },
  {
    id: "toggle-grids",
    label: "command.toggleGrids",
    shortcut: "Shift+G",
    keywords: "grid grids columns rows squares baseline siatka siatki kolumny wiersze kwadraty",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.toggleGrids?.(),
  },
  {
    id: "toggle-guides",
    label: "command.toggleGuides",
    shortcut: null,
    keywords: "guide guides ruler prowadnice linijka",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.toggleGuides?.(),
  },
  ...PREVIEW_WIDTHS.map((width, index): CommandSeed => ({
    id: `preview-${width}`,
    label: `command.preview${width}` as MessageKey,
    shortcut: String(index + 1),
    keywords: `preview podgląd szerokość ${width}`,
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.setPreviewWidth?.(width),
  })),
  ...NUDGES.map((n): CommandSeed => {
    const by = () => ({ dx: n.x * getNudgeSnapshot()[n.size], dy: n.y * getNudgeSnapshot()[n.size] });
    return {
      id: n.id,
      label: n.label,
      labelParams: stepParams(n.size),
      shortcut: n.shortcut,
      keywords: `nudge przesuń strzałka ${n.id}`,
      unavailable: selectionMutation,
      run: (actions) => actions.nudge?.(by().dx, by().dy),
      repeatable: true,
      nudge: by,
    };
  }),
  ...RESIZES.map((r): CommandSeed => {
    const by = () => ({ dw: r.w * getNudgeSnapshot()[r.size], dh: r.h * getNudgeSnapshot()[r.size] });
    return {
      id: r.id,
      label: r.label,
      labelParams: stepParams(r.size),
      shortcut: r.shortcut,
      keywords: `resize size rozmiar strzałka ${r.id}`,
      requires: "resize",
      unavailable: selectionMutation,
      run: (actions) => actions.resize?.(by().dw, by().dh),
      repeatable: true,
      resize: by,
    };
  }),
  {
    id: "delete",
    label: "command.delete",
    shortcut: "Delete",
    keywords: "delete backspace usuń",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (!ctx.canvasReady) return CANVAS;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      return null;
    },
    run: (actions) => actions.deleteSelection(),
  },
  {
    id: "zoom-in",
    label: "command.zoomIn",
    shortcut: "+",
    keywords: "zoom in powiększ",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.zoomIn(),
    repeatable: true,
  },
  {
    id: "zoom-out",
    label: "command.zoomOut",
    shortcut: "-",
    keywords: "zoom out pomniejsz",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.zoomOut(),
    repeatable: true,
  },
  {
    id: "zoom-100",
    label: "command.zoomActual",
    shortcut: "Shift+0",
    keywords: "zoom 100% actual size skala",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.zoomToActualSize?.(),
    requires: "zoomToActualSize",
  },
  ...([["zoom-50", "command.zoom50", 0.5], ["zoom-200", "command.zoom200", 2]] as const).map(([id, label, zoom]): CommandSeed => ({
    id,
    label,
    shortcut: null,
    keywords: `zoom skala ${zoom * 100}%`,
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.zoomTo?.(zoom),
    requires: "zoomTo",
  })),
  {
    id: "zoom-value",
    label: "command.zoomValue",
    shortcut: null,
    keywords: "zoom custom percent procent wartość skala",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.openZoomValue?.(),
    requires: "openZoomValue",
  },
  ...([["next-frame", "command.nextFrame", "N", 1], ["previous-frame", "command.previousFrame", "Shift+N", -1]] as const).map(([id, label, shortcut, step]): CommandSeed => ({
    id,
    label,
    shortcut,
    keywords: "frame ramka następna poprzednia next previous jump przejdź",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.showFrame?.(step),
    requires: "showFrame",
    repeatable: true,
  })),
  {
    id: "fit-page",
    label: "command.fitPage",
    shortcut: "Shift+1",
    keywords: "fit page dopasuj",
    unavailable: (ctx) => (ctx.canvasReady ? null : CANVAS),
    run: (actions) => actions.fitPage(),
  },
  {
    id: "fit-selection",
    label: "command.fitSelection",
    shortcut: "Shift+2",
    keywords: "fit selection dopasuj zaznaczenie",
    unavailable: (ctx) => {
      if (!ctx.canvasReady) return CANVAS;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      return null;
    },
    run: (actions) => actions.fitSelection(),
  },
  {
    id: "layers",
    label: "command.layers",
    shortcut: null,
    keywords: "layers warstwy",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.focusLayers(),
  },
  {
    id: "token-values",
    label: "command.tokenValues",
    shortcut: null,
    keywords: "variables variable zmienne zmienna tokens token tokeny numbers texts on off liczby teksty",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.openTokenValues?.(),
  },
  {
    id: "selection-values",
    label: "command.selectionValues",
    shortcut: null,
    keywords: "colors fonts sizes spacing values replace selection kolory kroje rozmiary odstepy zaznaczenie",
    unavailable: (ctx) => {
      if (!ctx.canEdit) return EDITING;
      if (ctx.selectionCount === 0) return "command.unavailable.noSelection";
      return null;
    },
    run: (actions) => actions.openSelectionValues?.(),
  },
  {
    id: "inspector",
    label: "command.inspector",
    shortcut: null,
    keywords: "inspector inspektor",
    unavailable: (ctx) => (ctx.canEdit ? null : EDITING),
    run: (actions) => actions.focusInspector(),
  },
  {
    // UX03: the project search on /projects. Hidden wherever the host has no such action.
    id: "search-projects",
    label: "command.searchProjects",
    shortcut: "/",
    keywords: "szukaj projekty search projects wyszukiwanie",
    unavailable: () => null,
    run: (actions) => actions.searchProjects?.(),
    requires: "searchProjects",
  },
];

export type CommandGroupId = "tools" | "edit" | "project" | "view" | "panels";

/** Display order of palette groups. */
export const COMMAND_GROUP_ORDER: readonly CommandGroupId[] = ["tools", "edit", "project", "view", "panels"];

const TOOL_IDS = new Set(["select", "frame", "rect", "ellipse", "line", "arrow", "polygon", "star", "insert-arrow", "insert-polygon", "insert-star", "text", "hand", "pen", "pencil", "slice", "zoom-tool"]);
const PROJECT_IDS = new Set(["save", "history", "search-projects", "open-file", "save-as", "import", "assets", "icons", "rename-project", "batch-rename", "find-replace", "export-project", "export-picture", "replace-color", "design-system", "duplicate-page", "delete-pages"]);
const VIEW_IDS = new Set(["zoom-100", "outline", "pixel-snap", "toggle-grids", "toggle-guides", "zoom-in", "zoom-out", "fit-page", "fit-selection", "zoom-50", "zoom-200", "zoom-value", "next-frame", "previous-frame"]);

/** Palette group of a command. The registry has no category field, so it is derived from the id. */
export function commandGroup(id: string): CommandGroupId {
  if (TOOL_IDS.has(id)) return "tools";
  if (PROJECT_IDS.has(id)) return "project";
  if (VIEW_IDS.has(id) || id.startsWith("preview-")) return "view";
  if (id === "palette" || id === "layers" || id === "token-values" || id === "inspector" || id === "ai-assist" || id === "reset-layout" || id.startsWith("toggle-")) {
    return "panels";
  }
  return "edit";
}

/** The platform test behind the Mod label: Mac, iPhone and iPad use Cmd as Mod. */
export function isMacPlatform(platform = typeof navigator !== "undefined" ? navigator.platform : ""): boolean {
  return /Mac|iPhone|iPad/i.test(platform);
}

const KEY_SIGNS: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓" };
/** The signs of a Mac, in the order in which its menus show them. */
const MAC_SIGNS: Record<string, string> = { Alt: "⌥", Shift: "⇧", Mod: "⌘" };

/** A combo as the menus of this machine write it: "Mod+Shift+Z" is ⇧⌘Z on a Mac, Ctrl+Shift+Z elsewhere. */
export function formatShortcut(shortcut: string | null, platform?: string): string | null {
  if (!shortcut) return null;
  // The last key may be "+" itself.
  const keys = shortcut.split(/\+(?=.)/).map((key) => KEY_SIGNS[key] ?? key);
  if (!isMacPlatform(platform)) return keys.map((key) => (key === "Mod" ? "Ctrl" : key)).join("+");
  const held = Object.keys(MAC_SIGNS).filter((key) => keys.includes(key));
  return [...held.map((key) => MAC_SIGNS[key]), ...keys.filter((key) => !held.includes(key)).map((key) => (key === "Delete" ? "⌫" : key))].join("");
}

/** `aria-keyshortcuts` value for a combo: "Mod+Shift+Z" is "Meta+Shift+Z" on a Mac, "Control+Shift+Z" elsewhere. */
export function ariaShortcut(shortcut: string | null, platform?: string): string | undefined {
  return shortcut ? shortcut.replaceAll("Mod", isMacPlatform(platform) ? "Meta" : "Control").replaceAll("Space", " ") : undefined;
}

export function normalizeQuery(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replaceAll("⌥", "alt+")
    .replaceAll("⇧", "shift+")
    .replaceAll("⌘", "mod+")
    .replaceAll("++", "+")
    .replaceAll("control", "mod")
    .replaceAll("ctrl", "mod")
    .replaceAll("cmd", "mod")
    .replaceAll("meta", "mod");
}

export function annotateShortcutConflicts<T extends { shortcut: string | null; available: boolean }>(
  commands: readonly T[],
): Array<T & { shortcutConflict: boolean }> {
  const groups = new Map<string, T[]>();
  for (const command of commands) {
    if (!command.shortcut || !command.available) continue;
    const list = groups.get(command.shortcut) ?? [];
    list.push(command);
    groups.set(command.shortcut, list);
  }
  const blocked = new Set<T>();
  for (const list of groups.values()) {
    if (list.length > 1) {
      for (const command of list) blocked.add(command);
    }
  }
  return commands.map((command) => ({ ...command, shortcutConflict: blocked.has(command) }));
}

/** Tool labels carry a built-in hint such as "Frame (F)". The active binding is shown separately. */
export function stripBindingHint(label: string): string {
  // The dots are what the test of long texts adds at the end.
  return label.replace(/\s*\([^()]{1,12}\)(?=·*$)/, "");
}

/**
 * A preview width bound to a digit alone: with layers selected the digit sets their opacity, so a list of shortcuts says
 * that this one is for when nothing is selected.
 */
export function needsNoSelection(id: string, binding: string | null): boolean {
  return id.startsWith("preview-") && /^\d$/.test(binding ?? "");
}

/** Label with the ACTIVE binding, e.g. "Frame (F)" by default or "Frame (Ctrl+F)" after a rebind. */
export function labelWithBinding(label: string, shortcut: string | null, platform?: string): string {
  const base = stripBindingHint(label);
  const shown = formatShortcut(shortcut, platform);
  return shown ? `${base} (${shown})` : base;
}

export interface KeymapEntry {
  id: string;
  label: MessageKey;
  labelParams?: () => MessageParams;
  defaultShortcut: string | null;
}

/**
 * Commands the user may rebind (placeholders such as Pen and Shape are excluded). The panel commands belong here:
 * a key they hold and the table does not know could be given twice, and then neither command runs.
 */
export const KEYMAP_ENTRIES: readonly KeymapEntry[] = [
  ...SEEDS.filter((seed) => seed.rebindable !== false),
  ...LAYOUT_COMMANDS,
].map((command: { id: string; label: MessageKey; shortcut: string | null; labelParams?: () => MessageParams }) => ({
  id: command.id,
  label: command.label,
  labelParams: command.labelParams,
  defaultShortcut: command.shortcut,
}));

export function defaultShortcutFor(id: string): string | null {
  return [...SEEDS, ...LAYOUT_COMMANDS].find((command) => command.id === id)?.shortcut ?? null;
}

export type RebindCheck =
  | { ok: true }
  | { ok: false; reason: "reserved"; kind: ReservedKind }
  | { ok: false; reason: "conflict"; otherIds: string[] };

/**
 * Whether `combo` may be bound to `id` given the current bindings of every rebindable command.
 * Duplicates are detected with annotateShortcutConflicts; the change is refused, never swapped.
 */
export function checkRebind(
  id: string,
  combo: string,
  entries: ReadonlyArray<{ id: string; shortcut: string | null }>,
): RebindCheck {
  const kind = reservedKind(combo);
  // Bare P is reserved for the Pen command itself: it may go back to it, nothing else may take it.
  if (kind && !(kind === "pen" && id === "pen")) return { ok: false, reason: "reserved", kind };
  const candidate = entries.map((entry) => ({
    id: entry.id,
    shortcut: entry.id === id ? combo : entry.shortcut,
    available: true,
  }));
  const annotated = annotateShortcutConflicts(candidate);
  if (annotated.find((entry) => entry.id === id)?.shortcutConflict) {
    return {
      ok: false,
      reason: "conflict",
      otherIds: annotated.filter((entry) => entry.id !== id && entry.shortcut === combo).map((entry) => entry.id),
    };
  }
  return { ok: true };
}

export function buildEditorCommands(
  ctx: EditorCommandContext,
  actions: EditorCommandActions,
  keymap: KeymapPreference = DEFAULT_KEYMAP,
): EditorCommand[] {
  const built: Array<Omit<EditorCommand, "shortcutConflict">> = SEEDS.filter(
    (seed) => seed.requires === undefined || actions[seed.requires] !== undefined,
  ).map((seed) => {
    const reasonKey = seed.unavailable(ctx);
    const unavailableReason = reasonKey === null ? null : translate(getLocaleSnapshot(), reasonKey);
    return {
      id: seed.id,
      label: stripBindingHint(translate(getLocaleSnapshot(), seed.labelFor?.(ctx) ?? seed.label, seed.labelParams?.())),
      shortcut: seed.rebindable === false ? null : resolveBinding(seed.id, seed.shortcut, keymap),
      defaultShortcut: seed.shortcut,
      ...(seed.keyHint === undefined ? {} : { keyHint: seed.keyHint }),
      keywords: seed.keywords,
      available: unavailableReason === null,
      unavailableReason,
      repeatable: seed.repeatable === true,
      nudge: seed.nudge?.(),
      resize: seed.resize?.(),
      settled: seed.settled?.(ctx) === true,
      rebindable: seed.rebindable !== false,
      run: () => seed.run(actions),
    };
  });
  if (actions.surface) {
    const runSurface = actions.surface;
    for (const command of SURFACE_COMMANDS) {
      const reason = !ctx.canEdit ? translate(getLocaleSnapshot(), EDITING) : (ctx.surfaceUnavailable?.[command.id] ?? null);
      built.push({
        id: command.id,
        label: translate(getLocaleSnapshot(), command.label),
        shortcut: null,
        defaultShortcut: null,
        keywords: command.keywords,
        available: reason === null,
        unavailableReason: reason,
        repeatable: false,
        rebindable: false,
        run: () => runSurface(command.id),
      });
    }
  }
  if (actions.openAiAssist) {
    const openAiAssist = actions.openAiAssist;
    // UX14: no default shortcut; a free combo can be chosen later through the keymap.
    const reason = ctx.canEdit ? null : translate(getLocaleSnapshot(), "command.unavailable.aiAssist");
    built.push({
      id: "ai-assist",
      label: translate(getLocaleSnapshot(), "command.aiAssist"),
      shortcut: null,
      defaultShortcut: null,
      keywords: "ai asystent assist model propozycja zmiana lokalny",
      available: reason === null,
      unavailableReason: reason,
      repeatable: false,
      rebindable: false,
      run: () => openAiAssist(),
    });
  }
  for (const command of LAYOUT_COMMANDS) {
    const run = actions[command.action];
    if (!run) continue;
    built.push({
      id: command.id,
      label: translate(getLocaleSnapshot(), command.label),
      shortcut: resolveBinding(command.id, command.shortcut, keymap),
      defaultShortcut: command.shortcut,
      keywords: command.keywords,
      available: true,
      unavailableReason: null,
      repeatable: false,
      rebindable: true,
      run: () => run(),
    });
  }
  return annotateShortcutConflicts(built);
}

/**
 * UX03: the registry commands that exist outside the editor. /projects has no document, so only
 * the commands that name their own action (`requires`) are built there; every editor command is
 * left out instead of being offered as a dead key.
 */
export function buildProjectsCommands(
  actions: { searchProjects: () => void },
  keymap: KeymapPreference = DEFAULT_KEYMAP,
): EditorCommand[] {
  const noop = () => undefined;
  const editorless: EditorCommandActions = {
    setTool: noop, undo: noop, redo: noop, save: noop, openHistory: noop, openPalette: noop,
    deleteSelection: noop, zoomIn: noop, zoomOut: noop, fitPage: noop, fitSelection: noop,
    focusLayers: noop, focusInspector: noop, searchProjects: actions.searchProjects,
  };
  const seedIds = new Set(SEEDS.filter((seed) => seed.requires !== undefined).map((seed) => seed.id));
  return buildEditorCommands(
    { canEdit: false, canUndo: false, canRedo: false, dirty: false, saving: false, selectionCount: 0, canvasReady: false, tool: "select" },
    editorless,
    keymap,
  ).filter((command) => seedIds.has(command.id));
}

const WINDOW_KEYWORDS = {
  import: "dodaj wstaw plik svg figma add insert file",
  assets: "dodaj wstaw obraz zdjęcie add insert image picture",
  icons: "dodaj wstaw ikona ikony symbol add insert icon",
  "rename-project": "nazwa projektu rename project title",
  "batch-rename": "nazwa warstwy rename layers",
  "find-replace": "szukaj tekst find replace text",
  "replace-color": "kolor barwa replace color colour everywhere",
  "design-system": "zmienna zmiennik sprawdź zgodność design system variable check link",
  "export-project": "zapisz plik kopia pobierz export download copy",
  "see-all-components": "komponenty pokaż wszystkie components show all",
  "duplicate-page": "powiel strona kopia duplicate page copy",
  "delete-pages": "strony kilka delete remove pages several",
  "move-to-page": "warstwy move layers to page",
  "page-settings": "strona opis adres wyszukiwarki page title description address search seo",
  "site-settings": "witryna adres ikona wyszukiwarki website site address icon favicon search seo domain",
  "arrange-width": "telefon tablet zakres arrange width phone tablet responsive",
} as const;

/** A command that only the palette has: it opens a window of the project menu and has no key of its own. */
export function windowCommand(id: keyof typeof WINDOW_KEYWORDS, label: string, run: () => void): EditorCommand {
  return {
    id, label, keywords: WINDOW_KEYWORDS[id], run, shortcut: null, defaultShortcut: null, available: true, unavailableReason: null,
    shortcutConflict: false, repeatable: false, rebindable: false,
  };
}

export function searchCommands(commands: readonly EditorCommand[], query: string): EditorCommand[] {
  const needle = normalizeQuery(query);
  if (!needle) return [...commands];
  return commands.filter((command) => {
    // "Ctrl+Shift+Z" and "⇧⌘Z" both find Redo: the order of the held keys differs.
    const shortcut = command.shortcut ? `${normalizeQuery(command.shortcut)} ${normalizeQuery(formatShortcut(command.shortcut, "MacIntel")!)}` : "";
    return (
      normalizeQuery(command.label).includes(needle) ||
      normalizeQuery(command.keywords).includes(needle) ||
      shortcut.includes(needle)
    );
  });
}

/** The commands that a search names: the one with exactly this name, else the few whose names begin with these letters. */
export function namedCommands(commands: readonly EditorCommand[], query: string): EditorCommand[] {
  const needle = normalizeQuery(query);
  if (!needle) return [];
  const names = commands.filter((command) => command.available).map((command) => ({ command, name: normalizeQuery(command.label.replace(/\s*\([^()]*\)$/, "")) }));
  const same = names.filter(({ name }) => name === needle);
  return (same.length > 0 ? same : names.filter(({ name }) => name.startsWith(needle)).slice(0, 3)).map(({ command }) => command);
}

export function matchEditorShortcut(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** Physical key; Alt changes `key` on some layouts (macOS), so UX04 digit shortcuts read this. */
  code?: string;
}): string | null {
  if (!(event.ctrlKey || event.metaKey)) return null;
  const key = event.key.toLowerCase();
  if (event.altKey) {
    if (event.shiftKey) return null;
    if (event.code === "Digit1" || key === "1") return "Mod+Alt+1";
    if (event.code === "Digit2" || key === "2") return "Mod+Alt+2";
    if (key === "c") return "Mod+Alt+C";
    if (key === "v") return "Mod+Alt+V";
    return null;
  }
  if (event.shiftKey) {
    if (key === "z") return "Mod+Shift+Z";
    if (key === "v") return "Mod+Shift+V";
    if (key === "g") return "Mod+Shift+G";
    if (key === "c") return "Mod+Shift+C";
    return null;
  }
  if (key === "\\" || event.code === "Backslash") return "Mod+\\";
  if (key === "z") return "Mod+Z";
  if (key === "y") return "Mod+Y";
  if (key === "k") return "Mod+K";
  if (key === "s") return "Mod+S";
  if (key === "c") return "Mod+C";
  if (key === "v") return "Mod+V";
  if (key === "g") return "Mod+G";
  return null;
}

export function commandForShortcut(
  commands: readonly EditorCommand[],
  shortcut: string,
): EditorCommand | "conflict" | null {
  if (shortcut === "Mod+Y") {
    return commands.find((command) => command.id === "redo") ?? null;
  }
  const available = commands.filter(
    (command) => command.shortcut === shortcut && command.available && !command.shortcutConflict,
  );
  if (available.length > 1) return "conflict";
  if (available.length === 1) return available[0] ?? null;
  if (commands.some((command) => command.shortcut === shortcut && command.shortcutConflict)) return "conflict";
  return commands.find((command) => command.shortcut === shortcut) ?? null;
}

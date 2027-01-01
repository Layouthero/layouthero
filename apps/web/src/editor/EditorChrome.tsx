import * as React from "react";
import { createPortal, flushSync } from "react-dom";
import { Command, Clock, Redo2, Undo2 } from "lucide-react";
import type { CanvasActions } from "../canvas/CanvasViewport.tsx";
import type { CanvasTool } from "../canvas/types.ts";
import { Button } from "../components/Button.tsx";
import { ariaShortcut, buildEditorCommands, formatShortcut, type EditorCommand, type EditorCommandContext } from "./commands.ts";
import { createKeyDispatcher, type KeyDispatcher } from "./keyDispatch.ts";
import { useKeymap } from "../preferences.ts";
import { JoinPathsDialog } from "../canvas/JoinPathsDialog.tsx";
import { OutlineAskDialog } from "../canvas/OutlineAskDialog.tsx";
import { CanvasMenu, type OpenCanvasMenu } from "./CanvasMenu.tsx";
import { CommandPalette } from "./CommandPalette.tsx";
import { HistoryDialog } from "./HistoryDialog.tsx";
import { Notice } from "../components/Notice.tsx";
import type { ApplyResult, CommandResult, Document, PreviewResult } from "@layouthero/core";
import type { CanvasBatch } from "../canvas/types.ts";
import type { EditorSession } from "./useEditorSession.ts";
import type { ClipboardCommandActions } from "./useClipboard.tsx";
import type { SelectionSurfaceController } from "../canvas/useSelectionSurface.ts";
import type { SmartSelection } from "../canvas/useSmartSelection.ts";
import { useI18n } from "../i18n/index.ts";

export interface EditorChromeProps {
  /** Null: viewport without a project session (no undo/save/history). Keys still use the registry. */
  editor: EditorSession | null;
  canEdit: boolean;
  selectionCount: number;
  canvasReady: boolean;
  tool: CanvasTool;
  onTool: (tool: CanvasTool) => void;
  canvasActions: React.RefObject<CanvasActions | null>;
  /** While the components view is open, canvas keys must not reach layers a person cannot see. */
  viewOpenRef?: React.RefObject<boolean>;
  onOpenCopyProject?: (projectId: string, pageId: string) => void;
  clipboard?: ClipboardCommandActions;
  onFocusLayers?: () => void;
  /** Opens the number, text and on/off tokens of the library. */
  onTokenValues?: (() => void) | undefined;
  onSaveAsStyle?: () => void;
  onResetToTextStyle?: () => void;
  onFocusInspector?: () => void;
  /** V5-F11: opens "In the selection" of the inspector. */
  onSelectionValues?: (() => void) | undefined;
  /** V5-F11: the commands that choose other layers from the chosen ones. */
  smartSelection?: SmartSelection;
  /** V5-F11: "Show only selection", and whether it is on. */
  showOnly?: { on: boolean; toggle: () => void };
  /** ED28/ED29 mask and boolean actions on the selection. */
  surfaceActions?: SelectionSurfaceController;
  /** UX05: whether a selected layer is a group (enables Ungroup). */
  selectionHasGroup?: boolean;
  /** Whether hiding or locking the selection would show or unlock it. */
  selectionFlags?: { hidden: boolean; locked: boolean };
  selectionIsInstance?: boolean;
  selectionIsText?: boolean;
  selectionIsLocked?: boolean;
  selectionInsideInstance?: boolean;
  /** Puts the one selected layer into the library as a component. */
  onCreateComponent?: () => void;
  /** V5-F14: the selection as a picture. */
  onCopyPng?: () => void;
  onCopySvg?: () => void;
  onExportPicture?: () => void;
  /** V5-F14: an export area around the selection. */
  onAreaFromSelection?: (() => void) | undefined;
  componentSource?: EditorCommandContext["componentSource"];
  onUpdateComponent?: (() => void) | undefined;
  onEditComponent?: (() => void) | undefined;
  /** For the pictures of the history. */
  pageId?: string | null;
  assetUrls?: Readonly<Record<string, string>>;
  /** UX04 panel layout commands (palette + Mod+\\, Mod+Alt+1/2). */
  layoutActions?: {
    toggleLeftPanel: () => void;
    toggleRightPanel: () => void;
    toggleFocus: () => void;
    resetLayout: () => void;
  };
  /** UX14: open or close the AI assist dock (registry command; no default shortcut). */
  onToggleAiAssist?: () => void;
  /**
   * Forma stage 5: when set, undo/redo/history/palette render as icon buttons (accessible name kept as
   * visually hidden text) into this element (the tool pill). `null` while the slot is not mounted yet.
   * Undefined keeps the stand-alone text buttons.
   */
  toolbarTarget?: HTMLElement | null;
  /** P2-B-02: holds the function that opens the menu of the canvas at a point of the screen. */
  canvasMenu?: React.RefObject<OpenCanvasMenu | null>;
  /** Detaching instances from the canvas menu (0.3.6); omitted, the menu has no detach items. */
  detach?: {
    document: Document;
    pageId: string;
    selection: readonly string[];
    onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
    onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
    onStatus?: (message: string, level?: "info" | "error") => void;
  };
  /** Windows of the project menu, for the palette. */
  windowCommands?: readonly EditorCommand[];
  /** Open the list of components to insert; omit to leave the command out. */
  onInsertComponent?: (() => void) | undefined;
  /** The components the palette finds by the words typed into it. */
  findComponents?: ((query: string) => readonly EditorCommand[]) | undefined;
  /** Filled with the way to open the history, for the project menu. */
  openHistoryRef?: React.Ref<() => void>;
  /** The same for the list of commands. */
  openPaletteRef?: React.Ref<() => void>;
  /** A phone in the hand has one row for the tools: undo and redo stay there, the two windows are in its menu. */
  shortToolbar?: boolean;
}

function focusLayers() {
  const tree = document.querySelector<HTMLElement>('aside[data-panel="layers"] [role="tree"]');
  const panel = document.querySelector<HTMLElement>('aside[data-panel="layers"]');
  (tree ?? panel)?.focus();
}

function focusInspector() {
  const panel = document.querySelector<HTMLElement>('aside[data-panel="inspector"]');
  const field = panel?.querySelector<HTMLElement>("textarea, input, button");
  (field ?? panel)?.focus();
}

export const EditorChrome: React.FC<EditorChromeProps> = ({
  editor,
  canEdit,
  selectionCount,
  canvasReady,
  tool,
  onTool,
  canvasActions,
  viewOpenRef,
  onOpenCopyProject,
  clipboard,
  onFocusLayers,
  onTokenValues,
  onSaveAsStyle,
  onResetToTextStyle,
  onFocusInspector,
  onSelectionValues,
  smartSelection,
  showOnly,
  surfaceActions,
  selectionHasGroup,
  selectionFlags,
  selectionIsInstance,
  selectionIsText,
  selectionIsLocked,
  selectionInsideInstance,
  onCreateComponent,
  onCopyPng,
  onCopySvg,
  onExportPicture,
  onAreaFromSelection,
  componentSource,
  onUpdateComponent,
  onEditComponent,
  pageId,
  detach,
  assetUrls,
  layoutActions,
  onToggleAiAssist,
  toolbarTarget,
  canvasMenu,
  windowCommands,
  onInsertComponent,
  findComponents,
  openHistoryRef,
  openPaletteRef,
  shortToolbar = false,
}) => {
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const { t } = useI18n();
  const keymap = useKeymap();
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const editorRef = React.useRef(editor);
  const suspendedRef = React.useRef(false);
  const commandsRef = React.useRef<EditorCommand[]>([]);
  editorRef.current = editor;
  React.useImperativeHandle(openHistoryRef, () => () => setHistoryOpen(true), []);
  React.useImperativeHandle(openPaletteRef, () => () => setPaletteOpen(true), []);
  suspendedRef.current = paletteOpen || historyOpen;
  const opacityRef = React.useRef(false);
  opacityRef.current = canEdit && canvasReady && selectionCount > 0;

  const commands = buildEditorCommands(
    {
      canEdit,
      canUndo: editor?.canUndo === true,
      canRedo: editor?.canRedo === true,
      dirty: editor?.storage?.dirty === true,
      saving: editor?.storage?.status === "saving",
      fileConnected: editor?.diskState !== undefined && editor.diskState.kind !== "unsupported" && editor.diskState.kind !== "unconnected",
      selectionCount,
      canvasReady,
      tool,
      surfaceUnavailable: surfaceActions?.unavailable,
      selectionHasGroup,
      selectionFlags,
      selectionIsInstance,
      selectionIsText,
      selectionIsLocked,
      selectionInsideInstance,
      componentSource,
      showingOnly: showOnly?.on,
      // Asked only while the list is open: it reads every chosen layer.
      selectionUnavailable: paletteOpen ? smartSelection?.unavailable() : undefined,
    },
    {
      setTool: onTool,
      insertShape: (kind) => canvasActions.current?.insertShape(kind),
      undo: () => editor?.undo(),
      redo: () => editor?.redo(),
      save: () => editor?.save(),
      // Without the browser's file interface there is nothing to open in place: the command is not offered.
      ...(editor?.diskState !== undefined && editor.diskState.kind !== "unsupported" ? { openFile: () => editor.openFile() } : {}),
      saveAs: () => editor?.saveAs(),
      openHistory: () => {
        setPaletteOpen(false);
        setHistoryOpen(true);
      },
      openPalette: () => setPaletteOpen(true),
      deleteSelection: () => canvasActions.current?.deleteSelection(),
      zoomIn: () => canvasActions.current?.zoomIn(),
      zoomOut: () => canvasActions.current?.zoomOut(),
      fitPage: () => canvasActions.current?.fitPage(),
      fitSelection: () => canvasActions.current?.fitSelection(),
      duplicate: () => canvasActions.current?.duplicate(),
      nudge: (dx, dy) => canvasActions.current?.nudge(dx, dy),
      resize: (dw, dh) => canvasActions.current?.resize(dw, dh),
      toggleOutline: () => canvasActions.current?.toggleOutline(),
      toggleGrids: () => canvasActions.current?.toggleGrids(),
      toggleGuides: () => canvasActions.current?.toggleGuides(),
      togglePixelSnap: () => canvasActions.current?.togglePixelSnap(),
      setPreviewWidth: (width) => canvasActions.current?.setPreviewWidth(width),
      focusLayers: onFocusLayers ?? focusLayers,
      ...(onTokenValues ? { openTokenValues: onTokenValues } : {}),
      ...(onSaveAsStyle ? { saveAsStyle: onSaveAsStyle } : {}),
      ...(onResetToTextStyle ? { resetToTextStyle: onResetToTextStyle } : {}),
      focusInspector: onFocusInspector ?? focusInspector,
      ...(onSelectionValues ? { openSelectionValues: onSelectionValues } : {}),
      copy: clipboard?.copy,
      cut: clipboard?.cut,
      selectAll: () => canvasActions.current?.selectAll(),
      paste: clipboard?.paste,
      pasteInPlace: clipboard?.pasteInPlace,
      pasteReplace: clipboard?.pasteReplace,
      copyStyle: clipboard?.copyStyle,
      pasteStyle: clipboard?.pasteStyle,
      pasteStyleParts: clipboard?.pasteStyleParts,
      swapPaint: () => canvasActions.current?.swapPaint(),
      arrange: (action) => void canvasActions.current?.arrange(action),
      fitFill: (how) => canvasActions.current?.fitFill(how),
      arrangeByLinks: () => canvasActions.current?.arrangeByLinks(),
      group: () => canvasActions.current?.groupSelection(),
      ungroup: () => canvasActions.current?.ungroupSelection(),
      stack: (move) => canvasActions.current?.stackSelection(move),
      frameSelection: () => canvasActions.current?.frameSelection(),
      autoLayout: () => canvasActions.current?.autoLayoutSelection(),
      createComponent: onCreateComponent,
      insertComponent: onInsertComponent,
      copyPng: onCopyPng,
      copySvg: onCopySvg,
      exportPicture: onExportPicture,
      areaFromSelection: onAreaFromSelection,
      updateComponent: onUpdateComponent,
      editComponent: onEditComponent,
      toggleFlag: (field) => canvasActions.current?.toggleFlag(field),
      zoomToActualSize: () => canvasActions.current?.zoomToActualSize(),
      zoomTo: (zoom) => canvasActions.current?.zoomTo(zoom),
      openZoomValue: () => canvasActions.current?.openZoomValue(),
      showFrame: (step) => canvasActions.current?.showFrame(step),
      surface: surfaceActions?.run,
      select: smartSelection?.run,
      showOnly: showOnly?.toggle,
      toggleLeftPanel: layoutActions?.toggleLeftPanel,
      toggleRightPanel: layoutActions?.toggleRightPanel,
      toggleFocus: layoutActions?.toggleFocus,
      resetLayout: layoutActions?.resetLayout,
      openAiAssist: onToggleAiAssist,
    },
    keymap,
  );
  commandsRef.current = commands;
  const allCommands = [...commands, ...(windowCommands ?? []), ...(paletteOpen ? (smartSelection?.choices() ?? []) : [])];

  const dispatcherRef = React.useRef<KeyDispatcher | null>(null);
  if (dispatcherRef.current === null) {
    dispatcherRef.current = createKeyDispatcher({
      getCommands: () => commandsRef.current,
      // Drawn before the next command reads the document: a waiting step is applied just before another key runs.
      applyNudge: (dx, dy) => flushSync(() => canvasActions.current?.nudge(dx, dy, true)),
      applyResize: (dw, dh) => flushSync(() => canvasActions.current?.resize(dw, dh, true)),
      typeDigit: (digit, repeat) => {
        if (!opacityRef.current) return false;
        // A held key types its digit once.
        return repeat || (canvasActions.current?.typeOpacity(digit, () => editorRef.current?.undo()) ?? false);
      },
      notify: (message) => editorRef.current?.notify(message),
      isSuspended: () => suspendedRef.current,
      viewOpen: () => viewOpenRef?.current ?? false,
    });
  }

  React.useEffect(() => {
    const dispatcher = dispatcherRef.current!;
    const onKey = (event: KeyboardEvent) => {
      dispatcher.onKeyDown(event);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", dispatcher.onKeyUp);
    // A press may choose other layers: what still waits of a held key goes to the ones chosen until now.
    window.addEventListener("pointerdown", dispatcher.flush, true);
    window.addEventListener("blur", dispatcher.flush);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", dispatcher.onKeyUp);
      window.removeEventListener("pointerdown", dispatcher.flush, true);
      window.removeEventListener("blur", dispatcher.flush);
    };
  }, []);

  const bindingOf = (id: string) => commands.find((command) => command.id === id)?.shortcut ?? null;

  const undoBinding = formatShortcut(bindingOf("undo"));
  const redoBinding = formatShortcut(bindingOf("redo"));
  const paletteBinding = formatShortcut(bindingOf("palette"));

  const pill = toolbarTarget !== undefined;
  const label = (text: string, icon: React.ReactNode) =>
    pill ? (
      <>
        {icon}
        <span className="lh-sr-only">{text}</span>
      </>
    ) : (
      text
    );
  const iconProps = { size: 16, "aria-hidden": true } as const;
  const toolbarButtons = editor ? (
    <>
      <Button
        type="button"
        variant="ghost"
        size="compact"
        className={pill ? "lh-tool" : undefined}
        disabled={!editor.canUndo}
        title={editor.canUndo ? (undoBinding ?? "") : t("command.unavailable.undoEmpty")}
        aria-keyshortcuts={ariaShortcut(bindingOf("undo"))}
        onClick={() => editor.undo()}
      >
        {label(t("command.undo"), <Undo2 {...iconProps} />)}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="compact"
        className={pill ? "lh-tool" : undefined}
        disabled={!editor.canRedo}
        title={editor.canRedo ? (redoBinding ?? "") : t("command.unavailable.redoEmpty")}
        aria-keyshortcuts={ariaShortcut(bindingOf("redo"))}
        onClick={() => editor.redo()}
      >
        {label(t("command.redo"), <Redo2 {...iconProps} />)}
      </Button>
      {shortToolbar ? null : (
        <>
          <Button
            type="button"
            variant="ghost"
            size="compact"
            className={pill ? "lh-tool" : undefined}
            title={pill ? t("command.history") : undefined}
            onClick={() => setHistoryOpen(true)}
          >
            {label(t("command.history"), <Clock {...iconProps} />)}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="compact"
            className={pill ? "lh-tool" : undefined}
            aria-keyshortcuts={ariaShortcut(bindingOf("palette"))}
            title={paletteBinding ?? (pill ? t("command.palette") : undefined)}
            onClick={() => setPaletteOpen(true)}
          >
            {label(t("command.palette"), <Command {...iconProps} />)}
          </Button>
        </>
      )}
    </>
  ) : null;

  return (
    <>
      {pill ? (toolbarTarget ? createPortal(toolbarButtons, toolbarTarget) : null) : toolbarButtons}
      {editor?.conflict && !paletteOpen && !historyOpen ? (
        <p className="lh-projects-banner lh-editor-alert" role="alert">{editor.conflict}</p>
      ) : null}
      {surfaceActions?.result && !paletteOpen && !historyOpen ? (
        <Notice key={`${surfaceActions.result.ok}:${surfaceActions.result.message}`} level={surfaceActions.result.ok ? "done" : "error"} onClose={surfaceActions.dismiss}>{surfaceActions.result.message}</Notice>
      ) : null}
      {editor?.notice && !paletteOpen && !historyOpen ? (
        <Notice key={`${editor.noticeLevel}:${editor.notice}`} level={editor.noticeLevel} onClose={editor.dismissNotice} action={editor.noticeAction}>{editor.notice}</Notice>
      ) : null}
      {surfaceActions?.asked ? <JoinPathsDialog losses={surfaceActions.asked.losses} onClose={surfaceActions.asked.cancel} onConfirm={surfaceActions.asked.confirm} /> : null}
      {surfaceActions?.askedOutline ? <OutlineAskDialog kind={surfaceActions.askedOutline.kind} lines={surfaceActions.askedOutline.lines} extra={surfaceActions.askedOutline.extra} privateCount={surfaceActions.askedOutline.privateCount} onClose={surfaceActions.askedOutline.cancel} onConfirm={surfaceActions.askedOutline.confirm} /> : null}
      {canvasMenu ? <CanvasMenu opener={canvasMenu} commands={allCommands} selected={selectionCount} selectionMenu={smartSelection?.menu} replaceLabel={clipboard?.replaceLabel} detach={detach} focusCanvas={() => canvasActions.current?.focus()} /> : null}
      <CommandPalette open={paletteOpen} commands={allCommands} selected={selectionCount} findComponents={findComponents} onClose={() => setPaletteOpen(false)} />
      {editor ? (
        <HistoryDialog
          open={historyOpen}
          editor={editor}
          onClose={() => setHistoryOpen(false)}
          onOpenCopyProject={onOpenCopyProject}
          pageId={pageId}
          assetUrls={assetUrls}
        />
      ) : null}
    </>
  );
};

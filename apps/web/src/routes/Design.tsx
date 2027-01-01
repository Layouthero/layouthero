import { shownDocument } from "../canvas/boundValues.ts";
import { useToolsRoom } from "../canvas/useToolsRoom.ts";
import { useStateOf } from "../components/useStateOf.ts";
import { withHandDetach } from "../canvas/handDetach.ts";
import { withOwnSize } from "../canvas/ownSizeByHand.ts";
import { withReleasedPercents } from "../canvas/percentByHand.ts";
import { useRangeKeeper } from "../canvas/useRangeKeeper.ts";
import * as React from "react";
import { assetDataUrl } from "../canvas/assetLayers.ts";
import { primeProjectFontMetrics } from "../canvas/textParagraphCommand.ts";
import { layerKindText } from "../i18n/layerKind.ts";
import { createPortal } from "react-dom";
import { ArrowUpRight, Circle, Columns3, Command, Crop, Ellipsis, Eye, Frame, Hand, Layers, LibraryBig, Monitor, MonitorSmartphone, MousePointer2, PanelLeftOpen, PanelRightOpen, PenTool, Pentagon, Pencil, SlidersHorizontal, Slash, Smartphone, Sparkles, Square, SquarePlus, Star, Type, ZoomIn } from "lucide-react";
import { getLocaleSnapshot, translateCount, translateNow, useI18n } from "../i18n/index.ts";
import { linksRemovedBy } from "../canvas/removedLinks.ts";
import { commandErrorText, localizeCommandResult } from "../i18n/commandErrors.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { withHiddenCopies,
  effectiveArtworkTheme,
  type ApplyResult,
  type CommandResult,
  type Document,
  type Rgba,
  type Node,
  type PreviewResult,
  createId,
  MAX_COORDINATE,
  parseId,
  sanitizeSvg,
  svgImportRejection,
  sha256Hex,
  validateImage,
  unpackArchiveBytes,
  validateStrict,
  componentsInUse,
  findComponents,
  componentSource,
  type Component,
  iconLayer,
  createExportAreaCommand,
  nextExportAreaName,
  STYLE_KINDS,
} from "@layouthero/core";
import { Button } from "../components/Button";
import { ColourSourceContext } from "../components/ColourField.tsx";
import { LiveEditContext, type LiveEdit } from "../components/liveEdit.ts";
import { LiveRevisionContext } from "../components/saidAt.ts";
import { GradientEditContext, type GradientTarget } from "../canvas/gradientTarget.ts";
import { createLivePicture, LivePictureContext } from "../canvas/livePicture.ts";
import { Drawer } from "../components/Drawer";
import { Menu, type MenuItem } from "../components/Menu.tsx";
import { useMediaQuery } from "../components/useMediaQuery.ts";
import { HeaderSlotsContext, StatusBarSlotContext } from "../components/shellSlots.ts";
import { appItems, ExportMenu, HEADER_BAR_QUERY, ProjectNameMenu } from "../components/StageProjectBar.tsx";
import { downloadProjectFile } from "../export/projectFile.ts";
import { DiskFileStatus } from "../components/DiskFileStatus.tsx";
import { diskFilesSupported } from "../storage/diskFile.ts";
import { PanelResizer } from "../components/PanelResizer";
import {
  DEFAULT_LAYOUT,
  PANEL_LIMITS,
  getLayoutSnapshot as getLayoutSnapshotForActions,
  clampPanelWidth,
  resetLayout,
  updateLayout,
  useLayoutPreferences,
} from "../layoutPreferences.ts";
import { ImportWizard } from "../components/ImportWizard";
import { readImportFile, type ImportDiagnostic, type ImportFileKind } from "../components/importFile.ts";
import { AssetPanel, type Asset } from "../components/AssetPanel";
import { useProjectFonts } from "../components/useProjectFonts.tsx";
import { ProjectFontsContext, ReplaceFontsContext } from "../canvas/projectFontsContext.ts";
import { SymbolPickerContext } from "../canvas/symbolPickerContext.ts";
import { useSymbolPicker } from "../canvas/useSymbolPicker.tsx";
import { FONT_FILE_NAME, type PreparedFont } from "../canvas/projectFontFile.ts";
import { keepFontFile } from "@layouthero/renderer";
import { assetUsages } from "../components/assetUsages.ts";
import { insideBox, layerNameOf, layersOfSvg, placedSize } from "../components/svgImport.ts";
import { CanvasLoadingNote } from "../canvas/CanvasLoading.tsx";
import { CanvasViewport, type CanvasActions } from "../canvas/CanvasViewport.tsx";
import { ComponentSourceContext, useComponentSource } from "../canvas/ComponentSource.tsx";
import type { InsertOnCanvas } from "../canvas/newLayer.ts";
import type { TextDraft } from "../canvas/newText.ts";
import { previewDocument } from "../canvas/previewDocument.ts";
import { LayerTree } from "../canvas/LayerTree.tsx";
import { ComponentsView } from "../canvas/ComponentsView.tsx";
import { LibraryPanel } from "../canvas/LibraryPanel.tsx";
import { IconSwapContext, useIconLibrary } from "../canvas/iconLibrary.ts";
import { CodeEditContext, keptFrame } from "../canvas/codeEdit/context.ts";
import { LibraryInPlace } from "../canvas/LibraryAside.tsx";
import { SlicePanel } from "../canvas/slice/SlicePanel.tsx";
import { boxAround } from "../canvas/slice/areaRect.ts";
import { SelectionValuesRequestContext } from "../canvas/SelectionValuesSection.tsx";
import { PageOutline } from "../canvas/PageOutline.tsx";
import { InspectorPanel } from "../canvas/InspectorPanel.tsx";
import { SelectedLayerBar } from "../canvas/SelectedLayerBar.tsx";
import { EditAuditPanel } from "../editor/EditAuditPanel.tsx";
import { useEditAudit } from "../editor/useEditAudit.ts";
import { WidthViews } from "../canvas/WidthViews.tsx";
import { ArrangeWidthDialog } from "../canvas/ArrangeWidthDialog.tsx";
import { SYNC_WIDTHS, screenRootId, widthForRange } from "../canvas/widthViews.ts";
import { BatchRenameDialog } from "../canvas/BatchRenameDialog.tsx";
import { ReplaceColorDialog } from "../canvas/ReplaceColorDialog.tsx";
import { DesignSystemDialog } from "../canvas/DesignSystemDialog.tsx";
import { FindReplaceDialog } from "../canvas/FindReplaceDialog.tsx";
import { MoveToPageDialog } from "../editor/PageDialogs.tsx";
import { setArtworkThemeCommand } from "../canvas/tokenCommand.ts";
import { withFittedGroups } from "../canvas/groupFit.ts";
import { updateNodeCommand } from "../canvas/nodeCommand.ts";
import { createFrameCommand, nextFrameName } from "../canvas/frameCommand.ts";
import { newFrameGrids } from "../canvas/viewPreferences.ts";
import type { GuideRef } from "../canvas/guideEdit.ts";
import type { RendererDiagnostic } from "@layouthero/renderer";
import type { Camera, CanvasBatch, CanvasTool, SceneBox } from "../canvas/types.ts";
import type { RustRenderer } from "@layouthero/renderer";
import { EditorChrome } from "../editor/EditorChrome.tsx";
import { copyPicture, copySvg } from "../export/copyPicture.ts";
import { PictureExportDialog } from "../export/PictureExportDialog.tsx";
import { pictureAssets as picturedFiles } from "../export/pictureAssets.ts";
import { windowCommand, defaultShortcutFor, formatShortcut, labelWithBinding, type EditorCommand } from "../editor/commands.ts";
import { useViewMenu, ViewSwitch } from "../editor/ViewMenu.tsx";
import { usePanelNames } from "../editor/usePanelNames.ts";
import { resolveBinding } from "../editor/keymap.ts";
import { useKeymap } from "../preferences.ts";
import { ViewErrorBoundary, ViewFaultProbe } from "../components/ViewErrorBoundary";
import { hasAnySafeMode } from "../components/viewSafeMode.ts";
import type { OpenCanvasMenu } from "../editor/CanvasMenu.tsx";
import { CommandIcon } from "../editor/commandIcons.tsx";
import { useEditorClipboard } from "../editor/useClipboard.tsx";
import { CopyLookContext } from "../canvas/copyLook.ts";
import { createComponentFromNodeCommand, createInstanceCommand, newComponentName, setInstanceOverrideCommand } from "../canvas/componentCommand.ts";
import { documentInUse, resetToTextStyle } from "@layouthero/core";
import { replaceWithComponentCommand } from "../canvas/replaceWithComponent.ts";
import type { DeleteComponentResult } from "../canvas/deleteComponent.ts";
import { InsertComponentDialog } from "../canvas/InsertComponentDialog.tsx";
import { SaveStyleDialog } from "../canvas/SaveStyleDialog.tsx";
import { styleFrom } from "../canvas/styleEdits.ts";
import { insideInstance } from "../canvas/insideInstance.ts";
import { COMPONENT_COMMAND } from "../editor/commandIcons.tsx";
import { useSelectionSurface } from "../canvas/useSelectionSurface.ts";
import { flagToggle } from "../canvas/changeable.ts";
import { shownPage } from "../canvas/drawnRange.ts";
import { useFocusView } from "../canvas/useFocusView.ts";
import { SmartSelectionContext, useSmartSelection } from "../canvas/useSmartSelection.ts";
import type { EditorSession } from "../editor/useEditorSession.ts";
import {
  StorageError,
  type LoadedAsset,
  type ProjectAssetDraft,
  type ProjectAssetList,
  type StorageResult,
  type StoredBriefRecord,
} from "../storage/index.ts";

import { AiAssistDock } from "../ai/AiAssistDock.tsx";
import { useAiDockOpen, useAiDockSession, type AiDockSession, type FitOperations } from "../ai/aiDockSession.ts";

const PANELS = {
  layers: { title: "design.panel.layersTitle", description: "design.panel.layersEmpty" },
  library: { title: "design.panel.libraryTitle", description: "design.panel.libraryEmpty" },
  inspector: { title: "design.panel.inspectorTitle", description: "design.panel.inspectorEmpty" },
} as const;

type Panel = keyof typeof PANELS;
type LeftTab = "layers" | "library";

// Loaded with the first "Edit code": the exporter and the reader of code are not needed before.
const CodeEditor = React.lazy(() => import("../canvas/codeEdit/CodeEditor.tsx").then((module) => ({ default: module.CodeEditor })));

const PHONE_BAR_QUERY = "(max-width: 700px)";
/** Buttons as large as a finger, in a row as narrow as this: a phone, and a tablet between its two panels. */
/** Under this width the header has no room for the file's line without taking the project's name. */
const FILE_LINE_QUERY = "(max-width: 1279px)";
const TOUCH_PHONE_QUERY = "(max-width: 600px) and (pointer: coarse)";
/** Where the canvas is narrow: the widths of the page and the zoom do not fit beside each other as rows of buttons,
 * and the tools for boxes share one button. */
const NARROW_CANVAS_QUERY = "(max-width: 600px), (min-width: 1000px) and (max-width: 1100px) and (pointer: coarse)";
const SMALL_DESKTOP_QUERY = "(min-width: 1000px) and (max-width: 1100px)";
type ToolKey = "command.select" | "command.frame" | "command.rect" | "command.ellipse" | "command.line" | "command.text" | "command.hand" | "command.pen" | "command.pencil" | "insert.title" | "command.slice" | "command.zoomTool";
/** The tools that draw one thing each; where the row is short they share one button. */
const BOX_TOOLS = [
  { id: "rect", key: "command.rect", Icon: Square },
  { id: "ellipse", key: "command.ellipse", Icon: Circle },
  { id: "line", key: "command.line", Icon: Slash },
] as const;
/** V5-F07: these share one button everywhere. */
const SHAPE_TOOLS = [
  { id: "arrow", key: "command.arrow", Icon: ArrowUpRight },
  { id: "polygon", key: "command.polygon", Icon: Pentagon },
  { id: "star", key: "command.star", Icon: Star },
] as const;
/** Buttons of their own wherever there is room; on a phone they are in the shared one. */
const LINE_TOOLS = [
  { id: "pen", key: "command.pen", Icon: PenTool },
  { id: "pencil", key: "command.pencil", Icon: Pencil },
  { id: "slice", key: "command.slice", Icon: Crop },
] as const;
/** Height of the canvas that the assistant of a narrow window leaves free, also under a notice: a layer with room around it. */
const CANVAS_IN_SIGHT = 104;
/** The least width of the column that the assistant takes from the inspector: its two pictures need it. */
const ASSISTANT_WIDTH = 360;

export interface DesignAssetPersistence {
  load: () => Promise<StorageResult<ProjectAssetList>>;
  save: (draft: ProjectAssetDraft) => Promise<StorageResult<LoadedAsset>>;
  remove: (sha256: string) => Promise<StorageResult<{ sha256: string }>>;
  /** D21: the project brief, packed into .lhproj next to the document. */
  loadBrief?: () => Promise<StorageResult<StoredBriefRecord | null>>;
}

export interface LhprojImportSummary {
  archiveBytes: Uint8Array;
  title: string;
  assetCount: number;
  document: Document;
}

export interface DesignProps {
  document?: Document;
  pageId?: string;
  initialSelection?: string[];
  /** Restored camera (UX02). Disables the automatic fit for this page. */
  initialCamera?: Camera;
  /** Navigation-only view state for the device preference record; never touches the document. */
  onCameraChange?: (camera: Camera) => void;
  /** Receives the shown camera (see CanvasViewport). */
  cameraRef?: React.MutableRefObject<Camera | null>;
  onSelectionChange?: (selection: readonly string[]) => void;
  onCommand?: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  /** The assistant of the project, held by the open project: it stays open and goes on with its request. */
  assistantSession?: AiDockSession;
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>;
  editor?: EditorSession;
  previewWidth?: number;
  assetPersistence?: DesignAssetPersistence;
  onImportLhproj?: (summary: LhprojImportSummary) => Promise<void> | void;
  onOpenCopyProject?: (projectId: string, pageId: string) => void;
  /** Leaves the editor for another view of the app; without it the project menu has no such entries. */
  onNavigate?: (path: string) => void;
  /** Opens a page of this project at a layer. */
  onOpenLayer?: (pageId: string, nodeId: string) => void;
  /** Opens the page where the files of the project are made; without it the export offers the project file only. */
  onDeliver?: (part: "files" | "images") => void;
  /** Opens "Site settings"; without it the project menu does not offer them. */
  onSiteSettings?: () => void;
  /** Asks for a new name of the project; without it the project menu does not offer one. */
  onRenameProject?: () => void;
  onDownloadRecovery?: () => Promise<boolean>;
  /**
   * Forma stage 5: the page list (PageBar) lives in the left panel. The host element is owned by the
   * route (the route renders PageBar into it with a portal) so the list survives the per-page remount of
   * Design: its notices, rename state and focus are kept. Design moves the host above the layer tree, or
   * into the Layers drawer while that is open below 1000px. Omitted when Design runs without a project.
   */
  pagesHost?: HTMLElement | null;
  /** Project actions of the bar. On a phone the save is an entry of its menu, so it comes as facts as well. */
  saveAction?: { button: React.ReactNode; disabled: boolean; run: () => void };
  previewButton?: React.ReactNode;
  /** Set by the route when a page action navigates: Design puts focus back on the active page row. */
  pagesFocusRequest?: React.MutableRefObject<boolean>;
  /** V5-F11: the page actions, which the route owns beside the page list; here they are commands. */
  pageActions?: { duplicate: () => void; deletePages: () => void; settings: () => void };
}

type FramePreset = "frame" | "mobile" | "desktop";
const FRAME_PRESET_SIZE: Record<FramePreset, { width: number; height: number }> = {
  frame: { width: 400, height: 300 },
  mobile: { width: 390, height: 844 },
  desktop: { width: 1440, height: 960 },
};

export const Design: React.FC<DesignProps> = ({
  document: storedDocument,
  pageId,
  initialSelection,
  initialCamera,
  onCameraChange,
  cameraRef,
  onSelectionChange,
  onCommand: onEdit,
  onPreview: onCheck,
  loadRenderer,
  editor,
  previewWidth = 1440,
  assetPersistence,
  onImportLhproj,
  onOpenCopyProject,
  onRenameProject,
  onNavigate,
  onOpenLayer,
  onDeliver,
  onSiteSettings,
  onDownloadRecovery,
  pagesHost,
  saveAction,
  previewButton,
  pagesFocusRequest,
  pageActions,
  assistantSession,
}) => {
  // Canvas and panels show, and build their edits from, the values that tokens give. What is stored
  // and saved stays `storedDocument`; the same object when no layer takes a value from a token.
  const document = React.useMemo(() => storedDocument && shownDocument(storedDocument), [storedDocument]);
  const [activePanel, setActivePanel] = React.useState<Panel | null>(null);
  // UX14: optional AI assist dock. Closed by default; purely view state.
  // E075: the frame whose code is being edited. The editor stays with it whatever is selected meanwhile.
  const [codeFrame, setCodeFrame] = React.useState<string | null>(() => storedDocument && pageId ? keptFrame(storedDocument, pageId) : null);
  const openCode = React.useCallback((frameId: string) => {
    setCodeFrame(frameId);
    setActivePanel(null);
  }, []);
  const ownAssistant = useAiDockSession(storedDocument?.manifest.project_id.value);
  const assistant = assistantSession ?? ownAssistant;
  const aiOpen = useAiDockOpen(assistant);
  const toggleAiAssist = React.useCallback(() => assistant.show(!assistant.snapshot().open), [assistant]);
  // The panel takes the focus with it: it goes back to the button that opens the panel, or to the design where there is none.
  const closeAiAssist = React.useCallback(() => {
    assistant.show(false);
    window.requestAnimationFrame(() => {
      const active = window.document.activeElement;
      if (active && active !== window.document.body) return;
      const button = window.document.querySelector<HTMLElement>(".lh-bar-assistant");
      if (button && button.getClientRects().length > 0) button.focus();
      else canvasActions.current?.focus();
    });
  }, [assistant]);
  const [safeMode, setSafeMode] = React.useState(() => hasAnySafeMode());
  const handleSafeMode = React.useCallback(() => setSafeMode(true), []);
  const handleExitSafeMode = React.useCallback(() => setSafeMode(hasAnySafeMode()), []);
  // V5-F08: the guide chosen on the canvas, shown in the inspector.
  const [guide, setGuide] = React.useState<GuideRef | null>(null);
  React.useEffect(() => setGuide(null), [pageId]);
  const [leftTab, setLeftTab] = React.useState<LeftTab>("layers");
  const [tool, setTool] = React.useState<CanvasTool>("select");
  /** V5-F14: the export area chosen with the slice tool; no other tool keeps one. */
  const [sliceArea, setSliceArea] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (tool !== "slice") setSliceArea(null);
  }, [tool]);
  const [selection, setSelection] = React.useState<string[]>(() => {
    if (!initialSelection || initialSelection.length === 0 || !document || !pageId) return [];
    const page = document.manifest.pages.find((entry) => entry.id.value === pageId);
    if (!page) return [];
    const known = new Set(page.nodes.map((node) => node.id.value));
    return initialSelection.filter((id) => known.has(id));
  });
  // V5-F08: the layer to align to is chosen among the layers selected now.
  const [alignTo, setAlignTo] = useStateOf<string | null>(selection.join(" "), null);
  const selectionObserver = React.useRef(onSelectionChange);
  selectionObserver.current = onSelectionChange;
  React.useEffect(() => {
    selectionObserver.current?.(selection);
  }, [selection]);
  const [importOpen, setImportOpen] = React.useState(false);
  const [assetPanelOpen, setAssetPanelOpen] = React.useState(false);
  const [renameOpen, setRenameOpen] = React.useState(false);
  const [findOpen, setFindOpen] = React.useState(false);
  const [wantedSection, setWantedSection] = React.useState<"values" | null>(null);
  /** V5-F14: the layers the export window is open for. */
  const [pictureLayers, setPictureLayers] = React.useState<string[] | null>(null);
  /** The window that changes one color everywhere; `color` null: the person chooses it there. */
  const [replaceColor, setReplaceColor] = React.useState<{ color: Rgba | null } | null>(null);
  /** The design-system window; `initialKey` opens it at one value from a finding. */
  const [designSystem, setDesignSystem] = React.useState<{ initialKey: string | null } | null>(null);
  const [moveIds, setMoveIds] = React.useState<readonly string[] | null>(null);
  const [previewWidthState, setPreviewWidthState] = React.useState(previewWidth);
  // M2-05: which width range is being edited and what is shown over the canvas. View state only.
  const [widthRangeId, setWidthRangeId] = React.useState<string | null>(null);
  const [widthView, setWidthView] = React.useState<"range" | "sync" | null>(null);
  const chooseWidthRange = React.useCallback((id: string | null) => {
    setWidthRangeId(id);
    setWidthView((view) => (id ? "range" : view === "range" ? null : view));
  }, []);
  React.useEffect(() => setWidthView(null), [pageId]);
  /** The boxes of the screen as the view of one range draws it. */
  const [rangeBoxes, setRangeBoxes] = React.useState<readonly SceneBox[] | null>(null);
  /** The window "Arrange a width"; `rangeId` null: the range is chosen in it. */
  const [arrange, setArrange] = React.useState<{ rangeId: string | null } | null>(null);
  React.useEffect(() => setArrange(null), [pageId]);
  const [assets, setAssets] = React.useState<Asset[]>([]);
  const [assetBytes, setAssetBytes] = React.useState<Record<string, Uint8Array>>({});
  // The trim of a text in a font of the project is counted from its file; read once, before any editor opens.
  React.useEffect(() => {
    for (const [sha256, bytes] of Object.entries(assetBytes)) primeProjectFontMetrics(sha256, bytes);
  }, [assetBytes]);
  const [assetsLoaded, setAssetsLoaded] = React.useState(assetPersistence === undefined);
  const [projectedNodes, setProjectedNodes] = React.useState<readonly SceneBox[] | null>(null);
  const [textDraft, setTextDraft] = React.useState<TextDraft | null>(null);
  const canvasActions = React.useRef<CanvasActions | null>(null);
  const openHistory = React.useRef<(() => void) | null>(null);
  const openPalette = React.useRef<(() => void) | null>(null);
  // Every edit made here keeps the groups as large as what lies in them.
  const fitGroups = React.useRef({ document, storedDocument, projectedNodes });
  fitGroups.current = { document, storedDocument, projectedNodes };
  /** What the last action said, with the revision it said it about: an undo or a later edit takes it out of the status bar. */
  const [canvasStatus, setCanvasStatus] = React.useState<{ text: string; revision: number } | null>(null);
  const liveRevision = React.useRef(0);
  React.useLayoutEffect(() => {
    liveRevision.current = storedDocument?.manifest.revision ?? 0;
  }, [storedDocument]);
  const sayStatus = React.useCallback((text: string) => setCanvasStatus({ text, revision: liveRevision.current }), []);
  const shownStatus = canvasStatus && (storedDocument?.manifest.revision ?? 0) <= canvasStatus.revision ? canvasStatus.text : "";
  /** True while a field shows an edit that is not let go yet: its commands are only drawn (see LiveEditContext). */
  const onlyShown = React.useRef(false);
  /** The files of the pictures, for the engine that keeps sizes at every width; filled where they are known. */
  const keeperUrls = React.useRef<Readonly<Record<string, string>>>({});
  const rangeKeeper = useRangeKeeper(loadRenderer, storedDocument, keeperUrls);
  const onCommand = React.useMemo(
    () =>
      onEdit &&
      ((batch: CanvasBatch): CommandResult<ApplyResult> => {
        const { document: before, storedDocument: stored, projectedNodes: nodes } = fitGroups.current;
        const fitted = before ? withFittedGroups(before, batch, nodes) : batch;
        const hand = stored ? withHandDetach(stored, fitted) : { batch: fitted, detached: [], styles: [] };
        const edit = stored ? { ...hand, batch: withOwnSize(stored, withReleasedPercents(stored, hand.batch)) } : hand;
        if (!onlyShown.current) {
          // Deleting a layer removes the prototype links that start or end there; say how many.
          const deletedIds = edit.batch.operations.filter((op) => op.kind === "DeleteNode").map((op) => op.id.value);
          const byName = new Set(edit.batch.operations.flatMap((op) => (op.kind === "DeletePrototypeLink" ? [op.id.value] : [])));
          const unlinked = deletedIds.length > 0 && before
            ? linksRemovedBy(before, before.manifest.pages.find((p) => deletedIds.some((id) => p.nodes.some((n) => n.id.value === id)))?.id.value ?? "", deletedIds, byName)
            : null;
          const refused = stored ? rangeKeeper.refusal(stored, edit.batch.operations) : null;
          const result = refused ? { ok: false as const, error: refused } : onEdit(stored ? rangeKeeper.keep(stored, edit.batch, nodes) : edit.batch);
          if (result.ok) liveRevision.current = result.value.revision;
          if (result.ok && unlinked) {
            const source = unlinked.firstSourceId;
            notifyAsset.current?.(translateCount(getLocaleSnapshot(), "links.removed", unlinked.count), "info", source === null ? undefined : {
              label: translateNow("links.removed.show"),
              onAction: () => setSelection([source]),
            });
            return result;
          }
          const said = [
            edit.detached.length > 0 ? translateNow("editor.detachedTokens", { names: edit.detached.join(", ") }) : "",
            edit.styles.length > 0 ? translateNow("editor.detachedStyles", { names: edit.styles.join(", ") }) : "",
          ].filter(Boolean);
          if (result.ok && said.length > 0) notifyAsset.current?.(said.join(" "), "info");
          return result;
        }
        const { revision } = before!.manifest;
        canvasActions.current?.live(edit.batch.operations);
        return { ok: true, value: { revision, changed_ids: [], undo_ref: null } };
      }),
    [onEdit, rangeKeeper],
  );
  /** What a proposal becomes here, for its pictures and for Apply alike. The boxes on the canvas are of the document as it is now. */
  const fitProposal = React.useCallback<FitOperations>((base, operations) => {
    const { storedDocument: stored, projectedNodes: nodes } = fitGroups.current;
    const drawn = base === stored ? nodes : null;
    const fitted = withFittedGroups(base, { expected_revision: base.manifest.revision, operations: [...operations] }, drawn).operations;
    return rangeKeeper.keepProposal(base, fitted, drawn);
  }, [rangeKeeper]);
  /** A batch that is written as it stands, unless it waits for the engine that keeps sizes at every width. */
  const onApply = React.useMemo(
    () =>
      onEdit &&
      ((batch: CanvasBatch): CommandResult<ApplyResult> => {
        const { storedDocument: stored } = fitGroups.current;
        const refused = stored ? rangeKeeper.refusal(stored, batch.operations) : null;
        return refused ? { ok: false, error: refused } : onEdit(batch);
      }),
    [onEdit, rangeKeeper],
  );
  const onProposal = React.useMemo(
    () =>
      onApply &&
      ((batch: CanvasBatch): CommandResult<ApplyResult> => {
        const { storedDocument: stored } = fitGroups.current;
        return onApply(stored ? { ...batch, operations: [...fitProposal(stored, batch.operations)] } : batch);
      }),
    [fitProposal, onApply],
  );
  const onPreview = React.useMemo(
    () =>
      onCheck &&
      ((batch: CanvasBatch): CommandResult<PreviewResult> => {
        const stored = fitGroups.current.storedDocument;
        if (!onlyShown.current) return onCheck(stored ? withOwnSize(stored, withReleasedPercents(stored, withHandDetach(stored, batch).batch)) : batch);
        const revision = batch.expected_revision;
        return { ok: true, value: { base_revision: revision, revision, changed_ids: [], valid: true, diff: { added_ids: [], removed_ids: [], modified_ids: [] } } };
      }),
    [onCheck],
  );
  const [livePicture] = React.useState(createLivePicture);
  const liveEdit = React.useMemo<LiveEdit>(
    () => ({
      show: (edit) => {
        onlyShown.current = true;
        try {
          edit();
        } finally {
          onlyShown.current = false;
        }
      },
      end: () => canvasActions.current?.live(null),
    }),
    [],
  );
  const showCode = React.useCallback((next: Document | null) => canvasActions.current?.liveDocument(next && shownDocument(next)), []);
  const [gradientTarget, setGradientTarget] = React.useState<GradientTarget | null>(null);
  const gradientEditing = React.useMemo(() => ({ target: gradientTarget, setTarget: setGradientTarget }), [gradientTarget]);
  const [rendererDiagnostics, setRendererDiagnostics] = React.useState<readonly RendererDiagnostic[]>([]);
  const assetEpoch = React.useRef(0);
  const notifyAsset = React.useRef(editor?.notify);
  notifyAsset.current = editor?.notify;
  /** The document and its commands as they are now, for work that goes on after a file was read. */
  const latest = React.useRef({ document, pageId, onCommand, onPreview });
  latest.current = { document, pageId, onCommand, onPreview };

  const rememberAsset = React.useCallback((entry: Asset, bytes: Uint8Array) => {
    setAssetBytes((prev) => ({ ...prev, [entry.sha256]: bytes }));
    setAssets((prev) => (prev.some((item) => item.sha256 === entry.sha256) ? prev : [...prev, entry]));
  }, []);

  function dataUrlFor(kind: ImportFileKind, data: Uint8Array): string {
    let base64 = "";
    for (let i = 0; i < data.length; i++) {
      base64 += String.fromCharCode(data[i]!);
    }
    const encoded = btoa(base64);
    switch (kind) {
      case "svg":
        return `data:image/svg+xml;base64,${encoded}`;
      case "png":
        return `data:image/png;base64,${encoded}`;
      case "jpeg":
        return `data:image/jpeg;base64,${encoded}`;
      case "gif":
        return `data:image/gif;base64,${encoded}`;
      default:
        return `data:application/octet-stream;base64,${encoded}`;
    }
  }

  function panelAsset(asset: LoadedAsset): Asset {
    const kind: ImportFileKind =
      asset.mimeType === "image/svg+xml" ? "svg" : asset.mimeType === "image/png" ? "png" : asset.mimeType === "image/gif" ? "gif" : "jpeg";
    return {
      id: `asset-${asset.sha256.slice(0, 8)}`,
      sha256: asset.sha256,
      mime_type: asset.mimeType,
      byte_size: asset.byteSize,
      width: asset.width ?? undefined,
      height: asset.height ?? undefined,
      license: asset.license ?? undefined,
      source: asset.source ?? undefined,
      // A font file is an asset too; its URL says so, and the renderer loads it as a font.
      url: asset.mimeType.startsWith("font/") ? assetDataUrl(asset.mimeType, asset.bytes) : dataUrlFor(kind, asset.bytes),
    };
  }

  const imageLayer = (asset: Asset, fileName?: string): Node => {
    // The browser keeps no file name with a picture; a layer that already shows it has one.
    const usedAs = document?.manifest.pages.flatMap((page) => page.nodes).find((node) => node.asset_ref === asset.sha256)?.name;
    return {
      id: createId(),
      kind: "image",
      name: layerNameOf(fileName) || usedAs || t("layer.defaultName.image"),
      parent_id: null,
      children: [],
      visible: true,
      locked: false,
      geometry: {
        x: 20,
        y: 20,
        ...placedSize(asset),
        rotation: 0,
      },
      layout: { kind: "none" },
      size_mode: ["fixed", "fixed"],
      min: [0, 0],
      max: [MAX_COORDINATE, MAX_COORDINATE],
      paint: { kind: "none" },
      asset_ref: asset.sha256,
      component_ref: null,
      overrides: {},
      semantic_role: null,
    };
  };

  const placeAsset = (asset: Asset): void => placeNodes([imageLayer(asset)]);

  /** Puts layers on the canvas in one step and selects the first; a parent comes before its children. */
  const placeNodes = (nodes: readonly Node[], animatedHash?: string): void => {
    if (!document || !pageId || !onCommand) return;
    const [first] = nodes;
    const batch: CanvasBatch = {
      expected_revision: document.manifest.revision,
      operations: [
        ...nodes.map((node) => ({ kind: "CreateNode" as const, node, page_id: parseId(pageId) })),
        ...(animatedHash ? [{ kind: "SetAnimatedPictures" as const, add: [animatedHash] }] : []),
      ],
    };
    const fault = insertOnCanvas(batch, first!.geometry, first!.name);
    if (fault !== null) return editor?.notify?.(translateNow("design.err.placeAsset", { message: fault }), "error");
    setSelection([first!.id.value]);
  };

  /** A simple SVG becomes editable layers; every other picture, one image layer. The file stays in Assets either way. */
  const importedLayers = (asset: Asset, kind: ImportFileKind, data: Uint8Array, fileName: string): readonly Node[] => {
    const layers = kind === "svg" ? layersOfSvg(new TextDecoder().decode(data), fileName) : null;
    return layers?.ok ? layers.nodes : [imageLayer(asset, fileName)];
  };

  /** Adds the new layer of `batch` where it can be seen (P1-B-05); without a canvas, for example in a list view, as it is. */
  const insertOnCanvas: InsertOnCanvas = (batch, size, name) => {
    if (canvasActions.current) return canvasActions.current.insert(batch, { width: size.width, height: size.height }, name);
    const result = onCommand!(batch);
    return result.ok ? null : commandErrorText(result.error);
  };

  // Reads every layer, so not on each edit while the panel is closed.
  const usages = React.useMemo(() => (document && assetPanelOpen ? assetUsages(document) : new Map()), [document, assetPanelOpen]);

  // AI13: audit after each edit. Asset hashes are part of the input, so wait until they are known.
  const assetHashes = React.useMemo(
    () => (assetPersistence ? assets.map((asset) => asset.sha256) : undefined),
    [assetPersistence, assets],
  );
  const editAudit = useEditAudit({
    document: onCommand ? storedDocument : undefined,
    assetHashes,
    enabled: assetsLoaded,
  });
  // The marks of the design-system window come from the audit the editor already runs.

  /** What the picture lists and pickers show: the font files have a section of their own. */
  const pictureAssets = React.useMemo(() => assets.filter((asset) => !asset.mime_type.startsWith("font/")), [assets]);

  const assetUrls = React.useMemo(() => {
    const urls: Record<string, string> = {};
    for (const asset of assets) urls[asset.sha256] = asset.url;
    return urls;
  }, [assets]);
  keeperUrls.current = assetUrls;

  /**
   * Gives the layer another picture from the computer. With `fit` the new one keeps its own proportions inside the
   * place of the old one; a file that was missing goes back into the box the layer has.
   */
  const replacePicture = async (nodeId: string, file: File, fit: boolean): Promise<{ ok: boolean; error?: string }> => {
    const { kind, data, diagnostics } = await readImportFile(file, locale);
    const fault = diagnostics.find((entry) => entry.kind === "error")?.message ?? (kind === "lhproj" ? t("design.drop.project") : null);
    if (fault !== null || kind === "lhproj" || kind === "unknown") return { ok: false, error: fault ?? undefined };
    const kept = await keepPicture(kind, data);
    if (!kept.ok) return kept;
    // Reading and keeping the file took time: the change goes to the document as it is now.
    const { document: current, pageId: onPage, onCommand: run, onPreview: preview } = latest.current;
    const node = current?.manifest.pages.find((page) => page.id.value === onPage)?.nodes.find((item) => item.id.value === nodeId);
    if (!current || !onPage || !run || !node) return { ok: false, error: translateNow("design.asset.noEditor") };
    const free = node.size_mode[0] === "fixed" && node.size_mode[1] === "fixed";
    const built = updateNodeCommand({
      document: current,
      pageId: onPage,
      id: nodeId,
      patch: { asset_ref: kept.asset.sha256, ...(fit && free ? { geometry: { ...node.geometry, ...insideBox(node.geometry, placedSize(kept.asset)) } } : {}) },
    });
    if (!built.ok) return { ok: false, error: built.message };
    const batch = kind === "gif" ? { ...built.batch, operations: [...built.batch.operations, { kind: "SetAnimatedPictures" as const, add: [kept.asset.sha256] }] } : built.batch;
    const seen = preview?.(batch);
    if (seen && !seen.ok) return { ok: false, error: seen.error.message };
    const applied = run(batch);
    if (!applied.ok) return { ok: false, error: applied.error.message };
    const lost = diagnostics.filter((entry) => entry.kind === "warning").map((entry) => `${file.name}: ${entry.message}`);
    if (lost.length > 0) editor?.notify?.(lost.join(" "), "info");
    sayStatus(t("surface.image.replaced", { name: node.name, file: file.name }));
    return { ok: true };
  };

  /**
   * Gives a picture layer inside an instance another picture from the computer. The asset and the
   * value of the layer go in one batch, one undo step; the layer's place in the component stays.
   */
  const replaceInstancePicture = async (instanceId: string, key: string, file: File): Promise<{ ok: boolean; error?: string }> => {
    const { kind, data, diagnostics } = await readImportFile(file, locale);
    const fault = diagnostics.find((entry) => entry.kind === "error")?.message ?? (kind === "lhproj" ? t("design.drop.project") : null);
    if (fault !== null || kind === "lhproj" || kind === "unknown") return { ok: false, error: fault ?? undefined };
    const kept = await keepPicture(kind, data);
    if (!kept.ok) return kept;
    const { document: current, pageId: onPage, onCommand: run, onPreview: preview } = latest.current;
    if (!current || !onPage || !run) return { ok: false, error: translateNow("design.asset.noEditor") };
    const built = setInstanceOverrideCommand({ document: current, pageId: onPage, instanceId, key, value: kept.asset.sha256 });
    if (!built.ok) return { ok: false, error: built.message };
    const batch = kind === "gif" ? { ...built.batch, operations: [...built.batch.operations, { kind: "SetAnimatedPictures" as const, add: [kept.asset.sha256] }] } : built.batch;
    const seen = preview?.(batch);
    if (seen && !seen.ok) return { ok: false, error: seen.error.message };
    const applied = run(batch);
    if (!applied.ok) return { ok: false, error: applied.error.message };
    const lost = diagnostics.filter((entry) => entry.kind === "warning").map((entry) => `${file.name}: ${entry.message}`);
    if (lost.length > 0) editor?.notify?.(lost.join(" "), "info");
    // The key ends in the id of the layer of the component, whose name a person knows; alone it is the instance itself.
    const layerId = key.slice(key.lastIndexOf("/") + 1, -".asset_ref".length);
    const layer =
      documentInUse(current).components.flatMap(({ nodes }) => nodes).find((node) => node.id.value === layerId) ??
      current.manifest.pages.flatMap(({ nodes }) => nodes).find((node) => node.id.value === instanceId);
    sayStatus(t("surface.image.replaced", { name: layer?.name ?? "", file: file.name }));
    return { ok: true };
  };

  /** A new try begins without the message of the last one. */
  const openImport = () => {
    editor?.dismissNotice?.();
    setImportOpen(true);
  };

  const handleImport = async (
    kind: ImportFileKind,
    rawData: Uint8Array,
    diagnostics: ImportDiagnostic[],
    fileName: string,
  ): Promise<void> => {
    if (diagnostics.some((d) => d.kind === "error")) return;
    editor?.dismissNotice?.();
    if (kind !== "svg" && kind !== "png" && kind !== "jpeg" && kind !== "gif") {
      if (kind !== "lhproj") return;
      const unpacked = await unpackArchiveBytes(rawData);
      if (!unpacked.ok || !unpacked.archive) {
        if (unpacked.newerFormat) {
          editor?.notify?.(translateNow("projectDesign.import.failed", { message: storageErrorMessage({ code: "UNSUPPORTED_NEWER_FORMAT", details: unpacked }) }), "error");
        } else {
          editor?.notify?.(translateNow("projectDesign.import.failed", { message: translateNow("design.import.archiveInvalid") }), "error");
        }
        return;
      }
      if (!unpacked.archive.document || typeof unpacked.archive.document !== "object") {
        editor?.notify?.(translateNow("projectDesign.import.failed", { message: translateNow("design.import.missingDocument") }), "error");
        return;
      }
      const doc = unpacked.archive.document as Document;
      const valid = validateStrict(doc);
      if (!valid.ok) {
        editor?.notify?.(translateNow("projectDesign.import.failed", { message: translateNow("design.import.invalidDocument") }), "error");
        return;
      }
      if (!onImportLhproj) {
        editor?.notify?.(translateNow("design.import.noTarget"), "error");
        return;
      }
      await onImportLhproj({
        archiveBytes: rawData,
        title: valid.value.manifest.title,
        assetCount: Object.keys(unpacked.archive.assets).length,
        document: valid.value,
      });
      return;
    }
    const stored = await storedLayers(kind, rawData, fileName);
    if (stored) placeNodes(stored.nodes, stored.animatedHash);
  };

  /** Keeps a picture that passed the import checks with the project. */
  const keepPicture = async (kind: "svg" | "png" | "jpeg" | "gif", rawData: Uint8Array): Promise<{ ok: true; asset: Asset; data: Uint8Array } | { ok: false; error: string }> => {
    let data = rawData;
    if (kind === "svg") {
      const sanitized = sanitizeSvg(new TextDecoder().decode(rawData));
      const rejection = svgImportRejection(sanitized);
      if (rejection) return { ok: false, error: `${t("import.svgRejected")} ${rejection}` };
      data = new TextEncoder().encode(sanitized.svg);
    }
    const mimeType = kind === "svg" ? "image/svg+xml" : kind === "png" ? "image/png" : kind === "gif" ? "image/gif" : "image/jpeg";
    const sha256 = await sha256Hex(data);
    if (assetPersistence) {
      assetEpoch.current += 1;
      const saved = await assetPersistence.save({ bytes: data, sha256, mimeType });
      if (!saved.ok) return { ok: false, error: assetErrorText(saved.error) };
      const asset = panelAsset(saved.value);
      rememberAsset(asset, saved.value.bytes);
      return { ok: true, asset, data };
    }
    const known = assets.find((asset) => asset.sha256 === sha256);
    if (known) return { ok: true, asset: known, data };
    const size = kind === "svg" ? null : validateImage(data);
    const asset: Asset = {
      id: `asset-${sha256.slice(0, 8)}`,
      sha256,
      mime_type: mimeType,
      byte_size: data.length,
      width: size?.ok ? size.info?.width : undefined,
      height: size?.ok ? size.info?.height : undefined,
      url: dataUrlFor(kind, data),
    };
    rememberAsset(asset, data);
    return { ok: true, asset, data };
  };

  /** Keeps a font file that passed the checks with the project, and lets the renderer have it. */
  const keepProjectFont = async ({ font, bytes, mimeType }: PreparedFont): Promise<string | null> => {
    let data = bytes;
    let asset: Asset;
    if (assetPersistence) {
      assetEpoch.current += 1;
      const saved = await assetPersistence.save({ bytes, sha256: font.sha256, mimeType });
      if (!saved.ok) return assetErrorText(saved.error);
      data = saved.value.bytes;
      asset = panelAsset(saved.value);
    } else {
      asset = { id: `asset-${font.sha256.slice(0, 8)}`, sha256: font.sha256, mime_type: mimeType, byte_size: bytes.length, url: assetDataUrl(mimeType, bytes) };
    }
    keepFontFile(font.sha256, data);
    rememberAsset(asset, data);
    return null;
  };

  const fontSizes = React.useMemo(() => Object.fromEntries(assets.map((asset) => [asset.sha256, asset.byte_size])), [assets]);
  const { openSymbols, symbolPicker } = useSymbolPicker({
    editable: onCommand !== undefined && document !== null,
    insertSymbol: (choice) => canvasActions.current?.insertSymbol(choice) ?? "",
  });
  const { openFonts, openReplaceFonts, fontsDialog } = useProjectFonts({
    // The stored values: a replacement changes names of fonts, and words, sizes and tokens stay as they are stored.
    document: onProposal ? (storedDocument ?? null) : null,
    run: onProposal,
    sizes: fontSizes,
    // A typeface is tried with the words of the chosen text layer.
    sampleText: selection.length === 1 ? document?.manifest.pages.find((item) => item.id.value === pageId)?.nodes.find((node) => node.id.value === selection[0])?.text?.characters : undefined,
    keep: keepProjectFont,
    ...(openSymbols ? { onShowSymbols: openSymbols } : {}),
    replaced: (count) => editor?.notify?.(translateNow("replaceFonts.done", { count }), "done"),
  });

  /** Keeps the picture and makes its layers; null, after a message, when it was not kept. */
  const storedLayers = async (kind: "svg" | "png" | "jpeg" | "gif", rawData: Uint8Array, fileName: string): Promise<{ nodes: readonly Node[]; animatedHash?: string } | null> => {
    const kept = await keepPicture(kind, rawData);
    if (kept.ok) return { nodes: importedLayers(kept.asset, kind, kept.data, fileName), ...(kind === "gif" ? { animatedHash: kept.asset.sha256 } : {}) };
    notifyAsset.current?.(kept.error, "error");
    return null;
  };

  /** Files let go on the canvas: kept with the project and put there in one step, side by side. */
  const dropFiles = async (files: readonly File[], at: { x: number; y: number }): Promise<void> => {
    const layers: (readonly Node[])[] = [];
    const animatedHashes: string[] = [];
    const faults: string[] = [];
    const notes: string[] = [];
    for (const file of files) {
      // Font files of the drop are taken by the dialog of project fonts.
      if (openFonts && FONT_FILE_NAME.test(file.name)) continue;
      const { kind, data, diagnostics } = await readImportFile(file, locale);
      const fault = diagnostics.find((entry) => entry.kind === "error")?.message ?? (kind === "lhproj" ? t("design.drop.project") : null);
      const made = fault === null && kind !== "lhproj" && kind !== "unknown" ? await storedLayers(kind, data, file.name) : null;
      if (made) {
        layers.push(made.nodes);
        if (made.animatedHash) animatedHashes.push(made.animatedHash);
        for (const entry of diagnostics) if (entry.kind === "warning") notes.push(`${file.name}: ${entry.message}`);
      }
      if (fault !== null) faults.push(`${file.name}: ${fault}`);
    }
    if (layers.length > 0) {
      const fault = canvasActions.current?.drop(layers, at, animatedHashes) ?? null;
      if (fault !== null) faults.push(translateNow("design.err.placeAsset", { message: fault }));
    }
    // What was lost on the way is said too, after what did not come at all.
    if (faults.length + notes.length > 0) editor?.notify?.([...faults, ...notes].join(" "), faults.length > 0 ? "error" : "info");
  };

  const handleExportLhproj = React.useCallback(async () => {
    if (!storedDocument || !assetPersistence) return;
    const done = await downloadProjectFile(storedDocument, assetPersistence);
    editor?.notify?.(done.message, done.ok ? "done" : "error");
  }, [storedDocument, assetPersistence, editor]);

  const layersTrigger = React.useRef<HTMLButtonElement>(null);
  const libraryTrigger = React.useRef<HTMLButtonElement>(null);
  const inspectorTrigger = React.useRef<HTMLButtonElement>(null);
  const layersTabRef = React.useRef<HTMLButtonElement>(null);
  const libraryTabRef = React.useRef<HTMLButtonElement>(null);
  const leftTabsId = React.useId();
  const canvasMenu = React.useRef<OpenCanvasMenu | null>(null);
  const [canvasReady, setCanvasReady] = React.useState(false);
  const toolsRef = useToolsRoom();
  const [pillSlot, setPillSlot] = React.useState<HTMLElement | null>(null);
  const [pagesAsideSlot, setPagesAsideSlot] = React.useState<HTMLElement | null>(null);
  const [pagesDrawerSlot, setPagesDrawerSlot] = React.useState<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    if (!pagesHost) return;
    const target = pagesDrawerSlot ?? pagesAsideSlot;
    if (target && pagesHost.parentElement !== target) target.appendChild(pagesHost);
    if (target && pagesFocusRequest?.current) {
      pagesFocusRequest.current = false;
      pagesHost.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
    }
  }, [pagesHost, pagesAsideSlot, pagesDrawerSlot, pagesFocusRequest]);
  // Forma "Empty page" card: a non-modal callout (never role=dialog, so the canvas stays drawable
  // and drawers keep being the only dialogs). Dismissal is view state, per page, not persisted.
  const [emptyDismissedFor, setEmptyDismissedFor] = React.useState<string | null>(null);
  const [emptyPreset, setEmptyPreset] = React.useState<FramePreset>("frame");
  const emptyTitleId = React.useId();
  const bindCommands = React.useCallback((actions: CanvasActions | null) => {
    canvasActions.current = actions;
    setCanvasReady(actions !== null);
  }, []);
  const { t, tCount, locale } = useI18n();
  const keymap = useKeymap();
  const shortcutOf = (id: string) => formatShortcut(resolveBinding(id, defaultShortcutFor(id), keymap));
  const routeRef = React.useRef<HTMLDivElement>(null);
  // The bar of this view is a part of the header, so the canvas gets the whole height below it.
  const headerSlots = React.useContext(HeaderSlotsContext);
  const statusSlot = React.useContext(StatusBarSlotContext);
  /** UX09: toolbar tool labels show the ACTIVE binding from the registry. */
  const toolLabel = (id: string, key: ToolKey) =>
    labelWithBinding(t(key), resolveBinding(id, defaultShortcutFor(id), keymap));
  const closePanel = React.useCallback(() => setActivePanel(null), []);
  const drawerId = React.useId();
  // UX04: panel layout is a per-device preference, never part of the document or history.
  const layout = useLayoutPreferences();
  const layoutIsDefault = Object.entries(DEFAULT_LAYOUT).every(([key, value]) => layout[key as keyof typeof layout] === value);
  const [desktop, setDesktop] = React.useState(() => window.matchMedia?.(HEADER_BAR_QUERY).matches ?? true);
  React.useEffect(() => {
    const query = window.matchMedia?.(HEADER_BAR_QUERY);
    if (!query) return undefined;
    const sync = () => setDesktop(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  // A phone has no room for every button of the bar: the panels, the preview and the export stay, the rest is one menu.
  const phoneBar = useMediaQuery(PHONE_BAR_QUERY, false) && !desktop;
  const panelNames = usePanelNames();
  const fileLine = useMediaQuery(FILE_LINE_QUERY, false);
  const touchPhone = useMediaQuery(TOUCH_PHONE_QUERY, false);
  const narrowCanvas = useMediaQuery(NARROW_CANVAS_QUERY, false);
  /** The shape drawn last stays on the shared button. */
  const [lastShape, setLastShape] = React.useState<CanvasTool>("rect");
  const barSlots = desktop && headerSlots.lead && headerSlots.actions ? { lead: headerSlots.lead, actions: headerSlots.actions } : null;
  const focusMode = layout.focus && desktop;
  const leftHidden = focusMode || layout.leftCollapsed;
  const rightHidden = focusMode || layout.rightCollapsed;
  // V5-F09: the built-in icons live in the library; the inspector asks for them to swap one.
  const icons = useIconLibrary({
    document,
    pageId,
    selection,
    onCommand,
    insert: (drawing) => {
      if (canvasActions.current) return canvasActions.current.insertIcon(drawing);
      const node = iconLayer({ drawing, x: 0, y: 0 });
      const result = onCommand!({ expected_revision: document!.manifest.revision, operations: [{ kind: "CreateNode", node, page_id: parseId(pageId!) }] });
      return result.ok ? null : commandErrorText(result.error);
    },
    open: () => {
      if (!desktop) return setActivePanel("library");
      if (leftHidden) updateLayout({ leftCollapsed: false, focus: false });
      setLeftTab("library");
    },
    errorText: (result) => (result.ok ? "" : commandErrorText(result.error)),
  });
  const layoutActions = React.useMemo(
    () => ({
      toggleLeftPanel: () => {
        const current = getLayoutSnapshotForActions();
        updateLayout({ leftCollapsed: current.focus ? false : !current.leftCollapsed, focus: false });
      },
      toggleRightPanel: () => {
        const current = getLayoutSnapshotForActions();
        updateLayout({ rightCollapsed: current.focus ? false : !current.rightCollapsed, focus: false });
      },
      toggleFocus: () => updateLayout({ focus: !getLayoutSnapshotForActions().focus }),
      resetLayout: () => {
        resetLayout();
      },
    }),
    [],
  );
  // Focus mode hides the header with the button that started it, and leaving it removes the exit button.
  const wasFocused = React.useRef(focusMode);
  React.useEffect(() => {
    if (wasFocused.current === focusMode) return;
    wasFocused.current = focusMode;
    canvasActions.current?.focus();
  }, [focusMode]);
  React.useEffect(() => {
    if (!focusMode) return undefined;
    const root = window.document.documentElement;
    root.dataset.lhFocus = "true";
    // Esc leaves Focus only when nothing else wanted it: drafts, drawers, dialogs and drags
    // call preventDefault/stopPropagation first or are open (modal/drawer).
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.isComposing || event.keyCode === 229) return;
      if (window.document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.closest("[data-inline-editor]") || target.isContentEditable ||
          ((target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT") &&
            !(target instanceof HTMLInputElement && target.type === "button")))
      ) {
        return;
      }
      event.preventDefault();
      updateLayout({ focus: false });
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      delete root.dataset.lhFocus;
    };
  }, [focusMode]);
  const focusLayersPanel = React.useCallback(() => {
    const aside = window.document.querySelector<HTMLElement>('aside[data-panel="layers"]');
    const snapshot = getLayoutSnapshotForActions();
    const desktopNow = window.matchMedia?.(HEADER_BAR_QUERY).matches ?? true;
    if (desktopNow && (snapshot.focus || snapshot.leftCollapsed)) {
      updateLayout({ focus: false, leftCollapsed: false });
      window.requestAnimationFrame(() => {
        const next = window.document.querySelector<HTMLElement>('aside[data-panel="layers"]');
        (next?.querySelector<HTMLElement>('[role="tree"]') ?? next)?.focus();
      });
      return;
    }
    const isVisible = aside && window.getComputedStyle(aside).display !== "none";
    if (isVisible) {
      const tree = aside.querySelector<HTMLElement>('[role="tree"]');
      (tree ?? aside).focus();
    } else {
      setActivePanel("layers");
    }
  }, []);
  const openTokenValues = React.useCallback(() => {
    setWantedSection("values");
    if (window.matchMedia?.(HEADER_BAR_QUERY).matches ?? true) {
      updateLayout({ focus: false, leftCollapsed: false });
      setLeftTab("library");
    } else {
      setActivePanel("library");
    }
  }, []);
  const focusInspectorPanel = React.useCallback(() => {
    const aside = window.document.querySelector<HTMLElement>('aside[data-panel="inspector"]');
    const snapshot = getLayoutSnapshotForActions();
    const desktopNow = window.matchMedia?.(HEADER_BAR_QUERY).matches ?? true;
    const assistant = window.document.querySelector<HTMLElement>("#lh-ai-dock[data-side] textarea");
    if (assistant) {
      assistant.focus();
      return;
    }
    if (desktopNow && (snapshot.focus || snapshot.rightCollapsed)) {
      updateLayout({ focus: false, rightCollapsed: false });
      window.requestAnimationFrame(() => {
        const next = window.document.querySelector<HTMLElement>('aside[data-panel="inspector"]');
        (next?.querySelector<HTMLElement>("textarea, input, button, select") ?? next)?.focus();
      });
      return;
    }
    const isVisible = aside && window.getComputedStyle(aside).display !== "none";
    if (isVisible) {
      const field = aside.querySelector<HTMLElement>("textarea, input, button, select");
      (field ?? aside).focus();
    } else {
      setActivePanel("inspector");
    }
  }, []);
  const [valuesRequest, setValuesRequest] = React.useState<{ handled: boolean } | null>(null);
  const openSelectionValues = React.useCallback(() => {
    const aside = window.document.querySelector<HTMLElement>('aside[data-panel="inspector"]');
    if (window.matchMedia?.(HEADER_BAR_QUERY).matches ?? true) updateLayout({ focus: false, rightCollapsed: false });
    else if (!aside || window.getComputedStyle(aside).display === "none") setActivePanel("inspector");
    setValuesRequest({ handled: false });
  }, []);
  const panel = activePanel && PANELS[activePanel];
  const page = document && pageId
    ? document.manifest.pages.find((item) => item.id.value === pageId) ?? null
    : null;
  const hasPage = Boolean(document && pageId && page);
  const canEdit = Boolean(hasPage && onCommand);
  const artworkTheme = document ? effectiveArtworkTheme(document) : "light";

  const createFirstFrame = (): void => {
    if (!document || !pageId || !page || !onCommand) return;
    const size = FRAME_PRESET_SIZE[emptyPreset];
    const name =
      emptyPreset === "mobile"
        ? t("design.emptyCanvas.mobile")
        : emptyPreset === "desktop"
          ? t("design.emptyCanvas.desktop")
          : nextFrameName(page);
    const built = createFrameCommand({
      document,
      pageId,
      name,
      geometry: { x: 0, y: 0, width: size.width, height: size.height },
      grids: newFrameGrids(size.width, size.height),
    });
    if (!built.ok) {
      editor?.notify?.(built.message, "error");
      return;
    }
    const result = onCommand(built.batch);
    if (!result.ok) {
      editor?.notify?.(result.error.message, "error");
      return;
    }
    setSelection([built.nodeId]);
    editor?.notify?.(t("design.emptyCanvas.created", { name }), "done");
    window.requestAnimationFrame(() => canvasActions.current?.fitPage());
  };

  React.useEffect(() => {
    if (!assetPersistence) {
      setAssetsLoaded(true);
      return;
    }
    setAssetsLoaded(false);
    const ticket = ++assetEpoch.current;
    let cancelled = false;
    void assetPersistence.load().then((result) => {
      if (cancelled || ticket !== assetEpoch.current) return;
      setAssetsLoaded(true);
      if (!result.ok) {
        notifyAsset.current?.(assetErrorText(result.error));
        return;
      }
      const next = result.value.assets.map((asset) => panelAsset(asset));
      const bytes: Record<string, Uint8Array> = {};
      for (const asset of result.value.assets) bytes[asset.sha256] = asset.bytes;
      setAssets(next);
      setAssetBytes(bytes);
      if (result.value.rejected.length > 0) {
        notifyAsset.current?.(
          translateNow("design.asset.rejected", { count: result.value.rejected.length }),
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [assetPersistence]);

  React.useEffect(() => {
    const desktop = window.matchMedia?.(HEADER_BAR_QUERY);
    const handleResize = (event: MediaQueryListEvent) => {
      if (event.matches) closePanel();
    };
    desktop?.addEventListener("change", handleResize);
    return () => desktop?.removeEventListener("change", handleResize);
  }, [closePanel]);

  React.useEffect(() => {
    if (!page) return;
    const ids = new Set(page.nodes.map((node) => node.id.value));
    setSelection((current) => {
      const next = current.filter((id) => ids.has(id));
      return next.length === current.length ? current : next;
    });
  }, [page]);

  const inspectorText = React.useMemo(() => {
    if (!page || selection.length === 0) return t(PANELS.inspector.description);
    if (selection.length > 1) return t("design.layersSelected", { count: selection.length });
    const node = page.nodes.find((item) => item.id.value === selection[0]);
    return node ? t("inspector.selected", { name: node.name, kind: layerKindText(t, node.kind) }) : t(PANELS.inspector.description);
  }, [page, selection, t]);

  const clipboard = useEditorClipboard({
    document,
    pageId,
    selection,
    setSelection,
    onCommand,
    viewOpen: () => componentsViewOpenRef.current,
    canEdit,
    notify: (message, level) => editor?.notify?.(message, level),
    assets,
    assetBytes,
    assetPersistence,
    rememberAsset,
    canvas: canvasActions,
  });

  const surfaceActions = useSelectionSurface({
    document: document ?? null,
    pageId: pageId ?? null,
    selection,
    canEdit,
    onCommand,
    onPreview,
    sceneNodes: projectedNodes,
    onSelectionChange: setSelection,
  });

  const focusView = useFocusView(page, selection);
  const showOnly = {
    on: focusView.focus !== null,
    toggle: () => {
      if (!focusView.toggle(selection)) editor?.notify?.(t("focus.nothingToHide"), "info");
    },
  };
  const smartSelection = useSmartSelection({
    hidden: focusView.hidden,
    document,
    pageId,
    selection,
    setSelection,
    notify: (message) => editor?.notify?.(message, "info"),
    reveal: () => canvasActions.current?.revealSelection(),
  });

  const selectionHasGroup = React.useMemo(() => {
    const activePage = document?.manifest.pages.find((item) => item.id.value === pageId);
    if (!activePage) return false;
    const selected = new Set(selection);
    return activePage.nodes.some((node) => node.kind === "group" && selected.has(node.id.value));
  }, [document, pageId, selection]);

  const selectionIsInstance = React.useMemo(
    () => selection.length === 1 && document?.manifest.pages.find((item) => item.id.value === pageId)?.nodes.find((node) => node.id.value === selection[0])?.kind === "instance",
    [document, pageId, selection],
  );
  const copyPng = (ids: readonly string[]) => {
    if (!document || !pageId || ids.length === 0) return;
    void copyPicture({ document, pageId, layerIds: ids, assetUrls }).then((outcome) => editor?.notify?.(outcome.message, outcome.ok ? "done" : "error"));
  };
  /** V5-F14: "Area from selection": the box around the chosen layers, then the slice tool with that area chosen. */
  const areaFromSelection = () => {
    const places = canvasActions.current?.pagePlaces(selection);
    const rect = places ? boxAround([...places.values()].map((place) => place.box)) : null;
    if (!rect || !document || !pageId || !onCommand) return;
    const name = nextExportAreaName(document, pageId, t("exportAreas.defaultName"));
    const built = createExportAreaCommand({ document, pageId, name, rect });
    if (!built.ok) return;
    if (!onCommand(built.batch as CanvasBatch).ok) return;
    sayStatus(t("slice.report.created", { name, ...rect }));
    setTool("slice");
    setSliceArea(built.areaId);
    closePanel();
    canvasActions.current?.focus();
  };

  const copySvgOf = (ids: readonly string[]) => {
    if (!document || !pageId || ids.length === 0) return;
    void copySvg({ document, pageId, layerIds: ids, assetUrls }).then((outcome) => editor?.notify?.(outcome.message, outcome.ok ? "done" : "error"));
  };
  const exportPictureOf = (ids: readonly string[]) => {
    if (ids.length > 0) setPictureLayers([...ids]);
  };

  // The one selected layer, for the reset command's reasons: text or not, locked, inside an instance.
  const selectionNode = selection.length === 1 ? page?.nodes.find((item) => item.id.value === selection[0]) : undefined;
  const selectionIsText = selectionNode ? selectionNode.kind === "text" : undefined;
  const selectionIsLocked = selectionNode ? selectionNode.locked : undefined;
  const selectionInsideInstance = selectionNode && page ? insideInstance(page.nodes, selectionNode) : undefined;
  const createComponent = (nodeId: string) => {
    const source = document?.manifest.pages.find((item) => item.id.value === pageId)?.nodes.find((node) => node.id.value === nodeId);
    if (!document || !pageId || !source || !onCommand) return;
    const name = newComponentName(source.name, new Set(document.components.map((component) => component.name)));
    const built = createComponentFromNodeCommand({ document, pageId, sourceNodeId: nodeId, drawn: projectedNodes?.find((box) => box.id === nodeId), name });
    const applied = built.ok ? onCommand(built.batch) : null;
    const fault = built.ok ? (applied!.ok ? null : applied!.error.message) : built.message;
    editor?.notify?.(fault ?? t("complib.msg.created", { name }), fault === null ? "done" : "error");
  };

  const [savingStyleNode, setSavingStyleNode] = React.useState<Node | null>(null);
  const openSaveAsStyle = () => {
    const node = page?.nodes.find((item) => item.id.value === selection[0]);
    if (!node) return;
    // A layer with nothing a style holds opens no empty dialog: say so in words.
    if (!STYLE_KINDS.some((kind) => styleFrom(node, kind, "-") !== null)) {
      editor?.notify?.(t("saveStyle.nothing"), "info");
      return;
    }
    setSavingStyleNode(node);
  };
  const resetSelectedToTextStyle = () => {
    if (!document || !page || !onCommand || selection.length !== 1) return;
    const node = page.nodes.find((item) => item.id.value === selection[0]);
    if (!node || node.kind !== "text" || node.locked || insideInstance(page.nodes, node)) return;
    const built = resetToTextStyle(document, node);
    if (built.batch.operations.length === 0) { editor?.notify?.(t("reset.nothing")); return; }
    if (onCommand(built.batch).ok) editor?.notify?.(t("reset.done"), "done");
  };

  const [insertOpen, setInsertOpen] = React.useState(false);
  const [replaceIds, setReplaceIds] = React.useState<readonly string[] | null>(null);
  // The components view takes the place of the canvas; the canvas stays mounted, hidden, so its
  // camera, selection and focus come back as they were. Declared before the clipboard, which asks
  // whether the view is open, so the ref already exists when the clipboard is built.
  const [componentsViewOpen, setComponentsViewOpen] = React.useState(false);
  const componentsViewOpenRef = React.useRef(false);
  React.useEffect(() => {
    componentsViewOpenRef.current = componentsViewOpen;
  }, [componentsViewOpen]);
  const componentsViewReturnFocus = React.useRef<HTMLElement | null>(null);
  const openComponentsView = () => {
    componentsViewReturnFocus.current = window.document.activeElement instanceof HTMLElement ? window.document.activeElement : null;
    setActivePanel(null);
    setComponentsViewOpen(true);
    window.requestAnimationFrame(() => window.document.querySelector<HTMLElement>('[data-testid="view-search"]')?.focus());
  };
  const closeComponentsView = () => {
    setComponentsViewOpen(false);
    window.requestAnimationFrame(() => componentsViewReturnFocus.current?.focus());
  };
  React.useEffect(() => {
    if (componentsViewOpen) setComponentsViewOpen(false);
  }, [pageId]);
  const [replaceTitle, setReplaceTitle] = React.useState(false);
  const openInsert = (ids: readonly string[] | null, asReplace: boolean) => {
    setReplaceIds(ids && ids.length > 0 ? ids : null);
    setReplaceTitle(asReplace);
    setInsertOpen(true);
  };
  const closeInsert = () => {
    setInsertOpen(false);
    setReplaceIds(null);
    setReplaceTitle(false);
  };
  /** The view's “Go to source”: the source page and its root layer, then back to the canvas. */
  const openComponentSource = (component: Component) => {
    const source = document ? componentSource(document, component) : null;
    closeComponentsView();
    if (!source) return;
    // The address names the page to open; on the page that is open it would change nothing.
    if (source.page.id.value !== pageId) {
      onOpenLayer?.(source.page.id.value, source.root.id.value);
      return;
    }
    setSelection([source.root.id.value]);
    closePanel();
    window.requestAnimationFrame(() => canvasActions.current?.revealSelection());
  };
  /** One instance as the playground left it: the variant and the property values, one undo step. */
  const insertWithValues = (component: Component, combination: Record<string, string>, propertyValues: Record<string, unknown>): string | null => {
    if (!document || !pageId) return null;
    const built = createInstanceCommand({ document, pageId, componentId: component.id.value, variant: combination, overrides: propertyValues });
    if (!built.ok) return built.message;
    const root = component.nodes.find((node) => node.id.value === component.root_node_id.value);
    const fault = root ? insertOnCanvas(built.batch, root.geometry, component.name) : null;
    if (!fault) editor?.notify?.(t("view.inserted", { name: component.name }));
    return fault;
  };
  /** One instance of a component onto the canvas, as the plus button of the library puts it; the text says why not. */
  const insertComponent = (component: Component): string | null => {
    if (!document || !pageId) return null;
    const built = createInstanceCommand({ document, pageId, componentId: component.id.value });
    if (!built.ok) return built.message;
    const root = component.nodes.find((node) => node.id.value === component.root_node_id.value);
    const fault = root ? insertOnCanvas(built.batch, root.geometry, component.name) : null;
    if (!fault) editor?.notify?.(t("view.inserted", { name: component.name }));
    return fault;
  };
  /** Applies a delete batch from the component details; the text says why not. */
  const deleteComponent = (built: Extract<DeleteComponentResult, { ok: true }>) => {
    if (!onCommand) return t("delete.fault.missing", { componentId: "" });
    const applied = localizeCommandResult(onCommand(built.batch));
    if (!applied.ok) {
      editor?.notify?.(applied.error.message, "error");
      return applied.error.message;
    }
    return null;
  };
  /** Select the instances of a component; another page is opened on its first instance. */
  const selectInstances = (targetPageId: string, ids: string[]) => {
    if (targetPageId === pageId) setSelection(ids);
    else if (ids.length > 0) onOpenLayer?.(targetPageId, ids[0]!);
  };
  /** Replace the chosen layers with an instance of the component, in one step; the text says why not. */
  const replaceComponent = (component: Component, confirm: boolean): string | null => {
    if (!document || !onCommand || !replaceIds || replaceIds.length === 0) return t("replace.fault.none");
    const built = replaceWithComponentCommand({ document, nodeIds: replaceIds, componentId: component.id.value, confirm });
    if (!built.ok) {
      editor?.notify?.(built.message, "error");
      return built.message;
    }
    const applied = localizeCommandResult(onCommand(built.batch));
    if (!applied.ok) {
      editor?.notify?.(applied.error.message, "error");
      return applied.error.message;
    }
    setSelection(built.instanceIds);
    editor?.notify?.(built.skipped.length > 0 ? tCount("replace.doneSkipped", built.instanceIds.length, { name: component.name, names: built.skipped.join(", ") }) : tCount("replace.done", built.instanceIds.length, { name: component.name }), "done");
    return null;
  };
  /** The list of commands finds components too, the same ones in the same order as the list to insert from. */
  const componentCommands = (query: string): EditorCommand[] =>
    canEdit && document
      ? findComponents(componentsInUse(document), query).map(({ component }) => ({
          id: `${COMPONENT_COMMAND}${component.id.value}`,
          label: component.deprecation ? `${component.name} (${t("complib.deprecated")})` : component.name,
          keywords: "",
          shortcut: null,
          defaultShortcut: null,
          available: true,
          unavailableReason: null,
          shortcutConflict: false,
          repeatable: false,
          rebindable: false,
          run: () => {
            const fault = insertComponent(component);
            if (fault !== null) editor?.notify?.(fault, "error");
          },
        }))
      : [];

  const { actions: sourceActions, dialog: sourceDialog } = useComponentSource({
    document,
    pageId,
    sceneNodes: projectedNodes,
    onCommand,
    notify: (message, level) => editor?.notify?.(message, level),
    show: (nodeId) => {
      setSelection([nodeId]);
      closePanel();
      window.requestAnimationFrame(() => canvasActions.current?.revealSelection());
    },
    open: onOpenLayer,
    select: setSelection,
  });
  const selectedSources = React.useMemo(() => (selection.length === 1 ? (sourceActions?.at(selection[0]!) ?? []) : []), [selection, sourceActions]);

  // The same answer as `toggleFlag` of the canvas gives: one shown or unlocked layer is enough to hide or lock all.
  const selectionFlags = React.useMemo(() => {
    const own = document && withHiddenCopies(document).manifest.pages.find((item) => item.id.value === pageId);
    const page = document && own && shownPage(document, own, projectedNodes);
    const next = (field: "locked" | "visible") => (page ? flagToggle(page, selection, field) : null);
    const [shown, lock] = [next("visible"), next("locked")];
    // Nothing chosen reads as shown and unlocked.
    return { hidden: Boolean(shown?.value && shown.ids.length), locked: Boolean(lock && !lock.value && lock.ids.length) };
  }, [document, pageId, selection]);

  /** Layer-tree context menu "Select on canvas": frame the selection and hand focus to the canvas. */
  const selectOnCanvas = React.useCallback(() => {
    window.requestAnimationFrame(() => {
      canvasActions.current?.fitSelection();
      canvasActions.current?.focus();
    });
  }, []);

  // While a new text is written, the list of layers and the inspector already show its layer as it will be; while one
  // that is there gets other words, the inspector shows them.
  const writing = React.useMemo(() => {
    if (!textDraft || !document || !pageId || !page || page.nodes.some((node) => node.id.value === textDraft.nodeId) !== (textDraft.existing === true)) return null;
    const drafted = previewDocument(document, pageId, textDraft.operations);
    return drafted && { document: drafted, selection: [textDraft.nodeId] };
  }, [document, page, pageId, textDraft]);
  const listed = textDraft?.existing ? null : writing;
  const tree = hasPage && document && pageId ? (
    <LayerTree
      document={listed?.document ?? document}
      pageId={pageId}
      selection={listed?.selection ?? selection}
      onSelectionChange={setSelection}
      onOutlineStroke={(ids) => surfaceActions.runFor(ids, "outline-stroke")}
      onFlatten={(ids) => surfaceActions.runFor(ids, "flatten")}
      outlineReason={surfaceActions.unavailable["outline-stroke"] ?? null}
      flattenReason={surfaceActions.unavailable.flatten ?? null}
      onCommand={onCommand}
      onPreview={onPreview}
      sceneNodes={projectedNodes}
      onMoveToPage={canEdit ? setMoveIds : undefined}
      onSelectOnCanvas={selectOnCanvas}
      clipboard={clipboard.actions}
      onCreateComponent={createComponent}
      onReplaceWithComponent={(ids) => openInsert(ids, true)}
      onCopyPng={copyPng}
      onCopySvg={copySvgOf}
      onExportPicture={exportPictureOf}
      focus={focusView.focus}
      changedOutside={focusView.changedOutside}
      onShowAll={focusView.end}
    />
  ) : null;
  const outline = hasPage && document && pageId ? (
    <PageOutline key={pageId} document={document} pageId={pageId} selection={selection} onSelect={setSelection} onCommand={onCommand} />
  ) : null;

  const toolButton = (
    id: CanvasTool,
    commandId: string,
    key: ToolKey,
    Icon: typeof MousePointer2,
    /** What a press chooses; the tool itself unless said otherwise. */
    chooses: CanvasTool = id,
  ) => {
    const label = toolLabel(commandId, key);
    return (
      <Button
        key={id}
        variant="ghost"
        size="compact"
        className="lh-tool"
        disabled={!canEdit}
        aria-pressed={canEdit ? tool === id : undefined}
        title={label}
        onClick={() => setTool(chooses)}
      >
        <Icon size={16} aria-hidden="true" />
        <span className="lh-sr-only">{label}</span>
      </Button>
    );
  };

  /** Forma floating tool pill: drawing tools, then undo/redo/history/palette (portalled in by EditorChrome). */
  // With room for panels the assistant takes the place of the inspector, so it never hides the frame it works on.
  // Below that it lies on the canvas, above the tool pill: both move with the language and the width.
  const dockHost = React.useRef<HTMLDivElement>(null);
  const [tokenEditorHost, setTokenEditorHost] = React.useState<HTMLElement | null>(null);
  const dockOpen = aiOpen && Boolean(document);
  const assistantBeside = dockOpen && desktop;
  const codeOpen = codeFrame !== null && Boolean(storedDocument && onCommand);
  const codeBeside = codeOpen && desktop;
  // The canvas gets narrower beside the code: the frame that is edited is brought into sight, and the view goes back after.
  React.useEffect(() => {
    if (!codeBeside) return undefined;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => canvasActions.current?.showOverSheet());
    });
    return () => {
      cancelAnimationFrame(frame);
      canvasActions.current?.leaveSheet();
    };
  }, [codeBeside]);
  const assistantWidth = Math.max(layout.rightWidth, ASSISTANT_WIDTH);
  React.useLayoutEffect(() => {
    const host = dockHost.current;
    const route = host?.parentElement;
    if (!dockOpen || !host || !route || typeof ResizeObserver === "undefined") return;
    const place = () => {
      const canvas = (route.querySelector(".lh-canvas-stage") ?? route.querySelector(".lh-design-canvas"))?.getBoundingClientRect();
      if (!canvas) return;
      const outer = route.getBoundingClientRect();
      host.toggleAttribute("data-side", desktop);
      host.toggleAttribute("data-phone", phoneBar);
      if (desktop) {
        const column = route.querySelector(".lh-design-workspace")!.getBoundingClientRect();
        host.style.setProperty("--dock-top", `${Math.round(column.top - outer.top)}px`);
        host.style.setProperty("--dock-bottom", `${Math.round(outer.bottom - column.bottom)}px`);
        host.style.setProperty("--dock-width", `${assistantWidth}px`);
        return;
      }
      // On a phone nobody draws behind the assistant: the tools give it their place until it closes.
      const floor = (phoneBar ? undefined : route.querySelector(".lh-tool-pill")?.getBoundingClientRect().top) ?? canvas.bottom;
      host.style.setProperty("--dock-right", `${Math.round(outer.right - canvas.right) + 8}px`);
      host.style.setProperty("--dock-bottom", `${Math.round(outer.bottom - floor) + 8}px`);
      host.style.setProperty("--dock-width", `${Math.round(canvas.width) - 16}px`);
      // Part of the canvas stays in sight, with the tools above it: the frame the assistant works on is shown there.
      const ceiling = Math.max(canvas.top, ...[...route.querySelectorAll(".lh-canvas-topbar > *")].map((tool) => tool.getBoundingClientRect().bottom));
      host.style.setProperty("--dock-height", `${Math.round(Math.min(Math.max(floor - ceiling - 16 - CANVAS_IN_SIGHT, 240), floor - ceiling - 16, window.innerHeight * (phoneBar ? 0.58 : 0.5)))}px`);
    };
    const observer = new ResizeObserver(place);
    for (const element of [route, ...route.querySelectorAll(".lh-design-workspace, .lh-design-canvas, .lh-canvas-stage, .lh-tool-pill")]) observer.observe(element);
    place();
    return () => observer.disconnect();
  }, [assistantWidth, desktop, dockOpen, pageId, phoneBar, widthView]);
  const sheetOpen = phoneBar && activePanel !== null;
  /** Another layer chosen in an open panel of a phone comes into sight above it. */
  const shownAbove = sheetOpen ? selection.join() : "";
  React.useEffect(() => {
    if (!dockOpen && !sheetOpen) return;
    // The canvas has its new size in the next frame, and the commands of the canvas know it one later.
    let frame = 0;
    const reveal = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => (sheetOpen ? canvasActions.current?.showOverSheet() : canvasActions.current?.revealSelection()));
      });
    };
    reveal();
    // On a narrow window an answer makes the assistant taller, over the layer it is about.
    const cover = desktop ? null : sheetOpen ? window.document.getElementById(drawerId) : dockHost.current?.firstElementChild;
    const observer = cover && typeof ResizeObserver !== "undefined" ? new ResizeObserver(reveal) : null;
    if (cover) observer?.observe(cover);
    return () => {
      observer?.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [desktop, dockOpen, sheetOpen, shownAbove, drawerId]);
  React.useEffect(() => (sheetOpen ? () => canvasActions.current?.leaveSheet() : undefined), [sheetOpen]);

  // In a short row (a narrow window, a small tablet, or a small desktop window beside the assistant) the drawing tools
  // share one button; on a phone the pen, the pencil and the slice are among them. In a long one only the tools of V5-F07
  // do, so the others stay where they were.
  const smallDesktop = useMediaQuery(SMALL_DESKTOP_QUERY, false);
  const sharedBoxes = narrowCanvas || (smallDesktop && dockOpen);
  const sharedTools = touchPhone ? [...BOX_TOOLS, ...SHAPE_TOOLS, ...LINE_TOOLS] : sharedBoxes ? [...BOX_TOOLS, ...SHAPE_TOOLS] : [...SHAPE_TOOLS];
  const shownShape = sharedTools.find((item) => item.id === tool) ?? sharedTools.find((item) => item.id === lastShape) ?? sharedTools[0]!;
  const shapeMenu = (
    <Menu
      label={t("design.tools.shapes")}
      triggerLabel={shownShape.id === tool ? t("design.tools.shapesChosen", { name: labelWithBinding(t(shownShape.key), null) }) : t("design.tools.shapes")}
      triggerClassName={`lh-button lh-button--ghost lh-button--compact lh-tool lh-tool-shapes${shownShape.id === tool ? " lh-tool--on" : ""}`}
      triggerContent={<shownShape.Icon size={16} aria-hidden="true" />}
      disabled={!canEdit}
      overWindow="above"
      items={sharedTools.map(({ id, key, Icon }) => ({
        id,
        label: labelWithBinding(t(key), null),
        icon: <Icon size={16} aria-hidden="true" />,
        onSelect: () => {
          setLastShape(id);
          setTool(id);
        },
      }))}
    />
  );

  /** A narrow row, or one of finger-sized buttons, has no room for one more: there the tool is in the menu of the zoom.
   * So has the row beside the assistant of a small desktop window, with the shapes of V5-F07 as one button more. */
  const shortRow = narrowCanvas || touchPhone || (smallDesktop && dockOpen);
  const toolPill = (
    <div ref={toolsRef} className="lh-tool-pill" role="group" aria-label={t("design.tools.aria")}>
      {toolButton("select", "select", "command.select", MousePointer2)}
      {toolButton("frame", "frame", "command.frame", Frame)}
      {sharedBoxes ? null : BOX_TOOLS.map(({ id, key, Icon }) => toolButton(id, id, key, Icon))}
      {shapeMenu}
      {touchPhone ? null : LINE_TOOLS.map(({ id, key, Icon }) => toolButton(id, id, key, Icon))}
      {toolButton("text", "text", "command.text", Type)}
      {/* While the zoom tool is on, a short row shows it where the hand was: seen, and put away with one press. */}
      {shortRow && tool === "zoom" ? toolButton("zoom", "zoom-tool", "command.zoomTool", ZoomIn, "select") : toolButton("hand", "hand", "command.hand", Hand)}
      {shortRow ? null : toolButton("zoom", "zoom-tool", "command.zoomTool", ZoomIn)}
      {canEdit && hasPage ? (
        <Button
          variant="ghost"
          size="compact"
          className="lh-tool"
          aria-haspopup="dialog"
          title={toolLabel("insert-component", "insert.title")}
          onClick={() => openInsert(selection, false)}
        >
          <SquarePlus size={16} aria-hidden="true" />
          <span className="lh-sr-only">{toolLabel("insert-component", "insert.title")}</span>
        </Button>
      ) : null}
      <span className="lh-tool-pill-sep" aria-hidden="true" />
      <span className="lh-tool-pill-slot" ref={setPillSlot} />
    </div>
  );

  // The first text of a page is no layer yet while it is written; the card would stand over it.
  const showEmptyCard = canEdit && page !== null && page.nodes.length === 0 && emptyDismissedFor !== pageId && !textDraft;
  const emptyCard = showEmptyCard ? (
    <section className="lh-empty-canvas" aria-labelledby={emptyTitleId} data-testid="empty-canvas">
      <div className="lh-empty-canvas-head">
        <h2 id={emptyTitleId}>{t("design.emptyCanvas.title")}</h2>
        <CanvasLoadingNote />
      </div>
      <p className="lh-empty-canvas-hint">{t("design.emptyCanvas.hint")}</p>
      <div className="lh-empty-canvas-presets" role="radiogroup" aria-label={t("design.emptyCanvas.choose")}>
        {(
          [
            ["frame", "design.emptyCanvas.frame", "design.emptyCanvas.frameDesc", Frame],
            ["mobile", "design.emptyCanvas.mobile", "design.emptyCanvas.mobileDesc", Smartphone],
            ["desktop", "design.emptyCanvas.desktop", "design.emptyCanvas.desktopDesc", Monitor],
          ] as const
        ).map(([id, titleKey, descKey, Icon]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={emptyPreset === id}
            className="lh-empty-canvas-preset"
            onClick={() => setEmptyPreset(id)}
          >
            <Icon size={18} aria-hidden="true" />
            <strong>{t(titleKey)}</strong>
            <span>{t(descKey)}</span>
          </button>
        ))}
      </div>
      <div className="lh-empty-canvas-actions">
        <Button variant="ghost" size="compact" onClick={() => setEmptyDismissedFor(pageId ?? null)}>
          {t("design.emptyCanvas.dismiss")}
        </Button>
        <Button variant="primary" size="compact" data-autofocus onClick={createFirstFrame}>
          {t("design.emptyCanvas.create")}
        </Button>
      </div>
    </section>
  ) : null;

  const viewMenu = useViewMenu(
    routeRef,
    <>
      <div className="lh-view-group" role="group" aria-label={t("layout.groupAria")}>
        {desktop ? (
          <>
            <ViewSwitch
              on={!leftHidden}
              label={t(layout.leftCollapsed ? "layout.showLeft" : "layout.hideLeft")}
              shortcut={shortcutOf("toggle-left-panel")}
              onClick={layoutActions.toggleLeftPanel}
            >
              {t("layout.leftPanel")}
            </ViewSwitch>
            <ViewSwitch
              on={!rightHidden}
              label={t(layout.rightCollapsed ? "layout.showRight" : "layout.hideRight")}
              shortcut={shortcutOf("toggle-right-panel")}
              onClick={layoutActions.toggleRightPanel}
            >
              {t("layout.rightPanel")}
            </ViewSwitch>
            <ViewSwitch on={focusMode} shortcut={shortcutOf("toggle-focus")} onClick={layoutActions.toggleFocus}>
              {t("layout.focusEnter")}
            </ViewSwitch>
            <ViewSwitch label={t("layout.resetAria")} disabled={layoutIsDefault} onClick={layoutActions.resetLayout}>
              {t("layout.reset")}
            </ViewSwitch>
          </>
        ) : null}
        {canEdit && document ? (
          <ViewSwitch
            on={artworkTheme === "dark"}
            onClick={() => {
              const built = setArtworkThemeCommand({ document, theme: artworkTheme === "light" ? "dark" : "light" });
              if (built.ok) onCommand?.(built.batch);
            }}
          >
            {t("design.artwork.button")}
          </ViewSwitch>
        ) : null}
      </div>
      <details className="lh-view-hints">
        <summary>{t("viewport.helpSummary")}</summary>
        <p>{t("viewport.note")}</p>
      </details>
    </>,
  );

  const viewportPresets =
    canEdit && document ? (
      <>
      {focusMode ? (
        <Button variant="ghost" size="compact" className="lh-focus-exit" onClick={layoutActions.toggleFocus}>
          {t("layout.focusExit")}
        </Button>
      ) : null}
      {/* A panel that was put away leaves a button at its edge: the way back is in sight. */}
      {desktop && !focusMode && layout.leftCollapsed ? (
        <Button variant="ghost" size="compact" className="lh-focus-exit lh-panel-back" aria-label={t("layout.showLeft")} title={t("layout.showLeft")} onClick={layoutActions.toggleLeftPanel}>
          <PanelLeftOpen size={16} aria-hidden="true" />
        </Button>
      ) : null}
      {/* 1440 stands for the page as it was drawn: every frame in its own size. */}
      {narrowCanvas ? (
        <select
          className="lh-width-select"
          aria-label={t("design.viewport.aria")}
          value={widthView === "sync" ? "all" : previewWidthState}
          onChange={(event) => {
            const all = event.target.value === "all";
            setWidthView(all ? "sync" : null);
            if (!all) setPreviewWidthState(Number(event.target.value) as typeof previewWidthState);
          }}
        >
          <option value={1440}>{t("design.viewport.frames")}</option>
          {[320, 390, 768].map((width) => <option key={width} value={width}>{`${width} px`}</option>)}
          <option value="all">{t("widthViews.all")}</option>
        </select>
      ) : (
      <div className="lh-segmented lh-viewport-presets" role="group" aria-label={t("design.viewport.aria")}>
        {/* What the numbers are about. */}
        <span className="lh-viewport-sign" title={t("design.viewport.aria")}><MonitorSmartphone size={15} aria-hidden="true" /></span>
        {([1440, 320, 390, 768] as const).map((width) => (
          <Button
            key={width}
            variant="ghost"
            size="compact"
            title={width === 1440 ? t("design.viewport.framesTitle") : t("design.viewport.widthTitle", { width })}
            aria-pressed={previewWidthState === width}
            onClick={() => setPreviewWidthState(width)}
          >
            {width === 1440 ? t("design.viewport.frames") : width}
          </Button>
        ))}
        <Button
          variant="ghost"
          size="compact"
          className="lh-width-all"
          title={t("widthViews.all")}
          aria-pressed={widthView === "sync"}
          onClick={() => setWidthView((view) => (view === "sync" ? null : "sync"))}
        >
          <Columns3 size={15} aria-hidden="true" />
          <span>{t("widthViews.all")}</span>
        </Button>
      </div>
      )}
      </>
    ) : null;

  const viewedRange = document?.manifest.breakpoints?.find((r) => r.id.value === widthRangeId) ?? null;
  const viewedWidths =
    widthView === "sync" ? SYNC_WIDTHS : widthView === "range" && viewedRange ? [widthForRange(viewedRange)] : null;
  const widthTarget = {
    rangeBoxes: widthView === "range" ? rangeBoxes : null,
    widthRangeId,
    onWidthRangeChange: chooseWidthRange,
    rangeShown: widthView === "range",
    onShowRange: () => setWidthView("range"),
    onArrangeRange: canEdit ? (rangeId: string) => setArrange({ rangeId }) : undefined,
  };

  // The windows of the project, once: its menu shows them and the command palette finds them. What is about the selected
  // layers (names of several at once) stands in the menu of the layers.
  const windowCommands =
    canEdit && document
      ? [
          ...(onRenameProject ? [windowCommand("rename-project", t("design.renameProject"), onRenameProject)] : []),
          windowCommand("import", t("design.import"), openImport),
          windowCommand("assets", t("design.assets"), () => setAssetPanelOpen(true)),
          ...(hasPage && onCommand && !safeMode ? [windowCommand("icons", t("library.tab.icons"), icons.show)] : []),
          windowCommand("batch-rename", t("design.renameText"), () => setRenameOpen(true)),
          windowCommand("find-replace", t("design.findText"), () => setFindOpen(true)),
          windowCommand("replace-color", t("design.replaceColor"), () => setReplaceColor({ color: null })),
          windowCommand("design-system", t("design.checkDesignSystem"), () => setDesignSystem({ initialKey: null })),
          ...(hasPage && !safeMode ? [windowCommand("arrange-width", t("arrangeWidth.command"), () => setArrange({ rangeId: widthRangeId }))] : []),
          windowCommand("export-project", t("design.export"), handleExportLhproj),
          ...(onSiteSettings ? [windowCommand("site-settings", t("siteSettings.title"), onSiteSettings)] : []),
          windowCommand("see-all-components", t("complib.viewAll"), openComponentsView),
          ...(pageActions
            ? [
                windowCommand("duplicate-page", t("command.duplicatePage"), pageActions.duplicate),
                windowCommand("delete-pages", t("command.deletePages"), pageActions.deletePages),
                windowCommand("page-settings", t("pageSettings.title"), pageActions.settings),
              ]
            : []),
          ...(selection.length > 0 ? [windowCommand("move-to-page", t("command.moveToPage"), () => setMoveIds(selection))] : []),
        ]
      : [];
  const menuItem = (id: string) => {
    const { label, run } = windowCommands.find((command) => command.id === id)!;
    return { id, label, icon: <CommandIcon id={id} />, shortcut: shortcutOf(id), onSelect: run };
  };
  // In the bar of the app the menu carries the name of the project; below it the name has a place of its own.
  const projectName = barSlots ? document?.manifest.title.trim() : undefined;
  const projectItems: MenuItem[] =
    canEdit && document
      ? [
          ...(onRenameProject ? [menuItem("rename-project")] : []),
          ...(saveAction ? [{ id: "save", label: t("projectDesign.save"), icon: <CommandIcon id="save" />, shortcut: shortcutOf("save"), disabled: saveAction.disabled, onSelect: saveAction.run }] : []),
          { id: "history", label: t("design.menu.history"), icon: <CommandIcon id="history" />, shortcut: shortcutOf("history"), onSelect: () => openHistory.current?.() },
          ...(editor?.openFile && diskFilesSupported() ? [{ id: "open-file", label: t("command.openFile"), icon: <CommandIcon id="open-file" />, onSelect: () => editor.openFile() }] : []),
          ...(editor?.saveAs ? [{ id: "save-as", label: t("command.saveAs"), hint: diskFilesSupported() ? undefined : t("diskFile.saveAsDownloads"), icon: <CommandIcon id="save-as" />, onSelect: () => editor.saveAs() }] : []),
          { ...menuItem("import"), separatorBefore: true },
          menuItem("assets"),
          menuItem("find-replace"),
          menuItem("replace-color"),
          menuItem("design-system"),
          ...(onSiteSettings ? [menuItem("site-settings")] : []),
          ...(onNavigate ? appItems(t, onNavigate) : []),
        ]
      : [];
  const barMenus = (
    <>
      {canEdit && document ? <ProjectNameMenu name={projectName || undefined} items={projectItems} /> : null}
      {viewMenu.trigger}
    </>
  );
  const exportButton = canEdit && document ? <ExportMenu onDeliver={onDeliver} onProjectFile={handleExportLhproj} /> : null;
  const fileStatus = editor?.diskState ? <DiskFileStatus state={editor.diskState} onAllow={editor.allowDiskFile} /> : null;
  const barActions = (
    <>
      {fileLine ? null : fileStatus}
      {saveAction?.button}
      {canEdit ? (
        <Button variant="ghost" size="compact" className="lh-bar-assistant" aria-label={t("ai.dock.open")} aria-pressed={aiOpen} aria-controls={aiOpen ? "lh-ai-dock" : undefined} title={t("ai.dock.open")} onClick={toggleAiAssist}>
          <Sparkles size={14} aria-hidden="true" />
          <span className="lh-bar-text">{t("ai.dock.open")}</span>
          <span className="lh-bar-short" aria-hidden="true">{t("ai.short")}</span>
        </Button>
      ) : null}
      {previewButton}
      {exportButton}
    </>
  );
  const phoneActions = (
    <>
      {previewButton}
      {exportButton}
      <Menu
        label={t("design.menu.more")}
        triggerClassName="lh-button lh-button--ghost lh-button--compact lh-bar-more"
        triggerContent={<Ellipsis size={18} aria-hidden="true" />}
        items={[
          { id: "view", label: t("design.menu.view"), icon: <Eye size={15} aria-hidden="true" />, onSelect: viewMenu.show },
          ...(canEdit ? [{ id: "ai", label: t("ai.dock.open"), icon: <CommandIcon id="ai-assist" />, onSelect: toggleAiAssist }] : []),
          ...(touchPhone && editor ? [{ id: "palette", label: t("design.menu.commands"), icon: <Command size={15} aria-hidden="true" />, onSelect: () => openPalette.current?.() }] : []),
          ...projectItems.map((item, index) => (index === 0 ? { ...item, separatorBefore: true } : item)),
        ]}
      />
    </>
  );

  return (
    <LivePictureContext.Provider value={livePicture}>
    <CodeEditContext.Provider value={onEdit ? openCode : null}>
    <LiveEditContext.Provider value={liveEdit}>
    <LiveRevisionContext.Provider value={liveRevision}>
    <GradientEditContext.Provider value={gradientEditing}>
      <ColourSourceContext.Provider value={document ?? null}>
      <ComponentSourceContext.Provider value={sourceActions}>
      <ProjectFontsContext.Provider value={openFonts}>
      <SymbolPickerContext.Provider value={openSymbols}>
      <ReplaceFontsContext.Provider value={openReplaceFonts}>
      <SmartSelectionContext.Provider value={{ ...smartSelection, showOnly }}>
      <SelectionValuesRequestContext.Provider value={valuesRequest}>
    <div
      ref={routeRef}
      className={focusMode ? "lh-route lh-design lh-design--focus" : "lh-route lh-design"}
      data-view-menu={viewMenu.open ? "open" : undefined}
    >
      <h1 className="lh-sr-only">{t("design.title")}</h1>
      <p className="lh-sr-only">{t("design.subtitle")}</p>
      {safeMode ? (
        <p className="lh-projects-banner" role="status" data-testid="safe-mode-banner">
          {t("design.safeModeBanner")}
        </p>
      ) : null}
      {barSlots ? (
        <>
          {createPortal(<div className="lh-design-bar" role="group" aria-label={t("design.projectBar.aria")}>{barMenus}</div>, barSlots.lead)}
          {createPortal(<div className="lh-design-bar">{barActions}</div>, barSlots.actions)}
        </>
      ) : (
        <div className="lh-design-bar" role="group" aria-label={t("design.projectBar.aria")}>
          <div ref={panelNames} className="lh-design-panel-controls">
            {(
              [
                ["layers", layersTrigger, "design.controls.layers", Layers],
                ["library", libraryTrigger, "design.controls.library", LibraryBig],
                ["inspector", inspectorTrigger, "design.controls.inspector", SlidersHorizontal],
              ] as const
            ).map(([id, trigger, label, Icon]) => (
              <Button
                key={id}
                ref={trigger}
                variant="ghost"
                size="compact"
                aria-haspopup="dialog"
                aria-expanded={activePanel === id}
                aria-controls={activePanel === id ? drawerId : undefined}
                onClick={() => setActivePanel(id)}
              >
                <Icon className="lh-bar-panel-icon" size={16} aria-hidden="true" />
                <span className="lh-bar-panel-name">{t(label)}</span>
              </Button>
            ))}
          </div>
          {phoneBar ? null : barMenus}
          <span className="lh-design-bar-spacer" />
          {phoneBar ? phoneActions : barActions}
        </div>
      )}
      {fileLine ? fileStatus : null}
      {statusSlot && shownStatus ? createPortal(<span className="lh-statusbar-hint" aria-hidden="true">{shownStatus}</span>, statusSlot) : null}
      <EditorChrome
        editor={editor ?? null}
        canEdit={canEdit}
        selectionCount={selection.length}
        canvasReady={canvasReady}
        tool={tool}
        onTool={setTool}
        canvasActions={canvasActions}
        viewOpenRef={componentsViewOpenRef}
        onOpenCopyProject={onOpenCopyProject}
        clipboard={clipboard.actions}
        onFocusLayers={focusLayersPanel}
        onTokenValues={safeMode ? undefined : openTokenValues}
        onFocusInspector={focusInspectorPanel}
        onSelectionValues={openSelectionValues}
        smartSelection={smartSelection}
        showOnly={showOnly}
        surfaceActions={surfaceActions}
        selectionHasGroup={selectionHasGroup}
        selectionFlags={selectionFlags}
        selectionIsInstance={selectionIsInstance}
        selectionIsText={selectionIsText}
        selectionIsLocked={selectionIsLocked}
        selectionInsideInstance={selectionInsideInstance}
        componentSource={selectedSources.length === 0 ? null : selectedSources.some((item) => item.differs) ? "differs" : "same"}
        onUpdateComponent={sourceActions ? () => sourceActions.update(selectedSources) : undefined}
        onEditComponent={
          sourceActions
            ? () => {
                const chosen = page?.nodes.find((node) => node.id.value === selection[0])?.component_ref?.value;
                if (chosen) sourceActions.edit(chosen);
              }
            : undefined
        }
        onCreateComponent={() => (selection.length === 1 ? createComponent(selection[0]!) : undefined)}
        onSaveAsStyle={canEdit && hasPage ? openSaveAsStyle : undefined}
        onResetToTextStyle={canEdit && hasPage ? resetSelectedToTextStyle : undefined}
        detach={document && pageId && onCommand ? { document, pageId, selection, onCommand, onPreview, onStatus: (message, level) => notifyAsset.current?.(message, level) } : undefined}
        onCopyPng={hasPage ? () => copyPng(selection) : undefined}
        onCopySvg={hasPage ? () => copySvgOf(selection) : undefined}
        onExportPicture={hasPage ? () => exportPictureOf(selection) : undefined}
        onAreaFromSelection={hasPage && onCommand ? areaFromSelection : undefined}
        pageId={pageId}
        assetUrls={assetUrls}
        layoutActions={layoutActions}
        onToggleAiAssist={toggleAiAssist}
        toolbarTarget={pillSlot}
        canvasMenu={canvasMenu}
        windowCommands={windowCommands}
        {...(canEdit && hasPage ? { onInsertComponent: () => openInsert(selection, false) } : {})}
        findComponents={componentCommands}
        openHistoryRef={openHistory}
        openPaletteRef={openPalette}
        shortToolbar={touchPhone && phoneBar}
      />
      {aiOpen && document ? (
        <div
          id="lh-ai-dock"
          ref={dockHost}
        >
          <AiAssistDock
            document={storedDocument!}
            selection={selection}
            assetUrls={assetUrls}
            canEdit={canEdit}
            onCommand={onApply}
            fit={fitProposal}
            onUndo={editor?.undo ? () => editor.undo() : undefined}
            onClose={closeAiAssist}
            loadBrief={assetPersistence?.loadBrief}
            session={assistant}
            onShowLayer={(id) => (page?.nodes.some((node) => node.id.value === id) ? () => setSelection([id]) : undefined)}
          />
        </div>
      ) : null}
      <div
        className="lh-design-workspace"
        data-left={leftHidden ? "hidden" : "shown"}
        data-right={rightHidden && !assistantBeside && !codeBeside ? "hidden" : "shown"}
        style={
          {
            "--lh-left-w": `${layout.leftWidth}px`,
            "--lh-right-w": codeBeside ? "min(620px, 44vw)" : `${assistantBeside ? assistantWidth : layout.rightWidth}px`,
          } as React.CSSProperties
        }
      >
        <aside
          className="lh-design-panel"
          data-panel="layers"
          aria-label={t("design.panel.layersTitle")}
          tabIndex={-1}
          hidden={leftHidden}
        >
          {desktop && !leftHidden ? (
            <PanelResizer
              side="left"
              value={layout.leftWidth}
              min={PANEL_LIMITS.left.min}
              max={PANEL_LIMITS.left.max}
              label={t("layout.resizeLeft")}
              valueText={t("layout.resizeValue", { width: layout.leftWidth })}
              onChange={(width) => updateLayout({ leftWidth: clampPanelWidth("left", width) })}
              onReset={() => updateLayout({ leftWidth: PANEL_LIMITS.left.default })}
            />
          ) : null}
          {pagesHost ? <div className="lh-design-pages" ref={setPagesAsideSlot} /> : null}
          <div
            className="lh-design-panel-tabs"
            role="tablist"
            aria-label={t("design.panel.leftAria")}
            onKeyDown={(event) => {
              if (safeMode) return;
              if (
                event.key === "ArrowLeft" ||
                event.key === "ArrowRight" ||
                event.key === "Home" ||
                event.key === "End"
              ) {
                event.preventDefault();
                const next: LeftTab =
                  event.key === "Home"
                    ? "layers"
                    : event.key === "End"
                      ? "library"
                      : leftTab === "layers"
                        ? "library"
                        : "layers";
                setLeftTab(next);
                (next === "layers" ? layersTabRef.current : libraryTabRef.current)?.focus();
              }
            }}
          >
            <button
              ref={layersTabRef}
              id={`${leftTabsId}-tab-layers`}
              type="button"
              role="tab"
              aria-selected={leftTab === "layers" || safeMode}
              aria-controls={leftTab === "layers" || safeMode ? `${leftTabsId}-panel-layers` : undefined}
              tabIndex={leftTab === "layers" || safeMode ? 0 : -1}
              className={`lh-design-panel-tab ${leftTab === "layers" || safeMode ? "lh-design-panel-tab--active" : ""}`}
              onClick={() => setLeftTab("layers")}
            >
              {t("design.panel.layersTitle")}
            </button>
            {!safeMode ? (
              <button
                ref={libraryTabRef}
                id={`${leftTabsId}-tab-library`}
                type="button"
                role="tab"
                aria-selected={leftTab === "library"}
                aria-controls={leftTab === "library" ? `${leftTabsId}-panel-library` : undefined}
                tabIndex={leftTab === "library" ? 0 : -1}
                className={`lh-design-panel-tab ${leftTab === "library" ? "lh-design-panel-tab--active" : ""}`}
                onClick={() => setLeftTab("library")}
              >
                {t("design.panel.libraryTitle")}
              </button>
            ) : null}
          </div>
          {leftTab === "layers" || safeMode ? (
            <div
              className="lh-design-panel-scroll"
              role="tabpanel"
              id={`${leftTabsId}-panel-layers`}
              aria-labelledby={`${leftTabsId}-tab-layers`}
            >
              <h2 className="lh-sr-only">{t(PANELS.layers.title)}</h2>
              <ViewErrorBoundary
                scope="panel"
                label={t("design.panel.layersErrorLabel")}
                onDownloadRecovery={onDownloadRecovery}
                onSafeMode={handleSafeMode}
                onExitSafeMode={handleExitSafeMode}
              >
                <ViewFaultProbe scope="panel" />
                {outline}
                {tree ?? <p>{t(PANELS.layers.description)}</p>}
              </ViewErrorBoundary>
            </div>
          ) : (
            <div
              className="lh-design-panel-scroll"
              role="tabpanel"
              id={`${leftTabsId}-panel-library`}
              aria-labelledby={`${leftTabsId}-tab-library`}
            >
              <h2 className="lh-sr-only">{t(PANELS.library.title)}</h2>
              <ViewErrorBoundary
                scope="panel"
                label={t("design.panel.libraryErrorLabel")}
                onDownloadRecovery={onDownloadRecovery}
                onSafeMode={handleSafeMode}
                onExitSafeMode={handleExitSafeMode}
              >
                <ViewFaultProbe scope="panel" />
                {hasPage && onCommand ? (
                  <LibraryInPlace>
                    {(ownHost) => (
                      <LibraryPanel
                        wantedSection={wantedSection}
                        onSectionShown={() => setWantedSection(null)}
                        document={document!}
                        pageId={pageId!}
                        selection={selection}
                        onCommand={onCommand}
                        onPreview={onPreview}
                        onSelectionChange={setSelection}
                        onSelectInstances={selectInstances}
                        onDeleteComponent={deleteComponent}
                        onSeeAllComponents={openComponentsView}
                        sceneNodes={projectedNodes}
                        onInsert={insertOnCanvas}
                        onReplaceColor={(color) => setReplaceColor({ color })}
                        loadRenderer={loadRenderer}
                        assetUrls={assetUrls}
                        editorHost={desktop && !rightHidden && !assistantBeside ? tokenEditorHost : ownHost}
                        icons={icons.library}
                      />
                    )}
                  </LibraryInPlace>
                ) : (
                  <p>{t(PANELS.library.description)}</p>
                )}
              </ViewErrorBoundary>
            </div>
          )}
        </aside>
        <section className="lh-design-canvas" aria-label={t("design.canvasAria")}>
          {/* The canvas stays mounted behind the view, inert and hidden, so its camera,
              selection and focus come back as they were and inserts use its live camera. */}
          <div style={componentsViewOpen ? { display: "contents", visibility: "hidden" } : { display: "contents" }} inert={componentsViewOpen || undefined}>
          {!document ? (
            <>
              <div className="lh-canvas-placeholder">
                <p>{t("design.canvasEmpty")}</p>
              </div>
              {toolPill}
            </>
          ) : !pageId || !page ? (
            <>
              <p className="lh-canvas-alert" role="alert">
                {t("design.canvasNeedsPage")}
              </p>
              {toolPill}
            </>
          ) : !onCommand ? (
            <>
              <p className="lh-canvas-alert" role="alert">
                {t("design.canvasNotConnected")}
              </p>
              {toolPill}
            </>
          ) : (
            <ViewErrorBoundary
              scope="renderer"
              label={t("design.panel.rendererLabel")}
              onDownloadRecovery={onDownloadRecovery}
              onSafeMode={handleSafeMode}
                onExitSafeMode={handleExitSafeMode}
            >
              <ViewFaultProbe scope="renderer" />
              <CanvasViewport
                document={document}
                pageId={pageId}
                tool={tool}
                onToolChange={setTool}
                sliceArea={sliceArea}
                onSliceAreaChange={setSliceArea}
                initialCamera={initialCamera}
                onCameraChange={onCameraChange}
                cameraRef={cameraRef}
                selection={selection}
                onShowInspector={focusInspectorPanel}
                onSelectionChange={setSelection}
                guide={guide}
                onGuideChange={setGuide}
                alignTo={alignTo}
                onCommand={onCommand}
                // The switch is a value of the stored document, not an edit of what is shown.
                onDrawEmoji={onProposal && storedDocument ? () => void onProposal({ expected_revision: storedDocument.manifest.revision, operations: [{ kind: "SetFallbackFonts", emoji: true }] }) : undefined}
                onDrawCjk={onProposal && storedDocument ? (cjk) => void onProposal({ expected_revision: storedDocument.manifest.revision, operations: [{ kind: "SetFallbackFonts", cjk }] }) : undefined}
                onPreview={onPreview}
                loadRenderer={loadRenderer}
                bindCommands={bindCommands}
                onMenu={(at) => canvasMenu.current?.(at)}
                focus={focusView.focus}
                changedOutside={focusView.changedOutside}
                onShowAll={focusView.end}
                onSceneChange={setProjectedNodes}
                onTextDraft={setTextDraft}
                onDiagnosticsChange={setRendererDiagnostics}
                widthRangeId={widthRangeId}
                panels={desktop ? `${leftHidden} ${rightHidden} ${dockOpen}` : undefined}
                previewWidth={previewWidthState}
                onPreviewWidthChange={setPreviewWidthState}
                assetUrls={assetUrls}
                assetsLoading={!assetsLoaded}
                onReattachAsset={(nodeId, file) => replacePicture(nodeId, file, false)}
                onDropFiles={(files, at) => void dropFiles(files, at)}
                viewOpen={componentsViewOpen}
                toolbarLead={viewportPresets}
                toolbarEnd={
                  desktop && !focusMode && layout.rightCollapsed && !dockOpen ? (
                    <Button variant="ghost" size="compact" className="lh-focus-exit lh-panel-back" aria-label={t("layout.showRight")} title={t("layout.showRight")} onClick={layoutActions.toggleRightPanel}>
                      <PanelRightOpen size={16} aria-hidden="true" />
                    </Button>
                  ) : null
                }
                onStatus={sayStatus}
                onRescueExport={onDownloadRecovery}
                overlaySaysLoading={showEmptyCard}
                overlay={
                  <>
                    {phoneBar && !dockOpen && tool !== "slice" && tool !== "pencil" ? (
                      <SelectedLayerBar page={page} selection={selection} projectedNodes={projectedNodes} onOpen={() => setActivePanel("inspector")} />
                    ) : null}
                    {toolPill}
                    {emptyCard}
                  </>
                }
              />
            </ViewErrorBoundary>
          )}
          {viewedWidths && hasPage ? (
            <ViewErrorBoundary
              scope="renderer"
              label={t("design.panel.rendererLabel")}
              onDownloadRecovery={onDownloadRecovery}
              onSafeMode={handleSafeMode}
              onExitSafeMode={handleExitSafeMode}
            >
              <WidthViews
                document={document!}
                pageId={pageId!}
                widths={viewedWidths}
                title={
                  widthView === "range" && viewedRange
                    ? t("widthViews.rangeTitle", { name: viewedRange.name })
                    : t("widthViews.allTitle")
                }
                selection={selection}
                onSelectionChange={setSelection}
                onClose={() => setWidthView(null)}
                onBoxes={setRangeBoxes}
                onArrange={widthView === "range" && viewedRange && canEdit ? () => setArrange({ rangeId: viewedRange.id.value }) : undefined}
                loadRenderer={loadRenderer}
                assetUrls={assetUrls}
              />
            </ViewErrorBoundary>
          ) : null}
          </div>
          {componentsViewOpen && document ? (
            <div className="lh-components-view-overlay">
              <ComponentsView document={document} onClose={closeComponentsView} onInsertWithValues={insertWithValues} onOpenSource={openComponentSource} loadRenderer={loadRenderer} assetUrls={assetUrls} />
            </div>
          ) : null}
          {viewMenu.panel}
        </section>
        <aside
          className="lh-design-panel"
          data-panel="inspector"
          aria-label={t("design.panel.inspectorTitle")}
          tabIndex={-1}
          hidden={rightHidden || assistantBeside || codeBeside}
        >
          {desktop && !rightHidden ? (
            <PanelResizer
              side="right"
              value={layout.rightWidth}
              min={PANEL_LIMITS.right.min}
              max={PANEL_LIMITS.right.max}
              label={t("layout.resizeRight")}
              valueText={t("layout.resizeValue", { width: layout.rightWidth })}
              onChange={(width) => updateLayout({ rightWidth: clampPanelWidth("right", width) })}
              onReset={() => updateLayout({ rightWidth: PANEL_LIMITS.right.default })}
            />
          ) : null}
          {/* The form of a library token; while it is here, the properties of the layer wait under it (index.css). */}
          <div className="lh-library-host" ref={setTokenEditorHost} />
          <div className="lh-design-panel-scroll">
          <h2>{t(PANELS.inspector.title)}</h2>
          {hasPage && onCommand ? (
            <ViewErrorBoundary
              scope="inspector"
              label={t("design.panel.inspectorErrorLabel")}
              onDownloadRecovery={onDownloadRecovery}
              onSafeMode={handleSafeMode}
                onExitSafeMode={handleExitSafeMode}
            >
              <ViewFaultProbe scope="inspector" />
              {tool === "slice" ? (
                <SlicePanel
                  document={document!}
                  pageId={pageId!}
                  areaId={sliceArea}
                  onAreaChange={setSliceArea}
                  onCommand={onCommand}
                  onFromSelection={selection.length > 0 ? areaFromSelection : undefined}
                  files={() => picturedFiles(document!, pageId!, assetUrls)}
                />
              ) : (
                <IconSwapContext.Provider value={icons.ask}>
                <CopyLookContext.Provider value={clipboard.actions.copyStylePiece}>
                  <InspectorPanel
                    document={writing?.document ?? document!}
                    pageId={pageId!}
                    selection={writing?.selection ?? selection}
                    onCommand={onCommand}
                    onPreview={onPreview}
                    onSelectionChange={setSelection}
                    guide={guide}
                    onGuideChange={setGuide}
                    onArrange={(action) => canvasActions.current?.arrange(action)}
                    onFitFill={(how) => canvasActions.current?.fitFill(how)}
                    onRepeat={(columns, rows, gap) => canvasActions.current?.repeatLayer(columns, rows, gap)}
                    onArrangeByLinks={() => canvasActions.current?.arrangeByLinks()}
                    alignTo={alignTo}
                    onAlignToChange={setAlignTo}
                    onSelectInstances={selectInstances}
                    projectedNodes={projectedNodes}
                    rendererDiagnostics={rendererDiagnostics}
                    assets={pictureAssets}
                    assetBytes={assetBytes}
                    onReplacePicture={(nodeId, file) => replacePicture(nodeId, file, true)}
                    onReplaceInstancePicture={(instanceId, key, file) => replaceInstancePicture(instanceId, key, file)}
                    exportFiles={() => picturedFiles(document!, pageId!, assetUrls)}
                    onStatus={sayStatus}
                    {...widthTarget}
                  />
                </CopyLookContext.Provider>
                </IconSwapContext.Provider>
              )}
              <EditAuditPanel
                store={editAudit}
                document={document!}
                pageId={pageId!}
                onSelect={setSelection}
                onCommand={onCommand}
                loadRenderer={loadRenderer}
                onOpenDesignSystem={(key) => setDesignSystem({ initialKey: key })}
              />
            </ViewErrorBoundary>
          ) : (
            <p>{inspectorText}</p>
          )}
          </div>
        </aside>
        {codeOpen ? (
          <React.Suspense fallback={null}>
            <CodeEditor
              key={codeFrame}
              document={storedDocument!}
              frameId={codeFrame!}
              full={!desktop}
              onPreview={showCode}
              onApply={onCommand!}
              onClose={() => setCodeFrame(null)}
            />
          </React.Suspense>
        ) : null}
      </div>
      {panel && (
        <Drawer
          isOpen
          sheet={phoneBar}
          title={t(panel.title)}
          drawerId={drawerId}
          onClose={closePanel}
          triggerRef={
            activePanel === "layers"
              ? layersTrigger
              : activePanel === "library"
                ? libraryTrigger
                : inspectorTrigger
          }
        >
          {activePanel === "layers" && hasPage ? (
            <ViewErrorBoundary
              scope="panel"
              label={t("design.panel.layersErrorLabel")}
              onDownloadRecovery={onDownloadRecovery}
              onSafeMode={handleSafeMode}
                onExitSafeMode={handleExitSafeMode}
            >
              <ViewFaultProbe scope="panel" />
              {pagesHost ? <div className="lh-design-pages" ref={setPagesDrawerSlot} /> : null}
              {outline}
              <LayerTree
                document={document!}
                pageId={pageId!}
                selection={selection}
                onSelectionChange={setSelection}
                onOutlineStroke={(ids) => surfaceActions.runFor(ids, "outline-stroke")}
                onFlatten={(ids) => surfaceActions.runFor(ids, "flatten")}
                outlineReason={surfaceActions.unavailable["outline-stroke"] ?? null}
                flattenReason={surfaceActions.unavailable.flatten ?? null}
                onCommand={onCommand}
                onPreview={onPreview}
                sceneNodes={projectedNodes}
                onMoveToPage={canEdit ? setMoveIds : undefined}
                onSelectOnCanvas={selectOnCanvas}
                clipboard={clipboard.actions}
                onCreateComponent={createComponent}
                onReplaceWithComponent={(ids) => openInsert(ids, true)}
                onCopyPng={copyPng}
                onCopySvg={copySvgOf}
                onExportPicture={exportPictureOf}
                focus={focusView.focus}
                changedOutside={focusView.changedOutside}
                onShowAll={focusView.end}
              />
            </ViewErrorBoundary>
          ) : activePanel === "library" && hasPage && onCommand ? (
            safeMode ? (
              <p role="status">{t("design.libraryDisabledSafeMode")}</p>
            ) : (
              <ViewErrorBoundary
                scope="panel"
                label={t("design.panel.libraryErrorLabel")}
                onDownloadRecovery={onDownloadRecovery}
                onSafeMode={handleSafeMode}
                onExitSafeMode={handleExitSafeMode}
              >
                <ViewFaultProbe scope="panel" />
                <LibraryInPlace>
                  {(ownHost) => (
                    <LibraryPanel
                        wantedSection={wantedSection}
                        onSectionShown={() => setWantedSection(null)}
                      document={document!}
                      pageId={pageId!}
                      selection={selection}
                      onCommand={onCommand}
                      onPreview={onPreview}
                      onSelectionChange={setSelection}
                      onSelectInstances={selectInstances}
                        onDeleteComponent={deleteComponent}
                        onSeeAllComponents={openComponentsView}
                      sceneNodes={projectedNodes}
                      onInsert={(...layer) => {
                        const fault = insertOnCanvas(...layer);
                        // The drawer lies over the place where the layer went.
                        if (fault === null) closePanel();
                        return fault;
                      }}
                      onReplaceColor={(color) => {
                        closePanel();
                        setReplaceColor({ color });
                      }}
                      loadRenderer={loadRenderer}
                      assetUrls={assetUrls}
                      editorHost={ownHost}
                      icons={{
                        ...icons.library,
                        onChoose: (drawing) => {
                          const fault = icons.library.onChoose(drawing);
                          // The drawer lies over the icon that changed.
                          if (fault === null) closePanel();
                          return fault;
                        },
                      }}
                    />
                  )}
                </LibraryInPlace>
              </ViewErrorBoundary>
            )
          ) : activePanel === "inspector" && hasPage && onCommand ? (
            <ViewErrorBoundary
              scope="inspector"
              label={t("design.panel.inspectorErrorLabel")}
              onDownloadRecovery={onDownloadRecovery}
              onSafeMode={handleSafeMode}
                onExitSafeMode={handleExitSafeMode}
            >
              <ViewFaultProbe scope="inspector" />
              {tool === "slice" ? (
                <SlicePanel
                  document={document!}
                  pageId={pageId!}
                  areaId={sliceArea}
                  onAreaChange={setSliceArea}
                  onCommand={onCommand}
                  onFromSelection={selection.length > 0 ? areaFromSelection : undefined}
                  files={() => picturedFiles(document!, pageId!, assetUrls)}
                />
              ) : (
                <IconSwapContext.Provider value={icons.ask}>
                <CopyLookContext.Provider value={clipboard.actions.copyStylePiece}>
                  <InspectorPanel
                    document={document!}
                    pageId={pageId!}
                    selection={selection}
                    onCommand={onCommand}
                    onPreview={onPreview}
                    onSelectionChange={setSelection}
                    guide={guide}
                    onGuideChange={setGuide}
                    onArrange={(action) => canvasActions.current?.arrange(action)}
                    onFitFill={(how) => canvasActions.current?.fitFill(how)}
                    onRepeat={(columns, rows, gap) => canvasActions.current?.repeatLayer(columns, rows, gap)}
                    onArrangeByLinks={() => canvasActions.current?.arrangeByLinks()}
                    alignTo={alignTo}
                    onAlignToChange={setAlignTo}
                    onSelectInstances={selectInstances}
                    projectedNodes={projectedNodes}
                    rendererDiagnostics={rendererDiagnostics}
                    assets={pictureAssets}
                    assetBytes={assetBytes}
                    onReplacePicture={(nodeId, file) => replacePicture(nodeId, file, true)}
                    onReplaceInstancePicture={(instanceId, key, file) => replaceInstancePicture(instanceId, key, file)}
                    exportFiles={() => picturedFiles(document!, pageId!, assetUrls)}
                    onStatus={sayStatus}
                    {...widthTarget}
                  />
                </CopyLookContext.Provider>
                </IconSwapContext.Provider>
              )}
              <EditAuditPanel
                store={editAudit}
                document={document!}
                pageId={pageId!}
                onSelect={setSelection}
                onCommand={onCommand}
                loadRenderer={loadRenderer}
                onOpenDesignSystem={(key) => setDesignSystem({ initialKey: key })}
              />
            </ViewErrorBoundary>
          ) : (
            <p>{activePanel === "inspector" ? inspectorText : t(panel.description)}</p>
          )}
        </Drawer>
      )}
      {canEdit && document && pageId ? (
        <>
          <BatchRenameDialog
            sceneNodes={projectedNodes}
            open={renameOpen}
            document={document}
            pageId={pageId}
            selection={selection}
            onCommand={onCommand!}
            onClose={() => setRenameOpen(false)}
            onStatus={(message) => editor?.notify?.(message)}
          />
          <MoveToPageDialog
            open={moveIds}
            document={document}
            pageId={pageId}
            sceneNodes={projectedNodes}
            onCommand={onCommand!}
            onClose={() => setMoveIds(null)}
            onDone={(message) => {
              setMoveIds(null);
              setSelection([]);
              editor?.notify?.(message, "done");
            }}
          />
          <ReplaceColorDialog
            open={replaceColor !== null}
            color={replaceColor?.color}
            document={document}
            onCommand={onCommand!}
            onClose={() => setReplaceColor(null)}
            onStatus={(message) => {
              editor?.notify?.(message, "done");
            }}
          />
          <DesignSystemDialog
            open={designSystem !== null}
            document={document}
            initialKey={designSystem?.initialKey ?? null}
            onCommand={onCommand!}
            onClose={() => setDesignSystem(null)}
            onStatus={(message) => {
              editor?.notify?.(message, "done");
            }}
            onSelectPlace={(place) => {
              // The place may stand on another page: go to its page first, as find & replace does.
              if (place.holderId === pageId) setSelection([place.nodeId]);
              else onOpenLayer?.(place.holderId, place.nodeId);
              setDesignSystem(null);
            }}
          />
          <FindReplaceDialog
            sceneNodes={projectedNodes}
            open={findOpen}
            document={document}
            pageId={pageId}
            selection={selection}
            onCommand={onCommand!}
            onPreview={onPreview}
            onClose={() => setFindOpen(false)}
            onReplaceColor={() => {
              setFindOpen(false);
              setReplaceColor({ color: null });
            }}
            onStatus={(message) => editor?.notify?.(message)}
          />
        </>
      ) : null}
      {arrange && canEdit && storedDocument && pageId && onProposal ? (
        <ArrangeWidthDialog
          document={storedDocument}
          pageId={pageId}
          rangeId={arrange.rangeId}
          selection={selection}
          assetUrls={assetUrls}
          loadRenderer={loadRenderer}
          onApply={onProposal}
          onApplied={(rangeId, rootId) => {
            setArrange(null);
            const page = storedDocument.manifest.pages.find((item) => item.id.value === pageId);
            // The width view shows the screen of the selection: keep it when it is in the arranged one.
            if (page && screenRootId(page, selection[0]) !== rootId) setSelection([rootId]);
            chooseWidthRange(rangeId);
          }}
          onShowLayer={(id) => {
            setArrange(null);
            setSelection([id]);
          }}
          onClose={() => setArrange(null)}
        />
      ) : null}
      {clipboard.dialog}
      {pictureLayers && document && pageId ? (
        <PictureExportDialog
          document={document}
          pageId={pageId}
          source={{ kind: "layers", layer_ids: pictureLayers }}
          assets={() => picturedFiles(document, pageId, assetUrls)}
          onClose={() => setPictureLayers(null)}
        />
      ) : null}
      {fontsDialog}
      {symbolPicker}
      {sourceDialog}
      {document && canEdit ? (
        <InsertComponentDialog open={insertOpen} document={document} onClose={closeInsert} onInsert={insertComponent} onReplace={replaceComponent} replaceNodeIds={replaceIds} replaceTitle={replaceTitle} assetUrls={assetUrls} />
      ) : null}
      {savingStyleNode && document && onCommand ? (
        <SaveStyleDialog
          node={savingStyleNode}
          onClose={() => setSavingStyleNode(null)}
          apply={(operations, message) => {
            const applied = onCommand({ expected_revision: document.manifest.revision, operations });
            if (applied.ok) editor?.notify?.(message, "done");
            return applied.ok;
          }}
        />
      ) : null}
      <ImportWizard
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        onImport={handleImport}
      />
      <AssetPanel
        isOpen={assetPanelOpen}
        onClose={() => setAssetPanelOpen(false)}
        assets={pictureAssets}
        onManageFonts={
          openFonts
            ? () => {
                setAssetPanelOpen(false);
                openFonts();
              }
            : undefined
        }
        usages={usages}
        currentPageId={pageId}
        onShowUsage={(nodeId) => {
          setSelection([nodeId]);
          setAssetPanelOpen(false);
        }}
        onPlace={(asset) => placeAsset(asset)}
        versions={
          assetPersistence && document && onCommand
            ? {
                document,
                bytesOf: (sha256) => assetBytes[sha256],
                save: async (draft) => {
                  assetEpoch.current += 1;
                  const saved = await assetPersistence.save(draft);
                  if (!saved.ok) throw new Error(assetErrorText(saved.error));
                  const entry = panelAsset(saved.value);
                  rememberAsset(entry, saved.value.bytes);
                  return entry;
                },
                apply: (change) => {
                  const result = onCommand({ expected_revision: document.manifest.revision, operations: change.operations });
                  return result.ok ? null : commandErrorText(result.error);
                },
              }
            : undefined
        }
        onImport={() => {
          // Both are modal drawers at the same z-level: close the browser so the wizard is
          // on top and focus returns to the Assets button when the wizard closes.
          setAssetPanelOpen(false);
          openImport();
        }}
        onRemove={(sha256) => {
          void (async () => {
            if (assetPersistence) {
              assetEpoch.current += 1;
              const removed = await assetPersistence.remove(sha256);
              if (!removed.ok) {
                notifyAsset.current?.(assetErrorText(removed.error));
                return;
              }
            }
            setAssetBytes((prev) => {
              const next = { ...prev };
              delete next[sha256];
              return next;
            });
            setAssets((prev) => prev.filter((item) => item.sha256 !== sha256));
          })();
        }}
      />
    </div>
      </SelectionValuesRequestContext.Provider>
      </SmartSelectionContext.Provider>
      </ReplaceFontsContext.Provider>
      </SymbolPickerContext.Provider>
      </ProjectFontsContext.Provider>
      </ComponentSourceContext.Provider>
      </ColourSourceContext.Provider>
    </GradientEditContext.Provider>
    </LiveRevisionContext.Provider>
    </LiveEditContext.Provider>
    </CodeEditContext.Provider>
    </LivePictureContext.Provider>
  );
};

function assetErrorText(error: StorageError): string {
  switch (error.code) {
    case "VALIDATION":
    case "SECURITY_VIOLATION":
      return translateNow("design.asset.err.invalid");
    case "QUOTA_EXCEEDED":
      return translateNow("design.asset.err.quota");
    case "TAB_CONFLICT":
      return translateNow("design.asset.err.tabConflict");
    case "REVISION_CONFLICT":
      return translateNow("design.asset.err.revision");
    case "NOT_FOUND":
      return translateNow("design.asset.err.notFound");
    case "TRANSACTION_ABORTED":
      return translateNow("design.asset.err.aborted");
    default:
      return translateNow("design.asset.err.other");
  }
}

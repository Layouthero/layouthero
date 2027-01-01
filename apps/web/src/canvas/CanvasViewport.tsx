import { unexpectedErrorText } from "../i18n/commandErrors.ts";
import * as React from "react";
import { useSaid } from "../components/saidAt.ts";
import { flushSync } from "react-dom";
import { Maximize, Minus, Plus, SquareDashedMousePointer } from "lucide-react";
import { pluralLayers, useI18n, type Locale } from "../i18n/index.ts";
import { layerLabel, layerWord } from "../i18n/shownName.ts";
import { layerKindText } from "../i18n/layerKind.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { ariaShortcut, buildEditorCommands, defaultShortcutFor, formatShortcut, isMacPlatform } from "../editor/commands.ts";
import { createKeyDispatcher } from "../editor/keyDispatch.ts";
import { eventToCombo, ownCommandsFor, resolveBinding } from "../editor/keymap.ts";
import { getKeymapSnapshot, useKeymap } from "../preferences.ts";
import { withHiddenCopies, DEFAULT_ICON_SIZE, DEFAULT_LINE_THICKNESS, DEFAULT_SHAPES, iconLayer, type IconDrawing, type TextLanguage, textLanguageOf } from "@layouthero/core";
import type { ApplyResult, ClipboardPagePlace, CommandResult, CornerRadii, Document, Node, Operation, Page, PreviewResult, TextBody } from "@layouthero/core";
import { CommandError, PINNED_FONT_ID, componentsInUse, effectiveArtworkTheme, resolveNodeCorners, resolveNodeTypography, runsOf,
  carryListItems,
  listItemsOf,
  nodeForRange,
  projectedRangeId,
  type TextListItem, textLineHeightOf, toJson, type StyledRange,
  seenLayer,
  documentHasCjkText,
  documentHasEmojiText,
} from "@layouthero/core";
import { sceneKeyOf } from "./sceneKey.ts";
import {
  RenderDevice,
  RendererSync,
  type RenderRegion,
  type RendererDiagnostic,
  type RendererScene,
  type RustRenderer,
  type SyncReason,
} from "@layouthero/renderer";

const NO_DIAGNOSTICS: readonly RendererDiagnostic[] = [];
import { resolveBackingStore } from "./backingStore.ts";
import { autoFitReason, centerCameraOn, closeUpOf, fitBounds, intoView, nextZoomStep, normalizeRect, panBy, readableFrame, screenToWorld, worldToScreen, zoomAtPoint, type AutoFitView } from "./camera.ts";
import { detectPlatform, resolvePlatformWheel, type GestureStamp } from "./platformGestures.ts";
import "./canvas.css";
import { DEFAULT_TEXT_FONT_SIZE, createNodeCommand, nextEllipseName, nextFrameName, nextRectName, nextTextName } from "./frameCommand.ts";
import { CORNERS, HANDLES, SIDES, handleAt, handlesFor } from "./resizeHandles.ts";
import { createInstanceCommand } from "./componentCommand.ts";
import { draggedComponent, type DraggedComponent } from "./libraryDrag.ts";
import { draggedIcon } from "./iconDrag.ts";
import { colourAt, editorColours, freeSpot, iconInk, newLayerPaint, placeAt, putInFrame, sizeInPlace, spotAt, spotInModes, type FreeSpot, type InsertOnCanvas, type NewLayerPlace } from "./newLayer.ts";
import { engineFontFamily, followProjectFaces, loadEngineFaces } from "./engineFaces.ts";
import { FONT_LINE_RATIO, drawnText, primeProjectFontMetricsFromDataUrl } from "./textParagraphCommand.ts";
import { newTextOperations, type TextDraft } from "./newText.ts";
import { InlineTextEditor } from "./InlineTextEditor.tsx";
import { CanvasNotes } from "./CanvasNotes.tsx";
import { ManyOutlines } from "./ManyOutlines.tsx";
import { MissingGlyphNotice } from "./MissingGlyphNotice.tsx";
import { useMediaQuery } from "../components/useMediaQuery.ts";
import { hexOf } from "../components/colour.ts";
import { GradientHandles } from "./GradientHandles.tsx";
import { ShapeDraft } from "./ShapeDraft.tsx";
import { ShapeHandles } from "./ShapeHandles.tsx";
import { createShapeCommand, isShapeTool, nextNumber, type ShapeTool } from "./shapeTools.ts";
import { useShapeConvert } from "./useShapeConvert.tsx";
import { readOpacityKey, type FirstDigit } from "./opacityKeys.ts";
import { opacityCommand } from "./opacityCommand.ts";
import { swapPaintOperations } from "./swapPaint.ts";
import { RefusedTextNotice, useRefusedText, type InlineEditSession } from "./RefusedTextNotice.tsx";
import { updateNodeCommand } from "./nodeCommand.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { appendSymbolOperation, newSymbolNode, symbolNameFor, type SymbolChoice } from "./symbolCommands.ts";
import {
  deepHitStack,
  enterGroupHit,
  exitSelectionToParent,
  nextDeepHit,
  type DeepHit,
} from "./deepSelect.ts";
import { autoLayoutCommand } from "./autoLayout.ts";
import { LinkBadge } from "./LinkBadge.tsx";
import { describeLinkTarget, linkBadgeFor } from "./linkFieldLogic.ts";
import { setFlagCommand } from "./nodeCommand.ts";
import { groupSelectionCommand, makeWorld, stackCommand, ungroupSelectionCommand, worldRect, type StackMove } from "./hierarchyCommand.ts";
import { centreOf, turnedBounds, uprightPoint } from "./turnedBox.ts";
import { draggedRadius, hasCorners, radiiWith, roundingHandles, type Corner } from "./cornerRounding.ts";
import { buildRadiiCommand, DEFAULT_CORNERS } from "./surfaceEdit.ts";
import { onFontKept, unionBounds } from "@layouthero/renderer";
import { withFittedGroups } from "./groupFit.ts";
import { canvasEdits } from "./drawnRange.ts";
import { limitsOf, resizeLayers } from "./keyResize.ts";
import { createKeyStep } from "./keyStep.ts";
import { sceneBoxes } from "./shownGeometry.ts";
import { nudgeLayers, type KeyMoveResult } from "./nudge.ts";
import { frameToShow, jumpCamera, readingOrder } from "./frameOrder.ts";
import { useZoomTool } from "./zoomTool.tsx";
import { ZoomMenu, type ZoomMenuItem } from "./ZoomMenu.tsx";
import { resizeOperations, scaledRect, settledTurn, turnOperations, turnedBy, turnedRect, type TurnedRect } from "./scaleLayers.ts";
import { pastePlace, type PastePlace, type PasteRequest } from "./pastePlace.ts";
import { copyIds, duplicateSelectionCommand, type DuplicateMemory } from "./duplicate.ts";
import { guideGaps, measureBetween, type Measurement } from "./measure.ts";
import { Minimap } from "./Minimap.tsx";
import {
  allBeside,
  boundsForIds,
  boundsForPage,
  describeSelectionBlock,
  marqueeSelectable,
  placeWithoutPicture,
  selectionBlock,
  selectionBlockIn,
  toggleSelection,
  topmostIds,
  topmostSelectable,
  type MarqueeMode,
  type SelectBlockReason,
} from "./selection.ts";
import { computeResizedRect, drawnRect, heldAtLimits, resizedFromCentre, resizeTurnedRect, roundCoord, withProportions } from "./resizeRect.ts";
import {
  snapMoveRect,
  snapPoint,
  snapResizeRect,
  type SnapBox,
  type SnapGuide,
  type SnapHandle,
  isSnapOverride,
} from "./snap.ts";
import { canvasSurfaceForPage } from "./surface.ts";
import {
  PLAIN_GRID,
  cameraOnGrid,
  deviceGrid,
  engineRegion,
  keepRenderWindow,
  needsRenderWindow,
  renderWindowForCamera,
  sameRenderWindow,
  screenScale,
  visibleWorldRect,
  windowScale,
  type DeviceGrid,
  type RenderWindow,
} from "./renderRegion.ts";

/** Quiet time after the last zoom before the page is drawn at the new scale (PF12). */
const WINDOW_SETTLE_MS = 90;
/** Upper bound on how long continuous zooming may show the picture of another scale. */
const WINDOW_SETTLE_MAX_MS = 400;
import { translateNow } from "../i18n/index.ts";
import { collectVisibleLayoutGrids } from "./layoutGrid.ts";
import { collectGuideLines } from "./guideLines.ts";
import { useGuideTool } from "./guideTool.tsx";
import { useSpacingTool } from "./spacingTool.tsx";
import { MarginBand } from "./MarginBand.tsx";
import { useGridTrackTool } from "./gridTrackTool.tsx";
import { fitOrFill, sidesAt, type Axes } from "./fitFill.ts";
import { linkArrangeCommand } from "./linkArrange.ts";
import { repeatCommand } from "./duplicate.ts";
import { findGuide, type GuideRef } from "./guideEdit.ts";
import { getViewPreferences, newFrameGrids, setViewPreferences, useViewPreferences } from "./viewPreferences.ts";
import { GuideOverlay, LayoutGridOverlays, turnStyle } from "./GridOverlays.tsx";
import { canvasSnapTargets, siblingBoxes } from "./canvasSnapTargets.ts";
import { byStart, equalMarks, equalSnap, neighborsOn } from "./equalSpacing.ts";
import { Rulers } from "./Rulers.tsx";
import { PrototypeOverlay } from "./prototypeOverlay.tsx";
import { FrameNames, frameNamesRoom, visibleRoots } from "./FrameNames.tsx";
import { SlotOutlines, slotOutlines } from "./SlotOutlines.tsx";
import { VariantGridLabels } from "./VariantGridLabels.tsx";
import { chipInView, chipPlaces, type ChipPlace, type ChipSpot } from "./sizeChip.ts";
import { byId } from "./byId.ts";
import { focusPage, hiddenInFocus, type Focus } from "./focus.ts";
import { FocusBanner } from "./FocusBanner.tsx";
import { leftOutText, splitChangeable, flagToggle, withLeftOut } from "./changeable.ts";
import { shownPage } from "./drawnRange.ts";
import { movedBoxes } from "./movedBoxes.ts";
import { collectVisibleBaselineGrids } from "./baselineGrid.ts";
import {
  buildOutlineSceneNodes,
  collectOutlineShapes,
  pickOutlineStrokeHit,
} from "./outline.ts";
import {
  PIXEL_GRID_MIN_ZOOM,
  buildPixelPreviewDocument,
  computePixelGridLines,
  isPixelPreviewSceneValid,
  normalizeSceneBoxesFromRaster,
  targetRasterSize,
  type PixelPreviewScale,
} from "./pixelPreview.ts";
import { PointerFrameQueue } from "./frameQueue.ts";
import { dropCommand } from "./dropCommand.ts";
import { dropFinder, drawnBoxes, placedByParent, type DropFinder, type PageLine } from "./dropTarget.ts";
import { previewDocument } from "./previewDocument.ts";
import { LivePictureContext } from "./livePicture.ts";
import {
  collectImageLayers,
  collectInstanceImageLayers,
  documentImageLayerAssets,
  prepareImageLayers,
  releaseAssetImages,
  releaseImageLayerScope,
  subscribeImageRedraw,
  supplyImageLayers,
} from "./assetLayers.ts";
import { collectImageFills, documentImageFillAssets } from "./imageFills.ts";
import { cpuFallbackAvailable, isCanvasContextLost } from "./contextRecovery.ts";
import { documentFontAssets, syncRendererAssets, type RendererAssetEntry } from "./rendererAssets.ts";
import type { Camera, CanvasBatch, CanvasTool, Rect, SceneBox } from "./types.ts";
import { usePenTool } from "./penTool.tsx";
import { useSliceTool } from "./slice/sliceTool.tsx";
import { usePencilTool } from "./pencilTool.tsx";
import { drawnPaths } from "./drawnPath.ts";
import { usePathEdit } from "./pathEditTool.tsx";
import { useNetworkEdit } from "./networkEditTool.tsx";
import { loadCanvasRenderer } from "./wasmArtifact.ts";
import { bitmapAttrSize } from "./bitmapSize.ts";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { CanvasLoading, CanvasLoadingNote } from "./CanvasLoading.tsx";
import { PICTURE_ACCEPT } from "../components/pictureFile.ts";
import { ARRANGE_COMMANDS } from "./arrangeCommands.ts";
import { buildArrange, type ArrangeAction } from "./arrange.ts";
import { lastKeyWasTab } from "./lastKey.ts";

const DRAG_THRESHOLD_PX = 3;
/** From what is fitted to the edges of the free canvas. */
const FIT_PADDING = 24;
/** What the size label under a chosen layer needs besides the padding, so that the tools do not cover it. */
const SIZE_LABEL_ROOM = 10;
/** The least part of the page that is shown over an open panel of a phone. */
const CLOSE_UP = { width: 560, height: 160 };
const HIT_LIST = { width: 240, maxHeight: 280 };
/**
 * On a page with more layers than this a layer that is dragged over a frame shows itself on top of the page until it
 * is dropped. A smaller page is laid out within one frame of the screen, so there it shows inside the frame at once.
 */
const LIVE_PARENT_LAYERS = 1500;
/** The frames of more chosen layers than this are one drawing. */
const MANY_OUTLINES = 256;
/** The height of the first line of a new text, in document px. */
const NEW_TEXT_LINE = Math.round(DEFAULT_TEXT_FONT_SIZE * FONT_LINE_RATIO);
const EMPTY_ASSET_URLS: Readonly<Record<string, string>> = {};

/** The pointer moves by whole units: the fractions that the zoom adds are no one's choice. Mod held keeps them. */
const aimed = (value: number, free: boolean): number => (free ? roundCoord(value) : Math.round(value));

interface Drag {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** A layer that is being drawn. */
interface Draft extends Drag {
  /** Shift: equal sides. Alt: the start is the centre. */
  square: boolean;
  centred: boolean;
  startClientX: number;
  startClientY: number;
}

/** The size of a frame or shape that a click places, in document px. */
const CLICKED_SIZE = 100;
/** Between files that were let go on the canvas together. */
const DROPPED_GAP = 24;

/** What a drag of layers has to know about the page. */
interface MoveDrop {
  document: Document;
  nodes: readonly SceneBox[];
  /** The dragged layers without those that lie in another of them, and the box around them. */
  tops: string[];
  /** Those with the locked and hidden ones, which stay: the drop counts them. */
  chosen: string[];
  box: Rect;
  /** Where the layers can go, and where their copies can: an original keeps its place next to its copy. */
  moving: DropFinder;
  copying: DropFinder;
  /** The frame under the pointer when it went down. */
  from: string | null;
  copyOf: (sourceId: string) => string | undefined;
  /** The drag has crossed a frame on a large page: its layers stay on top of the page in the picture. */
  loose?: boolean;
  /** The layers of the parent the drag is in, for the equal distances; kept while the parent, the view and Alt are the same. */
  siblings?: { parentId: string | null; camera: Camera; copying: boolean; sorted: ReturnType<typeof byStart> };
}

type PointerGesture =
  | {
      kind: "move";
      pointerId: number;
      nodeId: string;
      startClientX: number;
      startClientY: number;
      startWorld: { x: number; y: number };
      /** Every dragged layer; `nodeId` is the one under the pointer. */
      nodeIds: string[];
      moved: boolean;
      /** What the press does when the pointer does not move: a click. */
      click?: () => void;
      /** Read when the drag begins, and again when the document or its picture changes under it. */
      drop?: MoveDrop;
      lastWorld?: { x: number; y: number };
      /** UX06: Alt state at the latest pointer/key event. Alt at release = duplicate-and-move. */
      lastAltKey?: boolean;
      /** Shift keeps the drag on one axis. */
      lastShiftKey?: boolean;
      /** UX06: Mod state at the latest pointer event = snap override. */
      lastSnapOverride?: boolean;
    }
  | {
      kind: "resize";
      pointerId: number;
      /** One layer, or all of a selection inside one common box. */
      boxes: ReadonlyMap<string, TurnedRect>;
      handle: SnapHandle;
      startClientX: number;
      startClientY: number;
      startWorld: { x: number; y: number };
      initialRect: Rect;
      moved: boolean;
      lastWorld?: { x: number; y: number };
      /** Shift keeps the proportions (a picture keeps them by itself, there Shift lets go), Alt keeps the centre. */
      lastShiftKey?: boolean;
      lastAltKey?: boolean;
      lastSnapOverride?: boolean;
    }
  | {
      kind: "turn";
      pointerId: number;
      boxes: ReadonlyMap<string, TurnedRect>;
      startClientX: number;
      startClientY: number;
      startWorld: { x: number; y: number };
      /** The common box, and its middle that the layers turn around. */
      initialRect: Rect;
      base: number;
      moved: boolean;
      /** What the press does when the pointer does not move: a click on what lies there. */
      click: () => void;
      lastWorld?: { x: number; y: number };
      lastShiftKey?: boolean;
      lastAltKey?: boolean;
      lastSnapOverride?: boolean;
    }
  | {
      /** A drag of a round handle inside the box: the radius of its corners. */
      kind: "round";
      pointerId: number;
      node: Node;
      box: TurnedRect;
      corner: Corner;
      corners: CornerRadii;
      startClientX: number;
      startClientY: number;
      startWorld: { x: number; y: number };
      moved: boolean;
      click: () => void;
      lastWorld?: { x: number; y: number };
      lastShiftKey?: boolean;
      /** Alt rounds this corner alone. */
      lastAltKey?: boolean;
      lastSnapOverride?: boolean;
    }
  | {
      kind: "marquee";
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startWorld: { x: number; y: number };
      moved: boolean;
      /** D42: Shift+drag on empty canvas adds the boxed layers to `baseSelection`. */
      additive: boolean;
      baseSelection: string[];
    };

/** What the last projection did, for the read-only probe and for tests (D07). */
interface RenderTrace {
  patches: number;
  reopens: number;
  /** Pictures of a drag in progress; they are counted in neither of the two. */
  previews: number;
  last: {
    mode: "full" | "patch";
    reason?: SyncReason | "legacy";
    detail?: string;
    fullRedraw: boolean;
    dirtyRects: number;
    pixelsRedrawn: number;
  } | null;
}

/** The inputs outside the document that decide whether the retained session still matches. */
interface RenderKeyParts {
  documentId: string;
  pageId: string;
  rasterScale: number;
  assetVersion: number;
}

function renderKeyOf(parts: RenderKeyParts): string {
  return `${parts.documentId}|${parts.pageId}|${parts.rasterScale}|${parts.assetVersion}`;
}

/** Plain words for a re-open, given what changed since the previous projection. */
function describeReopen(
  reason: SyncReason | undefined,
  detail: string | undefined,
  previous: RenderKeyParts | null,
  next: RenderKeyParts,
): string | undefined {
  if (reason !== "context") return detail;
  if (!previous) return "first projection";
  if (previous.documentId !== next.documentId) return "document switch";
  if (previous.pageId !== next.pageId) return "page switch";
  if (previous.rasterScale !== next.rasterScale) return "pixel preview scale changed";
  if (previous.assetVersion !== next.assetVersion) return "image assets changed";
  return detail;
}

interface SceneState {
  scene: RendererScene;
  wire: string;
  pageId: string;
  pixelPreviewScale: PixelPreviewScale;
  worldWidth: number;
  worldHeight: number;
  /** World position of the bitmap's top-left pixel (D05); null when the bitmap starts at 0,0. */
  window: RenderWindow | null;
  /** Bumped whenever the renderer's image assets changed, so unchanged geometry still repaints (D06). */
  assetVersion: number;
  /** Changes when only pixels changed: image layers got their picture. */
  pixelVersion: number;
}

/** The pixels as the canvas takes them: the same memory, or a copy where the browser needs one. */
function imageOver(rgba: Uint8Array, width: number, height: number, context: CanvasRenderingContext2D): ImageData {
  if (typeof ImageData === "function" && rgba.buffer instanceof ArrayBuffer) {
    return new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength), width, height);
  }
  const image = context.createImageData(width, height);
  image.data.set(rgba);
  return image;
}

/**
 * What the engine is given: the open page only, without what only the editor shows. The engine paints the roots of
 * every page it gets, so this holds for the stored document and for one that is only held on the canvas.
 */
function pageToDraw(document: Document, page: Document["manifest"]["pages"][number] | null | undefined, focused: Focus | null): Document {
  if (!page) return document;
  const hasEditorPageMeta = Boolean(page.sections || page.export_areas || page.prototype);
  const hasNodeGuideMeta = page.nodes.some(
    (n) => n.layout_grids !== undefined || n.baseline_grid !== undefined || n.guides !== undefined,
  );
  if (document.manifest.pages.length <= 1 && !hasEditorPageMeta && !hasNodeGuideMeta && !page.guides && !focused) {
    return document;
  }
  const cleanNodes = hasNodeGuideMeta
    ? page.nodes.map((node) => {
        if (node.layout_grids === undefined && node.baseline_grid === undefined && node.guides === undefined) return node;
        const { layout_grids: _lg, baseline_grid: _bg, guides: _g, ...rest } = node;
        return rest;
      })
    : page.nodes;
  const cleanPage = hasEditorPageMeta || page.guides
    ? (({ sections: _s, export_areas: _ea, prototype: _pr, guides: _g, ...rest }) => ({ ...rest, nodes: cleanNodes }))(page)
    : { ...page, nodes: cleanNodes };
  return {
    ...document,
    manifest: { ...document.manifest, pages: [focused ? focusPage(cleanPage, focused) : cleanPage] },
  };
}

/** The scene on the canvas with the pixels of `next`. Its boxes are the same, so their identity stays. */
function withNewPixels(current: SceneState, next: RendererScene, pixelVersion: number): SceneState {
  if (current.pixelVersion === pixelVersion) return current;
  const { nodes, diagnostics } = current.scene;
  const same = JSON.stringify(diagnostics) === JSON.stringify(next.diagnostics);
  return { ...current, pixelVersion, scene: { ...next, nodes, diagnostics: same ? diagnostics : next.diagnostics } };
}

export interface CanvasActions {
  zoomIn: () => void;
  zoomOut: () => void;
  fitPage: () => void;
  fitSelection: () => void;
  deleteSelection: () => void;
  /** UX05: group / ungroup the selection (one undoable transaction each). */
  groupSelection: () => void;
  ungroupSelection: () => void;
  /** Put the selection into a new frame, with an auto layout that fits its layers when asked. */
  frameSelection: () => void;
  autoLayoutSelection: () => void;
  /** Hide or lock the selection, or show or unlock it when all of it is hidden or locked. */
  toggleFlag: (field: "locked" | "visible") => void;
  zoomToActualSize: () => void;
  /** A217/A216: a zoom around the middle of the view, the field for a value of one's own, and the next or previous frame. */
  zoomTo: (zoom: number) => void;
  openZoomValue: () => void;
  showFrame: (step: 1 | -1) => void;
  /** Move the selection in the paint order of its parent (one undoable transaction). */
  stackSelection: (move: StackMove) => void;
  /** UX09: registry commands that used to be canvas-only keys. */
  duplicate: () => void;
  /** Move the (multi-)selection as ONE transaction. */
  /** `held`: the rest of a key held down, which belongs to the undo step of its first press. */
  nudge: (dx: number, dy: number, held?: boolean) => void;
  resize: (dw: number, dh: number, held?: boolean) => void;
  toggleOutline: () => void;
  togglePixelSnap: () => void;
  /** V5-F08: show or hide all grids, or the guides, on this computer. */
  toggleGrids: () => void;
  toggleGuides: () => void;
  setPreviewWidth: (width: number) => void;
  /**
   * A110: a number key with layers selected sets their opacity; two quick digits the exact percent, as one undo step
   * (`undo` takes the first one back). False when there is nothing to set.
   */
  typeOpacity: (digit: number, undo: () => void) => boolean;
  /** A087: the top fill and the top stroke of the selected layers change paints, as one undo step. */
  swapPaint: () => void;
  focus: () => void;
  /** M6-10.04: align, distribute or rotate the selection as one undo step. */
  arrange: (action: ArrangeAction) => { ok: boolean; message: string };
  /**
   * P1-B-05: adds the one new layer of `batch` at a free place in view, in the frame that lies there, selects it
   * and says where it is. Answers what was wrong, or null.
   */
  insert: InsertOnCanvas;
  /** Adds what was let go at a point of the page, side by side in one undo step; a list is a layer and what is in it. */
  drop: (layers: readonly (readonly Node[])[], at: { x: number; y: number }, animatedHashes?: readonly string[]) => string | null;
  /** A new layer with this icon, where it can be seen, or at a point of the page it was let go at. */
  insertIcon: (drawing: IconDrawing, at?: { x: number; y: number }) => string | null;
  /** A symbol of an icon font: at the end of the selected text in the same face, or as a new 24 px text layer. */
  insertSymbol: (choice: SymbolChoice) => string | null;
  /** V5-F07: a new arrow, polygon or star where it can be seen. */
  insertShape: (kind: ShapeTool | "arrow") => void;
  selectAll: () => void;
  /** P1-B-05: where layers are drawn now, for the clipboard. */
  pagePlaces: (ids: readonly string[]) => Map<string, ClipboardPagePlace>;
  /** P1-B-05: where pasted layers go. */
  pastePlace: (request: PasteRequest) => PastePlace;
  /** Moves the view when this part of the page is not whole in it. */
  reveal: (bounds: Rect) => void;
  /** Moves the view, at the same zoom when they fit, until the selected layers stand clear of what lies on the canvas. */
  revealSelection: () => void;
  /**
   * On a phone an open panel leaves the upper half of the screen: the selected layers are shown there large enough to
   * see what changes, with something around them; without a selection the whole page. `leaveSheet` goes back to the view before.
   */
  showOverSheet: () => void;
  leaveSheet: () => void;
  /** Draws the page as these operations would leave it, without an edit; null draws the document again. */
  live: (operations: readonly Operation[] | null) => void;
  /** Draws this document in place of the stored one until it is taken back with null (the code editor's preview). */
  liveDocument: (document: Document | null) => void;
  /** V5-F08: the chosen layer closes around its content, or fills the layer it is in. */
  fitFill: (how: "fit" | "fill") => void;
  /** The frames that links connect, in columns (V5-F08). */
  arrangeByLinks: () => void;
  /** V5-F08: the chosen layer repeated into columns and rows, 0.4.7. */
  repeatLayer: (columns: number, rows: number, gap: number) => void;
}

export interface CanvasViewportProps {
  document: Document;
  pageId: string;
  tool: CanvasTool;
  onToolChange: (tool: CanvasTool) => void;
  /** V5-F14: the export area chosen with the slice tool. */
  sliceArea?: string | null | undefined;
  onSliceAreaChange?: ((id: string | null) => void) | undefined;
  selection: readonly string[];
  onSelectionChange: (ids: string[]) => void;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  /** Opens the inspector, for a click on the canvas that goes on there. */
  onShowInspector?: () => void;
  /** Switches color emoji on in the stored document (V5-E03). */
  onDrawEmoji?: () => void;
  onDrawCjk?: (language: TextLanguage) => void;
  /** V5-F08: the chosen guide, when the owner of the viewport shows it elsewhere too. */
  guide?: GuideRef | null;
  onGuideChange?: (guide: GuideRef | null) => void;
  /** V5-F08: the chosen layer the others are aligned to; none: the selection. */
  alignTo?: string | null;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onStatus?: (message: string) => void;
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>;
  initialCamera?: Camera;
  /** Reports the camera after the user moved it (not the automatic fit). */
  onCameraChange?: (camera: Camera) => void;
  /** Always holds the shown camera, automatic fit included, once the view is measured. */
  cameraRef?: React.MutableRefObject<Camera | null>;
  bindCommands?: (actions: CanvasActions | null) => void;
  /** P2-B-02: a right click or the menu key, with the place on the screen. The layer there is selected already. */
  onMenu?: (at: { x: number; y: number }) => void;
  /** V5-F11: the view "Show only selection", and the way out of it. */
  focus?: Focus | null;
  changedOutside?: number;
  onShowAll?: () => void;
  onSceneChange?: (nodes: readonly SceneBox[] | null) => void;
  /** The layer of a text that is being written and is not in the document yet; null when there is none. */
  onTextDraft?: ((draft: TextDraft | null) => void) | undefined;
  /** Renderer diagnostics of the active scene (missing glyphs, unsupported fields). */
  onDiagnosticsChange?: (diagnostics: readonly RendererDiagnostic[]) => void;
  /** Which panels stand beside the canvas. When that changes and the whole page was in sight, it is fitted to the new size. */
  panels?: string | undefined;
  previewWidth?: number;
  onPreviewWidthChange?: (width: number) => void;
  /** SHA-256 -> data URL for project assets. Used to paint image layers over the renderer pass. */
  assetUrls?: Readonly<Record<string, string>>;
  /** Files from the computer let go on the canvas, with the place on the page. */
  onDropFiles?: (files: readonly File[], at: { x: number; y: number }) => void;
  /** The components view stands in place of the canvas: drops and right clicks take no effect. */
  viewOpen?: boolean;
  /** True while the project asset list is still loading; suppresses missing-asset placeholders. */
  assetsLoading?: boolean;
  /** Save/validate a replacement image for a missing asset layer and update its asset_ref. */
  onReattachAsset?: (
    nodeId: string,
    file: File,
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  /** Forma stage 5: content placed at the start of the canvas top bar (viewport presets). */
  toolbarLead?: React.ReactNode;
  /** Stands after the zoom, at the other end of the bar over the canvas. */
  toolbarEnd?: React.ReactNode;
  /** D35: downloads the current project (the recovery export) when the canvas context cannot be restored. */
  onRescueExport?: () => Promise<boolean>;
  /** The width range chosen in the inspector, if one is chosen: cells are written there. */
  widthRangeId?: string | null;
  /** Forma stage 5: floating chrome over the canvas stage (tool pill, empty-page card). Not part of the pointer surface. */
  overlay?: React.ReactNode;
  /** The overlay covers the middle of the canvas and says itself that the canvas loads (CanvasLoadingNote). */
  overlaySaysLoading?: boolean;
}

/** What parts of a text layer can be set in. */
const textFaces = (document: Document, node: Node) => ({
  text: node.text ?? {},
  typography: resolveNodeTypography(document, node, effectiveArtworkTheme(document)),
  fonts: document.fonts,
});

/** Both lists are in normal form and written by the same code, so the same ranges read the same. */
const sameRanges = (a: readonly StyledRange[], b: readonly StyledRange[]): boolean => JSON.stringify(a) === JSON.stringify(b);
const sameItems = (a: readonly TextListItem[], b: readonly TextListItem[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A side in the size chip: up to two decimals, so that a step of half a pixel shows. */
function chipSide(value: number, locale: Locale): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : formatLocaleNumber(rounded, locale);
}

/** Registry commands a chrome-less viewport handles itself. */
const VIEWPORT_COMMAND_IDS: ReadonlySet<string> = new Set([
  "select", "frame", "rect", "ellipse", "line", "arrow", "polygon", "star", "text", "hand", "pen", "pencil",
  "duplicate", "delete", "outline", "pixel-snap", "swap-paint",
  "preview-320", "preview-390", "preview-768", "preview-1440",
  "zoom-in", "zoom-out", "fit-page", "fit-selection",
  "zoom-tool", "zoom-50", "zoom-100", "zoom-200", "zoom-value", "next-frame", "previous-frame",
  "nudge-left", "nudge-right", "nudge-up", "nudge-down",
  "nudge-left-big", "nudge-right-big", "nudge-up-big", "nudge-down-big",
  "resize-narrower", "resize-wider", "resize-shorter", "resize-taller",
  "resize-narrower-big", "resize-wider-big", "resize-shorter-big", "resize-taller-big",
  ...ARRANGE_COMMANDS.map((command) => command.id),
  "hug-content", "fill-parent", "arrange-by-links",
]);

function titleWithBinding(title: string, binding: string | null): string {
  return binding ? `${title} (${binding})` : title;
}

export const CanvasViewport: React.FC<CanvasViewportProps> = ({
  document,
  pageId,
  tool,
  onToolChange,
  sliceArea,
  onSliceAreaChange,
  selection,
  onSelectionChange,
  onCommand: onCommandProp,
  onShowInspector,
  onDrawEmoji,
  onDrawCjk,
  guide: guideProp,
  onGuideChange,
  alignTo,
  onPreview: onPreviewProp,
  onStatus,
  loadRenderer = loadCanvasRenderer,
  initialCamera,
  onCameraChange,
  cameraRef,
  bindCommands,
  onMenu,
  focus,
  changedOutside,
  onShowAll,
  onSceneChange,
  onTextDraft,
  onDiagnosticsChange,
  widthRangeId: chosenRangeId,
  panels,
  previewWidth,
  onPreviewWidthChange,
  assetUrls = EMPTY_ASSET_URLS,
  assetsLoading = false,
  onReattachAsset,
  onDropFiles,
  viewOpen,
  toolbarLead,
  toolbarEnd,
  overlay,
  overlaySaysLoading = false,
  onRescueExport,
}) => {
  const { dir, locale, t } = useI18n();
  const page = document.manifest.pages.find((item) => item.id.value === pageId) ?? null;
  // V5-F11: "Show only selection". `seen` (below) is the page as far as it can be pointed at and listed; edits and
  // commands still work on the page as it is.
  const focused = focus && page && focus.pageId === pageId ? focus : null;
  const hidden = React.useMemo(() => (focused && page ? hiddenInFocus(page, focused) : null), [focused, page]);
  // A copy whose main layer is hidden is not shown, though it says it is itself.
  const shown = React.useMemo(() => withHiddenCopies(document).manifest.pages.find((item) => item.id.value === pageId) ?? null, [document, pageId]);
  const viewRef = React.useRef<HTMLDivElement>(null);
  const bitmapRef = React.useRef<HTMLCanvasElement>(null);
  const deviceRef = React.useRef<RenderDevice | null>(null);
  const [deviceMode, setDeviceMode] = React.useState<"gpu" | "cpu" | "safe">("gpu");
  const [rescueReady, setRescueReady] = React.useState(false);
  // D35: `contextLost` is true from the `contextlost` event until the context is restored or the
  // CPU fallback takes over. Editing is locked for that whole time (read-only), and stays locked
  // in safe mode, where neither the context nor a CPU canvas could be had.
  const [contextLost, setContextLost] = React.useState(false);
  const [cpuCanvas, setCpuCanvas] = React.useState(false);
  const [canvasKey, setCanvasKey] = React.useState(0);
  const [paintEpoch, setPaintEpoch] = React.useState(0);
  const [rescueStatus, setRescueStatus] = React.useState<"done" | "failed" | null>(null);
  const editLocked = contextLost;
  const editLockedRef = React.useRef(editLocked);
  editLockedRef.current = editLocked;
  const onCommand = React.useCallback<typeof onCommandProp>(
    (batch) =>
      editLockedRef.current
        ? { ok: false, error: new CommandError("VALIDATION", t("viewport.contextLost.readOnly")) }
        : onCommandProp(batch),
    [onCommandProp, t],
  );
  const onPreview = React.useMemo<typeof onPreviewProp>(
    () =>
      onPreviewProp
        ? (batch) =>
            editLockedRef.current
              ? { ok: false, error: new CommandError("VALIDATION", t("viewport.contextLost.readOnly")) }
              : onPreviewProp(batch)
        : undefined,
    [onPreviewProp, t],
  );
  const [backingLabel, setBackingLabel] = React.useState("0x0@1");
  const [renderPaused, setRenderPaused] = React.useState(false);
  const seenPositiveSize = React.useRef(false);
  const pinchStamp = React.useRef<GestureStamp | null>(null);
  const reattachInputRef = React.useRef<HTMLInputElement>(null);
  const reattachNodeIdRef = React.useRef<string | null>(null);
  const userMovedRef = React.useRef(false);
  const viewMovedByUser = React.useCallback(() => userMovedRef.current, []);
  /** Any pointer or key press since the page was opened. */
  const interactedRef = React.useRef(false);
  /** Pressed on the canvas or selected a layer since the page was opened, or since it was last asked to fit. */
  const workedRef = React.useRef(false);
  /** Layers the person drew with a tool: a page that begins with one of them is not fitted to it. */
  const drawnByHandRef = React.useRef(new Set<string>());
  /** Last pointer position while over the canvas (null when outside): centres key zoom. */
  const pointerOverRef = React.useRef<{ clientX: number; clientY: number } | null>(null);
  const spaceRef = React.useRef(false);
  const panRef = React.useRef<{ pointerId: number; x: number; y: number; camera: Camera } | null>(null);
  const draftRef = React.useRef<Draft | null>(null);
  /** P1-B-05: the frame that the drawn layer goes into, read where the drawing began. */
  const drawnInRef = React.useRef<NewLayerPlace>({ parentId: null, before: null, line: null });
  const gestureRef = React.useRef<PointerGesture | null>(null);
  const viewSizeRef = React.useRef({ width: 640, height: 400 });
  // PF11: coalesce pointer-move preview updates to the latest position per frame.
  const frameQueueRef = React.useRef<PointerFrameQueue | null>(null);
  if (frameQueueRef.current === null) {
    frameQueueRef.current = new PointerFrameQueue();
  }
  const frameQueue = frameQueueRef.current;

  const [freeCamera, setCamera] = React.useState<Camera>(initialCamera ?? { x: 0, y: 0, zoom: 1 });
  const [screenGrid, setScreenGrid] = React.useState<DeviceGrid>(PLAIN_GRID);
  // Everything on the canvas uses the camera on whole device pixels, so the bitmap is as sharp as it
  // was drawn and the handles lie on it exactly. Gestures add up on the free one.
  const camera = React.useMemo(() => cameraOnGrid(freeCamera, screenGrid), [freeCamera, screenGrid]);
  const onCameraChangeRef = React.useRef(onCameraChange);
  onCameraChangeRef.current = onCameraChange;
  React.useEffect(() => {
    if (userMovedRef.current) onCameraChangeRef.current?.(camera);
  }, [camera]);
  const responsivePreviewWidths = [320, 390, 768, 1440];
  const isResponsivePreviewWidth = (w: number) => responsivePreviewWidths.includes(w);
  const toPreviewSize = (width: number) => ({ width, height: Math.round(width * 9 / 16) });
  // Parent (Design) owns the requested preview width. The canvas mirrors it into local state
  // so keyboard shortcuts can switch widths without mutating the document model, and the UI
  // buttons stay in sync with the active width.
  const [effectivePreviewWidth, setEffectivePreviewWidth] = React.useState(
    previewWidth !== undefined && isResponsivePreviewWidth(previewWidth) ? previewWidth : 1440
  );
  React.useEffect(() => {
    const next =
      previewWidth !== undefined && isResponsivePreviewWidth(previewWidth) ? previewWidth : 1440;
    setEffectivePreviewWidth((current) => (current === next ? current : next));
  }, [previewWidth]);
  // viewSize is the real interaction area (actual viewport). It is intentionally separated
  // from the preview width handed to the renderer.
  const [viewSize, setViewSize] = React.useState({ width: 0, height: 0 });
  const [spaceDown, setSpaceDown] = React.useState(false);
  React.useEffect(() => {
    if (cameraRef && viewSize.width >= 2 && viewSize.height >= 2) cameraRef.current = camera;
  }, [cameraRef, camera, viewSize]);
  const [snapEnabled, setSnapEnabled] = React.useState(true);
  const snapEnabledRef = React.useRef(true);
  const [pixelSnapEnabled, setPixelSnapEnabled] = React.useState(false);
  const pixelSnapEnabledRef = React.useRef(false);
  const [draft, setDraftState] = React.useState<Draft | null>(null);
  const [marquee, setMarquee] = React.useState<Drag | null>(null);
  const [marqueeMode, setMarqueeMode] = React.useState<MarqueeMode>("intersect");
  /** The layers under the pointer, listed beside the click that asked for them. */
  const [hitList, setHitList] = React.useState<{ hits: DeepHit[]; left: number; top: number } | null>(null);
  /** The layer under the pointer at rest, for the badge on a linked layer. */
  const [hoveredId, setHoveredId] = React.useState<string | null>(null);
  const hoveredRef = React.useRef<string | null>(null);
  const pageHasLink = React.useMemo(() => page?.nodes.some((node) => node.link) ?? false, [page?.nodes]);
  const duplicateMemoryRef = React.useRef<DuplicateMemory | null>(null);
  const previousSelectionRef = React.useRef<string[]>([]);
  const [dragPreview, setDragPreview] = React.useState<{
    nodeId: string;
    rect: Rect;
    others?: Record<string, Rect>;
    /** The common box of several layers that are resized or turned, and how far each layer has turned. */
    common?: TurnedRect;
    turns?: Record<string, number>;
    /** The corners while one of them is dragged. */
    radii?: CornerRadii["radii"];
  } | null>(null);
  /**
   * Where the engine puts the chosen layers and the frames around them in the picture of a held handle or field, when
   * that is not where they rest: a frame that hugs grows with its gap, and its outline and size go along.
   */
  const [liveBoxes, setLiveBoxes] = React.useState<ReadonlyMap<string, Rect> | null>(null);
  /** A move, a resize and a turn say themselves where their layers are. */
  const ownPreviewRef = React.useRef(false);
  ownPreviewRef.current = dragPreview !== null;
  /** The pointer lies on the one selected layer: only then its round handles show, so they never cover a design at rest. */
  const [overSelected, setOverSelected] = React.useState(false);
  /** UX06: Alt is held during a move-drag, so release duplicates instead of moving. */
  const [altDuplicating, setAltDuplicating] = React.useState(false);
  /** UX07: Alt held (no drag) + the node under the pointer, for the measure overlay. */
  const [altHeld, setAltHeld] = React.useState(false);
  const [measureTargetId, setMeasureTargetId] = React.useState<string | null>(null);
  const [snapGuides, setSnapGuides] = React.useState<SnapGuide[]>([]);
  /** The gaps along the guides to the nearest layers, while something is dragged. */
  const [snapGaps, setSnapGaps] = React.useState<Measurement[]>([]);
  /** The frame that takes the dragged or drawn layer in, and the place in its auto layout. */
  const dropFinderRef = React.useRef<{ page: Page; nodes: readonly SceneBox[] | undefined; size: Rect | undefined; finder: DropFinder } | null>(null);
  /** The cell hint, when a drop places a layer: a rectangle in the grid's upright coordinates on the page. */
  type DropHint = { target: string | null; line: PageLine | null; cell: { rect: { x: number; y: number; width: number; height: number }; rotation: number } | null };
  const [dropHint, setDropHint] = React.useState<DropHint | null>(null);
  const [status, setStatus] = useSaid(() => translateNow("viewport.statusInitial"), "", document.manifest.revision);
  const [rendererError, setRendererError] = React.useState<string | null>(null);
  /** Bumped by "Try again": the effect below then loads a fresh renderer (and so a fresh RendererSync). */
  const [rendererAttempt, setRendererAttempt] = React.useState(0);
  const [sceneError, setSceneError] = React.useState<string | null>(null);
  const [renderer, setRenderer] = React.useState<RustRenderer | null>(null);
  /** The engine is on its way: nothing is drawn yet, so nothing can be drawn on or aimed at. */
  const loading = renderer === null && rendererError === null;
  // D07: one persistent WASM session per renderer. Document edits reach it as field patches
  // (`patchFrame`); it is re-opened only for a reason RendererSync names. A renderer without the
  // frame API (an old or fake one) keeps the per-edit `projectShapes` path below.
  const frameSync = React.useMemo(
    () =>
      renderer && renderer.projectFrameWire && renderer.patchFrame
        ? new RendererSync(renderer, { profile: "shapes" })
        : null,
    [renderer],
  );
  const renderTraceRef = React.useRef<RenderTrace>({
    patches: 0,
    reopens: 0,
    previews: 0,
    last: null,
  });
  const renderKeyRef = React.useRef<RenderKeyParts | null>(null);
  // D07: the bitmap held between frames. A patch copies only its dirty rows into it, so the scene
  // does not carry a fresh 4 MB copy of the whole frame per edit.
  const frameBufferRef = React.useRef<{ buf: Uint8Array; width: number; height: number } | null>(null);
  // Rectangles (bitmap px) refreshed since the canvas was last painted; null when the whole bitmap
  // changed. Every projection adds to it, whether or not React keeps that scene.
  const pendingDirtyRef = React.useRef<Array<{ x: number; y: number; width: number; height: number }> | null>(
    null,
  );
  const putFrameRef = React.useRef<(frame: { rgba: Uint8Array; width: number; height: number }) => string | null>(() => null);
  const paintedRef = React.useRef<{
    buf: Uint8Array;
    image: ImageData;
    context: CanvasRenderingContext2D;
  } | null>(null);
  // K07 stage 3: the size of the bitmap on the canvas. Setting a canvas `width`/`height` attribute,
  // even to the size it has, resets the bitmap (blank pixels, a new backing store), so the JSX must
  // not flip them while a dirty-rectangle update is on its way. See `bitmapAttrSize`.
  const bitmapSizeRef = React.useRef<{ width: number; height: number } | null>(null);
  const [sceneState, setSceneState] = React.useState<SceneState | null>(null);
  const [pixelPreviewScale, setPixelPreviewScale] = React.useState<PixelPreviewScale>("off");
  const [outlineMode, setOutlineMode] = React.useState(false);
  const [rulers, setRulers] = React.useState(false);
  const helps = useViewPreferences();
  const [inlineEdit, setInlineEdit] = React.useState<InlineEditSession | null>(null);
  // The one open edit. Cleared the moment it ends, so a press, a blur and an unmount end it once.
  const inlineEditRef = React.useRef<InlineEditSession | null>(null);
  const inlineEditCount = React.useRef(0);
  const [refusedText, setRefusedText] = useRefusedText(document.manifest.document_id.value);
  // An edit can end while the page or the document it began on is being replaced.
  const latestRef = React.useRef({ document, onCommand, onPreview, onSelectionChange });
  latestRef.current = { document, onCommand, onPreview, onSelectionChange };
  const statusId = React.useId();
  const selectionSummaryId = React.useId();
  const fitSelectionReasonId = React.useId();
  const fitSelectionDisabled = selection.length === 0;
  const fitSelectionDisabledReason = fitSelectionDisabled
    ? t("viewport.fitSelectionDisabled")
    : undefined;

  // K07: the scene cache key is the document identity (id, revision, object) plus the page, not
  // a serialization of the whole document. See sceneKey.ts for why that cannot go stale.
  const wire = React.useMemo(() => sceneKeyOf(document, pageId, focused), [document, pageId, focused]);
  const surface = React.useMemo(() => (page ? canvasSurfaceForPage(page) : null), [page]);
  // D05, P1-B-01: the canvas draws a window of the page around the camera, with the pixels of the
  // screen. A renderer without the frame API draws the fixed surface 0,0 .. renderSize instead.
  const windowed = Boolean(surface && surface.ok && (frameSync || renderer?.projectFrame));
  const [renderWindow, setRenderWindow] = React.useState<RenderWindow | null>(null);
  // The canonical document stays intact; the renderer receives the derived view of the open page.
  const renderDocument = React.useMemo(() => pageToDraw(document, page, focused), [document, page, focused]);
  const focusedRef = React.useRef(focused);
  focusedRef.current = focused;
  const renderDocumentRef = React.useRef(renderDocument);
  renderDocumentRef.current = renderDocument;
  const selectionRef = React.useRef(selection);
  selectionRef.current = selection;
  // Guard against stale bounds/rasters: invalidate immediately when wire, page, or pixel preview scale changes.
  const activeScene =
    sceneState &&
    isPixelPreviewSceneValid(sceneState, { wire, pageId, pixelPreviewScale })
      ? sceneState.scene
      : null;
  const activeSceneRef = React.useRef(activeScene);
  activeSceneRef.current = activeScene;
  // Between an edit and its new picture the old picture is still on the screen. A press in that moment
  // means what the user sees, so hits go to the scene shown and not to nothing.
  const shownScene =
    activeScene ??
    (sceneState?.pageId === pageId && sceneState.pixelPreviewScale === pixelPreviewScale ? sceneState.scene : null);
  const sceneNodes = activeScene?.nodes ?? null;
  // Each screen is drawn with the width range that fits it, so what a layer is (hidden, locked out by a hidden
  // frame, a row, a pin) is asked of the page as shown, and written to the page as it is.
  const ranged = Boolean(document.manifest.breakpoints?.length && page?.nodes.some((node) => node.width_overrides?.length));
  const rangeScene = ranged ? (shownScene?.nodes ?? null) : null;
  const asShown = React.useMemo(() => (page ? shownPage(document, page, rangeScene) : null), [document, page, rangeScene]);
  const pageInRange = React.useMemo(() => {
    if (!shown || !page) return shown;
    let next = shown;
    if (ranged) {
      // A copy whose main layer is hidden stays hidden, whatever its own range says.
      const own = new Map(page.nodes.map((node) => [node.id.value, node.visible]));
      const off = new Set(shown.nodes.filter((node) => !node.visible && own.get(node.id.value)).map((node) => node.id.value));
      next = shownPage(document, shown, rangeScene);
      if (off.size > 0) next = { ...next, nodes: next.nodes.map((node) => (off.has(node.id.value) ? { ...node, visible: false } : node)) };
    }
    return next;
  }, [document, page, ranged, rangeScene, shown]);
  const seen = React.useMemo(
    () => (hidden && pageInRange ? { ...pageInRange, nodes: pageInRange.nodes.map((node) => (hidden.has(node.id.value) ? { ...node, visible: false } : node)) } : pageInRange),
    [pageInRange, hidden],
  );
  const imageLayers = React.useMemo(
    () => (seen && sceneNodes ? collectImageLayers(seen, sceneNodes) : []),
    [sceneNodes, seen],
  );
  const missingImageLayers = React.useMemo(
    () =>
      assetsLoading
        ? []
        : imageLayers.filter((layer) => !assetUrls[layer.sha256]),
    [assetUrls, assetsLoading, imageLayers],
  );
  // D06: image fills draw decoded asset pixels in the renderer. These hold what the renderer
  // knows about each asset so a missing or undecodable image is stated on the canvas.
  const assetVersionRef = React.useRef(0);
  const [assetEpoch, setAssetEpoch] = React.useState(0);
  // A font read later, after "Try again" for one: draw again.
  React.useEffect(() => onFontKept(() => setAssetEpoch((value) => value + 1)), []);
  const [assetEntries, setAssetEntries] = React.useState<ReadonlyMap<string, RendererAssetEntry>>(
    () => new Map(),
  );
  const neededAssets = React.useMemo(
    () => new Set([...documentImageFillAssets(document), ...documentFontAssets(document)]),
    [document],
  );
  const neededLayerAssets = React.useMemo(() => documentImageLayerAssets(renderDocument), [renderDocument]);
  // Counts what the engine was given for image layers; the next frame redraws only those layers.
  const [layerEpoch, setLayerEpoch] = React.useState(0);
  const patchedPixelsRef = React.useRef(0);
  const drawnLayerEpochRef = React.useRef(0);
  const imageFills = React.useMemo(
    () => (page && activeScene ? collectImageFills(page, activeScene.nodes) : []),
    [activeScene, page],
  );
  const fillIssues = React.useMemo(() => {
    if (assetsLoading) return [];
    const issues: Array<{ fill: (typeof imageFills)[number]; kind: "missing" | "undecodable" }> = [];
    for (const fill of imageFills) {
      if (!assetUrls[fill.sha256]) {
        issues.push({ fill, kind: "missing" });
        continue;
      }
      const entry = assetEntries.get(fill.sha256);
      if (entry?.status === "undecodable") issues.push({ fill, kind: "undecodable" });
    }
    return issues;
  }, [assetEntries, assetUrls, assetsLoading, imageFills]);
  // In Outline mode, every non-hidden node acts as a hittable wireframe outline while
  // hidden layers stay strictly invisible and non-selectable.
  const hitSceneNodes = React.useMemo(() => {
    if (!shownScene) return [];
    const nodes = outlineMode && seen ? buildOutlineSceneNodes(seen, shownScene.nodes) : shownScene.nodes;
    return hidden ? nodes.filter((node) => !hidden.has(node.id)) : nodes;
  }, [shownScene, outlineMode, seen, hidden]);
  const outlineShapes = React.useMemo(
    () => (outlineMode && seen ? collectOutlineShapes(seen, activeScene?.nodes ?? null) : []),
    [activeScene, outlineMode, seen],
  );

  // Read-only probe for acceptance tests (UX10): lets a browser test read the engine's computed
  // boxes and the base document identity without scraping pixels. Never mutates anything.
  React.useEffect(() => {
    const el = viewRef.current as (HTMLDivElement & { __lhProbe?: () => unknown }) | null;
    if (!el) return;
    el.__lhProbe = () => ({
      previewWidth: effectivePreviewWidth,
      sceneWidth: activeScene?.width ?? null,
      renderWindow: sceneState?.window
        ? {
            x: sceneState.window.x,
            y: sceneState.window.y,
            width: sceneState.window.width,
            height: sceneState.window.height,
            scale: sceneState.window.scale,
            pixelWidth: sceneState.window.pixelWidth,
            pixelHeight: sceneState.window.pixelHeight,
          }
        : null,
      layoutContentHash: activeScene?.layoutContentHash ?? null,
      nodes: activeScene
        ? activeScene.nodes.map((n) => ({ id: n.id, kind: n.kind, x: n.x, y: n.y, width: n.width, height: n.height }))
        : null,
      diagnostics: activeScene?.diagnostics ?? [],
      docRevision: document.manifest.revision,
      // Serialized on demand: only a test that reads the probe pays for it.
      docWire: toJson(document),
      // D07: what the persistent renderer session did (patch vs re-open, and why).
      render: { ...renderTraceRef.current },
    });
    return () => {
      delete el.__lhProbe;
    };
  }, [activeScene, document, effectivePreviewWidth, sceneState, wire]);

  React.useEffect(() => {
    onSceneChange?.(activeScene ? sceneBoxes(activeScene) : null);
  }, [activeScene, onSceneChange]);

  React.useEffect(() => {
    onDiagnosticsChange?.(activeScene?.diagnostics ?? NO_DIAGNOSTICS);
  }, [activeScene, onDiagnosticsChange]);

  const report = React.useCallback(
    (message: string) => {
      setStatus(message);
      onStatus?.(message);
    },
    [onStatus, setStatus],
  );

  const setDraft = React.useCallback((next: Draft | null) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);

  // The picture during a drag: the engine draws the document as the drag would leave it, at most once in a
  // frame. The scene, the selection and everything else of the editor stay as they are until the drag ends.
  const livePicture = React.useContext(LivePictureContext);
  const liveDrawRef = React.useRef<((document: Document, preview: boolean) => RendererScene | null) | null>(null);
  const liveRef = React.useRef<{ operations: readonly Operation[] | null; held: Document | null; shown: boolean; frame: number | null }>({
    operations: null,
    held: null,
    shown: false,
    frame: null,
  });
  const liveSceneRef = React.useRef<(scene: RendererScene) => void>(() => {});
  const drawLive = React.useCallback(() => {
    const live = liveRef.current;
    live.frame = null;
    const base = renderDocumentRef.current;
    // A held document has every page of the design: only the open one may reach the engine.
    const heldPage = live.held?.manifest.document_id.value === base.manifest.document_id.value ? live.held.manifest.pages.find((item) => item.id.value === pageId) : undefined;
    const wanted = live.operations && live.operations.length > 0
      ? previewDocument(base, pageId, live.operations)
      : heldPage ? pageToDraw(live.held!, heldPage, focusedRef.current) : base;
    if (!wanted || !liveDrawRef.current || (wanted === base && !live.shown)) return;
    live.shown = wanted !== base;
    const drawn = liveDrawRef.current(wanted, live.shown);
    if (drawn) liveSceneRef.current(drawn);
    livePicture.show(live.shown ? wanted : null, live.shown ? (drawn?.nodes ?? null) : null);
    if (!live.shown || ownPreviewRef.current) return setLiveBoxes(null);
    const page = base.manifest.pages.find((item) => item.id.value === pageId);
    const boxes = drawn && page ? movedBoxes(byId(page.nodes), selectionRef.current, activeSceneRef.current?.nodes ?? [], drawn.nodes) : null;
    // In the same frame as the picture, so that the outline does not run after it.
    flushSync(() => setLiveBoxes(boxes));
  }, [livePicture, pageId]);
  const showLive = React.useCallback(
    (operations: readonly Operation[]) => {
      const live = liveRef.current;
      live.operations = operations;
      live.frame ??= requestAnimationFrame(drawLive);
    },
    [drawLive],
  );
  /** While another document is held on the canvas, the handles of the stored layout are put away. */
  const [holding, setHolding] = React.useState(false);
  const showHeld = React.useCallback(
    (document: Document | null) => {
      const live = liveRef.current;
      setHolding(document !== null);
      live.held = document;
      live.frame ??= requestAnimationFrame(drawLive);
    },
    [drawLive],
  );
  /** `restore`: nothing came of the drag, so the picture goes back. Otherwise the next document replaces it. */
  const endLive = React.useCallback(
    (restore: boolean) => {
      const live = liveRef.current;
      if (live.frame !== null) cancelAnimationFrame(live.frame);
      live.frame = null;
      live.operations = null;
      if (restore) drawLive();
      else live.shown = false;
      livePicture.show(null);
      setLiveBoxes(null);
    },
    [drawLive, livePicture],
  );

  const cancelGuideRef = React.useRef<() => void>(() => {});
  const cancelSpacingRef = React.useRef<() => void>(() => {});
  const cancelZoomRef = React.useRef<() => boolean>(() => false);
  const cancelTracksRef = React.useRef<() => void>(() => {});

  const cancelInteractions = React.useCallback(() => {
    cancelGuideRef.current();
    cancelSpacingRef.current();
    cancelZoomRef.current();
    cancelTracksRef.current();
    frameQueue.cancel();
    endLive(true);
    panRef.current = null;
    gestureRef.current = null;
    setDraft(null);
    setMarquee(null);
    setHitList(null);
    setDragPreview(null);
    setAltDuplicating(false);
    setSnapGuides([]);
    setSnapGaps([]);
    setDropHint(null);
  }, [endLive, frameQueue, setDraft]);

  React.useEffect(
    () => () => {
      frameQueue.cancel();
      if (liveRef.current.frame !== null) cancelAnimationFrame(liveRef.current.frame);
    },
    [frameQueue],
  );

  const closeInlineEditor = React.useCallback((focusCanvas: boolean) => {
    inlineEditRef.current = null;
    setInlineEdit(null);
    if (focusCanvas) viewRef.current?.focus();
  }, []);

  const openInlineEditor = React.useCallback(
    (nodeId: string, draftText?: string, draftRuns?: StyledRange[], draftItems?: TextListItem[]) => {
      if (!page) return;
      const node = page.nodes.find((item) => item.id.value === nodeId);
      if (!node) return;
      if (node.kind !== "text") {
        report(t("viewport.report.editOnlyText"));
        return;
      }
      const block = selectionBlock(asShown!, nodeId);
      if (!block.ok) {
        report(describeSelectionBlock(page, nodeId, block.reason));
        return;
      }
      cancelInteractions();
      // A trimmed text in a font of the project opens with its trim: read the file's metrics first.
      for (const font of latestRef.current.document.fonts ?? []) {
        const url = assetUrlsRef.current[font.sha256];
        if (url) primeProjectFontMetricsFromDataUrl(font.sha256, url);
      }
      const session: InlineEditSession = {
        key: (inlineEditCount.current += 1),
        nodeId,
        pageId,
        name: node.name,
        opened: node.text?.characters ?? "",
        openedRuns: runsOf(node.text),
        openedItems: listItemsOf(node.text),
        draftText,
        draftRuns,
        draftItems,
      };
      inlineEditRef.current = session;
      setInlineEdit(session);
      onSelectionChange([nodeId]);
      report(t("viewport.report.editing", { name: node.name, keys: formatShortcut("Mod+Enter") ?? "" }));
    },
    [cancelInteractions, onSelectionChange, page, pageId, report, t],
  );

  const cancelInlineEdit = React.useCallback(() => {
    const session = inlineEditRef.current;
    if (!session) return;
    closeInlineEditor(true);
    report(t("viewport.report.cancelledNamed", { name: session.name }));
  }, [closeInlineEditor, report, t]);

  /** Writes the characters into the layer the edit began on, on the page it began on. */
  const writeInlineText = React.useCallback(
    (
      session: InlineEditSession,
      characters: string,
      runs?: StyledRange[],
      items?: TextListItem[],
    ): { ok: true; message: string } | { ok: false; gone: boolean; message: string } => {
      // The styles of the parts, as their own command: one undo step with the characters.
      const styled = (nodeId: string): Operation[] => (runs?.length ? [{ kind: "SetTextRuns", id: { value: nodeId }, runs }] : []);
      const latest = latestRef.current;
      const home = latest.document.manifest.pages.find((item) => item.id.value === session.pageId);
      const node = home?.nodes.find((item) => item.id.value === session.nodeId);
      if (session.create && home && !node) {
        if (characters.trim() === "") return { ok: true, message: t("viewport.report.textNotMade") };
        const { operations } = newTextOperations(session.create, home, characters, (wanted) => {
          const shown = previewDocument(renderDocumentRef.current, session.pageId, wanted);
          if (!shown || !liveDrawRef.current) return null;
          liveRef.current.shown = true;
          return liveDrawRef.current(shown, true)?.nodes.find((box) => box.id === session.nodeId) ?? null;
        }, items);
        const made = latest.onCommand({ expected_revision: latest.document.manifest.revision, operations: [...operations, ...styled(session.nodeId)] });
        endLive(!made.ok);
        if (!made.ok) return { ok: false, gone: false, message: made.error.message };
        latest.onSelectionChange([session.nodeId]);
        return { ok: true, message: t("viewport.report.created", { label: t("viewport.kind.text"), revision: made.value.revision }) };
      }
      const untouched =
        characters === session.opened &&
        (runs === undefined || sameRanges(runs, session.openedRuns ?? [])) &&
        (items === undefined || sameItems(items, session.openedItems ?? []));
      if (!home || !node || node.kind !== "text") {
        return untouched
          ? { ok: true, message: t("viewport.report.textGone") }
          : { ok: false, gone: true, message: t("viewport.report.textGone") };
      }
      // An untouched draft is not an edit, even when someone else changed the layer in the meantime.
      const before = listItemsOf(node.text);
      if (
        untouched ||
        (characters === (node.text?.characters ?? "") &&
          (runs === undefined || sameRanges(runs, runsOf(node.text))) &&
          (items === undefined || sameItems(items, before)))
      ) {
        return { ok: true, message: t("viewport.report.noTextChanges", { name: node.name }) };
      }
      const block = selectionBlock(shownPage(document, home, activeSceneRef.current?.nodes), session.nodeId);
      if (!block.ok) {
        return { ok: false, gone: false, message: describeSelectionBlock(home, session.nodeId, block.reason) };
      }
      const textBody: TextBody = {
        ...(node.text ?? {}),
        characters,
        ...(runs === undefined ? {} : { runs }),
        ...(items === undefined ? {} : { list_items: items }),
        font_size: node.text?.font_size ?? DEFAULT_TEXT_FONT_SIZE,
        font_id:
          node.text?.font_id && node.text.font_id.length > 0 ? node.text.font_id : PINNED_FONT_ID,
      };
      const built = updateNodeCommand({
        document: latest.document,
        pageId: session.pageId,
        id: session.nodeId,
        patch: { text: textBody },
      });
      if (!built.ok) return { ok: false, gone: false, message: built.message };
      if (built.batch.operations.length === 0) {
        return { ok: true, message: t("viewport.report.noTextChanges", { name: node.name }) };
      }
      // A list given unchanged is moved along with the characters by the command. Where the editor knows better,
      // the old list is taken off first, so that the new one is written as it is.
      const moved =
        items !== undefined && sameItems(items, before) && !sameItems(carryListItems(node.text?.characters ?? "", characters, items), items);
      const cleared: Operation[] = moved
        ? [{ kind: "UpdateNode", id: node.id, patch: { text: { ...node.text!, list_items: [] } } }]
        : [];
      const batch = { ...built.batch, operations: [...cleared, ...built.batch.operations, ...styled(session.nodeId)] };
      const preview = latest.onPreview?.(batch);
      if (preview && !preview.ok) return { ok: false, gone: false, message: preview.error.message };
      const applied = latest.onCommand(batch);
      if (!applied.ok) return { ok: false, gone: false, message: applied.error.message };
      return { ok: true, message: t("viewport.report.textUpdated", { name: node.name, revision: applied.value.revision }) };
    },
    [endLive, t],
  );

  /**
   * The one way an edit ends (P0-B-01). `confirm`: Control/Cmd+Enter or the button; a refusal keeps the
   * editor open with the text. `leave`: the user went on to something else; the editor closes at once,
   * the focus stays where the user put it, and a refused text is kept in a notice. `pause`: the window
   * lost the focus or is closing; the text is written and the editor stays.
   */
  const endInlineEdit = React.useCallback(
    (key: number, characters: string, how: "confirm" | "leave" | "pause", runs?: StyledRange[], items?: TextListItem[]) => {
      const session = inlineEditRef.current;
      if (session?.key !== key) return;
      if (how === "leave") closeInlineEditor(false);
      const written = writeInlineText(session, characters, runs, items);
      if (written.ok) {
        if (how === "confirm") closeInlineEditor(true);
        else if (how === "pause") inlineEditRef.current = { ...session, opened: characters, openedRuns: runs ?? session.openedRuns, openedItems: items ?? session.openedItems, ...(characters.trim() === "" ? {} : { create: undefined }) };
      } else if (how === "leave" || written.gone) {
        if (how !== "leave") closeInlineEditor(how === "confirm");
        setRefusedText({ session, characters, runs, items, message: written.message });
      }
      if (how !== "pause" || !written.ok) report(written.message);
    },
    [closeInlineEditor, report, setRefusedText, writeInlineText],
  );

  const getLiveViewSize = React.useCallback(() => {
    const view = viewRef.current;
    if (view) {
      const rect = view.getBoundingClientRect();
      const width = rect.width || view.clientWidth;
      const height = rect.height || view.clientHeight;
      if (width >= 2 && height >= 2) {
        return { width, height };
      }
    }
    return viewSize.width >= 2 && viewSize.height >= 2 ? viewSize : viewSizeRef.current;
  }, [viewSize]);

  const selectionKey = selection.join(" ");
  const seenSelectionRef = React.useRef({ pageId, selectionKey });
  React.useEffect(() => {
    const seen = seenSelectionRef.current;
    seenSelectionRef.current = { pageId, selectionKey };
    if (seen.pageId === pageId && seen.selectionKey !== selectionKey && selectionKey) workedRef.current = true;
  }, [pageId, selectionKey]);

  React.useEffect(() => {
    userMovedRef.current = false;
    interactedRef.current = false;
    workedRef.current = false;
    cancelInteractions();
    // The editor of the old page has written its text while it was taken away.
    inlineEditRef.current = null;
    setInlineEdit(null);
  }, [pageId, cancelInteractions]);

  React.useEffect(() => {
    if (!inlineEdit) return;
    const node = page?.nodes.find((item) => item.id.value === inlineEdit.nodeId);
    if (!node && inlineEditRef.current?.create) return;
    if (!node || node.kind !== "text") {
      inlineEditRef.current = null;
      setInlineEdit(null);
    }
  }, [inlineEdit, page]);

  const hasCanvasSurface = Boolean(page && surface);

  React.useLayoutEffect(() => {
    if (!hasCanvasSurface) return;
    const view = viewRef.current;
    if (!view) return;
    const read = () => {
      const rect = view.getBoundingClientRect();
      const width = rect.width || view.clientWidth;
      const height = rect.height || view.clientHeight;
      const dpr = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
      const backing = resolveBackingStore(width, height, dpr);
      if (width >= 2 && height >= 2) seenPositiveSize.current = true;
      const paused = seenPositiveSize.current && backing.paused;
      setRenderPaused((prev) => (prev === paused ? prev : paused));
      const grid = deviceGrid(rect.left + view.clientLeft, rect.top + view.clientTop, dpr);
      setScreenGrid((prev) =>
        prev.dpr === grid.dpr && prev.left === grid.left && prev.top === grid.top ? prev : grid,
      );
      const label = `${backing.backingWidth}x${backing.backingHeight}@${backing.dpr}`;
      setBackingLabel((prev) => (prev === label ? prev : label));
      const next = width >= 2 && height >= 2 ? { width, height } : { width: 640, height: 400 };
      viewSizeRef.current = next;
      setViewSize((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
    };
    read();
    window.addEventListener("resize", read);
    // Another screen, or another zoom of the browser, has other device pixels.
    let density: MediaQueryList | null = null;
    const onDensity = () => {
      read();
      watchDensity();
    };
    const watchDensity = () => {
      density?.removeEventListener("change", onDensity);
      density = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`) ?? null;
      density?.addEventListener("change", onDensity);
    };
    watchDensity();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(view);
    return () => {
      window.removeEventListener("resize", read);
      density?.removeEventListener("change", onDensity);
      observer?.disconnect();
    };
  }, [hasCanvasSurface]);

  React.useEffect(() => {
    const up = (event: KeyboardEvent) => {
      if (event.key !== " ") return;
      spaceRef.current = false;
      setSpaceDown(false);
    };
    window.addEventListener("keyup", up);
    return () => window.removeEventListener("keyup", up);
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    let active: RustRenderer | null = null;
    const controller = new AbortController();
    setRenderer(null);
    setRendererError(null);
    loadRenderer(controller.signal).then(
      (opened) => {
        if (cancelled) {
          opened.dispose();
          return;
        }
        active = opened;
        setRenderer(opened);
      },
      (error: unknown) => {
        if (cancelled) return;
        setRendererError(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      cancelled = true;
      controller.abort();
      active?.dispose();
    };
  }, [loadRenderer, rendererAttempt]);

  // D05: follow the camera with the drawn window; keep it while the view stays inside.
  // A pan out of it draws only the strips that come into view, so it is followed at once. A zoom draws
  // the whole view again: while the wheel turns, the old picture is scaled by the view transform, and
  // the new one is drawn when the zoom settles, or after WINDOW_SETTLE_MAX_MS (PF12).
  const renderWindowRef = React.useRef<RenderWindow | null>(null);
  renderWindowRef.current = renderWindow;
  const zoomStartRef = React.useRef<number | null>(null);
  /** The camera change that comes next is a step of the wheel or of a pinch, not a command. */
  const zoomGestureRef = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!windowed) {
      zoomStartRef.current = null;
      setRenderWindow((prev) => (prev === null ? prev : null));
      return;
    }
    const size = viewSize.width >= 2 && viewSize.height >= 2 ? viewSize : { width: 640, height: 400 };
    const wanted = pixelPreviewScale === "off" ? screenScale(camera, screenGrid) : pixelPreviewScale;
    const take = () => {
      zoomStartRef.current = null;
      setRenderWindow((prev) => {
        if (keepRenderWindow(prev, camera, size, wanted)) return prev;
        const next = renderWindowForCamera(camera, size, wanted);
        return sameRenderWindow(prev, next) ? prev : next;
      });
    };
    const current = renderWindowRef.current;
    const gesture = zoomGestureRef.current;
    zoomGestureRef.current = false;
    if (!current || !gesture || current.scale === windowScale(camera, size, wanted)) {
      take();
      return;
    }
    const now = performance.now();
    zoomStartRef.current ??= now;
    const waited = now - zoomStartRef.current;
    const delay = Math.max(0, Math.min(WINDOW_SETTLE_MS, WINDOW_SETTLE_MAX_MS - waited));
    const timer = window.setTimeout(take, delay);
    return () => window.clearTimeout(timer);
  }, [windowed, camera, viewSize, screenGrid, pixelPreviewScale]);

  React.useLayoutEffect(() => {
    liveDrawRef.current = null;
    if (!renderer || !page || !surface) {
      setSceneState(null);
      return;
    }
    if (page.ordered_root_ids.length === 0) {
      setSceneState(null);
      setSceneError(null);
      return;
    }
    if (!surface.ok) {
      setSceneState(null);
      setSceneError(surface.error);
      return;
    }
    try {
      // Non-invasive preview: the document is never mutated. Only the width/height handed to
      // the renderer changes when a responsive preview width (320/390/768) is active; the
      // interaction surface (viewSize) stays the real viewport and desktop (1440) keeps using
      // the actual surface for backward compatibility.
      const assetSync = syncRendererAssets(renderer, assetUrls, neededAssets);
      if (assetSync.changed) assetVersionRef.current += 1;
      const assetVersion = assetVersionRef.current;
      prepareImageLayers(renderer, neededLayerAssets, assetUrls, assetsLoading);
      const pixelVersion = () => (frameSync ? patchedPixelsRef.current : layerEpoch);
      setAssetEntries((current) => {
        if (current.size === assetSync.entries.size) {
          let same = true;
          for (const [sha, entry] of assetSync.entries) {
            const before = current.get(sha);
            if (!before || before.status !== entry.status || before.reason !== entry.reason) {
              same = false;
              break;
            }
          }
          if (same) return current;
        }
        return new Map(assetSync.entries);
      });
      if (assetSync.settled) {
        void assetSync.settled.then((didChange) => {
          if (!didChange) return;
          assetVersionRef.current += 1;
          setAssetEpoch((value) => value + 1);
        });
      }
      const renderSize = isResponsivePreviewWidth(effectivePreviewWidth)
        ? toPreviewSize(effectivePreviewWidth)
        : { width: surface.width, height: surface.height };
      // D07: project through the persistent session. A patch refreshes only the dirty
      // rectangles; every re-open records why. The frame is never drawn unless its revision is
      // the document's (RendererSync enforces it), so a failed update cannot leave an old frame.
      const syncFrame = (
        doc: Document,
        width: number,
        height: number,
        region: RenderRegion | undefined,
        rasterScale: number,
        preview = false,
      ): { scene: RendererScene } => {
        const parts: RenderKeyParts = {
          documentId: document.manifest.document_id.value,
          pageId,
          rasterScale,
          assetVersion,
        };
        const result = frameSync!.sync(doc, width, height, {
          ...(region ? { region } : {}),
          ...(preview ? { preview } : {}),
          key: renderKeyOf(parts),
        });
        const trace = renderTraceRef.current;
        if (preview) trace.previews += 1;
        else if (result.mode === "patch") trace.patches += 1;
        else trace.reopens += 1;
        trace.last = {
          mode: result.mode,
          ...(result.reason
            ? { reason: result.reason, detail: describeReopen(result.reason, result.detail, renderKeyRef.current, parts) }
            : {}),
          fullRedraw: result.scene.stats.fullRedraw,
          dirtyRects: result.scene.stats.dirtyRects.length,
          pixelsRedrawn: result.scene.stats.pixelsRedrawn,
        };
        renderKeyRef.current = parts;
        // The engine's pixel view is only valid until the next renderer call. Keep the bitmap in
        // a buffer of our own: a patch, or a session re-opened for added or removed layers, refreshes
        // only its dirty rows, anything else copies it all.
        const frame = result.scene;
        const held = frameBufferRef.current;
        const sameShape =
          held !== null &&
          held.width === frame.width &&
          held.height === frame.height &&
          held.buf.length === frame.rgba.length;
        let buf: Uint8Array;
        if (result.mode === "patch" && (frame.stats.fullRedraw || frame.stats.dirtyRects.length > 0)) {
          patchedPixelsRef.current += 1;
        }
        const keeps = result.mode === "patch" || result.reason === "structural";
        if (sameShape && keeps && !frame.stats.fullRedraw) {
          buf = held!.buf;
          const stride = frame.width * 4;
          for (const r of frame.stats.dirtyRects) {
            const x0 = Math.max(0, Math.floor(r.x));
            const y0 = Math.max(0, Math.floor(r.y));
            const x1 = Math.min(frame.width, Math.ceil(r.x + r.width));
            const y1 = Math.min(frame.height, Math.ceil(r.y + r.height));
            if (x1 <= x0 || y1 <= y0) continue;
            for (let y = y0; y < y1; y += 1) {
              const from = y * stride + x0 * 4;
              buf.set(frame.rgba.subarray(from, y * stride + x1 * 4), from);
            }
            pendingDirtyRef.current?.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
          }
        } else {
          if (sameShape) {
            buf = held!.buf;
            buf.set(frame.rgba);
          } else {
            buf = frame.rgba.slice();
            frameBufferRef.current = { buf, width: frame.width, height: frame.height };
          }
          pendingDirtyRef.current = null;
        }
        // A moved view keeps what the last frame said. With new pictures that is asked again: which
        // ones are damaged, and the pixels of those inside a mask or a boolean shape.
        const pictures = drawnLayerEpochRef.current !== layerEpoch;
        if (!preview) drawnLayerEpochRef.current = layerEpoch;
        if (pictures && !preview && result.reason === "region") return syncFrame(doc, width, height, region, rasterScale);
        return { scene: { ...frame, rgba: buf } as RendererScene };
      };
      if (windowed) {
        // D05: draw only the window around the camera. Layout keeps the preview viewport; scene
        // boxes and hit shapes come back in page px, whatever the scale of the bitmap.
        if (!renderWindow) {
          setSceneState(null);
          return;
        }
        const region = engineRegion(renderWindow);
        const synced = frameSync
          ? syncFrame(renderDocument, renderSize.width, renderSize.height, region, 1)
          : null;
        if (frameSync) {
          liveDrawRef.current = (doc, preview) => {
            try {
              const { scene } = syncFrame(doc, renderSize.width, renderSize.height, region, 1, preview);
              putFrameRef.current(scene);
              return scene;
            } catch {
              // The next document or the end of the drag draws again and reports what is wrong.
              frameSync.reset();
              return null;
            }
          };
        }
        const frame = synced
          ? synced.scene
          : renderer.projectFrame!(renderDocument, renderSize.width, renderSize.height, {
              profile: "shapes",
              region,
            });
        // The frame buffer is borrowed from WASM memory; keep a copy.
        const windowScene: RendererScene = synced ? synced.scene : { ...frame, rgba: frame.rgba.slice() };
        if (!frameSync && sceneKeyOf(document, pageId, focused) !== wire) {
          setSceneState(null);
          setSceneError("The document changed while the renderer was reading it.");
          return;
        }
        setSceneState((current) =>
          current &&
          current.wire === wire &&
          current.pageId === pageId &&
          current.pixelPreviewScale === pixelPreviewScale &&
          current.window !== null &&
          current.assetVersion === assetVersion &&
          sameRenderWindow(current.window, renderWindow) &&
          current.scene.layoutContentHash === windowScene.layoutContentHash &&
          current.scene.revision === windowScene.revision
            ? withNewPixels(current, windowScene, pixelVersion())
            : {
                scene: windowScene,
                wire,
                pageId,
                pixelPreviewScale,
                worldWidth: renderSize.width,
                worldHeight: renderSize.height,
                window: renderWindow,
                assetVersion,
                pixelVersion: pixelVersion(),
              },
        );
        setSceneError(null);
        return;
      }
      if (effectivePreviewWidth === 1440 && needsRenderWindow(surface.bounds, renderSize)) {
        setSceneState(null);
        setSceneError(translateNow("viewport.windowUnsupported"));
        return;
      }
      const rasterTarget = targetRasterSize(renderSize, pixelPreviewScale);
      if (!rasterTarget.ok) {
        setSceneState(null);
        setSceneError(rasterTarget.error);
        return;
      }
      const previewDoc = buildPixelPreviewDocument(renderDocument, rasterTarget.rasterScale);
      const synced = frameSync
        ? syncFrame(previewDoc, rasterTarget.width, rasterTarget.height, undefined, rasterTarget.rasterScale)
        : null;
      const rawProjected: RendererScene = synced
        ? synced.scene
        : renderer.projectShapes(previewDoc, rasterTarget.width, rasterTarget.height);
      const projected: RendererScene =
        rasterTarget.rasterScale === 1
          ? rawProjected
          : {
              ...rawProjected,
              nodes: normalizeSceneBoxesFromRaster(rawProjected.nodes, rasterTarget.rasterScale),
            };
      if (!frameSync && sceneKeyOf(document, pageId, focused) !== wire) {
        setSceneState(null);
        setSceneError("The document changed while the renderer was reading it.");
        return;
      }
      setSceneState((current) =>
        current &&
        current.wire === wire &&
        current.pageId === pageId &&
        current.pixelPreviewScale === pixelPreviewScale &&
        current.worldWidth === renderSize.width &&
        current.worldHeight === renderSize.height &&
        current.window === null &&
        current.assetVersion === assetVersion &&
        current.scene.layoutContentHash === projected.layoutContentHash &&
        current.scene.revision === projected.revision &&
        current.scene.width === projected.width &&
        current.scene.height === projected.height
          ? withNewPixels(current, projected, pixelVersion())
          : {
              scene: projected,
              wire,
              pageId,
              pixelPreviewScale,
              worldWidth: renderSize.width,
              worldHeight: renderSize.height,
              window: null,
              assetVersion,
              pixelVersion: pixelVersion(),
            },
      );
      setSceneError(null);
    } catch (error) {
      setSceneState(null);
      setSceneError(error instanceof Error ? error.message : String(error));
    }
  }, [
    renderer,
    document,
    page,
    pageId,
    surface,
    wire,
    effectivePreviewWidth,
    renderDocument,
    pixelPreviewScale,
    windowed,
    renderWindow,
    assetUrls,
    neededAssets,
    neededLayerAssets,
    assetsLoading,
    assetEpoch,
    layerEpoch,
    frameSync,
  ]);

  const assetUrlsRef = React.useRef(assetUrls);
  assetUrlsRef.current = assetUrls;
  // The metrics a trimmed text needs are read from the font files once, before the editor opens.
  React.useEffect(() => {
    for (const font of document.fonts ?? []) {
      const url = assetUrls[font.sha256];
      if (url) primeProjectFontMetricsFromDataUrl(font.sha256, url);
    }
  }, [document, assetUrls]);
  // PF22: pending image decodes belong to this canvas; closing it cancels them.
  const imageScope = React.useId();
  const layerWindow = sceneState?.window ?? null;
  const layerScale = layerWindow?.scale ?? (pixelPreviewScale === "off" ? 1 : pixelPreviewScale);
  // The engine draws image layers; it gets their pixels here, as they are decoded. A decode that
  // finished and "Retry" on an interrupted layer (D30) run it again.
  React.useEffect(() => {
    if (!renderer || !page || !sceneNodes) return;
    const inInstances = collectInstanceImageLayers(document, page, sceneNodes);
    let disposed = false;
    let run = 0;
    const supply = () => {
      const mine = (run += 1);
      void supplyImageLayers(
        renderer,
        [...imageLayers, ...inInstances],
        assetUrls,
        () => {
          if (!disposed) setLayerEpoch((value) => value + 1);
        },
        () => disposed || mine !== run,
        { scope: imageScope, scale: layerScale, ...(layerWindow ? { window: layerWindow } : {}) },
      );
    };
    supply();
    const off = subscribeImageRedraw(supply);
    return () => {
      disposed = true;
      off();
    };
  }, [renderer, document, page, sceneNodes, imageLayers, assetUrls, imageScope, layerScale, layerWindow]);
  React.useEffect(() => {
    return () => {
      releaseImageLayerScope(imageScope);
      releaseAssetImages(Object.values(assetUrlsRef.current));
    };
  }, [imageScope]);

  /** Puts a frame of the engine on the canvas, whole or only its changed parts. Answers what is wrong, if anything. */
  const putFrame = (frame: { rgba: Uint8Array; width: number; height: number }): string | null => {
    const canvas = bitmapRef.current;
    if (!canvas || renderPaused || contextLost) return null;
    const context = canvas.getContext("2d", cpuCanvas ? { willReadFrequently: true } : undefined);
    if (!context) return "2D canvas is unavailable in this browser.";
    if (frame.rgba.byteLength !== frame.width * frame.height * 4) return "Renderer RGBA size does not match the surface.";
    // D07: a patched frame differs from the one on the canvas only inside the dirty rectangles
    // collected since the last paint, so only those are copied and put.
    const painted = paintedRef.current;
    const pending = pendingDirtyRef.current;
    if (
      pending !== null &&
      painted !== null &&
      painted.buf === frame.rgba &&
      painted.context === context &&
      canvas.width === frame.width &&
      canvas.height === frame.height
    ) {
      const stride = frame.width * 4;
      const data = painted.image.data;
      for (const r of pending) {
        for (let y = r.y; y < r.y + r.height && data.buffer !== painted.buf.buffer; y += 1) {
          const from = y * stride + r.x * 4;
          data.set(frame.rgba.subarray(from, from + r.width * 4), from);
        }
        context.putImageData(painted.image, 0, 0, r.x, r.y, r.width, r.height);
      }
    } else {
      // Assigning a canvas size resets its backing store, so only do it when the size changed.
      if (canvas.width !== frame.width) canvas.width = frame.width;
      if (canvas.height !== frame.height) canvas.height = frame.height;
      const image = imageOver(frame.rgba, frame.width, frame.height, context);
      context.putImageData(image, 0, 0);
      paintedRef.current = { buf: frame.rgba, image, context };
    }
    pendingDirtyRef.current = [];
    bitmapSizeRef.current = { width: canvas.width, height: canvas.height };
    return null;
  };
  putFrameRef.current = putFrame;

  React.useLayoutEffect(() => {
    const canvas = bitmapRef.current;
    if (!canvas) return;
    if (renderPaused) return;
    if (contextLost) return;
    if (!activeScene) {
      // A scene that no longer matches the document is replaced by the projection effect in this
      // same commit (it either sets a fresh scene or clears the state), so the bitmap is kept
      // for the dirty-rectangle update. With no scene at all the canvas is blank and the next
      // frame must be put in full.
      if (sceneState !== null) return;
      paintedRef.current = null;
      bitmapSizeRef.current = null;
      const context = canvas.getContext("2d", cpuCanvas ? { willReadFrequently: true } : undefined);
      context?.clearRect(0, 0, Math.max(1, canvas.width), Math.max(1, canvas.height));
      return;
    }
    const wrong = putFrameRef.current(activeScene);
    if (wrong) setSceneError(wrong);
    // The camera or the pictures changed in the middle of a drag: show the drag again.
    else if (liveRef.current.operations) showLive(liveRef.current.operations);
    else if (liveRef.current.held) showHeld(liveRef.current.held);
  }, [activeScene, contextLost, cpuCanvas, paintEpoch, renderPaused, sceneState, showHeld, showLive]);

  React.useEffect(() => {
    const snapshot = {
      revision: document.manifest.revision,
      selection,
      documentBytes: () => new TextEncoder().encode(toJson(document)),
      buffer: activeScene?.rgba ?? new Uint8Array(),
    };
    if (deviceRef.current === null) deviceRef.current = new RenderDevice(snapshot);
    else deviceRef.current.note(snapshot);
  }, [activeScene, document, selection, wire]);

  // D35: a canvas with no context is repainted in full once it has one again (its bitmap is gone).
  const repaintFresh = React.useCallback(() => {
    paintedRef.current = null;
    pendingDirtyRef.current = null;
    setPaintEpoch((value) => value + 1);
  }, []);

  const restoreContext = React.useCallback(() => {
    deviceRef.current?.restore();
    setDeviceMode("gpu");
    setRescueReady(false);
    setRescueStatus(null);
    setContextLost(false);
    repaintFresh();
    report(t("viewport.report.contextRestored"));
  }, [repaintFresh, report, t]);

  React.useEffect(() => {
    const canvas = bitmapRef.current;
    if (!canvas) return;
    const onLost = (event: Event) => {
      event.preventDefault();
      setContextLost(true);
      setRescueStatus(null);
      setRescueReady(onRescueExport !== undefined);
      report(t("viewport.report.contextLost"));
    };
    const onRestored = () => restoreContext();
    canvas.addEventListener("contextlost", onLost);
    canvas.addEventListener("contextrestored", onRestored);
    return () => {
      canvas.removeEventListener("contextlost", onLost);
      canvas.removeEventListener("contextrestored", onRestored);
    };
  }, [canvasKey, hasCanvasSurface, onRescueExport, report, restoreContext, t]);

  const retryContext = React.useCallback(() => {
    const canvas = bitmapRef.current;
    if (canvas && !isCanvasContextLost(canvas)) {
      restoreContext();
      return;
    }
    const outcome = deviceRef.current?.lose({ restoreGpu: false, cpuAvailable: cpuFallbackAvailable() });
    if (!outcome) return;
    setDeviceMode(outcome.mode);
    if (outcome.mode === "cpu") {
      // A fresh canvas with a software-backed context takes over; the document is untouched.
      setCpuCanvas(true);
      setCanvasKey((value) => value + 1);
      setContextLost(false);
      setRescueStatus(null);
      repaintFresh();
      report(t("viewport.report.cpuFallback"));
      return;
    }
    setContextLost(true);
    setRescueReady(onRescueExport !== undefined);
    report(t("viewport.report.safeMode"));
  }, [onRescueExport, repaintFresh, report, restoreContext, t]);

  const downloadRescue = React.useCallback(async () => {
    if (!onRescueExport) return;
    try {
      setRescueStatus((await onRescueExport()) ? "done" : "failed");
    } catch {
      setRescueStatus("failed");
    }
  }, [onRescueExport]);

  /** The height at the bottom of the canvas under the assistant of a narrow window or an open panel of a phone; null with neither. */
  const coveredBySheet = (): number | null => {
    const view = viewRef.current;
    const sheets = [...(view?.closest(".lh-route")?.querySelectorAll("#lh-ai-dock:not([data-side]) > .lh-ai-dock, .lh-drawer--sheet") ?? [])].map((sheet) => sheet.getBoundingClientRect().top);
    return view && sheets.length > 0 ? Math.max(0, view.getBoundingClientRect().bottom - Math.min(...sheets)) : null;
  };

  /** The part of the page in sight: a new layer is put there, never under a sheet that lies on the canvas. */
  const worldInSight = () => {
    const size = getLiveViewSize();
    return visibleWorldRect(camera, { ...size, height: Math.max(1, size.height - (coveredBySheet() ?? 0)) });
  };

  /**
   * Heights at the top and the bottom of the canvas that lie under the notice and the floating tools: nothing is fitted there.
   * With `names` also the row for the names of the frames above them and for the size label under them.
   */
  const coveredByTools = (names = false) => {
    const view = viewRef.current;
    const box = view?.getBoundingClientRect();
    const boxOf = (selector: string) => view?.closest(".lh-canvas-root")?.querySelector(selector)?.getBoundingClientRect();
    const tools = boxOf(".lh-tool-pill");
    const above = [boxOf(".lh-canvas-topbar"), boxOf(".lh-canvas-glyph-note")];
    if (!box) return { top: 0, bottom: 0 };
    const floor = coveredBySheet() ?? (tools && tools.top > box.top + box.height / 2 ? Math.max(0, box.bottom - tools.top) : 0);
    return {
      top: Math.max(0, ...above.map((bar) => (bar ? bar.bottom - box.top : 0))) + (names && page && visibleRoots(seen!).some((node) => node.kind === "frame") ? frameNamesRoom() : 0),
      bottom: floor > 0 && names ? floor + SIZE_LABEL_ROOM : floor,
    };
  };

  /** The layer that was just added, until it is drawn and in sight. */
  const insertedRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    const id = insertedRef.current;
    if (id === null || !activeScene?.nodes.some((node) => node.id === id)) return;
    insertedRef.current = null;
    canvasActionsRef.current?.revealSelection();
  }, [activeScene]);

  /** The camera made by the last fit of the page; the page is still fitted while that one is shown. */
  const fittedCameraRef = React.useRef<Camera | null>(null);
  const fittedSizeRef = React.useRef({ width: 0, height: 0 });
  const fittedMaxZoomRef = React.useRef<number | undefined>(undefined);
  const fittedToOneRef = React.useRef(false);
  const showFitted = (size: { width: number; height: number }, maxZoom?: number, whole = !fittedToOneRef.current) => {
    // On a phone a whole page of frames is a row of stamps, so the page opens on the frame that can be read there.
    const readable = whole ? null : readableFrame(visibleRoots(seen!).flatMap((node) => boundsForIds(page!, activeScene?.nodes ?? null, [node.id.value]) ?? []), size, window.innerWidth);
    fittedToOneRef.current = readable !== null;
    const next = fitBounds(size, readable ?? boundsForPage(seen!, activeScene?.nodes ?? null), FIT_PADDING, maxZoom ?? (readable ? 1 : undefined), coveredByTools(true));
    fittedCameraRef.current = next;
    fittedSizeRef.current = size;
    fittedMaxZoomRef.current = maxZoom;
    setCamera(next);
  };
  // Automatic fit: see autoFitReason for when it may move the camera.
  const autoFitViewRef = React.useRef<AutoFitView | null>(null);
  React.useEffect(() => {
    const onInteraction = () => {
      interactedRef.current = true;
    };
    window.addEventListener("pointerdown", onInteraction, true);
    window.addEventListener("keydown", onInteraction, true);
    return () => {
      window.removeEventListener("pointerdown", onInteraction, true);
      window.removeEventListener("keydown", onInteraction, true);
    };
  }, []);
  React.useEffect(() => {
    if (initialCamera || userMovedRef.current || !page) return;
    if (viewSize.width < 2 || viewSize.height < 2) return;
    const previous = autoFitViewRef.current;
    const next: AutoFitView = {
      pageId: page.id.value,
      hasContent: page.ordered_root_ids.length > 0,
      measured: Boolean(activeScene) || (previous?.pageId === page.id.value && previous.measured),
      width: viewSize.width,
      height: viewSize.height,
    };
    autoFitViewRef.current = next;
    const reason = autoFitReason(previous, next, interactedRef.current, page.ordered_root_ids.every((id) => drawnByHandRef.current.has(id.value)));
    if (!reason) return;
    // An empty page or a small first layer must not blow the canvas up: what the user adds next would land off screen.
    const maxZoom = reason === "first-content" || !next.hasContent ? 1 : undefined;
    showFitted(viewSize, maxZoom, false);
  }, [initialCamera, page, activeScene, viewSize]);
  // The user put a panel away or took it back: a page that was whole in sight stays so. A page moved by hand stays there.
  const panelsFitRef = React.useRef({ panels, viewSize });
  React.useEffect(() => {
    const last = panelsFitRef.current;
    // The canvas gets its new size a moment after the panels.
    if (last.panels !== panels && last.viewSize === viewSize) return;
    panelsFitRef.current = { panels, viewSize };
    if (last.panels === panels || !page || fittedCameraRef.current !== freeCamera) return;
    // Nothing moves the view under a gesture that is under way.
    if (gestureRef.current || draftRef.current || panRef.current) return;
    showFitted(viewSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new camera or a new scene is no reason to fit
  }, [panels, viewSize]);
  // So it does when a bar over or under the canvas goes away and leaves more room, on a page that was not worked on:
  // one that was drawn on, selected on or dragged on stays under the hand. Less room is no reason: on a phone the
  // keyboard takes it for a while, and the text that is being written must not move.
  React.useEffect(() => {
    const { width, height } = fittedSizeRef.current;
    if (!page || workedRef.current || inlineEdit || dragPreview || fittedCameraRef.current === null || fittedCameraRef.current !== freeCamera) return;
    if (viewSize.width > width + 1 || viewSize.height > height + 1) showFitted(viewSize, fittedMaxZoomRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the size of the view is a reason here
  }, [viewSize]);

  React.useEffect(() => {
    if (!hasCanvasSurface) return;
    const view = viewRef.current;
    if (!view) return;
    const onWheel = (event: WheelEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-inline-editor]")) {
        return;
      }
      event.preventDefault();
      if (!Number.isFinite(event.deltaX) || !Number.isFinite(event.deltaY)) return;
      userMovedRef.current = true;
      const rect = view.getBoundingClientRect();
      const sx = event.clientX - rect.left;
      const sy = event.clientY - rect.top;
      const liveHeight = rect.height >= 2 ? rect.height : viewSizeRef.current.height;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? liveHeight : 1;
      const platform = detectPlatform(navigator.userAgent);
      const decision = resolvePlatformWheel(
        {
          platform,
          source: "wheel",
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          timeMs: event.timeStamp,
        },
        pinchStamp.current,
        unit,
      );
      if (decision.kind === "ignore-duplicate") return;
      if (decision.kind === "pinch") {
        pinchStamp.current = decision.stamp;
        if (decision.factor === 1) return;
        zoomGestureRef.current = true;
        setCamera((current) => zoomAtPoint(current, sx, sy, current.zoom * decision.factor));
        return;
      }
      const rawDx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
      const rawDy = event.shiftKey && event.deltaX === 0 ? 0 : event.deltaY;
      if (rawDx === 0 && rawDy === 0) return;
      setCamera((current) => panBy(current, -rawDx * unit, -rawDy * unit));
    };
    const onGesture = (event: Event) => {
      const scale = "scale" in event && typeof event.scale === "number" ? event.scale : 1;
      const decision = resolvePlatformWheel(
        {
          platform: detectPlatform(navigator.userAgent),
          source: "gesturechange",
          deltaX: 0,
          deltaY: (1 - scale) * 100,
          ctrlKey: true,
          metaKey: false,
          timeMs: event.timeStamp,
        },
        pinchStamp.current,
      );
      if (decision.kind === "ignore-duplicate") {
        event.preventDefault();
        return;
      }
      if (decision.kind !== "pinch" || decision.factor === 1) return;
      event.preventDefault();
      pinchStamp.current = decision.stamp;
      userMovedRef.current = true;
      const bounds = view.getBoundingClientRect();
      zoomGestureRef.current = true;
      setCamera((current) =>
        zoomAtPoint(current, bounds.width / 2, bounds.height / 2, current.zoom * decision.factor),
      );
    };
    view.addEventListener("wheel", onWheel, { passive: false });
    view.addEventListener("gesturechange", onGesture);
    return () => {
      view.removeEventListener("wheel", onWheel);
      view.removeEventListener("gesturechange", onGesture);
    };
  }, [hasCanvasSurface]);

  React.useEffect(() => {
    cancelInteractions();
  }, [tool, cancelInteractions]);

  // The faces are ready before the first letter: a text is chosen before it is opened for writing. A new text is
  // not chosen while it is written, and a font may still arrive for it.
  const mayWriteText = tool === "text" || inlineEdit !== null || (selection.length === 1 && page?.nodes.find((node) => node.id.value === selection[0])?.kind === "text");
  React.useEffect(() => {
    if (!mayWriteText) return;
    void loadEngineFaces();
    return followProjectFaces(document.fonts);
  }, [mayWriteText, selection, document.fonts]);

  const pointFromEvent = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      return screenToWorld(camera, event.clientX - rect.left, event.clientY - rect.top);
    },
    [camera],
  );

  /** What a drawing tool makes: the layer in its frame, with a fill that shows there (P1-B-06). */
  const newLayer = React.useCallback(
    (kind: "frame" | "rect" | "ellipse" | "text" | ShapeTool, rect: Rect, place: NewLayerPlace) => {
      if (!page) return null;
      const nodes = shownScene?.nodes ?? [];
      const under = colourAt(document, page, nodes, rect.x + rect.width / 2, rect.y + rect.height / 2);
      const paint = newLayerPaint(isShapeTool(kind) ? "rect" : kind, under, place.parentId === null);
      const shapeName = (n: number) => t(`shape.name.${kind as ShapeTool}`, { n });
      const built = isShapeTool(kind)
        ? createShapeCommand({ document, pageId, name: shapeName(nextNumber(page, shapeName)), shape: DEFAULT_SHAPES[kind], geometry: rect, paint })
        : createNodeCommand({ document, pageId, name: { frame: nextFrameName, rect: nextRectName, ellipse: nextEllipseName, text: nextTextName }[kind](page), kind, geometry: rect, paint, grids: newFrameGrids(rect.width, rect.height) });
      if (!built.ok) report(built.message);
      return built.ok ? { nodeId: built.nodeId, batch: putInFrame(built.batch, page, nodes, place, rect) } : null;
    },
    [document, page, pageId, report, shownScene, t],
  );

  const commitCreatedNode = React.useCallback(
    (kind: "frame" | "rect" | "ellipse" | ShapeTool, geometry: Rect, place: NewLayerPlace) => {
      const built = newLayer(kind, geometry, place);
      if (!built) return;
      const batch: CanvasBatch = { ...built.batch, idempotency_key: `create-${kind}:${built.nodeId}` };
      drawnByHandRef.current.add(built.nodeId);
      if (onPreview) {
        const preview = onPreview(batch);
        if (!preview.ok) {
          report(preview.error.message);
          return;
        }
      }
      const applied = onCommand(batch);
      if (!applied.ok) {
        report(applied.error.message);
        return;
      }
      onSelectionChange([built.nodeId]);
      const label = t(({ frame: "viewport.kind.frame", rect: "viewport.kind.rectangle", ellipse: "viewport.kind.ellipse", polygon: "viewport.kind.polygon", star: "viewport.kind.star" } as const)[kind]);
      report(t("viewport.report.created", { label, revision: applied.value.revision }));
      // P1-B-07: one use, then back to selecting.
      onToolChange("select");
    },
    [newLayer, onCommand, onPreview, onSelectionChange, onToolChange, report, t],
  );

  /** P1-B-07: writing begins at once; the text makes the layer when it ends, so an empty one never exists. */
  const beginNewText = React.useCallback(
    (at: Rect, place: NewLayerPlace, wraps: boolean) => {
      const built = newLayer("text", at, place);
      const [create] = built?.batch.operations ?? [];
      if (!built || create?.kind !== "CreateNode") return;
      const node: Node = { ...create.node, size_mode: [wraps ? "fixed" : "hug", "hug"] };
      drawnByHandRef.current.add(built.nodeId);
      cancelInteractions();
      const session: InlineEditSession = {
        key: (inlineEditCount.current += 1),
        nodeId: built.nodeId,
        pageId,
        name: node.name,
        opened: "",
        create: { operations: [{ ...create, node }, ...built.batch.operations.slice(1)], node, rect: at },
      };
      inlineEditRef.current = session;
      setInlineEdit(session);
      onSelectionChange([]);
      report(t("viewport.report.editing", { name: node.name, keys: formatShortcut("Mod+Enter") ?? "" }));
      onToolChange("select");
    },
    [cancelInteractions, newLayer, onSelectionChange, onToolChange, pageId, report, t],
  );

  // Beside the canvas the new layer is listed and chosen from its first letter; the rest follows while the user
  // writes, a few times a second. An empty text makes no layer.
  const writtenText = inlineEdit && inlineEdit.pageId === pageId ? inlineEdit : null;
  const draftTimer = React.useRef<number | null>(null);
  const draftShown = React.useRef(false);
  const draftNow = React.useRef<{ characters: string; size: { width: number; height: number }; runs?: StyledRange[] | undefined } | null>(null);
  const showTextDraft = React.useCallback(
    (session: InlineEditSession, characters: string, size: { width: number; height: number }, runs?: StyledRange[]) => {
      draftTimer.current = null;
      if (!page || !onTextDraft) return;
      if (!session.create) {
        const text = page.nodes.find((node) => node.id.value === session.nodeId)?.text;
        draftShown.current = true;
        if (text) onTextDraft({ nodeId: session.nodeId, existing: true, operations: [{ kind: "UpdateNode", id: { value: session.nodeId }, patch: { text: { ...text, characters, ...(runs === undefined ? {} : { runs }) } } }] });
        return;
      }
      draftShown.current = characters.trim() !== "";
      if (!draftShown.current) onTextDraft(null);
      else onTextDraft({ nodeId: session.nodeId, operations: newTextOperations(session.create, page, characters, () => size).operations });
    },
    [onTextDraft, page],
  );
  React.useEffect(() => {
    if (!writtenText) return undefined;
    return () => {
      if (draftTimer.current !== null) window.clearTimeout(draftTimer.current);
      draftTimer.current = null;
      draftShown.current = false;
      onTextDraft?.(null);
    };
  }, [writtenText, onTextDraft]);

  const drawing = {
    document,
    pageId,
    page,
    camera,
    onCommand,
    onPreview,
    onSelectionChange,
    onDrawn: (nodeId: string) => void drawnByHandRef.current.add(nodeId),
    report,
    sceneNodes: activeScene?.nodes ?? null,
    snapEnabled,
    pixelSnap: pixelSnapEnabled,
  };
  // The editors of paths work on the points as they are drawn (`paint.path-box.1`).
  const drawnPage = React.useMemo(() => drawnPaths(page, activeScene?.nodes ?? null), [page, activeScene?.nodes]);
  const pen = usePenTool({ ...drawing, page: drawnPage, enabled: tool === "pen" });
  const line = usePenTool({ ...drawing, page: drawnPage, enabled: tool === "line", line: { clickedLength: CLICKED_SIZE, onDone: () => onToolChange("select") } });
  const arrow = usePenTool({ ...drawing, page: drawnPage, enabled: tool === "arrow", line: { clickedLength: CLICKED_SIZE, head: "arrow", onDone: () => onToolChange("select") } });
  const pencil = usePencilTool({ ...drawing, page: drawnPage, enabled: tool === "pencil" });
  /** Between the two panels there is room for it among the tools above the canvas. */
  const noteInBar = useMediaQuery("(min-width: 1280px)", false);
  const touch = useMediaQuery("(pointer: coarse)", false);
  const pathTool = tool === "pen" ? pen : tool === "line" ? line : tool === "arrow" ? arrow : null;
  const slice = useSliceTool({
    enabled: tool === "slice",
    document,
    pageId,
    page,
    camera,
    areaId: sliceArea ?? null,
    onAreaChange: (id) => onSliceAreaChange?.(id),
    onCommand,
    report,
    touch,
  });
  // D64b: on-canvas point editing of a selected path (Select tool; see pathEditTool.tsx).
  const pathEdit = usePathEdit({
    enabled: tool === "select",
    document,
    pageId,
    page: drawnPage,
    camera,
    sceneNodes: activeScene?.nodes ?? null,
    selection,
    snapEnabled,
    pixelSnap: pixelSnapEnabled,
    onCommand,
    onPreview,
    onSelectionChange,
    onClickOutside: (world) => {
      const id = page ? topmostSelectable(page, hitSceneNodes, world.x, world.y).id : null;
      onSelectionChange(id ? [id] : []);
    },
    report,
  });

  const shapeConvert = useShapeConvert({ document, page, sceneNodes: activeScene?.nodes ?? null, onCommand, onPreview, report, enter: pathEdit.enter });
  // ED30: the same for a vector network (see networkEditTool.tsx).
  const networkEdit = useNetworkEdit({
    enabled: tool === "select",
    document,
    pageId,
    page: drawnPage,
    camera,
    sceneNodes: activeScene?.nodes ?? null,
    selection,
    snapEnabled,
    pixelSnap: pixelSnapEnabled,
    onCommand,
    onPreview,
    onSelectionChange,
    report,
  });

  // V5-F08: guides (see guideTool.tsx). One thing is chosen at a time: a guide, layers, or an export area.
  const [ownGuide, setOwnGuide] = React.useState<GuideRef | null>(null);
  const heldGuide = guideProp !== undefined ? guideProp : ownGuide;
  const selectedGuide = !helps.guidesHidden && page && heldGuide && findGuide(page, heldGuide) ? heldGuide : null;
  const selectGuide = React.useCallback(
    (next: GuideRef | null) => {
      setOwnGuide(next);
      onGuideChange?.(next);
    },
    [onGuideChange],
  );
  React.useEffect(() => {
    if ((selection.length > 0 || sliceArea) && heldGuide) selectGuide(null);
  }, [heldGuide, selection, sliceArea, selectGuide]);
  const guideTool = useGuideTool({
    page,
    pageId,
    revision: document.manifest.revision,
    camera,
    viewRef,
    rulers,
    editable: !editLocked,
    lines: () => (seen && !helps.guidesHidden ? collectGuideLines(seen, shownScene?.nodes ?? null) : []),
    frameBox: (id) => shownScene?.nodes.find((node) => node.id === id) ?? page?.nodes.find((node) => node.id.value === id)?.geometry ?? null,
    frameAt: (x, y) =>
      (page && seen && deepHitStack(seen, hitSceneNodes, x, y).find((hit) => hit.selectable && page.nodes.some((node) => node.id.value === hit.id && node.kind === "frame"))?.id) ?? null,
    layerClick: (event) => {
      const rect = viewRef.current?.getBoundingClientRect();
      const world = screenToWorld(camera, event.clientX - (rect?.left ?? 0), event.clientY - (rect?.top ?? 0));
      const id = pickedAt(world);
      const node = id ? page?.nodes.find((item) => item.id.value === id) : undefined;
      // A top frame is the ground its guides stand on.
      if (!id || !node || (node.kind === "frame" && node.parent_id === null)) return null;
      return () => onSelectionChange(event.shiftKey ? toggleSelection(selection, id) : [id]);
    },
    // Moving and removing are what the arrows and Delete do on a guide too; any other command of theirs comes first.
    ownKey: (event) => {
      const combo = eventToCombo(event);
      return combo !== null && ownCommandsFor(combo, getKeymapSnapshot()).some((id) => !id.startsWith("nudge-") && id !== "delete");
    },
    selected: selectedGuide,
    onSelect: (next) => {
      if (next) {
        onSelectionChange([]);
        onSliceAreaChange?.(null);
      }
      selectGuide(next);
    },
    onMarkFrame: (id) => setDropHint(id === null ? null : { target: id, line: null, cell: null }),
    onShowGuides: () => setViewPreferences({ guidesHidden: false }),
    onCommand,
    report,
  });
  cancelGuideRef.current = guideTool.cancel;

  const duplicateSelection = React.useCallback(() => {
    if (!page || selection.length === 0) return;
    const built = duplicateSelectionCommand({
      document,
      pageId,
      selection,
      sceneNodes: shownScene?.nodes,
      memory: duplicateMemoryRef.current,
    });
    if (!built.ok) {
      report(built.message);
      return;
    }
    if (onPreview) {
      const preview = onPreview(built.batch);
      if (!preview.ok) {
        report(preview.error.message);
        return;
      }
    }
    const applied = onCommand(built.batch);
    if (!applied.ok) {
      report(applied.error.message);
      return;
    }
    duplicateMemoryRef.current = {
      revision: applied.value.revision,
      selectionIds: [...built.newIds],
      offset: { ...built.offset },
    };
    onSelectionChange(built.newIds);
    report(
      t("viewport.report.duplicated", {
        count: built.newIds.length,
        x: built.offset.x,
        y: built.offset.y,
        revision: applied.value.revision,
      }),
    );
  }, [document, onCommand, onPreview, onSelectionChange, page, pageId, report, selection, t]);

  const [zoomMenuOpen, setZoomMenuOpen] = React.useState(false);
  const zoomTool = useZoomTool({
    tool,
    onToolChange,
    viewRef,
    camera,
    setCamera,
    covered: () => coveredByTools(),
    viewSize: () => getLiveViewSize(),
    moved: () => {
      userMovedRef.current = true;
    },
  });
  cancelZoomRef.current = zoomTool.cancel;

  if (!page || !surface) {
    return <p role="alert">{t("viewport.pageMissing", { pageId })}</p>;
  }

  const panning = tool === "hand" || spaceDown;

  // V5-F08: the handles for gap, padding and even spacing (see spacingTool.tsx).
  const spacingTool = useSpacingTool({
    document,
    page,
    pageId,
    selection,
    sceneNodes: activeScene?.nodes ?? null,
    grids: activeScene?.grids,
    camera,
    viewRef,
    shown: tool === "select" && !panning && !editLocked && inlineEdit === null && pathEdit.editingId === null && networkEdit.editingId === null && dragPreview === null && !holding,
    whole: () => pixelSnapEnabledRef.current,
    onCommand,
    showLive,
    endLive,
    onPreviewBoxes: (boxes) => {
      if (!boxes) setDragPreview(null);
      else previewBoxes(boxes, { ...unionBounds([...boxes.values()]), rotation: 0 });
    },
    report,
  });
  cancelSpacingRef.current = spacingTool.cancel;
  // V5-W02: the columns and rows of a chosen grid (see gridTrackTool.tsx).
  const trackTool = useGridTrackTool({
    document,
    page,
    selection,
    sceneNodes: activeScene?.nodes ?? null,
    grids: activeScene?.grids,
    camera,
    viewRef,
    shown: tool === "select" && !panning && !editLocked && inlineEdit === null && pathEdit.editingId === null && networkEdit.editingId === null && dragPreview === null && !holding,
    onCommand,
    showLive,
    endLive,
    report,
    renderer,
  });
  cancelTracksRef.current = trackTool.cancel;
  liveSceneRef.current = trackTool.onLiveScene;
  // While cells are being marked, one finger marks and two fingers move and zoom the canvas. The browser's
  // own touch scroll and pinch are turned off (touch-action on the view), so the gesture stays with the app.
  const touchMarkingRef = React.useRef<{ pointers: Map<number, { x: number; y: number }>; pinch: { mid: { x: number; y: number }; dist: number; camera: Camera } | null }>({ pointers: new Map(), pinch: null });
  const touchLocal = (event: { clientX: number; clientY: number }) => {
    const rect = viewRef.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };
  const touchMid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const touchDist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const resetTouchMarking = () => {
    touchMarkingRef.current = { pointers: new Map(), pinch: null };
  };
  React.useEffect(() => {
    if (!trackTool.markingActive) resetTouchMarking();
  }, [trackTool.markingActive]);
  const viewClass = [
    "lh-canvas-view",
    panning ? "lh-canvas-view--hand" : "",
    tool === "frame" && !panning ? "lh-canvas-view--frame" : "",
    (tool === "rect" || isShapeTool(tool)) && !panning ? "lh-canvas-view--rect" : "",
    tool === "ellipse" && !panning ? "lh-canvas-view--ellipse" : "",
    tool === "text" && !panning ? "lh-canvas-view--text" : "",
    tool === "slice" && !panning ? "lh-canvas-view--rect" : "",
    tool === "zoom" && !panning ? (altHeld ? "lh-canvas-view--zoom lh-canvas-view--zoom-out" : "lh-canvas-view--zoom") : "",
    (pathTool || tool === "pencil") && !panning ? "lh-canvas-view--pen" : "",
    tool === "pencil" && !panning ? "lh-canvas-view--pencil" : "",
    page.canvas_color ? "lh-canvas-view--colored" : "",
    loading ? "lh-canvas-view--loading" : "",
    guideTool.hover && tool === "select" && !panning ? `lh-canvas-view--guide-${guideTool.hover}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const boxForNode = (id: string): Rect | null => {
    if (dragPreview && dragPreview.nodeId === id) {
      return dragPreview.rect;
    }
    const other = dragPreview?.others?.[id] ?? liveBoxes?.get(id);
    if (other) return other;
    // The names of all frames ask for their boxes on every frame of a drag, so the layers are looked up, not searched.
    const source = (activeScene && byId(activeScene.nodes).get(id)) ?? placeWithoutPicture(byId(page.nodes), id);
    if (!source) return null;
    return { x: source.x, y: source.y, width: source.width, height: source.height };
  };

  /** The box as drawn on the screen now; right after an edit that is still the box before it. */
  const shownBoxForNode = (id: string): Rect | null => {
    const drawn = activeScene ? null : shownScene?.nodes.find((node) => node.id === id);
    return drawn ? { x: drawn.x, y: drawn.y, width: drawn.width, height: drawn.height } : boxForNode(id);
  };

  const rotationForNode = (id: string): number => {
    const box = activeScene ? byId(activeScene.nodes).get(id) : undefined;
    const rotation = dragPreview?.turns?.[id] ?? (box ? box.rotation : byId(page.nodes).get(id)?.geometry.rotation) ?? 0;
    return Number.isFinite(rotation) ? rotation : 0;
  };

  const selectionFree = selection.every((id) => selectionBlockIn(byId(asShown!.nodes), id).ok);
  const selectionBoxes: Array<{ id: string; rect: Rect; interactive: boolean; rotation: number }> = [];
  for (const id of loading ? [] : selection) {
    const rect = boxForNode(id);
    if (!rect) continue;
    const interactive =
      tool === "select" && selection.length === 1 && selectionFree;
    selectionBoxes.push({ id, rect, interactive, rotation: rotationForNode(id) });
  }

  /** The box that holds a selection of several layers: its handles resize and turn all of them together. */
  const commonBox = ((): TurnedRect | null => {
    if (selectionBoxes.length < 2) return null;
    return dragPreview?.common ?? { ...unionBounds(selectionBoxes.map((box) => turnedBounds({ ...box.rect, rotation: box.rotation }))), rotation: 0 };
  })();
  // At rest the chip gives way to the design; while the size changes it stays under the box.
  const chipBox = commonBox ?? selectionBoxes[0]?.rect ?? null;
  const chipZoom = 2 ** (Math.round(Math.log2(camera.zoom) * 4) / 4);
  const chipKey = chipBox ? `${selection.join()}|${chipBox.x},${chipBox.y},${chipBox.width},${chipBox.height}` : "";
  const [chipFree, chipOnPictures] = React.useMemo(
    () => [false, true].map((onPictures) => !chipBox ? [] : chipPlaces(page, selection, chipBox, chipZoom, boxForNode, onPictures)) as [ChipPlace[], ChipPlace[]],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chipKey stands for the box and the selection; boxForNode is new on every render
    [page, chipKey, chipZoom],
  );
  const chipRoots = ((): Rect[] => {
    const nodes = byId(page.nodes);
    let up = nodes.get(selection[0] ?? "")?.parent_id?.value;
    // The chip turns with the box it hangs on, so for a turned layer there is no place off the frame.
    if (!up || (!commonBox && selectionBoxes[0]?.rotation)) return [];
    for (let next = nodes.get(up)?.parent_id?.value; next; next = nodes.get(next)?.parent_id?.value) up = next;
    return [up, ...page.ordered_root_ids.map((id) => id.value).filter((id) => id !== up && nodes.get(id)?.visible)].flatMap((id) => boxForNode(id) ?? []);
  })();
  const chipAt = ((): ChipSpot => {
    if (!chipBox) return "below";
    // The widths and the zoom float over the upper edge: a chip under them is not seen.
    const view = visibleWorldRect(camera, viewSize);
    const bar = Math.min((touch ? 66 : 44) / camera.zoom, view.height);
    return chipInView(chipFree, chipBox, camera.zoom, { ...view, y: view.y + bar, height: view.height - bar }, chipRoots, chipOnPictures, spacingTool.middles.map(({ x, y }) => screenToWorld(camera, x, y)));
  })();
  const chipOff = typeof chipAt === "string" ? null : chipAt;
  /** The corners of the one selected layer, as they are drawn: a token may give their radius. */
  const roundNode = selectionBoxes.length === 1 && selectionBoxes[0]!.interactive ? byId(page.nodes).get(selection[0]!) : undefined;
  const roundCorners = hasCorners(roundNode) ? (resolveNodeCorners(document, roundNode, effectiveArtworkTheme(document)) ?? roundNode.surface?.corners ?? DEFAULT_CORNERS) : null;
  const commonInteractive = commonBox !== null && tool === "select" && selectionFree;

  // UX07: measure overlay (document coordinates; zoom only places the lines on screen).
  let measurements: Measurement[] = [];
  let measureSummary = "";
  if (altHeld && !dragPreview && selection.length === 1 && measureTargetId && measureTargetId !== selection[0]) {
    const selectedRect = boxForNode(selection[0]!);
    const targetRect = boxForNode(measureTargetId);
    if (selectedRect && targetRect) {
      measurements = measureBetween(selectedRect, targetRect);
      measureSummary = measurements.map((m) => `${m.side} ${m.label}px`).join(", ");
    }
  }

  const inlineNode =
    inlineEdit && inlineEdit.pageId === pageId
      ? page.nodes.find((item) => item.id.value === inlineEdit.nodeId && item.kind === "text") ?? inlineEdit.create?.node ?? null
      : null;
  const inlineRect = inlineNode && inlineNode === inlineEdit?.create?.node ? inlineEdit.create.rect : inlineNode ? shownBoxForNode(inlineNode.id.value) : null;

  // Typed at the size it is drawn at: that of the width range its outer frame is in (layout.width-text.1).
  const inlineDrawn = inlineNode ? nodeForRange(inlineNode, projectedRangeId(document, pageId, inlineNode.id.value, activeScene?.nodes)) : null;

  const draftRect = draft ? drawnRect(draft) : null;
  const marqueeRect = marquee ? normalizeRect(marquee.x0, marquee.y0, marquee.x1, marquee.y1) : null;

  /** The boxes that a handle takes: of the one selected layer, or of all of them without the ones inside others. */
  const handledBoxes = (): { boxes: Map<string, TurnedRect>; rect: Rect } | null => {
    if (tool !== "select" || selection.length === 0 || !selectionFree) return null;
    const boxes = new Map<string, TurnedRect>();
    for (const id of topmostIds(page, selection)) {
      const rect = boxForNode(id);
      if (rect) boxes.set(id, { ...rect, rotation: rotationForNode(id) });
    }
    const rect = commonBox ?? (selection.length === 1 ? boxForNode(selection[0]!) : null);
    return rect && boxes.size > 0 ? { boxes, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } } : null;
  };

  const findHandleHit = (
    world: { x: number; y: number },
    target: EventTarget | null,
  ): { boxes: Map<string, TurnedRect>; handle: SnapHandle | "turn"; rect: Rect } | null => {
    const held = handledBoxes();
    if (!held) return null;
    const targetEl = target instanceof HTMLElement ? target.closest<HTMLElement>("[data-handle]") : null;
    const attrHandle = targetEl?.dataset.handle as SnapHandle | undefined;
    if (attrHandle && HANDLES.includes(attrHandle)) return { ...held, handle: attrHandle };
    // A rotated outline has its handles elsewhere; only the handle elements can be hit.
    if (selection.length > 1 || rotationForNode(selection[0]!) === 0) {
      const handle = handleAt(held.rect, camera.zoom, world.x, world.y);
      if (handle) return { ...held, handle };
    }
    return target instanceof HTMLElement && target.closest("[data-turn]") ? { ...held, handle: "turn" } : null;
  };

  /**
   * The layers that a drag from the layer `id` takes. A drag that begins on the selection takes all of it. A
   * selected frame of the page is the ground its layers lie on, so a layer in it still goes alone.
   */
  const draggedFrom = (id: string): string[] => {
    const nodes = byId(page.nodes);
    const chosen = new Set(selection);
    for (let node = nodes.get(id); node; node = node.parent_id ? nodes.get(node.parent_id.value) : undefined) {
      if (!chosen.has(node.id.value)) continue;
      const ground = node.kind === "frame" && node.parent_id === null && node.id.value !== id;
      if (!ground || selection.length > 1) return [...selection];
    }
    return [id];
  };

  /** The layer that a plain press at this canvas point picks. */
  const pickedAt = (world: { x: number; y: number }): string | null => {
    if (!page || !shownScene) return null;
    const hit = outlineMode
      ? pickOutlineStrokeHit(seen!, shownScene.nodes, world.x, world.y, camera.zoom)
      : topmostSelectable(seen!, hitSceneNodes, world.x, world.y);
    return hit?.id ?? null;
  };

  /**
   * True when a press here would take a chosen layer: it then wins over a guide, which often lies on the layer's edge.
   * A top frame is the ground its guides stand on, and does not take them from the pointer.
   */
  const takesChosenLayer = (world: { x: number; y: number }): boolean => {
    if (!page || !shownScene || selection.length === 0) return false;
    const id = pickedAt(world);
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    for (let node = id ? byId.get(id) : undefined; node; node = node.parent_id ? byId.get(node.parent_id.value) : undefined) {
      if (selection.includes(node.id.value)) return !(node.kind === "frame" && node.parent_id === null);
    }
    return false;
  };

  /** Whether the layer lies in the other one, at any depth. */
  const liesIn = (id: string, outer: string): boolean => {
    const byId = new Map(page!.nodes.map((node) => [node.id.value, node]));
    for (let node = byId.get(id)?.parent_id; node; node = byId.get(node.value)?.parent_id) if (node.value === outer) return true;
    return false;
  };

  /**
   * V5-F08: the side of the one chosen layer under the pointer. A click there keeps the layer chosen, so that the
   * second click of a double click still means it; a layer inside it is pressed as ever.
   */
  const sideZone = (world: { x: number; y: number }): { id: string; axes: Axes } | null => {
    if (selection.length !== 1 || !page || !shownScene || pathEdit.editingId !== null || networkEdit.editingId !== null) return null;
    const id = selection[0]!;
    const box = shownScene.nodes.find((node) => node.id === id);
    if (!box || !selectionBlock(asShown!, id).ok) return null;
    const at = uprightPoint(box, world.x, world.y);
    const axes = sidesAt({ x: at.x - box.x, y: at.y - box.y }, box, camera.zoom);
    if (!axes) return null;
    // Outside the layer a press on another one means that one, unless it holds this layer or lies under all of it.
    const under = topmostSelectable(seen!, hitSceneNodes, world.x, world.y).id;
    if (under && under !== id && !liesIn(id, under)) {
      const below = shownScene.nodes.find((node) => node.id === under);
      const covers = below && below.x <= box.x && below.y <= box.y && below.x + below.width >= box.x + box.width && below.y + below.height >= box.y + box.height;
      if (!covers) return null;
    }
    return { id, axes };
  };

  const fitFillLayer = (how: "auto" | "fit" | "fill", id: string | undefined, axes: Axes) => {
    if (!id) {
      report(t("fitFill.one"));
      return;
    }
    const built = fitOrFill({ document, pageId, id, how, axes, sceneNodes: activeScene?.nodes ?? null, chosenRangeId: chosenRangeId ?? null });
    if (!built.ok) {
      report(built.message);
      return;
    }
    const applied = built.batch.operations.length > 0 ? onCommand(built.batch) : null;
    report(applied && !applied.ok ? commandErrorText(applied.error) : built.message);
  };

  const arrangeByLinks = () => {
    const built = linkArrangeCommand({ document, pageId, sceneNodes: activeScene?.nodes ?? null, whole: pixelSnapEnabledRef.current });
    if (!built.ok) {
      report(built.message);
      return;
    }
    const applied = built.batch.operations.length > 0 ? onCommand(built.batch) : null;
    report(applied && !applied.ok ? commandErrorText(applied.error) : built.message);
  };

  const repeatLayer = (columns: number, rows: number, gap: number) => {
    const id = selection.length === 1 ? selection[0] : undefined;
    if (!id) {
      report(t("fitFill.one"));
      return;
    }
    const built = repeatCommand({ document, pageId, id, columns, rows, gap, sceneNodes: activeScene?.nodes ?? null, whole: pixelSnapEnabledRef.current });
    if (!built.ok) {
      report(built.message);
      return;
    }
    const applied = onCommand(built.batch);
    report(applied.ok ? built.message : commandErrorText(applied.error));
  };

  const beginMoveGesture = (
    event: React.PointerEvent<HTMLDivElement>,
    world: { x: number; y: number },
    id: string,
    ids: string[],
    click?: () => void,
  ) => {
    gestureRef.current = {
      kind: "move",
      pointerId: event.pointerId,
      nodeId: id,
      nodeIds: ids,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startWorld: world,
      moved: false,
      click,
    };
  };

  /** UX07: first painted node under the pointer that is neither the selected node nor inside it. */
  const updateMeasureTarget = (clientX: number, clientY: number) => {
    if (!activeScene || selection.length !== 1 || tool !== "select") {
      setMeasureTargetId(null);
      return;
    }
    const rect = viewRef.current?.getBoundingClientRect();
    if (!rect) return;
    const world = screenToWorld(camera, clientX - rect.left, clientY - rect.top);
    const selectedId = selection[0]!;
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const insideSelected = (id: string): boolean => {
      const seen = new Set<string>();
      let current: string | null = id;
      while (current && !seen.has(current)) {
        if (current === selectedId) return true;
        seen.add(current);
        current = byId.get(current)?.parent_id?.value ?? null;
      }
      return false;
    };
    const target = deepHitStack(seen!, hitSceneNodes, world.x, world.y).find((hit) => !insideSelected(hit.id));
    setMeasureTargetId(target ? target.id : null);
  };

  /** A hidden grid or guide, and a grid too fine to be drawn, attract nothing. */
  const snapHelps = () => {
    const { gridsHidden, guidesHidden } = getViewPreferences();
    return { grids: !gridsHidden, guides: !guidesHidden, zoom: camera.zoom };
  };

  const drawnPoint = (world: { x: number; y: number }, free: boolean) => {
    const targets = snapEnabledRef.current ? canvasSnapTargets(document, seen!, activeScene?.nodes ?? null, [], snapHelps()) : [];
    return snapPoint({ x: aimed(world.x, free), y: aimed(world.y, free) }, targets, camera.zoom, {
      disabled: free,
      pixelSnap: pixelSnapEnabledRef.current,
    });
  };

  /** An export area that is moved keeps to what a moved layer keeps to. */
  const movedArea = (rect: Rect, free: boolean): Rect => {
    const targets = snapEnabledRef.current ? canvasSnapTargets(document, page, activeScene?.nodes ?? null, [], snapHelps()) : [];
    return snapMoveRect(rect, targets, camera.zoom, { disabled: free, pixelSnap: pixelSnapEnabledRef.current }).rect;
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    // The focus ring (canvas.css) is for a person who walks through the page with Tab.
    delete event.currentTarget.dataset.byTab;
    if (event.button !== 0) return;
    // A click with Control asks for the menu on a Mac.
    if (event.ctrlKey && isMacPlatform()) return;
    // A button drawn on the canvas keeps its own press: a captured pointer would take its click away.
    if (event.target instanceof Element && event.target.closest("[data-inline-editor], [data-own-press]")) return;
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (trackTool.markingActive && event.pointerType === "touch") {
      const touch = touchMarkingRef.current;
      touch.pointers.set(event.pointerId, touchLocal(event));
      if (touch.pointers.size >= 2) {
        // A second finger ends the marking of any drag and takes the canvas: two fingers move and zoom.
        trackTool.cancel();
        const [a, b] = [...touch.pointers.values()];
        touch.pinch = { mid: touchMid(a!, b!), dist: touchDist(a!, b!), camera: freeCamera };
        return;
      }
    }
    if (panning || spaceRef.current) {
      panRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, camera };
      return;
    }
    if (loading) return;
    if (zoomTool.onPointerDown(event)) return;
    const world = pointFromEvent(event);
    if (guideTool.onRulerDown(event)) return;
    if (tool === "pencil") {
      if (pencil.pointerId !== null && event.pointerId !== pencil.pointerId) {
        // A second finger drops the stroke and pans, as with any two-finger gesture.
        pencil.cancel();
        report(t("pencil.report.secondFinger"));
        panRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, camera };
        return;
      }
      pencil.onPointerDown(event);
      return;
    }
    if (pathTool) {
      pathTool.onPointerDown(event);
      return;
    }
    if (tool === "slice") {
      // Keys go to a chosen guide first: the press of the area tool lets go of it, on empty canvas too.
      if (selectedGuide) selectGuide(null);
      slice.onPointerDown(event, world, drawnPoint(world, isSnapOverride(event)));
      return;
    }
    if (tool === "select" && pathEdit.onPointerDown(event)) return;
    if (tool === "select" && networkEdit.onPointerDown(event)) return;
    if (tool === "frame" || tool === "rect" || tool === "ellipse" || tool === "text" || isShapeTool(tool)) {
      const snapped = drawnPoint(world, isSnapOverride(event));
      setDraft({
        x0: snapped.x,
        y0: snapped.y,
        x1: snapped.x,
        y1: snapped.y,
        square: event.shiftKey,
        centred: event.altKey,
        startClientX: event.clientX,
        startClientY: event.clientY,
      });
      const place = placeAt(dropFinder(seen!, drawnBoxes(seen!, shownScene?.nodes)), world.x, world.y);
      drawnInRef.current = place;
      setDropHint(place.parentId === null ? null : { target: place.parentId, line: place.line, cell: null });
      return;
    }

    if (!shownScene) {
      if (!event.shiftKey) onSelectionChange([]);
      report(t("viewport.report.sceneUnavailable"));
      return;
    }

    const hitNodes = hitSceneNodes;
    const stack = deepHitStack(seen!, hitNodes, world.x, world.y);
    if (!event.altKey) setHitList(null);
    const root = event.currentTarget.closest(".lh-canvas-root")?.getBoundingClientRect();
    const at = { x: event.clientX - (root?.left ?? 0), y: event.clientY - (root?.top ?? 0) };
    /** A plain click selects and says nothing more; the list comes when a layer is in the way or the user goes deeper. */
    const listHits = () => {
      if (stack.length < 2) return;
      const height = Math.min(HIT_LIST.maxHeight, 34 + stack.length * 30);
      setHitList({
        hits: stack,
        left: Math.max(8, Math.min(at.x + 14, (root?.width ?? 0) - HIT_LIST.width - 8)),
        top: Math.max(8, Math.min(at.y + 14, (root?.height ?? 0) - height - 8)),
      });
    };
    const selectDeeper = () => {
      const current = selection.length === 1 ? selection[0]! : null;
      const groupHit = current
        ? enterGroupHit(page, hitNodes, world.x, world.y, current)
        : null;
      const deepHit = groupHit ?? nextDeepHit(stack, selection);
      if (deepHit) {
        onSelectionChange([deepHit.id]);
        report(t("viewport.report.deepSelected", { name: deepHit.name, kind: layerKindText(t, deepHit.kind) }));
        return;
      }
      const blocked = stack.find((hit) => !hit.selectable);
      if (blocked?.blockedReason) report(describeSelectionBlock(page, blocked.id, blocked.blockedReason));
      else report(t("viewport.report.noDeeper"));
    };
    const shift = event.shiftKey;
    /** A handle can lie over another layer: a press without a drag still selects that one. */
    const clickBelow = () => {
      const { id } = topmostSelectable(seen!, hitNodes, world.x, world.y);
      if (id) onSelectionChange(shift ? toggleSelection(selection, id) : [id]);
      else if (!shift) onSelectionChange([]);
    };
    const round = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-round]") : null;
    if (round && roundNode && roundCorners) {
      gestureRef.current = {
        kind: "round",
        pointerId: event.pointerId,
        node: roundNode,
        box: { ...selectionBoxes[0]!.rect, rotation: selectionBoxes[0]!.rotation },
        corner: Number(round.dataset.round) as Corner,
        corners: roundCorners,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startWorld: world,
        moved: false,
        click: clickBelow,
      };
      return;
    }
    if (trackTool.onPointerDown(event)) return;
    const handleHit = findHandleHit(world, event.target);
    if (handleHit) {
      const { boxes, handle, rect: initialRect } = handleHit;
      const press = { pointerId: event.pointerId, boxes, startClientX: event.clientX, startClientY: event.clientY, startWorld: world, initialRect, moved: false };
      if (handle !== "turn") {
        gestureRef.current = { kind: "resize", handle, ...press };
        return;
      }
      gestureRef.current = { kind: "turn", ...press, base: selection.length === 1 ? rotationForNode(selection[0]!) : 0, click: clickBelow };
      return;
    }
    if (spacingTool.onPointerDown(event)) return;
    if (tool === "select" && !event.altKey && !takesChosenLayer(world) && guideTool.onGuideDown(event)) return;
    const zone = tool === "select" && !event.shiftKey ? sideZone(world) : null;
    if (event.altKey) {
      // UX06, P1-B-08: a drag copies the selection, or the layer under the pointer; a click selects deeper.
      const { id } = topmostSelectable(seen!, hitNodes, world.x, world.y);
      const dig = () => {
        selectDeeper();
        listHits();
      };
      if (id) beginMoveGesture(event, world, id, draggedFrom(id), zone ? () => {} : dig);
      else if (!zone) dig();
      return;
    }
    const strokeHit = outlineMode
      ? pickOutlineStrokeHit(seen!, shownScene.nodes, world.x, world.y, camera.zoom)
      : null;
    const hit = strokeHit
      ? { id: strokeHit.id, blockedId: null, reason: null }
      : topmostSelectable(seen!, hitSceneNodes, world.x, world.y);
    if (hit.blockedId) listHits();
    if (zone && hit.id !== zone.id) {
      // A drag from here still takes what is under the pointer; a click leaves the choice as it is.
      if (hit.id) beginMoveGesture(event, world, hit.id, draggedFrom(hit.id), () => {});
      return;
    }
    if (hit.id) {
      const id = hit.id;
      const select = () => {
        onSelectionChange(event.shiftKey ? toggleSelection(selection, id) : [id]);
        const name = page.nodes.find((item) => item.id.value === id)?.name ?? id;
        const skipped =
          hit.blockedId && hit.reason
            ? ` ${t("viewport.report.skipped", { reason: describeSelectionBlock(page, hit.blockedId, hit.reason) })}`
            : "";
        report(`${t("viewport.report.selected", { name })}${skipped}`);
      };
      if (event.shiftKey) {
        select();
        return;
      }
      const dragged = draggedFrom(id);
      // The press may begin a drag of the whole selection, so it stays until the pointer is let go.
      const waits = dragged.length > 1 || dragged[0] !== id;
      if (!waits) select();
      beginMoveGesture(event, world, id, dragged, waits ? select : undefined);
      return;
    }

    previousSelectionRef.current = [...selection];
    // Plain drag replaces the selection; Shift keeps it and adds the boxed layers on release (D42).
    if (!event.shiftKey) onSelectionChange([]);
    gestureRef.current = {
      kind: "marquee",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startWorld: world,
      moved: false,
      additive: event.shiftKey,
      baseSelection: event.shiftKey ? [...selection] : [],
    };
    if (hit.blockedId && hit.reason) {
      report(describeSelectionBlock(page, hit.blockedId, hit.reason));
    }
  };

  /** What a drag does with the pointer where it is now: the picture during the drag and the edit at its end ask the same. */
  const moveOutcome = (gesture: Extract<PointerGesture, { kind: "move" }>, floating: boolean) => {
    const nodes = shownScene?.nodes ?? [];
    let drop = gesture.drop;
    if (!drop || drop.document !== document || drop.nodes !== nodes) {
      const chosen = topmostIds(page, gesture.nodeIds);
      const free = splitChangeable(asShown!, chosen).ids;
      const tops = free.length > 0 ? free : chosen;
      const box = boundsForIds(page, nodes, tops);
      if (!box) return null;
      const moving = dropFinder(seen!, nodes, tops, box);
      drop = {
        document,
        nodes,
        tops,
        chosen,
        box,
        moving,
        copying: { frameAt: moving.frameAt, slotAt: dropFinder(seen!, nodes).slotAt },
        from: moving.frameAt(gesture.startWorld.x, gesture.startWorld.y),
        copyOf: copyIds(page, tops),
      };
      gesture.drop = drop;
    }
    let at = gesture.lastWorld ?? gesture.startWorld;
    // Shift keeps the drag on the axis along which the pointer went further.
    const [wentX, wentY] = [Math.abs(at.x - gesture.startWorld.x), Math.abs(at.y - gesture.startWorld.y)];
    const held = gesture.lastShiftKey ? (wentX >= wentY ? "y" : "x") : null;
    if (held) at = { ...at, [held]: gesture.startWorld[held] };
    const to = drop.moving.frameAt(at.x, at.y);
    const first = page.nodes.find((node) => node.id.value === drop.tops[0]);
    const parentId = to !== drop.from ? to : (first?.parent_id?.value ?? null);
    const parent = page.nodes.find((node) => node.id.value === parentId);
    const start = drop.box;
    const free = Boolean(gesture.lastSnapOverride);
    let box: Rect = {
      ...start,
      x: roundCoord(start.x + aimed(at.x - gesture.startWorld.x, free)),
      y: roundCoord(start.y + aimed(at.y - gesture.startWorld.y, free)),
    };
    let guides: SnapGuide[] = [];
    let targets: SnapBox[] = [];
    let marks: Measurement[] = [];
    // An auto layout gives the layer its place, so there is nothing to line it up with.
    if (parent === undefined || first === undefined || (to === drop.from && !placedByParent(parent, first)) || parent.layout.kind === "none") {
      // With Alt held the dragged layers stay where they were and a copy moves, so they count like any other layer.
      const copying = Boolean(gesture.lastAltKey);
      const excluded = copying ? [] : drop.tops;
      if (snapEnabledRef.current) targets = canvasSnapTargets(document, seen!, nodes, excluded, snapHelps());
      let beside: ReturnType<typeof byStart> | null = null;
      if (snapEnabledRef.current && !free) {
        if (drop.siblings?.parentId !== parentId || drop.siblings.camera !== camera || drop.siblings.copying !== copying) {
          const view = viewRef.current?.getBoundingClientRect();
          const inView = view && view.width >= 2 && view.height >= 2 ? visibleWorldRect(camera, view) : null;
          drop.siblings = { parentId, camera, copying, sorted: byStart(siblingBoxes(seen!, nodes, parentId, excluded, inView)) };
        }
        beside = drop.siblings.sorted;
      }
      const whole = pixelSnapEnabledRef.current;
      const snapped = snapMoveRect(box, targets, camera.zoom, {
        disabled: free,
        pixelSnap: whole,
        ...(beside ? { equal: (axis, moved, threshold) => equalSnap(moved, neighborsOn(axis, moved, beside[axis]), axis, threshold, whole) } : {}),
      });
      box = held ? { ...snapped.rect, [held]: start[held] } : snapped.rect;
      guides = snapped.guides.filter((guide) => guide.axis !== held);
      if (beside) marks = (["x", "y"] as const).flatMap((axis) => equalMarks(box, neighborsOn(axis, box, beside[axis]), axis, whole));
    }
    const [dx, dy] = [box.x - start.x, box.y - start.y];
    if (to !== drop.from && page.nodes.length > LIVE_PARENT_LAYERS) drop.loose = true;
    const result = dropCommand({
      document,
      pageId,
      sceneNodes: nodes,
      ids: drop.chosen,
      dx,
      dy,
      from: drop.from,
      to,
      at,
      floating: floating && drop.loose ? "always" : floating,
      grids: shownScene?.grids,
      chosenRangeId: chosenRangeId ?? null,
      ...(gesture.lastAltKey ? { finder: drop.copying, copyOf: drop.copyOf } : { finder: drop.moving }),
    });
    return { dx, dy, box, guides, targets, marks, result, drop };
  };

  const showMove = (gesture: Extract<PointerGesture, { kind: "move" }>) => {
    const outcome = moveOutcome(gesture, true);
    if (!outcome) return;
    const { dx, dy, result } = outcome;
    const moved = new Map<string, Rect>();
    const wanted = new Set([gesture.nodeId, ...gesture.nodeIds, ...selection]);
    for (const id of wanted) {
      if (!selectionBlockIn(byId(asShown!.nodes), id).ok) continue;
      const box = outcome.drop.nodes.find((node) => node.id === id) ?? page.nodes.find((node) => node.id.value === id)?.geometry;
      if (box) moved.set(id, { x: box.x + dx, y: box.y + dy, width: box.width, height: box.height });
    }
    const rect = moved.get(gesture.nodeId);
    if (!result.ok || !rect) {
      setDragPreview(null);
      setSnapGuides([]);
      setSnapGaps([]);
      setDropHint(null);
      showLive([]);
      if (!result.ok) report(result.message);
      return;
    }
    moved.delete(gesture.nodeId);
    setDragPreview({ nodeId: gesture.nodeId, rect, others: Object.fromEntries(moved) });
    setAltDuplicating(Boolean(gesture.lastAltKey));
    setSnapGuides(outcome.guides);
    // The distance to a neighbor on a guide may be one of the equal ones; it is shown once.
    const spans = new Set(outcome.marks.map((mark) => `${mark.axis}:${mark.from[mark.axis]}:${mark.to[mark.axis]}`));
    const onGuides = guideGaps(outcome.box, outcome.guides, outcome.targets).filter((gap) => !spans.has(`${gap.axis}:${gap.from[gap.axis]}:${gap.to[gap.axis]}`));
    setSnapGaps([...onGuides, ...outcome.marks]);
    setDropHint(
      result.cell
        ? { target: result.target, line: null, cell: { rect: result.cell.rect, rotation: result.cell.rotation } }
        : result.target === null && result.line === null
          ? null
          : { target: result.target, line: result.line, cell: null },
    );
    showLive(result.batch.operations);
  };

  /** The end of a drag as one edit. Answers whether the document changed. */
  const commitMove = (gesture: Extract<PointerGesture, { kind: "move" }>): boolean => {
    const outcome = moveOutcome(gesture, false);
    if (!outcome) return false;
    const { result, dx, dy } = outcome;
    if (!result.ok) {
      report(result.message);
      return false;
    }
    const copies = Boolean(gesture.lastAltKey);
    if (copies && dx === 0 && dy === 0) {
      report(t("viewport.report.altDuplicateNoMove"));
      return false;
    }
    if (result.batch.operations.length === 0) return false;
    const applied = onCommand(result.batch);
    if (!applied.ok) {
      report(applied.error.message);
      return false;
    }
    const { revision } = applied.value;
    const [firstId] = result.selection;
    const name = page.nodes.find((node) => node.id.value === firstId)?.name ?? "";
    const count = result.selection.length;
    // Each answer also counts the locked and hidden layers that stayed.
    const said = (text: string) => report(withLeftOut(locale, text, result.leftOut));
    if (!copies && result.cell) {
      said(t("viewport.report.gridCell", { name, column: result.cell.column, row: result.cell.row }));
      return true;
    }
    if (copies) {
      onSelectionChange(result.selection);
      said(t("viewport.report.altDuplicated", { count, x: roundCoord(dx), y: roundCoord(dy), revision }));
      // The next duplicate goes the same way, measured in the parent that both share.
      const copy = result.batch.operations.flatMap((item) => (item.kind === "CreateNode" && item.node.id.value === firstId ? [item.node] : []))[0];
      const source = page.nodes.find((node) => outcome.drop.copyOf(node.id.value) === firstId);
      duplicateMemoryRef.current =
        copy && source && !result.newParent
          ? {
              revision,
              selectionIds: [...result.selection],
              offset: { x: roundCoord(copy.geometry.x - source.geometry.x), y: roundCoord(copy.geometry.y - source.geometry.y) },
            }
          : null;
    } else if (result.newParent) {
      const { id, name: target } = result.newParent;
      if (count === 1) said(t(id === null ? "cmd.hier.reparentedRoot" : "cmd.hier.reparented", { name, target }));
      else said(t(id === null ? "viewport.report.movedManyOut" : "viewport.report.movedManyInto", { count, target }));
    } else if (count === 1) {
      said(t("viewport.report.geometry", { action: t("viewport.action.moved"), name, revision }));
    } else {
      said(t("viewport.report.movedMany", { count, revision }));
    }
    return true;
  };

  type ResizeGesture = Extract<PointerGesture, { kind: "resize" }>;
  type TurnGesture = Extract<PointerGesture, { kind: "turn" }>;

  /** The edits of a resize: a layer with a size of its own in the width range it is drawn with gets the new one there. */
  const resized = (targets: ReadonlyMap<string, Rect>): Operation[] => {
    const nodes = activeScene?.nodes ?? null;
    const edits = canvasEdits(document, page, nodes, chosenRangeId);
    return edits.send(resizeOperations(edits.page, nodes, targets));
  };

  const resizeOutcome = (gesture: ResizeGesture): { rect: Rect; targets: Map<string, Rect>; guides: SnapGuide[] } => {
    const at = gesture.lastWorld ?? gesture.startWorld;
    const override = Boolean(gesture.lastSnapOverride);
    const dx = aimed(at.x - gesture.startWorld.x, override);
    const dy = aimed(at.y - gesture.startWorld.y, override);
    const [[firstId, first]] = [...gesture.boxes] as [[string, TurnedRect]];
    const one = gesture.boxes.size === 1;
    // A picture is drawn to fill its box, so a free corner would squash it: it keeps its proportions unless Shift is held.
    const picture = one && byId(page.nodes).get(firstId)?.kind === "image";
    const square = Boolean(gesture.lastShiftKey) !== picture;
    const placed = (rect: Rect) => (gesture.lastAltKey ? resizedFromCentre(gesture.initialRect, rect) : rect);
    const outcome = (asked: Rect, reached: SnapGuide[]) => {
      const node = one ? canvasEdits(document, page, activeScene?.nodes ?? null).page.nodes.find((item) => item.id.value === firstId) : undefined;
      const rect = node ? heldAtLimits(gesture.initialRect, asked, first.rotation, limitsOf(document, node), square && gesture.handle.length === 2) : asked;
      // A side that a limit stops does not reach the line it was drawn to.
      return { rect, guides: rect === asked ? reached : [], targets: one ? new Map([[firstId, rect]]) : new Map([...gesture.boxes].map(([id, box]) => [id, scaledRect(box, gesture.initialRect, rect)])) };
    };
    if (one && first.rotation % 360 !== 0) {
      // The sides are not level, so the upright guides of the other layers do not apply.
      return outcome(placed(resizeTurnedRect(gesture.initialRect, first.rotation, gesture.handle, dx, dy, square, pixelSnapEnabledRef.current && !override)), []);
    }
    const candidate = computeResizedRect(gesture.initialRect, gesture.handle, dx, dy, square);
    const targets = snapEnabledRef.current ? canvasSnapTargets(document, seen!, activeScene?.nodes ?? null, [...gesture.boxes.keys()], snapHelps()) : [];
    const snapped = snapResizeRect(candidate, gesture.handle, targets, camera.zoom, {
      disabled: override,
      pixelSnap: pixelSnapEnabledRef.current,
    });
    if (!square) return outcome(placed(snapped.rect), snapped.guides);
    const kept = withProportions(gesture.initialRect, snapped, gesture.handle, pixelSnapEnabledRef.current && !override);
    return outcome(placed(kept.rect), kept.guides);
  };

  const turnOutcome = (gesture: TurnGesture): { degrees: number; centre: { x: number; y: number }; targets: Map<string, TurnedRect> } => {
    const centre = centreOf(gesture.initialRect);
    const turned = turnedBy(centre, gesture.startWorld, gesture.lastWorld ?? gesture.startWorld);
    const degrees = settledTurn(gesture.base, turned, Boolean(gesture.lastShiftKey));
    return { degrees, centre, targets: new Map([...gesture.boxes].map(([id, box]) => [id, turnedRect(box, centre, degrees)])) };
  };

  /** The outlines while several layers are resized or turned; the picture itself follows through `showLive`. */
  const previewBoxes = (targets: ReadonlyMap<string, Rect>, common: TurnedRect, turns?: Record<string, number>) => {
    const [nodeId, rect] = [...targets][0]!;
    setDragPreview({ nodeId, rect, others: Object.fromEntries(targets), common, ...(turns ? { turns } : {}) });
  };

  const showResize = (gesture: ResizeGesture) => {
    const { rect, targets, guides } = resizeOutcome(gesture);
    previewBoxes(targets, { ...rect, rotation: 0 });
    setSnapGuides(guides);
    setSnapGaps(guides.length > 0 ? guideGaps(rect, guides, canvasSnapTargets(document, seen!, activeScene?.nodes ?? null, [...gesture.boxes.keys()], snapHelps())) : []);
    const nodes = activeScene?.nodes ?? null;
    const operations = resized(targets);
    showLive(withFittedGroups(document, { expected_revision: document.manifest.revision, operations }, nodes).operations);
  };

  const showTurn = (gesture: TurnGesture) => {
    const { degrees, centre, targets } = turnOutcome(gesture);
    const turns = Object.fromEntries([...targets].map(([id, box]) => [id, box.rotation]));
    previewBoxes(targets, { ...gesture.initialRect, rotation: degrees }, turns);
    showLive(turnOperations(page, activeScene?.nodes ?? null, gesture.boxes, centre, degrees));
  };

  type RoundGesture = Extract<PointerGesture, { kind: "round" }>;

  const roundOutcome = ({ node, box, corner, corners, startWorld, lastWorld, lastAltKey }: RoundGesture) => {
    const radius = draggedRadius(box, corner, corners.radii[corner], startWorld, lastWorld ?? startWorld);
    const radii = radiiWith(corners.radii, corner, radius, Boolean(lastAltKey));
    const built = radii.every((value, index) => value === corners.radii[index]) ? null : buildRadiiCommand(document, node, corners, radii);
    return { radius, radii, built };
  };

  const showRound = (gesture: RoundGesture) => {
    const { radii, built } = roundOutcome(gesture);
    const nodeId = gesture.node.id.value;
    const { rotation: _turn, ...rect } = gesture.box;
    setDragPreview({ nodeId, rect, radii });
    showLive(built?.ok ? built.batch.operations : []);
  };

  const commitRound = (gesture: RoundGesture): boolean => {
    const { radius, built } = roundOutcome(gesture);
    if (built && !built.ok) report(built.message);
    return built?.ok ? commitHandled(built.batch.operations, () => t("viewport.report.rounded", { name: gesture.node.name, radius })) : false;
  };

  /** One batch for a gesture on the handles. Answers whether the document changed. */
  const commitHandled = (operations: Operation[], say: (revision: number) => string): boolean => {
    if (operations.length === 0) return false;
    const applied = onCommand({ expected_revision: document.manifest.revision, operations });
    report(applied.ok ? say(applied.value.revision) : applied.error.message);
    return applied.ok;
  };

  const handledName = (boxes: ReadonlyMap<string, TurnedRect>): string =>
    boxes.size === 1 ? (byId(page.nodes).get([...boxes.keys()][0]!)?.name ?? "") : pluralLayers(boxes.size);

  const commitResize = (gesture: ResizeGesture): boolean =>
    commitHandled(resized(resizeOutcome(gesture).targets), (revision) =>
      t("viewport.report.geometry", { action: t("viewport.action.resized"), name: handledName(gesture.boxes), revision }),
    );

  const commitTurn = (gesture: TurnGesture): boolean => {
    const { degrees, centre } = turnOutcome(gesture);
    return commitHandled(turnOperations(page, activeScene?.nodes ?? null, gesture.boxes, centre, degrees), () =>
      t("arrange.rotated", { count: gesture.boxes.size, degrees }),
    );
  };

  const showGesture = () => {
    const gesture = gestureRef.current;
    if (!gesture?.moved) return;
    if (gesture.kind === "move") showMove(gesture);
    else if (gesture.kind === "resize") showResize(gesture);
    else if (gesture.kind === "turn") showTurn(gesture);
    else if (gesture.kind === "round") showRound(gesture);
  };

  /** UX06/UX07: Alt pressed or released with the keyboard (pointer events carry altKey too). */
  const onAltKey = (down: boolean) => {
    if (draftRef.current) {
      setDraft({ ...draftRef.current, centred: down });
      return;
    }
    const gesture = gestureRef.current;
    if (gesture) {
      if (gesture.kind !== "marquee" && gesture.moved) {
        gesture.lastAltKey = down;
        showGesture();
      }
      return;
    }
    setAltHeld(down);
    const pointer = pointerOverRef.current;
    if (down && pointer) updateMeasureTarget(pointer.clientX, pointer.clientY);
    else setMeasureTargetId(null);
  };

  /** Shift pressed or released with the pointer at rest: the drawn box or the dragged layer follows at once. */
  const onShiftKey = (down: boolean) => {
    if (draftRef.current) setDraft({ ...draftRef.current, square: down });
    const gesture = gestureRef.current;
    if (gesture && gesture.kind !== "marquee" && gesture.moved) {
      gesture.lastShiftKey = down;
      showGesture();
    }
  };

  const toggleMagneticSnap = () => {
    const next = !snapEnabledRef.current;
    snapEnabledRef.current = next;
    setSnapEnabled(next);
    showGesture();
  };

  const togglePixelSnap = () => {
    const next = !pixelSnapEnabledRef.current;
    pixelSnapEnabledRef.current = next;
    setPixelSnapEnabled(next);
    showGesture();
    report(next ? t("viewport.report.pixelSnapEnabled") : t("viewport.report.pixelSnapDisabled"));
  };

  const toggleGrids = () => {
    const hidden = !getViewPreferences().gridsHidden;
    setViewPreferences({ gridsHidden: hidden });
    report(t(hidden ? "viewport.report.gridsHidden" : "viewport.report.gridsShown"));
  };
  const toggleGuides = () => {
    const hidden = !getViewPreferences().guidesHidden;
    setViewPreferences({ guidesHidden: hidden });
    report(t(hidden ? "viewport.report.guidesHidden" : "viewport.report.guidesShown"));
  };
  const togglePixelGrid = () => {
    const on = !getViewPreferences().pixelGrid;
    setViewPreferences({ pixelGrid: on });
    report(t(on ? "viewport.report.pixelGridOn" : "viewport.report.pixelGridOff"));
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    pointerOverRef.current = { clientX: event.clientX, clientY: event.clientY };
    if (trackTool.markingActive && event.pointerType === "touch") {
      const touch = touchMarkingRef.current;
      if (touch.pointers.has(event.pointerId)) touch.pointers.set(event.pointerId, touchLocal(event));
      if (touch.pinch && touch.pointers.size >= 2) {
        const [a, b] = [...touch.pointers.values()];
        const mid = touchMid(a!, b!);
        const dist = touchDist(a!, b!);
        const factor = touch.pinch.dist > 0 ? dist / touch.pinch.dist : 1;
        const zoomed = zoomAtPoint(touch.pinch.camera, touch.pinch.mid.x, touch.pinch.mid.y, touch.pinch.camera.zoom * factor);
        userMovedRef.current = true;
        setCamera(panBy(zoomed, mid.x - touch.pinch.mid.x, mid.y - touch.pinch.mid.y));
        return;
      }
    }
    const pan = panRef.current;
    if (pan && pan.pointerId === event.pointerId) {
      userMovedRef.current = true;
      const dx = event.clientX - pan.x;
      const dy = event.clientY - pan.y;
      frameQueue.push(() => setCamera(panBy(pan.camera, dx, dy)));
      return;
    }

    if (zoomTool.onPointerMove(event)) return;
    if (guideTool.onPointerMove(event)) return;
    if (spacingTool.onPointerMove(event)) return;
    if (trackTool.onPointerMove(event)) return;
    if (tool === "pencil" && pencil.pointerId === event.pointerId) {
      pencil.onPointerMove(event);
      return;
    }
    if (pathTool) {
      pathTool.onPointerMove(event);
      return;
    }
    if (tool === "select" && pathEdit.onPointerMove(event)) return;
    if (tool === "select" && networkEdit.onPointerMove(event)) return;
    const world = pointFromEvent(event);
    if (tool === "slice") {
      const free = isSnapOverride(event);
      slice.onPointerMove(event, world, drawnPoint(world, free), (rect) => movedArea(rect, free));
      return;
    }

    if (draftRef.current) {
      const snapped = drawnPoint(world, isSnapOverride(event));
      setSnapGuides(snapped.guides);
      setDraft({ ...draftRef.current, x1: snapped.x, y1: snapped.y, square: event.shiftKey, centred: event.altKey });
      return;
    }

    const gesture = gestureRef.current;
    if (!gesture) {
      if (tool === "select") guideTool.onHover(event, takesChosenLayer(world));
      // The badge on a linked layer follows the pointer at rest, without re-rendering on every move.
      if (pageHasLink && tool === "select" && event.pointerType !== "touch" && !panning && inlineEdit === null) {
        const under = shownScene ? topmostSelectable(page, hitSceneNodes, world.x, world.y).id : null;
        const hitId = under && byId(page.nodes).get(under)?.link ? under : null;
        if (hitId !== hoveredRef.current) {
          hoveredRef.current = hitId;
          setHoveredId(hitId);
        }
      }
      // UX07: Alt-hover measure. Only while idle (no drag, no draft, no pan).
      if (event.altKey) {
        if (!altHeld) setAltHeld(true);
        updateMeasureTarget(event.clientX, event.clientY);
      } else if (altHeld) {
        setAltHeld(false);
        setMeasureTargetId(null);
      }
      if (roundCorners) {
        const box = { ...selectionBoxes[0]!.rect, rotation: selectionBoxes[0]!.rotation };
        const at = uprightPoint(box, world.x, world.y);
        setOverSelected(event.pointerType !== "touch" && at.x >= box.x && at.y >= box.y && at.x <= box.x + box.width && at.y <= box.y + box.height);
      }
      return;
    }
    if (gesture.pointerId !== event.pointerId) return;

    const dist = Math.hypot(event.clientX - gesture.startClientX, event.clientY - gesture.startClientY);
    if (!gesture.moved && dist < DRAG_THRESHOLD_PX) return;
    // The list of what lies under the cursor belongs to a click; a drag needs the room.
    if (!gesture.moved) setHitList(null);

    if (gesture.kind === "move") {
      // An unselected layer that is dragged becomes the selection, and stays it when the drag is given up.
      if (!gesture.moved && !gesture.nodeIds.every((id) => selection.includes(id))) onSelectionChange(gesture.nodeIds);
      gesture.moved = true;
      gesture.lastWorld = world;
      gesture.lastAltKey = event.altKey;
      gesture.lastShiftKey = event.shiftKey;
      gesture.lastSnapOverride = isSnapOverride(event);
      frameQueue.push(() => showMove(gesture));
      return;
    }

    if (gesture.kind === "resize" || gesture.kind === "turn" || gesture.kind === "round") {
      gesture.moved = true;
      gesture.lastWorld = world;
      gesture.lastShiftKey = event.shiftKey;
      gesture.lastAltKey = event.altKey;
      gesture.lastSnapOverride = isSnapOverride(event);
      frameQueue.push(() => (gesture.kind === "turn" ? showTurn(gesture) : gesture.kind === "round" ? showRound(gesture) : showResize(gesture)));
      return;
    }

    if (gesture.kind === "marquee") {
      gesture.moved = true;
      const next = {
        x0: gesture.startWorld.x,
        y0: gesture.startWorld.y,
        x1: world.x,
        y1: world.y,
      };
      frameQueue.push(() => setMarquee(next));
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") {
      const touch = touchMarkingRef.current;
      touch.pointers.delete(event.pointerId);
      if (touch.pointers.size < 2) touch.pinch = null;
    }
    // PF11: apply the latest coalesced position before committing from the
    // exact release event, so a release before the next frame stays precise.
    frameQueue.flush();
    if (panRef.current?.pointerId === event.pointerId) {
      panRef.current = null;
      return;
    }

    if (zoomTool.onPointerUp(event)) return;
    if (guideTool.onPointerUp(event)) return;
    if (spacingTool.onPointerUp(event)) return;
    if (trackTool.onPointerUp(event)) return;
    if (tool === "pencil" && pencil.pointerId === event.pointerId) {
      pencil.onPointerUp(event);
      return;
    }
    if (pathTool) {
      pathTool.onPointerUp(event);
      return;
    }
    if (tool === "slice") {
      slice.onPointerUp(event);
      return;
    }
    if (tool === "select" && pathEdit.onPointerUp()) return;
    if (tool === "select" && networkEdit.onPointerUp()) return;
    const world = pointFromEvent(event);

    const currentDraft = draftRef.current;
    if (currentDraft) {
      setDraft(null);
      setSnapGuides([]);
      setSnapGaps([]);
      setDropHint(null);
      const snapped = drawnPoint(world, isSnapOverride(event));
      const clicked = Math.hypot(event.clientX - currentDraft.startClientX, event.clientY - currentDraft.startClientY) < DRAG_THRESHOLD_PX;
      const rect = clicked ? null : drawnRect({ ...currentDraft, x1: snapped.x, y1: snapped.y, square: event.shiftKey, centred: event.altKey });
      if (tool === "text") {
        // A click writes on one line around the pointer; a drawn box gives the width of the lines.
        // The drawn box gives the width; the height follows the lines, from the first one on.
        if (rect) beginNewText({ ...rect, height: NEW_TEXT_LINE }, drawnInRef.current, true);
        else beginNewText({ x: currentDraft.x0, y: Math.round(currentDraft.y0 - NEW_TEXT_LINE / 2), width: 1, height: NEW_TEXT_LINE }, drawnInRef.current, false);
        return;
      }
      const placed = clicked ? { x: currentDraft.x0, y: currentDraft.y0, width: CLICKED_SIZE, height: CLICKED_SIZE } : rect;
      if (!placed) {
        report(t("viewport.report.dragTiny"));
        return;
      }
      if (tool === "rect" || tool === "ellipse" || tool === "frame" || isShapeTool(tool)) commitCreatedNode(tool, placed, drawnInRef.current);
      return;
    }

    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    frameQueue.cancel();
    gestureRef.current = null;
    setDragPreview(null);
    setAltDuplicating(false);
    setSnapGuides([]);
    setSnapGaps([]);
    setDropHint(null);
    setMarquee(null);

    if (!gesture.moved) {
      if (gesture.kind === "move" || gesture.kind === "turn" || gesture.kind === "round") gesture.click?.();
      return;
    }

    if (gesture.kind === "move") {
      gesture.lastWorld = world;
      gesture.lastAltKey = event.altKey;
      gesture.lastShiftKey = event.shiftKey;
      gesture.lastSnapOverride = isSnapOverride(event);
      endLive(!commitMove(gesture));
      return;
    }

    if (gesture.kind === "resize" || gesture.kind === "turn" || gesture.kind === "round") {
      gesture.lastWorld = world;
      gesture.lastShiftKey = event.shiftKey;
      gesture.lastAltKey = event.altKey;
      gesture.lastSnapOverride = isSnapOverride(event);
      endLive(!(gesture.kind === "turn" ? commitTurn(gesture) : gesture.kind === "round" ? commitRound(gesture) : commitResize(gesture)));
      return;
    }

    if (gesture.kind === "marquee" && activeScene) {
      const rect = normalizeRect(gesture.startWorld.x, gesture.startWorld.y, world.x, world.y);
      if (!rect) return;
      const boxed = marqueeSelectable(seen!, hitSceneNodes, rect, marqueeMode);
      const hits = gesture.additive
        ? [...gesture.baseSelection, ...boxed.filter((id) => !gesture.baseSelection.includes(id))]
        : boxed;
      onSelectionChange(hits);
      report(
        boxed.length > 0
          ? t("viewport.report.marqueeSelected", { count: hits.length, mode: marqueeMode })
          : t("viewport.report.marqueeCleared", { mode: marqueeMode }),
      );
    }
  };

  const runHierarchy = (
    built: ReturnType<typeof groupSelectionCommand>,
  ) => {
    if (!built.ok) {
      report(built.message);
      return;
    }
    if (onPreview) {
      const preview = onPreview(built.batch);
      if (!preview.ok) {
        report(preview.error.message);
        return;
      }
    }
    const applied = onCommand(built.batch);
    if (!applied.ok) {
      report(applied.error.message);
      return;
    }
    onSelectionChange(built.selection);
    report(built.message);
  };

  const groupSelection = () => {
    if (!page) return;
    runHierarchy(
      groupSelectionCommand({
        document,
        pageId,
        selection,
        sceneNodes: activeScene?.nodes ?? null,
      }),
    );
  };

  const ungroupSelection = () => {
    if (!page) return;
    runHierarchy(
      ungroupSelectionCommand({
        document,
        pageId,
        selection,
        sceneNodes: activeScene?.nodes ?? null,
      }),
    );
  };

  const frameSelection = () => {
    if (page) runHierarchy(groupSelectionCommand({ document, pageId, selection, sceneNodes: activeScene?.nodes ?? null, into: "frame" }));
  };

  const autoLayoutSelection = () => {
    if (page) runHierarchy(autoLayoutCommand({ document, pageId, selection, sceneNodes: activeScene?.nodes ?? null }));
  };

  const toggleFlag = (field: "locked" | "visible") => {
    const { value, ...split } = flagToggle(seen!, selection, field);
    if (split.ids.length === 0) return split.leftOut.length > 0 ? report(leftOutText(locale, split.leftOut.length)) : undefined;
    const built = setFlagCommand({ document, pageId, ids: split.ids, field, value, sceneNodes: shownScene?.nodes });
    // Nothing to change is no step to undo.
    if (built.ok && built.batch.operations.length === 0) return;
    const applied = built.ok ? onCommand(built.batch) : null;
    if (!built.ok || !applied?.ok) {
      report(!built.ok ? built.message : applied && !applied.ok ? applied.error.message : "");
      return;
    }
    const name = split.ids.length === 1 ? page.nodes.find((node) => node.id.value === split.ids[0])!.name : pluralLayers(split.ids.length, locale);
    if (field === "locked") report(t(value ? "layers.lockedDone" : "layers.unlockedDone", { name }));
    else report(withLeftOut(locale, t(value ? "layers.shownDone" : "layers.hiddenDone", { name }), split.leftOut.length));
  };

  const stackSelection = (move: StackMove) => {
    if (page) runHierarchy(stackCommand({ document, pageId, selection, move, sceneNodes: shownScene?.nodes }));
  };

  const arrangeSelection = (asked: ArrangeAction) => {
    // The shortcuts and the buttons of the inspector align to the chosen layer alike.
    const action: ArrangeAction = asked.kind === "align" && alignTo ? { ...asked, to: alignTo } : asked;
    const built = buildArrange({ document, pageId, selection, sceneNodes: activeScene?.nodes ?? null, action, whole: pixelSnapEnabledRef.current });
    if (!built.ok) {
      report(built.message);
      return { ok: false, message: built.message };
    }
    if (built.batch.operations.length > 0) {
      const applied = onCommand(built.batch);
      if (!applied.ok) {
        report(applied.error.message);
        return { ok: false, message: applied.error.message };
      }
    }
    report(built.message);
    return { ok: true, message: built.message };
  };

  const deleteSelection = () => {
    if (!page || selection.length === 0) return;
    const wanted = topmostIds(page, selection);
    // With several layers the locked and hidden ones stay; one layer alone is refused by the command itself.
    const split = wanted.length > 1 ? splitChangeable(asShown!, wanted) : { ids: wanted, leftOut: [] };
    const targets = split.ids;
    if (targets.length === 0) return split.leftOut.length > 0 ? report(leftOutText(locale, split.leftOut.length)) : undefined;
    const batch: CanvasBatch = {
      expected_revision: document.manifest.revision,
      operations: targets.map((id) => ({ kind: "DeleteNode", id: { value: id } })),
    };
    const applied = onCommand(batch);
    if (!applied.ok) {
      report(applied.error.message);
      return;
    }
    onSelectionChange([]);
    report(withLeftOut(locale, t("viewport.report.deleted", { count: targets.length }), split.leftOut.length));
  };

  const selectAll = () => {
    const ids = allBeside(seen!, selection);
    if (ids.length === 0) return report(t("viewport.report.nothingToSelect"));
    onSelectionChange(ids);
    report(t("viewport.report.selectedAll", { layers: pluralLayers(ids.length) }));
  };

  const onContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    // The text that is being written has the menu of the browser, with its spelling and its clipboard.
    if (!onMenu || inlineEditRef.current) return;
    if (viewOpen) return;
    event.preventDefault();
    if (loading) return;
    cancelInteractions();
    const { x, y } = pointFromEvent(event);
    const { id } = shownScene ? topmostSelectable(seen!, hitSceneNodes, x, y) : { id: null };
    const wanted = id ? draggedFrom(id) : [];
    if (wanted.length !== selection.length || wanted.some((item) => !selection.includes(item))) onSelectionChange(wanted);
    onMenu({ x: event.clientX, y: event.clientY });
  };

  /** The menu from the keyboard opens at the selection, or in the middle of the canvas. */
  const openMenuByKey = (view: DOMRect) => {
    const bounds = selection.length > 0 ? boundsForIds(page, shownScene?.nodes ?? null, selection) : null;
    const within = (value: number, size: number) => Math.min(Math.max(value, 8), size - 8);
    const middle = bounds ? worldToScreen(camera, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2) : null;
    const x = middle ? within(middle.x, view.width) : view.width / 2;
    const y = middle ? within(middle.y, view.height) : view.height / 2;
    onMenu?.({ x: view.left + x, y: view.top + y });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (viewOpen) return;
    if (event.target !== event.currentTarget) return;
    if (inlineEditRef.current) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelInlineEdit();
      }
      return;
    }
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.isContentEditable ||
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT")
    ) {
      return;
    }
    if (event.key === "Alt") {
      event.preventDefault();
      if (!event.repeat) onAltKey(true);
      return;
    }
    if (event.key === "Shift" && !event.repeat) onShiftKey(true);
    if (onMenu && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
      event.preventDefault();
      openMenuByKey(event.currentTarget.getBoundingClientRect());
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      spaceRef.current = true;
      setSpaceDown(true);
      return;
    }
    if (spacingTool.onKeyDown(event)) return;
    if (trackTool.onKeyDown(event)) return;
    if (guideTool.onKeyDown(event)) return;
    if (tool === "pencil" && pencil.onKeyDown(event)) return;
    if (pathTool?.onKeyDown(event)) return;
    if (slice.onKeyDown(event)) return;
    if (tool === "select" && pathEdit.onKeyDown(event)) return;
    if (tool === "select" && networkEdit.onKeyDown(event)) return;
    if (event.key === "Escape") {
      if (zoomTool.cancel()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (draftRef.current || gestureRef.current || panRef.current) {
        event.preventDefault();
        event.stopPropagation();
        const wasMarquee = gestureRef.current?.kind === "marquee";
        cancelInteractions();
        if (wasMarquee) {
          onSelectionChange([...previousSelectionRef.current]);
          report(t("viewport.report.marqueeCancelled"));
        } else {
          report(t("viewport.report.previewCancelled"));
        }
      } else if (tool !== "select") {
        // The tool in the hand goes first; the selection stays.
        event.preventDefault();
        event.stopPropagation();
        onToolChange("select");
      } else if (selection.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        const exited = exitSelectionToParent(page, selection);
        if (exited.exited) {
          onSelectionChange(exited.selection);
          report(t("viewport.report.selectedParent"));
        } else {
          onSelectionChange([]);
        }
      } else if (focused && onShowAll) {
        // With nothing chosen, Escape leaves "Show only selection".
        event.preventDefault();
        event.stopPropagation();
        onShowAll();
      }
      return;
    }
    // UX09: bare keys, Mod+D, nudge, zoom, widths resolve through the command registry. With an
    // editor chrome mounted (bindCommands) its window-level dispatcher owns them; a viewport
    // without chrome uses the SAME registry through this fallback.
    if (!bindCommands && fallbackDispatcher.onKeyDown(event.nativeEvent)) {
      event.stopPropagation();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Enter" && event.shiftKey && tool === "select" && selection.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      const outer = exitSelectionToParent(page, selection);
      if (!outer.exited) return;
      onSelectionChange(outer.selection);
      report(t("viewport.report.selectedParent"));
      return;
    }
    if (event.key === "Enter" && !draftRef.current) {
      if (tool === "select" && selection.length === 1) {
        const selected = page.nodes.find((item) => item.id.value === selection[0]);
        if (selected?.kind === "text") {
          event.preventDefault();
          event.stopPropagation();
          openInlineEditor(selected.id.value);
          return;
        }
        // V5-F07: Enter asks for the points of a shape, as it does for a path.
        if (selected && shapeConvert.ask(selected)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
      if (tool === "select") {
        // Into the frame or group: all its layers that can be selected.
        const chosen = new Set(selection);
        const inside = page.nodes
          .filter((node) => chosen.has(node.id.value))
          .flatMap((node) => node.children.map((child) => child.value))
          .filter((id) => selectionBlock(seen!, id).ok);
        if (inside.length > 0) {
          event.preventDefault();
          event.stopPropagation();
          onSelectionChange(inside);
          report(t("viewport.report.selectedInside", { count: inside.length }));
          return;
        }
      }
      if (tool === "frame" || tool === "rect" || tool === "ellipse" || tool === "line" || tool === "arrow" || tool === "text" || isShapeTool(tool)) {
        event.preventDefault();
        event.stopPropagation();
        const bounds = boundsForPage(seen!, activeScene?.nodes ?? null);
        const origin =
          page.ordered_root_ids.length === 0
            ? { x: 24, y: 24 }
            : { x: Math.round(bounds.x + bounds.width + 24), y: Math.round(bounds.y) };
        const size =
          tool === "frame"
            ? { width: 160, height: 120 }
            : tool === "rect"
              ? { width: 120, height: 80 }
              : { width: 96, height: 96 };
        const onPage: NewLayerPlace = { parentId: null, before: null, line: null };
        if (tool === "text") beginNewText({ ...origin, width: 1, height: NEW_TEXT_LINE }, onPage, false);
        else if (tool === "line" || tool === "arrow") (tool === "line" ? line : arrow).drawLine(origin, { x: origin.x + CLICKED_SIZE, y: origin.y });
        else commitCreatedNode(tool, { ...origin, ...size }, onPage);
      }
    }
  };

  const onKeyUp = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Alt") onAltKey(false);
    if (event.key === "Shift") onShiftKey(false);
    guideTool.onKeyUp(event);
    slice.onKeyUp(event);
    if (!bindCommands) fallbackDispatcher.onKeyUp(event.nativeEvent);
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest("[data-inline-editor]")) return;
    if (tool !== "select" || panning) return;
    if (!shownScene) {
      report(t("viewport.report.sceneUnavailable"));
      return;
    }
    if (networkEdit.onDoubleClick(event)) return;
    if (trackTool.onDoubleClick()) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const world = screenToWorld(camera, event.clientX - rect.left, event.clientY - rect.top);
    const zone = sideZone(world);
    // On a drawn shape the double click opens its points: its outline runs along the sides of its box.
    const drawn = zone && !event.altKey && topmostSelectable(seen!, hitSceneNodes, world.x, world.y).id === zone.id
      ? page.nodes.find((item) => item.id.value === zone.id)
      : undefined;
    if (zone && !(drawn && (pathEdit.canEdit(drawn) || networkEdit.canEdit(drawn)))) {
      // With Alt the layer always fills its parent.
      fitFillLayer(event.altKey ? "fill" : "auto", zone.id, zone.axes);
      return;
    }
    const hit = topmostSelectable(seen!, hitSceneNodes, world.x, world.y);
    if (hit.id) {
      const node = page.nodes.find((item) => item.id.value === hit.id);
      if (node?.kind === "text") {
        openInlineEditor(hit.id);
      }
      if (node && shapeConvert.ask(node)) return;
      if (node && pathEdit.canEdit(node)) pathEdit.enter(node.id.value);
      else if (node && networkEdit.canEdit(node)) networkEdit.enter(node.id.value);
      return;
    }
    if (hit.blockedId && hit.reason) {
      report(describeSelectionBlock(page, hit.blockedId, hit.reason));
    }
  };

  const fitPage = () => {
    const live = getLiveViewSize();
    userMovedRef.current = true;
    showFitted(live, undefined, true);
  };

  /** The person asks to see the whole page: it is fitted, and may take the room of a bar again. */
  const fitPageAsked = () => {
    workedRef.current = false;
    fitPage();
  };

  const fitSelection = () => {
    const bounds = boundsForIds(page, activeScene?.nodes ?? null, selection);
    if (!bounds) {
      report(t("viewport.report.nothingSelectable"));
      return;
    }
    const live = getLiveViewSize();
    userMovedRef.current = true;
    const { top, bottom } = coveredByTools();
    setCamera(fitBounds(live, bounds, FIT_PADDING, undefined, { top, bottom: bottom && bottom + SIZE_LABEL_ROOM }));
  };

  const revealSelection = () => {
    const bounds = boundsForIds(page, activeScene?.nodes ?? null, selection);
    if (!bounds) return;
    const live = getLiveViewSize();
    const covered = coveredByTools();
    // On a narrow window the name of the chosen layer stands above the tools.
    const bar = viewRef.current?.closest(".lh-canvas-root")?.querySelector(".lh-selected-bar")?.getBoundingClientRect();
    if (bar) covered.bottom = Math.max(covered.bottom, viewRef.current!.getBoundingClientRect().bottom - bar.top);
    const left = (bounds.x - camera.x) * camera.zoom;
    const top = (bounds.y - camera.y) * camera.zoom;
    if (left >= 0 && top >= covered.top && left + bounds.width * camera.zoom <= live.width && top + bounds.height * camera.zoom <= live.height - covered.bottom) return;
    // A panel took room from a page that was whole in sight: it is fitted again, with the layer on it.
    if (panels !== undefined && fittedCameraRef.current === freeCamera && live.width < fittedSizeRef.current.width) return fitPage();
    userMovedRef.current = true;
    setCamera(intoView(camera, live, bounds, FIT_PADDING, { ...covered, bottom: covered.bottom && covered.bottom + SIZE_LABEL_ROOM }));
  };

  /** The view before a panel of a phone was opened, and the one made for the panel. */
  const overSheetRef = React.useRef<{ before: Camera; made: Camera } | null>(null);
  const showOverSheet = () => {
    const last = overSheetRef.current;
    // Moved by hand meanwhile: that view is the person's own, and it only makes room for what is chosen.
    if (last && last.made !== freeCamera) return revealSelection();
    const chosen = boundsForIds(page, activeScene?.nodes ?? null, selection);
    const whole = boundsForPage(seen!, activeScene?.nodes ?? null);
    // A page moved by hand stays where it is as long as nothing is chosen on it.
    if (!chosen && !last && fittedCameraRef.current !== freeCamera) return;
    const made = fitBounds(getLiveViewSize(), chosen ? closeUpOf(chosen, whole, CLOSE_UP) : whole, FIT_PADDING, 1, coveredByTools(true));
    overSheetRef.current = { before: last?.before ?? freeCamera, made };
    setCamera(made);
  };
  const leaveSheet = () => {
    const last = overSheetRef.current;
    overSheetRef.current = null;
    if (last && last.made === freeCamera) setCamera(last.before);
  };

  /** Selects a layer and brings it to the middle when it is not whole in the view. */
  const showLayer = (nodeId: string) => {
    onSelectionChange([nodeId]);
    const bounds = boundsForIds(page, activeScene?.nodes ?? null, [nodeId]);
    if (bounds) bringIntoView(bounds);
  };

  const insertLayer: InsertOnCanvas = (batch, size, name) => {
    const free = { page, sceneNodes: shownScene?.nodes ?? null, view: worldInSight(), selection };
    const spot = freeSpot({ ...free, size });
    const seen = sizeInPlace(document, page, batch, spot.place.parentId, size);
    return insertAt(batch, name, seen.width === size.width && seen.height === size.height ? spot : freeSpot({ ...free, size: seen, parentId: spot.place.parentId }));
  };

  const insertAt = (batch: CanvasBatch, name: string, { place, rect }: FreeSpot): string | null => insertAll([{ batch, rect }], name, place);

  const insertIcon: CanvasActions["insertIcon"] = (drawing, at) => {
    const size = { width: DEFAULT_ICON_SIZE, height: DEFAULT_ICON_SIZE };
    const spot = at ? spotAt(finderFor(), size, at.x, at.y) : freeSpot({ page: asShown!, sceneNodes: shownScene?.nodes ?? null, view: worldInSight(), selection, size });
    const { x, y } = centreOf(spot.rect);
    const node = iconLayer({ drawing, x: 0, y: 0, color: iconInk(colourAt(document, page, shownScene?.nodes ?? [], x, y)) });
    return insertAt({ expected_revision: document.manifest.revision, operations: [{ kind: "CreateNode", node, page_id: page.id }] }, node.name, spot);
  };

  const insertSymbol: CanvasActions["insertSymbol"] = (choice) => {
    const selected = selection.length === 1 ? page.nodes.find((node) => node.id.value === selection[0]) : undefined;
    const operation = selected ? appendSymbolOperation(selected, choice) : null;
    if (operation) {
      // The command itself refuses a locked, pinned or private layer, as typing does.
      const applied = onCommand({ expected_revision: document.manifest.revision, operations: [operation] });
      if (!applied.ok) return commandErrorText(applied.error);
      report(t("viewport.report.inserted", { name: symbolNameFor(choice) }));
      return null;
    }
    const size = { width: 24, height: 32 };
    const spot = freeSpot({ page: asShown!, sceneNodes: shownScene?.nodes ?? null, view: worldInSight(), selection, size });
    const node = newSymbolNode(choice, 0, 0);
    return insertAt({ expected_revision: document.manifest.revision, operations: [{ kind: "CreateNode", node, page_id: page.id }] }, node.name, spot);
  };

  const insertShape: CanvasActions["insertShape"] = (kind) => {
    if (editLocked) return;
    const size = { width: CLICKED_SIZE, height: kind === "arrow" ? DEFAULT_LINE_THICKNESS : CLICKED_SIZE };
    const spot = freeSpot({ page, sceneNodes: shownScene?.nodes ?? null, view: worldInSight(), selection, size });
    if (kind === "arrow") arrow.drawLine({ x: spot.rect.x, y: spot.rect.y }, { x: spot.rect.x + spot.rect.width, y: spot.rect.y });
    else commitCreatedNode(kind, spot.rect, spot.place);
    viewRef.current?.focus({ preventScroll: true });
  };

  /** Puts the one new layer of every batch into the frame that takes them, in one undo step, and selects them. */
  const insertAll = (parts: readonly { batch: CanvasBatch; rect: Rect }[], name: string, place: NewLayerPlace): string | null => {
    const placed = parts.map(({ batch, rect }) => putInFrame(batch, page, shownScene?.nodes ?? null, place, rect).operations);
    // Each one goes to the place in the auto layout, so the last one is put there first.
    const operations = (place.before === null ? placed : [...placed].reverse()).flat();
    const applied = onCommand({ expected_revision: document.manifest.revision, operations });
    if (!applied.ok) return applied.error.message;
    const ids = placed.flatMap((list) => list.flatMap((item) => (item.kind === "CreateNode" ? [item.node.id.value] : item.kind === "CreateInstance" ? [item.id.value] : [])).slice(0, 1));
    const [first] = ids;
    const rect = unionBounds(parts.map((part) => part.rect));
    if (first !== undefined) onSelectionChange(ids);
    const target = page.nodes.find((node) => node.id.value === place.parentId)?.name;
    report(target === undefined ? t("viewport.report.inserted", { name }) : t("viewport.report.insertedInto", { name, target }));
    // An auto layout puts the layer where it wants: that place is known once the page has been drawn.
    if (activeScene && first !== undefined) insertedRef.current = first;
    else bringIntoView(rect);
    return null;
  };

  /** The frames that can take what is dragged over the canvas, read once for a page, a picture and a size. */
  const finderFor = (size?: Rect): DropFinder => {
    const nodes = shownScene?.nodes;
    const known = dropFinderRef.current;
    if (known?.page === page && known.nodes === nodes && known.size === size) return known.finder;
    const finder = dropFinder(seen!, drawnBoxes(seen!, nodes), [], size);
    dropFinderRef.current = { page, nodes, size, finder };
    return finder;
  };

  /** A component of the library over the canvas: the frame that takes it is marked, letting go puts it there. */
  const libraryDrop = (event: React.DragEvent<HTMLDivElement>): { dragged: DraggedComponent; name: string; spot: FreeSpot } | null => {
    const dragged = editLocked ? null : draggedComponent(event);
    const component = dragged && componentsInUse(document).find((item) => item.id.value === dragged.componentId);
    const root = component?.nodes.find((node) => node.id.value === component.root_node_id.value);
    if (!dragged || !component || !root) return null;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    const { x, y } = pointFromEvent(event);
    const size = seenLayer(document, root).geometry;
    return { dragged, name: component.name, spot: spotAt(finderFor(size), size, x, y) };
  };

  const dropLayers: CanvasActions["drop"] = (layers, at, animatedHashes) => {
    const boxes = layers.map(([root]) => root!.geometry);
    const place = placeAt(finderFor(), at.x, at.y);
    let left = Math.round(at.x - boxes[0]!.width / 2);
    const parts = layers.map((nodes, index) => {
      const { width, height } = boxes[index]!;
      const rect = { x: left, y: Math.round(at.y - height / 2), width, height };
      left += Math.ceil(width) + DROPPED_GAP;
      return { batch: { expected_revision: document.manifest.revision, operations: [...nodes.map((node) => ({ kind: "CreateNode" as const, node, page_id: page.id })), ...(index === 0 && animatedHashes && animatedHashes.length > 0 ? [{ kind: "SetAnimatedPictures" as const, add: [...animatedHashes] }] : [])] }, rect };
    });
    return insertAll(parts, layers.length === 1 ? layers[0]![0]!.name : t("viewport.report.pictures", { count: layers.length }), place);
  };

  /** The frame that takes files from the computer; null when this is no drag of files. */
  const fileDrop = (event: React.DragEvent<HTMLDivElement>): { at: { x: number; y: number }; place: NewLayerPlace } | null => {
    if (editLocked || !onDropFiles || !event.dataTransfer.types.includes("Files")) return null;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    const at = pointFromEvent(event);
    return { at, place: placeAt(finderFor(), at.x, at.y) };
  };

  /** An icon of the library over the canvas. */
  const iconDrop = (event: React.DragEvent<HTMLDivElement>): { drawing: IconDrawing; at: { x: number; y: number }; place: NewLayerPlace } | null => {
    const drawing = editLocked ? null : draggedIcon(event);
    if (!drawing) return null;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    const at = pointFromEvent(event);
    return { drawing, at, place: placeAt(finderFor(), at.x, at.y) };
  };

  const onLibraryDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (viewOpen) return;
    const place = iconDrop(event)?.place ?? libraryDrop(event)?.spot.place ?? fileDrop(event)?.place;
    if (place) setDropHint(place.parentId === null ? null : { target: place.parentId, line: place.line, cell: null });
  };

  const onLibraryDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (viewOpen) return;
    const icon = iconDrop(event);
    if (icon) {
      setDropHint(null);
      const fault = insertIcon(icon.drawing, icon.at);
      if (fault !== null) return report(fault);
      viewRef.current?.focus({ preventScroll: true });
      return;
    }
    const drop = libraryDrop(event);
    const files = drop ? null : fileDrop(event);
    setDropHint(null);
    if (files) {
      onDropFiles!(Array.from(event.dataTransfer.files), files.at);
      viewRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!drop) return;
    const built = createInstanceCommand({ document, pageId, ...drop.dragged });
    const fault = built.ok ? insertAt(built.batch, drop.name, spotInModes(document, page, built.batch, drop.spot)) : built.message;
    if (fault !== null) return report(fault);
    viewRef.current?.focus({ preventScroll: true });
  };

  const bringIntoView = (bounds: Rect) => {
    const live = getLiveViewSize();
    const covered = coveredByTools();
    const [left, top] = [(bounds.x - camera.x) * camera.zoom, (bounds.y - camera.y) * camera.zoom];
    const [width, height] = [bounds.width * camera.zoom, bounds.height * camera.zoom];
    if (left >= 0 && top >= covered.top && left + width <= live.width && top + height <= live.height - covered.bottom) return;
    userMovedRef.current = true;
    // What is larger than the free part of the canvas is made to fit there; the rest comes to its middle at the same zoom.
    const room = coveredByTools(true);
    const clear = live.height - room.top - room.bottom;
    if (width > live.width - FIT_PADDING * 2 || height > clear - FIT_PADDING * 2) setCamera(fitBounds(live, bounds, FIT_PADDING, camera.zoom, room));
    else setCamera(centerCameraOn(live, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2 - (covered.top - covered.bottom) / 2 / camera.zoom, camera.zoom));
  };

  const toggleOutlineMode = () => {
    setOutlineMode((prev) => {
      const next = !prev;
      report(next ? t("viewport.report.outlineOn") : t("viewport.report.outlineOff"));
      return next;
    });
  };

  /** Pointer-centred only when asked (keys, palette) and the pointer is over the canvas. */
  const zoomStep = (direction: "in" | "out", atPointer = false) => {
    const live = getLiveViewSize();
    userMovedRef.current = true;
    const pointer = atPointer ? pointerOverRef.current : null;
    const rect = viewRef.current?.getBoundingClientRect();
    const sx = pointer && rect ? pointer.clientX - rect.left : live.width / 2;
    const sy = pointer && rect ? pointer.clientY - rect.top : live.height / 2;
    setCamera((current) => zoomAtPoint(current, sx, sy, nextZoomStep(current.zoom, direction)));
  };

  const zoomTo = (zoom: number) => {
    const live = getLiveViewSize();
    userMovedRef.current = true;
    setCamera((current) => zoomAtPoint(current, live.width / 2, live.height / 2, zoom));
  };

  /** A218: the next or previous frame in reading order is chosen and brought to the middle. */
  const showFrame = (step: 1 | -1) => {
    // Looked up once: `boundsForIds` for each frame reads every layer of the page again.
    const drawn = activeScene ? byId(activeScene.nodes) : null;
    const frames = readingOrder(
      visibleRoots(seen!).flatMap((node) => {
        if (node.kind !== "frame") return [];
        const seen = drawn?.get(node.id.value);
        return [{ id: node.id.value, name: node.name, box: seen ? turnedBounds(seen) : node.geometry }];
      }),
    );
    let current = page.nodes.find((node) => node.id.value === selection[0]);
    while (current?.parent_id) {
      const parent: string = current.parent_id.value;
      current = page.nodes.find((node) => node.id.value === parent);
    }
    const live = getLiveViewSize();
    const covered = coveredByTools(true);
    const middle = screenToWorld(camera, live.width / 2, covered.top + (live.height - covered.top - covered.bottom) / 2);
    const next = frameToShow(frames, current?.id.value ?? null, step, middle);
    if (!next) {
      report(t("viewport.report.noFrames"));
      return;
    }
    const frame = frames[next.at - 1]!;
    userMovedRef.current = true;
    onSelectionChange([next.id]);
    setCamera(jumpCamera(camera, live, frame.box, FIT_PADDING, covered));
    report(t("viewport.report.frameShown", { name: frame.name, at: next.at, count: frames.length }));
  };

  const setPreviewWidthTo = (width: number) => {
    setEffectivePreviewWidth(width);
    onPreviewWidthChange?.(width);
  };

  const firstDigitRef = React.useRef<{ first: FirstDigit; base: Document; layers: string; changed: boolean } | null>(null);
  const typeOpacity = (digit: number, undo: () => void): boolean => {
    if (!page || selection.length === 0 || editLocked) return false;
    const layers = selection.join(" ");
    const held = firstDigitRef.current?.layers === layers ? firstDigitRef.current : null;
    const key = readOpacityKey(held?.first ?? null, digit, performance.now(), document.manifest.revision);
    let base = document;
    let expected = document.manifest.revision;
    // The two digits are one value: the first one is taken back, and the value is made from what was there before it.
    if (key.replaces && held?.changed) {
      undo();
      base = held.base;
      expected += 1;
    }
    firstDigitRef.current = null;
    const split = splitChangeable(asShown!, selection);
    // With none that can be changed the command names the reason.
    const built = opacityCommand(base, pageId, split.ids.length > 0 ? split.ids : selection, { set: key.percent }, shownScene?.nodes);
    if (!built.ok) {
      report(built.message);
      return true;
    }
    const changed = built.batch.operations.length > 0;
    let revision = expected;
    if (changed) {
      const applied = onCommand({ ...built.batch, expected_revision: expected });
      if (!applied.ok) {
        report(applied.error.message);
        return true;
      }
      revision = applied.value.revision;
    }
    if (key.next) firstDigitRef.current = { first: { ...key.next, revision }, base: document, layers, changed };
    report(withLeftOut(locale, t("viewport.report.opacity", { percent: key.percent }), split.leftOut.length));
    return true;
  };

  const swapPaint = () => {
    if (!page || selection.length === 0 || editLocked) return;
    const split = splitChangeable(asShown!, selection);
    if (split.ids.length === 0) {
      const block = selectionBlock(asShown!, split.leftOut[0]!);
      if (!block.ok) report(describeSelectionBlock(page, split.leftOut[0]!, block.reason));
      return;
    }
    const byNodeId = byId(page.nodes);
    const nodes: Node[] = split.ids.flatMap((id) => byNodeId.get(id) ?? []);
    const operations = swapPaintOperations(document, nodes, effectiveArtworkTheme(document));
    if (operations.length === 0) {
      report(t("viewport.report.swapNothing"));
      return;
    }
    const applied = onCommand({ expected_revision: document.manifest.revision, operations });
    report(applied.ok ? withLeftOut(locale, t("viewport.report.swapped"), split.leftOut.length) : applied.error.message);
  };

  const [keyStep] = React.useState(createKeyStep);
  const sendKeyEdit = (what: "move" | "resize", held: boolean, { batch, message }: KeyMoveResult) => {
    const applied = keyStep.apply(`${what} ${selection.join(" ")}`, held, batch, onCommand);
    report(applied && !applied.ok ? applied.error.message : message);
  };
  const nudgeSelection = (dx: number, dy: number, held = false) => {
    if (!page || selection.length === 0 || (dx === 0 && dy === 0)) return;
    sendKeyEdit("move", held, nudgeLayers({ document, page, selection, dx, dy, locale, chosenRangeId: chosenRangeId ?? null, sceneNodes: shownScene?.nodes ?? null }));
  };
  const resizeSelection = (dw: number, dh: number, held = false) => {
    if (!page || selection.length === 0 || (dw === 0 && dh === 0)) return;
    // The picture on the screen, also while the next one is being drawn.
    sendKeyEdit("resize", held, resizeLayers({ document, page, sceneNodes: shownScene?.nodes ?? null, selection, dw, dh, locale, chosenRangeId: chosenRangeId ?? null }));
  };

  // UX09 fallback dispatcher for a viewport mounted WITHOUT editor chrome (same registry).
  const fallbackLatestRef = React.useRef<() => ReturnType<typeof buildEditorCommands>>(() => []);
  fallbackLatestRef.current = () =>
    buildEditorCommands(
      {
        canEdit: true,
        canUndo: false,
        canRedo: false,
        dirty: false,
        saving: false,
        selectionCount: selection.length,
        canvasReady: true,
        tool,
      },
      {
        setTool: onToolChange,
        undo: () => undefined,
        redo: () => undefined,
        save: () => undefined,
        openHistory: () => undefined,
        openPalette: () => undefined,
        deleteSelection,
        zoomIn: () => zoomStep("in", true),
        zoomOut: () => zoomStep("out", true),
        fitPage: fitPageAsked,
        fitSelection,
        zoomToActualSize: () => zoomTo(1),
        zoomTo,
        openZoomValue: () => setZoomMenuOpen(true),
        showFrame,
        duplicate: duplicateSelection,
        // Read when the key runs: a waiting step may just have changed the layers.
        nudge: (dx, dy) => nudgeRef.current(dx, dy),
        resize: (dw, dh) => resizeRef.current(dw, dh),
        toggleOutline: toggleOutlineMode,
        togglePixelSnap,
        setPreviewWidth: setPreviewWidthTo,
        swapPaint,
        arrange: arrangeSelection,
        fitFill: (how) => fitFillLayer(how, selection.length === 1 ? selection[0] : undefined, { x: true, y: true }),
        arrangeByLinks,
        focusLayers: () => undefined,
        focusInspector: () => undefined,
      },
      getKeymapSnapshot(),
    );
  const fallbackDispatcherRef = React.useRef<ReturnType<typeof createKeyDispatcher> | null>(null);
  if (fallbackDispatcherRef.current === null) {
    fallbackDispatcherRef.current = createKeyDispatcher({
      getCommands: () => fallbackLatestRef.current(),
      applyNudge: (dx, dy) => flushSync(() => nudgeRef.current(dx, dy, true)),
      applyResize: (dw, dh) => flushSync(() => resizeRef.current(dw, dh, true)),
      notify: () => undefined,
      only: VIEWPORT_COMMAND_IDS,
    });
  }
  const fallbackDispatcher = fallbackDispatcherRef.current;
  const nudgeRef = React.useRef(nudgeSelection);
  nudgeRef.current = nudgeSelection;
  const resizeRef = React.useRef(resizeSelection);
  resizeRef.current = resizeSelection;
  /** Registry binding shown in tooltips (UX09). */
  const keymapPref = useKeymap();
  const bindingText = (id: string): string | null =>
    formatShortcut(resolveBinding(id, defaultShortcutFor(id), keymapPref));

  const canvasActionsRef = React.useRef<CanvasActions | null>(null);
  canvasActionsRef.current = {
    zoomIn: () => zoomStep("in", true),
    zoomOut: () => zoomStep("out", true),
    fitPage: fitPageAsked,
    fitSelection,
    deleteSelection: () => {
      if (!slice.remove()) deleteSelection();
    },
    groupSelection,
    ungroupSelection,
    frameSelection,
    autoLayoutSelection,
    toggleFlag,
    zoomToActualSize: () => zoomTo(1),
    zoomTo,
    openZoomValue: () => setZoomMenuOpen(true),
    showFrame,
    stackSelection,
    duplicate: duplicateSelection,
    nudge: (dx, dy, held) => {
      if (!slice.nudge(dx, dy)) nudgeSelection(dx, dy, held);
    },
    resize: resizeSelection,
    toggleOutline: toggleOutlineMode,
    togglePixelSnap,
    toggleGrids,
    toggleGuides,
    setPreviewWidth: setPreviewWidthTo,
    typeOpacity,
    swapPaint,
    focus: () => viewRef.current?.focus(),
    arrange: arrangeSelection,
    fitFill: (how) => fitFillLayer(how, selection.length === 1 ? selection[0] : undefined, { x: true, y: true }),
    repeatLayer,
    arrangeByLinks,
    insert: insertLayer,
    drop: dropLayers,
    insertIcon,
    insertSymbol,
    insertShape,
    selectAll,
    pagePlaces: (ids) => {
      const world = makeWorld(page, shownScene?.nodes ?? null);
      const box = (id: string) => ({ rotation: 0, ...worldRect(world, id) });
      return new Map(
        ids.flatMap((id) => {
          const node = world.byId.get(id);
          return node ? [[id, { box: box(id), parent: node.parent_id ? box(node.parent_id.value) : null }] as const] : [];
        }),
      );
    },
    pastePlace: (request) => {
      const nodes = shownScene?.nodes ?? [];
      const place = pastePlace({ ...request, page: shownPage(document, page, nodes), sceneNodes: nodes, view: worldInSight(), selection });
      const { x, y } = centreOf(place.bounds);
      return { ...place, ink: newLayerPaint("text", colourAt(document, page, nodes, x, y), false) };
    },
    reveal: bringIntoView,
    revealSelection,
    showOverSheet,
    leaveSheet,
    // The next frame draws it, so an edit made in the same moment is not preceded by a flash of the old picture.
    live: (operations) => showLive(operations ?? []),
    liveDocument: showHeld,
  };

  React.useEffect(() => {
    if (!bindCommands) return;
    bindCommands({
      arrange: (action) => canvasActionsRef.current?.arrange(action) ?? { ok: false, message: "" },
      fitFill: (how) => canvasActionsRef.current?.fitFill(how),
      repeatLayer: (columns, rows, gap) => canvasActionsRef.current?.repeatLayer(columns, rows, gap),
      arrangeByLinks: () => canvasActionsRef.current?.arrangeByLinks(),
      insert: (batch, size, name) => (canvasActionsRef.current ? canvasActionsRef.current.insert(batch, size, name) : ""),
      drop: (layers, at, animatedHashes) => canvasActionsRef.current?.drop(layers, at, animatedHashes) ?? null,
      insertIcon: (drawing, at) => (canvasActionsRef.current ? canvasActionsRef.current.insertIcon(drawing, at) : ""),
      insertSymbol: (choice) => canvasActionsRef.current?.insertSymbol(choice) ?? "",
      insertShape: (kind) => canvasActionsRef.current?.insertShape(kind),
      zoomIn: () => canvasActionsRef.current?.zoomIn(),
      zoomOut: () => canvasActionsRef.current?.zoomOut(),
      fitPage: () => canvasActionsRef.current?.fitPage(),
      fitSelection: () => canvasActionsRef.current?.fitSelection(),
      deleteSelection: () => canvasActionsRef.current?.deleteSelection(),
      groupSelection: () => canvasActionsRef.current?.groupSelection(),
      ungroupSelection: () => canvasActionsRef.current?.ungroupSelection(),
      stackSelection: (move) => canvasActionsRef.current?.stackSelection(move),
      frameSelection: () => canvasActionsRef.current?.frameSelection(),
      autoLayoutSelection: () => canvasActionsRef.current?.autoLayoutSelection(),
      toggleFlag: (field) => canvasActionsRef.current?.toggleFlag(field),
      zoomToActualSize: () => canvasActionsRef.current?.zoomToActualSize(),
      zoomTo: (zoom) => canvasActionsRef.current?.zoomTo(zoom),
      openZoomValue: () => canvasActionsRef.current?.openZoomValue(),
      showFrame: (step) => canvasActionsRef.current?.showFrame(step),
      duplicate: () => canvasActionsRef.current?.duplicate(),
      nudge: (dx, dy, held) => canvasActionsRef.current?.nudge(dx, dy, held),
      resize: (dw, dh, held) => canvasActionsRef.current?.resize(dw, dh, held),
      toggleOutline: () => canvasActionsRef.current?.toggleOutline(),
      togglePixelSnap: () => canvasActionsRef.current?.togglePixelSnap(),
      toggleGrids: () => canvasActionsRef.current?.toggleGrids(),
      toggleGuides: () => canvasActionsRef.current?.toggleGuides(),
      setPreviewWidth: (width) => canvasActionsRef.current?.setPreviewWidth(width),
      typeOpacity: (digit, undo) => canvasActionsRef.current?.typeOpacity(digit, undo) ?? false,
      swapPaint: () => canvasActionsRef.current?.swapPaint(),
      focus: () => canvasActionsRef.current?.focus(),
      selectAll: () => canvasActionsRef.current?.selectAll(),
      pagePlaces: (ids) => canvasActionsRef.current!.pagePlaces(ids),
      pastePlace: (request) => canvasActionsRef.current!.pastePlace(request),
      reveal: (bounds) => canvasActionsRef.current?.reveal(bounds),
      revealSelection: () => canvasActionsRef.current?.revealSelection(),
      showOverSheet: () => canvasActionsRef.current?.showOverSheet(),
      leaveSheet: () => canvasActionsRef.current?.leaveSheet(),
      live: (operations) => canvasActionsRef.current?.live(operations),
      liveDocument: (document) => canvasActionsRef.current?.liveDocument(document),
    });
    return () => bindCommands(null);
  }, [bindCommands]);

  const pixelGridLines = React.useMemo(
    () =>
      computePixelGridLines({
        camera,
        viewSize,
        // Asked for by itself, the grid of whole pixels covers the whole view.
        scale: pixelPreviewScale === "off" && helps.pixelGrid ? 1 : pixelPreviewScale,
        worldBounds:
          pixelPreviewScale !== "off" && activeScene && sceneState
            ? { width: sceneState.worldWidth, height: sceneState.worldHeight }
            : null,
      }),
    [activeScene, camera, helps.pixelGrid, pixelPreviewScale, sceneState, viewSize],
  );

  const selectPixelPreviewScale = (next: PixelPreviewScale) => {
    setPixelPreviewScale(next);
    report(
      next === "off"
        ? t("viewport.report.pixelPreviewOff")
        : t("viewport.report.pixelPreviewScale", { scale: next, zoom: PIXEL_GRID_MIN_ZOOM * 100 }),
    );
  };

  const blockText = (reason: SelectBlockReason) => t(reason.startsWith("hidden") ? "layer.flag.hidden" : "layer.flag.locked");

  const selectionSummary = React.useMemo(() => {
    if (!page || selection.length === 0) {
      const count = page?.nodes.length ?? 0;
      return t("viewport.selection.none", { count });
    }
    if (selection.length === 1) {
      // Said as it is drawn: the width range can hide the layer or give it another size.
      const node = pageInRange?.nodes.find((item) => item.id.value === selection[0]);
      if (!node) return t("viewport.selection.gone");
      const flags = [
        node.locked ? t("viewport.selection.locked") : null,
        node.visible === false ? t("viewport.selection.hidden") : null,
      ]
        .filter(Boolean)
        .join(", ");
      return t("viewport.selection.one", { name: node.name, kind: layerKindText(t, node.kind), x: Math.round(node.geometry.x), y: Math.round(node.geometry.y), width: Math.round(node.geometry.width), height: Math.round(node.geometry.height), flags: flags ? `, ${flags}` : "" });
    }
    const names = selection
      .slice(0, 5)
      .map((id) => layerWord(byId(page.nodes).get(id)?.name ?? id));
    const suffix = selection.length > 5 ? t("viewport.selection.more", { count: selection.length - 5 }) : "";
    return t("viewport.selection.many", { count: selection.length, names: `${names.join(", ")}${suffix}` });
  }, [pageInRange, page, selection, t]);

  const linkBadgeLabel = (id: string): string | null => {
    const node = byId(page.nodes).get(id);
    if (!node?.link) return null;
    const described = describeLinkTarget(document, node.link.to);
    if (described.kind === "address") return described.url;
    if (described.kind === "page") return described.broken ? t("link.brokenBody") : t("link.currentPage", { name: described.name });
    if (described.kind === "node") return described.broken ? t("link.brokenBody") : t("link.currentPlace", { name: described.name, page: described.pageName });
    return node.link.to;
  };
  const glyphNote = activeScene ? <MissingGlyphNotice page={page} diagnostics={activeScene.diagnostics} onShow={showLayer} document={document} onDrawEmoji={onDrawEmoji} onDrawCjk={onDrawCjk} /> : null;
  const zoomItem = (id: string, label: string, onSelect: () => void, more?: Partial<ZoomMenuItem>): ZoomMenuItem => ({ id, label, shortcut: bindingText(id), onSelect, ...more });
  const zoomItems: ZoomMenuItem[] = [
    zoomItem("zoom-50", "50%", () => zoomTo(0.5)),
    zoomItem("zoom-100", "100%", () => zoomTo(1)),
    zoomItem("zoom-200", "200%", () => zoomTo(2)),
    zoomItem("fit-page", t("viewport.fitPage"), fitPageAsked, { separatorBefore: true }),
    zoomItem("fit-selection", t("viewport.fitSelection"), fitSelection, { disabled: fitSelectionDisabledReason }),
    zoomItem("next-frame", t("command.nextFrame"), () => showFrame(1), { separatorBefore: true }),
    zoomItem("previous-frame", t("command.previousFrame"), () => showFrame(-1)),
    zoomItem("zoom-tool", t("command.zoomTool"), () => {
      onToolChange("zoom");
      viewRef.current?.focus();
    }, { separatorBefore: true }),
  ];
  /** The frame around one chosen layer, or the one around all of them that has the handles. */
  const outline = (box: { id: string | null; rect: Rect; rotation: number; interactive: boolean }) => {
    const origin = worldToScreen(camera, box.rect.x, box.rect.y);
    const { handles, size } = handlesFor(box.rect.width * camera.zoom, box.rect.height * camera.zoom);
    // One layer has the handles itself; several have one box around them that has the handles.
    const writing = box.id !== null && box.id === inlineNode?.id.value;
    const held = !writing && (box.id === null || selectionBoxes.length === 1);
    // The size does not change while the layer moves, and the chip would cover the gap below.
    const moving = dragPreview !== null && gestureRef.current?.kind === "move";
    const turning = dragPreview?.turns !== undefined;
    const changing = dragPreview !== null || liveBoxes !== null;
    return (
      <div
        key={box.id ?? "common"}
        data-selection-id={box.id ?? undefined}
        data-selection-common={box.id === null ? "" : undefined}
        data-selection-bounds={`${box.rect.x},${box.rect.y},${box.rect.width},${box.rect.height}`}
        data-selection-rotation={box.rotation !== 0 ? String(box.rotation) : undefined}
        className={`lh-canvas-selection${box.interactive ? " lh-canvas-selection--interactive" : ""}${size === "full" ? "" : " lh-canvas-selection--small"}${size === "thin" ? " lh-canvas-selection--thin" : ""}${writing ? " lh-canvas-selection--writing" : held ? "" : " lh-canvas-selection--part"}`}
        style={{
          left: origin.x,
          top: origin.y,
          width: Math.max(1, box.rect.width * camera.zoom),
          height: Math.max(1, box.rect.height * camera.zoom),
          transform: box.rotation !== 0 ? `rotate(${box.rotation}deg)` : undefined,
        }}
      >
        {held && box.interactive
          ? CORNERS.map((corner) => <span key={`turn-${corner}`} data-turn={corner} className={`lh-canvas-turn lh-canvas-handle--${corner}`} />)
          : null}
        {held && box.interactive && size !== "full" ? SIDES.map((side) => <span key={`side-${side}`} data-handle={side} className={`lh-canvas-side lh-canvas-side--${side}`} />) : null}
        {(held ? handles : []).map((handle) => (
          <span
            key={handle}
            data-handle={box.interactive ? handle : undefined}
            className={`lh-canvas-handle lh-canvas-handle--${handle}`}
          />
        ))}
        {held && roundCorners && !writing && !spacingTool.dragging && (dragPreview ? dragPreview.radii !== undefined : overSelected)
          ? roundingHandles(box.rect.width, box.rect.height, camera.zoom, dragPreview?.radii ?? roundCorners.radii).map(({ corner, x, y }) => (
              <span key={`round-${corner}`} data-round={corner} className="lh-canvas-round" style={{ left: x, top: y }} />
            ))
          : null}
        {held && !moving ? (
          <span
            className={changing || chipAt === "below" ? "lh-canvas-chip" : `lh-canvas-chip lh-canvas-chip--${chipOff ? "off" : chipAt}`}
            style={chipOff && !changing ? { top: (chipOff.y - box.rect.y) * camera.zoom, insetInlineStart: (chipOff.x - box.rect.x) * camera.zoom } : undefined}
            data-live={changing ? "" : undefined} data-testid="selection-chip"
            aria-hidden="true"
          >
            {dragPreview?.radii ? t("viewport.chip.radius", { radius: dragPreview.radii.every((radius) => radius === dragPreview.radii![0]) ? dragPreview.radii[0] : dragPreview.radii.join(" · ") }) : turning ? `${formatLocaleNumber(Math.round(box.rotation * 10) / 10, locale)}°` : `${chipSide(box.rect.width, locale)} × ${chipSide(box.rect.height, locale)}`}
          </span>
        ) : null}
        {held && box.id !== null && !panning && inlineEdit === null && dragPreview === null && linkBadgeFor(box.id, selection, hoveredId, Boolean(byId(page.nodes).get(box.id)?.link)) && linkBadgeLabel(box.id) ? (
          <LinkBadge label={linkBadgeLabel(box.id)!} />
        ) : null}
      </div>
    );
  };

  return (
    <div className="lh-canvas-root" dir="ltr" data-project-geometry="true">
      {/* The document keeps its own direction; the bar over it belongs to the application. */}
      <div className="lh-canvas-topbar" dir={dir}>
        {toolbarLead}
        {noteInBar ? glyphNote : null}
        {focused && onShowAll ? <FocusBanner page={page} focus={focused} changedOutside={changedOutside} onShowAll={onShowAll} /> : null}
        <div className="lh-canvas-zoom-group" role="group" aria-label={t("viewport.zoomGroupAria")}>
          <button type="button" className="lh-button lh-button--ghost lh-button--compact lh-tool" onClick={() => zoomStep("out")}>
            <Minus size={15} aria-hidden="true" />
            <span className="lh-sr-only">{t("viewport.zoomOut")}</span>
          </button>
          <ZoomMenu zoom={camera.zoom} open={zoomMenuOpen} onOpenChange={setZoomMenuOpen} onZoom={zoomTo} items={zoomItems} />
          <button type="button" className="lh-button lh-button--ghost lh-button--compact lh-tool" onClick={() => zoomStep("in")}>
            <Plus size={15} aria-hidden="true" />
            <span className="lh-sr-only">{t("viewport.zoomIn")}</span>
          </button>
          <button type="button" className="lh-button lh-button--ghost lh-button--compact lh-tool" title={t("viewport.fitPage")} onClick={fitPageAsked}>
            <Maximize size={15} aria-hidden="true" />
            <span className="lh-sr-only">{t("viewport.fitPage")}</span>
          </button>
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--compact lh-tool"
            onClick={fitSelection}
            disabled={fitSelectionDisabled}
            aria-describedby={fitSelectionDisabledReason ? fitSelectionReasonId : undefined}
            title={fitSelectionDisabledReason ?? t("viewport.fitSelection")}
          >
            <SquareDashedMousePointer size={15} aria-hidden="true" />
            <span className="lh-sr-only">{t("viewport.fitSelection")}</span>
          </button>
          {fitSelectionDisabledReason ? (
            <span id={fitSelectionReasonId} className="lh-sr-only">
              {fitSelectionDisabledReason}
            </span>
          ) : null}
        </div>
        {toolbarEnd}
      </div>
      <div className="lh-canvas-stage">
      {contextLost || deviceMode === "cpu" ? (
        <div
          className={`lh-alert lh-alert--warning lh-canvas-context-banner`}
          role={contextLost ? "alert" : "status"}
          data-testid="canvas-context-banner"
          data-state={contextLost ? (deviceMode === "safe" ? "safe" : "lost") : "cpu"}
        >
          <p className="lh-canvas-context-text">
            {contextLost
              ? deviceMode === "safe"
                ? t("viewport.report.safeMode")
                : t("viewport.report.contextLost")
              : t("viewport.report.cpuFallback")}
          </p>
          {contextLost ? (
            <div className="lh-canvas-context-actions">
              <button
                type="button"
                className="lh-button lh-button--primary lh-button--compact"
                data-testid="canvas-context-retry"
                onClick={retryContext}
              >
                {t("viewError.retry")}
              </button>
              {onRescueExport ? (
                <button
                  type="button"
                  className="lh-button lh-button--ghost lh-button--compact"
                  data-testid="canvas-context-rescue"
                  onClick={() => void downloadRescue()}
                >
                  {t("viewError.download")}
                </button>
              ) : null}
            </div>
          ) : null}
          {rescueStatus ? (
            <p className="lh-canvas-context-text" data-testid="canvas-context-rescue-status">
              {rescueStatus === "done" ? t("viewError.recoveryDone") : t("viewError.recoveryFailed")}
            </p>
          ) : null}
        </div>
      ) : null}
      {noteInBar ? null : glyphNote}
      <div
        ref={viewRef}
        className={viewClass}
        style={{ ...(page.canvas_color ? { backgroundColor: hexOf(page.canvas_color) } : null), ...(trackTool.markingActive ? { touchAction: "none" as const } : null) }}
        role="application"
        aria-label={t("viewport.canvasAria")}
        aria-keyshortcuts="1 2 3 4 5 6 7 8 9 0 V F R O L Shift+O Shift+X T H P Z N Shift+N + - ArrowUp ArrowDown ArrowLeft ArrowRight Delete Backspace Escape"
        aria-describedby={`${selectionSummaryId} ${statusId}`}
        tabIndex={0}
        data-camera={`${camera.x.toFixed(1)},${camera.y.toFixed(1)},${camera.zoom.toFixed(3)}`}
        data-device-mode={deviceMode}
        data-rescue-ready={rescueReady ? "yes" : "no"}
        data-context-lost={contextLost ? "yes" : "no"}
        aria-readonly={editLocked ? true : undefined}
        aria-busy={loading || undefined}
        data-backing-store={backingLabel}
        data-render-paused={renderPaused ? "yes" : "no"}
        data-view-size={`${Math.round(viewSize.width)}x${Math.round(viewSize.height)}`}
        data-scene-revision={activeScene ? String(activeScene.revision) : "none"}
        data-render-window={
          sceneState?.window && activeScene
            ? `${sceneState.window.x},${sceneState.window.y},${sceneState.window.width},${sceneState.window.height}`
            : "none"
        }
        data-render-scale={sceneState?.window && activeScene ? sceneState.window.scale : "none"}
        data-pixel-preview-scale={pixelPreviewScale === "off" ? "off" : String(pixelPreviewScale)}
        data-pixel-preview-state={activeScene ? "ready" : "invalidated"}
        data-outline-mode={outlineMode ? "on" : "off"}
        data-alt-duplicate={altDuplicating ? "on" : "off"}
        data-artwork-theme={effectiveArtworkTheme(document)}
        // Before the handles and the tools, which may keep the press to themselves.
        onPointerDownCapture={() => {
          workedRef.current = true;
          // A held key that sent no keyup (a Mac, with Cmd) ends here, before the press changes the selection.
          fallbackDispatcher.flush();
          // A press may choose other layers before the browser moves the focus, and the field would go with its
          // layer: a field of the inspector takes what was typed into it first.
          const typing = window.document.activeElement;
          if (typing instanceof HTMLElement && typing.matches("input, textarea") && typing.closest(".lh-inspector-panel")) typing.blur();
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          resetTouchMarking();
          cancelInteractions();
          pathEdit.onPointerCancel();
          networkEdit.onPointerCancel();
          line.cancel();
          slice.cancel();
          pencil.cancel();
        }}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onDragOver={onLibraryDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) setDropHint(null);
        }}
        onDrop={onLibraryDrop}
        onPointerLeave={(event) => {
          // WebKit says the pointer left and came back when it releases a captured pointer, and no move follows:
          // gone to no element from a point inside the canvas, it has not left.
          const view = event.currentTarget.getBoundingClientRect();
          if (!event.nativeEvent.relatedTarget && event.clientX > view.left && event.clientX < view.right && event.clientY > view.top && event.clientY < view.bottom) return;
          pointerOverRef.current = null;
          spacingTool.onPointerLeave();
          setOverSelected(false);
          setMeasureTargetId(null);
          hoveredRef.current = null;
          setHoveredId(null);
        }}
        onFocus={(event) => {
          if (event.target === event.currentTarget && lastKeyWasTab()) event.currentTarget.dataset.byTab = "";
        }}
        onBlur={(event) => {
          guideTool.flush();
          delete event.currentTarget.dataset.byTab;
          // A press on the canvas takes the focus back from the name of a frame: the gesture of that press goes on.
          if (event.relatedTarget === event.currentTarget && (event.target as Element).matches("[data-frame-name]")) return;
          spaceRef.current = false;
          setSpaceDown(false);
          setAltHeld(false);
          setMeasureTargetId(null);
          // Moving on to the list of objects under the cursor must not remove that list.
          if (event.relatedTarget?.closest(".lh-canvas-hit-list")) return;
          cancelInteractions();
        }}
      >
        {surface.ok ? (
          <div
            className="lh-canvas-world"
            style={{
              width: activeScene && sceneState ? sceneState.worldWidth : surface.width,
              height: activeScene && sceneState ? sceneState.worldHeight : surface.height,
              transform: `translate(${-camera.x * camera.zoom}px, ${-camera.y * camera.zoom}px) scale(${camera.zoom})`,
            }}
          >
            <canvas
              key={canvasKey}
              ref={bitmapRef}
              className={
                pixelPreviewScale !== "off"
                  ? "lh-canvas-bitmap lh-canvas-bitmap--pixel"
                  : "lh-canvas-bitmap"
              }
              width={
                bitmapAttrSize(activeScene, sceneState !== null, bitmapSizeRef.current)?.width ??
                (pixelPreviewScale === "off" && !windowed ? Math.min(surface.width, 4096) : 0)
              }
              height={
                bitmapAttrSize(activeScene, sceneState !== null, bitmapSizeRef.current)?.height ??
                (pixelPreviewScale === "off" && !windowed ? Math.min(surface.height, 4096) : 0)
              }
              style={{
                ...(sceneState?.window && activeScene
                  ? {
                      // A transform, because `left` and `width` are rounded to 1/64 px and the
                      // page is enlarged up to eight times.
                      position: "absolute" as const,
                      left: 0,
                      top: 0,
                      transformOrigin: "0 0",
                      transform: `translate(${sceneState.window.x}px, ${sceneState.window.y}px) scale(${1 / sceneState.window.scale})`,
                    }
                  : pixelPreviewScale !== "off" && activeScene && sceneState
                    ? { width: sceneState.worldWidth, height: sceneState.worldHeight }
                    : {}),
                ...(outlineMode ? { visibility: "hidden" } : {}),
              }}
              data-pixel-preview-scale={pixelPreviewScale === "off" ? "off" : String(pixelPreviewScale)}
              data-pixel-preview-state={activeScene ? "ready" : "invalidated"}
              data-outline-mode={outlineMode ? "on" : "off"}
              data-image-layers={imageLayers
                .map(
                  (layer) =>
                    `${layer.nodeId},${layer.sha256},${layer.x},${layer.y},${layer.width},${layer.height}`,
                )
                .join(";")}
              aria-hidden="true"
            />
            {!outlineMode
              ? fillIssues.map(({ fill, kind }) => (
                  <div
                    key={`fill-${kind}-${fill.nodeId}-${fill.sha256}`}
                    className={`lh-canvas-fill-issue lh-canvas-fill-issue--${kind}`}
                    data-fill-issue={kind}
                    data-fill-asset={fill.sha256}
                    data-node-id={fill.nodeId}
                    role="status"
                    aria-label={t(
                      kind === "missing" ? "viewport.imageFillMissingAria" : "viewport.imageFillUndecodableAria",
                      { name: fill.name },
                    )}
                    style={{ left: fill.x, top: fill.y, maxWidth: Math.max(200, fill.width) }}
                  >
                    {t(kind === "missing" ? "viewport.imageFillMissing" : "viewport.imageFillUndecodable")}
                  </div>
                ))
              : null}
            {!outlineMode
              ? missingImageLayers.map((layer) => (
                  <div
                    key={`missing-${layer.nodeId}`}
                    className="lh-canvas-missing-asset"
                    data-missing-asset={layer.sha256}
                    data-node-id={layer.nodeId}
                    role="group"
                    aria-label={t("viewport.missingAssetAria", { name: layer.name })}
                    style={{
                      left: layer.x,
                      top: layer.y,
                      width: Math.max(24, layer.width),
                      height: Math.max(24, layer.height),
                    }}
                  >
                    <span className="lh-canvas-missing-asset__label">{t("viewport.missingAsset")}</span>
                    <span className="lh-canvas-missing-asset__hash">{layer.sha256.slice(0, 12)}…</span>
                    <button
                      type="button"
                      className="lh-button lh-button--compact lh-canvas-missing-asset__action"
                      data-testid="reattach-asset-button"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        reattachNodeIdRef.current = layer.nodeId;
                        reattachInputRef.current?.click();
                      }}
                    >
                      {t("viewport.reattach")}
                    </button>
                  </div>
                ))
              : null}
          </div>
        ) : null}
        <input
          ref={reattachInputRef}
          type="file"
          accept={PICTURE_ACCEPT}
          aria-label={t("viewport.reattachFileAria")}
          data-testid="reattach-asset-input"
          style={{ display: "none" }}
          onChange={async (event) => {
            const input = event.currentTarget;
            const file = input.files?.[0] ?? null;
            input.value = "";
            const nodeId = reattachNodeIdRef.current;
            reattachNodeIdRef.current = null;
            if (!file || !nodeId) return;
            if (!onReattachAsset) {
              report(t("viewport.report.reattachUnavailable"));
              return;
            }
            try {
              const result = await onReattachAsset(nodeId, file);
              if (!result.ok) {
                report([t("viewport.report.reattachFailed"), result.error].filter(Boolean).join(" "));
                return;
              }
              const nodeName = page?.nodes.find((item) => item.id.value === nodeId)?.name ?? nodeId;
              report(t("viewport.report.reattached", { name: nodeName }));
            } catch (error) {
              report(unexpectedErrorText());
            }
          }}
        />
        <div className="lh-canvas-overlay">
          <PrototypeOverlay page={seen} camera={camera} boxForNode={boxForNode} selection={selection} />
          {seen ? (
            <SlotOutlines
              outlines={slotOutlines(document, seen, (activeScene ?? shownScene)?.nodes ?? [], camera, boxForNode, viewSize)}
              selection={selection}
              onAdd={(instanceId) => {
                onSelectionChange([instanceId]);
                onShowInspector?.();
              }}
            />
          ) : null}
          <FrameNames page={seen} camera={camera} grid={screenGrid} boxForNode={boxForNode} view={viewSize} selection={selection} onSelectionChange={onSelectionChange} />
          <VariantGridLabels document={document} page={seen} camera={camera} boxForNode={boxForNode} />
          {page && !helps.gridsHidden ? <LayoutGridOverlays grids={collectVisibleLayoutGrids(seen!, activeScene?.nodes ?? null, boxForNode, rotationForNode)} camera={camera} /> : null}
          {page && !helps.gridsHidden
            ? collectVisibleBaselineGrids(
                document,
                page,
                activeScene?.nodes ?? null,
                boxForNode,
                rotationForNode,
              ).map((bg) => {
                const frameLeft = worldToScreen(camera, bg.x, bg.y).x;
                const frameWidthPx = Math.max(1, bg.width * camera.zoom);
                return (
                  <div
                    key={`baseline-grid-${bg.nodeId}`}
                    className="lh-canvas-baseline-grid"
                    style={turnStyle(bg.turn, camera)}
                    data-baseline-grid-node={bg.nodeId}
                    data-baseline-offset={String(bg.offset)}
                    data-baseline-step={String(bg.step)}
                    data-baseline-fallback={bg.fontStatus.isFallbackMeasurement ? "true" : "false"}
                    data-baseline-zoom={String(camera.zoom)}
                  >
                    {bg.lines.map((line) => {
                      const screenY = worldToScreen(camera, bg.x, line.worldY).y;
                      return (
                        <div
                          key={`baseline-line-${bg.nodeId}-${line.index}`}
                          className={
                            bg.fontStatus.isFallbackMeasurement
                              ? "lh-canvas-baseline-line lh-canvas-baseline-line--fallback"
                              : "lh-canvas-baseline-line"
                          }
                          data-baseline-local-y={String(line.localY)}
                          data-baseline-screen-y={String(Math.round(screenY * 100) / 100)}
                          style={{
                            left: frameLeft,
                            top: screenY,
                            width: frameWidthPx,
                          }}
                        />
                      );
                    })}
                  </div>
                );
              })
            : null}
          {page && !helps.guidesHidden ? (
            <GuideOverlay
              lines={guideTool.shownLines(collectGuideLines(seen!, activeScene?.nodes ?? null, boxForNode, rotationForNode))}
              camera={camera}
              view={viewSize}
              selected={selectedGuide}
            />
          ) : null}
          {guideTool.chip}
          {outlineMode && outlineShapes.length > 0 ? (
            <svg
              className="lh-canvas-outline-layer"
              data-outline-mode="on"
              aria-hidden="true"
              width={Math.max(1, Math.round(viewSize.width))}
              height={Math.max(1, Math.round(viewSize.height))}
            >
              {outlineShapes.map((shape) => {
                const topLeft = worldToScreen(camera, shape.x, shape.y);
                const w = Math.max(1, shape.width * camera.zoom);
                const h = Math.max(1, shape.height * camera.zoom);
                const cx = topLeft.x + w / 2;
                const cy = topLeft.y + h / 2;
                const transform =
                  shape.rotation !== 0 ? `rotate(${shape.rotation} ${cx} ${cy})` : undefined;
                const shapeClass =
                  shape.kind === "frame" || shape.kind === "group"
                    ? "lh-canvas-outline-shape lh-canvas-outline-shape--container"
                    : "lh-canvas-outline-shape";
                if (shape.kind === "ellipse") {
                  return (
                    <ellipse
                      key={`outline-${shape.id}`}
                      className={shapeClass}
                      data-outline-id={shape.id}
                      data-outline-kind={shape.kind}
                      cx={cx}
                      cy={cy}
                      rx={w / 2}
                      ry={h / 2}
                      fill="none"
                      transform={transform}
                    />
                  );
                }
                const r = shape.cornerRadius * camera.zoom;
                return (
                  <rect
                    key={`outline-${shape.id}`}
                    className={shapeClass}
                    data-outline-id={shape.id}
                    data-outline-kind={shape.kind}
                    x={topLeft.x}
                    y={topLeft.y}
                    width={w}
                    height={h}
                    rx={r > 0 ? r : undefined}
                    ry={r > 0 ? r : undefined}
                    fill="none"
                    transform={transform}
                  />
                );
              })}
            </svg>
          ) : null}
          {pixelGridLines.length > 0 ? (
            <svg
              className="lh-canvas-pixel-grid"
              data-pixel-grid-scale={String(pixelPreviewScale)}
              aria-hidden="true"
              width={Math.max(1, Math.round(viewSize.width))}
              height={Math.max(1, Math.round(viewSize.height))}
            >
              {pixelGridLines.map((line, index) =>
                line.axis === "x" ? (
                  <line
                    key={`px-x-${index}`}
                    x1={line.screenPos}
                    y1={0}
                    x2={line.screenPos}
                    y2={Math.max(1, viewSize.height)}
                  />
                ) : (
                  <line
                    key={`px-y-${index}`}
                    x1={0}
                    y1={line.screenPos}
                    x2={Math.max(1, viewSize.width)}
                    y2={line.screenPos}
                  />
                ),
              )}
            </svg>
          ) : null}
          {rulers ? (
            <Rulers
              camera={camera}
              viewSize={viewSize}
              selection={selectionBoxes.length === 1 ? selectionBoxes[0]!.rect : null}
            />
          ) : null}
          {dropHint ? (
            <svg
              className="lh-canvas-drop"
              data-testid="canvas-drop"
              data-drop-target={dropHint.target ?? "page"}
              width={Math.max(1, Math.round(viewSize.width))}
              height={Math.max(1, Math.round(viewSize.height))}
              aria-hidden="true"
            >
              {(() => {
                const box = shownScene?.nodes.find((node) => node.id === dropHint.target);
                if (!box) return null;
                const { x, y } = worldToScreen(camera, box.x, box.y);
                const [width, height] = [box.width * camera.zoom, box.height * camera.zoom];
                return <rect className="lh-canvas-drop-frame" x={x} y={y} width={width} height={height} transform={`rotate(${box.rotation ?? 0} ${x + width / 2} ${y + height / 2})`} />;
              })()}
              {dropHint.cell ? (
                (() => {
                  const { rect, rotation } = dropHint.cell!;
                  const centre = worldToScreen(camera, rect.x + rect.width / 2, rect.y + rect.height / 2);
                  const width = rect.width * camera.zoom;
                  const height = rect.height * camera.zoom;
                  return (
                    <rect
                      className="lh-canvas-drop-cell"
                      data-testid="canvas-drop-cell"
                      x={centre.x - width / 2}
                      y={centre.y - height / 2}
                      width={width}
                      height={height}
                      transform={rotation ? `rotate(${rotation} ${centre.x} ${centre.y})` : undefined}
                    />
                  );
                })()
              ) : (
                (() => {
                  if (!dropHint.line) return null;
                  const from = worldToScreen(camera, dropHint.line.x0, dropHint.line.y0);
                  const to = worldToScreen(camera, dropHint.line.x1, dropHint.line.y1);
                  return <line className="lh-canvas-drop-line" x1={from.x} y1={from.y} x2={to.x} y2={to.y} />;
                })()
              )}
            </svg>
          ) : null}
          {snapGuides.map((guide, index) => {
            if (guide.axis === "x") {
              const topLeft = worldToScreen(camera, guide.value, guide.from);
              const bottom = worldToScreen(camera, guide.value, guide.to);
              return (
                <div
                  key={`x-${guide.value}-${index}`}
                  className="lh-canvas-guide lh-canvas-guide--x"
                  data-snap-axis="x"
                  data-snap-value={String(guide.value)}
                  style={{
                    left: topLeft.x,
                    top: topLeft.y,
                    height: Math.max(1, bottom.y - topLeft.y),
                  }}
                />
              );
            }
            const leftPt = worldToScreen(camera, guide.from, guide.value);
            const rightPt = worldToScreen(camera, guide.to, guide.value);
            return (
              <div
                key={`y-${guide.value}-${index}`}
                className="lh-canvas-guide lh-canvas-guide--y"
                data-snap-axis="y"
                data-snap-value={String(guide.value)}
                style={{
                  left: leftPt.x,
                  top: leftPt.y,
                  width: Math.max(1, rightPt.x - leftPt.x),
                }}
              />
            );
          })}
          {[...measurements, ...snapGaps].map((m, index) => {
            const a = worldToScreen(camera, m.from.x, m.from.y);
            const b = worldToScreen(camera, m.to.x, m.to.y);
            const horizontal = m.axis === "x";
            return (
              <div
                key={`measure-${m.side}-${index}`}
                className={`lh-canvas-measure lh-canvas-measure--${m.axis}${index < measurements.length ? "" : " lh-canvas-measure--snap"}`}
                data-measure-side={m.side}
                data-measure-value={String(m.value)}
                aria-hidden="true"
                style={{
                  left: Math.min(a.x, b.x),
                  top: Math.min(a.y, b.y),
                  width: horizontal ? Math.max(1, Math.abs(b.x - a.x)) : 1,
                  height: horizontal ? 1 : Math.max(1, Math.abs(b.y - a.y)),
                }}
              >
                <span className="lh-canvas-measure-label" data-measure-label={m.side}>
                  {m.label}
                </span>
              </div>
            );
          })}
          {alignTo && tool !== "slice" && selectionBoxes.length > 1
            ? selectionBoxes.filter((box) => box.id === alignTo).map((box) => {
                const origin = worldToScreen(camera, box.rect.x, box.rect.y);
                return (
                  <div
                    key="align-to"
                    className="lh-canvas-align-to"
                    data-testid="canvas-align-to"
                    aria-hidden="true"
                    style={{ left: origin.x, top: origin.y, width: box.rect.width * camera.zoom, height: box.rect.height * camera.zoom, transform: box.rotation !== 0 ? `rotate(${box.rotation}deg)` : undefined }}
                  />
                );
              })
            : null}
          {trackTool.lines}
          {/* Before the chosen layers: their handles that resize, turn and round then win where the two meet. */}
          {spacingTool.overlay}
          {page ? <MarginBand page={page} camera={camera} selection={selection} boxForNode={boxForNode} rotationForNode={rotationForNode} /> : null}
          {/* With the area tool the handles on the canvas are the area's: the layers keep their selection unmarked. */}
          {tool === "slice" ? null : (
            <>
              {selectionBoxes.length > MANY_OUTLINES ? <ManyOutlines boxes={selectionBoxes} camera={camera} /> : selectionBoxes.map(outline)}
              {commonBox ? outline({ id: null, rect: commonBox, rotation: commonBox.rotation, interactive: commonInteractive }) : null}
            </>
          )}
          {hoveredId && !selection.includes(hoveredId) && !panning && inlineEdit === null && dragPreview === null && linkBadgeFor(hoveredId, selection, hoveredId, Boolean(byId(page.nodes).get(hoveredId)?.link)) && linkBadgeLabel(hoveredId) && (() => {
            const rect = boxForNode(hoveredId);
            if (!rect) return null;
            const origin = worldToScreen(camera, rect.x, rect.y);
            return (
              <div
                className="lh-canvas-hover-badge"
                style={{ left: origin.x, top: origin.y, width: Math.max(1, rect.width * camera.zoom), height: Math.max(1, rect.height * camera.zoom) }}
              >
                <LinkBadge label={linkBadgeLabel(hoveredId)!} />
              </div>
            );
          })()}
          {draftRect ? (
            <div
              className={tool === "ellipse" ? "lh-canvas-draft lh-canvas-draft--ellipse" : isShapeTool(tool) ? "lh-canvas-draft lh-canvas-draft--shape" : "lh-canvas-draft"}
              style={{
                left: worldToScreen(camera, draftRect.x, draftRect.y).x,
                top: worldToScreen(camera, draftRect.x, draftRect.y).y,
                width: draftRect.width * camera.zoom,
                height: draftRect.height * camera.zoom,
              }}
            >
              {isShapeTool(tool) ? <ShapeDraft shape={DEFAULT_SHAPES[tool]} width={draftRect.width} height={draftRect.height} /> : null}
              <span className="lh-canvas-chip" aria-hidden="true">
                {Math.round(draftRect.width)} × {Math.round(draftRect.height)}
              </span>
            </div>
          ) : null}
          {slice.overlay}
          {pen.overlay}
          {line.overlay}
          {trackTool.overlay}
          {arrow.overlay}
          {pencil.overlay}
          {pencil.smoothingBar}
          {pathEdit.overlay}
          {pathEdit.bar}
          {networkEdit.overlay}
          <ShapeHandles
            enabled={tool === "select" && !editLocked && !panning && !dragPreview && !draft && pathEdit.editingId === null}
            document={document}
            pageId={pageId}
            selection={selection}
            camera={camera}
            boxOf={boxForNode}
            rotationOf={rotationForNode}
            touch={touch}
            viewRef={viewRef}
            onCommand={onCommand}
            onPreview={onPreview}
            report={report}
          />
          <GradientHandles
            enabled={tool === "select" && !editLocked}
            document={document}
            pageId={pageId}
            selection={selection}
            camera={camera}
            boxOf={boxForNode}
            rotationOf={rotationForNode}
            snap={snapEnabled}
            touch={touch}
            viewRef={viewRef}
            onCommand={onCommand}
            onPreview={onPreview}
            report={report}
          />
          {zoomTool.overlay}
          {marqueeRect ? (
            <div
              className={`lh-canvas-marquee lh-canvas-marquee--${marqueeMode}`}
              data-marquee-mode={marqueeMode}
              style={{
                left: worldToScreen(camera, marqueeRect.x, marqueeRect.y).x,
                top: worldToScreen(camera, marqueeRect.x, marqueeRect.y).y,
                width: marqueeRect.width * camera.zoom,
                height: marqueeRect.height * camera.zoom,
              }}
            />
          ) : null}
          {inlineEdit && inlineNode && inlineRect ? (
            <InlineTextEditor
              document={document}
              key={inlineEdit.key}
              nodeId={inlineNode.id.value}
              nodeName={inlineNode.name}
              pageId={pageId}
              lang={page?.language ?? document.manifest.language}
              initialText={inlineNode.text?.characters ?? ""}
              {...drawnText(document, inlineDrawn!)}
              fontFamily={engineFontFamily(drawnText(document, inlineDrawn!).fontId, inlineNode.surface?.text_composition?.fallback_font_id, document.script_fonts?.emoji)}
              emoji={document.script_fonts?.emoji === true}
              cjk={document.script_fonts?.cjk ? { document: document.script_fonts.cjk, layer: textLanguageOf(inlineNode.text) } : undefined}
              firstEmoji={() => !documentHasEmojiText(document)}
              firstCjk={() => !documentHasCjkText(document)}
              rect={inlineRect}
              grows={inlineNode.size_mode[0] === "hug"}
              colours={editorColours(document, page, activeScene?.nodes ?? [], inlineNode, inlineRect)}
              camera={camera}
              draftText={inlineEdit.draftText}
              onType={
                writtenText && onTextDraft
                  ? (characters, size, runs) => {
                      draftNow.current = { characters, size, runs };
                      draftTimer.current ??= window.setTimeout(() => showTextDraft(writtenText, draftNow.current!.characters, draftNow.current!.size, draftNow.current!.runs), draftShown.current ? 200 : 0);
                    }
                  : undefined
              }
              runs={runsOf(inlineNode.text)}
              faces={textFaces(document, inlineDrawn!)}
              fallbackFontId={inlineNode.surface?.text_composition?.fallback_font_id}
              lineChosen={textFaces(document, inlineDrawn!).typography?.line_height !== undefined || textLineHeightOf(inlineDrawn!.text) !== undefined}
              draftRuns={inlineEdit.draftRuns}
              listItems={listItemsOf(inlineNode.text)}
              draftItems={inlineEdit.draftItems}
              onCommit={(characters, runs, items) => endInlineEdit(inlineEdit.key, characters, "confirm", runs, items)}
              onLeave={(characters, runs, items) => endInlineEdit(inlineEdit.key, characters, "leave", runs, items)}
              onPause={(characters, runs, items) => endInlineEdit(inlineEdit.key, characters, "pause", runs, items)}
              onCancel={cancelInlineEdit}
            />
          ) : null}
          {refusedText ? (
            <RefusedTextNotice
              refused={refusedText}
              canReopen={refusedText.session.pageId === pageId && (refusedText.session.create !== undefined || selectionBlock(asShown!, refusedText.session.nodeId).ok)}
              onReopen={() => {
                setRefusedText(null);
                if (!refusedText.session.create) {
                  openInlineEditor(refusedText.session.nodeId, refusedText.characters, refusedText.runs, refusedText.items);
                  return;
                }
                const session = { ...refusedText.session, key: (inlineEditCount.current += 1), draftText: refusedText.characters, draftRuns: refusedText.runs, draftItems: refusedText.items };
                inlineEditRef.current = session;
                setInlineEdit(session);
              }}
              onClose={() => setRefusedText(null)}
            />
          ) : null}
        </div>
        {loading && !overlaySaysLoading ? (
          <CanvasLoading.Provider value>
            <div className="lh-canvas-loading">
              <CanvasLoadingNote />
            </div>
          </CanvasLoading.Provider>
        ) : null}
        <Minimap
          page={seen!}
          sceneNodes={activeScene?.nodes ?? null}
          camera={camera}
          viewSize={viewSize}
          byUser={viewMovedByUser}
          onCameraChange={(next) => {
            userMovedRef.current = true;
            setCamera(next);
          }}
        />
      </div>
      <CanvasLoading.Provider value={loading}>{overlay}</CanvasLoading.Provider>
      </div>
      {hitList ? (
        <div
          className="lh-canvas-hit-list"
          role="group"
          style={{ left: hitList.left, top: hitList.top, width: HIT_LIST.width, maxHeight: HIT_LIST.maxHeight }}
          aria-label={t("viewport.hitListTitle")}
          // The canvas keeps the focus on a click, so the list stays and Esc still goes to the parent.
          onMouseDown={(event) => event.preventDefault()}
        >
          <h3 className="lh-canvas-hit-title">{t("viewport.hitListTitle")}</h3>
          <ul>
            {hitList.hits.map((hit) => (
              <li key={hit.id}>
                <button
                  type="button"
                  className="lh-menu-item"
                  aria-pressed={selection.includes(hit.id)}
                  disabled={!hit.selectable}
                  aria-label={`${layerLabel(hit.name)}, ${layerKindText(t, hit.kind)}${hit.blockedReason ? `, ${blockText(hit.blockedReason)}` : ""}`}
                  onClick={() => {
                    if (!hit.selectable) {
                      if (hit.blockedReason) report(describeSelectionBlock(page, hit.id, hit.blockedReason));
                      return;
                    }
                    onSelectionChange([hit.id]);
                    report(t("viewport.report.selected", { name: hit.name }));
                  }}
                >
                  <span className="lh-canvas-hit-name">{layerLabel(hit.name)}</span>
                  <span className="lh-canvas-hit-kind">{hit.blockedReason ? blockText(hit.blockedReason) : layerKindText(t, hit.kind)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="lh-canvas-toolbar" role="group" aria-label={t("viewport.optionsAria")}>
        <button
          type="button"
          className="lh-button lh-button--ghost lh-button--compact"
          onClick={duplicateSelection}
          disabled={selection.length === 0}
          aria-keyshortcuts={ariaShortcut(resolveBinding("duplicate", defaultShortcutFor("duplicate"), keymapPref))}
          title={titleWithBinding(t("viewport.duplicateTitle"), bindingText("duplicate"))}
        >
          {t("viewport.duplicate")}
        </button>
        <button
          type="button"
          className="lh-button lh-button--ghost lh-button--compact"
          aria-pressed={marqueeMode === "contain"}
          title={t("viewport.marqueeTitle")}
          onClick={() => {
            setMarqueeMode((current) => {
              const next: MarqueeMode = current === "intersect" ? "contain" : "intersect";
              report(t(next === "contain" ? "viewport.report.marqueeWhole" : "viewport.report.marqueeTouched"));
              return next;
            });
          }}
        >
          {t("viewport.marquee")}
        </button>
        <button
          type="button"
          className="lh-button lh-button--ghost lh-button--compact"
          aria-pressed={snapEnabled}
          title={t("viewport.snapTitle")}
          onClick={toggleMagneticSnap}
        >
          {t("viewport.snap")}
        </button>
        <button
          type="button"
          className="lh-button lh-button--ghost lh-button--compact"
          aria-pressed={pixelSnapEnabled}
          aria-keyshortcuts={bindingText("pixel-snap") ?? undefined}
          title={t("viewport.pixelSnapTitle", { shortcut: bindingText("pixel-snap") ? `${bindingText("pixel-snap")}; ` : "" })}
          onClick={togglePixelSnap}
        >
          {t("viewport.pixelSnap")}
          {bindingText("pixel-snap") ? <kbd className="lh-keycap" aria-hidden="true">{bindingText("pixel-snap")}</kbd> : null}
        </button>
        <button
          type="button"
          className="lh-button lh-button--ghost lh-button--compact"
          aria-pressed={rulers}
          title={t("viewport.rulersTitle")}
          onClick={() => setRulers((on) => !on)}
        >
          {t("viewport.rulers")}
        </button>
        <button type="button" className="lh-button lh-button--ghost lh-button--compact" aria-pressed={!helps.guidesHidden} title={t("viewport.guidesTitle")} onClick={toggleGuides}>
          {t("viewport.guides")}
        </button>
        <button
          type="button"
          className="lh-button lh-button--ghost lh-button--compact"
          aria-pressed={!helps.gridsHidden}
          aria-keyshortcuts={bindingText("toggle-grids") ?? undefined}
          title={titleWithBinding(t("viewport.gridsTitle"), bindingText("toggle-grids"))}
          onClick={toggleGrids}
        >
          {t("viewport.grids")}
          {bindingText("toggle-grids") ? <kbd className="lh-keycap" aria-hidden="true">{bindingText("toggle-grids")}</kbd> : null}
        </button>
        <button type="button" className="lh-button lh-button--ghost lh-button--compact" aria-pressed={helps.pixelGrid} title={t("viewport.pixelGridTitle")} onClick={togglePixelGrid}>
          {t("viewport.pixelGrid")}
        </button>
        <button
          type="button"
          className="lh-button lh-button--ghost lh-button--compact"
          aria-pressed={outlineMode}
          aria-keyshortcuts={bindingText("outline") ?? undefined}
          title={titleWithBinding(t("viewport.outlineTitle"), bindingText("outline"))}
          onClick={toggleOutlineMode}
        >
          {t("viewport.outline")}
          {bindingText("outline") ? <kbd className="lh-keycap" aria-hidden="true">{bindingText("outline")}</kbd> : null}
        </button>
        <div className="lh-canvas-pixel-group" role="group" aria-label={t("viewport.pixelPreview")}>
          <span aria-hidden="true">{t("viewport.pixels")}</span>
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--compact"
            aria-pressed={pixelPreviewScale === "off"}
            aria-label={t("viewport.pixelPreviewOff")}
            onClick={() => selectPixelPreviewScale("off")}
          >
            {t("viewport.pixelsOff")}
          </button>
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--compact"
            aria-pressed={pixelPreviewScale === 1}
            aria-label={t("viewport.pixelPreview1")}
            onClick={() => selectPixelPreviewScale(1)}
          >
            1×
          </button>
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--compact"
            aria-pressed={pixelPreviewScale === 2}
            aria-label={t("viewport.pixelPreview2")}
            onClick={() => selectPixelPreviewScale(2)}
          >
            2×
          </button>
        </div>
        <span>{t("viewport.revision", { revision: document.manifest.revision })}</span>
      </div>
      <p id={selectionSummaryId} className="lh-sr-only" aria-live="polite" data-testid="canvas-selection-summary">
        {selectionSummary}
      </p>
      <p className="lh-sr-only" aria-live="polite" data-testid="canvas-measure-summary">
        {measureSummary ? t("viewport.measureSummary", { summary: measureSummary }) : ""}
      </p>
      {rendererError ? (
        <div className="lh-canvas-alert lh-canvas-alert--rich" role="alert" data-testid="renderer-failed">
          <p className="lh-canvas-alert-text">{t("viewport.rendererFailed")}</p>
          <button type="button" className="lh-button lh-button--primary" onClick={() => setRendererAttempt((n) => n + 1)}>
            {t("viewport.rendererRetry")}
          </button>
          <TechnicalDetails className="lh-canvas-alert-detail" text={rendererError} />
        </div>
      ) : null}
      {sceneError ? (
        <div className="lh-canvas-alert lh-canvas-alert--rich" role="alert" data-testid="scene-failed">
          <p className="lh-canvas-alert-text">{t("viewport.sceneFailed")}</p>
          <TechnicalDetails className="lh-canvas-alert-detail" text={sceneError} />
        </div>
      ) : null}
      {surface.ok && surface.warnings.length > 0 ? (
        <ul className="lh-canvas-diagnostics">
          {surface.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}
      <div className="lh-canvas-meta">
        <p id={statusId} className="lh-canvas-status" role="status">{status}</p>
        <details className="lh-canvas-help">
          <summary>{t("viewport.helpSummary")}</summary>
          <p className="lh-canvas-note">
            {t("viewport.note")}
          </p>
        </details>
        {activeScene ? <CanvasNotes page={page} diagnostics={activeScene.diagnostics} nodes={activeScene.nodes} onShow={showLayer} /> : null}
        {renderer && activeScene ? <p className="lh-sr-only">{t("viewport.rendererReady")}</p> : null}
      </div>
      {shapeConvert.dialog}
    </div>
  );
};

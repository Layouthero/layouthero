import "./canvas.css";

export { CanvasViewport, type CanvasViewportProps } from "./CanvasViewport.tsx";
export { InlineTextEditor, type InlineTextEditorProps } from "./InlineTextEditor.tsx";
export { LayerTree, type LayerTreeProps } from "./LayerTree.tsx";
export { InspectorPanel, type InspectorPanelProps } from "./InspectorPanel.tsx";
export {
  MultiSelectionInspector,
  type MultiSelectionInspectorProps,
} from "./MultiSelectionInspector.tsx";
export { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
export {
  createFrameCommand,
  nextFrameName,
  createRectCommand,
  nextRectName,
  createEllipseCommand,
  nextEllipseName,
  createTextCommand,
  nextTextName,
  createNodeCommand,
  type FrameCommand,
  type NodeCommand,
} from "./frameCommand.ts";
export {
  collectVisibleLayoutGrids,
  type FrameGridOverlay,
  computeFrameColumnTracks,
  nextLayoutGridId,
  validateLayoutGridForFrame,
  type ColumnTrack,
} from "./layoutGrid.ts";
export { collectGuideLines, type GuideLine } from "./guideLines.ts";
export {
  collectVisibleBaselineGrids,
  computeFrameBaselinePositions,
  evaluateBaselineFontStatus,
  isRegisteredRendererFont,
  validateBaselineGridForFrame,
  type BaselineFontStatus,
  type FrameBaselineGridOverlay,
  type FrameBaselineLine,
} from "./baselineGrid.ts";
export {
  updateNodeCommand,
  updateNodesGeometryCommand,
  geometryFieldBlockReason,
  supportsInspectorGeometry,
  MULTI_GEOMETRY_FIELDS,
  setLayoutCommand,
  setStyleCommand,
  moveNodeOrderCommand,
  deleteNodeCommand,
  type MultiGeometryField,
  type NodeCommandResult,
} from "./nodeCommand.ts";
export {
  boundsForIds,
  boundsForPage,
  describeSelectionBlock,
  marqueeSelectable,
  rectsIntersect,
  selectionBlock,
  toggleSelection,
  topmostSelectable,
  worldToLocalRect,
  type MarqueeMode,
  type SelectBlock,
  type SelectBlockReason,
  type SelectHit,
} from "./selection.ts";
export {
  DEFAULT_DUPLICATE_OFFSET,
  duplicateSelectionCommand,
  inferDuplicateOffset,
  rememberDuplicate,
  type DuplicateCommandResult,
  type DuplicateMemory,
  type DuplicateOffset,
} from "./duplicate.ts";
export {
  planRename,
  renameLayersCommand,
  renderRenamePattern,
  validateRenameOptions,
  type RenameCommandResult,
  type RenameEntry,
  type RenameOptions,
  type RenamePlan,
  type RenameScope,
} from "./rename.ts";
export {
  countMatches,
  findReplaceCommand,
  planFindReplace,
  replaceMatches,
  type BlockedMatch,
  type FindField,
  type FindMatch,
  type FindOptions,
  type FindReplaceCommandResult,
  type FindReplacePlan,
  type FindScope,
} from "./findReplace.ts";
export {
  buildOutlineSceneNodes,
  collectOutlineShapes,
  isPointNearOutlineStroke,
  pickOutlineStrokeHit,
  type OutlineShape,
} from "./outline.ts";
export {
  deepHitStack,
  enterGroupHit,
  exitSelectionToParent,
  nextDeepHit,
  selectionAncestry,
  type DeepHit,
} from "./deepSelect.ts";
export { minimapModel, type MinimapModel } from "./minimap.ts";
export { Minimap, type MinimapProps } from "./Minimap.tsx";
export { BatchRenameDialog, type BatchRenameDialogProps } from "./BatchRenameDialog.tsx";
export { FindReplaceDialog, type FindReplaceDialogProps } from "./FindReplaceDialog.tsx";
export {
  collectSnapTargets,
  snapMoveRect,
  snapPoint,
  snapResizeRect,
  DEFAULT_SNAP_THRESHOLD_PX,
  type SnapBox,
  type SnapGuide,
  type SnapHandle,
  type SnapOptions,
  type SnapResult,
} from "./snap.ts";
export {
  clampCamera,
  clampZoom,
  centerCameraOn,
  fitBounds,
  isCameraClamped,
  normalizeRect,
  panBy,
  panCameraByWorld,
  screenToWorld,
  worldToScreen,
  zoomAtPoint,
  MIN_ZOOM,
  MAX_ZOOM,
  MAX_CAMERA_COORDINATE,
} from "./camera.ts";
export { surfaceForPage, MAX_RENDER_SURFACE, type SurfaceSize } from "./surface.ts";
export {
  MAX_PIXEL_GRID_LINES_PER_AXIS,
  PIXEL_GRID_MIN_ZOOM,
  buildPixelPreviewDocument,
  computePixelGridLines,
  extractRgbaSlice,
  isPixelPreviewSceneValid,
  normalizeSceneBoxesFromRaster,
  targetRasterSize,
  type PixelGridLine,
  type PixelPreviewScale,
  type PixelPreviewSceneKey,
} from "./pixelPreview.ts";
export {
  assertWasmBytes,
  loadCanvasRenderer,
  openCanvasRenderer,
  wasmMissingDiagnostic,
  WASM_ASSET_PATH,
} from "./wasmArtifact.ts";
export type { Camera, CanvasBatch, CanvasTool, Rect, SceneBox } from "./types.ts";

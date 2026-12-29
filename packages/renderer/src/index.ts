export {
  GEOMETRY_TOLERANCE_CSS_PX,
  openRustRenderer,
  type FrameOptions,
  type MotionProjection,
  type NodeFieldChange,
  type PatchRequest,
  type NodeHitShape,
  type ProjectedNode,
  type RendererCharRange,
  type RendererDiagnostic,
  type RendererFrameScene,
  type RendererScene,
  type RendererGrid,
  type RenderRegion,
  type RustRenderer,
  type RustRendererOptions,
} from "./session.ts";
export {
  instantiateRustWasmHost,
  type AssetRegistration,
  type MotionRect,
  type FrameDirtyRect,
  type FrameStats,
  type RustFramePayload,
  type RustHitResult,
  type RustBidiLevels,
  type RustFallbackFonts,
  type RustWasmHost,
  type RustWasmPayload,
} from "./wasmHost.ts";
export * from "./precision.ts";
export type * from "./vector.ts";
export { cjkAsset, keepCjkFont, keepEmojiFont, keepFontFile, keptCjkFont, keptEmojiFont, keptFontFile, onFontKept } from "./projectFontFiles.ts";
export * from "./precisionBoolean.ts";
export {
  PROFILE_STAGES,
  profileRendererOperation,
  type ProfileOptions,
  type ProfileRequest,
  type ProfileStage,
  type ProfileSummary,
  type StageSample,
  type StageStats,
} from "./profile.ts";
export {
  DEFAULT_GEOMETRY_CACHE_MAX_ENTRIES,
  GeometryCache,
  localGeometryCacheKey,
  type GeometryCacheStats,
  type LocalTessellatedGeometry,
  type TransformedGeometryResult,
} from "./geometryCache.ts";
export { RenderDevice, type DeviceMode, type DeviceSnapshot, type LossAttempt, type LossResult } from "./deviceRecovery.ts";
export {
  PATCHABLE_FIELDS,
  RendererSync,
  diffDocuments,
  type DocumentDiff,
  type PatchableField,
  type RendererSyncOptions,
  type SyncContext,
  type SyncReason,
  type SyncResult,
} from "./sync.ts";
export {
  ImageDecodeQueue,
  probeImageSize,
  readPngSize,
  targetForView,
  type DecodeRequest,
  type DecodeStats,
  type DecodeWork,
  type DecodedBitmap,
  type ImageSize,
  type ReleasableBitmap,
} from "./imageDecode.ts";
export { layersLeftOut, reportedLayer, type LeftOutLayer } from "./leftOut.ts";

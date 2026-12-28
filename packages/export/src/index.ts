// Public API for @layouthero/export — M4-02 HTML/CSS and React exporters.
export type {
  ExportFormat,
  ExportTarget,
  ExportOptions,
  ExportDiagnostic,
  ExportResult,
  ExportContext,
  RasterFillRef,
} from "./types";
export {
  isSupportedKind,
  isSupportedLayout,
  SUPPORTED_NODE_KINDS,
  SUPPORTED_LAYOUT_KINDS,
} from "./types";
export {
  cssClassName,
  exportHtml,
  exportReact,
  exportNodeCss,
  exportedPageSize,
  exportBaseCss,
  reactRootComponentNames,
} from "./html";
export { exportFittedWebsite, fittedScreens, type FittedScreen, type FittedWebsite, type ScreenVariant } from "./byWidth";
export { exportTailwind, TAILWIND_VERSION } from "./tailwind";
export { photoMarks, withoutPhotoData, type PhotoMarks } from "./photoBytes";
export { isSvg } from "./svgBytes";
export { ASSET_KEY, assetFileName, assetRefsIn, assetsLeftOut, withAssetFileNames } from "./assetNames";
export { exportFaces, exportProjectFonts, fontFilePath, fontNotice, FONT_LICENSE } from "./fontFaces";
export { cjkFontsOf } from "./cjkFonts";
export { CJK_STYLE, cjkFontFamily, cjkFontPath } from "./cjkCss";
export { subsetEmojiFont } from "./emojiSubset";
export { subsetCjkFont } from "./cjkSubset";
export { emojiTextOf } from "./emojiCss";
export type { NodeCssExport, NodeCssLine } from "./html";
export {
  exportReactProject,
  REACT_PROJECT_DEPENDENCIES,
  REACT_PROJECT_DEV_DEPENDENCIES,
} from "./reactProject";
export type { ReactProjectFile, ReactProjectResult } from "./reactProject";
export type {
  PreviewSessionOptions,
  PreviewMessageEvent,
  PreviewMessageResult,
  PreviewIframeAttributes,
  PreviewSession,
} from "./previewIsolation";
export {
  PREVIEW_SANDBOX,
  PREVIEW_BRIDGE,
  PREVIEW_CSP,
  createPreviewSession,
} from "./previewIsolation";
export type { AngularGradientExport, AngularRasterTarget } from "./surface";
export { ANGULAR_GRADIENT_FORMATS, angularGradientExport, angularRasterKey, angularRasterTargets, imageFillUrl } from "./surface";
export { expandInstances, inStoredIds, pageLayerOf, type ExpandedDocument } from "./expandInstances";
export { cutTextOptions, cutTextsOf, type CutEngine } from "./cutTexts";
export { ICON_NOTICE_PATH, iconNotice } from "./iconNotice";
export { exportTokenFiles, type TokenFile } from "./tokenFiles";
export {
  drawBands,
  drawRgba,
  encodePng,
  layoutOnly,
  layoutSide,
  MAX_PICTURE_PIXELS,
  MAX_PICTURE_SIDE,
  pictureFits,
  TILE_SIDE,
  tiledPng,
  type TiledInput,
  withoutViewportFill,
} from "./tiles";
export { crc32 } from "./crc32";
export { picturePrivacy, type PicturePrivacy } from "./picturePrivacy";
export { pngPixels, type PngPixels } from "./pngPixels";
export { drawPicture, layOnBackground, pictureFile, picturePng, withheldFromPictures, type Picture, type PictureFailure, type PictureFile, type PictureLoss } from "./picture";
export { buildExportAreaDerivedDocument, drawArea, planArea, type AreaPlan } from "./areaPicture";
export { scaledDocument } from "./scaleDocument";
export { drawnInk, shadowGrownRect, type InkBox } from "./shadowBounds";

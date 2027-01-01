// Public API for @layouthero/export — M4-02 HTML/CSS and React exporters.
export type {
  ExportFormat,
  ExportTarget,
  ExportOptions,
  ExportDiagnostic,
  ExportResult,
  ExportContext,
  RasterFillRef,
  PreparedSite,
  ExportBinaryFile,
  PageHeadMeta,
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
  htmlParts,
  exportedPageSize,
  exportBaseCss,
  reactRootComponentNames,
} from "./html";
export { exportFittedWebsite, fittedScreens, type FittedScreen, type FittedWebsite, type ScreenVariant } from "./byWidth";
export { exportTailwind, TAILWIND_VERSION } from "./tailwind";
export { gifToEmbed, photoMarks, withoutPhotoData, type PhotoMarks } from "./photoBytes";
export { elementChoice, pageOutline, planElements, type ElementChoice, type OutlineEntry } from "./elements";
export { accessibilityChoice, type AccessibilityChoice } from "./readingChoice";
export { guessedLanguage } from "./pages";
export { isSvg } from "./svgBytes";
export { ASSET_KEY, animatedPictureNames, assetFileName, assetRefsIn, assetsLeftOut, stillFileName, withAssetFileNames, imageType } from "./assetNames";
export { exportFaces, exportProjectFonts, fontFilePath, fontNotice, FONT_LICENSE } from "./fontFaces";
export { cjkFontsOf } from "./cjkFonts";
export { CJK_STYLE, cjkFontFamily, cjkFontPath } from "./cjkCss";
export { subsetEmojiFont } from "./emojiSubset";
export { subsetCjkFont } from "./cjkSubset";
export { emojiTextOf } from "./emojiCss";
export type { HtmlParts, NodeCssExport, NodeCssLine } from "./html";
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
export { buildSiteLinks } from "./siteLinks";
export {
  SITE_SHARING_NOTE,
  SITE_ICON_PATH,
  SITE_SITEMAP_PATH,
  SITE_ROBOTS_PATH,
  MAX_SITE_ICON_BYTES,
  MAX_SOCIAL_PICTURE_BYTES,
  documentSetsSiteSearch,
  escapeXml,
  pageHead,
  prepareSite,
  REACT_SITE_NO_HEAD_MESSAGE,
  siteDocumentFiles,
  unpreparedSiteNotes,
  type PageHead,
  type PrepareSiteInput,
  type SiteDocumentPage,
} from "./siteSharing";
export { expandInstances, inStoredIds, pageLayerOf, type ExpandedDocument } from "./expandInstances";
export { cutTextOptions, cutTextsOf, type CutEngine } from "./cutTexts";
export { checkSite, siteFindingFingerprint, splitDismissed, SITE_CHECK_RULES, type SiteCheckLevel, type SiteCheckOptions, type SiteCheckRule, type SiteFinding } from "./siteChecks";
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
export { pictureHoldsLinks, picturePrivacy, type PicturePrivacy } from "./picturePrivacy";
export { pngPixels, type PngPixels } from "./pngPixels";
export { drawPicture, layOnBackground, pictureFile, picturePng, pictureProblem, withheldFromPictures, type ImageProblem, type Picture, type PictureFailure, type PictureFile, type PictureInput, type PictureLoss } from "./picture";
export { checkExport, exportAll, exportCountProblem, type ExportAllInput, type ExportAllResult, type ExportLimits, type MadeEntry } from "./exportAll";
export { assetExtensions, listAssets, planHandOver, ICON_ROWS, ICON_SIDE, type AssetItem, type AssetKind, type AssetMark, type Audience, type HandOverChoice, type HandOverFile, type ListChoice } from "./assetPlan";
export { checkHandOver, handOver, handOverManifest, MANIFEST_PATH, type HandOverInput, type HandOverResult, type MadeFile, type MissingFile } from "./assetHandOver";
export { assertSafeZipPath, readZip, writeZip, type ZipEntry } from "./zip";
export { buildExportAreaDerivedDocument, drawArea, planArea, type AreaPlan } from "./areaPicture";
export { scaledDocument } from "./scaleDocument";
export { drawnInk, shadowGrownRect, type InkBox } from "./shadowBounds";

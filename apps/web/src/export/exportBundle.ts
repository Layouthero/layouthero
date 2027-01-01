// Local export bundle for the Deliver route: HTML/CSS, TSX, handoff report and .lhproj archive.
// All generation is local; nothing is uploaded and the document is never mutated.
import { unexpectedErrorText } from "../i18n/commandErrors.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { documentInUse, gifInfo, withoutPrivateLayers, EMOJI_FONT, EMOJI_FONT_FILE, type BundledFace, type Document, type LeftOutLayer, fontVerticalMetrics, type CjkFont } from "@layouthero/core";
import { packProject } from "./packProject.ts";
import { registerPageFiles } from "./pageFiles.ts";
import { animatedPictureNames, angularRasterTargets, assetFileName, assetRefsIn, assetsLeftOut, cjkFontPath, cjkFontsOf, documentSetsSiteSearch, emojiTextOf, prepareSite, stillFileName, subsetCjkFont, subsetEmojiFont, exportFaces, exportFittedWebsite, exportProjectFonts, exportHtml, exportNodeCss, exportReact, exportReactProject, exportTailwind, FONT_LICENSE, fontFilePath, fontNotice, ICON_NOTICE_PATH, imageFillUrl, withAssetFileNames, type ExportOptions, type FittedScreen, type NodeCssExport, type PreparedSite, cutTextOptions, withoutPhotoData } from "@layouthero/export";
import { gifStillPng } from "./gifStill.ts";
import { keptCjkFont, keptEmojiFont, type RustRenderer } from "@layouthero/renderer";
import { ensureCjkFont, ensureEmojiFont } from "../canvas/emojiFont.ts";
import { collectAuditOptions } from "../canvas/auditInputs.ts";
import { rasterizeAngularFills, type AngularRasterResult } from "./angularRaster.ts";
// Use the browser-safe handoff report module; the package root also exports Node-only Git helpers.
import {
  generateHandoffReport,
  handoffFileName,
  serializeHandoffDeterministic,
} from "@layouthero/handoff/src/handoff.ts";
import type { HandoffReport } from "@layouthero/handoff/src/types.ts";
import type { QualityIssue } from "@layouthero/quality";
import type { ProjectStorageSession } from "../storage/index";
import { translateNow } from "../i18n/index.ts";
import { buildBundleManifest, serializeBundleManifest, type BundleManifest, type ManifestInputFile } from "./bundleManifest.ts";
import { projectFileName } from "./fileName.ts";
import { writeZip, type ZipEntry } from "./zip.ts";

export type ExportFileKind = "html" | "css" | "tsx" | "json" | "lhproj" | "png" | "jpg" | "xml" | "txt" | "zip";

export interface ExportFileEntry {
  path: string;
  kind: ExportFileKind;
  mimeType: string;
  size: number;
  text?: string;
  bytes?: Uint8Array;
  /** The project's page an HTML file shows. */
  pageName?: string;
  /** A whole that a person takes away, not one of its parts. */
  role?: ExportPackageRole;
  /** The name for a person when `path`, the name other files point at, is made of an id. */
  saveAs?: string;
  /** What the code view calls a file whose name is made of an id. The file keeps its name: its style sheet is imported by it. */
  label?: string;
}

export type ExportPackageRole = "web" | "web-fit" | "react" | "tailwind" | "project" | "handoff";

export interface ExportDiagnosticEntry {
  ruleId: string;
  severity: "error" | "warning" | "info";
  message: string;
  nodeId?: string;
  source: "export" | "handoff";
  /** The audit finding behind a `handoff` entry: its other layers and token are needed to say it in Polish. */
  issue?: QualityIssue;
}

export interface ExportBundle {
  documentTitle: string;
  revision: number;
  generatedAt: string;
  handoffStatus: HandoffReport["status"];
  assetCount: number;
  files: ExportFileEntry[];
  diagnostics: ExportDiagnosticEntry[];
  /** Hashed list of the website files; shown in Deliver, not packed into the website ZIP. */
  manifest: BundleManifest;
  /** CSS rule per layer id, from the same exporter call as the stylesheet in `files`. */
  nodeCss: Record<string, NodeCssExport>;
  /** Screens drawn in several widths, with a page of their own that shows the frame that fits; empty when there are none. */
  fitted: { screens: FittedScreen[]; pages: Array<{ path: string; screen: string; html: string }> };
  /** Images and fonts by the address the exported page uses for them. */
  images: PageImage[];
  /** Whether private and confidential layers were included; by default they are left out. */
  includesPrivate: boolean;
  /** The outermost private and confidential layers of the project, listed also when they are included. */
  leftOut: LeftOutLayer[];
}

/** A file the exported page loads. */
export interface PageImage {
  path: string;
  mimeType: string;
  bytes: Uint8Array;
}

export type BuildExportBundleResult =
  | { ok: true; value: ExportBundle }
  | { ok: false; error: string; /** Developer text for a closed technical disclosure. */ detail?: string };

function kindForPath(filePath: string): ExportFileKind {
  if (filePath.endsWith(".html")) return "html";
  if (filePath.endsWith(".css")) return "css";
  if (filePath.endsWith(".tsx")) return "tsx";
  if (filePath.endsWith(".lhproj")) return "lhproj";
  if (filePath.endsWith(".png")) return "png";
  if (filePath.endsWith(".jpg") || filePath.endsWith(".jpeg")) return "jpg";
  if (filePath.endsWith(".xml")) return "xml";
  if (filePath.endsWith(".txt")) return "txt";
  if (filePath.endsWith(".zip")) return "zip";
  return "json";
}

function mimeForKind(kind: ExportFileKind): string {
  switch (kind) {
    case "html":
      return "text/html;charset=utf-8";
    case "css":
      return "text/css;charset=utf-8";
    case "tsx":
      return "text/tsx;charset=utf-8";
    case "json":
      return "application/json;charset=utf-8";
    case "lhproj":
      return "application/octet-stream";
    case "png":
      return "image/png";
    case "jpg":
      return "image/jpeg";
    case "xml":
      return "application/xml;charset=utf-8";
    case "txt":
      return "text/plain;charset=utf-8";
    case "zip":
      return "application/zip";
  }
}

async function rasterizeAngular(
  document: Document,
  loadRenderer: (() => Promise<RustRenderer>) | undefined,
): Promise<AngularRasterResult> {
  const empty: AngularRasterResult = { files: [], refs: {}, failed: [] };
  const targets = angularRasterTargets(document);
  if (targets.length === 0 || !loadRenderer) return empty;
  let renderer: RustRenderer | null = null;
  try {
    renderer = await loadRenderer();
    return await rasterizeAngularFills(document, renderer);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return { ...empty, failed: targets.map((t) => ({ nodeId: t.nodeId, fillId: t.fillId, reason })) };
  } finally {
    renderer?.dispose();
  }
}

/** The emoji font cut to the signs of the design; null when it cannot be read, and a finding says so. */
async function cutEmojiFont(text: string): Promise<Uint8Array | null> {
  if (!(await ensureEmojiFont())) return null;
  try {
    return subsetEmojiFont(keptEmojiFont()!, text);
  } catch {
    return null;
  }
}

/** A Japanese or Korean font cut to the letters of the design; null when it cannot be read or cut, and a finding says so. */
async function cutCjkFont(font: CjkFont, letters: string): Promise<{ font: CjkFont; bytes: Uint8Array } | null> {
  if (!(await ensureCjkFont(font))) return null;
  try {
    return { font, bytes: subsetCjkFont(keptCjkFont(font)!, letters) };
  } catch {
    return null;
  }
}

/** An SVG in a frame drawn as a social picture: sharp at 1,200 px also in a frame of 300 px. */
const SOCIAL_SVG_SCALE = 4;

/** Whether the engine cuts each limited text, for the exporters; nothing without a renderer, or when it cannot lay the texts out. */
async function cutTextsFor(
  document: Document,
  loadRenderer: (() => Promise<RustRenderer>) | undefined,
): Promise<Pick<ExportOptions, "cutTexts" | "cutWindows" | "cutPlaces">> {
  if (!loadRenderer) return {};
  let renderer: RustRenderer | null = null;
  try {
    renderer = await loadRenderer();
    return cutTextOptions(document, renderer);
  } catch {
    return {};
  } finally {
    renderer?.dispose();
  }
}

/**
 * Build the Deliver file list from the current document.
 * An asset or archive failure is reported as an error so the caller can keep
 * the last successful bundle instead of showing a partial package.
 */
export async function buildExportBundle(
  document: Document,
  session: Partial<Pick<ProjectStorageSession, "listAssets" | "loadBrief">>,
  /** Opens the WASM renderer. Without it an angular gradient on a non-square box stays a conic-gradient (with a diagnostic). */
  loadRenderer?: () => Promise<RustRenderer>,
  /** Opens the engine whose layout the handoff report audits, as Review does. Without it the report audits authored geometry. */
  loadAuditRenderer: (() => Promise<RustRenderer>) | undefined = loadRenderer,
  /** Reads the font files by the id of their face. Without them the pages only name their fonts, and a finding says so. */
  loadFonts?: (faces: readonly BundledFace[]) => Promise<ReadonlyMap<string, Uint8Array>>,
  options: { includePrivate?: boolean } = {},
): Promise<BuildExportBundleResult> {
  try {
    const encoder = new TextEncoder();
    // Private and confidential layers leave the export unless a person asks for them; the .lhproj below stays whole.
    const reduced = withoutPrivateLayers(document);
    const exportDocument = options.includePrivate ? document : reduced.document;
    const leftOut = reduced.left;
    // Asset listing does not depend on the raster pass; start both together.
    const faces = loadFonts ? exportFaces(exportDocument) : [];
    const emojiText = loadFonts ? emojiTextOf(exportDocument) : "";
    const cjkUsed = loadFonts ? cjkFontsOf(exportDocument) : [];
    const [raster, fontFiles, emojiFile, assets, cjkCut, cut] = await Promise.all([
      rasterizeAngular(exportDocument, loadRenderer),
      loadFonts && faces.length > 0 ? loadFonts(faces).catch(() => null) : null,
      emojiText ? cutEmojiFont(emojiText) : null,
      typeof session.listAssets === "function" ? session.listAssets() : Promise.resolve(null),
      Promise.all(cjkUsed.map(({ font, letters }) => cutCjkFont(font, letters))),
      cutTextsFor(exportDocument, loadRenderer),
    ]);
    if (assets && !assets.ok) {
      return {
        ok: false,
        error: translateNow("exportBundle.err.nieUdaloSieOdczytacZasobow", { message: storageErrorMessage(assets.error) }),
        detail: assets.error.message,
      };
    }
    // Content-hash the engine-drawn images before any exporter sees their path.
    const hashedPaths = new Map<string, string>();
    for (const image of raster.files) {
      const hashed = `assets/${image.sha256}.png`;
      hashedPaths.set(image.path, hashed);
      image.path = hashed;
    }
    for (const ref of Object.values(raster.refs)) ref.path = hashedPaths.get(ref.path) ?? ref.path;
    const embedded = faces.filter((face) => fontFiles?.has(face.id));
    /** The fonts and their notice, as they lie beside the style sheet that loads them. */
    const fonts = embedded.map((face) => ({ path: fontFilePath(face), bytes: fontFiles!.get(face.id)!, mimeType: "font/ttf" }));
    // The files of project fonts are assets of the project: they need no engine.
    const own = exportProjectFonts(exportDocument).flatMap((font) => {
      const asset = assets?.value.assets.find((entry) => entry.sha256 === font.sha256);
      return asset ? [{ font, asset }] : [];
    });
    for (const { font, asset } of own) fonts.push({ path: fontFilePath(font), bytes: new Uint8Array(asset.bytes), mimeType: asset.mimeType });
    /** The licence each font file travels with: of a project font, what was stated. */
    const fontLicenses = new Map(own.map((entry) => [fontFilePath(entry.font), entry.font.license]));
    const ownFonts = own.map((entry) => entry.font);
    const fontMetrics = Object.fromEntries(
      own.flatMap(({ font, asset }) => {
        const metrics = fontVerticalMetrics(new Uint8Array(asset.bytes));
        return metrics ? [[font.sha256, metrics] as const] : [];
      }),
    );
    if (emojiFile) {
      fonts.push({ path: `fonts/${EMOJI_FONT_FILE}`, bytes: emojiFile, mimeType: "font/ttf" });
      fontLicenses.set(`fonts/${EMOJI_FONT_FILE}`, EMOJI_FONT.license);
    }
    const asian = cjkCut.filter((file) => file !== null);
    for (const { font, bytes } of asian) {
      fonts.push({ path: cjkFontPath(font), bytes, mimeType: "font/otf" });
      fontLicenses.set(cjkFontPath(font), "OFL-1.1");
    }
    if (fonts.length > 0) {
      fonts.push({ path: "fonts/LICENSE.txt", bytes: encoder.encode(fontNotice(embedded, ownFonts, emojiFile !== null, asian.map((file) => file.font))), mimeType: "text/plain;charset=utf-8" });
    }
    const storedNames = new Map((assets?.value.assets ?? []).map((asset) => [asset.sha256, assetFileName(asset.sha256, asset.mimeType)]));
    const animatedHashes = new Set(exportDocument.animated_pictures ?? []);
    const animatedNames = animatedPictureNames(
      exportDocument,
      (hash) => {
        const asset = (assets?.value.assets ?? []).find((item) => item.sha256 === hash);
        return asset ? new Uint8Array(asset.bytes) : undefined;
      },
      (hash) => storedNames.get(hash),
    );
    // The first frame of every moving picture, as a PNG. A picture in the list keeps its GIF beside
    // its still; one not in the list is written as its still only, so its file takes the still's name.
    const stillBytes = new Map<string, Uint8Array>();
    // A first frame that cannot be drawn is no file: the picture leaves the list, so no rule asks for it.
    const unstilled = new Set<string>();
    for (const asset of assets?.value.assets ?? []) {
      if (asset.mimeType !== "image/gif") continue;
      const bytes = new Uint8Array(asset.bytes);
      if ((gifInfo(bytes)?.frames ?? 0) < 2) continue;
      const still = await gifStillPng(bytes);
      if (!still) {
        unstilled.add(asset.sha256);
        animatedNames.delete(storedNames.get(asset.sha256)!);
        continue;
      }
      stillBytes.set(asset.sha256, still);
      if (!animatedNames.has(storedNames.get(asset.sha256)!)) storedNames.set(asset.sha256, stillFileName(storedNames.get(asset.sha256)!));
    }
    let siteRenderer: RustRenderer | null = null;
    let preparedSite: PreparedSite | null = null;
    const listedAssets = (assets?.value.assets ?? []).map((asset) => ({ ...asset, bytes: new Uint8Array(asset.bytes) }));
    /** The pages whose social picture is a frame: only a frame needs the engine, with every file the page shows. */
    const drawnPages = new Set(document.manifest.pages.filter((page) => page.web?.image && "node_id" in page.web.image).map((page) => page.id.value));
    if (drawnPages.size > 0 && document.manifest.site?.url && loadRenderer) {
      try {
        siteRenderer = await loadRenderer();
      } catch {
        siteRenderer = null;
      }
    }
    try {
      preparedSite = await prepareSite({
        document,
        includePrivate: options.includePrivate === true,
        assets: Object.fromEntries(listedAssets.map((asset) => [asset.sha256, asset.bytes])),
        renderer: siteRenderer,
        ...(siteRenderer ? { imageProblem: await registerPageFiles(siteRenderer, document, drawnPages, listedAssets, SOCIAL_SVG_SCALE) } : {}),
      });
    } finally {
      siteRenderer?.dispose();
      siteRenderer = null;
    }
    const sitePrepared: PreparedSite = preparedSite;
    const base: Omit<ExportOptions, "format"> = {
      width: 1440,
      ...(documentSetsSiteSearch(document) ? { site: sitePrepared } : {}),
      includeTokens: true,
      includeComponents: true,
      prettyPrint: true,
      ...(animatedNames.size > 0 ? { animatedPictures: animatedNames } : {}),
      ...(Object.keys(raster.refs).length > 0 ? { rasterFills: raster.refs } : {}),
      ...cut,
      ...(embedded.length > 0 ? { fonts: embedded } : {}),
      ...(ownFonts.length > 0 ? { projectFonts: ownFonts, fontMetrics } : {}),
      ...(emojiFile ? { emojiFont: true } : {}),
      ...(asian.length > 0 ? { cjkFonts: asian.map((file) => file.font) } : {}),
    };
    const source = withAssetFileNames(exportDocument, storedNames);
    const html = exportHtml(source, { ...base, format: "html" });
    const react = exportReact(source, { ...base, format: "react" });
    // The same inputs as Review: known assets and, when there is a renderer, the engine's layout.
    const assetHashes = assets?.value.assets.map((asset) => asset.sha256);
    const handoff = generateHandoffReport(exportDocument, {
      qualityOptions: loadAuditRenderer ? await collectAuditOptions(exportDocument, assetHashes, loadAuditRenderer) : { assetHashes },
      privateLayersLeftOut: options.includePrivate ? undefined : leftOut.length,
    });
    const handoffText = serializeHandoffDeterministic(handoff);
    const reactProject = exportReactProject(source, base);
    const tailwind = exportTailwind(source, base);
    const nodeCss = Object.fromEntries(exportNodeCss(source, { ...base, format: "html" }));

    // D21: the project brief travels in the archive as its own brief.json entry.
    const storedBrief = typeof session.loadBrief === "function" ? await session.loadBrief() : null;
    if (storedBrief && !storedBrief.ok) {
      return {
        ok: false,
        error: translateNow("exportBundle.err.nieUdaloSieOdczytacBriefu", { message: storageErrorMessage(storedBrief.error) }),
        detail: storedBrief.error.message,
      };
    }
    const loadedAssets = assets?.value.assets ?? [];
    // An image that only left-out layers name is in no zip, manifest or count; images nobody uses stay as they are.
    const hidden = assetsLeftOut(document, exportDocument);
    // Font files lie under fonts/; the .lhproj alone keeps them with the other assets.
    // The packages are made to be published: a photo leaves its place, camera and comments behind. The .lhproj keeps the file as it is.
    const unread = new Set<string>();
    const pictures = loadedAssets
      .filter((asset) => !asset.mimeType.startsWith("font/") && !hidden.has(asset.sha256))
      .map((asset) => {
        if (stillBytes.has(asset.sha256) && !animatedHashes.has(asset.sha256)) return { ...asset, bytes: stillBytes.get(asset.sha256)!, mimeType: "image/png" };
        const clean = withoutPhotoData(new Uint8Array(asset.bytes));
        if (!clean && /^image\/(png|jpeg|gif|svg\+xml)$/.test(asset.mimeType)) unread.add(asset.sha256);
        return clean ? { ...asset, bytes: clean } : asset;
      });
    const packed = await packProject(document, loadedAssets, storedBrief?.ok ? storedBrief.value?.brief : undefined);
    if (!packed.ok) {
      return {
        ok: false,
        error: translateNow("exportBundle.err.nieUdaloSieSpakowacArchiwum", { errors: translateNow("exportBundle.err.unknown") }),
        detail: packed.detail,
      };
    }
    const archiveBytes = packed.bytes;

    const safeTitle = projectFileName(document.manifest.title);
    // Files whose name is made of an id: with several pages the only one is the React file, which holds them all.
    const { pages } = document.manifest;
    const plainName = projectFileName(pages.length === 1 ? pages[0]!.name : document.manifest.title);
    const files: ExportFileEntry[] = [];
    // The license of the icons is one file, listed with the fonts' below and not as a page of the export.
    const icons = html.files.filter((file) => file.path === ICON_NOTICE_PATH);
    for (const file of [...html.files, ...react.files].filter((entry) => entry.path !== ICON_NOTICE_PATH)) {
      const kind = kindForPath(file.path);
      files.push({
        path: file.path,
        kind,
        mimeType: mimeForKind(kind),
        size: encoder.encode(file.content).byteLength,
        text: file.content,
        ...(kind === "html" ? { pageName: document.manifest.pages[files.filter((other) => other.kind === "html").length]?.name.trim() } : {}),
        ...(file.path.startsWith("Document-") ? { label: `${plainName}${file.path.slice(file.path.lastIndexOf("."))}` } : {}),
      });
    }
    // The icon and social pictures, written by the website; binary files the deliver view can save.
    if (documentSetsSiteSearch(document)) {
      for (const file of sitePrepared.files) {
        files.push({ path: file.path, kind: kindForPath(file.path), mimeType: file.mimeType, size: file.bytes.byteLength, bytes: file.bytes });
      }
    }
    // Angular gradients drawn by the engine: the CSS above points at these files.
    for (const image of raster.files) {
      files.push({ path: image.path, kind: "png", mimeType: mimeForKind("png"), size: image.bytes.byteLength, bytes: image.bytes });
    }
    files.push({
      path: handoffFileName(document.manifest.document_id, document.manifest.revision),
      kind: "json",
      mimeType: mimeForKind("json"),
      size: encoder.encode(handoffText).byteLength,
      text: handoffText,
      role: "handoff",
      saveAs: `${safeTitle}-handoff-rev${document.manifest.revision}.json`,
    });
    files.push({
      path: `${safeTitle}.lhproj`,
      kind: "lhproj",
      mimeType: mimeForKind("lhproj"),
      size: archiveBytes.byteLength,
      bytes: archiveBytes,
      role: "project",
    });

    // Web bundle: what the HTML export writes, the images it names, fonts and licences. The report, the React file with
    // its style sheet and the hashed list stay downloads of their own.
    const bundleInputs: ManifestInputFile[] = [];
    const site = new Set([...html.files, ...raster.files].map((file) => file.path));
    const named = (path: string): boolean => html.files.some((file) => file.content.includes(path));
    for (const file of files) {
      if (!site.has(file.path) || file.path === ICON_NOTICE_PATH) continue;
      bundleInputs.push({ path: file.path, bytes: file.bytes ?? encoder.encode(file.text ?? ""), mimeType: file.mimeType });
    }
    for (const asset of pictures) {
      if (!named(`assets/${storedNames.get(asset.sha256)!}`)) continue;
      bundleInputs.push({
        path: `assets/${storedNames.get(asset.sha256)!}`,
        bytes: asset.bytes,
        mimeType: asset.mimeType,
        ...(asset.license ? { license: asset.license } : {}),
        ...(asset.source ? { source: asset.source } : {}),
      });
    }
    for (const [hash, bytes] of stillBytes) {
      if (!animatedHashes.has(hash) || hidden.has(hash) || !named(`assets/${stillFileName(storedNames.get(hash)!)}`)) continue;
      bundleInputs.push({ path: `assets/${stillFileName(storedNames.get(hash)!)}`, bytes, mimeType: "image/png" });
    }
    for (const font of fonts) bundleInputs.push({ ...font, license: fontLicenses.get(font.path) ?? FONT_LICENSE });
    for (const file of icons) bundleInputs.push({ path: file.path, bytes: encoder.encode(file.content), mimeType: "text/plain;charset=utf-8" });
    if (documentSetsSiteSearch(document)) {
      for (const file of sitePrepared.files) bundleInputs.push({ path: file.path, bytes: file.bytes, mimeType: file.mimeType });
    }
    const preparedPaths = new Set(sitePrepared.files.map((file) => file.path));
    for (const file of html.siteFiles ?? []) {
      if (!preparedPaths.has(file.path)) bundleInputs.push({ path: file.path, bytes: file.bytes, mimeType: file.mimeType });
    }
    const bundleManifest = buildBundleManifest(
      { documentId: document.manifest.document_id.value, revision: document.manifest.revision, title: document.manifest.title },
      bundleInputs,
    );
    const manifestText = serializeBundleManifest(bundleManifest);
    const byPath = new Map(bundleInputs.map((input) => [input.path, input.bytes]));
    const webEntries: ZipEntry[] = bundleManifest.files.map((entry) => ({ path: entry.path, bytes: byPath.get(entry.path)! }));
    webEntries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const webZip = writeZip(webEntries);

    /** A project with the images it shows, under the folder its pages are served from, and its fonts beside the style sheet. */
    const zipProject = (project: ReadonlyArray<{ path: string; content: string; bytes?: Uint8Array }>, root: string, styles = root, extraSiteFiles?: ReadonlyArray<{ path: string; bytes: Uint8Array }>): Uint8Array => {
      const entries: ZipEntry[] = project.map((file) => ({ path: file.path, bytes: file.bytes ?? encoder.encode(file.content) }));
      for (const file of extraSiteFiles ?? []) entries.push({ path: `${root}${file.path}`, bytes: file.bytes });
      for (const font of fonts) entries.push({ path: `${styles}${font.path}`, bytes: font.bytes });
      for (const image of raster.files) entries.push({ path: `${root}${image.path}`, bytes: image.bytes });
      for (const asset of pictures) {
        const path = `assets/${storedNames.get(asset.sha256)!}`;
        if (project.some((file) => file.content.includes(path))) entries.push({ path: `${root}${path}`, bytes: asset.bytes });
      }
      for (const [hash, bytes] of stillBytes) {
        if (!animatedHashes.has(hash)) continue;
        const path = `assets/${stillFileName(storedNames.get(hash)!)}`;
        if (project.some((file) => file.content.includes(path))) entries.push({ path: `${root}${path}`, bytes });
      }
      return writeZip(entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)));
    };
    // Vite serves `public/` from the page's own folder.
    const projectZip = zipProject(reactProject.files, "public/", "src/", reactProject.siteFiles);
    const tailwindZip = zipProject(tailwind.files, "", "", tailwind.siteFiles);
    // A choice beside the plain website, never in place of it: the files above do not change with it.
    const fitted = exportFittedWebsite(source, { ...base, format: "html" });
    const fittedZip = fitted ? zipProject(fitted.files, "") : null;

    files.push({ path: "manifest.json", kind: "json", mimeType: mimeForKind("json"), size: encoder.encode(manifestText).byteLength, text: manifestText });
    files.push({ path: `${safeTitle}-web-bundle.zip`, kind: "zip", mimeType: mimeForKind("zip"), size: webZip.byteLength, bytes: webZip, role: "web" });
    if (fittedZip) {
      files.push({ path: `${safeTitle}-web-by-width.zip`, kind: "zip", mimeType: mimeForKind("zip"), size: fittedZip.byteLength, bytes: fittedZip, role: "web-fit" });
    }
    files.push({ path: `${safeTitle}-react-project.zip`, kind: "zip", mimeType: mimeForKind("zip"), size: projectZip.byteLength, bytes: projectZip, role: "react" });
    files.push({ path: `${safeTitle}-tailwind.zip`, kind: "zip", mimeType: mimeForKind("zip"), size: tailwindZip.byteLength, bytes: tailwindZip, role: "tailwind" });

    const diagnostics: ExportDiagnosticEntry[] = [];
    const seen = new Set<string>();
    const addDiagnostic = (entry: ExportDiagnosticEntry) => {
      const key = `${entry.source}:${entry.ruleId}:${entry.nodeId ?? ""}:${entry.message}`;
      if (seen.has(key)) return;
      seen.add(key);
      diagnostics.push(entry);
    };
    // The exporters cannot see the zips. Only an image that no zip has is reported: once per layer that uses it.
    const reported = [...html.diagnostics, ...react.diagnostics].filter((entry) => entry.ruleId === "ASSET_NOT_EMBEDDED").map((entry) => entry.message);
    const layers = [...exportDocument.manifest.pages, ...documentInUse(exportDocument).components].flatMap((owner) => owner.nodes);
    for (const node of assets ? layers : []) {
      for (const ref of assetRefsIn(node)) {
        if (!unread.has(ref)) continue;
        addDiagnostic({
          ruleId: "ASSET_PHOTO_DATA",
          severity: "warning",
          message: `The image file ${ref} of layer ${node.id.value} cannot be read to its end, so the packages have it as it is. It may say where and with what it was taken.`,
          nodeId: node.id.value,
          source: "export",
        });
      }
      for (const ref of assetRefsIn(node)) {
        if (!unstilled.has(ref)) continue;
        addDiagnostic({
          ruleId: "ASSET_STILL_MISSING",
          severity: "warning",
          message: `The first frame of the image file ${ref} of layer ${node.id.value} cannot be drawn, so ${animatedHashes.has(ref) ? "it keeps playing for people who ask for less motion" : "the packages have the moving picture as it is"}.`,
          nodeId: node.id.value,
          source: "export",
        });
      }
      for (const ref of assetRefsIn(node)) {
        if (storedNames.has(ref) || !reported.some((message) => message.startsWith(`Asset ${ref} is`))) continue;
        addDiagnostic({
          ruleId: "ASSET_NOT_EMBEDDED",
          severity: "error",
          message: `The image file ${ref} of layer ${node.id.value} is not in this project, so the packages show nothing in its place. Open the layer in Design, choose the image again and generate the export again.`,
          nodeId: node.id.value,
          source: "export",
        });
      }
    }
    // A frame of one width whose layouts per width are in the website for different widths has lost nothing.
    const inWebsite = (fitted?.diagnostics ?? []).filter((entry) => entry.ruleId === "WIDTH_RANGES_IN_WEBSITE");
    const kept = new Set(inWebsite.map((entry) => entry.nodeId?.value));
    for (const diagnostic of [...html.diagnostics, ...react.diagnostics, ...reactProject.diagnostics, ...tailwind.diagnostics, ...inWebsite]) {
      if (diagnostic.ruleId === "WIDTH_OVERRIDES_ROOT_NOT_FILL" && kept.has(diagnostic.nodeId?.value)) continue;
      // How Tailwind writes a value is in the zip's MAPPING.md; the list shows only what is lost.
      if (diagnostic.ruleId.startsWith("TAILWIND_") && diagnostic.severity === "info") continue;
      if (diagnostic.ruleId === "ASSET_NOT_EMBEDDED" && assets) continue;
      addDiagnostic({
        ruleId: diagnostic.ruleId,
        severity: diagnostic.severity,
        message: diagnostic.message,
        nodeId: diagnostic.nodeId?.value,
        source: "export",
      });
    }
    for (const failed of raster.failed) {
      addDiagnostic({
        ruleId: "SURFACE_GRADIENT_ANGULAR_RASTER_FAILED",
        severity: "warning",
        message: `The angular gradient fill ${failed.fillId} on ${failed.nodeId} could not be drawn as an image (${failed.reason}); the export writes a conic-gradient, which shifts the stop angles on a non-square box.`,
        nodeId: failed.nodeId,
        source: "export",
      });
    }
    for (const finding of handoff.findings) {
      if (finding.source !== "quality") continue;
      addDiagnostic({
        ruleId: finding.ruleId,
        severity: finding.severity,
        message: finding.message,
        nodeId: finding.nodeId?.value,
        source: "handoff",
        issue: handoff.qualityReport.issues.find(
          (issue) => issue.ruleId === finding.ruleId && issue.message === finding.message && issue.nodeId?.value === finding.nodeId?.value,
        ),
      });
    }

    return {
      ok: true,
      value: {
        documentTitle: document.manifest.title,
        revision: document.manifest.revision,
        generatedAt: handoff.generatedAt,
        // The state of the files is what the list beside it says, not what one report knows of fonts and widths.
        handoffStatus: diagnostics.some((entry) => entry.severity === "error") ? "blocked" : diagnostics.some((entry) => entry.severity === "warning") ? "partial" : "complete",
        assetCount: pictures.length,
        files,
        diagnostics,
        manifest: bundleManifest,
        nodeCss,
        fitted: {
          screens: fitted?.screens ?? [],
          pages: (fitted?.files ?? []).filter((file) => file.path.endsWith(".html")).map((file) => ({ path: file.path, screen: file.screen, html: file.content })),
        },
        images: [
          ...raster.files.map((image) => ({ path: image.path, mimeType: mimeForKind("png"), bytes: image.bytes })),
          ...pictures.map((asset) => ({ path: imageFillUrl(storedNames.get(asset.sha256)!), mimeType: asset.mimeType, bytes: asset.bytes })),
          ...fonts.filter((font) => font.mimeType.startsWith("font/")),
        ],
        includesPrivate: Boolean(options.includePrivate),
        leftOut,
      },
    };
  } catch (cause) {
    return {
      ok: false,
      error: translateNow("exportBundle.err.nieUdaloSieWygenerowacEksportu", { cause: unexpectedErrorText() }),
      detail: cause instanceof Error ? cause.message : String(cause),
    };
  }
}

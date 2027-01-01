// Search and sharing fields written into exported websites (`site.search.1`).
// The head of every page, sitemap.xml, robots.txt, the site icon and the social pictures.
import { normalizedSiteUrl, withoutPrivateLayers, type Document, type Page } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { imageType } from "./assetNames";
import { pageFileSlugs } from "./pages";
import { withoutPhotoData } from "./photoBytes";
import { drawPicture, picturePng, withheldFromPictures, type ImageProblem } from "./picture";
import type { ExportDiagnostic, ExportBinaryFile, PageHeadMeta, PreparedSite } from "./types";

export const SITE_SHARING_NOTE = "SITE_SHARING_NOTE";
export const SITE_ICON_PATH = "icon.png";
export const SITE_SITEMAP_PATH = "sitemap.xml";
export const SITE_ROBOTS_PATH = "robots.txt";
export const MAX_SITE_ICON_BYTES = 1024 * 1024;
export const MAX_SOCIAL_PICTURE_BYTES = 5 * 1024 * 1024;

export interface PageHead {
  title: string;
  meta: PageHeadMeta;
}

/** The title and head tags of one page of an export. `slug` is the page's path (not a screen's). */
export function pageHead(document: Document, page: Page, slug: string, defaultTitle: string, prepared?: PreparedSite): PageHead {
  const web = page.web ?? {};
  const site = document.manifest.site ?? {};
  const webTitle = web.title?.trim() || undefined;
  const description = web.description?.trim() || undefined;
  const siteUrl = site.url !== undefined ? normalizedSiteUrl(site.url) : undefined;
  const home = document.manifest.pages[0]?.id.value === page.id.value;
  const canonical = siteUrl !== undefined ? (home ? siteUrl : `${siteUrl}/${slug}.html`) : undefined;
  const imagePath = prepared?.imagePaths[page.id.value];
  const ogImage = siteUrl !== undefined && imagePath !== undefined ? `${siteUrl}/${imagePath}` : undefined;
  const ogType = webTitle !== undefined || description !== undefined || canonical !== undefined || ogImage !== undefined ? "website" : undefined;
  const robotsNoindex = web.hidden === true || site.hidden === true ? (true as const) : undefined;
  const icon = prepared?.iconPath;
  const meta: PageHeadMeta = {
    ...(description !== undefined ? { description } : {}),
    ...(webTitle !== undefined ? { ogTitle: webTitle } : {}),
    ...(description !== undefined ? { ogDescription: description } : {}),
    ...(ogType !== undefined ? { ogType } : {}),
    ...(canonical !== undefined ? { ogUrl: canonical, canonical } : {}),
    ...(ogImage !== undefined ? { ogImage } : {}),
    ...(icon !== undefined ? { icon } : {}),
    ...(robotsNoindex !== undefined ? { robotsNoindex } : {}),
  };
  return { title: webTitle ?? defaultTitle, meta };
}

/** Empty prepared site for an export that has none. */
export const EMPTY_PREPARED_SITE: PreparedSite = { files: [], diagnostics: [], imagePaths: {} };

/** A note about a site or sharing field that could not be written. */
export function siteNote(message: string, severity: ExportDiagnostic["severity"] = "warning"): ExportDiagnostic {
  return { ruleId: SITE_SHARING_NOTE, severity, message };
}

/** Whether a document sets any search and sharing field. */
export function documentSetsSiteSearch(document: Document): boolean {
  const site = document.manifest.site;
  if (site && (site.url !== undefined || site.icon !== undefined || site.hidden === true)) return true;
  return document.manifest.pages.some((page) => {
    const web = page.web;
    return web !== undefined && (web.path !== undefined || web.title !== undefined || web.description !== undefined || web.image !== undefined || web.hidden === true);
  });
}

/** The binary files of a prepared site, for an ExportResult. */
export function siteFilesOf(prepared: PreparedSite): ExportBinaryFile[] {
  return [...prepared.files];
}

/** Escapes a value for XML text or an XML attribute. */
export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export interface SiteDocumentPage {
  id: string;
  slug: string;
  page: Page;
}

export interface SiteWrittenPageFile {
  path: string;
  pageName: string;
}

const utf8Encoder = new TextEncoder();

function customMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".xml")) return "application/xml;charset=utf-8";
  if (lower.endsWith(".json")) return "application/json;charset=utf-8";
  if (lower.endsWith(".css")) return "text/css;charset=utf-8";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html;charset=utf-8";
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript;charset=utf-8";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "text/plain;charset=utf-8";
}

/**
 * Custom site files (`site.files.1`), plus generated sitemap.xml and robots.txt (`site.search.1`).
 * A page file wins over a stored custom file of the same path; custom `robots.txt` or `sitemap.xml`
 * replaces the generated one even when no site address is set.
 */
export function siteDocumentFiles(
  document: Document,
  pages: readonly SiteDocumentPage[],
  writtenPageFiles?: readonly SiteWrittenPageFile[],
): { files: Array<{ path: string; content: string }>; customFiles: ExportBinaryFile[]; diagnostics: ExportDiagnostic[] } {
  const site = document.manifest.site;
  const files: Array<{ path: string; content: string }> = [];
  const customFiles: ExportBinaryFile[] = [];
  const diagnostics: ExportDiagnostic[] = [];

  const pageTaken = new Map<string, string>();
  const written = writtenPageFiles ?? pages.flatMap(({ slug, page }) => [
    { path: `${slug}.html`, pageName: page.name },
    { path: `${slug}.css`, pageName: page.name },
  ]);
  for (const entry of written) {
    const lower = entry.path.toLowerCase();
    if (!pageTaken.has(lower)) pageTaken.set(lower, entry.pageName);
  }

  let hasCustomRobots = false;
  let hasCustomSitemap = false;
  let hasDotPart = false;

  for (const entry of site?.files ?? []) {
    const lower = entry.path.toLowerCase();
    // `index.html/a.txt` needs a folder where the page has its file.
    const pageOwner = pageTaken.get(lower.split("/")[0]!);
    if (pageOwner !== undefined) {
      diagnostics.push(siteNote(`Site file "${entry.path}" is left out because page "${pageOwner}" uses that file name.`));
      continue;
    }
    customFiles.push({
      path: entry.path,
      bytes: utf8Encoder.encode(entry.text),
      mimeType: customMimeType(entry.path),
    });
    if (lower === SITE_ROBOTS_PATH) hasCustomRobots = true;
    if (lower === SITE_SITEMAP_PATH) hasCustomSitemap = true;
    if (entry.path.split("/").some((part) => part.startsWith("."))) hasDotPart = true;
  }

  if (hasCustomRobots) {
    diagnostics.push(siteNote("Your own robots.txt replaces the generated one.", "info"));
  }
  if (hasCustomSitemap) {
    diagnostics.push(siteNote("Your own sitemap.xml replaces the generated one.", "info"));
  }
  if (hasDotPart) {
    diagnostics.push(siteNote("Some computers hide files and folders whose name starts with a dot after unzipping. Check that they were uploaded.", "info"));
  }

  if (!site?.url) return { files, customFiles, diagnostics };
  const url = normalizedSiteUrl(site.url);
  const homeId = document.manifest.pages[0]?.id.value;
  const hiddenSite = site.hidden === true;
  if (!hasCustomSitemap) {
    const locs = pages
      .filter(({ page }) => !hiddenSite && page.web?.hidden !== true)
      .map(({ id, slug }) => (id === homeId ? url : `${url}/${slug}.html`));
    const sitemap = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...locs.map((loc) => `  <url><loc>${escapeXml(loc)}</loc></url>`),
      "</urlset>",
      "",
    ].join("\n");
    files.push({ path: SITE_SITEMAP_PATH, content: sitemap });
  }
  if (!hasCustomRobots) {
    const rest = url.slice("https://".length);
    if (!rest.includes("/")) {
      files.push({ path: SITE_ROBOTS_PATH, content: `User-agent: *\nAllow: /\nSitemap: ${url}/sitemap.xml\n` });
    } else {
      diagnostics.push(siteNote("robots.txt is not written: it is read only at the root of a domain, not in a folder.", "info"));
    }
  }
  return { files, customFiles, diagnostics };
}

export interface PrepareSiteInput {
  /** The whole document as stored: asset references are its stored hashes, and private layers are still in it. */
  document: Document;
  /** Whether private layers inside a drawn frame may be shown, as a person can ask of the whole export. */
  includePrivate?: boolean;
  /** The stored bytes of its images, by hash (or by the reference the document uses). */
  assets?: Readonly<Record<string, Uint8Array>>;
  /** The engine that draws a social picture that is a frame; without it a frame is not drawn. */
  renderer?: RustRenderer | null;
  imageProblem?: ImageProblem;
  signal?: AbortSignal;
}

/** Gives the renderer the stored images of the document and tells which ones it cannot draw. */
function siteImageProblem(renderer: RustRenderer, assets: Readonly<Record<string, Uint8Array>>): ImageProblem {
  const unreadable = new Set<string>();
  for (const [ref, bytes] of Object.entries(assets)) {
    if (renderer.registerAsset?.(ref, bytes).ok === false) unreadable.add(ref);
  }
  return (ref) => {
    if (!(ref in assets)) return "missing";
    if (!unreadable.has(ref)) return null;
    return imageType(assets[ref]!) === "image/svg+xml" ? "svg" : "unreadable";
  };
}

function socialExtension(type: string): "png" | "jpg" | null {
  if (type === "image/png") return "png";
  if (type === "image/jpeg") return "jpg";
  return null;
}

/**
 * Prepares the site icon and the social pictures of an export: stored files, and frames drawn 1,200 px wide
 * in their proportions. A picture that cannot be written leaves a note and no file, so no page points at
 * something missing.
 */
export async function prepareSite(input: PrepareSiteInput): Promise<PreparedSite> {
  const { document, assets = {}, renderer = null, signal } = input;
  const files: ExportBinaryFile[] = [];
  const diagnostics: ExportDiagnostic[] = [];
  const imagePaths: Record<string, string> = {};
  const url = document.manifest.site?.url ? normalizedSiteUrl(document.manifest.site.url) : undefined;
  const pageSlugs = pageFileSlugs(document);
  const taken = new Set<string>(["sitemap.xml", "robots.txt", "icon.png", ...(document.manifest.site?.files ?? []).map((file) => file.path.toLowerCase())]);
  const uniquePath = (base: string, extension: string): string => {
    let name = `${base}.${extension}`;
    for (let count = 2; taken.has(name.toLowerCase()); count += 1) name = `${base}-${count}.${extension}`;
    taken.add(name.toLowerCase());
    return name;
  };
  let iconPath: string | undefined;
  const icon = document.manifest.site?.icon;
  if (icon) {
    const bytes = assets[icon.asset_ref];
    if (!bytes) {
      diagnostics.push(siteNote("The site icon is missing from the project, so no icon is written."));
    } else if (imageType(bytes) !== "image/png") {
      diagnostics.push(siteNote("The site icon must be a PNG file, so the chosen icon is not written."));
    } else if (bytes.byteLength > MAX_SITE_ICON_BYTES) {
      diagnostics.push(siteNote("The site icon is larger than 1 MB, so it is not written."));
    } else {
      const clean = withoutPhotoData(bytes);
      if (clean) {
        iconPath = SITE_ICON_PATH;
        files.push({ path: SITE_ICON_PATH, bytes: clean, mimeType: "image/png" });
      } else {
        diagnostics.push(siteNote("The data written beside the pixels of the site icon cannot be taken out, so the icon is not written."));
      }
    }
  }
  const secret = withheldFromPictures(document, { includeHidden: true });
  // A frame is drawn as the website shows it: what is private in it stays out, with the room it takes.
  const drawn = input.includePrivate ? document : withoutPrivateLayers(document).document;
  for (const [index, page] of document.manifest.pages.entries()) {
    const image = page.web?.image;
    if (!image) continue;
    const base = index === 0 ? "og-image" : `og-${pageSlugs[index] ?? "index"}`;
    if (url === undefined) {
      diagnostics.push(siteNote(`Page "${page.name}" has a social picture, but the site has no address, so the picture and its og:image are not written.`));
      continue;
    }
    if ("asset_ref" in image) {
      const bytes = assets[image.asset_ref];
      if (!bytes) {
        diagnostics.push(siteNote(`The social picture of page "${page.name}" is missing from the project, so it is not written.`));
        continue;
      }
      const type = imageType(bytes);
      const extension = type === null ? null : socialExtension(type);
      if (type === null || extension === null) {
        diagnostics.push(siteNote(`The social picture of page "${page.name}" is not a PNG or JPEG file, so it is not written.`));
        continue;
      }
      if (bytes.byteLength > MAX_SOCIAL_PICTURE_BYTES) {
        diagnostics.push(siteNote(`The social picture of page "${page.name}" is larger than 5 MB, so it is not written.`));
        continue;
      }
      // Everybody who gets the link gets the file: a photo leaves its place, camera and comments behind.
      const clean = withoutPhotoData(bytes);
      if (!clean) {
        diagnostics.push(siteNote(`The data written beside the pixels of the social picture of page "${page.name}" cannot be taken out, so the picture is not written.`));
        continue;
      }
      const path = uniquePath(base, extension);
      files.push({ path, bytes: clean, mimeType: type });
      imagePaths[page.id.value] = path;
      continue;
    }
    const frameId = image.node_id.value;
    if (!page.nodes.some((node) => node.id.value === frameId)) {
      diagnostics.push(siteNote(`The frame chosen as the social picture of page "${page.name}" is not on the page, so no picture is written.`));
      continue;
    }
    if (secret.has(frameId)) {
      diagnostics.push(siteNote(`The frame chosen as the social picture of page "${page.name}" is private or inside a private layer, so it is never drawn into a website. No picture is written.`));
      continue;
    }
    if (!renderer || typeof renderer.projectFrame !== "function") {
      diagnostics.push(siteNote(`The social picture of page "${page.name}" is a frame, and drawing it needs the engine, which is not available here. No picture is written.`));
      continue;
    }
    try {
      signal?.throwIfAborted();
      const picture = await drawPicture({
        document: drawn,
        request: {
          page_id: page.id.value,
          source: { kind: "layers", layer_ids: [frameId] },
          format: "png",
          size: { by: "width", value: 1200 },
          quality: 90,
          lossless: false,
          background: "transparent",
          resampling: "smooth",
          outside: true,
          frame_fill: true,
          trim: false,
        },
        renderer,
        imageProblem: input.imageProblem ?? siteImageProblem(renderer, assets),
        ...(signal ? { signal } : {}),
      });
      if (!picture.ok) {
        if (picture.cancelled) throw new Error(picture.message);
        diagnostics.push(siteNote(`The frame chosen as the social picture of page "${page.name}" cannot be drawn (${picture.message}), so no picture is written.`));
        continue;
      }
      const bytes = await picturePng(picture);
      if (bytes.byteLength > MAX_SOCIAL_PICTURE_BYTES) {
        diagnostics.push(siteNote(`The social picture of page "${page.name}" is larger than 5 MB, so it is not written.`));
        continue;
      }
      const path = uniquePath(base, "png");
      files.push({ path, bytes, mimeType: "image/png" });
      imagePaths[page.id.value] = path;
    } catch (cause) {
      if (signal?.aborted) throw cause;
      const reason = cause instanceof Error ? cause.message : String(cause);
      diagnostics.push(siteNote(`The frame chosen as the social picture of page "${page.name}" cannot be drawn (${reason}), so no picture is written.`));
    }
  }
  return { files, diagnostics, ...(iconPath !== undefined ? { iconPath } : {}), imagePaths };
}

/** The single-page React export has no HTML head and says so in its export notes. */
export const REACT_SITE_NO_HEAD_MESSAGE =
  "The React export is one TSX file and has no page head, so the page title, description, social picture, site icon and search fields are not written. Use the HTML export, the website for different widths or the Tailwind export for them.";

/**
 * Notes for an export called without `prepareSite`: a configured icon or social picture is not written
 * by it, and the notes say so instead of losing the fields silently.
 */
export function unpreparedSiteNotes(document: Document): ExportDiagnostic[] {
  const notes: ExportDiagnostic[] = [];
  if (document.manifest.site?.icon) {
    notes.push(siteNote("The site icon is not written: this export did not prepare the site's files."));
  }
  for (const page of document.manifest.pages) {
    if (page.web?.image) {
      notes.push(siteNote(`The social picture of page "${page.name}" is not written: this export did not prepare the site's files.`));
    }
  }
  return notes;
}

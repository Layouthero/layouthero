// Search and sharing fields (`site.search.1`): `manifest.site` and `page.web`.
// One set of checks, run by `site-search-cases.json` in both cores. Mirrors `site_search.rs`.
// `format_version` stays 1; a document without these fields keeps its bytes.
import { charLength } from "./textRuns";
import type { Id } from "./index";
import { normalizeSiteFiles, siteFilesError, type SiteFile } from "./siteFiles";

export const SITE_SEARCH_FEATURE = "site.search.1";
export const MAX_SITE_URL_CHARS = 200;
export const MAX_WEB_PATH_CHARS = 60;
export const MAX_WEB_TITLE_CHARS = 120;
export const MAX_WEB_DESCRIPTION_CHARS = 320;

/** A picture a site field names by its stored file. */
export interface SiteAssetRef {
  asset_ref: string;
}

/** Search and sharing of the whole site (`site.search.1`), plus custom files (`site.files.1`). */
export interface SiteSettings {
  url?: string;
  icon?: SiteAssetRef;
  hidden?: true;
  files?: readonly SiteFile[];
}

/** The social picture of a page: a stored file, or a frame of the document. */
export type PageWebImage = SiteAssetRef | { node_id: Id };

/** Search and sharing of one page. */
export interface PageWeb {
  path?: string;
  title?: string;
  description?: string;
  image?: PageWebImage;
  hidden?: true;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hasForbidden = (text: string): boolean => /[\s\p{Cc}\p{Cs}\\]/u.test(text);

/** Why `url` is not a site address; null when it is. A trailing slash is stored away. */
export function siteUrlError(url: unknown, context = "url"): string | null {
  if (typeof url !== "string" || url.length === 0) return `${context} must be a non-empty string`;
  if (charLength(url) > MAX_SITE_URL_CHARS) return `${context} can have at most ${MAX_SITE_URL_CHARS} characters`;
  if (hasForbidden(url)) return `${context} cannot have spaces, controls or a backslash`;
  if (!url.startsWith("https://")) return `${context} must start with https://`;
  if (url.includes("?") || url.includes("#")) return `${context} cannot have a query or a hash`;
  const rest = url.slice("https://".length);
  const slash = rest.indexOf("/");
  const authority = slash < 0 ? rest : rest.slice(0, slash);
  if (authority.length === 0) return `${context} needs a host`;
  if (authority.includes("@")) return `${context} cannot have a user or password`;
  const colon = authority.indexOf(":");
  const host = colon < 0 ? authority : authority.slice(0, colon);
  if (colon >= 0) {
    const port = authority.slice(colon + 1);
    const portNumber = /^[0-9]+$/.test(port) ? Number(port) : Number.NaN;
    if (port.includes(":") || !Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) return `${context} has an invalid port`;
  }
  // Letters of any language: a browser turns them into its own form of the address.
  if (host.length === 0 || !/^(?:[A-Za-z0-9.\-]|(?![\u0000-\u007F\p{White_Space}\p{Cc}]).)+$/u.test(host)) return `${context} has an invalid host`;
  for (const part of host.split(".")) {
    if (part.length === 0 || part.startsWith("-") || part.endsWith("-")) return `${context} has an invalid host`;
  }
  const folder = (slash < 0 ? "" : rest.slice(slash + 1)).replace(/\/+$/, "");
  if (folder !== "") {
    for (const part of folder.split("/")) {
      if (part === "") return `${context} has an empty part in the folder`;
      if (part === "." || part === "..") return `${context} has a dot part in the folder`;
      if (/["<>^{|}`]/.test(part)) return `${context} has an invalid character in the folder`;
      for (let i = part.indexOf("%"); i >= 0; i = part.indexOf("%", i + 1)) {
        if (!/^[0-9A-Fa-f]{2}$/.test(part.slice(i + 1, i + 3))) return `${context} has an invalid percent escape`;
      }
    }
  }
  return null;
}

/** The address as stored: without slashes at the end. */
export function normalizedSiteUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

/** Why `value` is not a site record; null when it can be one. */
export function siteShapeError(value: unknown, context = "manifest.site"): string | null {
  if (!isRecord(value)) return `${context} must be an object`;
  for (const key of Object.keys(value)) {
    if (key !== "url" && key !== "icon" && key !== "hidden" && key !== "files") return `${context}.${key} is not a key of a site record`;
  }
  if (value.url !== undefined) {
    const err = siteUrlError(value.url, `${context}.url`);
    if (err) return err;
  }
  if (value.icon !== undefined) {
    const icon = value.icon;
    if (!isRecord(icon)) return `${context}.icon must be an object`;
    for (const key of Object.keys(icon)) {
      if (key !== "asset_ref") return `${context}.icon.${key} is not a key of an icon`;
    }
    if (typeof icon.asset_ref !== "string" || icon.asset_ref.length === 0) return `${context}.icon.asset_ref must be a non-empty string`;
  }
  if (value.hidden !== undefined && value.hidden !== true) return `${context}.hidden is only true`;
  if (value.files !== undefined) {
    const err = siteFilesError(value.files, `${context}.files`);
    if (err) return err;
  }
  return null;
}

/** The record as stored: keys in one order, `hidden` only when true; undefined when empty. */
export function normalizeSite(value: SiteSettings | null | undefined): SiteSettings | undefined {
  if (!value) return undefined;
  const out: SiteSettings = {};
  if (value.url !== undefined) out.url = normalizedSiteUrl(value.url);
  if (value.icon !== undefined) out.icon = { asset_ref: value.icon.asset_ref };
  if (value.hidden === true) out.hidden = true;
  const files = normalizeSiteFiles(value.files);
  if (files) out.files = files;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Why `value` is not a path shape; null when it is. Uniqueness and reserved names need the document. */
/** Without the white space at its ends, as the native core cuts it. */
const trimmed = (text: string): string => text.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");

export function webPathShapeError(value: unknown, context = "web.path"): string | null {
  if (typeof value !== "string" || value.length === 0) return `${context} must be a non-empty string`;
  if (charLength(value) > MAX_WEB_PATH_CHARS) return `${context} can have at most ${MAX_WEB_PATH_CHARS} characters`;
  if (!/^[A-Za-z0-9._-]+$/u.test(value)) return `${context} may hold only letters, digits, '.', '_' and '-'`;
  if (value === ".." || value.startsWith(".")) return `${context} cannot be '..' or start with '.'`;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu.test(value)) return `${context} is a Windows device name`;
  if (/\.html?$/iu.test(value)) return `${context} cannot end in .html or .htm: write the name without .html`;
  if (value.endsWith(".")) return `${context} cannot end in '.'`;
  return null;
}

/** Names the export writes itself, so a page path may not take them (case aside). */
export const RESERVED_WEB_PATHS: readonly string[] = [
  "assets", "fonts", "manifest", "styles", "tailwind", "tokens", "package", "vite.config", "tsconfig", "sitemap", "robots", "readme", "mapping",
];

/** Whether `path` is a name the export writes itself. `index` is decided by page order, not here. */
export function reservedWebPath(path: string): boolean {
  return RESERVED_WEB_PATHS.includes(path.toLowerCase());
}

/** Why `value` is not a page web record; null when it can be one. */
export function pageWebShapeError(value: unknown, context = "web"): string | null {
  if (!isRecord(value)) return `${context} must be an object`;
  for (const key of Object.keys(value)) {
    if (!["path", "title", "description", "image", "hidden"].includes(key)) return `${context}.${key} is not a key of a page web record`;
  }
  if (value.path !== undefined) {
    const err = webPathShapeError(value.path, `${context}.path`);
    if (err) return err;
  }
  if (value.title !== undefined) {
    if (typeof value.title !== "string") return `${context}.title must be a string of at most ${MAX_WEB_TITLE_CHARS} characters`;
    if (/[\u0000-\u001F\u007F-\u009F]/.test(value.title)) return `${context}.title cannot have control characters`;
    if (charLength(trimmed(value.title)) > MAX_WEB_TITLE_CHARS) return `${context}.title must be a string of at most ${MAX_WEB_TITLE_CHARS} characters`;
  }
  if (value.description !== undefined) {
    if (typeof value.description !== "string") return `${context}.description must be a string of at most ${MAX_WEB_DESCRIPTION_CHARS} characters`;
    if (/[\u0000-\u001F\u007F-\u009F]/.test(value.description)) return `${context}.description cannot have control characters`;
    if (charLength(trimmed(value.description)) > MAX_WEB_DESCRIPTION_CHARS) return `${context}.description must be a string of at most ${MAX_WEB_DESCRIPTION_CHARS} characters`;
  }
  if (value.image !== undefined) {
    const image = value.image;
    if (!isRecord(image)) return `${context}.image must be an object`;
    const keys = Object.keys(image);
    const hasAsset = typeof image.asset_ref === "string" && image.asset_ref.length > 0;
    const hasNode = (typeof image.node_id === "string" && image.node_id.length > 0) || (isRecord(image.node_id) && typeof image.node_id.value === "string" && image.node_id.value.length > 0);
    if (keys.length !== 1 || hasAsset === hasNode) return `${context}.image holds exactly one of asset_ref and node_id`;
    if (keys.some((key) => key !== "asset_ref" && key !== "node_id")) return `${context}.image holds an unknown key`;
  }
  if (value.hidden !== undefined && value.hidden !== true) return `${context}.hidden is only true`;
  return null;
}

/** The record as stored: keys in one order, `hidden` only when true; undefined when empty. */
export function normalizePageWeb(value: PageWeb | null | undefined): PageWeb | undefined {
  if (!value) return undefined;
  const out: PageWeb = {};
  if (value.path !== undefined) out.path = value.path;
  if (value.title !== undefined) { const title = trimmed(value.title); if (title !== "") out.title = title; }
  if (value.description !== undefined) { const description = trimmed(value.description); if (description !== "") out.description = description; }
  if (value.image !== undefined) {
    if ("asset_ref" in value.image) out.image = { asset_ref: value.image.asset_ref };
    else {
      const id = value.image.node_id as unknown;
      out.image = { node_id: typeof id === "string" ? { value: id } : (id as Id) };
    }
  }
  if (value.hidden === true) out.hidden = true;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** A typed `PageWeb` as a wire record: `node_id` as a plain string. */
export function wirePageWeb(web: PageWeb | undefined): Record<string, unknown> | undefined {
  const normalized = normalizePageWeb(web);
  if (!normalized) return undefined;
  return {
    ...(normalized.path !== undefined ? { path: normalized.path } : {}),
    ...(normalized.title !== undefined ? { title: normalized.title } : {}),
    ...(normalized.description !== undefined ? { description: normalized.description } : {}),
    ...(normalized.image ? { image: "asset_ref" in normalized.image ? { asset_ref: normalized.image.asset_ref } : { node_id: normalized.image.node_id.value } } : {}),
    ...(normalized.hidden === true ? { hidden: true as const } : {}),
  };
}

/** A wire page web record (`node_id` as a plain string) as a typed `PageWeb`; undefined when empty or not a record. */
export function readWirePageWeb(value: unknown): PageWeb | undefined {
  if (!isRecord(value) || pageWebShapeError(value, "web")) return undefined;
  const web = normalizePageWeb(value as PageWeb) as PageWeb | undefined;
  if (web?.image && "node_id" in web.image && typeof (web.image as { node_id: unknown }).node_id === "string") {
    web.image = { node_id: { value: (web.image as unknown as { node_id: string }).node_id } };
  }
  return web;
}

/** A wire site record as a typed `SiteSettings`; undefined when empty or not a record. */
export function readWireSite(value: unknown): SiteSettings | undefined {
  if (!isRecord(value) || siteShapeError(value, "manifest.site")) return undefined;
  return normalizeSite(value as SiteSettings);
}

/** Whether a raw document needs the feature: a stored site record, or a stored page web record. */
export function documentUsesSiteSearch(document: unknown): boolean {
  if (!isRecord(document) || !isRecord(document.manifest)) return false;
  const site = isRecord(document.manifest.site) ? document.manifest.site : null;
  if (site && (site.url !== undefined || site.icon !== undefined || site.hidden === true)) return true;
  return Array.isArray(document.manifest.pages) && document.manifest.pages.some((page) => isRecord(page) && isRecord(page.web) && Object.keys(page.web).length > 0);
}

// The file names of a website, one per page: `index` for the first, the slug of the name for
// the others, `-2`, `-3` for repeats. Moved here from packages/export so the command that
// writes paths on first setting an address uses the same names the export writes.
const LETTERS: Record<string, string> = { ł: "l", đ: "d", ø: "o", ß: "ss", æ: "ae", œ: "oe", ı: "i", þ: "th", ð: "d" };
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** Plain lower-case letters, digits and dashes; empty when the text has none of them. */
export function slugOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[łđøßæœıþð]/g, (letter) => LETTERS[letter]!)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-+|-+$/g, "");
}

/** The name of the n-th file: the slug of its title, or `kind-n` when the title has no letters for one. */
export function fileSlug(text: string, kind: string, n: number): string {
  const name = slugOf(text);
  return name === "" ? `${kind}-${n}` : RESERVED.test(name) ? `${kind}-${name}` : name;
}

/** A page as the path assignment reads it: its id, its name, and a path a person already set. */
export interface PagePathSource {
  id: string;
  name: string;
  web?: { path?: string };
}

/**
 * The path of every page, in page order. The paths that are set are taken first, without regard
 * to case; the others get the slug of their name, or `index` for the first page, made free with
 * `-2`, `-3` for repeats. A name that gives a reserved name, or `index` on a later page, gets a
 * `-page` suffix. Used by the command that writes paths on first setting an address; the export
 * takes the same names later.
 */
export function assignPagePaths(pages: readonly PagePathSource[]): string[] {
  const taken = new Set(pages.flatMap((page) => (page.web?.path !== undefined ? [page.web.path.toLowerCase()] : [])));
  return pages.map((page, index) => {
    if (page.web?.path !== undefined) return page.web.path;
    let base = index === 0 ? "index" : fileSlug(page.name, "page", index + 1);
    if (index !== 0 && (reservedWebPath(base) || base.toLowerCase() === "index")) base = `${base}-page`;
    let slug = base;
    for (let n = 2; taken.has(slug.toLowerCase()); n += 1) slug = `${base}-${n}`;
    taken.add(slug.toLowerCase());
    return slug;
  });
}

/** Why a set of assigned paths cannot stand, in the same words `SetPageWeb` uses; null when they can. */
export function pagePathsError(paths: readonly string[], pages: readonly PagePathSource[]): string | null {
  for (let index = 0; index < paths.length; index += 1) {
    const path = paths[index]!;
    const err = webPathShapeError(path, "web.path");
    if (err) return err;
    if (reservedWebPath(path)) return `web.path '${path}' is a name the export writes itself`;
    if (path.toLowerCase() === "index" && index !== 0) return "web.path 'index' belongs to the first page";
    const clash = paths.slice(0, index).findIndex((earlier) => earlier.toLowerCase() === path.toLowerCase());
    if (clash >= 0) return `web.path '${path}' is already used by page ${pages[clash]!.name}`;
  }
  if (paths[0] !== undefined && paths[0]!.toLowerCase() !== "index") return `web.path '${paths[0]}' is not 'index': the first page must use 'index'`;
  return null;
}

/**
 * When the first page changes and paths are stored, the new first page gets `index` and the page
 * that had it gets its default name, made free as in `assignPagePaths`. Without stored paths
 * nothing changes. Returns the ids of the pages whose path changed.
 */
export function fixHomePagePath(pages: Array<{ id: { value: string }; name: string; web?: PageWeb }>, previousFirstId: string | undefined): string[] {
  const first = pages[0];
  if (!first || previousFirstId === undefined || previousFirstId === first.id.value) return [];
  if (!pages.some((page) => page.web?.path !== undefined)) return [];
  const changed: string[] = [];
  const oldFirst = pages.find((page) => page.id.value === previousFirstId);
  if (oldFirst && oldFirst.web?.path?.toLowerCase() === "index") {
    const taken = new Set(pages.filter((page) => page !== oldFirst).map((page) => (page === first ? "index" : page.web?.path ?? "").toLowerCase()).filter(Boolean));
    let base = fileSlug(oldFirst.name, "page", pages.indexOf(oldFirst) + 1);
    if (reservedWebPath(base) || base.toLowerCase() === "index") base = `${base}-page`;
    let slug = base;
    for (let n = 2; taken.has(slug.toLowerCase()); n += 1) slug = `${base}-${n}`;
    oldFirst.web = normalizePageWeb({ ...(oldFirst.web ?? {}), path: slug });
    changed.push(oldFirst.id.value);
  }
  if (first.web?.path?.toLowerCase() !== "index") {
    first.web = normalizePageWeb({ ...(first.web ?? {}), path: "index" });
    changed.push(first.id.value);
  }
  return changed;
}

/** The path of every page as the export writes it, in page order, with no paths set yet. */
export function defaultPagePaths(pages: readonly { name: string }[]): string[] {
  return assignPagePaths(pages.map((page, index) => ({ id: String(index + 1), name: page.name })));
}

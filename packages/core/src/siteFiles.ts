// Custom files written beside exported pages (`site.files.1`): `manifest.site.files`.
// One set of checks, run by `site-files-cases.json` in both cores. Mirrors `site_files.rs`.
// `format_version` stays 1; a document without these fields keeps its bytes.
import { charLength } from "./textRuns";
import { RESERVED_WEB_PATHS } from "./siteSearch";

export const SITE_FILES_FEATURE = "site.files.1";
export const MAX_SITE_FILES = 20;
export const MAX_SITE_FILE_PATH_CHARS = 200;
export const MAX_SITE_FILE_PARTS = 4;
export const MAX_SITE_FILE_BYTES = 256 * 1024;
export const MAX_SITE_FILES_TOTAL_BYTES = 1024 * 1024;

/** One text file written beside exported website pages (`site.files.1`). */
export interface SiteFile {
  path: string;
  text: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const encoder = new TextEncoder();

/** UTF-8 byte size of a text string. */
export function siteFileByteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

/** Strips a leading UTF-8 byte order mark (`U+FEFF`) when present. */
export function withoutLeadingBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

/** Extensions for reserved root stems in `RESERVED_WEB_PATHS`. `sitemap.xml` and `robots.txt` are allowed and replace the generated ones. */
const RESERVED_STEM_EXTENSIONS: Record<string, readonly string[]> = {
  manifest: ["json"],
  styles: ["css"],
  tailwind: ["css"],
  tokens: ["css", "ts", "json"],
  package: ["json"],
  "vite.config": ["ts", "js", "mts", "mjs"],
  tsconfig: ["json"],
  readme: ["md"],
  mapping: ["md"],
};

let reservedFoldersCache: Set<string> | null = null;
let reservedFilesCache: Set<string> | null = null;

function reservedSets(): { folders: Set<string>; files: Set<string> } {
  if (!reservedFoldersCache || !reservedFilesCache) {
    reservedFoldersCache = new Set<string>([
      ...RESERVED_WEB_PATHS.filter((stem) => stem === "assets" || stem === "fonts"),
      "icons",
    ]);
    reservedFilesCache = new Set<string>([
      "icon.png",
      ...RESERVED_WEB_PATHS.flatMap((stem) =>
        (RESERVED_STEM_EXTENSIONS[stem] ?? []).map((ext) => `${stem}.${ext}`),
      ),
    ]);
  }
  return { folders: reservedFoldersCache, files: reservedFilesCache };
}

/** Whether `path` (case-insensitive) collides with a fixed file or folder written by the website exporters. */
export function reservedSiteFilePath(path: string): boolean {
  const { folders, files } = reservedSets();
  const lower = path.toLowerCase();
  const first = lower.split("/")[0] ?? "";
  if (folders.has(first) || files.has(first)) return true;
  // Your own robots.txt or sitemap.xml may stand there, but not as a folder.
  return first !== lower && (first === "robots.txt" || first === "sitemap.xml");
}

/** Two paths that need one name as a file and as a folder (`a` and `a/b.txt`), the file first; null when there are none. */
export function siteFileFolderClash(paths: readonly string[]): [string, string] | null {
  const files = new Map(paths.map((path) => [path.toLowerCase(), path]));
  for (const path of paths) {
    const lower = path.toLowerCase();
    for (let at = lower.indexOf("/"); at >= 0; at = lower.indexOf("/", at + 1)) {
      const file = files.get(lower.slice(0, at));
      if (file !== undefined) return [file, path];
    }
  }
  return null;
}

/** What is said about `siteFileFolderClash`. */
export function siteFileFolderError(paths: readonly string[], context: string): string | null {
  const clash = siteFileFolderClash(paths);
  return clash && `${context} paths '${clash[0]}' and '${clash[1]}' need one name as a file and as a folder`;
}

const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu;
const ALLOWED_PART_CHARS = /^[A-Za-z0-9._-]+$/u;

/** Why `value` is not a valid custom site file path; null when it is. Page-file collisions need the document. */
export function siteFilePathError(value: unknown, context = "site.files.path"): string | null {
  if (typeof value !== "string" || value.length === 0) return `${context} must be a non-empty string`;
  if (charLength(value) > MAX_SITE_FILE_PATH_CHARS) return `${context} can have at most ${MAX_SITE_FILE_PATH_CHARS} characters`;
  if (value.startsWith("/") || value.endsWith("/")) return `${context} cannot start or end with '/'`;
  const parts = value.split("/");
  if (parts.some((part) => part === "")) return `${context} cannot have an empty part`;
  if (parts.length > MAX_SITE_FILE_PARTS) return `${context} can have at most ${MAX_SITE_FILE_PARTS} parts`;
  for (const part of parts) {
    if (!ALLOWED_PART_CHARS.test(part)) return `${context} may hold only letters, digits, '.', '_' and '-'`;
    if (part === "." || part === "..") return `${context} cannot have a '.' or '..' part`;
    if (part.endsWith(".")) return `${context} cannot have a part ending in '.'`;
    const dot = part.indexOf(".");
    const base = dot < 0 ? part : part.slice(0, dot);
    if (WINDOWS_DEVICE_NAME.test(base)) return `${context} has a Windows device name`;
  }
  if (reservedSiteFilePath(value)) return `${context} '${value}' is a name the export writes itself`;
  return null;
}

const FORBIDDEN_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
const LONE_SURROGATE = /(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/;

/** Why `value` is not valid custom site file text; null when it is. */
export function siteFileTextError(value: unknown, context = "site.files.text"): string | null {
  if (typeof value !== "string") return `${context} must be a string`;
  if (LONE_SURROGATE.test(value)) return `${context} cannot have lone surrogates`;
  if (FORBIDDEN_CONTROLS.test(value)) return `${context} cannot have NUL or control characters`;
  const clean = withoutLeadingBom(value);
  if (siteFileByteLength(clean) > MAX_SITE_FILE_BYTES) return `${context} can have at most ${MAX_SITE_FILE_BYTES} bytes`;
  return null;
}

/** Why `value` is not a valid `manifest.site.files` array; null when it can be one. */
export function siteFilesError(value: unknown, context = "manifest.site.files"): string | null {
  if (!Array.isArray(value)) return `${context} must be an array`;
  if (value.length > MAX_SITE_FILES) return `${context} can have at most ${MAX_SITE_FILES} files`;
  const seen = new Set<string>();
  let totalBytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    const itemContext = `${context}[${index}]`;
    if (!isRecord(item)) return `${itemContext} must be an object`;
    for (const key of Object.keys(item)) {
      if (key !== "path" && key !== "text") return `${itemContext}.${key} is not a key of a site file`;
    }
    const pathErr = siteFilePathError(item.path, `${itemContext}.path`);
    if (pathErr) return pathErr;
    const path = item.path as string;
    const lower = path.toLowerCase();
    if (seen.has(lower)) return `${context} has duplicate path '${path}'`;
    seen.add(lower);
    const textErr = siteFileTextError(item.text, `${itemContext}.text`);
    if (textErr) return textErr;
    totalBytes += siteFileByteLength(withoutLeadingBom(item.text as string));
    if (totalBytes > MAX_SITE_FILES_TOTAL_BYTES) {
      return `${context} can have at most ${MAX_SITE_FILES_TOTAL_BYTES} bytes in total`;
    }
  }
  return siteFileFolderError(value.map((item) => (item as SiteFile).path), context);
}

/** Site files in canonical sorted path order (case-insensitive); BOM stripped; undefined when empty. */
export function normalizeSiteFiles(files: readonly SiteFile[] | null | undefined): SiteFile[] | undefined {
  if (!files || files.length === 0) return undefined;
  return [...files]
    .map((file) => ({ path: file.path, text: withoutLeadingBom(file.text) }))
    .sort((a, b) => {
      const la = a.path.toLowerCase();
      const lb = b.path.toLowerCase();
      return la < lb ? -1 : la > lb ? 1 : 0;
    });
}

/** Whether a raw document stores any custom site files (`site.files.1`). */
export function documentUsesSiteFiles(document: unknown): boolean {
  if (!isRecord(document) || !isRecord(document.manifest) || !isRecord(document.manifest.site)) return false;
  return Array.isArray(document.manifest.site.files) && document.manifest.site.files.length > 0;
}

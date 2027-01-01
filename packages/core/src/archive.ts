// .lhproj archive pack/unpack — M2-02 / RS07 / RS08 / RS09.
// Portable archive: manifest.json + document.json + assets/<sha256>.
// Path traversal (.., absolute paths, symlink-like names) is rejected.
// SHA-256 integrity is verified before commit.
// The manifest carries the archive version, document/tokens/dependencies
// summaries and content-addressed assets so incomplete packages are rejected.
// Older packages are migrated on copies (RS08). Newer packages are refused
// before deserialization with a preserve-original update notice (RS09).
// D21: an optional brief.json entry carries the project brief, listed in the
// manifest (`brief`: schema, sha256, byte_size) and gated by required feature
// "brief.1". Archives without it stay valid; an unknown brief schema is kept
// as parsed JSON for the caller to preserve or report, never dropped here.

import { itemTokenIds } from "./surfaceTokens";
import { lookValueUses } from "./instanceValues";
import type {
  ArchiveBriefSummary,
  AssetEntry,
  AssetManifest,
  ExportArchiveOptions,
  ImportArchive,
} from "./types";
import { LHPROJ_ARCHIVE_VERSION } from "./types";
import { sha256Hex } from "./hash";
import { BRIEF_STATE_EXCEPTIONS_FEATURE, briefUsesStateExceptions } from "./brief";
import {
  computeRequiredFeatures,
  createNewerFormatNotice,
  CURRENT_ARCHIVE_VERSION,
  CURRENT_DOCUMENT_FORMAT_VERSION,
  inspectRawDocumentForNewerFormat,
  listUnsupportedFeatures,
  normalizeLegacyV0DocumentRaw,
  readRequiredFeatures,
  type ArchiveMigrationOptions,
  type NewerFormatNotice,
} from "./migrations";
import {
  ARCHIVE_LIMITS,
  ARCHIVE_PARSE_BUDGET_MS,
  budgetExceeded,
  normalizeEntryName,
  type ArchiveLimits,
  type ParserBudget,
} from "./parserLimits";

export interface ArchiveParseOptions {
  limits?: Partial<ArchiveLimits>;
  budget?: ParserBudget;
}

function resolveLimits(options?: ArchiveParseOptions): ArchiveLimits {
  return { ...ARCHIVE_LIMITS, ...options?.limits };
}

const MANIFEST_ENTRY = "manifest.json";
const DOCUMENT_ENTRY = "document.json";
const BRIEF_ENTRY = "brief.json";
const ASSETS_PREFIX = "assets/";

export interface ArchiveEntry {
  name: string;
  data: Uint8Array;
}

export interface ArchiveResult {
  ok: boolean;
  archive?: ImportArchive;
  entries?: ArchiveEntry[];
  bytes?: Uint8Array;
  errors: string[];
  /** Newer format refusal details (RS09). Original bytes are not changed. */
  newerFormat?: NewerFormatNotice;
  /** Migration/verification steps that actually ran (RS08). */
  migrations?: string[];
  /** True when an older archive/document was migrated to the current version. */
  migrated?: boolean;
}

export interface ArchiveDecodeResult {
  ok: boolean;
  entries: ArchiveEntry[];
  errors: string[];
}

// Reject path traversal: .., absolute paths, symlink-like names.
function isUnsafeEntryName(name: string): boolean {
  if (name.startsWith("/")) return true;
  if (name.includes("..") || name.includes("\\") || name.includes("\0") || name.includes(":")) return true;
  if (name.startsWith("~")) return true;
  const parts = name.split("/");
  for (const part of parts) {
    if (part === ".." || part === "." || part === "") return true;
  }
  return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readIdValue(value: unknown): string {
  if (isPlainObject(value) && typeof value.value === "string") return value.value;
  return "";
}

function collectNodeDependencies(
  raw: unknown,
  dependencies: { assets: Set<string>; components: Set<string>; tokens: Set<string> },
): void {
  if (!isPlainObject(raw)) return;
  if (typeof raw.asset_ref === "string" && raw.asset_ref.length > 0) {
    dependencies.assets.add(raw.asset_ref);
  }
  const componentRef = readIdValue(raw.component_ref);
  if (componentRef) dependencies.components.add(componentRef);
  if (isPlainObject(raw.token_bindings)) {
    for (const value of Object.values(raw.token_bindings)) {
      const tokenRef = readIdValue(value);
      if (tokenRef) dependencies.tokens.add(tokenRef);
    }
  }
  for (const id of itemTokenIds(raw.surface)) dependencies.tokens.add(id);
  // Only the look keys of 0.3.6: a file without them gives the same dependencies as before.
  if (isPlainObject(raw.overrides)) {
    const uses = lookValueUses(raw.overrides);
    for (const id of uses.tokens) dependencies.tokens.add(id);
    for (const id of uses.assets) dependencies.assets.add(id);
  }
  if (Array.isArray(raw.children)) {
    for (const child of raw.children) collectNodeDependencies(child, dependencies);
  }
}

function readDocumentStructure(document: unknown): {
  formatVersion: number;
  documentId: string;
  projectId: string;
  title: string;
  revision: number;
  tokens: unknown[];
  dependencies: { assets: string[]; components: string[]; tokens: string[] };
} {
  const doc = isPlainObject(document) ? document : {};
  const manifest = isPlainObject(doc.manifest) ? doc.manifest : {};
  const tokens = Array.isArray(doc.tokens) ? doc.tokens : [];
  const dependencies = {
    assets: new Set<string>(),
    components: new Set<string>(),
    tokens: new Set<string>(),
  };

  for (const token of tokens) {
    if (!isPlainObject(token)) continue;
    const tokenId = readIdValue(token.id);
    if (tokenId) dependencies.tokens.add(tokenId);
    const aliasId = readIdValue(token.alias);
    if (aliasId) dependencies.tokens.add(aliasId);
  }

  const components = Array.isArray(doc.components) ? doc.components : [];
  for (const component of components) {
    if (!isPlainObject(component)) continue;
    const componentId = readIdValue(component.id);
    if (componentId) dependencies.components.add(componentId);
    if (Array.isArray(component.nodes)) {
      for (const node of component.nodes) collectNodeDependencies(node, dependencies);
    }
  }

  // The site icon and a page's social picture are stored files too (`site.search.1`):
  // an archive without them is incomplete, as with a picture used only as a fill.
  const siteIcon = isPlainObject(manifest.site) && isPlainObject(manifest.site.icon) ? manifest.site.icon.asset_ref : undefined;
  if (typeof siteIcon === "string" && siteIcon.length > 0) dependencies.assets.add(siteIcon);
  const pages = Array.isArray(manifest.pages) ? manifest.pages : [];
  for (const page of pages) {
    if (!isPlainObject(page) || !Array.isArray(page.nodes)) continue;
    const webImage = isPlainObject(page.web) && isPlainObject(page.web.image) ? page.web.image.asset_ref : undefined;
    if (typeof webImage === "string" && webImage.length > 0) dependencies.assets.add(webImage);
    for (const node of page.nodes) collectNodeDependencies(node, dependencies);
  }
  // Files of project fonts are assets too: an archive without one is incomplete.
  for (const font of Array.isArray(doc.fonts) ? doc.fonts : []) {
    if (isPlainObject(font) && typeof font.sha256 === "string") dependencies.assets.add(font.sha256);
  }
  const formatVersion =
    typeof manifest.format_version === "number" && Number.isFinite(manifest.format_version)
      ? manifest.format_version
      : 1;
  const revision =
    typeof manifest.revision === "number" && Number.isFinite(manifest.revision)
      ? manifest.revision
      : 0;

  return {
    formatVersion,
    documentId: readIdValue(manifest.document_id),
    projectId: readIdValue(manifest.project_id),
    title: typeof manifest.title === "string" ? manifest.title : "",
    revision,
    tokens,
    dependencies: {
      assets: Array.from(dependencies.assets).sort(),
      components: Array.from(dependencies.components).sort(),
      tokens: Array.from(dependencies.tokens).sort(),
    },
  };
}

interface ComputedArchiveMeta {
  documentBytes: Uint8Array;
  document: NonNullable<AssetManifest["document"]>;
  tokens: NonNullable<AssetManifest["tokens"]>;
  dependencies: NonNullable<AssetManifest["dependencies"]>;
}

/** Steps that yield bytes and get their SHA-256 back, so the same code runs with an async and a sync digest. */
type Hashing<T> = Generator<Uint8Array | string, T, string>;

async function hashed<T>(steps: Hashing<T>): Promise<T> {
  let step = steps.next();
  while (!step.done) step = steps.next(await sha256Hex(step.value));
  return step.value;
}

const computeArchiveMeta = (document: unknown, exactDocumentBytes?: Uint8Array): Promise<ComputedArchiveMeta> =>
  hashed(archiveMetaSteps(document, exactDocumentBytes));

function* archiveMetaSteps(document: unknown, exactDocumentBytes?: Uint8Array): Hashing<ComputedArchiveMeta> {
  const documentBytes =
    exactDocumentBytes ?? new TextEncoder().encode(JSON.stringify(document ?? null));
  const structure = readDocumentStructure(document);
  const tokensJson = JSON.stringify(structure.tokens);
  const dependenciesJson = JSON.stringify(structure.dependencies);
  return {
    documentBytes,
    document: {
      entry: DOCUMENT_ENTRY,
      sha256: yield documentBytes,
      byte_size: documentBytes.byteLength,
      format_version: structure.formatVersion,
      document_id: structure.documentId,
      project_id: structure.projectId,
      title: structure.title,
      revision: structure.revision,
    },
    tokens: {
      count: structure.tokens.length,
      sha256: yield tokensJson,
    },
    dependencies: {
      assets: structure.dependencies.assets,
      components: structure.dependencies.components,
      tokens: structure.dependencies.tokens,
      sha256: yield dependenciesJson,
    },
  };
}

function validateAssetEntry(key: string, entry: unknown): string | null {
  if (!isPlainObject(entry)) return `Invalid asset entry in manifest: ${key}`;
  if (typeof entry.sha256 !== "string" || entry.sha256 !== key) {
    return `Manifest asset key mismatch for ${key}.`;
  }
  if (typeof entry.mime_type !== "string" || entry.mime_type.length === 0) {
    return `Invalid asset MIME type in manifest: ${key}`;
  }
  if (typeof entry.byte_size !== "number" || !Number.isInteger(entry.byte_size) || entry.byte_size < 0) {
    return `Invalid asset byte size in manifest: ${key}`;
  }
  if (!isPlainObject(entry.dimensions) || typeof entry.dimensions.width !== "number" || typeof entry.dimensions.height !== "number") {
    return `Invalid asset dimensions in manifest: ${key}`;
  }
  return null;
}

/** Encode archive entries into the length-prefixed .lhproj container. */
export function encodeArchiveBytes(entries: ArchiveEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const encoded = entries.map((entry) => ({
    name: encoder.encode(entry.name),
    data: entry.data,
  }));
  let total = 0;
  for (const entry of encoded) total += 4 + entry.name.length + 4 + entry.data.length;
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  for (const entry of encoded) {
    view.setUint32(offset, entry.name.length, true);
    offset += 4;
    bytes.set(entry.name, offset);
    offset += entry.name.length;
    view.setUint32(offset, entry.data.length, true);
    offset += 4;
    bytes.set(entry.data, offset);
    offset += entry.data.length;
  }
  return bytes;
}

/** Decode the length-prefixed .lhproj container. Truncated/trailing bytes fail.
 * SE09: entry count, total size, name length and depth caps are enforced here,
 * before entry data is copied out, and a parse-time budget stops runaway input. */
export function decodeArchiveBytes(bytes: Uint8Array, options?: ArchiveParseOptions): ArchiveDecodeResult {
  const limits = resolveLimits(options);
  const startedAt = (options?.budget?.now ?? (() => performance.now()))();
  const entries: ArchiveEntry[] = [];
  const errors: string[] = [];
  const decoder = new TextDecoder();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const seen = new Set<string>();
  let offset = 0;
  let totalBytes = 0;

  if (bytes.byteLength === 0) {
    return { ok: false, entries: [], errors: ["Archive is empty."] };
  }

  while (offset < bytes.byteLength) {
    if (budgetExceeded(options?.budget, ARCHIVE_PARSE_BUDGET_MS, startedAt)) {
      errors.push("Archive parse exceeded the time budget.");
      return { ok: false, entries: [], errors };
    }
    if (offset + 4 > bytes.byteLength) {
      errors.push("Truncated archive entry name length.");
      return { ok: false, entries: [], errors };
    }
    const nameLength = view.getUint32(offset, true);
    offset += 4;
    if (nameLength === 0 || nameLength > bytes.byteLength - offset) {
      errors.push("Invalid or truncated archive entry name.");
      return { ok: false, entries: [], errors };
    }
    if (nameLength > limits.maxNameBytes) {
      errors.push(`Archive entry name exceeds maximum length (${nameLength} bytes).`);
      return { ok: false, entries: [], errors };
    }
    const name = decoder.decode(bytes.subarray(offset, offset + nameLength));
    offset += nameLength;
    const nameDepth = name.split("/").length;
    if (nameDepth > limits.maxDepth) {
      errors.push(`Entry exceeds maximum depth (${nameDepth}): ${name}`);
      return { ok: false, entries: [], errors };
    }
    if (offset + 4 > bytes.byteLength) {
      errors.push(`Truncated archive data length for ${name}.`);
      return { ok: false, entries: [], errors };
    }
    const dataLength = view.getUint32(offset, true);
    offset += 4;
    if (dataLength > bytes.byteLength - offset) {
      errors.push(`Truncated archive data for ${name}.`);
      return { ok: false, entries: [], errors };
    }
    if (entries.length + 1 > limits.maxEntries) {
      errors.push(`Archive exceeds maximum entry count (${entries.length + 1}).`);
      return { ok: false, entries: [], errors };
    }
    if (totalBytes + dataLength > limits.maxTotalBytes) {
      errors.push(`Archive exceeds maximum size (${totalBytes + dataLength} bytes).`);
      return { ok: false, entries: [], errors };
    }
    if (seen.has(name)) {
      errors.push(`Duplicate archive entry: ${name}`);
      return { ok: false, entries: [], errors };
    }
    seen.add(name);
    totalBytes += dataLength;
    entries.push({ name, data: bytes.slice(offset, offset + dataLength) });
    offset += dataLength;
  }

  return { ok: true, entries, errors: [] };
}

export async function packArchive(options: ExportArchiveOptions): Promise<ArchiveResult> {
  return hashed(packSteps(options));
}

/** `packArchive` in one step, for a writer that must not be interrupted. `sha256` returns lower-case hex. */
export function packArchiveSync(options: ExportArchiveOptions, sha256: (data: Uint8Array | string) => string): ArchiveResult {
  const steps = packSteps(options);
  let step = steps.next();
  while (!step.done) step = steps.next(sha256(step.value));
  return step.value;
}

function* packSteps(options: ExportArchiveOptions): Hashing<ArchiveResult> {
  const errors: string[] = [];
  const manifestAssets = options.manifest?.assets ?? {};
  const entries: ArchiveEntry[] = [];
  const assetEntries = Object.entries(options.assets);

  // RS09: never export a document/package that needs a newer build or
  // downgrade it silently to this build's format.
  const documentInspect = inspectRawDocumentForNewerFormat(options.document);
  if (documentInspect.newerFormat) {
    return {
      ok: false,
      errors: [`Refusing to save lossily: ${documentInspect.newerFormat.message}`],
      newerFormat: documentInspect.newerFormat,
    };
  }
  const rawDoc = isPlainObject(options.document) ? options.document : {};
  const rawManifest = isPlainObject(rawDoc.manifest) ? rawDoc.manifest : {};
  const docVersion = rawManifest.format_version;
  if (typeof docVersion === "number" && Number.isInteger(docVersion) && docVersion !== CURRENT_DOCUMENT_FORMAT_VERSION) {
    return {
      ok: false,
      errors: [
        `Refusing to export document format_version ${docVersion}; migrate it to version ${CURRENT_DOCUMENT_FORMAT_VERSION} first.`,
      ],
    };
  }
  const manifestFeaturesRead = readRequiredFeatures(options.manifest?.required_features);
  if (!manifestFeaturesRead.ok) {
    return { ok: false, errors: [manifestFeaturesRead.message] };
  }
  const unsupportedManifestFeatures = listUnsupportedFeatures(manifestFeaturesRead.features);
  if (unsupportedManifestFeatures.length > 0) {
    const notice = createNewerFormatNotice({
      archiveVersion: CURRENT_ARCHIVE_VERSION,
      formatVersion: CURRENT_DOCUMENT_FORMAT_VERSION,
      requiredFeatures: manifestFeaturesRead.features,
    });
    return {
      ok: false,
      errors: [
        `Refusing to save lossily: unsupported required features: ${unsupportedManifestFeatures.join(", ")}.`,
        notice.message,
      ],
      newerFormat: notice,
    };
  }
  const requiredFeatures = Array.from(
    new Set([...computeRequiredFeatures(options.document), ...manifestFeaturesRead.features]),
  ).sort();

  // Validate unsafe asset paths first, matching the existing rejection contract.
  for (const [sha256] of assetEntries) {
    if (isUnsafeEntryName(sha256)) {
      errors.push(`Unsafe asset path rejected: ${sha256}`);
      return { ok: false, errors };
    }
  }
  for (const sha256 of Object.keys(manifestAssets)) {
    if (isUnsafeEntryName(sha256)) {
      errors.push(`Unsafe asset path rejected: ${sha256}`);
      return { ok: false, errors };
    }
  }

  const normalizedAssets: Record<string, AssetEntry> = {};
  for (const [sha256, bytes] of assetEntries) {
    const rawEntry = manifestAssets[sha256];
    if (rawEntry === undefined) {
      errors.push(`Manifest is missing asset entry: ${sha256}`);
      return { ok: false, errors };
    }
    const entryError = validateAssetEntry(sha256, rawEntry);
    if (entryError) {
      errors.push(entryError);
      return { ok: false, errors };
    }
    if (rawEntry.byte_size !== bytes.byteLength) {
      errors.push(
        `Asset byte size mismatch for ${sha256}: manifest ${rawEntry.byte_size}, archive ${bytes.byteLength}.`,
      );
      return { ok: false, errors };
    }
    const digest = yield bytes;
    if (digest !== sha256) {
      errors.push(`SHA-256 mismatch for asset ${sha256}: computed ${digest}.`);
      return { ok: false, errors };
    }
    normalizedAssets[sha256] = { ...rawEntry };
  }
  for (const sha256 of Object.keys(manifestAssets)) {
    if (!(sha256 in options.assets)) {
      errors.push(`Manifest references missing asset: ${sha256}`);
      return { ok: false, errors };
    }
  }

  const meta = yield* archiveMetaSteps(options.document);
  let briefBytes: Uint8Array | null = null;
  let briefSummary: ArchiveBriefSummary | null = null;
  if (options.brief !== undefined && options.brief !== null) {
    if (!isPlainObject(options.brief) || typeof options.brief.schema !== "string" || options.brief.schema.length === 0) {
      return { ok: false, errors: ["Brief must be a JSON object with a string schema."] };
    }
    briefBytes = new TextEncoder().encode(JSON.stringify(options.brief));
    briefSummary = {
      entry: BRIEF_ENTRY,
      schema: options.brief.schema,
      sha256: yield briefBytes,
      byte_size: briefBytes.byteLength,
    };
  }
  const manifest: AssetManifest = {
    ...options.manifest,
    archive_version: LHPROJ_ARCHIVE_VERSION,
    format_version: meta.document.format_version,
    required_features: briefSummary
      ? Array.from(
          new Set([
            ...requiredFeatures,
            "brief.1",
            ...(briefUsesStateExceptions(options.brief) ? [BRIEF_STATE_EXCEPTIONS_FEATURE] : []),
          ]),
        ).sort()
      : requiredFeatures,
    document: meta.document,
    tokens: meta.tokens,
    dependencies: meta.dependencies,
    assets: normalizedAssets,
  };
  if (briefSummary) manifest.brief = briefSummary;
  else delete manifest.brief;

  const encoder = new TextEncoder();
  const manifestBytes = encoder.encode(JSON.stringify(manifest, null, 2));
  entries.push({ name: MANIFEST_ENTRY, data: manifestBytes });
  entries.push({ name: DOCUMENT_ENTRY, data: meta.documentBytes });
  if (briefBytes) entries.push({ name: BRIEF_ENTRY, data: briefBytes });
  for (const [sha256, bytes] of assetEntries) {
    entries.push({ name: `${ASSETS_PREFIX}${sha256}`, data: bytes });
  }

  let totalBytes = 0;
  for (const entry of entries) totalBytes += entry.data.length;
  if (totalBytes > ARCHIVE_LIMITS.maxTotalBytes) {
    errors.push(`Archive exceeds maximum size (${totalBytes} bytes).`);
    return { ok: false, errors };
  }
  if (entries.length > ARCHIVE_LIMITS.maxEntries) {
    errors.push(`Archive exceeds maximum entry count (${entries.length}).`);
    return { ok: false, errors };
  }
  const depth = Math.max(...entries.map((entry) => entry.name.split("/").length), 1);
  if (depth > ARCHIVE_LIMITS.maxDepth) {
    errors.push(`Archive exceeds maximum entry depth (${depth}).`);
    return { ok: false, errors };
  }

  const bytes = encodeArchiveBytes(entries);
  return {
    ok: true,
    archive: {
      manifest,
      document: options.document,
      assets: options.assets,
      ...(briefSummary ? { brief: options.brief } : {}),
    },
    entries,
    bytes,
    errors: [],
    migrations: [],
    migrated: false,
  };
}

interface EnvelopeCheckResult {
  ok: boolean;
  entries: ArchiveEntry[];
  errors: string[];
}

function validateEntryEnvelope(
  rawEntries: readonly ArchiveEntry[],
  options?: ArchiveParseOptions,
): EnvelopeCheckResult {
  const limits = resolveLimits(options);
  const startedAt = (options?.budget?.now ?? (() => performance.now()))();
  const errors: string[] = [];
  const entries: ArchiveEntry[] = [];
  const seen = new Set<string>();
  const normalizedNames = new Map<string, string>();
  let totalBytes = 0;
  let entryCount = 0;

  // SE09: distinct raw names that normalize to the same path conflict and
  // invalidate the whole package. Checked up front, before any entry is
  // processed or hashed (filesystem normalization collisions).
  for (const rawEntry of rawEntries) {
    const normalized = normalizeEntryName(rawEntry.name);
    const prior = normalizedNames.get(normalized);
    if (prior !== undefined && prior !== rawEntry.name) {
      errors.push(`Path conflict after normalization: "${prior}" and "${rawEntry.name}".`);
      return { ok: false, entries: [], errors };
    }
    normalizedNames.set(normalized, rawEntry.name);
  }

  for (const rawEntry of rawEntries) {
    if (budgetExceeded(options?.budget, ARCHIVE_PARSE_BUDGET_MS, startedAt)) {
      errors.push("Archive parse exceeded the time budget.");
      return { ok: false, entries: [], errors };
    }
    if (isUnsafeEntryName(rawEntry.name)) {
      errors.push(`Unsafe path traversal entry rejected: ${rawEntry.name}`);
      return { ok: false, entries: [], errors };
    }
    if (seen.has(rawEntry.name)) {
      errors.push(`Duplicate archive entry: ${rawEntry.name}`);
      return { ok: false, entries: [], errors };
    }
    seen.add(rawEntry.name);
    const nameBytes = new TextEncoder().encode(rawEntry.name).byteLength;
    if (nameBytes > limits.maxNameBytes) {
      errors.push(`Archive entry name exceeds maximum length (${nameBytes} bytes).`);
      return { ok: false, entries: [], errors };
    }
    const parts = rawEntry.name.split("/");
    let depth = 0;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] === "" || parts[i] === "." || parts[i] === "..") {
        errors.push(`Unsafe path component in entry: ${rawEntry.name}`);
        return { ok: false, entries: [], errors };
      }
      depth += 1;
    }
    if (depth > limits.maxDepth) {
      errors.push(`Entry exceeds maximum depth (${depth}): ${rawEntry.name}`);
      return { ok: false, entries: [], errors };
    }
    // SE09: enforce count/size caps incrementally, before copying the entry.
    entryCount += 1;
    if (entryCount > limits.maxEntries) {
      errors.push(`Archive exceeds maximum entry count (${entryCount}).`);
      return { ok: false, entries: [], errors };
    }
    totalBytes += rawEntry.data.length;
    if (totalBytes > limits.maxTotalBytes) {
      errors.push(`Archive exceeds maximum size (${totalBytes} bytes).`);
      return { ok: false, entries: [], errors };
    }
    // Work on an explicit copy so migration/interruption never touches caller bytes.
    entries.push({ name: rawEntry.name, data: rawEntry.data.slice() });
  }
  return { ok: true, entries, errors: [] };
}

async function verifyAssetEntries(
  manifestAssets: Record<string, unknown>,
  assets: Record<string, Uint8Array>,
  assetEntryShas: string[],
): Promise<string | null> {
  for (const [sha256, entry] of Object.entries(manifestAssets)) {
    const entryError = validateAssetEntry(sha256, entry);
    if (entryError) return entryError;
    if (!(sha256 in assets)) {
      return `Manifest references missing asset: ${sha256}`;
    }
    const bytes = assets[sha256]!;
    const raw = entry as AssetEntry;
    if (bytes.length !== raw.byte_size) {
      return `Asset byte size mismatch for ${sha256}: manifest ${raw.byte_size}, archive ${bytes.length}.`;
    }
  }
  for (const sha256 of assetEntryShas) {
    if (!(sha256 in manifestAssets)) {
      return `Archive contains undeclared asset: ${sha256}`;
    }
  }
  return null;
}

async function validateCurrentManifest(params: {
  manifest: AssetManifest;
  rawDocument: unknown;
  documentBytes: Uint8Array;
  manifestAssets: Record<string, unknown>;
}): Promise<string | null> {
  const { manifest, rawDocument, documentBytes, manifestAssets } = params;
  const meta = await computeArchiveMeta(rawDocument, documentBytes);
  if (!isPlainObject(manifest.document)) {
    return "manifest.json is incomplete: missing document summary.";
  }
  const documentSummary = manifest.document;
  const documentChecks: Array<[string, unknown, unknown]> = [
    ["entry", documentSummary.entry, meta.document.entry],
    ["sha256", documentSummary.sha256, meta.document.sha256],
    ["byte_size", documentSummary.byte_size, meta.document.byte_size],
    ["format_version", documentSummary.format_version, meta.document.format_version],
    ["document_id", documentSummary.document_id, meta.document.document_id],
    ["project_id", documentSummary.project_id, meta.document.project_id],
    ["title", documentSummary.title, meta.document.title],
    ["revision", documentSummary.revision, meta.document.revision],
  ];
  for (const [field, actual, expected] of documentChecks) {
    if (actual !== expected) {
      return `manifest.json document.${field} mismatch: archive ${String(actual)}, computed ${String(expected)}.`;
    }
  }
  if (!isPlainObject(manifest.tokens)) {
    return "manifest.json is incomplete: missing tokens summary.";
  }
  if (manifest.tokens.count !== meta.tokens.count || manifest.tokens.sha256 !== meta.tokens.sha256) {
    return "manifest.json tokens summary does not match document tokens.";
  }
  if (!isPlainObject(manifest.dependencies)) {
    return "manifest.json is incomplete: missing dependency summary.";
  }
  const dependencies = manifest.dependencies;
  if (
    !Array.isArray(dependencies.assets) ||
    !Array.isArray(dependencies.components) ||
    !Array.isArray(dependencies.tokens) ||
    JSON.stringify(dependencies.assets) !== JSON.stringify(meta.dependencies.assets) ||
    JSON.stringify(dependencies.components) !== JSON.stringify(meta.dependencies.components) ||
    JSON.stringify(dependencies.tokens) !== JSON.stringify(meta.dependencies.tokens) ||
    dependencies.sha256 !== meta.dependencies.sha256
  ) {
    return "manifest.json dependency summary does not match document references.";
  }
  for (const sha256 of meta.dependencies.assets) {
    if (!(sha256 in manifestAssets)) {
      return `Document references asset missing from archive: ${sha256}`;
    }
  }
  return null;
}

function migrationStepsFor(archiveVersion: number, documentFormatVersion: number): string[] {
  const steps: string[] = [];
  if (archiveVersion === 0) {
    steps.push("archive:verify-v0");
    if (documentFormatVersion === 0) steps.push("document:0->1");
    steps.push("archive:0->1");
  } else if (documentFormatVersion === 0) {
    steps.push("archive:verify-v1");
    steps.push("document:0->1");
    steps.push("archive:recompute-v1-manifest");
  }
  return steps;
}

/** D21: check brief.json against its manifest summary. Returns the parsed brief (or undefined when absent). */
async function verifyBriefEntry(
  rawSummary: unknown,
  briefEntry: ArchiveEntry | null,
): Promise<{ ok: true; brief?: unknown } | { ok: false; error: string }> {
  if (rawSummary === undefined && briefEntry === null) return { ok: true };
  if (briefEntry === null) {
    return { ok: false, error: `manifest.json lists ${BRIEF_ENTRY} but the archive has no such entry.` };
  }
  if (rawSummary === undefined) {
    return { ok: false, error: `Archive contains undeclared entry: ${BRIEF_ENTRY}` };
  }
  if (!isPlainObject(rawSummary) || rawSummary.entry !== BRIEF_ENTRY) {
    return { ok: false, error: "manifest.json has an invalid brief summary." };
  }
  const digest = await sha256Hex(briefEntry.data);
  if (rawSummary.sha256 !== digest) {
    return { ok: false, error: `SHA-256 mismatch for ${BRIEF_ENTRY}: computed ${digest}.` };
  }
  if (rawSummary.byte_size !== briefEntry.data.byteLength) {
    return {
      ok: false,
      error: `${BRIEF_ENTRY} byte size mismatch: manifest ${String(rawSummary.byte_size)}, archive ${briefEntry.data.byteLength}.`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(briefEntry.data));
  } catch {
    return { ok: false, error: `Failed to parse ${BRIEF_ENTRY}.` };
  }
  if (!isPlainObject(parsed) || typeof parsed.schema !== "string" || parsed.schema !== rawSummary.schema) {
    return { ok: false, error: `${BRIEF_ENTRY} schema does not match the manifest.` };
  }
  return { ok: true, brief: parsed };
}

export async function unpackArchive(
  rawEntries: ArchiveEntry[],
  options: ArchiveMigrationOptions & ArchiveParseOptions = {},
): Promise<ArchiveResult> {
  const envelope = validateEntryEnvelope(rawEntries, options);
  if (!envelope.ok) {
    return { ok: false, errors: envelope.errors };
  }
  const entries = envelope.entries;

  let manifestEntry: ArchiveEntry | null = null;
  let documentEntry: ArchiveEntry | null = null;
  let briefEntry: ArchiveEntry | null = null;
  const assets: Record<string, Uint8Array> = {};
  const assetEntryShas: string[] = [];

  for (const entry of entries) {
    if (entry.name === MANIFEST_ENTRY) {
      manifestEntry = entry;
    } else if (entry.name === DOCUMENT_ENTRY) {
      documentEntry = entry;
    } else if (entry.name === BRIEF_ENTRY) {
      briefEntry = entry;
    } else if (entry.name.startsWith(ASSETS_PREFIX)) {
      const sha256 = entry.name.slice(ASSETS_PREFIX.length);
      const expected = await sha256Hex(entry.data);
      if (expected !== sha256) {
        return {
          ok: false,
          errors: [`SHA-256 mismatch for asset ${sha256}: expected ${sha256}, computed ${expected}.`],
        };
      }
      assets[sha256] = entry.data;
      assetEntryShas.push(sha256);
    } else {
      return { ok: false, errors: [`Unknown archive entry: ${entry.name}`] };
    }
  }

  if (!manifestEntry) {
    return { ok: false, errors: [`Missing ${MANIFEST_ENTRY} in archive.`] };
  }
  if (!documentEntry) {
    return { ok: false, errors: [`Missing ${DOCUMENT_ENTRY} in archive.`] };
  }

  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(new TextDecoder().decode(manifestEntry.data));
  } catch {
    return { ok: false, errors: [`Failed to parse ${MANIFEST_ENTRY}.`] };
  }
  if (!isPlainObject(parsedManifest) || !("assets" in parsedManifest)) {
    return { ok: false, errors: [`${MANIFEST_ENTRY} must contain an assets object.`] };
  }
  if (!isPlainObject(parsedManifest.assets)) {
    return { ok: false, errors: [`${MANIFEST_ENTRY} must contain an assets object.`] };
  }
  const manifest = parsedManifest as unknown as AssetManifest;
  const manifestAssets = parsedManifest.assets as Record<string, unknown>;

  // Asset metadata and content integrity are checked before document deserialization.
  const assetVerifyError = await verifyAssetEntries(manifestAssets, assets, assetEntryShas);
  if (assetVerifyError) {
    return { ok: false, errors: [assetVerifyError] };
  }

  const briefCheck = await verifyBriefEntry(parsedManifest.brief, briefEntry);
  if (!briefCheck.ok) {
    return { ok: false, errors: [briefCheck.error] };
  }
  const archiveBrief = briefCheck.brief;

  const archiveVersion = manifest.archive_version;
  if (archiveVersion === undefined) {
    return {
      ok: false,
      errors: ["manifest.json is incomplete: missing archive_version 1 and content hashes."],
    };
  }
  if (typeof archiveVersion !== "number" || !Number.isInteger(archiveVersion)) {
    return { ok: false, errors: ["manifest.json has an invalid archive_version."] };
  }
  if (archiveVersion < 0) {
    return {
      ok: false,
      errors: [
        `Invalid archive_version ${archiveVersion}; expected version ${CURRENT_ARCHIVE_VERSION}.`,
      ],
    };
  }

  const manifestFeaturesRead = readRequiredFeatures(manifest.required_features);
  const manifestRequiredFeatures = manifestFeaturesRead.ok ? manifestFeaturesRead.features : [];
  const manifestFormatVersion =
    typeof manifest.format_version === "number" && Number.isInteger(manifest.format_version)
      ? manifest.format_version
      : undefined;

  // RS09: version and required-feature checks happen BEFORE deserializing document.json.
  if (archiveVersion > CURRENT_ARCHIVE_VERSION) {
    const notice = createNewerFormatNotice({
      archiveVersion,
      ...(manifestFormatVersion !== undefined ? { formatVersion: manifestFormatVersion } : {}),
      requiredFeatures: manifestRequiredFeatures,
    });
    return {
      ok: false,
      errors: [
        `Unsupported archive_version ${archiveVersion}; this build supports version ${CURRENT_ARCHIVE_VERSION}.`,
        notice.message,
      ],
      newerFormat: notice,
    };
  }
  if (archiveVersion !== 0 && archiveVersion !== CURRENT_ARCHIVE_VERSION) {
    return {
      ok: false,
      errors: [
        `Invalid archive_version ${archiveVersion}; expected version ${CURRENT_ARCHIVE_VERSION}.`,
      ],
    };
  }
  if (manifestFormatVersion !== undefined && manifestFormatVersion > CURRENT_DOCUMENT_FORMAT_VERSION) {
    const notice = createNewerFormatNotice({
      archiveVersion,
      formatVersion: manifestFormatVersion,
      requiredFeatures: manifestRequiredFeatures,
    });
    return {
      ok: false,
      errors: [
        `Unsupported document format_version ${manifestFormatVersion}; this build supports version ${CURRENT_DOCUMENT_FORMAT_VERSION}.`,
        notice.message,
      ],
      newerFormat: notice,
    };
  }
  const unsupportedManifestFeatures = listUnsupportedFeatures(manifestRequiredFeatures);
  if (unsupportedManifestFeatures.length > 0) {
    const notice = createNewerFormatNotice({
      archiveVersion,
      ...(manifestFormatVersion !== undefined ? { formatVersion: manifestFormatVersion } : {}),
      requiredFeatures: manifestRequiredFeatures,
    });
    return {
      ok: false,
      errors: [
        `Unsupported required features: ${unsupportedManifestFeatures.join(", ")}.`,
        notice.message,
      ],
      newerFormat: notice,
    };
  }

  let documentRaw: unknown;
  try {
    documentRaw = JSON.parse(new TextDecoder().decode(documentEntry.data));
  } catch {
    return { ok: false, errors: [`Failed to parse ${DOCUMENT_ENTRY}.`] };
  }

  // RS09: inspect document version/features before any typed deserialization.
  const docInspect = inspectRawDocumentForNewerFormat(documentRaw);
  if (docInspect.newerFormat) {
    const notice = createNewerFormatNotice({
      archiveVersion,
      ...(docInspect.formatVersion !== undefined ? { formatVersion: docInspect.formatVersion } : {}),
      requiredFeatures: docInspect.requiredFeatures,
    });
    return {
      ok: false,
      errors: [
        ...(docInspect.formatVersion !== undefined &&
        docInspect.formatVersion > CURRENT_DOCUMENT_FORMAT_VERSION
          ? [
              `Unsupported document format_version ${docInspect.formatVersion}; this build supports version ${CURRENT_DOCUMENT_FORMAT_VERSION}.`,
            ]
          : []),
        ...(listUnsupportedFeatures(docInspect.requiredFeatures).length > 0
          ? [
              `Unsupported required features: ${listUnsupportedFeatures(docInspect.requiredFeatures).join(", ")}.`,
            ]
          : []),
        notice.message,
      ],
      newerFormat: notice,
    };
  }
  // Documents without a manifest yet (e.g. synthetic archive fixtures) default to
  // format 1, matching computeArchiveMeta's historical behaviour.
  const documentFormatVersion = docInspect.formatVersion ?? CURRENT_DOCUMENT_FORMAT_VERSION;
  if (documentFormatVersion !== 0 && documentFormatVersion !== CURRENT_DOCUMENT_FORMAT_VERSION) {
    return {
      ok: false,
      errors: [
        `Invalid document format_version ${documentFormatVersion}; expected version ${CURRENT_DOCUMENT_FORMAT_VERSION}.`,
      ],
    };
  }
  if (
    archiveVersion === CURRENT_ARCHIVE_VERSION &&
    documentFormatVersion === CURRENT_DOCUMENT_FORMAT_VERSION &&
    manifestFormatVersion !== undefined &&
    manifestFormatVersion !== CURRENT_DOCUMENT_FORMAT_VERSION
  ) {
    return {
      ok: false,
      errors: [
        `manifest.json document.format_version mismatch: archive ${manifestFormatVersion}, computed ${CURRENT_DOCUMENT_FORMAT_VERSION}.`,
      ],
    };
  }

  const plan = migrationStepsFor(archiveVersion, documentFormatVersion);
  if (plan.length === 0) {
    // Current package (RS07): validate manifest summaries against raw document.
    if (manifest.format_version !== CURRENT_DOCUMENT_FORMAT_VERSION) {
      return {
        ok: false,
        errors: [
          `Unsupported document format_version ${manifest.format_version}; this build supports version ${CURRENT_DOCUMENT_FORMAT_VERSION}.`,
        ],
      };
    }
    const manifestError = await validateCurrentManifest({
      manifest,
      rawDocument: documentRaw,
      documentBytes: documentEntry.data,
      manifestAssets,
    });
    if (manifestError) {
      return { ok: false, errors: [manifestError] };
    }
    return {
      ok: true,
      archive: {
        manifest,
        document: documentRaw,
        assets,
        ...(archiveBrief !== undefined ? { brief: archiveBrief } : {}),
      },
      entries,
      errors: [],
      migrations: [],
      migrated: false,
    };
  }

  // RS08: run each migration/verification step on copies. An interruption at
  // any step returns an error and never modifies the caller's bytes.
  const executed: string[] = [];
  let migratedDocument = documentRaw;
  let migratedDocumentBytes = documentEntry.data;
  let migratedManifest: AssetManifest = {
    ...manifest,
    assets: manifestAssets as AssetManifest["assets"],
  };

  const runStep = async (name: string, index: number, action: () => Promise<string | null> | string | null): Promise<string | null> => {
    try {
      options.onBeforeStep?.(name, index);
    } catch (cause) {
      return `Migration interrupted before step ${name}: ${cause instanceof Error ? cause.message : String(cause)}`;
    }
    const error = await action();
    if (error) return error;
    executed.push(name);
    try {
      options.onAfterStep?.(name, index);
    } catch (cause) {
      return `Migration interrupted after step ${name}: ${cause instanceof Error ? cause.message : String(cause)}`;
    }
    return null;
  };

  for (let index = 0; index < plan.length; index += 1) {
    const step = plan[index]!;
    if (step === "archive:verify-v0") {
      const error = await runStep(step, index, () => {
        if (manifest.assets === undefined) return "manifest.json must contain an assets object.";
        return null;
      });
      if (error) return { ok: false, errors: [error], migrations: executed, migrated: true };
    } else if (step === "archive:verify-v1") {
      const error = await runStep(step, index, () =>
        validateCurrentManifest({
          manifest,
          rawDocument: documentRaw,
          documentBytes: documentEntry!.data,
          manifestAssets,
        }),
      );
      if (error) return { ok: false, errors: [error], migrations: executed, migrated: true };
    } else if (step === "document:0->1") {
      let stepError: string | null = null;
      let migratedRaw: unknown = migratedDocument;
      const error = await runStep(step, index, () => {
        if (!isPlainObject(migratedDocument)) {
          stepError = "Document must be an object";
          return stepError;
        }
        const normalized = normalizeLegacyV0DocumentRaw(migratedDocument);
        if (!normalized.ok) {
          stepError = normalized.message;
          return stepError;
        }
        migratedRaw = normalized.value;
        return null;
      });
      if (error) return { ok: false, errors: [error], migrations: executed, migrated: true };
      migratedDocument = migratedRaw;
      migratedDocumentBytes = new TextEncoder().encode(JSON.stringify(migratedRaw));
    } else if (step === "archive:0->1") {
      let stepError: string | null = null;
      const error = await runStep(step, index, async () => {
        const meta = await computeArchiveMeta(migratedDocument, migratedDocumentBytes);
        migratedManifest = {
          archive_version: CURRENT_ARCHIVE_VERSION,
          format_version: meta.document.format_version,
          required_features: computeRequiredFeatures(migratedDocument),
          document: meta.document,
          tokens: meta.tokens,
          dependencies: meta.dependencies,
          assets: { ...(manifestAssets as AssetManifest["assets"]) },
          ...(manifest.brief ? { brief: manifest.brief } : {}),
        };
        return stepError;
      });
      if (error) return { ok: false, errors: [error], migrations: executed, migrated: true };
    } else if (step === "archive:recompute-v1-manifest") {
      const error = await runStep(step, index, async () => {
        const meta = await computeArchiveMeta(migratedDocument, migratedDocumentBytes);
        migratedManifest = {
          ...migratedManifest,
          archive_version: CURRENT_ARCHIVE_VERSION,
          format_version: meta.document.format_version,
          required_features: computeRequiredFeatures(migratedDocument),
          document: meta.document,
          tokens: meta.tokens,
          dependencies: meta.dependencies,
          assets: { ...(manifestAssets as AssetManifest["assets"]) },
        };
        return null;
      });
      if (error) return { ok: false, errors: [error], migrations: executed, migrated: true };
    }
  }

  // Final consistency check of the migrated current package.
  const finalManifestError = await validateCurrentManifest({
    manifest: migratedManifest,
    rawDocument: migratedDocument,
    documentBytes: migratedDocumentBytes,
    manifestAssets: migratedManifest.assets as Record<string, unknown>,
  });
  if (finalManifestError) {
    return { ok: false, errors: [finalManifestError], migrations: executed, migrated: true };
  }
  if (migratedManifest.format_version !== CURRENT_DOCUMENT_FORMAT_VERSION) {
    return {
      ok: false,
      errors: [
        `Unsupported document format_version ${String(migratedManifest.format_version)}; this build supports version ${CURRENT_DOCUMENT_FORMAT_VERSION}.`,
      ],
      migrations: executed,
      migrated: true,
    };
  }

  return {
    ok: true,
    archive: {
      manifest: migratedManifest,
      document: migratedDocument,
      assets,
      ...(archiveBrief !== undefined ? { brief: archiveBrief } : {}),
    },
    entries,
    errors: [],
    migrations: executed,
    migrated: true,
  };
}

/** Decode and validate the length-prefixed .lhproj byte container. */
export async function unpackArchiveBytes(
  bytes: Uint8Array,
  options: ArchiveMigrationOptions & ArchiveParseOptions = {},
): Promise<ArchiveResult> {
  const decoded = decodeArchiveBytes(bytes, options);
  if (!decoded.ok) {
    return { ok: false, errors: decoded.errors };
  }
  return unpackArchive(decoded.entries, options);
}

export async function hashBytes(data: Uint8Array): Promise<string> {
  return sha256Hex(data);
}

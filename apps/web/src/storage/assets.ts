// Per-project asset bytes for IndexedDB schema 2.
// Validation and SHA-256 run before any write so a rejected file never touches the database.

import {
  MAX_ARCHIVE_BYTES,
  MAX_ARCHIVE_ENTRIES,
  MAX_ARCHIVE_NAME_BYTES,
  MAX_ASSET_BYTES,
  MAX_COORDINATE,
  inspectFontFile,
  isValidId,
  sanitizeSvg,
  sha256Hex,
  validateImage,
  validateSvgXml,
} from "@layouthero/core";
import { assertNoSecretLeakage, storageErr, storageOk } from "./serialization.ts";
import {
  ASSET_RECORD_SCHEMA_VERSION,
  type LoadedAsset,
  type PreparedProjectAsset,
  type ProjectAssetDraft,
  type RejectedAsset,
  type StorageResult,
  type StoredAssetRecord,
} from "./types.ts";

/**
 * The largest .lhproj file worth reading. The 100 MB limit is on the content; the file also holds a name and two
 * lengths for each entry. The parser still checks the content limit itself.
 */
export const MAX_ARCHIVE_FILE_BYTES = MAX_ARCHIVE_BYTES + MAX_ARCHIVE_ENTRIES * (8 + MAX_ARCHIVE_NAME_BYTES);

const SHA256_HEX = /^[0-9a-f]{64}$/;
const ALLOWED_MIME = new Set(["image/svg+xml", "image/png", "image/jpeg", "image/gif", "font/ttf", "font/otf"]);

export function assetStorageKey(projectId: string, sha256: string): string {
  return `${projectId}:${sha256}`;
}

export async function prepareProjectAssets(
  projectId: string,
  drafts: readonly ProjectAssetDraft[],
): Promise<StorageResult<PreparedProjectAsset[]>> {
  const prepared: PreparedProjectAsset[] = [];
  const seen = new Set<string>();
  for (const draft of drafts) {
    const one = await prepareProjectAsset(projectId, draft);
    if (!one.ok) return one;
    if (seen.has(one.value.sha256)) {
      return storageErr(
        "VALIDATION",
        `Duplicate asset ${one.value.sha256} in the same project write`,
      );
    }
    seen.add(one.value.sha256);
    prepared.push(one.value);
  }
  return storageOk(prepared);
}

export async function prepareProjectAsset(
  projectId: string,
  draft: ProjectAssetDraft,
): Promise<StorageResult<PreparedProjectAsset>> {
  if (!isValidId(projectId)) {
    return storageErr("VALIDATION", `Invalid projectId "${projectId}"`);
  }
  const bytesIn = copyByteView(draft.bytes);
  if (!bytesIn) {
    return storageErr("VALIDATION", "Asset bytes are empty or not a byte array");
  }
  if (bytesIn.byteLength > MAX_ASSET_BYTES) {
    return storageErr(
      "VALIDATION",
      `Asset exceeds MAX_ASSET_BYTES (${bytesIn.byteLength} > ${MAX_ASSET_BYTES})`,
    );
  }

  const license = normalizeOptionalText(draft.license, 200, "license");
  if (!license.ok) return license;
  const source = normalizeOptionalText(draft.source, 500, "source");
  if (!source.ok) return source;
  if (source.value && isUnsafeAssetSource(source.value)) {
    return storageErr(
      "VALIDATION",
      "Asset source must not be an absolute path, traversal, or unsafe URI",
    );
  }
  const secretErr = assertNoSecretLeakage(
    { license: license.value, source: source.value },
    "asset",
  );
  if (secretErr) return { ok: false, error: secretErr };

  const normalized = normalizeBytes({ ...draft, bytes: bytesIn });
  if (!normalized.ok) return normalized;

  const bytes = new Uint8Array(normalized.value.bytes.byteLength);
  bytes.set(normalized.value.bytes);
  const sha256 = await sha256Hex(bytes);
  if (draft.sha256 !== undefined) {
    const declared = draft.sha256.trim().toLowerCase();
    if (!SHA256_HEX.test(declared)) {
      return storageErr("VALIDATION", "Declared SHA-256 must be 64 lowercase hex characters");
    }
    if (declared !== sha256) {
      return storageErr(
        "VALIDATION",
        `Declared SHA-256 does not match asset bytes (declared ${declared}, computed ${sha256})`,
      );
    }
  }

  return storageOk({
    projectId,
    sha256,
    mimeType: normalized.value.mimeType,
    byteSize: bytes.byteLength,
    width: normalized.value.width,
    height: normalized.value.height,
    license: license.value,
    source: source.value,
    bytes,
  });
}

export function inspectStoredAsset(
  raw: unknown,
  expectedProjectId: string,
): { ok: true; record: StoredAssetRecord } | { ok: false; rejected: RejectedAsset } {
  const keyHint =
    raw && typeof raw === "object" && typeof (raw as { assetKey?: unknown }).assetKey === "string"
      ? (raw as { assetKey: string }).assetKey
      : "(missing key)";
  const shaHint =
    raw && typeof raw === "object" && typeof (raw as { sha256?: unknown }).sha256 === "string"
      ? (raw as { sha256: string }).sha256
      : null;
  const reject = (reason: string): { ok: false; rejected: RejectedAsset } => ({
    ok: false,
    rejected: { assetKey: keyHint, sha256: shaHint, reason },
  });

  if (!raw || typeof raw !== "object") return reject("Asset record is not an object");
  const record = raw as Partial<StoredAssetRecord>;
  if (record.schemaVersion !== ASSET_RECORD_SCHEMA_VERSION) {
    return reject("Asset record schema is not supported");
  }
  if (typeof record.assetKey !== "string" || typeof record.projectId !== "string") {
    return reject("Asset record is missing its key or project");
  }
  if (record.projectId !== expectedProjectId) {
    return reject("Asset record belongs to a different project");
  }
  if (typeof record.sha256 !== "string" || !SHA256_HEX.test(record.sha256)) {
    return reject("Asset record has an invalid SHA-256");
  }
  if (record.assetKey !== assetStorageKey(record.projectId, record.sha256)) {
    return reject("Asset key does not match project and SHA-256");
  }
  if (typeof record.mimeType !== "string" || !ALLOWED_MIME.has(record.mimeType)) {
    return reject("Asset MIME type is not an allowed type");
  }
  if (!Number.isInteger(record.byteSize) || (record.byteSize ?? 0) < 1) {
    return reject("Asset byte size is invalid");
  }
  if ((record.byteSize as number) > MAX_ASSET_BYTES) {
    return reject("Asset byte size exceeds the storage cap");
  }
  const storedBytes = copyByteView(record.bytes);
  if (!storedBytes || storedBytes.byteLength !== record.byteSize) {
    return reject("Asset bytes do not match the declared size");
  }
  record.bytes = storedBytes;
  if (!isOptionalDimension(record.width) || !isOptionalDimension(record.height)) {
    return reject("Asset dimensions are invalid");
  }
  if (record.license !== null && typeof record.license !== "string") {
    return reject("Asset license metadata is invalid");
  }
  if (record.source !== null && typeof record.source !== "string") {
    return reject("Asset source metadata is invalid");
  }
  if (typeof record.createdAt !== "string" || typeof record.updatedAt !== "string") {
    return reject("Asset timestamps are invalid");
  }
  const secretErr = assertNoSecretLeakage(
    { license: record.license, source: record.source },
    "asset",
  );
  if (secretErr) return reject("Asset metadata contains a credential-like token");
  if (record.source && isUnsafeAssetSource(record.source)) {
    return reject("Asset source is an absolute path or unsafe URI");
  }

  return { ok: true, record: record as StoredAssetRecord };
}

export function toLoadedAsset(record: StoredAssetRecord): LoadedAsset {
  const bytes = new Uint8Array(record.bytes.byteLength);
  bytes.set(record.bytes);
  return {
    projectId: record.projectId,
    sha256: record.sha256,
    mimeType: record.mimeType,
    byteSize: record.byteSize,
    width: record.width,
    height: record.height,
    license: record.license,
    source: record.source,
    bytes,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function copyByteView(value: unknown): Uint8Array | null {
  if (typeof value !== "object" || value === null) return null;
  const source = value as { length?: unknown; byteLength?: unknown; [index: number]: unknown };
  if (typeof source.length !== "number" || typeof source.byteLength !== "number") return null;
  if (source.length < 1 || source.byteLength !== source.length) return null;
  const copy = new Uint8Array(source.length);
  for (let i = 0; i < source.length; i++) {
    const byte = source[i];
    if (typeof byte !== "number" || byte < 0 || byte > 255) return null;
    copy[i] = byte;
  }
  return copy;
}

function normalizeOptionalText(
  value: string | null | undefined,
  maxLength: number,
  label: string,
): StorageResult<string | null> {
  if (value === undefined || value === null) return storageOk(null);
  if (typeof value !== "string") {
    return storageErr("VALIDATION", `Asset ${label} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return storageOk(null);
  if (trimmed.length > maxLength) {
    return storageErr("VALIDATION", `Asset ${label} exceeds ${maxLength} characters`);
  }
  return storageOk(trimmed);
}

function isUnsafeAssetSource(source: string): boolean {
  if (/[\0\\]/.test(source) || source.includes("..")) return true;
  if (source.startsWith("/") || source.startsWith("~")) return true;
  if (/^[a-zA-Z]:[\\/]/.test(source)) return true;
  return /^(file|javascript|data|vbscript):/i.test(source);
}

function isOptionalDimension(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_COORDINATE);
}

function normalizeBytes(draft: ProjectAssetDraft): StorageResult<{
  bytes: Uint8Array;
  mimeType: PreparedProjectAsset["mimeType"];
  width: number | null;
  height: number | null;
}> {
  const mime = draft.mimeType?.trim().toLowerCase() ?? null;
  if (mime !== null && !ALLOWED_MIME.has(mime)) {
    return storageErr("VALIDATION", `Unsupported asset MIME type "${draft.mimeType}"`);
  }

  if (mime?.startsWith("font/")) {
    const font = inspectFontFile(draft.bytes);
    if (!font.ok) return storageErr("VALIDATION", `${font.code}: ${font.detail}`);
    return storageOk({ bytes: draft.bytes, mimeType: font.info.outlines === "cff" ? "font/otf" : "font/ttf", width: null, height: null });
  }

  const head = new TextDecoder()
    .decode(draft.bytes.subarray(0, Math.min(draft.bytes.byteLength, 512)))
    .trimStart()
    .toLowerCase();
  const looksSvg =
    head.startsWith("<svg") || head.startsWith("<?xml") || head.startsWith("<!doctype") || head.startsWith("<!--");

  if (mime === "image/svg+xml" || (mime === null && looksSvg)) {
    if (!looksSvg && mime === "image/svg+xml") {
      return storageErr("VALIDATION", "Declared SVG does not contain an <svg> document");
    }
    return normalizeSvg(draft);
  }

  if (looksSvg && (mime === "image/png" || mime === "image/jpeg" || mime === "image/gif")) {
    return storageErr("VALIDATION", `Declared ${mime} does not match SVG contents`);
  }

  const image = validateImage(draft.bytes);
  if (!image.ok || !image.info) {
    return storageErr("VALIDATION", image.errors[0] ?? "Image failed validation");
  }
  if (mime !== null && mime !== image.info.mime_type) {
    return storageErr(
      "VALIDATION",
      `Declared ${mime} does not match ${image.info.mime_type} contents`,
    );
  }
  if (
    (draft.width != null && draft.width !== image.info.width) ||
    (draft.height != null && draft.height !== image.info.height)
  ) {
    return storageErr("VALIDATION", "Declared image dimensions do not match the file");
  }
  return storageOk({
    bytes: draft.bytes,
    mimeType: image.info.mime_type,
    width: image.info.width,
    height: image.info.height,
  });
}

function normalizeSvg(draft: ProjectAssetDraft): StorageResult<{
  bytes: Uint8Array;
  mimeType: "image/svg+xml";
  width: number | null;
  height: number | null;
}> {
  const text = new TextDecoder().decode(draft.bytes);
  const secretErr = assertNoSecretLeakage(text, "asset.svg");
  if (secretErr) return { ok: false, error: secretErr };
  const sanitized = sanitizeSvg(text);
  if (!sanitized.svg || sanitized.diagnostics.some((item) => item.severity === "unsupported")) {
    return storageErr(
      "VALIDATION",
      sanitized.diagnostics[0]?.message ?? "SVG was rejected",
    );
  }
  if (!validateSvgXml(sanitized.svg)) {
    return storageErr("VALIDATION", "SVG failed structural validation");
  }
  const bytes = new TextEncoder().encode(sanitized.svg);
  if (bytes.byteLength > MAX_ASSET_BYTES) {
    return storageErr("VALIDATION", "Sanitized SVG exceeds MAX_ASSET_BYTES");
  }
  const width = draft.width ?? null;
  const height = draft.height ?? null;
  if ((width == null) !== (height == null)) {
    return storageErr("VALIDATION", "SVG dimensions must include both width and height");
  }
  if (!isOptionalDimension(width) || !isOptionalDimension(height)) {
    return storageErr("VALIDATION", "SVG dimensions are outside the allowed range");
  }
  return storageOk({
    bytes,
    mimeType: "image/svg+xml",
    width,
    height,
  });
}

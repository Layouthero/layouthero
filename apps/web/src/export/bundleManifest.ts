// Hashed manifest for the web bundle and the React project zip (M4-03.01).
// Pure and deterministic: files sorted by path, hashes over the exact bytes, no timestamps.
import { sha256HexSync } from "@layouthero/core";

export interface ManifestInputFile {
  path: string;
  bytes: Uint8Array;
  mimeType: string;
  license?: string;
  source?: string;
}

export interface BundleManifestFile {
  path: string;
  sha256: string;
  size: number;
  mimeType: string;
  license?: string;
  source?: string;
}

export interface BundleManifest {
  schema: "layouthero.bundle-manifest/1";
  documentId: string;
  revision: number;
  title: string;
  /** manifest.json is not listed in itself. */
  files: BundleManifestFile[];
}

const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

export function buildBundleManifest(
  meta: { documentId: string; revision: number; title: string },
  files: readonly ManifestInputFile[],
): BundleManifest {
  const seen = new Set<string>();
  const listed: BundleManifestFile[] = [];
  for (const file of [...files].sort(byPath)) {
    if (seen.has(file.path)) continue; // identical content at an identical hashed path
    seen.add(file.path);
    listed.push({
      path: file.path,
      sha256: sha256HexSync(file.bytes),
      size: file.bytes.byteLength,
      mimeType: file.mimeType,
      ...(file.license ? { license: file.license } : {}),
      ...(file.source ? { source: file.source } : {}),
    });
  }
  return { schema: "layouthero.bundle-manifest/1", ...meta, files: listed };
}

export function serializeBundleManifest(manifest: BundleManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export interface ManifestVerification {
  ok: boolean;
  problems: string[];
}

/** Checks every listed file against its bytes and flags unlisted files. */
export function verifyBundleManifest(manifest: BundleManifest, files: readonly { path: string; bytes: Uint8Array }[]): ManifestVerification {
  const problems: string[] = [];
  const actual = new Map(files.filter((f) => f.path !== "manifest.json").map((f) => [f.path, f.bytes]));
  for (const entry of manifest.files) {
    const bytes = actual.get(entry.path);
    if (!bytes) {
      problems.push(`missing: ${entry.path}`);
      continue;
    }
    if (bytes.byteLength !== entry.size) problems.push(`size mismatch: ${entry.path}`);
    if (sha256HexSync(bytes) !== entry.sha256) problems.push(`hash mismatch: ${entry.path}`);
    actual.delete(entry.path);
  }
  for (const path of actual.keys()) problems.push(`unlisted: ${path}`);
  return { ok: problems.length === 0, problems };
}

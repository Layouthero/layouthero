import { packArchive, type AssetManifest, type Document } from "@layouthero/core";
import type { LoadedAsset } from "../storage/index.ts";

/** Packs a document, its images and its brief: the one way the app writes a `.lhproj`. */
export async function packProject(
  document: Document,
  assets: readonly LoadedAsset[],
  brief?: unknown,
): Promise<{ ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; detail?: string }> {
  const assetBytes: Record<string, Uint8Array> = {};
  const manifest: AssetManifest = { assets: {} };
  for (const asset of assets) {
    assetBytes[asset.sha256] = asset.bytes;
    manifest.assets[asset.sha256] = {
      sha256: asset.sha256,
      mime_type: asset.mimeType,
      byte_size: asset.byteSize,
      dimensions: { width: asset.width ?? 0, height: asset.height ?? 0 },
      license: asset.license ?? undefined,
      source: asset.source ?? undefined,
    };
  }
  const packed = await packArchive({ document, assets: assetBytes, manifest, ...(brief ? { brief } : {}) } as Parameters<typeof packArchive>[0]);
  if (!packed.ok || !packed.bytes || packed.bytes.byteLength === 0) {
    const detail = packed.errors.join(", ");
    return { ok: false, ...(detail ? { detail } : {}) };
  }
  const bytes = new Uint8Array(packed.bytes.byteLength);
  bytes.set(packed.bytes);
  return { ok: true, bytes };
}

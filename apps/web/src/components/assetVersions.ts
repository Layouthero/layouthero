// X.03 — versions of a raster asset. A smaller copy is a second content-addressed asset; the bytes
// it was made from stay stored under their own SHA-256. The link between them is kept in the asset
// record's existing provenance field (`source`), so no document or storage format changes, and
// switching a layer between versions is an ordinary command (one undo step).
import { imagePaints, instanceValueUses, type Document, type FillPaint, type Node, type NodeSurface, type Operation } from "@layouthero/core";

export const VERSION_SOURCE_PREFIX = "derived-from:sha256:";
const MARKER = /^derived-from:sha256:([0-9a-f]{64})(?: \| ([\s\S]*))?$/;
const MAX_SOURCE_LENGTH = 500;

export function parentOfSource(source: string | null | undefined): string | null {
  return source ? (MARKER.exec(source)?.[1] ?? null) : null;
}

/** Provenance of a copy made from `parent`: the link, then whatever the parent's source already said. */
export function versionSource(parent: string, parentSource: string | null | undefined): string {
  const inherited = parentSource ? (parentOfSource(parentSource) ? (MARKER.exec(parentSource)![2] ?? "") : parentSource) : "";
  const full = `${VERSION_SOURCE_PREFIX}${parent}${inherited ? ` | ${inherited}` : ""}`;
  return full.slice(0, MAX_SOURCE_LENGTH).trim();
}

interface Versioned {
  sha256: string;
  source?: string | undefined;
}

/** The asset and everything made from the same original, the original (or oldest kept copy) first. */
export function versionFamily<T extends Versioned>(assets: readonly T[], sha256: string): T[] {
  const bySha = new Map(assets.map((asset) => [asset.sha256, asset]));
  const rootOf = (start: string): string => {
    const seen = new Set<string>();
    let current = start;
    while (!seen.has(current)) {
      seen.add(current);
      const parent = parentOfSource(bySha.get(current)?.source);
      if (!parent) break;
      current = parent; // a removed parent still names the family
    }
    return current;
  };
  const root = rootOf(sha256);
  return assets
    .filter((asset) => rootOf(asset.sha256) === root)
    .sort((a, b) => Number(b.sha256 === root) - Number(a.sha256 === root) || a.sha256.localeCompare(b.sha256));
}

const allNodes = (document: Document): Node[] => [
  ...document.manifest.pages.flatMap((page) => page.nodes),
  ...document.components.flatMap((component) => component.nodes),
];

/**
 * True when a layer draws one of these pictures at its natural pixel size (image fill "crop" or
 * "tile"), so changing the pixel dimensions would change what the design looks like.
 */
export function drawnAtNaturalSize(document: Document, shas: ReadonlySet<string>): boolean {
  return allNodes(document).some((node) =>
    imagePaints(node.surface).some(
      (paint) => shas.has(paint.asset_ref) && (paint.scale_mode === "crop" || paint.scale_mode === "tile"),
    ) || naturalSizeInOverrides(node, shas),
  );
}

/** A look value of an instance whose image paint is drawn at its natural size. */
function naturalSizeInOverrides(node: Node, shas: ReadonlySet<string>): boolean {
  const seen = new Set<unknown>();
  const walk = (value: unknown): boolean => {
    if (value === null || typeof value !== "object" || seen.has(value)) return false;
    seen.add(value);
    if (Array.isArray(value)) return value.some(walk);
    const record = value as Record<string, unknown>;
    if (record.kind === "image" && typeof record.asset_ref === "string" && shas.has(record.asset_ref)
      && (record.scale_mode === "crop" || record.scale_mode === "tile")) return true;
    return Object.values(record).some(walk);
  };
  return walk(node.overrides);
}

export interface VersionSwitch {
  operations: Operation[];
  /** Layers that now read the chosen version. */
  changed: number;
  /** Layers that keep the other version: locked, or inside a component definition. */
  kept: number;
}

const isRecordValue = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The value with every `asset_ref` of `from` pointed at `to`; undefined when nothing changed. */
function rewriteAssetRefs(value: unknown, from: ReadonlySet<string>, to: string): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((child) => {
      const rewritten = rewriteAssetRefs(child, from, to);
      changed ||= rewritten !== undefined;
      return rewritten ?? child;
    });
    return changed ? next : undefined;
  }
  if (!isRecordValue(value)) return undefined;
  let changed = false;
  const next = Object.fromEntries(
    Object.entries(value).map(([key, child]) => {
      if (key === "asset_ref" && typeof child === "string" && from.has(child)) {
        changed = true;
        return [key, to];
      }
      const rewritten = rewriteAssetRefs(child, from, to);
      changed ||= rewritten !== undefined;
      return [key, rewritten ?? child];
    }),
  );
  return changed ? next : undefined;
}

/** Points every page layer that reads one of `from` at `to`. Pure: the caller applies the batch. */
export function switchVersion(document: Document, from: ReadonlySet<string>, to: string): VersionSwitch {
  const result: VersionSwitch = { operations: [], changed: 0, kept: 0 };
  const uses = (node: Node) =>
    (node.asset_ref != null && from.has(node.asset_ref)) ||
    imagePaints(node.surface).some((paint) => from.has(paint.asset_ref)) ||
    instanceValueUses(node.overrides).assets.some((hash) => from.has(hash));
  for (const page of document.manifest.pages) {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const locked = (node: Node): boolean => {
      const seen = new Set<string>();
      let current: Node | undefined = node;
      while (current && !seen.has(current.id.value)) {
        if (current.locked) return true;
        seen.add(current.id.value);
        current = current.parent_id ? byId.get(current.parent_id.value) : undefined;
      }
      return false;
    };
    for (const node of page.nodes) {
      if (!uses(node)) continue;
      if (locked(node)) {
        result.kept += 1;
        continue;
      }
      const patch: { asset_ref?: string; surface?: NodeSurface } = {};
      if (node.asset_ref != null && from.has(node.asset_ref)) patch.asset_ref = to;
      if (imagePaints(node.surface).some((paint) => from.has(paint.asset_ref))) {
        const moved = <T extends FillPaint>(paint: T): T => (paint.kind === "image" && from.has(paint.asset_ref) ? { ...paint, asset_ref: to } : paint);
        const { fills, strokes } = node.surface!;
        patch.surface = {
          ...node.surface,
          ...(fills ? { fills: fills.map((fill) => ({ ...fill, paint: moved(fill.paint) })) } : {}),
          ...(strokes ? { strokes: strokes.map((stroke) => (stroke.paint ? { ...stroke, paint: moved(stroke.paint) } : stroke)) } : {}),
        };
      }
      if (Object.keys(patch).length > 0) result.operations.push({ kind: "UpdateNode", id: node.id, patch } as Operation);
      // An instance's look values name the picture too: each changed value is set on its own.
      for (const [key, value] of Object.entries(node.overrides)) {
        const rewritten = rewriteAssetRefs(value, from, to)
          ?? (key.endsWith(".asset_ref") && typeof value === "string" && from.has(value) ? to : undefined);
        if (rewritten !== undefined) {
          result.operations.push({ kind: "SetOverride", instance_id: node.id, key, value: rewritten } as Operation);
        }
      }
      result.changed += 1;
    }
  }
  result.kept += document.components.flatMap((component) => component.nodes).filter(uses).length;
  return result;
}

/**
 * EXIF orientation of a JPEG (1 when absent or not a JPEG). The engine draws the stored pixels, a
 * canvas applies the rotation, so re-encoding a rotated photo would turn it on the canvas.
 */
export function jpegOrientation(bytes: Uint8Array): number {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.byteLength && view.getUint8(offset) === 0xff) {
    const marker = view.getUint8(offset + 1);
    const length = view.getUint16(offset + 2);
    if (marker === 0xda) break;
    // APP1 "Exif\0\0", then a TIFF header and IFD0.
    if (marker === 0xe1 && offset + 18 <= bytes.byteLength && view.getUint32(offset + 4) === 0x45786966) {
      const tiff = offset + 10;
      const little = view.getUint16(tiff) === 0x4949;
      const ifd = tiff + view.getUint32(tiff + 4, little);
      if (ifd + 2 > bytes.byteLength) return 1;
      const count = view.getUint16(ifd, little);
      for (let i = 0; i < count; i += 1) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > bytes.byteLength) return 1;
        if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little);
      }
      return 1;
    }
    offset += 2 + length;
  }
  return 1;
}

export interface EncodedImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

/**
 * Re-encodes a PNG or JPEG with the browser's own encoder, keeping its type and proportions.
 * `maxSide` shrinks the longer side; `quality` applies to JPEG only.
 */
export async function encodeImage(
  bytes: Uint8Array,
  mimeType: "image/png" | "image/jpeg",
  maxSide: number | null,
  quality: number,
): Promise<EncodedImage> {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") {
    throw new Error("UNSUPPORTED");
  }
  const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: mimeType }));
  try {
    const scale = maxSide === null ? 1 : Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("UNSUPPORTED");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: mimeType, quality });
    if (blob.type !== mimeType) throw new Error("UNSUPPORTED");
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
  } finally {
    bitmap.close();
  }
}

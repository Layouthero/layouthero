import type { AssetUsage } from "./assetUsages.ts";

/** A name made from the hash, given to placed pictures by earlier versions. */
const FROM_HASH = /^asset-[0-9a-f]{8}$/i;

/**
 * What people call each picture: the layer that shows it, or "Picture 1" when no layer does.
 * Every name is given once, so buttons can say which picture they mean.
 */
export function assetNames(
  assets: readonly { sha256: string }[],
  usages: ReadonlyMap<string, readonly AssetUsage[]>,
  unnamed: (n: number) => string,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const taken = new Set<string>();
  const give = (sha256: string, name: string) => {
    names.set(sha256, name);
    taken.add(name);
  };
  for (const { sha256 } of assets) {
    const layer = usages.get(sha256)?.find((usage) => usage.nodeName.trim() && !FROM_HASH.test(usage.nodeName.trim()));
    if (!layer) continue;
    const base = layer.nodeName.trim();
    let name = base;
    for (let n = 2; taken.has(name); n += 1) name = `${base} (${n})`;
    give(sha256, name);
  }
  let n = 1;
  for (const { sha256 } of assets) {
    if (names.has(sha256)) continue;
    while (taken.has(unnamed(n))) n += 1;
    give(sha256, unnamed(n));
  }
  return names;
}

const FORMATS: Record<string, string> = { "image/png": "PNG", "image/jpeg": "JPEG", "image/svg+xml": "SVG" };

/** The format as people know it; an unknown type stays as it is. */
export const assetFormat = (mimeType: string): string => FORMATS[mimeType] ?? mimeType;

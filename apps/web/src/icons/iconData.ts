// V5-F09: the data of the icon sets in the editor. The files come from the app's own address, only when somebody
// opens the icons, and each one that was read is kept in the browser for work without a network.
import { lucideSet, phosphorSet, type IconSet } from "@layouthero/core";
import lucideFile from "../../../../packages/core/data/icons/lucide.json?url";
import phosphorFile from "../../../../packages/core/data/icons/phosphor.json?url";
import thinFile from "../../../../packages/core/data/icons/phosphor-thin.json?url";
import lightFile from "../../../../packages/core/data/icons/phosphor-light.json?url";
import regularFile from "../../../../packages/core/data/icons/phosphor-regular.json?url";
import boldFile from "../../../../packages/core/data/icons/phosphor-bold.json?url";
import fillFile from "../../../../packages/core/data/icons/phosphor-fill.json?url";

export const ICON_CACHE = "layouthero-icons-v1";
export const PHOSPHOR_WEIGHT_FILES: Readonly<Record<string, string>> = { thin: thinFile, light: lightFile, regular: regularFile, bold: boldFile, fill: fillFile };
const ALL_FILES: readonly string[] = [lucideFile, phosphorFile, ...Object.values(PHOSPHOR_WEIGHT_FILES)];

const read = new Map<string, unknown>();

async function store(): Promise<Cache | null> {
  try {
    return typeof caches === "undefined" ? null : await caches.open(ICON_CACHE);
  } catch {
    return null; // storage is closed to this page
  }
}

/** One data file: from memory, from what the browser kept, or from the app's own address. Null without all three. */
async function file(url: string): Promise<unknown> {
  if (read.has(url)) return read.get(url);
  const cache = await store();
  let data: unknown = null;
  try {
    const kept = await cache?.match(url);
    if (kept) data = await kept.json();
  } catch {
    data = null;
  }
  if (data === null) {
    try {
      const answer = await fetch(url);
      if (!answer.ok) return null;
      const copy = answer.clone();
      // A server that answers a missing file with its page fails here, and nothing is kept.
      data = await answer.json();
      await cache?.put(url, copy).catch(() => undefined);
    } catch {
      return null;
    }
  }
  read.set(url, data);
  return data;
}

/** What an older build of the app kept goes away. */
async function prune(): Promise<void> {
  const cache = await store();
  if (!cache) return;
  const now = new Set(ALL_FILES.map((url) => new URL(url, location.href).href));
  for (const request of await cache.keys()) {
    if (!now.has(request.url)) await cache.delete(request);
  }
}

export interface LoadedIcons {
  sets: IconSet[];
  /** Sets that could not be read: no network and nothing kept. */
  missing: string[];
}

/**
 * The sets that can be offered now, with the drawings of `weights` (and regular) of the set that has them.
 * A weight that cannot be read is left out; `IconSet.path` answers undefined for it.
 */
export async function loadIcons(weights: readonly string[] = []): Promise<LoadedIcons> {
  const wanted = [...new Set(["regular", ...weights])].filter((weight) => PHOSPHOR_WEIGHT_FILES[weight]);
  const [lucide, index, ...drawings] = await Promise.all([file(lucideFile), file(phosphorFile), ...wanted.map((weight) => file(PHOSPHOR_WEIGHT_FILES[weight]!))]);
  const sets: IconSet[] = [];
  const missing: string[] = [];
  if (lucide) sets.push(lucideSet(lucide));
  else missing.push("lucide");
  const byWeight: Record<string, unknown> = {};
  for (const [weight, url] of Object.entries(PHOSPHOR_WEIGHT_FILES)) {
    if (read.has(url)) byWeight[weight] = read.get(url);
  }
  if (index && drawings[0]) sets.push(phosphorSet(index, byWeight));
  else missing.push("phosphor");
  void prune().catch(() => undefined);
  return { sets, missing };
}

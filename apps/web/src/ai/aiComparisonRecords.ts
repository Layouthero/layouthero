// Where the last comparison of two models of each project is stored (see aiComparisonStore.ts, which knows
// what is in a record). Apart from it, because deleting a project must not load the AI code.
import * as React from "react";
import { safeStorageGet, safeStorageRemove, safeStorageSet } from "../preferences.ts";

export const AI_COMPARISONS_KEY = "layouthero:ai-comparisons-v1";

type Records = Readonly<Record<string, unknown>>;

const NONE: readonly string[] = [];
const listeners = new Set<() => void>();
let cache: { raw: string | null; all: Records; ids: readonly string[] } = { raw: null, all: {}, ids: NONE };

function read() {
  const raw = safeStorageGet(AI_COMPARISONS_KEY);
  if (raw === cache.raw) return cache;
  let all: Records = {};
  try {
    const stored: unknown = JSON.parse(raw ?? "null");
    if (typeof stored === "object" && stored !== null && !Array.isArray(stored)) all = stored as Records;
  } catch {
    // Unreadable: treated as empty, replaced by the next write.
  }
  const ids = Object.keys(all);
  cache = { raw, all, ids: ids.length > 0 ? ids : NONE };
  return cache;
}

/** By project id. The content is untrusted. */
export const readComparisonRecords = (): Records => read().all;

/** False when the browser refused to change its storage. */
export function writeComparisonRecords(all: Records): boolean {
  const stored = Object.keys(all).length === 0 ? safeStorageRemove(AI_COMPARISONS_KEY) : safeStorageSet(AI_COMPARISONS_KEY, JSON.stringify(all));
  for (const listener of [...listeners]) listener();
  return stored;
}

/** False when the browser refused to change its storage. */
export function forgetComparison(projectId: string): boolean {
  const { [projectId]: kept, ...rest } = read().all;
  return kept === undefined || writeComparisonRecords(rest);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Projects with a kept comparison. */
export function useComparisonProjects(): readonly string[] {
  return React.useSyncExternalStore(subscribe, () => read().ids, () => NONE);
}

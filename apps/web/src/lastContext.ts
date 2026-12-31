import type { Document } from "@layouthero/core";
import { safeStorageGet, safeStorageSet } from "./preferences";
import { selectionBlock } from "./canvas/selection.ts";
import { shownPage } from "./canvas/drawnRange.ts";

/**
 * UX02: per-device, per-document "last context" (stage, page, camera, selection IDs).
 *
 * This is a device preference like the tutorial record: it lives in localStorage next to the
 * other preferences, is keyed by project ID, and is never written into the document, the
 * history or a revision. Every read and write tolerates a throwing/unavailable storage.
 */
export const LAST_CONTEXT_STORAGE_KEY = "layouthero:last-context-v1";

export const STAGE_KEYS = ["plan", "explore", "design", "review", "deliver"] as const;
export type StageKey = (typeof STAGE_KEYS)[number];

export interface LastCamera {
  x: number;
  y: number;
  zoom: number;
}

export interface LastContext {
  stage: StageKey;
  /** Design page the camera and selection belong to. */
  pageId?: string;
  camera?: LastCamera;
  selection?: string[];
  updatedAt: number;
}

type LastContextStore = Record<string, LastContext>;

/** Bound the preference record so it cannot grow without limit. */
const MAX_RECORDS = 100;
const MAX_SELECTION = 500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStage(value: unknown): value is StageKey {
  return typeof value === "string" && (STAGE_KEYS as readonly string[]).includes(value);
}

function parseCamera(value: unknown): LastCamera | undefined {
  if (!isRecord(value)) return undefined;
  const { x, y, zoom } = value;
  if (typeof x !== "number" || typeof y !== "number" || typeof zoom !== "number") return undefined;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom) || zoom <= 0) return undefined;
  return { x, y, zoom };
}

function parseRecord(value: unknown): LastContext | null {
  if (!isRecord(value) || !isStage(value.stage)) return null;
  const record: LastContext = {
    stage: value.stage,
    updatedAt: typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) ? value.updatedAt : 0,
  };
  if (typeof value.pageId === "string" && value.pageId.length > 0) {
    record.pageId = value.pageId;
    const camera = parseCamera(value.camera);
    if (camera) record.camera = camera;
    if (Array.isArray(value.selection)) {
      record.selection = value.selection
        .filter((id): id is string => typeof id === "string" && id.length > 0)
        .slice(0, MAX_SELECTION);
    }
  }
  return record;
}

function readStore(): LastContextStore {
  const raw = safeStorageGet(LAST_CONTEXT_STORAGE_KEY);
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const store: LastContextStore = {};
    for (const [projectId, value] of Object.entries(parsed)) {
      const record = projectId.length > 0 ? parseRecord(value) : null;
      if (record) store[projectId] = record;
    }
    return store;
  } catch {
    return {};
  }
}

function writeStore(store: LastContextStore): void {
  const entries = Object.entries(store);
  if (entries.length > MAX_RECORDS) {
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    store = Object.fromEntries(entries.slice(0, MAX_RECORDS));
  }
  safeStorageSet(LAST_CONTEXT_STORAGE_KEY, JSON.stringify(store));
}

/** Drops the remembered view of a permanently deleted project. */
export function forgetLastContext(projectId: string): void {
  const store = readStore();
  if (!(projectId in store)) return;
  delete store[projectId];
  writeStore(store);
}

export function readLastContext(projectId: string): LastContext | null {
  if (!projectId) return null;
  const record = readStore()[projectId];
  return record ? { ...record } : null;
}

export interface LastContextPatch {
  stage: StageKey;
  pageId?: string;
  camera?: LastCamera;
  selection?: readonly string[];
}

/**
 * Merge a patch into the project's record. Camera and selection belong to one page: a patch for
 * another page drops the stored camera/selection first, and a stage-only patch keeps them.
 */
export function saveLastContext(projectId: string, patch: LastContextPatch): void {
  if (!projectId) return;
  const store = readStore();
  const previous = store[projectId];
  const samePage = previous?.pageId !== undefined && previous.pageId === patch.pageId;
  const next: LastContext = {
    stage: patch.stage,
    updatedAt: Date.now(),
  };
  const pageId = patch.pageId ?? previous?.pageId;
  if (pageId) {
    next.pageId = pageId;
    const keep = patch.pageId === undefined || samePage;
    const camera = patch.camera ?? (keep ? previous?.camera : undefined);
    const selection = patch.selection ? [...patch.selection] : keep ? previous?.selection : undefined;
    if (camera) next.camera = camera;
    if (selection) next.selection = selection.slice(0, MAX_SELECTION);
  }
  store[projectId] = next;
  writeStore(store);
}

export interface LastContextTarget {
  path: string;
  /** True when the remembered Design page is gone and another page was chosen instead. */
  recovered: boolean;
}

/**
 * Generic `/p/:projectId` resolution: the remembered stage/page when still valid, otherwise Design
 * on the first page. A document without pages opens Plan (always a valid route, never loops).
 */
export function resolveGenericTarget(
  projectId: string,
  document: Document,
  record: LastContext | null,
): LastContextTarget {
  const base = `/p/${encodeURIComponent(projectId)}`;
  const pages = document.manifest.pages;
  const first = pages[0]?.id.value;
  if (record && record.stage !== "design") {
    return { path: `${base}/${record.stage}`, recovered: false };
  }
  if (!first) return { path: `${base}/plan`, recovered: false };
  const remembered = record?.pageId;
  const valid = remembered !== undefined && pages.some((page) => page.id.value === remembered);
  const pageId = valid ? remembered : first;
  const recovered = record?.stage === "design" && remembered !== undefined && !valid;
  return { path: `${base}/design/${encodeURIComponent(pageId)}`, recovered };
}

/** Selection IDs from the record that still exist and are selectable on this page. */
export function restorableSelection(
  document: Document,
  pageId: string,
  record: LastContext | null,
): string[] {
  if (!record || record.pageId !== pageId || !record.selection) return [];
  const page = document.manifest.pages.find((entry) => entry.id.value === pageId);
  if (!page) return [];
  const shown = shownPage(document, page);
  return record.selection.filter((id) => selectionBlock(shown, id).ok);
}

/** Design stage link target: the remembered page when present, else the first-page alias. */
export function designStagePath(projectId: string): string {
  const base = `/p/${encodeURIComponent(projectId)}/design`;
  const pageId = readLastContext(projectId)?.pageId;
  return pageId ? `${base}/${encodeURIComponent(pageId)}` : `${base}/overview`;
}

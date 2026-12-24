// RS20 — mobile interruption: background, rotation, memory discard and resume without relying on
// a close/unload event. Every committed edit is written through to a two-slot checkpoint store;
// an in-flight pen gesture is never persisted and never commits after an interruption.
// Pure logic for a future phone/tablet host. No device, OS lifecycle or store is involved here.
import { createHash } from "node:crypto";
import { fromJson, type Document } from "@layouthero/core";
import { addAnchor, createPath, type PathAnchor, type VectorPath } from "@layouthero/renderer";
import {
  applyCanvasGesture,
  createSuspendableEditSession,
  resumeSuspendableEditSession,
  type CanvasViewportState,
  type Gesture,
  type McpResult,
  type SuspendableEditSession,
} from "./tablet";

export type CheckpointSlot = "a" | "b";

/** Durable key-value slots. write may throw part-way; a torn slot is detected by its checksum. */
export interface CheckpointPort {
  read(slot: CheckpointSlot): string | null;
  write(slot: CheckpointSlot, value: string): void;
}

export class MemoryCheckpointPort implements CheckpointPort {
  private readonly slots = new Map<CheckpointSlot, string>();
  private failure: "throw" | "torn" | null = null;

  /** The next write fails: `torn` stores half the bytes first, `throw` stores nothing. */
  failNextWrite(mode: "throw" | "torn"): void {
    this.failure = mode;
  }

  read(slot: CheckpointSlot): string | null {
    return this.slots.get(slot) ?? null;
  }

  write(slot: CheckpointSlot, value: string): void {
    const mode = this.failure;
    if (mode) {
      this.failure = null;
      if (mode === "torn") this.slots.set(slot, value.slice(0, Math.floor(value.length / 2)));
      throw new Error("storage write interrupted");
    }
    this.slots.set(slot, value);
  }

  corrupt(slot: CheckpointSlot, value: string): void {
    this.slots.set(slot, value);
  }
}

export interface PointF {
  x: number;
  y: number;
}

export interface MobileCheckpoint {
  v: 1;
  generation: number;
  revision: number;
  activePageId: string;
  viewport: CanvasViewportState;
  /** Output of SuspendableEditSession.suspend(): document JSON plus undo/redo cursor. */
  session: string;
  paths: VectorPath[];
  openPathId: string | null;
  committedStrokes: string[];
}

interface StoredRecord {
  body: string;
  sha256: string;
}

function sha(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function encodeRecord(checkpoint: MobileCheckpoint): string {
  const body = JSON.stringify(checkpoint);
  const record: StoredRecord = { body, sha256: sha(body) };
  return JSON.stringify(record);
}

function decodeRecord(raw: string | null): MobileCheckpoint | null {
  if (raw === null) return null;
  try {
    const record = JSON.parse(raw) as StoredRecord;
    if (typeof record.body !== "string" || sha(record.body) !== record.sha256) return null;
    const checkpoint = JSON.parse(record.body) as MobileCheckpoint;
    if (checkpoint.v !== 1 || !Number.isInteger(checkpoint.generation)) return null;
    return checkpoint;
  } catch {
    return null;
  }
}

export type LifecycleEvent =
  | "background"
  | "freeze"
  | "memory-warning"
  | "orientation-change"
  | "pointer-cancel"
  | "discard"
  | "resume";

export interface InFlightGesture {
  strokeId: string;
  pointerId: number;
  points: PointF[];
}

export interface MobileSessionStatus {
  revision: number;
  persistedRevision: number;
  persistedGeneration: number;
  activePageId: string;
  viewport: CanvasViewportState;
  gestureActive: boolean;
  pathCount: number;
  openPathAnchors: number;
  lastPersistError: string | null;
  discarded: boolean;
}

export interface MobileEditSession {
  readonly edit: SuspendableEditSession;
  readDocument(): Document;
  moveNodeBy(nodeId: string, dx: number, dy: number): McpResult<{ revision: number; persisted: boolean }>;
  undo(): McpResult<{ revision: number; persisted: boolean }>;
  redo(): McpResult<{ revision: number; persisted: boolean }>;
  setActivePage(pageId: string): McpResult<{ persisted: boolean }>;
  applyCamera(gesture: Gesture): McpResult<{ persisted: boolean }>;
  penBegin(strokeId: string, pointerId: number, point: PointF): McpResult;
  penMove(strokeId: string, point: PointF): McpResult;
  /** Commit the stroke as one anchor of the open path (or a new path when none is open). */
  penEnd(strokeId: string): McpResult<{ pathId: string; anchors: number; persisted: boolean }>;
  closeOpenPath(): McpResult<{ persisted: boolean }>;
  lifecycle(event: LifecycleEvent): { cancelledGesture: string | null; persisted: boolean };
  paths(): VectorPath[];
  status(): MobileSessionStatus;
}

const DEFAULT_VIEWPORT: CanvasViewportState = { zoom: 1, panX: 0, panY: 0 };

interface Init {
  document: Document;
  port: CheckpointPort;
  activePageId?: string;
  viewport?: CanvasViewportState;
  paths?: VectorPath[];
  openPathId?: string | null;
  committedStrokes?: string[];
  history?: ReturnType<SuspendableEditSession["store"]["exportHistory"]>;
  generation?: number;
}

function build(init: Init): MobileEditSession {
  const edit = createSuspendableEditSession({ document: init.document, history: init.history });
  const pages = () => edit.readDocument().manifest.pages;
  let activePageId = init.activePageId ?? pages()[0]!.id.value;
  let viewport: CanvasViewportState = { ...(init.viewport ?? DEFAULT_VIEWPORT) };
  let paths: VectorPath[] = (init.paths ?? []).map((p) => structuredClone(p));
  let openPathId: string | null = init.openPathId ?? null;
  const committed = new Set<string>(init.committedStrokes ?? []);
  let gesture: InFlightGesture | null = null;
  let generation = init.generation ?? 0;
  let persistedRevision = generation > 0 ? edit.store.getRevision() : 0;
  let lastError: string | null = null;
  let discarded = false;

  function persist(): boolean {
    const next = generation + 1;
    const checkpoint: MobileCheckpoint = {
      v: 1,
      generation: next,
      revision: edit.store.getRevision(),
      activePageId,
      viewport: { ...viewport },
      session: edit.suspend().checkpoint,
      paths: structuredClone(paths),
      openPathId,
      committedStrokes: [...committed],
    };
    // Alternate slots so a torn write only ever damages the older of the two copies.
    const slot: CheckpointSlot = next % 2 === 1 ? "a" : "b";
    try {
      init.port.write(slot, encodeRecord(checkpoint));
      generation = next;
      persistedRevision = checkpoint.revision;
      lastError = null;
      return true;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      return false;
    }
  }

  const dead = (): McpResult<never> | null =>
    discarded ? { ok: false, code: "SESSION_DISCARDED", reason: "session was discarded by the OS; restore it" } : null;

  function editResult(result: McpResult<{ revision: number }>): McpResult<{ revision: number; persisted: boolean }> {
    if (!result.ok) return result;
    return { ok: true, detail: { revision: result.detail.revision, persisted: persist() } };
  }

  if (generation === 0) persist();

  return {
    edit,
    readDocument: () => edit.readDocument(),
    moveNodeBy(nodeId, dx, dy) {
      return dead() ?? editResult(edit.moveNodeBy(nodeId, dx, dy));
    },
    undo() {
      return dead() ?? editResult(edit.undo());
    },
    redo() {
      return dead() ?? editResult(edit.redo());
    },
    setActivePage(pageId) {
      const gone = dead();
      if (gone) return gone;
      if (!pages().some((page) => page.id.value === pageId)) {
        return { ok: false, code: "PAGE_NOT_FOUND", reason: `page '${pageId}' not found` };
      }
      activePageId = pageId;
      return { ok: true, detail: { persisted: persist() } };
    },
    applyCamera(next) {
      const gone = dead();
      if (gone) return gone;
      viewport = applyCanvasGesture(viewport, next).viewport;
      return { ok: true, detail: { persisted: persist() } };
    },
    penBegin(strokeId, pointerId, point) {
      const gone = dead();
      if (gone) return gone;
      if (committed.has(strokeId)) {
        return { ok: false, code: "STROKE_ALREADY_COMMITTED", reason: `stroke '${strokeId}' was already committed` };
      }
      if (gesture) return { ok: false, code: "GESTURE_IN_PROGRESS", reason: "another pen gesture is in progress" };
      gesture = { strokeId, pointerId, points: [{ ...point }] };
      return { ok: true, detail: {} };
    },
    penMove(strokeId, point) {
      const gone = dead();
      if (gone) return gone;
      if (!gesture || gesture.strokeId !== strokeId) {
        return { ok: false, code: "NO_ACTIVE_GESTURE", reason: `no active gesture '${strokeId}'` };
      }
      gesture.points.push({ ...point });
      return { ok: true, detail: {} };
    },
    penEnd(strokeId) {
      const gone = dead();
      if (gone) return gone;
      if (committed.has(strokeId)) {
        return { ok: false, code: "STROKE_ALREADY_COMMITTED", reason: `stroke '${strokeId}' was already committed` };
      }
      if (!gesture || gesture.strokeId !== strokeId) {
        // Pointer-up after an interruption, or for a stroke this session never saw: no commit.
        return { ok: false, code: "NO_ACTIVE_GESTURE", reason: `no active gesture '${strokeId}'` };
      }
      const end = gesture.points[gesture.points.length - 1]!;
      const anchor: PathAnchor = { id: `anchor-${strokeId}`, x: end.x, y: end.y, inHandle: null, outHandle: null, type: "corner" };
      const open = openPathId ? paths.find((path) => path.id === openPathId) : undefined;
      const result = open ? addAnchor(open, anchor) : createPath(`path-${strokeId}`, [anchor], false);
      if (!result.ok) {
        gesture = null;
        return { ok: false, code: "PATH_REJECTED", reason: result.diagnostics.map((d) => d.code).join(",") };
      }
      paths = open ? paths.map((path) => (path.id === result.path.id ? result.path : path)) : [...paths, result.path];
      openPathId = result.path.id;
      committed.add(strokeId);
      gesture = null;
      return { ok: true, detail: { pathId: result.path.id, anchors: result.path.anchors.length, persisted: persist() } };
    },
    closeOpenPath() {
      const gone = dead();
      if (gone) return gone;
      openPathId = null;
      return { ok: true, detail: { persisted: persist() } };
    },
    lifecycle(event) {
      const cancelled = gesture?.strokeId ?? null;
      switch (event) {
        case "background":
        case "freeze":
        case "memory-warning":
        case "orientation-change":
        case "pointer-cancel":
        case "discard":
          gesture = null;
          break;
        case "resume":
          break;
      }
      if (event === "resume" || discarded) return { cancelledGesture: cancelled, persisted: false };
      const persisted = persist();
      if (event === "discard") discarded = true;
      return { cancelledGesture: cancelled, persisted };
    },
    paths: () => structuredClone(paths),
    status: () => ({
      revision: edit.store.getRevision(),
      persistedRevision,
      persistedGeneration: generation,
      activePageId,
      viewport: { ...viewport },
      gestureActive: gesture !== null,
      pathCount: paths.length,
      openPathAnchors: openPathId ? (paths.find((p) => p.id === openPathId)?.anchors.length ?? 0) : 0,
      lastPersistError: lastError,
      discarded,
    }),
  };
}

export function createMobileEditSession(options: {
  document: Document;
  port: CheckpointPort;
  activePageId?: string;
}): MobileEditSession {
  return build({ ...options });
}

export interface RestoreInfo {
  generation: number;
  revision: number;
  activePageId: string;
  activePageFallback: boolean;
  invalidSlots: CheckpointSlot[];
}

/**
 * Rebuild a session from the newest valid checkpoint slot. A torn or tampered slot is skipped and
 * reported. The in-flight gesture of the killed session is not part of any checkpoint, so no
 * partial path can reappear.
 */
export function restoreMobileEditSession(
  port: CheckpointPort,
): McpResult<{ session: MobileEditSession; info: RestoreInfo }> {
  const invalidSlots: CheckpointSlot[] = [];
  const valid: MobileCheckpoint[] = [];
  for (const slot of ["a", "b"] as const) {
    const raw = port.read(slot);
    const checkpoint = decodeRecord(raw);
    if (checkpoint) {
      const resumed = resumeSuspendableEditSession(checkpoint.session);
      if (resumed.ok) {
        valid.push(checkpoint);
        continue;
      }
    }
    if (raw !== null) invalidSlots.push(slot);
  }
  const best = valid.sort((x, y) => y.generation - x.generation)[0];
  if (!best) return { ok: false, code: "NO_VALID_CHECKPOINT", reason: "no readable checkpoint slot" };
  const parsed = JSON.parse(best.session) as { document: string; history: Init["history"] };
  const document = fromJson(parsed.document);
  const pageExists = document.manifest.pages.some((page) => page.id.value === best.activePageId);
  const activePageId = pageExists ? best.activePageId : document.manifest.pages[0]!.id.value;
  const session = build({
    document,
    port,
    activePageId,
    viewport: best.viewport,
    paths: best.paths,
    openPathId: best.openPathId,
    committedStrokes: best.committedStrokes,
    history: parsed.history,
    generation: best.generation,
  });
  return {
    ok: true,
    detail: {
      session,
      info: {
        generation: best.generation,
        revision: best.revision,
        activePageId,
        activePageFallback: !pageExists,
        invalidSlots,
      },
    },
  };
}

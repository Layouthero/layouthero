// C7-02 / M8-01–M8-02 — tablet review/approval, touch and pen editing, mobile edits.
// Pure model logic shared by future native tablet/phone hosts. No native iPad or
// phone binary is built here. Reuses @layouthero/core commands, @layouthero/permissions
// and the @layouthero/renderer precision path model.
import {
  DocumentStore,
  createOwnerActor,
  fromJson,
  toJson,
  type Actor,
  type Document,
  type Geometry,
  type Operation,
} from "@layouthero/core";
import { createPermissionManager } from "@layouthero/permissions";
import {
  addAnchor,
  closePath,
  deleteAnchor,
  moveAnchor,
  moveHandle,
  openPath,
  setAnchorType,
  snapPoint,
  type PathAnchor,
  type PathResult,
  type SnapSettings,
  type SnapTarget,
  type VectorPath,
} from "@layouthero/renderer";

// --- Review and approval ---------------------------------------------------

export type ReviewDecision = "approved" | "rejected";

export interface ReviewRecord {
  id: string;
  decision: ReviewDecision;
  actorId: string;
  projectId: string;
  revision: number;
  briefRevision: string | null;
  note: string | null;
  timestamp: string;
  confirmed: true;
}

export type ReviewErrorCode =
  | "CONFIRMATION_REQUIRED"
  | "FORBIDDEN"
  | "ALREADY_DECIDED"
  | "INVALID_REVISION"
  | "STALE_REVISION";

export type ReviewResult =
  | { ok: true; record: ReviewRecord }
  | { ok: false; code: ReviewErrorCode; reason: string };

export interface ReviewSession {
  approve(input: { confirm: boolean; note?: string }): ReviewResult;
  reject(input: { confirm: boolean; note?: string }): ReviewResult;
  decision(): ReviewRecord | null;
  isPending(): boolean;
  /** Idle/navigation timeout must never auto-approve. */
  handleIdleTimeout(): { pending: true; autoApproved: false };
}

export function createReviewSession(options: {
  projectId: string;
  revision: number;
  actor: Actor;
  briefRevision?: string | null;
  now?: () => string;
}): ReviewSession {
  const permissions = createPermissionManager({
    actor_id: options.actor.id,
    actor_kind: options.actor.kind as "owner" | "editor" | "viewer" | "ai_agent" | "mcp_tool" | "plugin",
    project_id: { value: options.projectId },
  });
  const clock = options.now ?? (() => new Date().toISOString());
  let current: ReviewRecord | null = null;
  let rejectReason: string | null = null;

  function decide(decision: ReviewDecision, input: { confirm: boolean; note?: string }): ReviewResult {
    if (!Number.isInteger(options.revision) || options.revision < 1) {
      return { ok: false, code: "INVALID_REVISION", reason: "revision must be a positive integer" };
    }
    if (!permissions.can("write").ok) {
      return { ok: false, code: "FORBIDDEN", reason: `actor '${options.actor.id}' lacks write scope for approval` };
    }
    if (current !== null) {
      return { ok: false, code: "ALREADY_DECIDED", reason: "review was already decided" };
    }
    if (input.confirm !== true) {
      return { ok: false, code: "CONFIRMATION_REQUIRED", reason: "explicit confirmation is required" };
    }
    const record: ReviewRecord = {
      id: `review-${options.projectId}-${options.revision}`,
      decision,
      actorId: options.actor.id,
      projectId: options.projectId,
      revision: options.revision,
      briefRevision: options.briefRevision ?? null,
      note: input.note ?? null,
      timestamp: clock(),
      confirmed: true,
    };
    current = record;
    return { ok: true, record };
  }

  return {
    approve: (input) => decide("approved", input),
    reject: (input) => decide("rejected", input),
    decision: () => current,
    isPending: () => current === null,
    handleIdleTimeout() {
      rejectReason = "idle";
      void rejectReason;
      return { pending: true, autoApproved: false };
    },
  };
}

// --- M8-01.01 offline review copy, comment drafts and reconnect checks ------

export interface ReviewCommentDraft {
  id: string;
  text: string;
  revision: number;
  createdAt: string;
}

export interface ReviewReconnectState {
  connected: true;
  reviewedRevision: number;
  currentRevision: number;
  stale: boolean;
  actorId: string;
  actorKind: Actor["kind"];
  canApprove: boolean;
  code: "STALE_REVISION" | "FORBIDDEN" | null;
  reason: string | null;
}

export interface OfflineReviewWorkspace {
  readonly projectId: string;
  readonly reviewedRevision: number;
  readOfflineCopy(): Document;
  addCommentDraft(text: string): ReviewCommentDraft;
  commentDrafts(): ReviewCommentDraft[];
  connect(input: { currentRevision: number; actor: Actor }): ReviewReconnectState;
  approve(input: { confirm: boolean; note?: string }): ReviewResult;
  reject(input: { confirm: boolean; note?: string }): ReviewResult;
  decision(): ReviewRecord | null;
  cacheStatus(): { offline: true; cachedProject: true; cachedRevision: number; networkRequired: false };
}

/**
 * Offline tablet review works on a cached copy and local comment drafts. After
 * reconnect a stale revision or lost write role blocks approval.
 */
export function createOfflineReviewWorkspace(options: {
  projectId: string;
  document: Document;
  reviewedRevision: number;
  actor: Actor;
  briefRevision?: string | null;
  now?: () => string;
}): OfflineReviewWorkspace {
  const clock = options.now ?? (() => new Date().toISOString());
  const offlineCopyJson = toJson(options.document);
  const drafts: ReviewCommentDraft[] = [];
  let draftCounter = 0;
  let currentRevision = options.reviewedRevision;
  let currentActor: Actor = options.actor;
  let current: ReviewRecord | null = null;

  function actorCanWrite(): boolean {
    const permissions = createPermissionManager({
      actor_id: currentActor.id,
      actor_kind: currentActor.kind as "owner" | "editor" | "viewer" | "ai_agent" | "mcp_tool" | "plugin",
      project_id: { value: options.projectId },
    });
    return permissions.can("write").ok;
  }

  function decide(decision: ReviewDecision, input: { confirm: boolean; note?: string }): ReviewResult {
    if (!Number.isInteger(options.reviewedRevision) || options.reviewedRevision < 1) {
      return { ok: false, code: "INVALID_REVISION", reason: "revision must be a positive integer" };
    }
    if (currentRevision !== options.reviewedRevision) {
      return {
        ok: false,
        code: "STALE_REVISION",
        reason: `reviewed revision ${options.reviewedRevision} is stale (current ${currentRevision})`,
      };
    }
    if (!actorCanWrite()) {
      return { ok: false, code: "FORBIDDEN", reason: `actor '${currentActor.id}' lacks write scope for approval` };
    }
    if (current !== null) {
      return { ok: false, code: "ALREADY_DECIDED", reason: "review was already decided" };
    }
    if (input.confirm !== true) {
      return { ok: false, code: "CONFIRMATION_REQUIRED", reason: "explicit confirmation is required" };
    }
    const record: ReviewRecord = {
      id: `review-${options.projectId}-${options.reviewedRevision}`,
      decision,
      actorId: currentActor.id,
      projectId: options.projectId,
      revision: options.reviewedRevision,
      briefRevision: options.briefRevision ?? null,
      note: input.note ?? null,
      timestamp: clock(),
      confirmed: true,
    };
    current = record;
    return { ok: true, record };
  }

  return {
    projectId: options.projectId,
    reviewedRevision: options.reviewedRevision,
    readOfflineCopy: () => fromJson(offlineCopyJson),
    addCommentDraft(text) {
      draftCounter += 1;
      const draft: ReviewCommentDraft = {
        id: `comment-draft-${draftCounter}`,
        text,
        revision: options.reviewedRevision,
        createdAt: clock(),
      };
      drafts.push(draft);
      return draft;
    },
    commentDrafts: () => drafts.map((draft) => ({ ...draft })),
    connect(input) {
      currentRevision = input.currentRevision;
      currentActor = input.actor;
      const stale = input.currentRevision !== options.reviewedRevision;
      const canWrite = actorCanWrite();
      const code = stale ? "STALE_REVISION" : !canWrite ? "FORBIDDEN" : null;
      const reason = stale
        ? `reviewed revision ${options.reviewedRevision} is stale (current ${input.currentRevision})`
        : !canWrite
          ? `actor '${input.actor.id}' lacks write scope for approval`
          : null;
      return {
        connected: true,
        reviewedRevision: options.reviewedRevision,
        currentRevision: input.currentRevision,
        stale,
        actorId: input.actor.id,
        actorKind: input.actor.kind,
        canApprove: code === null,
        code,
        reason,
      };
    },
    approve: (input) => decide("approved", input),
    reject: (input) => decide("rejected", input),
    decision: () => current,
    cacheStatus: () => ({
      offline: true,
      cachedProject: true,
      cachedRevision: options.reviewedRevision,
      networkRequired: false,
    }),
  };
}

// --- Touch and pen gestures ------------------------------------------------

export interface PointerSample {
  t: number;
  pointerId: number;
  pointerType: "touch" | "pen" | "mouse";
  x: number;
  y: number;
}

export interface GestureOptions {
  longPressMs?: number;
  swipeMinDistance?: number;
  moveTolerance?: number;
  pinchMinScaleDelta?: number;
  gesturesEnabled?: boolean;
}

export type Gesture =
  | { kind: "tap"; pointerType: PointerSample["pointerType"] }
  | { kind: "pen-tap" }
  | { kind: "pen-drag"; dx: number; dy: number }
  | { kind: "long-press"; x: number; y: number }
  | { kind: "swipe"; direction: "left" | "right" | "up" | "down"; distance: number }
  | { kind: "pinch"; scale: number }
  | { kind: "two-finger-pan"; dx: number; dy: number }
  | { kind: "none"; reason: string };

export function detectGesture(samples: PointerSample[], options: GestureOptions = {}): Gesture {
  const longPressMs = options.longPressMs ?? 500;
  const swipeMinDistance = options.swipeMinDistance ?? 40;
  const moveTolerance = options.moveTolerance ?? 8;
  const pinchMinScaleDelta = options.pinchMinScaleDelta ?? 0.05;
  if (options.gesturesEnabled === false) {
    return { kind: "none", reason: "gestures-disabled" };
  }
  if (samples.length === 0) {
    return { kind: "none", reason: "no-samples" };
  }

  const byPointer = new Map<number, PointerSample[]>();
  for (const sample of samples) {
    const list = byPointer.get(sample.pointerId) ?? [];
    list.push(sample);
    byPointer.set(sample.pointerId, list);
  }
  for (const list of byPointer.values()) list.sort((a, b) => a.t - b.t);

  if (byPointer.size >= 2) {
    const pointers = Array.from(byPointer.values()).slice(0, 2);
    const a0 = pointers[0]![0]!;
    const a1 = pointers[0]![pointers[0]!.length - 1]!;
    const b0 = pointers[1]![0]!;
    const b1 = pointers[1]![pointers[1]!.length - 1]!;
    const startDistance = Math.hypot(a0.x - b0.x, a0.y - b0.y);
    const endDistance = Math.hypot(a1.x - b1.x, a1.y - b1.y);
    const startCenter = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
    const endCenter = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
    if (startDistance > 0 && Math.abs(endDistance / startDistance - 1) >= pinchMinScaleDelta) {
      return { kind: "pinch", scale: endDistance / startDistance };
    }
    const dx = endCenter.x - startCenter.x;
    const dy = endCenter.y - startCenter.y;
    if (Math.hypot(dx, dy) > moveTolerance) {
      return { kind: "two-finger-pan", dx, dy };
    }
    return { kind: "tap", pointerType: a0.pointerType };
  }

  const list = Array.from(byPointer.values())[0]!;
  const first = list[0]!;
  const last = list[list.length - 1]!;
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const distance = Math.hypot(dx, dy);
  const duration = last.t - first.t;
  if (first.pointerType === "pen") {
    if (distance <= moveTolerance) return { kind: "pen-tap" };
    return { kind: "pen-drag", dx, dy };
  }
  if (distance <= moveTolerance) {
    if (duration >= longPressMs) return { kind: "long-press", x: first.x, y: first.y };
    return { kind: "tap", pointerType: first.pointerType };
  }
  if (distance >= swipeMinDistance) {
    const direction =
      Math.abs(dx) >= Math.abs(dy)
        ? dx >= 0
          ? "right"
          : "left"
        : dy >= 0
          ? "down"
          : "up";
    return { kind: "swipe", direction, distance };
  }
  return { kind: "none", reason: "below-threshold" };
}

// --- Pen precision editing with numeric keyboard alternative ---------------

export interface PenEditOptions {
  snap?: SnapSettings;
  targets?: SnapTarget[];
}

export type PenAction =
  | { type: "add-anchor"; anchor: PathAnchor; index?: number }
  | { type: "delete-anchor"; anchorId: string }
  | { type: "move-anchor"; anchorId: string; dx: number; dy: number }
  | { type: "move-anchor"; anchorId: string; absolute: { x: number; y: number } }
  | { type: "adjust-handle"; anchorId: string; handle: "in" | "out"; x: number; y: number }
  | { type: "convert-point"; anchorId: string; anchorType: "corner" | "smooth" }
  | { type: "open" }
  | { type: "close" };

export interface PenActionResult {
  ok: boolean;
  path: VectorPath;
  diagnostics: Array<{ code: string; message: string }>;
}

function fromPathResult(result: PathResult): PenActionResult {
  return {
    ok: result.ok,
    path: result.path,
    diagnostics: result.diagnostics.map((diagnostic) => ({
      code: diagnostic.code,
      message: diagnostic.message,
    })),
  };
}

function snapCoordinate(
  point: { x: number; y: number },
  options?: PenEditOptions,
): { x: number; y: number } {
  if (!options?.snap) return point;
  const snapped = snapPoint(point, options.snap, options.targets ?? []);
  return { x: snapped.x, y: snapped.y };
}

/**
 * Apply one pen/touch path action. Numeric-input callers use `absolute` on
 * move-anchor and produce the same canonical path as a drag with the same delta.
 */
export function applyPenAction(
  path: VectorPath,
  action: PenAction,
  options?: PenEditOptions,
): PenActionResult {
  switch (action.type) {
    case "add-anchor": {
      const target = snapCoordinate(action.anchor, options);
      const dx = target.x - action.anchor.x;
      const dy = target.y - action.anchor.y;
      const anchor: PathAnchor = {
        ...action.anchor,
        x: target.x,
        y: target.y,
        inHandle: action.anchor.inHandle
          ? { x: action.anchor.inHandle.x + dx, y: action.anchor.inHandle.y + dy }
          : null,
        outHandle: action.anchor.outHandle
          ? { x: action.anchor.outHandle.x + dx, y: action.anchor.outHandle.y + dy }
          : null,
      };
      return fromPathResult(addAnchor(path, anchor, action.index));
    }
    case "delete-anchor":
      return fromPathResult(deleteAnchor(path, action.anchorId));
    case "move-anchor": {
      const anchor = path.anchors.find((candidate) => candidate.id === action.anchorId);
      if (!anchor) {
        return {
          ok: false,
          path,
          diagnostics: [{ code: "ANCHOR_NOT_FOUND", message: `anchor '${action.anchorId}' not found` }],
        };
      }
      const target =
        "absolute" in action
          ? { x: action.absolute.x, y: action.absolute.y }
          : { x: anchor.x + action.dx, y: anchor.y + action.dy };
      const snapped = snapCoordinate(target, options);
      return fromPathResult(
        moveAnchor(path, action.anchorId, snapped.x - anchor.x, snapped.y - anchor.y),
      );
    }
    case "adjust-handle": {
      const snapped = snapCoordinate({ x: action.x, y: action.y }, options);
      return fromPathResult(moveHandle(path, action.anchorId, action.handle, snapped.x, snapped.y));
    }
    case "convert-point":
      return fromPathResult(setAnchorType(path, action.anchorId, action.anchorType));
    case "open":
      return fromPathResult(openPath(path));
    case "close":
      return fromPathResult(closePath(path));
  }
}

export function applyNumericPenInput(
  path: VectorPath,
  input: { anchorId: string; x: number; y: number },
  options?: PenEditOptions,
): PenActionResult {
  return applyPenAction(
    path,
    { type: "move-anchor", anchorId: input.anchorId, absolute: { x: input.x, y: input.y } },
    options,
  );
}

// --- Mobile simple edits ---------------------------------------------------

export const MOBILE_SIMPLE_ACTIONS = [
  "edit-text",
  "change-fill",
  "change-stroke",
  "move",
  "resize",
  "undo",
  "redo",
] as const;

export const MOBILE_DESKTOP_ONLY_ACTIONS = [
  "boolean-operation",
  "complex-vector-edit",
  "instance-override",
  "auto-layout-constraint-edit",
] as const;

export type MobileSimpleAction = (typeof MOBILE_SIMPLE_ACTIONS)[number];

export type MobileActionAvailability =
  | { supported: true; action: MobileSimpleAction }
  | { supported: false; action: string; code: "OPEN_ON_DESKTOP"; message: string };

export function mobileActionAvailability(action: string): MobileActionAvailability {
  if ((MOBILE_SIMPLE_ACTIONS as readonly string[]).includes(action)) {
    return { supported: true, action: action as MobileSimpleAction };
  }
  if ((MOBILE_DESKTOP_ONLY_ACTIONS as readonly string[]).includes(action)) {
    return {
      supported: false,
      action,
      code: "OPEN_ON_DESKTOP",
      message: `action '${action}' is not available on phone; open the project on desktop`,
    };
  }
  return {
    supported: false,
    action,
    code: "OPEN_ON_DESKTOP",
    message: `action '${action}' is not supported on phone; open the project on desktop`,
  };
}

// --- IME composition -------------------------------------------------------

export interface ImeSession {
  start(): void;
  update(text: string): void;
  end(): string;
  cancel(): void;
  isComposing(): boolean;
  committedText(): string;
  pendingText(): string;
}

/** Text is committed only at compositionend; cancelled composition leaves text unchanged. */
export function createImeSession(initialText: string): ImeSession {
  let committed = initialText;
  let composing = false;
  let pending = "";
  return {
    start() {
      composing = true;
      pending = "";
    },
    update(text) {
      if (!composing) return;
      pending = text;
    },
    end() {
      if (!composing) return committed;
      committed = pending;
      composing = false;
      pending = "";
      return committed;
    },
    cancel() {
      composing = false;
      pending = "";
    },
    isComposing: () => composing,
    committedText: () => committed,
    pendingText: () => pending,
  };
}

// --- Accessible review model ------------------------------------------------

export interface AccessibleControl {
  id: string;
  role: string;
  label: string;
  focusOrder: number;
  keyboard: string;
}

export interface ViewerAccessibilityModel {
  controls: AccessibleControl[];
  announcements: Record<string, string>;
  requirements: {
    contrastNormalText: number;
    contrastLargeText: number;
    zoomPercent: number;
    reducedMotionRespected: boolean;
    layerTreeAlternative: boolean;
    noHoverOnly: boolean;
  };
}

export function buildViewerAccessibilityModel(): ViewerAccessibilityModel {
  return {
    controls: [
      { id: "nav-projects", role: "button", label: "Open project list", focusOrder: 1, keyboard: "Enter, Space" },
      { id: "nav-settings", role: "button", label: "Open settings", focusOrder: 2, keyboard: "Enter, Space" },
      { id: "nav-help", role: "button", label: "Open help", focusOrder: 3, keyboard: "Enter, Space" },
      { id: "frame-next", role: "button", label: "Next frame", focusOrder: 4, keyboard: "ArrowRight, Enter" },
      { id: "frame-prev", role: "button", label: "Previous frame", focusOrder: 5, keyboard: "ArrowLeft, Enter" },
      { id: "zoom-in", role: "button", label: "Zoom in", focusOrder: 6, keyboard: "Plus" },
      { id: "zoom-out", role: "button", label: "Zoom out", focusOrder: 7, keyboard: "Minus" },
      { id: "inspect-layers", role: "tree", label: "Layer tree alternative", focusOrder: 8, keyboard: "ArrowUp, ArrowDown" },
      { id: "approve", role: "button", label: "Approve revision", focusOrder: 9, keyboard: "Enter, Space" },
      { id: "reject", role: "button", label: "Reject revision", focusOrder: 10, keyboard: "Enter, Space" },
    ],
    announcements: {
      "open-drawer": "Navigation drawer opened",
      "close-drawer": "Navigation drawer closed",
      "navigate-frame": "Navigated to frame",
      approve: "Revision approved",
      reject: "Revision rejected",
    },
    requirements: {
      contrastNormalText: 4.5,
      contrastLargeText: 3,
      zoomPercent: 200,
      reducedMotionRespected: true,
      layerTreeAlternative: true,
      noHoverOnly: true,
    },
  };
}

// --- Offline edit queue and recovery ---------------------------------------

export interface QueuedEdit {
  id: string;
  baseRevision: number;
  operations: Operation[];
  status: "queued" | "applied" | "conflict" | "resolved_remote";
  currentRevision?: number;
  reason?: string;
}

export interface ReplayOutcome {
  id: string;
  status: QueuedEdit["status"];
  revision?: number;
  reason?: string;
}

export interface OfflineEditQueue {
  enqueue(baseRevision: number, operations: Operation[]): QueuedEdit;
  replay(store: DocumentStore, actor?: Actor): ReplayOutcome[];
  resolveConflict(
    editId: string,
    resolution: "accept_remote" | "rebase",
    store: DocumentStore,
    actor?: Actor,
  ): ReplayOutcome;
  entries(): QueuedEdit[];
  pendingCount(): number;
}

/** Offline edits are replayed in order; conflicts stay visible until an explicit resolution. */
export function createOfflineEditQueue(): OfflineEditQueue {
  const queue: QueuedEdit[] = [];
  let counter = 0;
  const owner = createOwnerActor("offline-owner");

  return {
    enqueue(baseRevision, operations) {
      counter += 1;
      const edit: QueuedEdit = {
        id: `offline-edit-${counter}`,
        baseRevision,
        operations,
        status: "queued",
      };
      queue.push(edit);
      return edit;
    },
    replay(store, actor = owner) {
      const outcomes: ReplayOutcome[] = [];
      for (const edit of queue) {
        if (edit.status !== "queued") continue;
        const result = store.applyBatch(
          { expected_revision: edit.baseRevision, operations: edit.operations },
          actor,
        );
        if (result.ok) {
          edit.status = "applied";
          outcomes.push({ id: edit.id, status: "applied", revision: store.getRevision() });
        } else {
          edit.status = "conflict";
          edit.currentRevision = store.getRevision();
          edit.reason = `${result.error.code}: ${result.error.message}`;
          outcomes.push({
            id: edit.id,
            status: "conflict",
            revision: store.getRevision(),
            reason: edit.reason,
          });
        }
      }
      return outcomes;
    },
    resolveConflict(editId, resolution, store, actor = owner) {
      const edit = queue.find((entry) => entry.id === editId);
      if (!edit) {
        return { id: editId, status: "conflict", reason: "edit not found" };
      }
      if (edit.status !== "conflict") {
        return { id: edit.id, status: edit.status, reason: "edit has no unresolved conflict" };
      }
      if (resolution === "accept_remote") {
        edit.status = "resolved_remote";
        return { id: edit.id, status: "resolved_remote", revision: store.getRevision() };
      }
      const result = store.applyBatch(
        { expected_revision: store.getRevision(), operations: edit.operations },
        actor,
      );
      if (result.ok) {
        edit.status = "applied";
        return { id: edit.id, status: "applied", revision: store.getRevision() };
      }
      edit.reason = `${result.error.code}: ${result.error.message}`;
      return { id: edit.id, status: "conflict", revision: store.getRevision(), reason: edit.reason };
    },
    entries: () => queue.map((entry) => ({ ...entry, operations: [...entry.operations] })),
    pendingCount: () => queue.filter((entry) => entry.status === "queued").length,
  };
}

// --- M8-02.01 gesture/camera separation and sleep-recovery editing ----------

export interface CanvasViewportState {
  zoom: number;
  panX: number;
  panY: number;
}

export const MIN_CANVAS_ZOOM = 0.1;
export const MAX_CANVAS_ZOOM = 32;

export interface CanvasGestureOutcome {
  viewport: CanvasViewportState;
  documentTouched: false;
  diagnostic: { code: string; message: string } | null;
}

/**
 * Map a recognised gesture to camera state only. Pinch zooms the viewport and
 * two-finger pan moves the camera; node geometry is never changed here.
 */
export function applyCanvasGesture(
  viewport: CanvasViewportState,
  gesture: Gesture,
): CanvasGestureOutcome {
  const clampZoom = (value: number): number =>
    Math.min(MAX_CANVAS_ZOOM, Math.max(MIN_CANVAS_ZOOM, value));
  switch (gesture.kind) {
    case "pinch": {
      const nextZoom = clampZoom(viewport.zoom * gesture.scale);
      const diagnostic =
        nextZoom === MIN_CANVAS_ZOOM || nextZoom === MAX_CANVAS_ZOOM
          ? { code: "ZOOM_CLAMPED", message: "pinch zoom reached the canvas zoom limit" }
          : null;
      return { viewport: { ...viewport, zoom: nextZoom }, documentTouched: false, diagnostic };
    }
    case "two-finger-pan":
      return {
        viewport: { ...viewport, panX: viewport.panX + gesture.dx, panY: viewport.panY + gesture.dy },
        documentTouched: false,
        diagnostic: null,
      };
    case "none":
      return {
        viewport: { ...viewport },
        documentTouched: false,
        diagnostic: { code: "GESTURE_NOT_RECOGNISED", message: gesture.reason },
      };
    default:
      return { viewport: { ...viewport }, documentTouched: false, diagnostic: null };
  }
}

export interface SuspendableEditSession {
  readonly store: DocumentStore;
  readDocument(): Document;
  moveNodeBy(nodeId: string, dx: number, dy: number, actor?: Actor): McpResult<{ revision: number }>;
  moveNodeToNumeric(nodeId: string, x: number, y: number, actor?: Actor): McpResult<{ revision: number }>;
  undo(): McpResult<{ revision: number }>;
  redo(): McpResult<{ revision: number }>;
  canUndo(): boolean;
  canRedo(): boolean;
  suspend(): { checkpoint: string; revision: number };
}

export type McpResult<T extends object = Record<string, never>> =
  | { ok: true; detail: T }
  | { ok: false; code: string; reason: string };

function findNodeGeometry(document: Document, nodeId: string): Geometry | null {
  for (const page of document.manifest.pages) {
    const node = page.nodes.find((candidate) => candidate.id.value === nodeId);
    if (node) return node.geometry;
  }
  return null;
}

/** Editable tablet/mobile session whose undo cursor and document survive suspend/resume. */
export function createSuspendableEditSession(options: {
  document: Document;
  history?: ReturnType<DocumentStore["exportHistory"]>;
}): SuspendableEditSession {
  const store = new DocumentStore({ document: options.document, history: options.history });
  const owner = createOwnerActor("tablet-owner");

  function moveTo(nodeId: string, x: number, y: number, actor: Actor = owner): McpResult<{ revision: number }> {
    const geometry = findNodeGeometry(store.getDocument(), nodeId);
    if (!geometry) return { ok: false, code: "NODE_NOT_FOUND", reason: `node '${nodeId}' not found` };
    const result = store.applyBatch(
      {
        expected_revision: store.getRevision(),
        operations: [
          { kind: "UpdateNode", id: { value: nodeId }, patch: { geometry: { ...geometry, x, y } } },
        ],
      },
      actor,
    );
    if (!result.ok) return { ok: false, code: result.error.code, reason: result.error.message };
    return { ok: true, detail: { revision: store.getRevision() } };
  }

  return {
    store,
    readDocument: () => store.getDocument(),
    moveNodeBy(nodeId, dx, dy, actor = owner) {
      const geometry = findNodeGeometry(store.getDocument(), nodeId);
      if (!geometry) return { ok: false, code: "NODE_NOT_FOUND", reason: `node '${nodeId}' not found` };
      return moveTo(nodeId, geometry.x + dx, geometry.y + dy, actor);
    },
    moveNodeToNumeric(nodeId, x, y, actor = owner) {
      return moveTo(nodeId, x, y, actor);
    },
    undo() {
      const result = store.undo();
      if (!result.ok) return { ok: false, code: result.error.code, reason: result.error.message };
      return { ok: true, detail: { revision: store.getRevision() } };
    },
    redo() {
      const result = store.redo();
      if (!result.ok) return { ok: false, code: result.error.code, reason: result.error.message };
      return { ok: true, detail: { revision: store.getRevision() } };
    },
    canUndo: () => store.exportHistory().past.length > 0,
    canRedo: () => store.exportHistory().future.length > 0,
    suspend() {
      const checkpoint = JSON.stringify({ document: toJson(store.getSnapshot()), history: store.exportHistory() });
      return { checkpoint, revision: store.getRevision() };
    },
  };
}

/** Reopen a suspended tablet/mobile editing session from its checkpoint. */
export function resumeSuspendableEditSession(checkpointJson: string): McpResult<{ session: SuspendableEditSession }> {
  try {
    const parsed = JSON.parse(checkpointJson) as { document: string; history: ReturnType<DocumentStore["exportHistory"]> };
    const session = createSuspendableEditSession({
      document: fromJson(parsed.document),
      history: parsed.history,
    });
    return { ok: true, detail: { session } };
  } catch (error) {
    return {
      ok: false,
      code: "INVALID_CHECKPOINT",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

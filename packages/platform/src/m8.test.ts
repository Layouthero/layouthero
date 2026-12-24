// M8-01 / M8-02 — V4 acceptance tests for the tablet/phone section.
// M8-01.01 offline review copy, comment draft, stale revision and role loss block approval.
// M8-02.01 pinch/two-finger camera separation, suspend/resume recovery, undo and non-gesture alternative.
// Writes docs/production-plan/evidence/{M8-01,M8-02}/v4-evidence.json.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  createOwnerActor,
  createViewerActor,
  toJson,
  type Document,
  type Id,
  type Node,
} from "@layouthero/core";
import {
  applyCanvasGesture,
  createOfflineReviewWorkspace,
  createSuspendableEditSession,
  detectGesture,
  resumeSuspendableEditSession,
  type CanvasViewportState,
  type PointerSample,
} from "./index";

const repoDir = path.resolve("../..");
// Committed M8-01/M8-02 evidence is regenerated only on request (M8_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.M8_WRITE === "1"
    ? path.join(repoDir, "docs/production-plan/evidence")
    : path.join(os.tmpdir(), "layouthero-m8");

function id(value: string): Id {
  return { value };
}

function makeNode(idValue: string, x: number, y: number): Node {
  return {
    id: id(idValue),
    kind: "rect",
    name: idValue,
    parent_id: id("root"),
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width: 120, height: 64, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: { kind: "solid", r: 29, g: 78, b: 216, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDocument(title = "M8 fixture"): Document {
  const root: Node = {
    id: id("root"),
    kind: "frame",
    name: "root",
    parent_id: null,
    children: [id("box-1")],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 390, height: 320, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc-m8"),
      project_id: id("proj-m8"),
      title,
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [{ id: id("page-1"), name: "Page 1", nodes: [root, makeNode("box-1", 20, 24)], ordered_root_ids: [id("root")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function boxGeometry(document: Document) {
  return document.manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!.geometry;
}

const m801 = {
  task: "M8-01",
  card: "M8-01.01",
  generatedAt: new Date().toISOString(),
  host: { node: process.version, platform: process.platform, arch: process.arch },
  status: "AUTOMATED MODEL EVIDENCE ONLY — NO NATIVE TABLET/PHONE BUILD OR DEVICE RUN",
  offlineReview: {
    copyMatchesSource: false,
    cacheStatus: null as Record<string, unknown> | null,
    commentDrafts: [] as string[],
    draftCount: 0,
    documentUntouchedByDecisions: false,
    onlineApprovalWorked: false,
    approvedRevision: null as number | null,
  },
  staleRevision: {
    reconnectCode: null as string | null,
    stale: false,
    canApprove: false,
    approveCode: null as string | null,
    decisionCreated: false,
  },
  roleLoss: {
    reconnectCode: null as string | null,
    canApprove: false,
    approveCode: null as string | null,
    decisionCreated: false,
  },
  pendingGates: [
    "native iPad/iPhone viewer build and physical device review",
    "manual accessibility and IME tests on device",
    "maintainer C6-08/C7 gates and release approval",
  ],
};

const m802 = {
  task: "M8-02",
  card: "M8-02.01",
  generatedAt: m801.generatedAt,
  host: m801.host,
  status: "AUTOMATED MODEL EVIDENCE ONLY — NO NATIVE TOUCH/PEN DEVICE RUN",
  gestureSeparation: {
    pinchGesture: null as { kind: string; scale: number } | null,
    zoomBefore: 0,
    zoomAfter: 0,
    pinchTouchedDocument: false,
    nodeGeometryUnchangedAfterPinch: false,
    twoFingerPanDelta: null as { dx: number; dy: number } | null,
    panTouchedDocument: false,
    nodeGeometryUnchangedAfterPan: false,
    diagnostics: [] as string[],
    penGestureKind: null as string | null,
    touchGestureKind: null as string | null,
  },
  sleepRecovery: {
    suspended: false,
    checkpointRevision: null as number | null,
    resumed: false,
    restoredGeometry: null as { x: number; y: number } | null,
    undoRestoredOriginal: false,
    redoRestoredEdit: false,
    numericAlternativeMatchesGesture: false,
    invalidCheckpointRejected: false,
  },
  pendingGates: [
    "real iPad/iPhone touch and Apple Pencil hardware run",
    "suspend/resume on a physical device and OS process kill",
    "manual accessibility keyboard alternative review",
    "maintainer C6-08/C7 gates and release approval",
  ],
};

afterAll(() => {
  fs.mkdirSync(path.join(evidenceDir, "M8-01"), { recursive: true });
  fs.mkdirSync(path.join(evidenceDir, "M8-02"), { recursive: true });
  fs.writeFileSync(path.join(evidenceDir, "M8-01/v4-evidence.json"), `${JSON.stringify(m801, null, 2)}\n`);
  fs.writeFileSync(path.join(evidenceDir, "M8-02/v4-evidence.json"), `${JSON.stringify(m802, null, 2)}\n`);
});

describe("M8-01.01 phone/tablet offline review copy, draft comment and reconnect", () => {
  it("opens an offline copy, stores a comment draft and blocks stale or role-lost approval", () => {
    const document = makeDocument();
    const sourceBefore = toJson(document);
    const owner = createOwnerActor("reviewer-owner");
    const workspace = createOfflineReviewWorkspace({
      projectId: "proj-m8",
      document,
      reviewedRevision: 3,
      briefRevision: "brief-r2",
      actor: owner,
      now: () => "2026-12-19T11:00:00.000Z",
    });
    m801.offlineReview.copyMatchesSource = toJson(workspace.readOfflineCopy()) === sourceBefore;
    m801.offlineReview.cacheStatus = workspace.cacheStatus();
    expect(m801.offlineReview.copyMatchesSource).toBe(true);
    expect(m801.offlineReview.cacheStatus.offline).toBe(true);
    expect(m801.offlineReview.cacheStatus.networkRequired).toBe(false);

    const draft = workspace.addCommentDraft("Check the spacing in the footer");
    m801.offlineReview.commentDrafts = workspace.commentDrafts().map((entry) => entry.text);
    m801.offlineReview.draftCount = workspace.commentDrafts().length;
    expect(draft.revision).toBe(3);
    expect(workspace.commentDrafts()).toHaveLength(1);
    expect(workspace.commentDrafts()[0]!.text).toBe("Check the spacing in the footer");

    const reconnect = workspace.connect({ currentRevision: 3, actor: owner });
    expect(reconnect.code).toBeNull();
    const approved = workspace.approve({ confirm: true, note: "ok offline" });
    m801.offlineReview.onlineApprovalWorked = approved.ok;
    m801.offlineReview.approvedRevision = approved.ok ? approved.record.revision : null;
    m801.offlineReview.documentUntouchedByDecisions = toJson(document) === sourceBefore;
    expect(approved.ok).toBe(true);
    expect(m801.offlineReview.approvedRevision).toBe(3);
    expect(m801.offlineReview.documentUntouchedByDecisions).toBe(true);

    // Stale revision after reconnect blocks approval.
    const staleWorkspace = createOfflineReviewWorkspace({
      projectId: "proj-m8",
      document,
      reviewedRevision: 3,
      actor: owner,
      now: () => "2026-12-19T11:05:00.000Z",
    });
    staleWorkspace.addCommentDraft("draft on old revision");
    const staleReconnect = staleWorkspace.connect({ currentRevision: 4, actor: owner });
    const staleApprove = staleWorkspace.approve({ confirm: true });
    m801.staleRevision.reconnectCode = staleReconnect.code;
    m801.staleRevision.stale = staleReconnect.stale;
    m801.staleRevision.canApprove = staleReconnect.canApprove;
    m801.staleRevision.approveCode = staleApprove.ok ? null : staleApprove.code;
    m801.staleRevision.decisionCreated = staleWorkspace.decision() !== null;
    expect(staleReconnect.code).toBe("STALE_REVISION");
    expect(staleReconnect.stale).toBe(true);
    expect(staleApprove.ok).toBe(false);
    expect(m801.staleRevision.approveCode).toBe("STALE_REVISION");
    expect(m801.staleRevision.decisionCreated).toBe(false);

    // Lost write role after reconnect blocks approval.
    const roleWorkspace = createOfflineReviewWorkspace({
      projectId: "proj-m8",
      document,
      reviewedRevision: 3,
      actor: owner,
      now: () => "2026-12-19T11:10:00.000Z",
    });
    const roleReconnect = roleWorkspace.connect({ currentRevision: 3, actor: createViewerActor("reviewer-viewer") });
    const roleApprove = roleWorkspace.approve({ confirm: true });
    m801.roleLoss.reconnectCode = roleReconnect.code;
    m801.roleLoss.canApprove = roleReconnect.canApprove;
    m801.roleLoss.approveCode = roleApprove.ok ? null : roleApprove.code;
    m801.roleLoss.decisionCreated = roleWorkspace.decision() !== null;
    expect(roleReconnect.code).toBe("FORBIDDEN");
    expect(roleReconnect.canApprove).toBe(false);
    expect(roleApprove.ok).toBe(false);
    expect(m801.roleLoss.approveCode).toBe("FORBIDDEN");
    expect(m801.roleLoss.decisionCreated).toBe(false);
  });
});

describe("M8-02.01 gesture/camera separation and suspend/resume editing", () => {
  it("keeps geometry unchanged on pinch/pan and recovers edit, undo and numeric alternative after suspend", () => {
    const document = makeDocument();
    const before = toJson(document);
    const initialBox = boxGeometry(document);

    const pinchSamples: PointerSample[] = [
      { t: 0, pointerId: 1, pointerType: "touch", x: 100, y: 100 },
      { t: 10, pointerId: 1, pointerType: "touch", x: 75, y: 100 },
      { t: 0, pointerId: 2, pointerType: "touch", x: 200, y: 100 },
      { t: 10, pointerId: 2, pointerType: "touch", x: 225, y: 100 },
    ];
    const pinch = detectGesture(pinchSamples);
    expect(pinch.kind).toBe("pinch");
    const viewport: CanvasViewportState = { zoom: 1, panX: 0, panY: 0 };
    const pinchOutcome = applyCanvasGesture(viewport, pinch);
    const afterPinchDoc = toJson(document);
    m802.gestureSeparation.pinchGesture = pinch.kind === "pinch" ? { kind: pinch.kind, scale: pinch.scale } : null;
    m802.gestureSeparation.zoomBefore = viewport.zoom;
    m802.gestureSeparation.zoomAfter = pinchOutcome.viewport.zoom;
    m802.gestureSeparation.pinchTouchedDocument = pinchOutcome.documentTouched;
    m802.gestureSeparation.nodeGeometryUnchangedAfterPinch =
      afterPinchDoc === before &&
      boxGeometry(document).x === initialBox.x &&
      boxGeometry(document).y === initialBox.y;
    expect(pinchOutcome.documentTouched).toBe(false);
    expect(pinchOutcome.viewport.zoom).toBeCloseTo(1.5, 5);
    expect(m802.gestureSeparation.nodeGeometryUnchangedAfterPinch).toBe(true);

    const panSamples: PointerSample[] = [
      { t: 0, pointerId: 1, pointerType: "touch", x: 100, y: 100 },
      { t: 10, pointerId: 1, pointerType: "touch", x: 120, y: 100 },
      { t: 0, pointerId: 2, pointerType: "touch", x: 200, y: 100 },
      { t: 10, pointerId: 2, pointerType: "touch", x: 220, y: 100 },
    ];
    const pan = detectGesture(panSamples);
    expect(pan.kind).toBe("two-finger-pan");
    const panOutcome = applyCanvasGesture(pinchOutcome.viewport, pan);
    m802.gestureSeparation.twoFingerPanDelta = pan.kind === "two-finger-pan" ? { dx: pan.dx, dy: pan.dy } : null;
    m802.gestureSeparation.panTouchedDocument = panOutcome.documentTouched;
    m802.gestureSeparation.nodeGeometryUnchangedAfterPan =
      toJson(document) === before &&
      boxGeometry(document).x === initialBox.x &&
      boxGeometry(document).y === initialBox.y &&
      panOutcome.viewport.panX === 20;
    expect(m802.gestureSeparation.nodeGeometryUnchangedAfterPan).toBe(true);

    const noneGesture = detectGesture([], {});
    m802.gestureSeparation.diagnostics = [applyCanvasGesture(panOutcome.viewport, noneGesture).diagnostic?.code ?? "none"];
    expect(m802.gestureSeparation.diagnostics).toContain("GESTURE_NOT_RECOGNISED");

    const penDrag = detectGesture([
      { t: 0, pointerId: 3, pointerType: "pen", x: 30, y: 40 },
      { t: 10, pointerId: 3, pointerType: "pen", x: 54, y: 48 },
    ]);
    const touchSwipe = detectGesture([
      { t: 0, pointerId: 4, pointerType: "touch", x: 200, y: 120 },
      { t: 20, pointerId: 4, pointerType: "touch", x: 120, y: 120 },
    ]);
    m802.gestureSeparation.penGestureKind = penDrag.kind;
    m802.gestureSeparation.touchGestureKind = touchSwipe.kind;
    expect(penDrag.kind).toBe("pen-drag");
    expect(touchSwipe.kind).toBe("swipe");

    // Touch/pen drag moves the layer by (24, 8) through validated commands.
    const session = createSuspendableEditSession({ document });
    const gestureEdit = session.moveNodeBy("box-1", 24, 8);
    expect(gestureEdit.ok).toBe(true);
    const moved = boxGeometry(session.readDocument());
    expect(moved.x).toBe(44);
    expect(moved.y).toBe(32);
    expect(moved.width).toBe(120);
    const suspended = session.suspend();
    m802.sleepRecovery.suspended = true;
    m802.sleepRecovery.checkpointRevision = suspended.revision;

    const resumed = resumeSuspendableEditSession(suspended.checkpoint);
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    m802.sleepRecovery.resumed = true;
    const restoredGeometry = boxGeometry(resumed.detail!.session.readDocument());
    m802.sleepRecovery.restoredGeometry = { x: restoredGeometry.x, y: restoredGeometry.y };
    expect(restoredGeometry.x).toBe(44);
    expect(restoredGeometry.y).toBe(32);
    expect(resumed.detail!.session.canUndo()).toBe(true);
    expect(resumed.detail!.session.undo().ok).toBe(true);
    const undone = boxGeometry(resumed.detail!.session.readDocument());
    m802.sleepRecovery.undoRestoredOriginal = undone.x === 20 && undone.y === 24;
    expect(m802.sleepRecovery.undoRestoredOriginal).toBe(true);
    expect(resumed.detail!.session.redo().ok).toBe(true);
    const redone = boxGeometry(resumed.detail!.session.readDocument());
    m802.sleepRecovery.redoRestoredEdit = redone.x === 44 && redone.y === 32;
    expect(m802.sleepRecovery.redoRestoredEdit).toBe(true);

    // Non-gesture alternative: same numeric coordinates produce the same canonical geometry and nodes.
    const geometryFreeRevision = (target: Document): string => {
      const parsed = JSON.parse(toJson(target)) as Document & { manifest: { revision: number; updated_at: string } };
      parsed.manifest.revision = 0;
      parsed.manifest.updated_at = "";
      return JSON.stringify(parsed);
    };
    const numericSession = createSuspendableEditSession({ document: makeDocument() });
    expect(numericSession.moveNodeToNumeric("box-1", 44, 32).ok).toBe(true);
    m802.sleepRecovery.numericAlternativeMatchesGesture =
      geometryFreeRevision(numericSession.readDocument()) === geometryFreeRevision(resumed.detail!.session.readDocument());
    expect(m802.sleepRecovery.numericAlternativeMatchesGesture).toBe(true);

    const invalid = resumeSuspendableEditSession("{not-json");
    m802.sleepRecovery.invalidCheckpointRejected = !invalid.ok && invalid.code === "INVALID_CHECKPOINT";
    expect(m802.sleepRecovery.invalidCheckpointRejected).toBe(true);
  });
});

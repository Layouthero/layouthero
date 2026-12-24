// C7-02 evidence generator: tablet review approval, touch/pen editing, phone
// simple edits, IME composition, accessibility model and offline recovery.
// Writes docs/competitive/evidence/C7-02/device-test-report.json.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  DocumentStore,
  PINNED_FONT_ID,
  createOwnerActor,
  createViewerActor,
  toJson,
  fromJson,
  type Document,
  type Geometry,
  type Id,
  type Layout,
  type Node,
} from "@layouthero/core";
import { canonicalPathJson, createPath, defaultSnapSettings, type PathAnchor, type SnapSettings } from "@layouthero/renderer";
import {
  MOBILE_DESKTOP_ONLY_ACTIONS,
  MOBILE_SIMPLE_ACTIONS,
  applyNumericPenInput,
  applyPenAction,
  buildViewerAccessibilityModel,
  createImeSession,
  createOfflineEditQueue,
  createReviewSession,
  detectGesture,
  mobileActionAvailability,
  type PointerSample,
} from "./index";

const repoDir = path.resolve("../..");
// Committed C7-02 evidence is regenerated only on request (C7_02_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C7_02_WRITE === "1"
    ? path.join(repoDir, "docs/competitive/evidence/C7-02")
    : path.join(os.tmpdir(), "layouthero-c7-02");

function id(value: string): Id {
  return { value };
}

function makeNode(
  idValue: string,
  geometry: Geometry,
  layout: Layout,
  options: {
    kind?: Node["kind"];
    parentId?: string | null;
    children?: string[];
    paint?: Node["paint"];
    name?: string;
    text?: Node["text"];
  } = {},
): Node {
  return {
    id: id(idValue),
    kind: options.kind ?? "frame",
    name: options.name ?? idValue,
    parent_id: options.parentId ? id(options.parentId) : null,
    children: (options.children ?? []).map(id),
    visible: true,
    locked: false,
    geometry,
    layout,
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: options.paint ?? { kind: "solid", r: 20, g: 80, b: 160, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...(options.text ? { text: options.text } : {}),
  };
}

function makeDocument(): Document {
  const root = makeNode("root", { x: 0, y: 0, width: 390, height: 320, rotation: 0 }, { kind: "none" }, {
    children: ["box-1", "label"],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  });
  const box = makeNode("box-1", { x: 20, y: 24, width: 120, height: 64, rotation: 0 }, { kind: "none" }, {
    kind: "rect",
    parentId: "root",
    paint: { kind: "solid", r: 29, g: 78, b: 216, a: 255 },
  });
  const label = makeNode("label", { x: 20, y: 120, width: 200, height: 24, rotation: 0 }, { kind: "none" }, {
    kind: "text",
    parentId: "root",
    name: "Label",
    text: { characters: "Hello", font_size: 16, font_id: PINNED_FONT_ID },
    paint: { kind: "solid", r: 15, g: 23, b: 42, a: 255 },
  });
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc-c702"),
      project_id: id("proj-c702"),
      title: "C7-02 tablet fixture",
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [{ id: id("page-1"), name: "Page 1", nodes: [root, box, label], ordered_root_ids: [id("root")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function anchor(idValue: string, x: number, y: number, overrides: Partial<PathAnchor> = {}): PathAnchor {
  return {
    id: idValue,
    x,
    y,
    inHandle: overrides.inHandle ?? null,
    outHandle: overrides.outHandle ?? null,
    type: overrides.type ?? "corner",
  };
}

function samples(
  pointerId: number,
  pointerType: PointerSample["pointerType"],
  points: Array<{ t: number; x: number; y: number }>,
): PointerSample[] {
  return points.map((point) => ({ pointerId, pointerType, ...point }));
}

const report = {
  gate: "C7-02",
  requirement: "M8-01/M8-02 — tablet review approval, touch/pen precision, phone simple edits, IME/AT, offline recovery",
  generatedAt: new Date().toISOString(),
  host: { node: process.version, platform: process.platform, arch: process.arch },
  status: "AUTOMATED MODEL EVIDENCE ONLY — NATIVE IPAD/IPHONE BUILD AND REAL-DEVICE TESTS PENDING",
  dependencyGate: {
    C7_01: "automated contract only; native macOS/Windows/Linux builds pending hardware",
    C6_08: "NO-GO TODAY — PENDING MAINTAINER",
  },
  deliverable: "device test report (simulated host logic on Linux; physical devices pending)",
  nativeDeviceBuild: {
    built: false,
    ipadAppBuilt: false,
    iphoneAppBuilt: false,
    androidBuilt: false,
    reason: "native iPad/iPhone build requires macOS/Xcode and device hardware; not available in this Linux environment",
  },
  deviceTests: {
    status: "PENDING HARDWARE",
    devices: [
      { device: "iPad (iPadOS)", reviewApproval: "NOT RUN", penTouchPrecision: "NOT RUN", ime: "NOT RUN", at: "NOT RUN" },
      { device: "iPhone (iOS)", simpleEdit: "NOT RUN", offlineRecovery: "NOT RUN", ime: "NOT RUN", at: "NOT RUN" },
      { device: "Android tablet", status: "OUT OF ALPHA SCOPE / NOT RUN" },
    ],
    humanApproval: "PENDING HUMAN",
  },
  review: {
    viewerApproveRejected: false,
    viewerCode: null as string | null,
    confirmationRequired: false,
    idleTimeoutDidNotApprove: false,
    ownerApproved: false,
    recordRevision: null as number | null,
    recordBriefRevision: null as string | null,
    secondDecisionBlocked: false,
    editorRejected: false,
  },
  gestures: [] as Array<{ id: string; kind: string; detail: string }>,
  pen: {
    snapToPixelApplied: false,
    snapToNodeApplied: false,
    numericMatchesGesture: false,
    handleAdjusted: false,
    pointConvertedSmooth: false,
    openCloseWorked: false,
    invalidActionRejected: false,
  },
  mobile: {
    simpleActions: [...MOBILE_SIMPLE_ACTIONS],
    desktopOnlyActions: [...MOBILE_DESKTOP_ONLY_ACTIONS],
    availabilityChecksPassed: false,
    supportedApplySteps: [] as string[],
    unsupportedDidNotMutate: false,
    undoRedoWorked: false,
  },
  ime: {
    partialNotCommitted: false,
    cancelledLeavesText: false,
    committedOnce: false,
    committedText: null as string | null,
  },
  accessibility: {
    controlCount: 0,
    focusOrderValid: false,
    allKeyboardReachable: false,
    announcements: [] as string[],
    contrastNormalText: 0,
    zoomPercent: 0,
  },
  offlineRecovery: {
    conflictDetected: false,
    conflictDidNotOverwrite: false,
    acceptRemoteResolution: false,
    rebaseApplied: false,
    snapshotHistoryRestored: false,
    invalidBatchLeftDocumentUnchanged: false,
  },
  pendingGates: [
    "native iPad app build and review approval on a physical device",
    "real touch/pen/IME/AT tests on iPad and phone devices",
    "manual accessibility and keyboard/AT audit",
    "maintainer C6-08/C7-01 gates and release approval",
  ],
};

afterAll(() => {
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(path.join(evidenceDir, "device-test-report.json"), `${JSON.stringify(report, null, 2)}\n`);
});

describe("C7-02 tablet review, touch/pen, mobile, IME, AT and offline recovery", () => {
  it("requires explicit confirmation, write permission and does not approve on timeout", () => {
    const viewer = createReviewSession({
      projectId: "proj-c702",
      revision: 3,
      actor: createViewerActor("viewer-1"),
      briefRevision: "brief-r2",
      now: () => "2026-12-19T10:00:00.000Z",
    });
    const viewerApprove = viewer.approve({ confirm: true });
    report.review.viewerApproveRejected = !viewerApprove.ok;
    report.review.viewerCode = viewerApprove.ok ? null : viewerApprove.code;
    expect(viewerApprove.ok).toBe(false);

    const owner = createReviewSession({
      projectId: "proj-c702",
      revision: 3,
      actor: createOwnerActor("owner-1"),
      briefRevision: "brief-r2",
      now: () => "2026-12-19T10:00:00.000Z",
    });
    const missingConfirm = owner.approve({ confirm: false });
    report.review.confirmationRequired = !missingConfirm.ok && missingConfirm.code === "CONFIRMATION_REQUIRED";
    expect(missingConfirm.ok).toBe(false);
    expect(owner.isPending()).toBe(true);
    const timeout = owner.handleIdleTimeout();
    report.review.idleTimeoutDidNotApprove = timeout.pending && !timeout.autoApproved && owner.decision() === null;
    expect(owner.decision()).toBeNull();
    expect(timeout.autoApproved).toBe(false);

    const approved = owner.approve({ confirm: true, note: "Looks good on tablet review" });
    report.review.ownerApproved = approved.ok;
    if (approved.ok) {
      report.review.recordRevision = approved.record.revision;
      report.review.recordBriefRevision = approved.record.briefRevision;
      expect(approved.record.decision).toBe("approved");
      expect(approved.record.confirmed).toBe(true);
      expect(approved.record.revision).toBe(3);
      expect(approved.record.briefRevision).toBe("brief-r2");
    } else {
      throw new Error("expected owner approval");
    }
    const second = owner.reject({ confirm: true });
    report.review.secondDecisionBlocked = !second.ok && second.code === "ALREADY_DECIDED";
    expect(second.ok).toBe(false);

    const editor = createReviewSession({
      projectId: "proj-c702",
      revision: 2,
      actor: { id: "editor-1", kind: "editor", scopes: ["preview", "write", "undo_redo"] },
    });
    const rejected = editor.reject({ confirm: true, note: "Spacing off" });
    report.review.editorRejected = rejected.ok && rejected.record.decision === "rejected";
    expect(rejected.ok).toBe(true);
  });

  it("recognises touch and pen gestures and respects the gesture-disable option", () => {
    const cases: Array<{ id: string; input: PointerSample[]; options?: { gesturesEnabled?: boolean } }> = [
      { id: "tap", input: samples(1, "touch", [{ t: 0, x: 100, y: 100 }, { t: 80, x: 101, y: 101 }]) },
      {
        id: "long-press",
        input: samples(1, "touch", [{ t: 0, x: 100, y: 100 }, { t: 650, x: 101, y: 101 }]),
      },
      {
        id: "swipe-left",
        input: samples(1, "touch", [{ t: 0, x: 220, y: 100 }, { t: 120, x: 110, y: 104 }]),
      },
      {
        id: "swipe-down",
        input: samples(1, "touch", [{ t: 0, x: 100, y: 40 }, { t: 120, x: 103, y: 180 }]),
      },
      { id: "pen-tap", input: samples(2, "pen", [{ t: 0, x: 50, y: 50 }, { t: 40, x: 51, y: 51 }]) },
      { id: "pen-drag", input: samples(2, "pen", [{ t: 0, x: 50, y: 50 }, { t: 90, x: 80, y: 70 }]) },
      {
        id: "pinch",
        input: [
          ...samples(1, "touch", [{ t: 0, x: 100, y: 100 }, { t: 100, x: 80, y: 100 }]),
          ...samples(2, "touch", [{ t: 0, x: 200, y: 100 }, { t: 100, x: 260, y: 100 }]),
        ],
      },
      {
        id: "two-finger-pan",
        input: [
          ...samples(1, "touch", [{ t: 0, x: 100, y: 100 }, { t: 100, x: 130, y: 125 }]),
          ...samples(2, "touch", [{ t: 0, x: 200, y: 100 }, { t: 100, x: 230, y: 125 }]),
        ],
      },
      {
        id: "gestures-disabled",
        input: samples(1, "touch", [{ t: 0, x: 220, y: 100 }, { t: 120, x: 110, y: 104 }]),
        options: { gesturesEnabled: false },
      },
    ];
    const results = new Map<string, string>();
    for (const testCase of cases) {
      const gesture = detectGesture(testCase.input, testCase.options);
      results.set(testCase.id, gesture.kind);
      report.gestures.push({
        id: testCase.id,
        kind: gesture.kind,
        detail: "reason" in gesture ? gesture.reason : gesture.kind === "pinch" ? `scale=${gesture.scale.toFixed(2)}` : "",
      });
    }
    expect(results.get("tap")).toBe("tap");
    expect(results.get("long-press")).toBe("long-press");
    expect(results.get("swipe-left")).toBe("swipe");
    expect(results.get("swipe-down")).toBe("swipe");
    expect(results.get("pen-tap")).toBe("pen-tap");
    expect(results.get("pen-drag")).toBe("pen-drag");
    expect(results.get("pinch")).toBe("pinch");
    expect(results.get("two-finger-pan")).toBe("two-finger-pan");
    expect(results.get("gestures-disabled")).toBe("none");
  });

  it("edits pen paths with snapping, handle/point conversion, open/close and numeric input parity", () => {
    const pixelSnap: SnapSettings = {
      ...defaultSnapSettings(),
      grid: { enabled: false, size: 8, offsetX: 0, offsetY: 0 },
      nodes: { enabled: false, threshold: 0 },
      pixel: { enabled: true, step: 1 },
      priority: ["pixel"],
    };
    const created = createPath("path-c702", [anchor("a1", 0, 0), anchor("a2", 100, 0)], false);
    expect(created.ok).toBe(true);
    const added = applyPenAction(
      created.path,
      { type: "add-anchor", anchor: anchor("a3", 50.4, 8.6), index: 1 },
      { snap: pixelSnap },
    );
    expect(added.ok).toBe(true);
    const inserted = added.path.anchors.find((entry) => entry.id === "a3")!;
    report.pen.snapToPixelApplied = inserted.x === 50 && inserted.y === 9;
    expect(inserted.x).toBe(50);
    expect(inserted.y).toBe(9);

    const nodeSnap: SnapSettings = {
      ...defaultSnapSettings(),
      grid: { enabled: false, size: 8, offsetX: 0, offsetY: 0 },
      pixel: { enabled: false, step: 1 },
      nodes: { enabled: true, threshold: 6 },
      priority: ["node"],
    };
    const nodeMoved = applyPenAction(
      added.path,
      { type: "move-anchor", anchorId: "a1", absolute: { x: 3.2, y: 2.1 } },
      { snap: nodeSnap, targets: [{ id: "node-target", x: 5, y: 4 }] },
    );
    const snappedA1 = nodeMoved.path.anchors.find((entry) => entry.id === "a1")!;
    report.pen.snapToNodeApplied = nodeMoved.ok && snappedA1.x === 5 && snappedA1.y === 4;
    expect(snappedA1.x).toBe(5);
    expect(snappedA1.y).toBe(4);

    const dragged = applyPenAction(
      added.path,
      { type: "move-anchor", anchorId: "a2", dx: 10.6, dy: -2.2 },
      { snap: pixelSnap },
    );
    const numeric = applyNumericPenInput(added.path, { anchorId: "a2", x: 110.6, y: -2.2 }, { snap: pixelSnap });
    report.pen.numericMatchesGesture =
      dragged.ok && numeric.ok && canonicalPathJson(dragged.path) === canonicalPathJson(numeric.path);
    expect(report.pen.numericMatchesGesture).toBe(true);

    const handleAdjusted = applyPenAction(added.path, {
      type: "adjust-handle",
      anchorId: "a3",
      handle: "out",
      x: 60,
      y: 30,
    });
    const a3 = handleAdjusted.path.anchors.find((entry) => entry.id === "a3")!;
    report.pen.handleAdjusted = handleAdjusted.ok && a3.outHandle?.x === 60 && a3.outHandle?.y === 30;
    expect(report.pen.handleAdjusted).toBe(true);

    const converted = applyPenAction(added.path, {
      type: "convert-point",
      anchorId: "a3",
      anchorType: "smooth",
    });
    const smooth = converted.path.anchors.find((entry) => entry.id === "a3")!;
    report.pen.pointConvertedSmooth = converted.ok && smooth.type === "smooth" && smooth.outHandle !== null;
    expect(smooth.type).toBe("smooth");

    const closedPath = createPath("closed", [anchor("b1", 0, 0), anchor("b2", 20, 0), anchor("b3", 10, 20)], true).path;
    const opened = applyPenAction(closedPath, { type: "open" });
    const reclosed = applyPenAction(opened.path, { type: "close" });
    report.pen.openCloseWorked = opened.ok && opened.path.closed === false && reclosed.ok && reclosed.path.closed === true;
    expect(report.pen.openCloseWorked).toBe(true);

    const lastAnchor = applyPenAction(createPath("single", [anchor("only", 0, 0)], true).path, {
      type: "delete-anchor",
      anchorId: "only",
    });
    report.pen.invalidActionRejected = !lastAnchor.ok && lastAnchor.diagnostics.length > 0;
    expect(lastAnchor.ok).toBe(false);
  });

  it("applies allowed phone edits and returns OPEN_ON_DESKTOP for unsupported actions without mutation", () => {
    const store = new DocumentStore({ document: makeDocument() });
    const availabilityOk =
      MOBILE_SIMPLE_ACTIONS.every((action) => mobileActionAvailability(action).supported) &&
      MOBILE_DESKTOP_ONLY_ACTIONS.every((action) => {
        const result = mobileActionAvailability(action);
        return !result.supported && result.code === "OPEN_ON_DESKTOP";
      });
    report.mobile.availabilityChecksPassed = availabilityOk;
    expect(availabilityOk).toBe(true);

    const steps: Array<{ name: string; op: Parameters<DocumentStore["applyBatch"]>[0]["operations"] }> = [
      {
        name: "edit-text",
        op: [
          {
            kind: "UpdateNode",
            id: id("label"),
            patch: { text: { characters: "Hello mobile", font_size: 16, font_id: PINNED_FONT_ID } },
          },
        ],
      },
      {
        name: "change-fill",
        op: [{ kind: "SetStyle", id: id("box-1"), paint: { kind: "solid", r: 22, g: 163, b: 74, a: 255 } }],
      },
      {
        name: "move",
        op: [
          {
            kind: "UpdateNode",
            id: id("box-1"),
            patch: { geometry: { x: 44, y: 30, width: 120, height: 64, rotation: 0 } },
          },
        ],
      },
      {
        name: "resize",
        op: [
          {
            kind: "UpdateNode",
            id: id("box-1"),
            patch: { geometry: { x: 44, y: 30, width: 180, height: 90, rotation: 0 } },
          },
        ],
      },
    ];
    for (const step of steps) {
      const availability = mobileActionAvailability(step.name);
      expect(availability.supported).toBe(true);
      const result = store.applyBatch({ expected_revision: store.getRevision(), operations: step.op });
      expect(result.ok).toBe(true);
      report.mobile.supportedApplySteps.push(step.name);
    }
    const afterEdits = store.getDocument();
    const label = afterEdits.manifest.pages[0]!.nodes.find((node) => node.id.value === "label")!;
    const box = afterEdits.manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    expect(label.text?.characters).toBe("Hello mobile");
    expect(box.paint.kind === "solid" && box.paint.g === 163 && box.paint.b === 74).toBe(true);
    expect(box.geometry.width).toBe(180);

    const unsupported = mobileActionAvailability("boolean-operation");
    expect(unsupported.supported).toBe(false);
    const revisionBeforeUnsupported = store.getRevision();
    const docBeforeUnsupported = toJson(store.getDocument());
    if (!unsupported.supported) {
      // The UI hides the action or prompts 'open on desktop'; it never sends a command.
      report.mobile.unsupportedDidNotMutate =
        unsupported.code === "OPEN_ON_DESKTOP" &&
        store.getRevision() === revisionBeforeUnsupported &&
        toJson(store.getDocument()) === docBeforeUnsupported;
    }
    expect(report.mobile.unsupportedDidNotMutate).toBe(true);

    const undoCount = 4;
    for (let i = 0; i < undoCount; i += 1) {
      expect(store.undo().ok).toBe(true);
    }
    const revertedBox = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    for (let i = 0; i < undoCount; i += 1) {
      expect(store.redo().ok).toBe(true);
    }
    const redoneBox = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    report.mobile.undoRedoWorked =
      revertedBox.geometry.x === 20 && redoneBox.geometry.x === 44 && redoneBox.geometry.width === 180;
    expect(report.mobile.undoRedoWorked).toBe(true);
  });

  it("commits IME text only on compositionend and leaves committed text on cancel", () => {
    const ime = createImeSession("Hello");
    ime.start();
    ime.update("にほ");
    const partialNotCommitted = ime.committedText() === "Hello" && ime.isComposing();
    ime.update("日本");
    const committed = ime.end();
    const committedOnce = committed === "日本" && ime.committedText() === "日本" && !ime.isComposing();
    ime.start();
    ime.update("かな");
    ime.cancel();
    const cancelledLeavesText = ime.committedText() === "日本" && !ime.isComposing();
    report.ime = {
      partialNotCommitted,
      cancelledLeavesText,
      committedOnce,
      committedText: ime.committedText(),
    };
    expect(partialNotCommitted).toBe(true);
    expect(committedOnce).toBe(true);
    expect(cancelledLeavesText).toBe(true);
  });

  it("exposes a keyboard-reachable, announced accessible review model", () => {
    const model = buildViewerAccessibilityModel();
    const orders = model.controls.map((control) => control.focusOrder);
    const sorted = [...orders].sort((a, b) => a - b);
    const focusOrderValid = orders.every((order, index) => order === sorted[index]) && new Set(orders).size === orders.length;
    const allKeyboardReachable = model.controls.every((control) => control.role.length > 0 && control.keyboard.length > 0);
    report.accessibility = {
      controlCount: model.controls.length,
      focusOrderValid,
      allKeyboardReachable,
      announcements: Object.keys(model.announcements),
      contrastNormalText: model.requirements.contrastNormalText,
      zoomPercent: model.requirements.zoomPercent,
    };
    expect(focusOrderValid).toBe(true);
    expect(allKeyboardReachable).toBe(true);
    expect(model.controls.some((control) => control.id === "approve")).toBe(true);
    expect(model.controls.some((control) => control.id === "inspect-layers")).toBe(true);
    expect(model.announcements.approve.length).toBeGreaterThan(0);
    expect(model.announcements.reject.length).toBeGreaterThan(0);
    expect(model.requirements.contrastNormalText).toBeGreaterThanOrEqual(4.5);
    expect(model.requirements.zoomPercent).toBeGreaterThanOrEqual(200);
    expect(model.requirements.noHoverOnly).toBe(true);
  });

  it("resolves offline device conflicts explicitly and restores document history from a recovery snapshot", () => {
    const shared = new DocumentStore({ document: makeDocument() });
    expect(
      shared.applyBatch(
        {
          expected_revision: 1,
          operations: [
            {
              kind: "UpdateNode",
              id: id("box-1"),
              patch: { geometry: { x: 40, y: 24, width: 120, height: 64, rotation: 0 } },
            },
          ],
        },
        createOwnerActor("device-desktop"),
      ).ok,
    ).toBe(true);
    expect(shared.getRevision()).toBe(2);
    const revisionBeforeOffline = shared.getRevision();

    const queue = createOfflineEditQueue();
    const stale = queue.enqueue(1, [
      {
        kind: "UpdateNode",
        id: id("box-1"),
        patch: { geometry: { x: 80, y: 24, width: 120, height: 64, rotation: 0 } },
      },
    ]);
    const outcomes = queue.replay(shared);
    const conflict = outcomes[0]!;
    report.offlineRecovery.conflictDetected = conflict.status === "conflict";
    const boxAfterConflict = shared.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    report.offlineRecovery.conflictDidNotOverwrite =
      boxAfterConflict.geometry.x === 40 && shared.getRevision() === revisionBeforeOffline;
    expect(conflict.status).toBe("conflict");
    expect(boxAfterConflict.geometry.x).toBe(40);

    const acceptedRemote = queue.resolveConflict(stale.id, "accept_remote", shared);
    report.offlineRecovery.acceptRemoteResolution = acceptedRemote.status === "resolved_remote";
    expect(acceptedRemote.status).toBe("resolved_remote");

    const staleSecond = queue.enqueue(1, [
      {
        kind: "UpdateNode",
        id: id("box-1"),
        patch: { geometry: { x: 40, y: 99, width: 120, height: 64, rotation: 0 } },
      },
    ]);
    expect(queue.replay(shared)[0]!.status).toBe("conflict");
    const rebased = queue.resolveConflict(staleSecond.id, "rebase", shared);
    const rebasedBox = shared.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    report.offlineRecovery.rebaseApplied =
      rebased.status === "applied" && rebasedBox.geometry.y === 99 && shared.getRevision() === 3;
    expect(report.offlineRecovery.rebaseApplied).toBe(true);

    const snapshot = JSON.stringify({ document: toJson(shared.getDocument()), history: shared.exportHistory() });
    const parsed = JSON.parse(snapshot) as { document: string; history: ReturnType<DocumentStore["exportHistory"]> };
    const restored = new DocumentStore({ document: fromJson(parsed.document), history: parsed.history });
    const undoRestored = restored.undo();
    const restoredBox = restored.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    report.offlineRecovery.snapshotHistoryRestored = undoRestored.ok && restoredBox.geometry.y === 24;
    expect(report.offlineRecovery.snapshotHistoryRestored).toBe(true);

    const beforeInvalid = toJson(shared.getDocument());
    const beforeInvalidRev = shared.getRevision();
    const invalid = shared.applyBatch({
      expected_revision: shared.getRevision(),
      operations: [{ kind: "DeleteNode", id: id("does-not-exist") }],
    });
    report.offlineRecovery.invalidBatchLeftDocumentUnchanged =
      !invalid.ok && shared.getRevision() === beforeInvalidRev && toJson(shared.getDocument()) === beforeInvalid;
    expect(report.offlineRecovery.invalidBatchLeftDocumentUnchanged).toBe(true);
  });
});

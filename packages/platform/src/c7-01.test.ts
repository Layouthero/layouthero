// C7-01 evidence generator: native host SDK contract, signed update/rollback,
// offline local edit + local MCP loop, keychain, and per-OS release gates.
// Writes docs/competitive/evidence/C7-01/native-host-report.json from real assertions.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  createOwnerActor,
  createViewerActor,
  toJson,
  type Document,
  type Geometry,
  type Id,
  type Layout,
  type Node,
} from "@layouthero/core";
import {
  HOST_SDK_VERSION,
  HOST_TARGET_ORDER,
  MemoryProjectStorage,
  InMemoryKeychain,
  applySignedUpdate,
  createKeychainAccess,
  createOfflineHostSession,
  createSignedUpdate,
  defaultUpdateCheckPolicy,
  evaluateOsReleaseGate,
  generateEphemeralSigningKey,
  hostCapabilityMatrix,
  reopenOfflineHostSession,
  rollbackToBackup,
  signPackage,
  validateHostAdapter,
  verifyPackage,
  type HostAdapterDeclaration,
  type HostValidationResult,
  type OsTargetId,
  type UpdateOutcome,
} from "./index";

const repoDir = path.resolve("../..");
// Committed C7-01 evidence is regenerated only on request (C7_01_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C7_01_WRITE === "1"
    ? path.join(repoDir, "docs/competitive/evidence/C7-01")
    : path.join(os.tmpdir(), "layouthero-c7-01");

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
  };
}

function makeDocument(): Document {
  const root = makeNode(
    "root",
    { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    { kind: "none" },
    { children: ["box-1"], paint: { kind: "solid", r: 245, g: 245, b: 245, a: 255 } },
  );
  const box = makeNode(
    "box-1",
    { x: 20, y: 24, width: 120, height: 64, rotation: 0 },
    { kind: "none" },
    { kind: "rect", parentId: "root", paint: { kind: "solid", r: 29, g: 78, b: 216, a: 255 } },
  );
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc-c701"),
      project_id: id("proj-c701"),
      title: "C7-01 host fixture",
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [{ id: id("page-1"), name: "Page 1", nodes: [root, box], ordered_root_ids: [id("root")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function validAdapter(target: OsTargetId, overrides: Partial<HostAdapterDeclaration> = {}): HostAdapterDeclaration {
  return {
    target,
    nativeUi: true,
    usesWebView: false,
    hostSdkVersion: HOST_SDK_VERSION,
    accessibility: {
      semanticRoles: true,
      keyboardReachable: true,
      focusVisible: true,
      announcesStateChanges: true,
      reducedMotion: true,
      zoom200: true,
      screenReaderLabels: true,
    },
    keychain: { available: true, requiresPermission: true },
    offlineStorage: { available: true },
    mcpLocal: { available: true },
    signing: { signed: true, notarized: target.startsWith("macos-") },
    ...overrides,
  };
}

const report = {
  gate: "C7-01",
  requirement: "M7-01/M7-02 — native host SDK, signed update/recovery, per-OS release gates",
  generatedAt: new Date().toISOString(),
  host: { node: process.version, platform: process.platform, arch: process.arch },
  status: "AUTOMATED CONTRACT EVIDENCE ONLY — NATIVE BINARIES NOT BUILT",
  dependencyGate: {
    C6_08: "NO-GO TODAY — PENDING MAINTAINER (C7-01 remains gated; no beta or desktop release)",
  },
  deliverable: "native host build/test records (contract tests on Linux; per-OS builds pending)",
  nativeTargets: HOST_TARGET_ORDER.map((target, index) => ({
    target,
    firstHost: target === "macos-arm64",
    order: index + 1,
    buildStatus: "NOT BUILT",
    nativeUiBuilt: false,
    signed: false,
    testedOnThisHost: false,
    reason:
      target.startsWith("macos-")
        ? "requires macOS/Xcode/Swift toolchain and signed Apple artifact; not available in this Linux environment"
        : target.startsWith("windows-")
          ? "requires Windows toolchain and Authenticode signing; not available in this Linux environment"
          : "Linux contract logic is tested, but no native UI binary or signed package is built",
  })),
  macosFirst: true,
  sketchLaneAppleSilicon: {
    status: "PENDING HARDWARE",
    measured: null,
    reason: "Apple Silicon macOS runner with Sketch comparison lane is not available",
  },
  sdk: { version: HOST_SDK_VERSION, capabilityMatrix: hostCapabilityMatrix() },
  adapterCases: [] as Array<{ id: string; ok: boolean; codes: string[] }>,
  offlineEdit: {
    editApplied: false,
    revisionAfterEdit: null as number | null,
    persistedToStorage: false,
    reopenedRevision: null as number | null,
    reopenedGeometryPreserved: false,
    undoRestoredOriginal: false,
    redoRestoredEdit: false,
  },
  mcpLocalLoop: {
    readToolsWorked: false,
    proposalCreated: false,
    documentUnchangedBeforeApproval: false,
    unapprovedApplyBlocked: false,
    nonOwnerApprovalBlocked: false,
    ownerApprovalAccepted: false,
    approvedApplyWorked: false,
    revisionAfterApply: null as number | null,
    persistedAfterApply: false,
  },
  keychain: {
    deniedWithoutPermission: false,
    deniedCode: null as string | null,
    allowedWithPermission: false,
    secretRoundTripped: false,
    auditEntries: 0,
    secretInAuditLog: false,
    secretInProjectJson: false,
  },
  updateAndRecovery: {
    updateCheckPolicy: defaultUpdateCheckPolicy(),
    validUpdate: null as UpdateOutcome | null,
    tamperedPayload: null as { verifyCode: string; outcomeCode: string; stateUnchanged: boolean } | null,
    wrongKeyId: null as { verifyCode: string; outcomeCode: string } | null,
    wrongTarget: null as { outcomeCode: string; stateUnchanged: boolean } | null,
    downgrade: null as { outcomeCode: string; stateUnchanged: boolean } | null,
    migrationFailure: null as { outcomeCode: string; rolledBack: boolean; originalPreserved: boolean } | null,
    simulatedInstallFailure: null as { outcomeCode: string; rolledBack: boolean; originalPreserved: boolean } | null,
    legacyV0Migration: null as { migratedProjects: number; migrated: boolean; stateVersion: string } | null,
    rollbackRestoresBackup: false,
  },
  osReleaseGates: {} as Record<string, { gate: string; missing: string[] }>,
  pendingGates: [
    "macOS arm64/Xcode native UI build, accessibility manual pass and notarized signed artifact",
    "Apple Silicon Sketch comparison lane measurement",
    "Windows x64 native host build and Authenticode signing",
    "Linux native host build and distribution signing",
    "independent clean install of signed artifacts on each OS",
    "maintainer C6-08 decision and release approval",
  ],
};

afterAll(() => {
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(path.join(evidenceDir, "native-host-report.json"), `${JSON.stringify(report, null, 2)}\n`);
});

describe("C7-01 native host contract, updates and release gates", () => {
  it("validates the host adapter contract: native UI required, no WebView, accessibility and signing checks", () => {
    const cases: Array<{ id: string; adapter: HostAdapterDeclaration }> = [
      { id: "valid-macos-arm64", adapter: validAdapter("macos-arm64") },
      { id: "valid-linux-x64", adapter: validAdapter("linux-x64") },
      {
        id: "webview-rejected",
        adapter: validAdapter("macos-arm64", { usesWebView: true }),
      },
      {
        id: "not-native-ui-rejected",
        adapter: validAdapter("macos-arm64", { nativeUi: false }),
      },
      {
        id: "accessibility-gap",
        adapter: validAdapter("macos-arm64", {
          accessibility: { ...validAdapter("macos-arm64").accessibility, keyboardReachable: false },
        }),
      },
      {
        id: "unsigned-linux-rejected",
        adapter: validAdapter("linux-x64", { signing: { signed: false, notarized: false } }),
      },
      {
        id: "macos-unsigned-not-notarized",
        adapter: validAdapter("macos-arm64", { signing: { signed: false, notarized: false } }),
      },
      {
        id: "keychain-permission-missing",
        adapter: validAdapter("macos-arm64", { keychain: { available: true, requiresPermission: false } }),
      },
    ];
    for (const testCase of cases) {
      const result: HostValidationResult = validateHostAdapter(testCase.adapter);
      report.adapterCases.push({
        id: testCase.id,
        ok: result.ok,
        codes: result.diagnostics.map((diagnostic) => diagnostic.code),
      });
    }
    const byId = new Map(report.adapterCases.map((entry) => [entry.id, entry]));
    expect(byId.get("valid-macos-arm64")!.ok).toBe(true);
    expect(byId.get("valid-linux-x64")!.ok).toBe(true);
    expect(byId.get("webview-rejected")!.codes).toContain("WEBVIEW_NOT_ALLOWED");
    expect(byId.get("not-native-ui-rejected")!.codes).toContain("NATIVE_UI_REQUIRED");
    expect(byId.get("accessibility-gap")!.codes).toContain("ACCESSIBILITY_GAP:keyboardReachable");
    expect(byId.get("unsigned-linux-rejected")!.codes).toContain("SIGNING_PENDING");
    expect(byId.get("macos-unsigned-not-notarized")!.codes).toContain("NOTARIZATION_PENDING");
    expect(byId.get("keychain-permission-missing")!.codes).toContain("KEYCHAIN_CONTRACT");
  });

  it("performs offline local edit, save, reopen, undo/redo and approved local MCP proposal", () => {
    const storage = new MemoryProjectStorage();
    const session = createOfflineHostSession({ projectId: "proj-c701", document: makeDocument(), storage });
    const original = session.readDocument();
    const edit = session.edit([
      {
        kind: "UpdateNode",
        id: id("box-1"),
        patch: { geometry: { x: 50, y: 60, width: 120, height: 64, rotation: 0 } },
      },
    ]);
    expect(edit.ok).toBe(true);
    const afterEdit = session.readDocument();
    const moved = afterEdit.manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    report.offlineEdit.editApplied = edit.ok;
    report.offlineEdit.revisionAfterEdit = session.store.getRevision();
    report.offlineEdit.persistedToStorage = storage.read("proj-c701") !== null;
    expect(moved.geometry.x).toBe(50);
    expect(moved.geometry.y).toBe(60);

    const reopened = reopenOfflineHostSession({ projectId: "proj-c701", storage });
    expect(reopened).not.toBeNull();
    const reopenedDoc = reopened!.readDocument();
    const reopenedBox = reopenedDoc.manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    report.offlineEdit.reopenedRevision = reopenedDoc.manifest.revision;
    report.offlineEdit.reopenedGeometryPreserved =
      reopenedBox.geometry.x === 50 && reopenedBox.geometry.y === 60;
    expect(reopenedDoc.manifest.revision).toBe(2);
    expect(reopenedBox.geometry.x).toBe(50);

    const undo = session.undo();
    expect(undo.ok).toBe(true);
    const afterUndo = session.readDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    report.offlineEdit.undoRestoredOriginal =
      afterUndo.geometry.x === original.manifest.pages[0]!.nodes[1]!.geometry.x;
    expect(afterUndo.geometry.x).toBe(20);
    const redo = session.redo();
    expect(redo.ok).toBe(true);
    const afterRedo = session.readDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    report.offlineEdit.redoRestoredEdit = afterRedo.geometry.x === 50;
    expect(afterRedo.geometry.x).toBe(50);

    const readResult = session.mcpCall("read_document", {});
    report.mcpLocalLoop.readToolsWorked = readResult.ok;
    const proposalResult = session.mcpCall("propose_node_update", {
      nodeId: "box-1",
      patch: { geometry: { x: 90, y: 100, width: 140, height: 70, rotation: 0 } },
    });
    expect(proposalResult.ok).toBe(true);
    const proposal = (proposalResult.detail as { proposal: { id: string } }).proposal;
    report.mcpLocalLoop.proposalCreated = true;
    const revisionBeforeProposalApply = session.store.getRevision();
    const unchangedBefore = session.readDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    report.mcpLocalLoop.documentUnchangedBeforeApproval = unchangedBefore.geometry.x === 50;
    expect(session.store.getRevision()).toBe(revisionBeforeProposalApply);

    const unapproved = session.applyProposal(proposal.id);
    report.mcpLocalLoop.unapprovedApplyBlocked = !unapproved.ok && unapproved.code === "APPROVAL_REQUIRED";
    expect(unapproved.ok).toBe(false);
    const viewerApproval = session.approveProposal(proposal.id, createViewerActor("viewer-1"));
    report.mcpLocalLoop.nonOwnerApprovalBlocked =
      !viewerApproval.ok && viewerApproval.code === "APPROVER_NOT_OWNER";
    expect(viewerApproval.ok).toBe(false);
    const ownerApproval = session.approveProposal(proposal.id, createOwnerActor("owner-1"));
    report.mcpLocalLoop.ownerApprovalAccepted = ownerApproval.ok;
    expect(ownerApproval.ok).toBe(true);
    const applied = session.applyProposal(proposal.id);
    report.mcpLocalLoop.approvedApplyWorked = applied.ok;
    report.mcpLocalLoop.revisionAfterApply = session.store.getRevision();
    expect(applied.ok).toBe(true);
    const appliedBox = session.readDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    expect(appliedBox.geometry.x).toBe(90);
    const persisted = reopenOfflineHostSession({ projectId: "proj-c701", storage });
    const persistedBox = persisted!.readDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
    report.mcpLocalLoop.persistedAfterApply = persistedBox.geometry.x === 90;
    expect(persistedBox.geometry.x).toBe(90);
  });

  it("requires explicit keychain permission and keeps secrets out of audit logs and project JSON", () => {
    const keychain = new InMemoryKeychain();
    const denied = createKeychainAccess({ keychain, permissionGranted: false });
    const deniedSet = denied.setSecret("layouthero", "api-key", "sk-test-secret-123");
    const deniedGet = denied.getSecret("layouthero", "api-key");
    report.keychain.deniedWithoutPermission = !deniedSet.ok && !deniedGet.ok;
    report.keychain.deniedCode = deniedSet.ok ? null : (deniedSet.code ?? null);
    expect(deniedSet.ok).toBe(false);
    expect(deniedGet.ok).toBe(false);
    expect(keychain.get("layouthero", "api-key")).toBeNull();

    const allowed = createKeychainAccess({ keychain, permissionGranted: true });
    const set = allowed.setSecret("layouthero", "api-key", "sk-test-secret-123");
    const get = allowed.getSecret("layouthero", "api-key");
    report.keychain.allowedWithPermission = set.ok && get.ok;
    const value = get.ok ? (get.detail as { value: string | null } | undefined)?.value : null;
    report.keychain.secretRoundTripped = value === "sk-test-secret-123";
    expect(set.ok).toBe(true);
    expect(value).toBe("sk-test-secret-123");
    const allAudit = [...denied.auditLog(), ...allowed.auditLog()];
    report.keychain.auditEntries = allAudit.length;
    const auditText = JSON.stringify(allAudit);
    report.keychain.secretInAuditLog = auditText.includes("sk-test-secret-123");
    expect(report.keychain.secretInAuditLog).toBe(false);
    const projectJson = toJson(makeDocument());
    report.keychain.secretInProjectJson = projectJson.includes("sk-test-secret-123");
    expect(report.keychain.secretInProjectJson).toBe(false);
  });

  it("verifies signed updates, rejects tampered/wrong-target/downgrade packages, migrates and rolls back safely", () => {
    const keys = generateEphemeralSigningKey();
    const keyId = "layouthero-test-key-1";
    const currentState = {
      version: "0.1.0",
      projects: { "proj-c701": toJson(makeDocument()) },
    };
    const originalJson = currentState.projects["proj-c701"]!;

    const validManifest = {
      version: "0.2.0",
      target: "linux-x64" as const,
      minHostVersion: "0.1.0",
      notes: "synthetic C7-01 update fixture",
    };
    const signed = createSignedUpdate(
      validManifest,
      { projects: { "proj-c701": toJson(makeDocument()) } },
      keys.privateKeyPem,
      keyId,
    );
    const valid = applySignedUpdate(currentState, signed, keys.publicKeyPem, keyId, "linux-x64");
    report.updateAndRecovery.validUpdate = valid;
    expect(valid.ok).toBe(true);
    expect(valid.state.version).toBe("0.2.0");
    expect(valid.backup?.version).toBe("0.1.0");
    expect(valid.state.projects["proj-c701"]).toContain("C7-01 host fixture");
    expect(valid.rolledBack).toBe(false);

    const tamperedPayload = signPackage(
      JSON.stringify({ manifest: validManifest, archive: { projects: { "proj-c701": toJson(makeDocument()) } } }),
      keys.privateKeyPem,
      keyId,
    );
    tamperedPayload.payload = tamperedPayload.payload.replace("0.2.0", "0.2.1");
    const tamperedVerify = verifyPackage(tamperedPayload, keys.publicKeyPem, keyId);
    const tamperedOutcome = applySignedUpdate(currentState, tamperedPayload, keys.publicKeyPem, keyId, "linux-x64");
    report.updateAndRecovery.tamperedPayload = {
      verifyCode: tamperedVerify.ok ? "OK" : tamperedVerify.code,
      outcomeCode: tamperedOutcome.code,
      stateUnchanged: JSON.stringify(tamperedOutcome.state) === JSON.stringify(currentState),
    };
    expect(tamperedVerify.ok).toBe(false);
    expect(tamperedOutcome.ok).toBe(false);
    expect(tamperedOutcome.state).toEqual(currentState);

    const wrongKeyVerify = verifyPackage(signed, keys.publicKeyPem, "other-key");
    const wrongKeyOutcome = applySignedUpdate(currentState, signed, keys.publicKeyPem, "other-key", "linux-x64");
    report.updateAndRecovery.wrongKeyId = {
      verifyCode: wrongKeyVerify.ok ? "OK" : wrongKeyVerify.code,
      outcomeCode: wrongKeyOutcome.code,
    };
    expect(wrongKeyOutcome.ok).toBe(false);
    expect(wrongKeyOutcome.code).toBe("VERIFY_FAILED");

    const wrongTargetOutcome = applySignedUpdate(currentState, signed, keys.publicKeyPem, keyId, "macos-arm64");
    report.updateAndRecovery.wrongTarget = {
      outcomeCode: wrongTargetOutcome.code,
      stateUnchanged: JSON.stringify(wrongTargetOutcome.state) === JSON.stringify(currentState),
    };
    expect(wrongTargetOutcome.code).toBe("TARGET_MISMATCH");

    const downgradeSigned = createSignedUpdate(
      { ...validManifest, version: "0.0.9" },
      { projects: { "proj-c701": toJson(makeDocument()) } },
      keys.privateKeyPem,
      keyId,
    );
    const downgradeOutcome = applySignedUpdate(currentState, downgradeSigned, keys.publicKeyPem, keyId, "linux-x64");
    report.updateAndRecovery.downgrade = {
      outcomeCode: downgradeOutcome.code,
      stateUnchanged: JSON.stringify(downgradeOutcome.state) === JSON.stringify(currentState),
    };
    expect(downgradeOutcome.code).toBe("DOWNGRADE_REJECTED");

    const brokenSigned = createSignedUpdate(
      validManifest,
      { projects: { "proj-c701": "{not-json" } },
      keys.privateKeyPem,
      keyId,
    );
    const brokenOutcome = applySignedUpdate(currentState, brokenSigned, keys.publicKeyPem, keyId, "linux-x64");
    report.updateAndRecovery.migrationFailure = {
      outcomeCode: brokenOutcome.code,
      rolledBack: brokenOutcome.rolledBack,
      originalPreserved: brokenOutcome.state.projects["proj-c701"] === originalJson,
    };
    expect(brokenOutcome.code).toBe("MIGRATION_FAILED");
    expect(brokenOutcome.rolledBack).toBe(true);
    expect(brokenOutcome.state.projects["proj-c701"]).toBe(originalJson);

    const installFailOutcome = applySignedUpdate(currentState, signed, keys.publicKeyPem, keyId, "linux-x64", {
      failAfterMigration: true,
    });
    report.updateAndRecovery.simulatedInstallFailure = {
      outcomeCode: installFailOutcome.code,
      rolledBack: installFailOutcome.rolledBack,
      originalPreserved: installFailOutcome.state.projects["proj-c701"] === originalJson,
    };
    expect(installFailOutcome.code).toBe("INSTALL_FAILED");
    expect(installFailOutcome.rolledBack).toBe(true);
    expect(installFailOutcome.state.version).toBe("0.1.0");

    const legacyV0 = JSON.stringify({
      manifest: {
        format_version: 0,
        document_id: { value: "doc-v0-c701" },
        project_id: { value: "proj-v0-c701" },
        title: "Legacy v0",
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
        pages: [
          {
            id: { value: "page-1" },
            name: "Page 1",
            nodes: [
              {
                id: { value: "root" },
                kind: "frame",
                name: "Root",
                parent_id: null,
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 0, y: 0, width: 390, height: 844, rotation: 0 },
                layout: { kind: "none" },
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10000, 10000],
                paint: { kind: "none" },
              },
            ],
            ordered_root_ids: [{ value: "root" }],
          },
        ],
        revision: 1,
      },
      components: [],
    });
    const legacySigned = createSignedUpdate(
      { ...validManifest, version: "0.3.0" },
      { projects: { "proj-v0-c701": legacyV0 } },
      keys.privateKeyPem,
      keyId,
    );
    const legacyOutcome = applySignedUpdate(currentState, legacySigned, keys.publicKeyPem, keyId, "linux-x64");
    expect(legacyOutcome.ok).toBe(true);
    report.updateAndRecovery.legacyV0Migration = {
      migratedProjects: legacyOutcome.migratedProjects,
      migrated: legacyOutcome.migratedProjects === 1,
      stateVersion: legacyOutcome.state.version,
    };
    expect(legacyOutcome.migratedProjects).toBe(1);

    const rolledBack = rollbackToBackup(valid.backup!);
    report.updateAndRecovery.rollbackRestoresBackup =
      rolledBack.version === "0.1.0" && rolledBack.projects["proj-c701"] === originalJson;
    expect(report.updateAndRecovery.rollbackRestoresBackup).toBe(true);

    const policy = defaultUpdateCheckPolicy();
    expect(policy.autoCheck).toBe(false);
    expect(policy.networkCalled).toBe(false);
  });

  it("gates each OS release independently and keeps every platform pending", () => {
    const base = {
      nativeHostBuildTestsPassed: true,
      signed: true,
      notarized: true,
      updateAndRecoveryPassed: true,
      accessibilityManualPassed: true,
    };
    const gates = {
      "macos-arm64-open": evaluateOsReleaseGate({ target: "macos-arm64", ...base }),
      "macos-arm64-notarization-missing": evaluateOsReleaseGate({
        target: "macos-arm64",
        ...base,
        notarized: false,
      }),
      "windows-x64-unsigned": evaluateOsReleaseGate({ target: "windows-x64", ...base, signed: false }),
      "linux-x64-accessibility-missing": evaluateOsReleaseGate({
        target: "linux-x64",
        ...base,
        accessibilityManualPassed: false,
      }),
    };
    for (const [name, gate] of Object.entries(gates)) {
      report.osReleaseGates[name] = { gate: gate.gate, missing: gate.missing };
    }
    expect(gates["macos-arm64-open"].gate).toBe("OPEN");
    expect(gates["macos-arm64-notarization-missing"].gate).toBe("BLOCKED");
    expect(gates["macos-arm64-notarization-missing"].missing).toContain("notarization");
    expect(gates["windows-x64-unsigned"].gate).toBe("BLOCKED");
    expect(gates["linux-x64-accessibility-missing"].gate).toBe("BLOCKED");

  });
});

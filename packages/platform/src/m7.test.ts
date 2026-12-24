// M7-01 / M7-02 — V4 acceptance tests for the desktop host section.
// M7-01.01 local file host, file/keychain permission denial keeps draft.
// M7-01.02 per-target Unicode paths, shortcuts, loopback bridge and common render.
// M7-02.01 install/update/rollback, reject changed package, interrupted migration.
// Writes docs/production-plan/evidence/{M7-01,M7-02}/v4-evidence.json.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { toJson, type Document, type Id, type Node } from "@layouthero/core";
import { openRustRenderer } from "@layouthero/renderer";
import {
  HOST_SDK_VERSION,
  HOST_TARGET_ORDER,
  InMemoryKeychain,
  InMemoryLocalFilePort,
  applySignedUpdate,
  createFileBackedHostSession,
  createKeychainAccess,
  createLocalFileAccess,
  createSignedUpdate,
  evaluateOsReleaseGate,
  generateEphemeralSigningKey,
  openFileBackedHostSession,
  platformShortcuts,
  rollbackToBackup,
  signPackage,
  targetVerificationMatrix,
  validateHostAdapter,
  validateLocalBridgeEndpoint,
  validateProjectPath,
  type HostAdapterDeclaration,
  type InstalledState,
  type OsTargetId,
} from "./index";

const repoDir = path.resolve("../..");
// Committed M7-01/M7-02 evidence is regenerated only on request (M7_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.M7_WRITE === "1"
    ? path.join(repoDir, "docs/production-plan/evidence")
    : path.join(os.tmpdir(), "layouthero-m7");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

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

function makeDocument(title = "M7 fixture", x = 20): Document {
  const root: Node = {
    id: id("root"),
    kind: "frame",
    name: "root",
    parent_id: null,
    children: [id("box-1")],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: { kind: "solid", r: 245, g: 245, b: 245, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc-m7"),
      project_id: id("proj-m7"),
      title,
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [{ id: id("page-1"), name: "Page 1", nodes: [root, makeNode("box-1", x, 24)], ordered_root_ids: [id("root")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function findBox(document: Document): Node {
  return document.manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!;
}

function legacyV0(title: string): string {
  return JSON.stringify({
    manifest: {
      format_version: 0,
      document_id: { value: `doc-v0-${title}` },
      project_id: { value: `proj-v0-${title}` },
      title,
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
}

function validAdapter(target: OsTargetId): HostAdapterDeclaration {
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
  };
}

const m701 = {
  task: "M7-01",
  card: "M7-01.01 / M7-01.02",
  generatedAt: new Date().toISOString(),
  host: { node: process.version, platform: process.platform, arch: process.arch },
  status: "AUTOMATED CONTRACT EVIDENCE ONLY — NATIVE MACOS/WINDOWS/LINUX HOSTS NOT BUILT",
  fileHost: {
    offlinePath: "projekty/项目-日本語.lhproj",
    deniedOpenCode: null as string | null,
    deniedOpenAudited: false,
    openedRevision: null as number | null,
    editPersisted: false,
    reopenedGeometryPreserved: false,
    reopenRevision: null as number | null,
    filePermissionDeniedKeepsDraft: false,
    retrySaveAfterGrant: false,
    keychainDeniedKeepsDraft: false,
    keychainDeniedDoesNotMutate: false,
    fileAccessAuditEntries: 0,
  },
  targets: HOST_TARGET_ORDER.map((target) => ({
    target,
    unicodePathOk: false,
    unicodePreserved: false,
    traversalRejected: false,
    absoluteRejected: false,
    windowsReservedRuleVerified: target === "windows-x64" ? false : null as boolean | null,
    shortcutCount: 0,
    primaryModifier: target.startsWith("macos-") ? "Meta" : "Control",
    shortcutModifiersValid: false,
    redoAccelerator: "",
    loopbackAccepted: false,
    lanRejected: false,
    insecureSchemeRejected: false,
    invalidEndpointRejected: false,
    adapterValid: false,
    renderHash: null as string | null,
  })),
  commonRender: {
    status: "PENDING PREREQUISITE" as string,
    wasmPath: "target/wasm32-unknown-unknown/release/lh_adapter.wasm",
    layoutContentHash: null as string | null,
    deterministic: false,
    sharedAcrossTargets: false,
    note: "Single Linux WASM renderer projection; per-OS native render is NOT MEASURED.",
  },
  verificationMatrix: [] as ReturnType<typeof targetVerificationMatrix>,
  osReleaseGates: {} as Record<string, { gate: string; missing: string[] }>,
  pendingGates: [
    "native macOS arm64/x64 host build, Xcode, signing and notarization",
    "native Windows x64 host build and Authenticode signing",
    "native Linux x64 host build and distribution signing",
    "real native render, Unicode path, shortcut and bridge runs on each target OS",
    "manual accessibility pass and maintainer C6-08/release approval",
  ],
};

const m702 = {
  task: "M7-02",
  card: "M7-02.01",
  generatedAt: m701.generatedAt,
  host: m701.host,
  status: "AUTOMATED CONTRACT EVIDENCE ONLY — NO INSTALLER, SIGNED BUILD OR RELEASE",
  perTarget: [] as Array<{
    target: OsTargetId;
    signedUpdateAccepted: boolean;
    tamperedRejected: boolean;
    wrongTargetRejected: boolean;
  }>,
  interruptedMigration: {
    code: null as string | null,
    rolledBack: false,
    migratedBeforeInterrupt: 0,
    previousProjectUnchanged: false,
    backupPreserved: false,
    stateEqualsBackup: false,
  },
  successfulMigration: {
    ok: false,
    migratedProjects: 0,
    restoredOnRollback: false,
  },
  pendingGates: [
    "real installer/updater binaries and OS signing on supported targets",
    "independent clean install and update on macOS/Windows/Linux",
    "maintainer release approval",
  ],
};

afterAll(() => {
  fs.mkdirSync(path.join(evidenceDir, "M7-01"), { recursive: true });
  fs.mkdirSync(path.join(evidenceDir, "M7-02"), { recursive: true });
  fs.writeFileSync(path.join(evidenceDir, "M7-01/v4-evidence.json"), `${JSON.stringify(m701, null, 2)}\n`);
  fs.writeFileSync(path.join(evidenceDir, "M7-02/v4-evidence.json"), `${JSON.stringify(m702, null, 2)}\n`);
});

describe("M7-01.01 local file host with keychain and draft preservation", () => {
  it("opens, edits and saves offline; file or keychain denial keeps the draft", () => {
    const files = new InMemoryLocalFilePort();
    const filePath = m701.fileHost.offlinePath;
    files.write(filePath, toJson(makeDocument("M7 offline fixture", 20)));

    const denied = createLocalFileAccess({ files, permissionGranted: false });
    const deniedOpen = openFileBackedHostSession({ projectId: "proj-m7", filePath, files: denied });
    m701.fileHost.deniedOpenCode = deniedOpen.ok ? null : deniedOpen.code ?? null;
    m701.fileHost.deniedOpenAudited = denied.auditLog().some((entry) => entry.action === "read" && entry.result === "denied");
    expect(deniedOpen.ok).toBe(false);
    expect(m701.fileHost.deniedOpenCode).toBe("FILE_PERMISSION_REQUIRED");
    expect(m701.fileHost.deniedOpenAudited).toBe(true);

    const permission = { files, permissionGranted: true };
    const granted = createLocalFileAccess(permission);
    const opened = openFileBackedHostSession({ projectId: "proj-m7", filePath, files: granted });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const session = opened.detail!.session;
    m701.fileHost.openedRevision = session.status().revision;
    const edit = session.edit([
      {
        kind: "UpdateNode",
        id: id("box-1"),
        patch: { geometry: { x: 64, y: 24, width: 120, height: 64, rotation: 0 } },
      },
    ]);
    expect(edit.ok).toBe(true);
    m701.fileHost.editPersisted = edit.ok && edit.detail!.saved && session.status().saved;
    expect(m701.fileHost.editPersisted).toBe(true);
    const reopened = openFileBackedHostSession({ projectId: "proj-m7", filePath, files: granted });
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    m701.fileHost.reopenedGeometryPreserved = findBox(reopened.detail!.session.readDocument()).geometry.x === 64;
    m701.fileHost.reopenRevision = reopened.detail!.session.status().revision;
    expect(m701.fileHost.reopenedGeometryPreserved).toBe(true);
    expect(m701.fileHost.reopenRevision).toBe(2);

    // File permission is revoked before save: the edit stays as an in-memory draft.
    permission.permissionGranted = false;
    const draftSession = createFileBackedHostSession({
      projectId: "proj-m7",
      filePath,
      document: makeDocument("M7 draft fixture", 20),
      files: granted,
      alreadySaved: true,
    });
    const draftEdit = draftSession.edit([
      {
        kind: "UpdateNode",
        id: id("box-1"),
        patch: { geometry: { x: 90, y: 44, width: 120, height: 64, rotation: 0 } },
      },
    ]);
    const fileBeforeGrant = files.read(filePath);
    const draftKept = draftEdit.ok && draftEdit.detail!.saved === false && !draftSession.status().saved;
    const draftDocument = draftSession.readDocument();
    const draftHasEdit = findBox(draftDocument).geometry.x === 90 && findBox(draftDocument).geometry.y === 44;
    const fileUnchanged = !fileBeforeGrant.includes("\"x\":90");
    const retryDenied = draftSession.saveDraft();
    expect(retryDenied.ok).toBe(false);
    permission.permissionGranted = true;
    const retry = draftSession.saveDraft();
    m701.fileHost.filePermissionDeniedKeepsDraft = draftKept && draftHasEdit && fileUnchanged;
    m701.fileHost.retrySaveAfterGrant = retry.ok && files.read(filePath).includes("\"x\":90");
    expect(m701.fileHost.filePermissionDeniedKeepsDraft).toBe(true);
    expect(m701.fileHost.retrySaveAfterGrant).toBe(true);

    // Keychain denial returns an error but must not mutate the edit draft or document.
    const keychain = createKeychainAccess({ keychain: new InMemoryKeychain(), permissionGranted: false });
    const beforeKeychainDenial = toJson(draftSession.readDocument());
    const keychainRead = keychain.getSecret("layouthero", "provider-key");
    m701.fileHost.keychainDeniedKeepsDraft =
      !keychainRead.ok && keychainRead.code === "KEYCHAIN_PERMISSION_REQUIRED" && toJson(draftSession.readDocument()) === beforeKeychainDenial;
    m701.fileHost.keychainDeniedDoesNotMutate = beforeKeychainDenial === toJson(draftSession.readDocument());
    m701.fileHost.fileAccessAuditEntries = granted.auditLog().length;
    expect(m701.fileHost.keychainDeniedKeepsDraft).toBe(true);
    expect(m701.fileHost.keychainDeniedDoesNotMutate).toBe(true);
    expect(granted.auditLog().some((entry) => entry.result === "denied")).toBe(true);
  });
});

describe("M7-01.02 target matrix — Unicode paths, shortcuts, bridge and common render", () => {
  it("checks paths, shortcuts, loopback bridge and shared render for every declared target", async () => {
    for (let index = 0; index < HOST_TARGET_ORDER.length; index += 1) {
      const target = HOST_TARGET_ORDER[index]!;
      const row = m701.targets[index]!;
      const unicode = validateProjectPath(target, "projekty/项目-日本語/布局.lhproj");
      row.unicodePathOk = unicode.ok;
      row.unicodePreserved = unicode.unicodePreserved && unicode.normalized.includes("项目-日本語");
      const traversal = validateProjectPath(target, "../escape.lhproj");
      row.traversalRejected = !traversal.ok && traversal.diagnostics.some((entry) => entry.code === "TRAVERSAL_REJECTED");
      const absolute = validateProjectPath(target, "/etc/passwd");
      row.absoluteRejected = !absolute.ok && absolute.diagnostics.some((entry) => entry.code === "ABSOLUTE_PATH_REJECTED");
      if (target === "windows-x64") {
        const reserved = validateProjectPath(target, "CON.lhproj");
        const trailing = validateProjectPath(target, "projekty/name./file.lhproj");
        row.windowsReservedRuleVerified = !reserved.ok && !trailing.ok;
        expect(row.windowsReservedRuleVerified).toBe(true);
      }
      expect(row.unicodePathOk).toBe(true);
      expect(row.unicodePreserved).toBe(true);
      expect(row.traversalRejected).toBe(true);
      expect(row.absoluteRejected).toBe(true);

      const shortcuts = platformShortcuts(target);
      row.shortcutCount = shortcuts.length;
      const accelerators = shortcuts.map((entry) => entry.accelerator);
      const expectedMod = target.startsWith("macos-") ? "Meta" : "Control";
      row.primaryModifier = expectedMod;
      row.shortcutModifiersValid =
        new Set(accelerators).size === accelerators.length &&
        accelerators.every((accelerator) => accelerator.startsWith(`${expectedMod}+`));
      row.redoAccelerator = shortcuts.find((entry) => entry.id === "redo")!.accelerator;
      expect(row.shortcutModifiersValid).toBe(true);
      expect(row.shortcutCount).toBe(6);

      const loopback = validateLocalBridgeEndpoint(target, "http://127.0.0.1:4173/mcp");
      const localhost = validateLocalBridgeEndpoint(target, "http://localhost:9000/mcp");
      const lan = validateLocalBridgeEndpoint(target, "http://192.168.1.20:4173/mcp");
      const insecure = validateLocalBridgeEndpoint(target, "ftp://127.0.0.1:4173/mcp");
      const invalid = validateLocalBridgeEndpoint(target, "not a url");
      row.loopbackAccepted = loopback.ok && localhost.ok;
      row.lanRejected = !lan.ok && lan.code === "NON_LOOPBACK_REJECTED";
      row.insecureSchemeRejected = !insecure.ok && insecure.code === "INSECURE_SCHEME";
      row.invalidEndpointRejected = !invalid.ok && invalid.code === "INVALID_ENDPOINT";
      expect(row.loopbackAccepted).toBe(true);
      expect(row.lanRejected).toBe(true);
      expect(row.insecureSchemeRejected).toBe(true);
      expect(row.invalidEndpointRejected).toBe(true);

      row.adapterValid = validateHostAdapter(validAdapter(target)).ok;
      expect(row.adapterValid).toBe(true);

      row.renderHash = null;
    }

    if (!fs.existsSync(wasmPath) && process.env.CI) throw new Error(`required in CI: ${wasmPath}`);
    if (fs.existsSync(wasmPath)) {
      const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
      const document = makeDocument("M7 render fixture", 20);
      const first = renderer.project(document, 400, 300);
      const second = renderer.project(document, 400, 300);
      const hashOf = (scene: ReturnType<typeof renderer.project>): string =>
        createHash("sha256")
          .update(scene.layoutContentHash)
          .update(Buffer.from(scene.rgba))
          .digest("hex");
      const firstHash = hashOf(first);
      const secondHash = hashOf(second);
      renderer.dispose();
      m701.commonRender.status = "RAN";
      m701.commonRender.layoutContentHash = first.layoutContentHash;
      m701.commonRender.deterministic = firstHash === secondHash;
      m701.commonRender.sharedAcrossTargets = true;
      expect(m701.commonRender.deterministic).toBe(true);
      for (let index = 0; index < HOST_TARGET_ORDER.length; index += 1) {
        m701.targets[index]!.renderHash = firstHash;
      }
    } else {
      m701.commonRender.status = "PENDING PREREQUISITE";
    }

    m701.verificationMatrix = targetVerificationMatrix({
      unicodePathsByTarget: Object.fromEntries(HOST_TARGET_ORDER.map((target) => [target, true])),
      shortcutsByTarget: Object.fromEntries(HOST_TARGET_ORDER.map((target) => [target, true])),
      bridgeByTarget: Object.fromEntries(HOST_TARGET_ORDER.map((target) => [target, true])),
      renderHashByTarget: Object.fromEntries(m701.targets.map((row) => [row.target, row.renderHash ?? ""])),
      nativeMeasurements: {},
    });
    for (const record of m701.verificationMatrix) {
      expect(record.unicodePaths).toBe(true);
      expect(record.shortcuts).toBe(true);
      expect(record.loopbackBridge).toBe(true);
      expect(record.measurement).toBe("NOT_MEASURED");
    }

    for (const target of HOST_TARGET_ORDER) {
      const gate = evaluateOsReleaseGate({
        target,
        nativeHostBuildTestsPassed: false,
        signed: false,
        notarized: false,
        updateAndRecoveryPassed: true,
        accessibilityManualPassed: false,
      });
      m701.osReleaseGates[target] = { gate: gate.gate, missing: gate.missing };
      expect(gate.gate).toBe("BLOCKED");
    }
  });
});

describe("M7-02.01 install/update/rollback and interrupted migration", () => {
  it("verifies signatures per target, rejects changed packages and restores on interrupted migration", () => {
    const keys = generateEphemeralSigningKey();
    const keyId = "m7-02-test-key";
    const current: InstalledState = {
      version: "0.1.0",
      projects: { "proj-m7": toJson(makeDocument("M7 installed fixture", 20)) },
    };

    for (const target of HOST_TARGET_ORDER) {
      const manifest = { version: "0.2.0", target, minHostVersion: "0.1.0", notes: `update for ${target}` };
      const archive = { projects: { "proj-m7": toJson(makeDocument(`M7 update ${target}`, 48)) } };
      const signed = createSignedUpdate(manifest, archive, keys.privateKeyPem, keyId);
      const applied = applySignedUpdate(current, signed, keys.publicKeyPem, keyId, target);
      expect(applied.ok).toBe(true);
      expect(applied.state.version).toBe("0.2.0");

      const tampered = signPackage(JSON.stringify({ manifest, archive }), keys.privateKeyPem, keyId);
      tampered.payload = tampered.payload.replace("0.2.0", "0.2.1");
      const tamperedOutcome = applySignedUpdate(current, tampered, keys.publicKeyPem, keyId, target);
      expect(tamperedOutcome.ok).toBe(false);
      expect(tamperedOutcome.code).toBe("VERIFY_FAILED");
      expect(tamperedOutcome.state).toEqual(current);

      const otherTarget = HOST_TARGET_ORDER.find((candidate) => candidate !== target)!;
      const wrongTargetOutcome = applySignedUpdate(current, signed, keys.publicKeyPem, keyId, otherTarget);
      expect(wrongTargetOutcome.ok).toBe(false);
      expect(wrongTargetOutcome.code).toBe("TARGET_MISMATCH");
      expect(wrongTargetOutcome.state).toEqual(current);

      m702.perTarget.push({
        target,
        signedUpdateAccepted: applied.ok,
        tamperedRejected: tamperedOutcome.code === "VERIFY_FAILED",
        wrongTargetRejected: wrongTargetOutcome.code === "TARGET_MISMATCH",
      });
    }

    const projectA = legacyV0("proj-a");
    const projectB = legacyV0("proj-b");
    const stateBefore: InstalledState = {
      version: "0.1.0",
      projects: { "proj-a": projectA, "proj-b": projectB },
    };
    const manifest = { version: "0.2.0", target: "linux-x64" as const, minHostVersion: "0.1.0", notes: "interrupt fixture" };
    const interruptedSigned = createSignedUpdate(
      manifest,
      { projects: { "proj-a": legacyV0("proj-a"), "proj-b": legacyV0("proj-b") } },
      keys.privateKeyPem,
      keyId,
    );
    const interrupted = applySignedUpdate(stateBefore, interruptedSigned, keys.publicKeyPem, keyId, "linux-x64", {
      failOnProject: "proj-b",
    });
    m702.interruptedMigration = {
      code: interrupted.code,
      rolledBack: interrupted.rolledBack,
      migratedBeforeInterrupt: interrupted.migratedProjects,
      previousProjectUnchanged: interrupted.state.projects["proj-a"] === projectA,
      backupPreserved: interrupted.backup !== null && interrupted.backup.projects["proj-a"] === projectA,
      stateEqualsBackup: JSON.stringify(interrupted.state) === JSON.stringify(stateBefore),
    };
    expect(interrupted.ok).toBe(false);
    expect(interrupted.code).toBe("MIGRATION_FAILED");
    expect(interrupted.rolledBack).toBe(true);
    expect(interrupted.migratedProjects).toBe(1);
    expect(interrupted.state).toEqual(stateBefore);
    expect(interrupted.state.version).toBe("0.1.0");

    const normalSigned = createSignedUpdate(
      manifest,
      { projects: { "proj-a": legacyV0("proj-a"), "proj-b": legacyV0("proj-b") } },
      keys.privateKeyPem,
      keyId,
    );
    const migrated = applySignedUpdate(stateBefore, normalSigned, keys.publicKeyPem, keyId, "linux-x64");
    expect(migrated.ok).toBe(true);
    const restored = rollbackToBackup(migrated.backup!);
    m702.successfulMigration = {
      ok: migrated.ok,
      migratedProjects: migrated.migratedProjects,
      restoredOnRollback:
        restored.version === stateBefore.version &&
        restored.projects["proj-a"] === projectA &&
        restored.projects["proj-b"] === projectB,
    };
    expect(migrated.migratedProjects).toBe(2);
    expect(m702.successfulMigration.restoredOnRollback).toBe(true);
  });
});

// C7-01 / M7-01–M7-02 — signed desktop update manifests and rollback-safe document migration.
// Uses Ed25519 signatures from node:crypto and the core v0/v1 migration path.
// No signing keys are generated or stored in the repository; tests use ephemeral keys only.
// The web app reaches this file through extensionRevocation.ts. There node:crypto is an empty stand-in, and a named
// import of it stops the whole app when the module loads (Vite dev server); a namespace is only read when used.
import * as nodeCrypto from "node:crypto";
import { migrateWithBackup, toJson } from "@layouthero/core";

export type OsTargetId = "macos-arm64" | "macos-x64" | "windows-x64" | "linux-x64";
export const HOST_TARGET_ORDER: readonly OsTargetId[] = [
  "macos-arm64",
  "macos-x64",
  "windows-x64",
  "linux-x64",
];

export interface SigningKeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
}

/** Ephemeral Ed25519 key pair for tests only. Never use as a production key. */
export function generateEphemeralSigningKey(): SigningKeyPair {
  const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync("ed25519");
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

export interface SignedPackage {
  payload: string;
  sha256: string;
  signature: string;
  keyId: string;
}

export type VerifyFailureCode =
  | "MALFORMED"
  | "KEY_MISMATCH"
  | "DIGEST_MISMATCH"
  | "SIGNATURE_INVALID";

export type VerifyResult = { ok: true } | { ok: false; code: VerifyFailureCode; reason: string };

function sha256Hex(value: string): string {
  return nodeCrypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function signPackage(payload: string, privateKeyPem: string, keyId: string): SignedPackage {
  const digest = sha256Hex(payload);
  const signature = nodeCrypto.sign(null, Buffer.from(payload, "utf8"), privateKeyPem).toString("base64");
  return { payload, sha256: digest, signature, keyId };
}

export function verifyPackage(
  pkg: SignedPackage,
  publicKeyPem: string,
  expectedKeyId: string,
): VerifyResult {
  if (
    !pkg ||
    typeof pkg.payload !== "string" ||
    typeof pkg.sha256 !== "string" ||
    typeof pkg.signature !== "string" ||
    typeof pkg.keyId !== "string"
  ) {
    return { ok: false, code: "MALFORMED", reason: "signed package fields are missing or not strings" };
  }
  if (pkg.keyId !== expectedKeyId) {
    return { ok: false, code: "KEY_MISMATCH", reason: `keyId '${pkg.keyId}' is not trusted` };
  }
  if (sha256Hex(pkg.payload) !== pkg.sha256) {
    return { ok: false, code: "DIGEST_MISMATCH", reason: "payload digest does not match sha256 field" };
  }
  try {
    const valid = nodeCrypto.verify(
      null,
      Buffer.from(pkg.payload, "utf8"),
      publicKeyPem,
      Buffer.from(pkg.signature, "base64"),
    );
    if (!valid) {
      return { ok: false, code: "SIGNATURE_INVALID", reason: "Ed25519 signature is invalid" };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      code: "SIGNATURE_INVALID",
      reason: `signature verification failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export interface UpdateManifest {
  version: string;
  target: OsTargetId;
  minHostVersion: string;
  notes: string;
}

export interface UpdateArchive {
  projects: Record<string, string>;
}

export interface ParsedUpdate {
  manifest: UpdateManifest;
  archive: UpdateArchive;
}

export function createSignedUpdate(
  manifest: UpdateManifest,
  archive: UpdateArchive,
  privateKeyPem: string,
  keyId: string,
): SignedPackage {
  return signPackage(JSON.stringify({ manifest, archive }), privateKeyPem, keyId);
}

export type UpdateOutcomeCode =
  | "VERIFY_FAILED"
  | "MALFORMED_PAYLOAD"
  | "TARGET_MISMATCH"
  | "DOWNGRADE_REJECTED"
  | "MIGRATION_FAILED"
  | "INSTALL_FAILED"
  | "OK";

export interface InstalledState {
  version: string;
  projects: Record<string, string>;
}

export interface UpdateOptions {
  clock?: () => string;
  failAfterMigration?: boolean;
  /** Simulate an interrupted migration when this project id is reached (after earlier projects migrated). */
  failOnProject?: string;
}

export interface UpdateOutcome {
  ok: boolean;
  code: UpdateOutcomeCode;
  reason?: string;
  state: InstalledState;
  backup: InstalledState | null;
  migratedProjects: number;
  rolledBack: boolean;
  log: string[];
}

function parseVersion(value: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i += 1) {
    if (left[i]! !== right[i]!) return left[i]! < right[i]! ? -1 : 1;
  }
  return 0;
}

function cloneState(state: InstalledState): InstalledState {
  return { version: state.version, projects: { ...state.projects } };
}

/**
 * Verify and install a signed update package. The backup is taken before any
 * project migration. Any migration or install failure restores the backup,
 * so original documents are never lost or partly written.
 */
export function applySignedUpdate(
  current: InstalledState,
  signed: SignedPackage,
  publicKeyPem: string,
  expectedKeyId: string,
  hostTarget: OsTargetId,
  options: UpdateOptions = {},
): UpdateOutcome {
  const log: string[] = [];
  const verified = verifyPackage(signed, publicKeyPem, expectedKeyId);
  if (!verified.ok) {
    log.push(`verify:${verified.code}`);
    return {
      ok: false,
      code: "VERIFY_FAILED",
      reason: `${verified.code}: ${verified.reason}`,
      state: cloneState(current),
      backup: null,
      migratedProjects: 0,
      rolledBack: false,
      log,
    };
  }
  log.push("verify:ok");

  let parsed: ParsedUpdate;
  try {
    parsed = JSON.parse(signed.payload) as ParsedUpdate;
  } catch {
    return {
      ok: false,
      code: "MALFORMED_PAYLOAD",
      reason: "update payload is not valid JSON",
      state: cloneState(current),
      backup: null,
      migratedProjects: 0,
      rolledBack: false,
      log,
    };
  }
  const { manifest, archive } = parsed;
  if (!manifest || typeof manifest.version !== "string" || !archive || typeof archive.projects !== "object") {
    return {
      ok: false,
      code: "MALFORMED_PAYLOAD",
      reason: "update payload does not contain a manifest and projects",
      state: cloneState(current),
      backup: null,
      migratedProjects: 0,
      rolledBack: false,
      log,
    };
  }
  if (manifest.target !== hostTarget) {
    log.push(`target:${manifest.target}!=${hostTarget}`);
    return {
      ok: false,
      code: "TARGET_MISMATCH",
      reason: `update is for ${manifest.target}, host is ${hostTarget}`,
      state: cloneState(current),
      backup: null,
      migratedProjects: 0,
      rolledBack: false,
      log,
    };
  }
  const comparison = compareVersions(manifest.version, current.version);
  if (comparison === null || comparison < 0) {
    log.push(`version:${manifest.version}<${current.version}`);
    return {
      ok: false,
      code: "DOWNGRADE_REJECTED",
      reason: `candidate ${manifest.version} is not newer than installed ${current.version}`,
      state: cloneState(current),
      backup: null,
      migratedProjects: 0,
      rolledBack: false,
      log,
    };
  }

  const backup = cloneState(current);
  const nextProjects: Record<string, string> = {};
  let migrated = 0;
  for (const [projectId, raw] of Object.entries(archive.projects)) {
    if (options.failOnProject === projectId) {
      log.push(`migrate-interrupted:${projectId}`);
      return {
        ok: false,
        code: "MIGRATION_FAILED",
        reason: `migration was interrupted before project '${projectId}'`,
        state: cloneState(backup),
        backup,
        migratedProjects: migrated,
        rolledBack: true,
        log,
      };
    }
    const result = migrateWithBackup(raw);
    if (!result.ok) {
      log.push(`migrate-failed:${projectId}:${result.error.code}`);
      return {
        ok: false,
        code: "MIGRATION_FAILED",
        reason: `project '${projectId}' failed migration: ${result.error.message}`,
        state: cloneState(backup),
        backup,
        migratedProjects: migrated,
        rolledBack: true,
        log,
      };
    }
    if (result.value.migrated) migrated += 1;
    nextProjects[projectId] = toJson(result.value.document);
    log.push(`migrate:${projectId}:${result.value.migrated ? "migrated" : "unchanged"}`);
  }

  if (options.failAfterMigration) {
    log.push("install:simulated-failure");
    return {
      ok: false,
      code: "INSTALL_FAILED",
      reason: "simulated installer failure after migration",
      state: cloneState(backup),
      backup,
      migratedProjects: migrated,
      rolledBack: true,
      log,
    };
  }

  const installed: InstalledState = { version: manifest.version, projects: nextProjects };
  log.push("install:ok");
  return {
    ok: true,
    code: "OK",
    state: installed,
    backup,
    migratedProjects: migrated,
    rolledBack: false,
    log,
  };
}

export function rollbackToBackup(backup: InstalledState): InstalledState {
  return cloneState(backup);
}

export type OsReleaseGateCode = "OPEN" | "BLOCKED";

export interface OsReleaseEvidence {
  target: OsTargetId;
  nativeHostBuildTestsPassed: boolean;
  signed: boolean;
  notarized: boolean;
  updateAndRecoveryPassed: boolean;
  accessibilityManualPassed: boolean;
}

export interface OsReleaseGateResult {
  target: OsTargetId;
  gate: OsReleaseGateCode;
  missing: string[];
}

/** Each OS is gated separately; a passing macOS target never opens Windows or Linux. */
export function evaluateOsReleaseGate(evidence: OsReleaseEvidence): OsReleaseGateResult {
  const missing: string[] = [];
  if (!evidence.nativeHostBuildTestsPassed) missing.push("native-host-build-tests");
  if (!evidence.signed) missing.push("code-signing");
  if (evidence.target.startsWith("macos-") && !evidence.notarized) missing.push("notarization");
  if (!evidence.updateAndRecoveryPassed) missing.push("update-and-recovery");
  if (!evidence.accessibilityManualPassed) missing.push("manual-accessibility");
  return { target: evidence.target, gate: missing.length === 0 ? "OPEN" : "BLOCKED", missing };
}

export interface UpdateCheckPolicy {
  autoCheck: false;
  networkCalled: false;
  status: "disabled-by-default";
  reason: string;
}

/** Update checks are opt-in only; default policy performs no network call. */
export function defaultUpdateCheckPolicy(): UpdateCheckPolicy {
  return {
    autoCheck: false,
    networkCalled: false,
    status: "disabled-by-default",
    reason: "automatic update checks are disabled; a user-initiated opt-in is required",
  };
}

// C7-03 / M9-01 — scoped Extension SDK, permission revocation, untrusted plugin boundary.
// The sample extension runs in-process behind a message/API boundary; this is a
// contract-level sandbox, not an OS-level process sandbox (documented as a limit).
import {
  DocumentStore,
  createOwnerActor,
  operationsDigest,
  type Actor,
  type Document,
  type Operation,
} from "@layouthero/core";
import { redactAuditString, scanUntrustedInput } from "@layouthero/permissions";
import {
  signPackage,
  verifyPackage,
  type SignedPackage,
  type VerifyResult,
} from "./release";
import {
  ExtensionTrustManager,
  createExtensionTrustManager,
  type ExtensionRevocationEntry,
  type ExtensionRevocationList,
  type ExtensionTrustStatus,
  type RevocationFailureCode,
  type TrustApplyResult,
  type TrustCheckResult,
} from "./extensionRevocation";

export const EXTENSION_SCHEMA = "layouthero-extension-v1";
export const EXTENSION_API_VERSION = "1.0.0";
export const EXTENSION_PERMISSIONS = [
  "project:read",
  "project:propose",
  "ui:panel",
  "command:register",
] as const;
export type ExtensionPermission = (typeof EXTENSION_PERMISSIONS)[number];

export interface Semver {
  major: number;
  minor: number;
  patch: number;
}

export function parseSemver(value: string): Semver | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

export function compareSemver(a: Semver, b: Semver): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return 0;
}

export function satisfiesHostRange(hostVersion: string, range: string): { ok: boolean; reason?: string } {
  const host = parseSemver(hostVersion);
  if (!host) return { ok: false, reason: `invalid host version '${hostVersion}'` };
  const trimmed = range.trim();
  if (trimmed === "*") return { ok: true };
  if (trimmed.startsWith("^")) {
    const required = parseSemver(trimmed.slice(1));
    if (!required) return { ok: false, reason: `invalid caret range '${range}'` };
    if (compareSemver(host, required) < 0) return { ok: false, reason: `host ${hostVersion} is below ${trimmed}` };
    if (required.major === 0) {
      return host.major === 0 && host.minor === required.minor
        ? { ok: true }
        : { ok: false, reason: `host ${hostVersion} does not satisfy ${trimmed}` };
    }
    return host.major === required.major
      ? { ok: true }
      : { ok: false, reason: `host ${hostVersion} has a different major than ${trimmed}` };
  }
  if (trimmed.startsWith(">=")) {
    const required = parseSemver(trimmed.slice(2));
    if (!required) return { ok: false, reason: `invalid minimum range '${range}'` };
    return compareSemver(host, required) >= 0
      ? { ok: true }
      : { ok: false, reason: `host ${hostVersion} is below ${trimmed}` };
  }
  const exact = parseSemver(trimmed);
  if (!exact) return { ok: false, reason: `invalid host range '${range}'` };
  return compareSemver(host, exact) === 0
    ? { ok: true }
    : { ok: false, reason: `host ${hostVersion} does not equal ${trimmed}` };
}

export interface ExtensionManifest {
  schema: typeof EXTENSION_SCHEMA;
  id: string;
  name: string;
  version: string;
  apiVersion: string;
  hostRange: string;
  permissions: ExtensionPermission[];
}

export interface ManifestDiagnostic {
  code: string;
  message: string;
}

export type ManifestValidation =
  | { ok: true; manifest: ExtensionManifest; diagnostics: [] }
  | { ok: false; manifest: null; diagnostics: ManifestDiagnostic[] };

export function validateExtensionManifest(raw: unknown): ManifestValidation {
  const diagnostics: ManifestDiagnostic[] = [];
  if (!raw || typeof raw !== "object") {
    return { ok: false, manifest: null, diagnostics: [{ code: "INVALID_TYPE", message: "manifest must be an object" }] };
  }
  const value = raw as Record<string, unknown>;
  if (value.schema !== EXTENSION_SCHEMA) {
    diagnostics.push({ code: "UNKNOWN_SCHEMA", message: `schema must be '${EXTENSION_SCHEMA}'` });
  }
  if (typeof value.id !== "string" || !/^[a-z0-9][a-z0-9._-]{2,63}$/.test(value.id)) {
    diagnostics.push({ code: "INVALID_ID", message: "id must match [a-z0-9][a-z0-9._-]{2,63}" });
  }
  if (typeof value.name !== "string" || value.name.trim().length === 0 || value.name.length > 80) {
    diagnostics.push({ code: "INVALID_NAME", message: "name must be 1-80 characters" });
  }
  if (typeof value.version !== "string" || parseSemver(value.version) === null) {
    diagnostics.push({ code: "INVALID_VERSION", message: "version must be semver x.y.z" });
  }
  if (typeof value.apiVersion !== "string" || parseSemver(value.apiVersion) === null) {
    diagnostics.push({ code: "INVALID_API_VERSION", message: "apiVersion must be semver x.y.z" });
  }
  if (typeof value.hostRange !== "string" || !satisfiesHostRange(EXTENSION_API_VERSION, value.hostRange).ok) {
    diagnostics.push({
      code: "INVALID_HOST_RANGE",
      message: "hostRange must accept the reference host version 1.0.0 (e.g. ^1.0.0, >=1.0.0, *)",
    });
  }
  const permissions: ExtensionPermission[] = [];
  if (!Array.isArray(value.permissions)) {
    diagnostics.push({ code: "INVALID_PERMISSIONS", message: "permissions must be an array" });
  } else {
    for (const item of value.permissions) {
      if (typeof item !== "string" || !(EXTENSION_PERMISSIONS as readonly string[]).includes(item)) {
        diagnostics.push({ code: "UNKNOWN_PERMISSION", message: `unknown permission '${String(item)}'` });
      } else if (permissions.includes(item as ExtensionPermission)) {
        diagnostics.push({ code: "DUPLICATE_PERMISSION", message: `duplicate permission '${item}'` });
      } else {
        permissions.push(item as ExtensionPermission);
      }
    }
  }
  if (diagnostics.length > 0) return { ok: false, manifest: null, diagnostics };
  return {
    ok: true,
    manifest: {
      schema: EXTENSION_SCHEMA,
      id: value.id as string,
      name: value.name as string,
      version: value.version as string,
      apiVersion: value.apiVersion as string,
      hostRange: value.hostRange as string,
      permissions,
    },
    diagnostics: [],
  };
}

export type ApiNegotiationCode =
  | "OK"
  | "INVALID_MANIFEST"
  | "INVALID_HOST_VERSION"
  | "HOST_RANGE_MISMATCH"
  | "MAJOR_VERSION_UNSUPPORTED"
  | "REQUIRES_NEWER_API";

export type ApiNegotiation =
  | { ok: true; code: "OK"; status: "exact" | "compatible"; apiVersion: string; hostVersion: string }
  | { ok: false; code: Exclude<ApiNegotiationCode, "OK">; reason: string };

export function negotiateExtensionApi(manifest: ExtensionManifest, hostVersion: string): ApiNegotiation {
  const host = parseSemver(hostVersion);
  if (!host) return { ok: false, code: "INVALID_HOST_VERSION", reason: `invalid host version '${hostVersion}'` };
  const api = parseSemver(manifest.apiVersion);
  if (!api) return { ok: false, code: "INVALID_MANIFEST", reason: `invalid apiVersion '${manifest.apiVersion}'` };
  const range = satisfiesHostRange(hostVersion, manifest.hostRange);
  if (!range.ok) return { ok: false, code: "HOST_RANGE_MISMATCH", reason: range.reason ?? "hostRange mismatch" };
  if (api.major !== host.major) {
    return {
      ok: false,
      code: "MAJOR_VERSION_UNSUPPORTED",
      reason: `extension API ${manifest.apiVersion} is not compatible with host ${hostVersion}`,
    };
  }
  if (compareSemver(api, host) > 0) {
    return {
      ok: false,
      code: "REQUIRES_NEWER_API",
      reason: `extension requires API ${manifest.apiVersion}, host provides ${hostVersion}`,
    };
  }
  return {
    ok: true,
    code: "OK",
    status: compareSemver(api, host) === 0 ? "exact" : "compatible",
    apiVersion: manifest.apiVersion,
    hostVersion,
  };
}

export interface ExtensionAuditEntry {
  action: string;
  extensionId: string;
  version?: string;
  result: "allowed" | "denied";
  detail: string;
  timestamp?: string;
}

export type PermissionResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; code: string; reason: string };

export interface ExtensionInstallOptions {
  keyId?: string;
  packageSha256?: string;
}

export interface ExtensionDisabledInfo {
  code: string;
  reason: string;
  revokedAt: string;
  disabledAt: string;
  revokedBy: string;
}

export type ExtensionRuntimeStatus =
  | "installed-inactive"
  | "active"
  | "disabled-permissions-revoked"
  | "disabled-version-revoked";

export interface ExtensionUserVisibleState {
  extensionId: string;
  name: string;
  version: string;
  status: ExtensionRuntimeStatus;
  loaded: boolean;
  requestedPermissions: ExtensionPermission[];
  grantedPermissions: ExtensionPermission[];
  keyId: string | null;
  packageSha256: string | null;
  revoked: boolean;
  revocationReason: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  disabledAt: string | null;
  trustRulesAgeMs: number;
  trustRulesAgeHuman: string;
  trustRulesStale: boolean;
  online: boolean;
  canGrantNewPermissions: boolean;
  newPermissionsBlockedReason: string | null;
  notice: string;
}

export interface ExtensionRegistryOptions {
  trustManager?: ExtensionTrustManager;
  clock?: () => number;
}

interface InstallRecord {
  manifest: ExtensionManifest;
  requested: ExtensionPermission[];
  granted: Set<ExtensionPermission>;
  keyId?: string;
  packageSha256?: string;
  disabledInfo: ExtensionDisabledInfo | null;
  audit: ExtensionAuditEntry[];
}

/** Per-project extension permission registry. Install requests permissions but never auto-grants. */
export class ExtensionPermissionRegistry {
  readonly projectId: string;
  private readonly records = new Map<string, InstallRecord>();
  private readonly externalAudit = new Map<string, ExtensionAuditEntry[]>();
  private readonly trustManager: ExtensionTrustManager;
  private readonly clock: () => number;

  constructor(projectId: string, options: ExtensionRegistryOptions = {}) {
    this.projectId = projectId;
    this.clock = options.clock ?? (() => Date.now());
    this.trustManager =
      options.trustManager ??
      createExtensionTrustManager({
        online: true,
        maxAgeMs: Number.POSITIVE_INFINITY,
        clock: this.clock,
      });
  }

  private nowIso(): string {
    return new Date(this.clock()).toISOString();
  }

  private pushAudit(
    extensionId: string,
    entry: Omit<ExtensionAuditEntry, "extensionId" | "timestamp">,
  ): void {
    const normalized: ExtensionAuditEntry = {
      action: entry.action,
      extensionId,
      ...(entry.version !== undefined ? { version: entry.version } : {}),
      result: entry.result,
      detail: redactAuditString(entry.detail),
      timestamp: this.nowIso(),
    };
    const record = this.records.get(extensionId);
    if (record) {
      record.audit.push(normalized);
    } else {
      const list = this.externalAudit.get(extensionId) ?? [];
      list.push(normalized);
      this.externalAudit.set(extensionId, list);
    }
  }

  private disableRecordForRevocation(
    record: InstallRecord,
    code: string,
    reason: string,
    revokedBy: string,
    revokedAt: string,
  ): void {
    const previouslyGranted = Array.from(record.granted);
    record.granted.clear();
    if (!record.disabledInfo) {
      record.disabledInfo = {
        code,
        reason: redactAuditString(reason),
        revokedAt,
        disabledAt: this.nowIso(),
        revokedBy,
      };
      this.pushAudit(record.manifest.id, {
        action: "safe_disable",
        version: record.manifest.version,
        result: "allowed",
        detail: `${code}: ${reason}; cleared grants=[${previouslyGranted.join(",") || "none"}]`,
      });
    }
  }

  private sweepRevokedRecords(): string[] {
    const disabled: string[] = [];
    for (const record of this.records.values()) {
      const check = this.trustManager.checkTarget({
        extensionId: record.manifest.id,
        version: record.manifest.version,
        keyId: record.keyId,
        packageSha256: record.packageSha256,
      });
      if (!check.ok) {
        this.disableRecordForRevocation(
          record,
          check.code,
          check.reason,
          check.entry.revokedBy,
          check.entry.revokedAt,
        );
        disabled.push(record.manifest.id);
      }
    }
    return disabled;
  }

  getTrustManager(): ExtensionTrustManager {
    return this.trustManager;
  }

  setOnline(online: boolean): void {
    this.trustManager.setOnline(online);
  }

  isOnline(): boolean {
    return this.trustManager.isOnline();
  }

  trustStatus(): ExtensionTrustStatus {
    return this.trustManager.trustStatus();
  }

  isVersionRevoked(
    extensionId: string,
    version: string,
    keyId?: string,
    packageSha256?: string,
  ): TrustCheckResult {
    const record = this.records.get(extensionId);
    return this.trustManager.checkTarget({
      extensionId,
      version,
      keyId: keyId ?? record?.keyId,
      packageSha256: packageSha256 ?? record?.packageSha256,
    });
  }

  revokeVersion(
    extensionId: string,
    version: string,
    reason: string,
    revokedBy = "local-owner",
  ): { ok: true; entry: ExtensionRevocationEntry; disabledExtensions: string[] } | { ok: false; code: string; reason: string } {
    const result = this.trustManager.revokeVersion({ extensionId, version, reason, revokedBy });
    if (!result.ok) return result;
    const disabledExtensions = this.sweepRevokedRecords();
    return { ok: true, entry: result.entry, disabledExtensions };
  }

  applyRevocationList(list: ExtensionRevocationList): TrustApplyResult & { disabledExtensions?: string[] } {
    const result = this.trustManager.applyRevocationList(list);
    if (!result.ok) return result;
    const disabledExtensions = this.sweepRevokedRecords();
    return { ...result, disabledExtensions };
  }

  applySignedRevocationList(
    signed: SignedPackage,
    publicKeyPem: string,
    expectedKeyId: string,
  ): TrustApplyResult & { disabledExtensions?: string[] } {
    const result = this.trustManager.applySignedRevocationList(signed, publicKeyPem, expectedKeyId);
    if (!result.ok) return result;
    const disabledExtensions = this.sweepRevokedRecords();
    return { ...result, disabledExtensions };
  }

  recordSafeDisable(
    extensionId: string,
    code: string,
    reason: string,
    revokedBy = "trust-policy",
    revokedAt?: string,
  ): void {
    const record = this.records.get(extensionId);
    if (record) {
      this.disableRecordForRevocation(record, code, reason, revokedBy, revokedAt ?? this.nowIso());
      return;
    }
    this.pushAudit(extensionId, {
      action: "safe_disable",
      result: "allowed",
      detail: `${code}: ${reason}`,
    });
  }

  install(manifest: ExtensionManifest, options: ExtensionInstallOptions = {}): PermissionResult {
    if (this.records.has(manifest.id)) {
      return { ok: false, code: "ALREADY_INSTALLED", reason: `extension '${manifest.id}' is already installed` };
    }
    const trustCheck = this.trustManager.checkTarget({
      extensionId: manifest.id,
      version: manifest.version,
      keyId: options.keyId,
      packageSha256: options.packageSha256,
    });
    if (!trustCheck.ok) {
      this.pushAudit(manifest.id, {
        action: "install",
        version: manifest.version,
        result: "denied",
        detail: `${trustCheck.code}: ${trustCheck.reason}`,
      });
      return { ok: false, code: trustCheck.code, reason: trustCheck.reason };
    }
    const record: InstallRecord = {
      manifest,
      requested: [...manifest.permissions],
      granted: new Set(),
      ...(options.keyId !== undefined ? { keyId: options.keyId } : {}),
      ...(options.packageSha256 !== undefined ? { packageSha256: options.packageSha256.toLowerCase() } : {}),
      disabledInfo: null,
      audit: [],
    };
    this.records.set(manifest.id, record);
    this.pushAudit(manifest.id, {
      action: "install",
      version: manifest.version,
      result: "allowed",
      detail: `requested ${manifest.permissions.length} permission(s); none granted automatically`,
    });
    return { ok: true };
  }

  /**
   * Puts back an installation a person made earlier, for a host that keeps it between sessions. Earlier grants need no
   * fresh trust rules, but only requested permissions return, and a revoked version returns disabled with none.
   */
  restore(manifest: ExtensionManifest, granted: readonly ExtensionPermission[]): PermissionResult {
    if (this.records.has(manifest.id)) {
      return { ok: false, code: "ALREADY_INSTALLED", reason: `extension '${manifest.id}' is already installed` };
    }
    const kept = manifest.permissions.filter((permission) => granted.includes(permission));
    this.records.set(manifest.id, {
      manifest,
      requested: [...manifest.permissions],
      granted: new Set(kept),
      disabledInfo: null,
      audit: [],
    });
    this.pushAudit(manifest.id, {
      action: "restore",
      version: manifest.version,
      result: "allowed",
      detail: `granted earlier: ${kept.join(",") || "none"}`,
    });
    this.sweepRevokedRecords();
    return { ok: true };
  }

  update(
    manifest: ExtensionManifest,
    options: ExtensionInstallOptions = {},
  ): PermissionResult<{
    addedRequested: ExtensionPermission[];
    removed: ExtensionPermission[];
    requiresConsent: boolean;
  }> {
    const record = this.records.get(manifest.id);
    if (!record) return { ok: false, code: "NOT_INSTALLED", reason: "extension is not installed" };
    const nextKeyId = options.keyId ?? record.keyId;
    const nextSha256 = options.packageSha256 ?? record.packageSha256;
    const trustCheck = this.trustManager.checkTarget({
      extensionId: manifest.id,
      version: manifest.version,
      keyId: nextKeyId,
      packageSha256: nextSha256,
    });
    if (!trustCheck.ok) {
      this.pushAudit(manifest.id, {
        action: "update",
        version: manifest.version,
        result: "denied",
        detail: `${trustCheck.code}: ${trustCheck.reason}`,
      });
      return { ok: false, code: trustCheck.code, reason: trustCheck.reason };
    }
    const added = manifest.permissions.filter((permission) => !record.requested.includes(permission));
    const removed = record.requested.filter((permission) => !manifest.permissions.includes(permission));
    for (const permission of removed) record.granted.delete(permission);
    record.manifest = manifest;
    record.requested = [...manifest.permissions];
    if (options.keyId !== undefined) record.keyId = options.keyId;
    if (options.packageSha256 !== undefined) record.packageSha256 = options.packageSha256.toLowerCase();
    record.disabledInfo = null;
    this.pushAudit(manifest.id, {
      action: "update",
      version: manifest.version,
      result: "allowed",
      detail: `added_requested=${added.join(",") || "none"}; removed=${removed.join(",") || "none"}`,
    });
    return { ok: true, addedRequested: added, removed, requiresConsent: added.length > 0 };
  }

  grant(extensionId: string, permission: ExtensionPermission, grantedBy: string): PermissionResult {
    const record = this.records.get(extensionId);
    if (!record) return { ok: false, code: "NOT_INSTALLED", reason: "extension is not installed" };
    const trustCheck = this.trustManager.checkTarget({
      extensionId,
      version: record.manifest.version,
      keyId: record.keyId,
      packageSha256: record.packageSha256,
    });
    if (!trustCheck.ok) {
      this.disableRecordForRevocation(
        record,
        trustCheck.code,
        trustCheck.reason,
        trustCheck.entry.revokedBy,
        trustCheck.entry.revokedAt,
      );
      this.pushAudit(extensionId, {
        action: `grant:${permission}`,
        version: record.manifest.version,
        result: "denied",
        detail: `${trustCheck.code}: ${trustCheck.reason}`,
      });
      return { ok: false, code: trustCheck.code, reason: trustCheck.reason };
    }
    if (!record.requested.includes(permission)) {
      this.pushAudit(extensionId, {
        action: `grant:${permission}`,
        version: record.manifest.version,
        result: "denied",
        detail: "permission was not requested",
      });
      return { ok: false, code: "NOT_REQUESTED", reason: `permission '${permission}' was not requested` };
    }
    if (!record.granted.has(permission)) {
      const gate = this.trustManager.canGrantNewPermissions();
      if (!gate.allowed) {
        this.pushAudit(extensionId, {
          action: `grant:${permission}`,
          version: record.manifest.version,
          result: "denied",
          detail: `${gate.code}: ${gate.reason}`,
        });
        return { ok: false, code: gate.code, reason: gate.reason };
      }
    }
    record.granted.add(permission);
    this.pushAudit(extensionId, {
      action: `grant:${permission}`,
      version: record.manifest.version,
      result: "allowed",
      detail: `granted by ${grantedBy}`,
    });
    return { ok: true };
  }

  deny(extensionId: string, permission: ExtensionPermission, actorId: string): PermissionResult {
    const record = this.records.get(extensionId);
    if (!record) return { ok: false, code: "NOT_INSTALLED", reason: "extension is not installed" };
    record.granted.delete(permission);
    this.pushAudit(extensionId, {
      action: `deny:${permission}`,
      version: record.manifest.version,
      result: "denied",
      detail: `denied by ${actorId}`,
    });
    return { ok: true };
  }

  revoke(extensionId: string, permission: ExtensionPermission, reason?: string): PermissionResult {
    const record = this.records.get(extensionId);
    if (!record) return { ok: false, code: "NOT_INSTALLED", reason: "extension is not installed" };
    if (!record.granted.has(permission)) {
      return { ok: false, code: "NOT_GRANTED", reason: `permission '${permission}' is not granted` };
    }
    record.granted.delete(permission);
    this.pushAudit(extensionId, {
      action: `revoke:${permission}`,
      version: record.manifest.version,
      result: "allowed",
      detail: reason ?? "revoked",
    });
    return { ok: true };
  }

  revokeAll(extensionId: string, reason?: string): PermissionResult<{ revoked: ExtensionPermission[] }> {
    const record = this.records.get(extensionId);
    if (!record) return { ok: false, code: "NOT_INSTALLED", reason: "extension is not installed" };
    const revoked = Array.from(record.granted);
    record.granted.clear();
    this.pushAudit(extensionId, {
      action: "revoke_all",
      version: record.manifest.version,
      result: "allowed",
      detail: `${reason ?? "revoked"}: ${revoked.join(",") || "none"}`,
    });
    return { ok: true, revoked };
  }

  can(extensionId: string, permission: ExtensionPermission): boolean {
    const record = this.records.get(extensionId);
    if (!record) return false;
    const trustCheck = this.trustManager.checkTarget({
      extensionId,
      version: record.manifest.version,
      keyId: record.keyId,
      packageSha256: record.packageSha256,
    });
    if (!trustCheck.ok) return false;
    return record.granted.has(permission);
  }

  requested(extensionId: string): ExtensionPermission[] {
    return [...(this.records.get(extensionId)?.requested ?? [])];
  }

  granted(extensionId: string): ExtensionPermission[] {
    return Array.from(this.records.get(extensionId)?.granted ?? []);
  }

  manifest(extensionId: string): ExtensionManifest | null {
    return this.records.get(extensionId)?.manifest ?? null;
  }

  auditLog(extensionId: string): ExtensionAuditEntry[] {
    return [...(this.externalAudit.get(extensionId) ?? []), ...(this.records.get(extensionId)?.audit ?? [])];
  }

  extensionState(extensionId: string, options: { loaded?: boolean } = {}): ExtensionUserVisibleState | null {
    const record = this.records.get(extensionId);
    if (!record) return null;
    const trust = this.trustManager.trustStatus();
    const trustCheck = this.trustManager.checkTarget({
      extensionId,
      version: record.manifest.version,
      keyId: record.keyId,
      packageSha256: record.packageSha256,
    });
    const isRevoked = !trustCheck.ok || record.disabledInfo !== null;
    const loaded = !isRevoked && Boolean(options.loaded);

    let status: ExtensionRuntimeStatus;
    if (isRevoked) {
      status = "disabled-version-revoked";
    } else if (loaded && record.granted.size === 0 && record.requested.length > 0) {
      status = "disabled-permissions-revoked";
    } else if (loaded) {
      status = "active";
    } else {
      status = "installed-inactive";
    }

    const revocationReason = !trustCheck.ok
      ? trustCheck.entry.reason
      : record.disabledInfo?.reason ?? null;
    const revokedAt = !trustCheck.ok
      ? trustCheck.entry.revokedAt
      : record.disabledInfo?.revokedAt ?? null;
    const revokedBy = !trustCheck.ok
      ? trustCheck.entry.revokedBy
      : record.disabledInfo?.revokedBy ?? null;

    let notice: string;
    if (isRevoked) {
      notice = `Disabled safely: ${record.manifest.id}@${record.manifest.version} is revoked (${revocationReason ?? "revoked"}). Project node data is preserved.`;
    } else if (!trust.newPermissionsAllowed) {
      notice = `${record.manifest.id}@${record.manifest.version} (${status}). ${trust.newPermissionsBlockedReason}`;
    } else {
      notice = `${record.manifest.id}@${record.manifest.version} (${status}); trust rules age ${trust.rulesAgeHuman}.`;
    }

    return {
      extensionId: record.manifest.id,
      name: record.manifest.name,
      version: record.manifest.version,
      status,
      loaded,
      requestedPermissions: [...record.requested],
      grantedPermissions: Array.from(record.granted),
      keyId: record.keyId ?? null,
      packageSha256: record.packageSha256 ?? null,
      revoked: isRevoked,
      revocationReason,
      revokedAt,
      revokedBy,
      disabledAt: record.disabledInfo?.disabledAt ?? null,
      trustRulesAgeMs: trust.rulesAgeMs,
      trustRulesAgeHuman: trust.rulesAgeHuman,
      trustRulesStale: trust.stale,
      online: trust.online,
      canGrantNewPermissions: trust.newPermissionsAllowed,
      newPermissionsBlockedReason: trust.newPermissionsBlockedReason,
      notice,
    };
  }

  listExtensionStates(loadedIds?: ReadonlySet<string>): ExtensionUserVisibleState[] {
    const states: ExtensionUserVisibleState[] = [];
    for (const id of this.records.keys()) {
      const state = this.extensionState(id, { loaded: loadedIds?.has(id) ?? false });
      if (state) states.push(state);
    }
    return states;
  }

  uninstall(extensionId: string): PermissionResult {
    const record = this.records.get(extensionId);
    if (!record) {
      return { ok: false, code: "NOT_INSTALLED", reason: "extension is not installed" };
    }
    const existing = this.externalAudit.get(extensionId) ?? [];
    this.externalAudit.set(extensionId, [
      ...existing,
      ...record.audit,
      {
        action: "uninstall",
        extensionId,
        version: record.manifest.version,
        result: "allowed",
        detail: "extension uninstalled",
        timestamp: this.nowIso(),
      },
    ]);
    this.records.delete(extensionId);
    return { ok: true };
  }
}

// --- Signed extension packages ---------------------------------------------

export interface ExtensionPackage {
  manifest: ExtensionManifest;
  code: string;
  signed: SignedPackage;
}

export type ExtensionPackageVerifyFailureCode =
  | "MALFORMED_PACKAGE"
  | "MANIFEST_MISMATCH"
  | "CODE_MISMATCH";

export type ExtensionPackageVerifyResult =
  | { ok: true; manifest: ExtensionManifest; code: string }
  | {
      ok: false;
      code:
        | ExtensionPackageVerifyFailureCode
        | RevocationFailureCode
        | "MALFORMED"
        | "KEY_MISMATCH"
        | "DIGEST_MISMATCH"
        | "SIGNATURE_INVALID";
      reason: string;
    };

export interface VerifyExtensionPackageOptions {
  trustManager?: ExtensionTrustManager;
}

export function createSignedExtensionPackage(
  manifest: ExtensionManifest,
  code: string,
  privateKeyPem: string,
  keyId: string,
): ExtensionPackage {
  const signed = signPackage(JSON.stringify({ manifest, code }), privateKeyPem, keyId);
  return { manifest, code, signed };
}

export function verifyExtensionPackage(
  pkg: ExtensionPackage,
  publicKeyPem: string,
  expectedKeyId: string,
  options: VerifyExtensionPackageOptions = {},
): ExtensionPackageVerifyResult {
  if (!pkg || typeof pkg.code !== "string" || !pkg.manifest || !pkg.signed) {
    return { ok: false, code: "MALFORMED_PACKAGE", reason: "extension package fields are incomplete" };
  }
  const verified: VerifyResult = verifyPackage(pkg.signed, publicKeyPem, expectedKeyId);
  if (!verified.ok) return verified;
  let payload: { manifest?: unknown; code?: unknown };
  try {
    payload = JSON.parse(pkg.signed.payload) as { manifest?: unknown; code?: unknown };
  } catch {
    return { ok: false, code: "MALFORMED_PACKAGE", reason: "signed payload is not valid JSON" };
  }
  if (typeof payload.code !== "string" || payload.code !== pkg.code) {
    return { ok: false, code: "CODE_MISMATCH", reason: "package code differs from the signed payload" };
  }
  if (JSON.stringify(payload.manifest) !== JSON.stringify(pkg.manifest)) {
    return { ok: false, code: "MANIFEST_MISMATCH", reason: "package manifest differs from the signed payload" };
  }
  const manifestCheck = validateExtensionManifest(pkg.manifest);
  if (!manifestCheck.ok) {
    return {
      ok: false,
      code: "MALFORMED_PACKAGE",
      reason: manifestCheck.diagnostics.map((diagnostic) => diagnostic.message).join("; "),
    };
  }
  if (options.trustManager) {
    const trustCheck = options.trustManager.checkTarget({
      extensionId: manifestCheck.manifest.id,
      version: manifestCheck.manifest.version,
      keyId: pkg.signed.keyId,
      packageSha256: pkg.signed.sha256,
    });
    if (!trustCheck.ok) {
      return { ok: false, code: trustCheck.code, reason: trustCheck.reason };
    }
  }
  return { ok: true, manifest: manifestCheck.manifest, code: pkg.code };
}

// --- Untrusted message boundary --------------------------------------------

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
export const MAX_EXTENSION_MESSAGE_BYTES = 64 * 1024;

export interface SafeParseResult {
  ok: boolean;
  code?: "MESSAGE_NOT_STRING" | "MESSAGE_TOO_LARGE" | "MESSAGE_INVALID_JSON" | "FORBIDDEN_KEY";
  reason?: string;
  value?: unknown;
}

function findForbiddenKey(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findForbiddenKey(item);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key)) return key;
      const found = findForbiddenKey((value as Record<string, unknown>)[key]);
      if (found) return found;
    }
  }
  return null;
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/** Extension -> host messages must be bounded JSON strings; prototype keys are rejected. */
export function safeJsonParse(raw: unknown, maxBytes = MAX_EXTENSION_MESSAGE_BYTES): SafeParseResult {
  if (typeof raw !== "string") {
    return { ok: false, code: "MESSAGE_NOT_STRING", reason: "messages must be JSON strings" };
  }
  if (utf8Length(raw) > maxBytes) {
    return { ok: false, code: "MESSAGE_TOO_LARGE", reason: `message exceeds ${maxBytes} bytes` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, code: "MESSAGE_INVALID_JSON", reason: "message is not valid JSON" };
  }
  const forbidden = findForbiddenKey(parsed);
  if (forbidden) {
    return { ok: false, code: "FORBIDDEN_KEY", reason: `forbidden key '${forbidden}'` };
  }
  return { ok: true, value: parsed };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export interface SanitizedExtensionOutput {
  ok: boolean;
  code?: "OUTPUT_NOT_SERIALIZABLE" | "OUTPUT_TOO_LARGE";
  json: string;
  escapedHtml: string;
  suspiciousPatterns: string[];
}

/** Extension output is always treated as data: JSON text plus escaped HTML, never instructions. */
export function sanitizeUntrustedOutput(value: unknown, maxBytes = 16 * 1024): SanitizedExtensionOutput {
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    json = undefined;
  }
  if (json === undefined) {
    return { ok: false, code: "OUTPUT_NOT_SERIALIZABLE", json: "", escapedHtml: "", suspiciousPatterns: [] };
  }
  if (utf8Length(json) > maxBytes) {
    return { ok: false, code: "OUTPUT_TOO_LARGE", json: "", escapedHtml: "", suspiciousPatterns: [] };
  }
  const scan = scanUntrustedInput(json);
  return {
    ok: true,
    json,
    escapedHtml: escapeHtml(json),
    suspiciousPatterns: scan.patterns,
  };
}

// --- Extension host API and sandbox ----------------------------------------

export type SandboxResult<T extends object = Record<string, never>> =
  | ({ ok: true } & T)
  | { ok: false; code: string; reason: string };

export interface RegisteredCommandInput {
  id: string;
  title: string;
  run: (payload?: unknown) => unknown;
}

export interface RegisteredPanelInput {
  id: string;
  title: string;
}

export interface ProjectSummary {
  projectId: string;
  revision: number;
  title: string;
  nodes: Array<{ id: string; name: string; kind: string; x: number; y: number; width: number; height: number }>;
}

export interface ExtensionHostApi {
  readonly extensionId: string;
  registerCommand(input: RegisteredCommandInput): SandboxResult<{ commandId: string }>;
  addPanel(input: RegisteredPanelInput): SandboxResult<{ panelId: string }>;
  readProject(): SandboxResult<{ project: ProjectSummary }>;
  proposeOperations(
    operations: Operation[],
    summary: string,
  ): SandboxResult<{ proposalId: string; digest: string; expectedRevision: number }>;
}

export interface ExtensionActivate {
  (api: ExtensionHostApi): void;
}

export interface ExtensionProposal {
  id: string;
  extensionId: string;
  expectedRevision: number;
  operations: Operation[];
  digest: string;
  summary: string;
  status: "pending" | "approved" | "applied" | "rejected";
  approvedBy: string | null;
}

interface LoadedExtension {
  manifest: ExtensionManifest;
  activate: ExtensionActivate;
  commands: Map<string, RegisteredCommandInput>;
  panels: Map<string, RegisteredPanelInput>;
  proposals: Map<string, ExtensionProposal>;
}

export interface ExtensionLoadResult {
  ok: boolean;
  code?: string;
  reason?: string;
  extensionId?: string;
  commands?: string[];
  panels?: string[];
}

export interface SafeDisableEntry {
  extensionId: string;
  version: string;
  code: string;
  reason: string;
  cancelledProposalIds: string[];
}

export interface ExtensionSandbox {
  load(manifest: ExtensionManifest, activate: ExtensionActivate, options?: ExtensionInstallOptions): ExtensionLoadResult;
  invokeCommand(extensionId: string, commandId: string, payload?: unknown): SandboxResult<{ output: SanitizedExtensionOutput }>;
  panels(extensionId: string): RegisteredPanelInput[];
  commands(extensionId: string): RegisteredCommandInput[];
  proposals(): ExtensionProposal[];
  approveProposal(proposalId: string, approver: Actor): SandboxResult<{ proposalId: string }>;
  rejectProposal(proposalId: string, approver: Actor): SandboxResult<{ proposalId: string }>;
  applyProposal(proposalId: string): SandboxResult<{ revision: number }>;
  sendMessage(extensionId: string, raw: unknown): SandboxResult<{ value: unknown }>;
  /** Remove loaded extension state (used after uninstall/revocation); document is untouched. */
  unload(extensionId: string): SandboxResult<{ extensionId: string }>;
  /** Enforce current revocation rules across loaded extensions and pending proposals; document nodes stay intact. */
  enforceRevocations(): { disabled: SafeDisableEntry[] };
  extensionState(extensionId: string): ExtensionUserVisibleState | null;
  extensionStates(): ExtensionUserVisibleState[];
  trustStatus(): ExtensionTrustStatus;
  documentSnapshot(): Document;
  revision(): number;
}

export function createExtensionSandbox(options: {
  projectId: string;
  document: Document;
  registry: ExtensionPermissionRegistry;
}): ExtensionSandbox {
  const store = new DocumentStore({ document: options.document });
  const owner = createOwnerActor("sandbox-owner");
  const loaded = new Map<string, LoadedExtension>();
  const proposals = new Map<string, ExtensionProposal>();
  let proposalCounter = 0;

  function safeDisableExtension(
    extensionId: string,
    code: string,
    reason: string,
    revokedBy?: string,
    revokedAt?: string,
  ): string[] {
    loaded.delete(extensionId);
    const cancelledProposalIds: string[] = [];
    for (const proposal of proposals.values()) {
      if (proposal.extensionId === extensionId && (proposal.status === "pending" || proposal.status === "approved")) {
        proposal.status = "rejected";
        cancelledProposalIds.push(proposal.id);
      }
    }
    options.registry.recordSafeDisable(extensionId, code, reason, revokedBy, revokedAt);
    return cancelledProposalIds;
  }

  function enforceExtensionNotRevoked(
    extensionId: string,
    versionOverride?: string,
    installOptions?: ExtensionInstallOptions,
  ): { ok: true } | { ok: false; code: string; reason: string } {
    const state = loaded.get(extensionId);
    const version = versionOverride ?? state?.manifest.version ?? options.registry.manifest(extensionId)?.version;
    if (!version) return { ok: true };
    const check = options.registry.isVersionRevoked(
      extensionId,
      version,
      installOptions?.keyId,
      installOptions?.packageSha256,
    );
    if (!check.ok) {
      safeDisableExtension(extensionId, check.code, check.reason, check.entry.revokedBy, check.entry.revokedAt);
      return { ok: false, code: check.code, reason: check.reason };
    }
    return { ok: true };
  }

  function permissionDenied<T extends object = Record<string, never>>(
    extensionId: string,
    permission: ExtensionPermission,
  ): SandboxResult<T> {
    return {
      ok: false,
      code: "PERMISSION_DENIED",
      reason: `extension '${extensionId}' lacks granted permission '${permission}'`,
    };
  }

  function projectSummary(): ProjectSummary {
    const document = store.getSnapshot();
    const nodes = document.manifest.pages.flatMap((page) =>
      page.nodes.map((node) => ({
        id: node.id.value,
        name: node.name,
        kind: node.kind,
        x: node.geometry.x,
        y: node.geometry.y,
        width: node.geometry.width,
        height: node.geometry.height,
      })),
    );
    return {
      projectId: options.projectId,
      revision: document.manifest.revision,
      title: document.manifest.title,
      nodes,
    };
  }

  function createApi(extensionId: string, state: LoadedExtension): ExtensionHostApi {
    return {
      extensionId,
      registerCommand(input) {
        const trust = enforceExtensionNotRevoked(extensionId, state.manifest.version);
        if (!trust.ok) return trust;
        if (!options.registry.can(extensionId, "command:register")) {
          return permissionDenied(extensionId, "command:register");
        }
        if (!input || typeof input.id !== "string" || typeof input.title !== "string" || typeof input.run !== "function") {
          return { ok: false, code: "INVALID_COMMAND", reason: "command needs id, title and run" };
        }
        state.commands.set(input.id, input);
        return { ok: true, commandId: input.id };
      },
      addPanel(input) {
        const trust = enforceExtensionNotRevoked(extensionId, state.manifest.version);
        if (!trust.ok) return trust;
        if (!options.registry.can(extensionId, "ui:panel")) {
          return permissionDenied(extensionId, "ui:panel");
        }
        if (!input || typeof input.id !== "string" || typeof input.title !== "string") {
          return { ok: false, code: "INVALID_PANEL", reason: "panel needs id and title" };
        }
        state.panels.set(input.id, { id: input.id, title: input.title });
        return { ok: true, panelId: input.id };
      },
      readProject() {
        const trust = enforceExtensionNotRevoked(extensionId, state.manifest.version);
        if (!trust.ok) return trust;
        if (!options.registry.can(extensionId, "project:read")) {
          return permissionDenied(extensionId, "project:read");
        }
        return { ok: true, project: projectSummary() };
      },
      proposeOperations(operations, summary) {
        const trust = enforceExtensionNotRevoked(extensionId, state.manifest.version);
        if (!trust.ok) return trust;
        if (!options.registry.can(extensionId, "project:propose")) {
          return permissionDenied(extensionId, "project:propose");
        }
        if (!Array.isArray(operations) || operations.length === 0) {
          return { ok: false, code: "INVALID_OPERATIONS", reason: "at least one operation is required" };
        }
        proposalCounter += 1;
        const proposal: ExtensionProposal = {
          id: `ext-proposal-${proposalCounter}`,
          extensionId,
          expectedRevision: store.getRevision(),
          operations: JSON.parse(JSON.stringify(operations)) as Operation[],
          digest: operationsDigest(operations),
          summary: typeof summary === "string" ? summary.slice(0, 200) : "",
          status: "pending",
          approvedBy: null,
        };
        state.proposals.set(proposal.id, proposal);
        proposals.set(proposal.id, proposal);
        return {
          ok: true,
          proposalId: proposal.id,
          digest: proposal.digest,
          expectedRevision: proposal.expectedRevision,
        };
      },
    };
  }

  const sandbox: ExtensionSandbox = {
    load(manifest, activate, loadOptions) {
      const validation = validateExtensionManifest(manifest);
      if (!validation.ok) {
        return {
          ok: false,
          code: "INVALID_MANIFEST",
          reason: validation.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`).join("; "),
        };
      }
      if (!options.registry.manifest(manifest.id)) {
        return { ok: false, code: "NOT_INSTALLED", reason: "extension must be installed before load" };
      }
      const trust = enforceExtensionNotRevoked(validation.manifest.id, validation.manifest.version, loadOptions);
      if (!trust.ok) {
        return {
          ok: false,
          code: trust.code,
          reason: trust.reason,
          extensionId: validation.manifest.id,
        };
      }
      const negotiation = negotiateExtensionApi(validation.manifest, EXTENSION_API_VERSION);
      if (!negotiation.ok) {
        return { ok: false, code: negotiation.code, reason: negotiation.reason };
      }
      const existing = loaded.get(manifest.id);
      const state: LoadedExtension = {
        manifest: validation.manifest,
        activate,
        commands: new Map(),
        panels: new Map(),
        proposals: existing?.proposals ?? new Map(),
      };
      loaded.set(manifest.id, state);
      try {
        activate(createApi(manifest.id, state));
      } catch (error) {
        loaded.delete(manifest.id);
        return {
          ok: false,
          code: "ACTIVATION_FAILED",
          reason: error instanceof Error ? error.message : String(error),
          extensionId: manifest.id,
        };
      }
      return {
        ok: true,
        extensionId: manifest.id,
        commands: Array.from(state.commands.keys()),
        panels: Array.from(state.panels.keys()),
      };
    },
    invokeCommand(extensionId, commandId, payload) {
      const trust = enforceExtensionNotRevoked(extensionId);
      if (!trust.ok) return trust;
      const state = loaded.get(extensionId);
      if (!state) return { ok: false, code: "NOT_LOADED", reason: "extension is not loaded" };
      if (!options.registry.can(extensionId, "command:register")) {
        return permissionDenied(extensionId, "command:register");
      }
      const command = state.commands.get(commandId);
      if (!command) return { ok: false, code: "COMMAND_NOT_FOUND", reason: `unknown command '${commandId}'` };
      try {
        const value = command.run(payload);
        const postRunTrust = enforceExtensionNotRevoked(extensionId);
        if (!postRunTrust.ok) return postRunTrust;
        return { ok: true, output: sanitizeUntrustedOutput(value) };
      } catch (error) {
        return {
          ok: false,
          code: "COMMAND_FAILED",
          reason: error instanceof Error ? error.message : String(error),
        };
      }
    },
    panels(extensionId) {
      if (!enforceExtensionNotRevoked(extensionId).ok) return [];
      if (!options.registry.can(extensionId, "ui:panel")) return [];
      return Array.from(loaded.get(extensionId)?.panels.values() ?? []);
    },
    commands(extensionId) {
      if (!enforceExtensionNotRevoked(extensionId).ok) return [];
      if (!options.registry.can(extensionId, "command:register")) return [];
      return Array.from(loaded.get(extensionId)?.commands.values() ?? []);
    },
    proposals: () => Array.from(proposals.values()),
    approveProposal(proposalId, approver) {
      const proposal = proposals.get(proposalId);
      if (!proposal) return { ok: false, code: "PROPOSAL_NOT_FOUND", reason: "proposal not found" };
      const trust = enforceExtensionNotRevoked(proposal.extensionId);
      if (!trust.ok) return trust;
      if (proposal.status !== "pending") {
        return { ok: false, code: "PROPOSAL_NOT_PENDING", reason: `proposal is ${proposal.status}` };
      }
      if (approver.kind !== "owner" && approver.kind !== "editor") {
        return { ok: false, code: "APPROVER_NOT_OWNER", reason: "only an owner or editor may approve" };
      }
      proposal.status = "approved";
      proposal.approvedBy = approver.id;
      return { ok: true, proposalId };
    },
    rejectProposal(proposalId, approver) {
      const proposal = proposals.get(proposalId);
      if (!proposal) return { ok: false, code: "PROPOSAL_NOT_FOUND", reason: "proposal not found" };
      if (proposal.status !== "pending") {
        return { ok: false, code: "PROPOSAL_NOT_PENDING", reason: `proposal is ${proposal.status}` };
      }
      if (approver.kind !== "owner" && approver.kind !== "editor") {
        return { ok: false, code: "APPROVER_NOT_OWNER", reason: "only an owner or editor may reject" };
      }
      proposal.status = "rejected";
      return { ok: true, proposalId };
    },
    applyProposal(proposalId) {
      const proposal = proposals.get(proposalId);
      if (!proposal) return { ok: false, code: "PROPOSAL_NOT_FOUND", reason: "proposal not found" };
      const trust = enforceExtensionNotRevoked(proposal.extensionId);
      if (!trust.ok) return trust;
      if (proposal.status === "pending") {
        return { ok: false, code: "APPROVAL_REQUIRED", reason: "explicit approval is required" };
      }
      if (proposal.status !== "approved") {
        return { ok: false, code: "PROPOSAL_NOT_APPROVED", reason: `proposal is ${proposal.status}` };
      }
      if (proposal.expectedRevision !== store.getRevision()) {
        proposal.status = "rejected";
        return {
          ok: false,
          code: "REVISION_CONFLICT",
          reason: `proposal base revision ${proposal.expectedRevision} is stale (current ${store.getRevision()})`,
        };
      }
      const result = store.applyBatch(
        { expected_revision: proposal.expectedRevision, operations: proposal.operations },
        owner,
      );
      if (!result.ok) {
        return { ok: false, code: result.error.code, reason: result.error.message };
      }
      proposal.status = "applied";
      return { ok: true, revision: store.getRevision() };
    },
    sendMessage(extensionId, raw) {
      if (!options.registry.manifest(extensionId)) {
        return { ok: false, code: "NOT_INSTALLED", reason: "extension is not installed" };
      }
      const trust = enforceExtensionNotRevoked(extensionId);
      if (!trust.ok) return trust;
      if (!loaded.has(extensionId)) return { ok: false, code: "NOT_LOADED", reason: "extension is not loaded" };
      const parsed = safeJsonParse(raw);
      if (!parsed.ok) return { ok: false, code: parsed.code ?? "INVALID_MESSAGE", reason: parsed.reason ?? "invalid" };
      return { ok: true, value: parsed.value };
    },
    unload(extensionId) {
      if (!loaded.has(extensionId)) {
        return { ok: false, code: "NOT_LOADED", reason: "extension is not loaded" };
      }
      loaded.delete(extensionId);
      return { ok: true, extensionId };
    },
    enforceRevocations() {
      const disabled: SafeDisableEntry[] = [];
      const seen = new Set<string>();
      for (const [extensionId, state] of Array.from(loaded.entries())) {
        seen.add(extensionId);
        const check = options.registry.isVersionRevoked(extensionId, state.manifest.version);
        if (!check.ok) {
          const cancelledProposalIds = safeDisableExtension(
            extensionId,
            check.code,
            check.reason,
            check.entry.revokedBy,
            check.entry.revokedAt,
          );
          disabled.push({
            extensionId,
            version: state.manifest.version,
            code: check.code,
            reason: check.reason,
            cancelledProposalIds,
          });
        }
      }
      for (const state of options.registry.listExtensionStates()) {
        if (seen.has(state.extensionId)) continue;
        const check = options.registry.isVersionRevoked(state.extensionId, state.version);
        if (!check.ok) {
          const cancelledProposalIds = safeDisableExtension(
            state.extensionId,
            check.code,
            check.reason,
            check.entry.revokedBy,
            check.entry.revokedAt,
          );
          if (cancelledProposalIds.length > 0 || !state.revoked) {
            disabled.push({
              extensionId: state.extensionId,
              version: state.version,
              code: check.code,
              reason: check.reason,
              cancelledProposalIds,
            });
          }
        }
      }
      return { disabled };
    },
    extensionState: (extensionId) =>
      options.registry.extensionState(extensionId, { loaded: loaded.has(extensionId) }),
    extensionStates: () => options.registry.listExtensionStates(new Set(loaded.keys())),
    trustStatus: () => options.registry.trustStatus(),
    documentSnapshot: () => store.getDocument(),
    revision: () => store.getRevision(),
  };
  return sandbox;
}

// --- Sample extension -------------------------------------------------------

export const SAMPLE_EXTENSION_MANIFEST: ExtensionManifest = {
  schema: EXTENSION_SCHEMA,
  id: "layouthero.sample.panel",
  name: "Sample design panel",
  version: "1.0.0",
  apiVersion: "1.0.0",
  hostRange: "^1.0.0",
  permissions: ["project:read", "project:propose", "ui:panel", "command:register"],
};

export function createSampleExtension(): {
  manifest: ExtensionManifest;
  activate: ExtensionActivate;
} {
  return {
    manifest: SAMPLE_EXTENSION_MANIFEST,
    activate(api) {
      api.addPanel({ id: "sample.panel", title: "Sample design panel" });
      api.registerCommand({
        id: "sample.rename-first",
        title: "Sample: rename first node",
        run() {
          const project = api.readProject();
          if (!project.ok) return project;
          const first = project.project.nodes[0];
          if (!first) return { status: "no-nodes", summary: "Project has no nodes" };
          const proposal = api.proposeOperations(
            [{ kind: "UpdateNode", id: { value: first.id }, patch: { name: `${first.name} (sample)` } }],
            `Rename node '${first.name}'`,
          );
          if (!proposal.ok) return proposal;
          return {
            status: "proposal-created",
            proposalId: proposal.proposalId,
            summary: `Proposed rename of ${first.name}`,
          };
        },
      });
    },
  };
}

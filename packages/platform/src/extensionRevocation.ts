// SE15 — Extension revocation list format, trust-rule staleness/offline policy,
// and user-visible trust status. Built on top of @layouthero/platform's signed
// package primitives and @layouthero/permissions audit redaction.
import { redactAuditString } from "@layouthero/permissions";
import { signPackage, verifyPackage, type SignedPackage } from "./release";

export const EXTENSION_REVOCATION_SCHEMA = "layouthero-extension-revocation-v1" as const;
export const DEFAULT_TRUST_RULES_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface ExtensionRevocationEntry {
  id: string;
  extensionId: string;
  /** Specific semver x.y.z, or "*" for all versions of the extension. */
  version: string;
  keyId?: string;
  packageSha256?: string;
  reason: string;
  revokedAt: string;
  revokedBy: string;
  severity?: "critical" | "warning";
}

export interface ExtensionRevocationList {
  schema: typeof EXTENSION_REVOCATION_SCHEMA;
  revision: number;
  issuedAt: string;
  maxAgeMs?: number;
  entries: ExtensionRevocationEntry[];
}

export interface RevocationDiagnostic {
  code: string;
  message: string;
}

export type RevocationListValidation =
  | { ok: true; list: ExtensionRevocationList; diagnostics: [] }
  | { ok: false; list: null; diagnostics: RevocationDiagnostic[] };

export type RevocationFailureCode = "VERSION_REVOKED" | "KEY_REVOKED" | "PACKAGE_REVOKED";

export type TrustCheckResult =
  | { ok: true }
  | { ok: false; code: RevocationFailureCode; reason: string; entry: ExtensionRevocationEntry };

export interface RevocationListAuditEntry {
  action: string;
  extensionId: string;
  version?: string;
  result: "allowed" | "denied";
  detail: string;
  timestamp: string;
}

export type NewPermissionGateResult =
  | {
      allowed: true;
      rulesAgeMs: number;
      rulesAgeHuman: string;
      stale: boolean;
      online: boolean;
    }
  | {
      allowed: false;
      code: "OFFLINE_TRUST_CHECK_REQUIRED" | "TRUST_RULES_STALE";
      reason: string;
      rulesAgeMs: number;
      rulesAgeHuman: string;
      stale: boolean;
      online: boolean;
    };

export interface ExtensionTrustStatus {
  online: boolean;
  listRevision: number;
  issuedAt: string;
  evaluatedAt: string;
  rulesAgeMs: number;
  rulesAgeHuman: string;
  maxAgeMs: number;
  stale: boolean;
  newPermissionsAllowed: boolean;
  blockedCode: "OFFLINE_TRUST_CHECK_REQUIRED" | "TRUST_RULES_STALE" | null;
  newPermissionsBlockedReason: string | null;
  revokedCount: number;
  entries: ExtensionRevocationEntry[];
  summary: string;
}

export interface ExtensionTrustManagerOptions {
  online?: boolean;
  maxAgeMs?: number;
  clock?: () => number;
  initialList?: ExtensionRevocationList;
  denyNewPermissionsWhenOffline?: boolean;
  denyNewPermissionsWhenStale?: boolean;
}

const EXTENSION_ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isValidIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !Number.isNaN(Date.parse(value));
}

function hasForbiddenJsonKey(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = hasForbiddenJsonKey(item);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      if (FORBIDDEN_JSON_KEYS.has(key)) return key;
      const found = hasForbiddenJsonKey((value as Record<string, unknown>)[key]);
      if (found) return found;
    }
  }
  return null;
}

export function formatTrustRulesAge(ageMs: number): string {
  if (!Number.isFinite(ageMs) || ageMs <= 0) return "0s";
  const totalSeconds = Math.floor(ageMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) return `${totalHours}h ${remMinutes}m`;
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return `${days}d ${remHours}h`;
}

export function validateExtensionRevocationList(raw: unknown): RevocationListValidation {
  const diagnostics: RevocationDiagnostic[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      list: null,
      diagnostics: [{ code: "INVALID_TYPE", message: "revocation list must be an object" }],
    };
  }
  const value = raw as Record<string, unknown>;
  if (value.schema !== EXTENSION_REVOCATION_SCHEMA) {
    diagnostics.push({
      code: "UNKNOWN_SCHEMA",
      message: `schema must be '${EXTENSION_REVOCATION_SCHEMA}'`,
    });
  }
  if (typeof value.revision !== "number" || !Number.isInteger(value.revision) || value.revision < 0) {
    diagnostics.push({ code: "INVALID_REVISION", message: "revision must be a non-negative integer" });
  }
  if (!isValidIsoTimestamp(value.issuedAt)) {
    diagnostics.push({ code: "INVALID_ISSUED_AT", message: "issuedAt must be a valid ISO-8601 timestamp" });
  }
  if (
    value.maxAgeMs !== undefined &&
    (typeof value.maxAgeMs !== "number" || !Number.isFinite(value.maxAgeMs) || value.maxAgeMs <= 0)
  ) {
    diagnostics.push({ code: "INVALID_MAX_AGE", message: "maxAgeMs must be a positive finite number" });
  }

  const entries: ExtensionRevocationEntry[] = [];
  if (!Array.isArray(value.entries)) {
    diagnostics.push({ code: "INVALID_ENTRIES", message: "entries must be an array" });
  } else {
    const seenIds = new Set<string>();
    for (let i = 0; i < value.entries.length; i += 1) {
      const item = value.entries[i];
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        diagnostics.push({ code: "INVALID_ENTRY", message: `entries[${i}] must be an object` });
        continue;
      }
      const entry = item as Record<string, unknown>;
      if (typeof entry.id !== "string" || entry.id.trim().length === 0) {
        diagnostics.push({ code: "INVALID_ENTRY_ID", message: `entries[${i}].id must be non-empty` });
      } else if (seenIds.has(entry.id)) {
        diagnostics.push({ code: "DUPLICATE_ENTRY_ID", message: `duplicate revocation id '${entry.id}'` });
      } else {
        seenIds.add(entry.id);
      }
      if (
        typeof entry.extensionId !== "string" ||
        (entry.extensionId !== "*" && !EXTENSION_ID_RE.test(entry.extensionId))
      ) {
        diagnostics.push({
          code: "INVALID_EXTENSION_ID",
          message: `entries[${i}].extensionId must be '*' or a valid extension id`,
        });
      }
      if (
        typeof entry.version !== "string" ||
        (entry.version !== "*" && !SEMVER_RE.test(entry.version))
      ) {
        diagnostics.push({
          code: "INVALID_VERSION",
          message: `entries[${i}].version must be '*' or semver x.y.z`,
        });
      }
      if (entry.keyId !== undefined && (typeof entry.keyId !== "string" || entry.keyId.trim().length === 0)) {
        diagnostics.push({ code: "INVALID_KEY_ID", message: `entries[${i}].keyId must be a non-empty string` });
      }
      if (
        entry.packageSha256 !== undefined &&
        (typeof entry.packageSha256 !== "string" || !SHA256_RE.test(entry.packageSha256))
      ) {
        diagnostics.push({
          code: "INVALID_PACKAGE_SHA256",
          message: `entries[${i}].packageSha256 must be a 64-character hex SHA-256 digest`,
        });
      }
      if (
        entry.extensionId === "*" &&
        entry.version === "*" &&
        entry.keyId === undefined &&
        entry.packageSha256 === undefined
      ) {
        diagnostics.push({
          code: "WILDCARD_TOO_BROAD",
          message: `entries[${i}] cannot match '*' extension and '*' version without keyId or packageSha256`,
        });
      }
      if (typeof entry.reason !== "string" || entry.reason.trim().length === 0) {
        diagnostics.push({ code: "INVALID_REASON", message: `entries[${i}].reason must be non-empty` });
      }
      if (!isValidIsoTimestamp(entry.revokedAt)) {
        diagnostics.push({
          code: "INVALID_REVOKED_AT",
          message: `entries[${i}].revokedAt must be a valid ISO-8601 timestamp`,
        });
      }
      if (typeof entry.revokedBy !== "string" || entry.revokedBy.trim().length === 0) {
        diagnostics.push({ code: "INVALID_REVOKED_BY", message: `entries[${i}].revokedBy must be non-empty` });
      }
      if (entry.severity !== undefined && entry.severity !== "critical" && entry.severity !== "warning") {
        diagnostics.push({
          code: "INVALID_SEVERITY",
          message: `entries[${i}].severity must be 'critical' or 'warning'`,
        });
      }
      if (diagnostics.length === 0) {
        entries.push({
          id: entry.id as string,
          extensionId: entry.extensionId as string,
          version: entry.version as string,
          ...(entry.keyId !== undefined ? { keyId: entry.keyId as string } : {}),
          ...(entry.packageSha256 !== undefined
            ? { packageSha256: (entry.packageSha256 as string).toLowerCase() }
            : {}),
          reason: entry.reason as string,
          revokedAt: entry.revokedAt as string,
          revokedBy: entry.revokedBy as string,
          severity: (entry.severity as "critical" | "warning" | undefined) ?? "critical",
        });
      }
    }
  }

  if (diagnostics.length > 0) {
    return { ok: false, list: null, diagnostics };
  }

  return {
    ok: true,
    list: {
      schema: EXTENSION_REVOCATION_SCHEMA,
      revision: value.revision as number,
      issuedAt: value.issuedAt as string,
      ...(value.maxAgeMs !== undefined ? { maxAgeMs: value.maxAgeMs as number } : {}),
      entries,
    },
    diagnostics: [],
  };
}

export function createSignedRevocationList(
  list: ExtensionRevocationList,
  privateKeyPem: string,
  keyId: string,
): SignedPackage {
  const validation = validateExtensionRevocationList(list);
  if (!validation.ok) {
    throw new Error(
      `invalid revocation list: ${validation.diagnostics.map((d) => `${d.code}: ${d.message}`).join("; ")}`,
    );
  }
  return signPackage(JSON.stringify(validation.list), privateKeyPem, keyId);
}

export type RevocationListVerifyResult =
  | { ok: true; list: ExtensionRevocationList }
  | { ok: false; code: string; reason: string };

export function verifySignedRevocationList(
  signed: SignedPackage,
  publicKeyPem: string,
  expectedKeyId: string,
): RevocationListVerifyResult {
  const verified = verifyPackage(signed, publicKeyPem, expectedKeyId);
  if (!verified.ok) return verified;

  let parsed: unknown;
  try {
    parsed = JSON.parse(signed.payload);
  } catch {
    return { ok: false, code: "MALFORMED_REVOCATION_LIST", reason: "revocation payload is not valid JSON" };
  }
  const forbiddenKey = hasForbiddenJsonKey(parsed);
  if (forbiddenKey) {
    return { ok: false, code: "FORBIDDEN_KEY", reason: `forbidden key '${forbiddenKey}' in revocation list` };
  }
  const validated = validateExtensionRevocationList(parsed);
  if (!validated.ok) {
    return {
      ok: false,
      code: "INVALID_REVOCATION_LIST",
      reason: validated.diagnostics.map((d) => `${d.code}: ${d.message}`).join("; "),
    };
  }
  return { ok: true, list: validated.list };
}

export type TrustApplyResult =
  | { ok: true; listRevision: number; entryCount: number }
  | { ok: false; code: string; reason: string };

export class ExtensionTrustManager {
  private online: boolean;
  private readonly defaultMaxAgeMs: number;
  private readonly clock: () => number;
  private readonly denyNewPermissionsWhenOffline: boolean;
  private readonly denyNewPermissionsWhenStale: boolean;
  private list: ExtensionRevocationList;
  private localEntries: ExtensionRevocationEntry[] = [];
  private localCounter = 0;
  private readonly auditEntries: RevocationListAuditEntry[] = [];

  constructor(options: ExtensionTrustManagerOptions = {}) {
    this.clock = options.clock ?? (() => Date.now());
    this.online = options.online ?? true;
    this.defaultMaxAgeMs = options.maxAgeMs ?? DEFAULT_TRUST_RULES_MAX_AGE_MS;
    this.denyNewPermissionsWhenOffline = options.denyNewPermissionsWhenOffline ?? true;
    this.denyNewPermissionsWhenStale = options.denyNewPermissionsWhenStale ?? true;

    if (options.initialList) {
      const check = validateExtensionRevocationList(options.initialList);
      if (!check.ok) {
        throw new Error(
          `invalid initialList: ${check.diagnostics.map((d) => `${d.code}: ${d.message}`).join("; ")}`,
        );
      }
      this.list = check.list;
    } else {
      this.list = {
        schema: EXTENSION_REVOCATION_SCHEMA,
        revision: 0,
        issuedAt: new Date(this.clock()).toISOString(),
        entries: [],
      };
    }
  }

  private nowIso(): string {
    return new Date(this.clock()).toISOString();
  }

  private recordAudit(
    action: string,
    extensionId: string,
    result: "allowed" | "denied",
    detail: string,
    version?: string,
  ): void {
    this.auditEntries.push({
      action,
      extensionId,
      ...(version !== undefined ? { version } : {}),
      result,
      detail: redactAuditString(detail),
      timestamp: this.nowIso(),
    });
  }

  setOnline(online: boolean): void {
    this.online = online;
    this.recordAudit(
      online ? "trust:online" : "trust:offline",
      "*",
      "allowed",
      online ? "connection restored for trust verification" : "connection lost; running with cached trust rules",
    );
  }

  isOnline(): boolean {
    return this.online;
  }

  applyRevocationList(rawList: ExtensionRevocationList): TrustApplyResult {
    const validated = validateExtensionRevocationList(rawList);
    if (!validated.ok) {
      const reason = validated.diagnostics.map((d) => `${d.code}: ${d.message}`).join("; ");
      this.recordAudit("trust:apply_list", "*", "denied", reason);
      return { ok: false, code: "INVALID_REVOCATION_LIST", reason };
    }
    if (validated.list.revision < this.list.revision) {
      const reason = `revocation list revision ${validated.list.revision} is older than installed revision ${this.list.revision}`;
      this.recordAudit("trust:apply_list", "*", "denied", reason);
      return { ok: false, code: "REVOCATION_LIST_ROLLBACK", reason };
    }
    this.list = validated.list;
    this.recordAudit(
      "trust:apply_list",
      "*",
      "allowed",
      `applied revocation list revision=${validated.list.revision} entries=${validated.list.entries.length} issuedAt=${validated.list.issuedAt}`,
    );
    return {
      ok: true,
      listRevision: validated.list.revision,
      entryCount: validated.list.entries.length,
    };
  }

  applySignedRevocationList(
    signed: SignedPackage,
    publicKeyPem: string,
    expectedKeyId: string,
  ): TrustApplyResult {
    const verified = verifySignedRevocationList(signed, publicKeyPem, expectedKeyId);
    if (!verified.ok) {
      this.recordAudit("trust:apply_signed_list", "*", "denied", `${verified.code}: ${verified.reason}`);
      return verified;
    }
    return this.applyRevocationList(verified.list);
  }

  revokeVersion(input: {
    extensionId: string;
    version: string;
    reason: string;
    revokedBy?: string;
    keyId?: string;
    packageSha256?: string;
    severity?: "critical" | "warning";
  }): { ok: true; entry: ExtensionRevocationEntry } | { ok: false; code: string; reason: string } {
    if (input.extensionId !== "*" && !EXTENSION_ID_RE.test(input.extensionId)) {
      return { ok: false, code: "INVALID_EXTENSION_ID", reason: "invalid extensionId" };
    }
    if (input.version !== "*" && !SEMVER_RE.test(input.version)) {
      return { ok: false, code: "INVALID_VERSION", reason: "version must be '*' or semver x.y.z" };
    }
    if (input.extensionId === "*" && input.version === "*" && !input.keyId && !input.packageSha256) {
      return {
        ok: false,
        code: "WILDCARD_TOO_BROAD",
        reason: "cannot revoke '*' extension and '*' version without keyId or packageSha256",
      };
    }
    if (!input.reason || input.reason.trim().length === 0) {
      return { ok: false, code: "INVALID_REASON", reason: "revocation reason is required" };
    }
    if (input.packageSha256 !== undefined && !SHA256_RE.test(input.packageSha256)) {
      return { ok: false, code: "INVALID_PACKAGE_SHA256", reason: "invalid sha256 digest" };
    }
    this.localCounter += 1;
    const entry: ExtensionRevocationEntry = {
      id: `local-rev-${this.localCounter}`,
      extensionId: input.extensionId,
      version: input.version,
      ...(input.keyId !== undefined ? { keyId: input.keyId } : {}),
      ...(input.packageSha256 !== undefined ? { packageSha256: input.packageSha256.toLowerCase() } : {}),
      reason: redactAuditString(input.reason.trim()),
      revokedAt: this.nowIso(),
      revokedBy: input.revokedBy?.trim() || "local-owner",
      severity: input.severity ?? "critical",
    };
    this.localEntries.push(entry);
    this.recordAudit(
      "trust:revoke_version",
      entry.extensionId,
      "allowed",
      `revoked version=${entry.version} by=${entry.revokedBy}: ${entry.reason}`,
      entry.version,
    );
    return { ok: true, entry };
  }

  allEntries(): ExtensionRevocationEntry[] {
    return [...this.list.entries, ...this.localEntries];
  }

  checkTarget(target: {
    extensionId: string;
    version: string;
    keyId?: string;
    packageSha256?: string;
  }): TrustCheckResult {
    const entries = this.allEntries();
    for (const entry of entries) {
      if (
        entry.packageSha256 &&
        target.packageSha256 &&
        entry.packageSha256.toLowerCase() === target.packageSha256.toLowerCase()
      ) {
        return {
          ok: false,
          code: "PACKAGE_REVOKED",
          reason: `extension package '${target.extensionId}@${target.version}' digest is revoked: ${entry.reason}`,
          entry,
        };
      }
      if (entry.keyId && target.keyId && entry.keyId === target.keyId) {
        return {
          ok: false,
          code: "KEY_REVOKED",
          reason: `signing key '${target.keyId}' for '${target.extensionId}@${target.version}' is revoked: ${entry.reason}`,
          entry,
        };
      }
      const extMatches = entry.extensionId === target.extensionId || entry.extensionId === "*";
      const verMatches = entry.version === target.version || entry.version === "*";
      // Entries that carry a keyId or packageSha256 without matching the target above
      // must not match solely on wildcard extension/version.
      if (entry.keyId || entry.packageSha256) {
        if (entry.extensionId !== "*" && entry.extensionId === target.extensionId && verMatches && !target.keyId && !target.packageSha256) {
          return {
            ok: false,
            code: "VERSION_REVOKED",
            reason: `extension '${target.extensionId}' version '${target.version}' is revoked: ${entry.reason}`,
            entry,
          };
        }
        continue;
      }
      if (extMatches && verMatches) {
        return {
          ok: false,
          code: "VERSION_REVOKED",
          reason: `extension '${target.extensionId}' version '${target.version}' is revoked: ${entry.reason}`,
          entry,
        };
      }
    }
    return { ok: true };
  }

  canGrantNewPermissions(): NewPermissionGateResult {
    const nowMs = this.clock();
    const issuedMs = Date.parse(this.list.issuedAt);
    const rulesAgeMs = Number.isFinite(issuedMs) ? Math.max(0, nowMs - issuedMs) : 0;
    const effectiveMaxAgeMs = this.list.maxAgeMs ?? this.defaultMaxAgeMs;
    const stale = Number.isFinite(effectiveMaxAgeMs) ? rulesAgeMs > effectiveMaxAgeMs : false;
    const rulesAgeHuman = formatTrustRulesAge(rulesAgeMs);

    if (!this.online && this.denyNewPermissionsWhenOffline) {
      return {
        allowed: false,
        code: "OFFLINE_TRUST_CHECK_REQUIRED",
        reason: `offline: trust rules cannot be refreshed (trust rules age: ${rulesAgeHuman}${stale ? ", stale" : ""}); new permissions are denied`,
        rulesAgeMs,
        rulesAgeHuman,
        stale,
        online: false,
      };
    }

    if (stale && this.denyNewPermissionsWhenStale) {
      return {
        allowed: false,
        code: "TRUST_RULES_STALE",
        reason: `trust rules are stale (age: ${rulesAgeHuman}, max: ${formatTrustRulesAge(effectiveMaxAgeMs)}); refresh trust rules before granting new permissions`,
        rulesAgeMs,
        rulesAgeHuman,
        stale: true,
        online: this.online,
      };
    }

    return {
      allowed: true,
      rulesAgeMs,
      rulesAgeHuman,
      stale,
      online: this.online,
    };
  }

  trustStatus(): ExtensionTrustStatus {
    const nowMs = this.clock();
    const issuedMs = Date.parse(this.list.issuedAt);
    const rulesAgeMs = Number.isFinite(issuedMs) ? Math.max(0, nowMs - issuedMs) : 0;
    const effectiveMaxAgeMs = this.list.maxAgeMs ?? this.defaultMaxAgeMs;
    const gate = this.canGrantNewPermissions();
    const entries = this.allEntries();

    let summary: string;
    if (!this.online) {
      summary = `Offline: trust rules are ${gate.rulesAgeHuman} old${gate.stale ? " (stale)" : ""}. New permissions are denied until connected.`;
    } else if (!gate.allowed) {
      summary = `Trust rules are stale (${gate.rulesAgeHuman} old). Refresh trust rules before granting new permissions.`;
    } else {
      summary = `Online: trust rules rev ${this.list.revision} (${gate.rulesAgeHuman} old), ${entries.length} revocation entry/entries.`;
    }

    return {
      online: this.online,
      listRevision: this.list.revision,
      issuedAt: this.list.issuedAt,
      evaluatedAt: new Date(nowMs).toISOString(),
      rulesAgeMs,
      rulesAgeHuman: gate.rulesAgeHuman,
      maxAgeMs: effectiveMaxAgeMs,
      stale: gate.stale,
      newPermissionsAllowed: gate.allowed,
      blockedCode: gate.allowed ? null : gate.code,
      newPermissionsBlockedReason: gate.allowed ? null : gate.reason,
      revokedCount: entries.length,
      entries,
      summary,
    };
  }

  auditLog(): RevocationListAuditEntry[] {
    return [...this.auditEntries];
  }
}

export function createExtensionTrustManager(options: ExtensionTrustManagerOptions = {}): ExtensionTrustManager {
  return new ExtensionTrustManager(options);
}

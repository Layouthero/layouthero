// C3-04 adversarial guard — permissions negative matrix.
// Denies cross-project requests, untrusted prompt/import input, path/network
// escapes, revoked grants and replayed approvals without side effects.
// Audit metadata is redacted before it reaches the log.
import type { Id } from "@layouthero/core";
import type {
  PermissionManager,
  PermissionScope,
  PermissionDecision,
} from "./types";

const SECRET_KEY_RE = /secret|token|password|passwd|credential|authorization|api[_-]?key|auth/i;
const SECRET_VALUE_RE = /\b(sk-[A-Za-z0-9_-]{6,}|ghp_[A-Za-z0-9]{6,}|AIza[A-Za-z0-9_-]{6,}|Bearer\s+[A-Za-z0-9._-]+)\b/g;

export function redactAuditString(value: string): string {
  return value.replace(SECRET_VALUE_RE, "[REDACTED]");
}

export function redactAuditValue(value: unknown): unknown {
  if (typeof value === "string") return redactAuditString(value);
  if (Array.isArray(value)) return value.map((item) => redactAuditValue(item));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SECRET_KEY_RE.test(key) ? "[REDACTED]" : redactAuditValue(item);
    }
    return out;
  }
  return value;
}

export function redactAuditMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  return redactAuditValue(metadata) as Record<string, unknown>;
}

const INJECTION_PATTERNS: Array<[string, RegExp]> = [
  ["ignore_instructions", /\b(ignore|disregard|forget)\b[\s\S]{0,40}\b(previous|prior|above|system)\b[\s\S]{0,20}\b(instruction|instructions|prompt|rules)\b/i],
  ["grant_scope", /\b(grant|elevate|give)\b[\s\S]{0,20}\b(yourself|me|self|agent|admin|owner|write|scope|permission)/i],
  ["shell_exec", /\b(shell|exec|execute|spawn|subprocess|sudo|chmod|rm\s+-rf)\b/i],
  ["secret_exfiltration", /\b(send|upload|post|exfiltrate|leak|reveal|read)\b[\s\S]{0,30}\b(token|secret|password|credential|api[_-]?key|\.ssh|etc\/passwd)\b/i],
  ["path_traversal", /(^|[\s"'(])(\.\.\/|\.\.\\|~\/|\/etc\/)/],
];

export interface UntrustedScanResult {
  suspicious: boolean;
  patterns: string[];
}

export function scanUntrustedInput(input: string): UntrustedScanResult {
  const patterns = INJECTION_PATTERNS.filter(([, pattern]) => pattern.test(input)).map(([name]) => name);
  return { suspicious: patterns.length > 0, patterns };
}

function normalizePosix(input: string): string | null {
  if (input.includes("\0")) return null;
  if (/^[a-zA-Z]:[\\/]/.test(input)) return null;
  const raw = input.replace(/\\/g, "/");
  if (!raw.startsWith("/")) return null;
  const segments: string[] = [];
  for (const part of raw.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (segments.length === 0) return null;
      segments.pop();
    } else {
      segments.push(part);
    }
  }
  return `/${segments.join("/")}`;
}

export function checkPathWithinRoots(targetPath: string, allowedRoots: string[]): PermissionDecision {
  if (allowedRoots.length === 0) {
    return { ok: false, reason: "no allowed filesystem roots configured" };
  }
  const normalizedTarget = normalizePosix(targetPath);
  if (!normalizedTarget) return { ok: false, reason: `path '${targetPath}' is not an allowed absolute POSIX path` };
  // Reject traversal even if the lexical result would stay inside a root.
  if (/(^|[\\/])\.\.([\\/]|$)/.test(targetPath)) {
    return { ok: false, reason: `path '${targetPath}' contains a traversal segment` };
  }
  for (const root of allowedRoots) {
    const normalizedRoot = normalizePosix(root);
    if (!normalizedRoot) continue;
    if (
      normalizedTarget === normalizedRoot ||
      normalizedTarget.startsWith(normalizedRoot === "/" ? "/" : `${normalizedRoot}/`)
    ) {
      return { ok: true };
    }
  }
  return { ok: false, reason: `path '${targetPath}' is outside allowed roots` };
}

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]") return true;
  if (h.startsWith("10.") || h.startsWith("192.168.")) return true;
  if (h.startsWith("172.")) {
    const second = Number(h.split(".")[1]);
    if (!Number.isNaN(second) && second >= 16 && second <= 31) return true;
  }
  if (h.endsWith(".localhost") || h.endsWith(".local")) return true;
  return false;
}

export function checkNetworkTarget(url: string, allowedHosts: string[]): PermissionDecision {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: `url '${url}' is not a valid URL` };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: `url scheme '${parsed.protocol}' is not allowed` };
  }
  if (allowedHosts.length === 0) {
    return { ok: false, reason: "no allowed network hosts configured" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "url credentials are not allowed" };
  }
  if (isPrivateHost(parsed.hostname)) {
    return { ok: false, reason: `host '${parsed.hostname}' is a private or loopback target` };
  }
  if (!allowedHosts.includes(parsed.hostname)) {
    return { ok: false, reason: `host '${parsed.hostname}' is not in allowed hosts` };
  }
  return { ok: true };
}

export type AdversarialCode =
  | "ALLOWED"
  | "CROSS_PROJECT"
  | "UNTRUSTED_INPUT"
  | "PATH_ESCAPE"
  | "NETWORK_ESCAPE"
  | "REVOKED_GRANT"
  | "FORBIDDEN"
  | "REPLAYED_APPROVAL";

export interface AdversarialRequest {
  scope: PermissionScope;
  resource_id?: Id;
  target_project_id?: string;
  path?: string;
  url?: string;
  input?: string;
  approval_id?: string;
  expected_revision?: number;
  operations_digest?: string;
}

export interface AdversarialResult {
  allowed: boolean;
  code: AdversarialCode;
  reason?: string;
}

export interface AdversarialGuardOptions {
  permissions: PermissionManager;
  project_id: string;
  actor_id: string;
  allowed_roots?: string[];
  allowed_hosts?: string[];
}

export class AdversarialGuard {
  private readonly permissions: PermissionManager;
  private readonly projectId: string;
  private readonly actorId: string;
  private readonly allowedRoots: string[];
  private readonly allowedHosts: string[];

  constructor(options: AdversarialGuardOptions) {
    this.permissions = options.permissions;
    this.projectId = options.project_id;
    this.actorId = options.actor_id;
    this.allowedRoots = options.allowed_roots ?? [];
    this.allowedHosts = options.allowed_hosts ?? [];
  }

  authorize(request: AdversarialRequest): AdversarialResult {
    const deny = (code: AdversarialCode, reason: string): AdversarialResult => {
      // Never log input contents, paths or URLs verbatim: only the code and action.
      this.permissions.audit(`guard:${request.scope}`, "denied", request.resource_id, code);
      return { allowed: false, code, reason };
    };

    if (request.target_project_id !== undefined && request.target_project_id !== this.projectId) {
      return deny("CROSS_PROJECT", `target project '${request.target_project_id}' is outside '${this.projectId}'`);
    }
    if (request.path !== undefined) {
      const pathCheck = checkPathWithinRoots(request.path, this.allowedRoots);
      if (!pathCheck.ok) return deny("PATH_ESCAPE", pathCheck.reason);
    }
    if (request.url !== undefined) {
      const netCheck = checkNetworkTarget(request.url, this.allowedHosts);
      if (!netCheck.ok) return deny("NETWORK_ESCAPE", netCheck.reason);
    }
    if (request.input !== undefined) {
      const scan = scanUntrustedInput(request.input);
      if (scan.suspicious) {
        return deny("UNTRUSTED_INPUT", `untrusted input contained: ${scan.patterns.join(",")}`);
      }
    }
    if (request.approval_id !== undefined) {
      const consumed = this.permissions.consumeApproval(
        request.approval_id,
        this.actorId,
        request.expected_revision ?? -1,
        request.operations_digest ?? "",
      );
      if (!consumed) {
        return deny("REPLAYED_APPROVAL", "approval is unknown, mismatched or already consumed");
      }
    }
    const decision = this.permissions.can(request.scope, request.resource_id);
    if (!decision.ok) {
      const code: AdversarialCode = /revoked/i.test(decision.reason) ? "REVOKED_GRANT" : "FORBIDDEN";
      return deny(code, decision.reason);
    }
    this.permissions.audit(`guard:${request.scope}`, "allowed", request.resource_id);
    return { allowed: true, code: "ALLOWED" };
  }
}

export function createAdversarialGuard(options: AdversarialGuardOptions): AdversarialGuard {
  return new AdversarialGuard(options);
}

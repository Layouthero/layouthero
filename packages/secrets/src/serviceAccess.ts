// Service access gateway — SE11 (M5-03).
// Per-client profiles restrict connection targets; every redirect hop is
// re-checked against the profile (address changes cannot smuggle requests out
// of scope). Out-of-scope redirects halt request data and strip Authorization
// headers. Revoking a client ends its session. Reuses the endpoint checker;
// no network is performed here.

import { createEndpointChecker } from "./endpoint";
import type { EndpointCheckResult } from "./types";

export interface ServiceProfile {
  clientId: string;
  /** Hosts this client may connect to (exact or *.suffix patterns). */
  allowedHosts: string[];
  /** TLS requirement; local model profiles may set false. */
  requireTls?: boolean;
  /** Explicit opt-in for private/local addresses (local model profiles). */
  allowPrivateNetwork?: boolean;
  /** Optional local model endpoint, allowed only for this profile. */
  localModelUrl?: string;
  /**
   * Ids (never values) of the secret records this client may read. Absent or empty: the client may read
   * no secret. This is the "which service may read which secret" rule.
   */
  secretRefs?: string[];
}

export type ServiceAuditAction = "session" | "connect" | "redirect" | "secret" | "revoke";

/** One decision of the gateway. Holds ids and origins only: never a secret value, path, query or header. */
export interface ServiceAuditEntry {
  at: number;
  clientId: string;
  action: ServiceAuditAction;
  /** `scheme://host:port` of the target, or the secret record id for action "secret". */
  target: string;
  allowed: boolean;
  reason: string;
}

export interface ServiceAccessOptions {
  now?: () => number;
  /** Audit entries kept in memory (oldest dropped). Default 200. */
  maxAudit?: number;
}

export interface RedirectDecision {
  allowed: boolean;
  reason: string;
  /** Out-of-scope redirects must strip Authorization headers. */
  stripAuthorization: boolean;
  /** Out-of-scope redirects must halt the request body/data. */
  haltData: boolean;
}

export interface ServiceAccessGateway {
  startSession(clientId: string): { ok: boolean; reason?: string };
  isActive(clientId: string): boolean;
  authorize(clientId: string, url: string): EndpointCheckResult & { reason?: string };
  /** Re-check a redirect target; denial halts data and strips auth headers. */
  authorizeRedirect(clientId: string, fromUrl: string, toUrl: string): RedirectDecision;
  /** Revocation ends the session immediately. */
  revokeClient(clientId: string): void;
  profiles(): ServiceProfile[];
  /** Add or replace a profile (saved settings changed). An active session is ended: start it again. */
  upsertProfile(profile: ServiceProfile): void;
  /** May this client read the secret record `secretRef`? Needs an active session and a listed id. */
  authorizeSecret(clientId: string, secretRef: string): { allowed: boolean; reason: string };
  /** Decisions so far, oldest first. Contains no secret values. */
  auditLog(): ServiceAuditEntry[];
}

function originOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.origin === "null" ? parsed.protocol : parsed.origin;
  } catch {
    return "invalid-url";
  }
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export function createServiceAccessGateway(
  initialProfiles: ServiceProfile[],
  options: ServiceAccessOptions = {},
): ServiceAccessGateway {
  const now = options.now ?? Date.now;
  const maxAudit = options.maxAudit ?? 200;
  const audit: ServiceAuditEntry[] = [];
  function record(entry: Omit<ServiceAuditEntry, "at">): void {
    audit.push({ at: now(), ...entry });
    if (audit.length > maxAudit) audit.splice(0, audit.length - maxAudit);
  }
  const profiles = new Map<string, ServiceProfile>();
  const sessions = new Map<string, ReturnType<typeof createEndpointChecker>>();
  for (const profile of initialProfiles) profiles.set(profile.clientId, { ...profile });

  function checkerFor(profile: ServiceProfile) {
    const allowedHosts = [...profile.allowedHosts];
    if (profile.localModelUrl) {
      const host = hostOf(profile.localModelUrl);
      if (host && !allowedHosts.includes(host)) allowedHosts.push(host);
    }
    return createEndpointChecker({
      requireTls: profile.requireTls ?? true,
      allowPrivateNetwork: profile.allowPrivateNetwork ?? false,
      allowedHosts,
    });
  }

  function deny(reason: string): EndpointCheckResult & { reason?: string } {
    return {
      allowed: false,
      reason,
      endpoint: {
        url: "",
        allowedHosts: [],
        requireTls: true,
        allowedAuthSchemes: [],
        blocked: false,
      },
    };
  }

  return {
    startSession(clientId) {
      const profile = profiles.get(clientId);
      if (!profile) {
        record({ clientId, action: "session", target: "-", allowed: false, reason: "unknown client" });
        return { ok: false, reason: `unknown client '${clientId}'` };
      }
      sessions.set(clientId, checkerFor(profile));
      record({ clientId, action: "session", target: "-", allowed: true, reason: "session started" });
      return { ok: true };
    },
    isActive(clientId) {
      return sessions.has(clientId);
    },
    authorize(clientId, url) {
      const checker = sessions.get(clientId);
      if (!checker) {
        record({ clientId, action: "connect", target: originOf(url), allowed: false, reason: "no active session" });
        return deny(`no active session for client '${clientId}'`);
      }
      const result = checker.check(url);
      record({ clientId, action: "connect", target: originOf(url), allowed: result.allowed, reason: result.reason ?? "within profile scope" });
      return result;
    },
    authorizeRedirect(clientId, fromUrl, toUrl) {
      const decision = decideRedirect(clientId, fromUrl, toUrl);
      record({ clientId, action: "redirect", target: originOf(toUrl), allowed: decision.allowed, reason: decision.reason });
      return decision;
    },
    revokeClient(clientId) {
      sessions.delete(clientId);
      record({ clientId, action: "revoke", target: "-", allowed: true, reason: "session ended" });
    },
    profiles() {
      return Array.from(profiles.values()).map((profile) => ({ ...profile }));
    },
    upsertProfile(profile) {
      profiles.set(profile.clientId, { ...profile, allowedHosts: [...profile.allowedHosts], ...(profile.secretRefs ? { secretRefs: [...profile.secretRefs] } : {}) });
      sessions.delete(profile.clientId);
    },
    authorizeSecret(clientId, secretRef) {
      const profile = profiles.get(clientId);
      let decision: { allowed: boolean; reason: string };
      if (!sessions.has(clientId)) decision = { allowed: false, reason: `no active session for client '${clientId}'` };
      else if (!profile?.secretRefs?.includes(secretRef)) decision = { allowed: false, reason: "secret is not in this client's scope" };
      else decision = { allowed: true, reason: "secret within client scope" };
      record({ clientId, action: "secret", target: secretRef, allowed: decision.allowed, reason: decision.reason });
      return decision;
    },
    auditLog() {
      return audit.map((entry) => ({ ...entry }));
    },
  };

  function decideRedirect(clientId: string, fromUrl: string, toUrl: string): RedirectDecision {
    const checker = sessions.get(clientId);
    if (!checker) {
      return {
        allowed: false,
        reason: `no active session for client '${clientId}'`,
        stripAuthorization: true,
        haltData: true,
      };
    }
    const from = checker.check(fromUrl);
    if (!from.allowed) {
      return {
        allowed: false,
        reason: `redirect origin out of scope: ${from.reason}`,
        stripAuthorization: true,
        haltData: true,
      };
    }
    const to = checker.check(toUrl);
    if (!to.allowed) {
      return {
        allowed: false,
        reason: `redirect target out of scope: ${to.reason}`,
        stripAuthorization: true,
        haltData: true,
      };
    }
    return { allowed: true, reason: "redirect within profile scope", stripAuthorization: false, haltData: false };
  }
}

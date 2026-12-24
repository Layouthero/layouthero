// Revocation mechanism — M3-02.
// Tracks revoked secrets with reasons and timestamps.
// Supports bulk revocation and revocation history.

import type { SecretStore, SecretError } from "./types";

export interface RevocationPolicy {
  /** Whether auto-revoke on expiry is enabled. */
  autoRevokeOnExpiry: boolean;
  /** Maximum age before auto-revoke (days). */
  maxAgeDays?: number;
  /** Allowed revocation reasons. */
  allowedReasons: string[];
}

export class RevocationManager {
  private store: SecretStore;
  private policy: RevocationPolicy;
  private revocationLog: Array<{ secretId: string; reason: string; revokedAt: string; revokedBy: string }> = [];

  constructor(store: SecretStore, policy?: Partial<RevocationPolicy>) {
    this.store = store;
    this.policy = {
      autoRevokeOnExpiry: true,
      maxAgeDays: 90,
      allowedReasons: [
        "user_request",
        "compromise",
        "rotation",
        "endpoint_change",
        "policy_violation",
        "expiry",
      ],
      ...policy,
    };
  }

  async revoke(
    secretId: string,
    reason: string,
    revokedBy: string,
  ): Promise<{ ok: true } | { ok: false; error: SecretError }> {
    if (!this.policy.allowedReasons.includes(reason)) {
      return {
        ok: false,
        error: {
          code: "INVALID_INPUT",
          message: `Revocation reason "${reason}" not allowed. Allowed: ${this.policy.allowedReasons.join(", ")}`,
        },
      };
    }

    const result = await this.store.revoke(secretId, reason);
    if (!result.ok) return result;

    this.revocationLog.push({
      secretId,
      reason,
      revokedAt: new Date().toISOString(),
      revokedBy,
    });

    return { ok: true };
  }

  async revokeByScope(
    scope: "project" | "endpoint",
    identifier: string,
    reason: string,
    revokedBy: string,
  ): Promise<{ ok: true; revoked: number; errors: SecretError[] }> {
    const secrets = scope === "project"
      ? await this.store.listByScope(scope, identifier)
      : await this.store.listByScope(scope, undefined, identifier);

    const errors: SecretError[] = [];
    let revoked = 0;

    for (const secret of secrets) {
      if (secret.revoked) continue;
      const result = await this.revoke(secret.id, reason, revokedBy);
      if (result.ok) {
        revoked += 1;
      } else {
        errors.push(result.error);
      }
    }

    return { ok: true, revoked, errors };
  }

  async autoRevokeExpired(): Promise<{ ok: true; revoked: number; errors: SecretError[] }> {
    if (!this.policy.autoRevokeOnExpiry) {
      return { ok: true, revoked: 0, errors: [] };
    }

    const secrets = await this.store.list();
    const now = new Date();
    const errors: SecretError[] = [];
    let revoked = 0;

    for (const secret of secrets) {
      if (secret.revoked) continue;

      let shouldRevoke = false;

      if (secret.expiresAt && new Date(secret.expiresAt) < now) {
        shouldRevoke = true;
      }

      if (this.policy.maxAgeDays && secret.createdAt) {
        const ageDays = (now.getTime() - new Date(secret.createdAt).getTime()) / (1000 * 60 * 60 * 24);
        if (ageDays > this.policy.maxAgeDays) {
          shouldRevoke = true;
        }
      }

      if (shouldRevoke) {
        const result = await this.revoke(secret.id, "expiry", "system");
        if (result.ok) {
          revoked += 1;
        } else {
          errors.push(result.error);
        }
      }
    }

    return { ok: true, revoked, errors };
  }

  getRevocationLog(): Array<{ secretId: string; reason: string; revokedAt: string; revokedBy: string }> {
    return [...this.revocationLog].reverse();
  }

  isRevoked(secretId: string): boolean {
    return this.revocationLog.some((entry) => entry.secretId === secretId);
  }

  setPolicy(policy: Partial<RevocationPolicy>): void {
    this.policy = { ...this.policy, ...policy };
  }

  getPolicy(): RevocationPolicy {
    return { ...this.policy };
  }
}

export function createRevocationManager(
  store: SecretStore,
  policy?: Partial<RevocationPolicy>,
): RevocationManager {
  return new RevocationManager(store, policy);
}

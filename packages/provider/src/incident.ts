// Incident response drill — SE14 (M5-05).
// Executable drill for the incident policy (docs/security/INCIDENT-RESPONSE-DRAFT.md,
// DRAFT pending maintainer approval): private intake, risk classification,
// owner/deputy decision, containment via secret revocation, withdrawal,
// redacted public communication and re-verification. Decision times come from
// an injectable clock; the revoker is a port (wire RevocationManager in prod).
// Public descriptions never carry user data (secrets, emails, paths, names).

import { redactCrashText } from "./crashReport";

export type IncidentRiskClass = "low" | "medium" | "high" | "critical";

export interface IncidentDecision {
  at: string;
  step: string;
  actor: string;
  detail: string;
}

export interface IncidentRevoker {
  revoke(secretId: string, reason: string, revokedBy: string): Promise<{ ok: boolean }>;
  isRevoked(secretId: string): boolean;
}

export interface IncidentDrillOptions {
  owner: string;
  deputy: string;
  ownerAvailable: boolean;
  revoker: IncidentRevoker;
  /** Injectable clock for decision timestamps. */
  now?: () => string;
  /** User/client identifiers that must never appear in public output. */
  sensitiveNames?: string[];
}

export interface IncidentDrillInput {
  /** Raw private report — may contain user data; never published as-is. */
  leakDescription: string;
  riskClass: IncidentRiskClass;
  affectedSecretIds: string[];
  /** Release/version identifiers to withdraw. */
  withdrawVersions: string[];
}

export interface IncidentDrillResult {
  riskClass: IncidentRiskClass;
  containedBy: string;
  deputyActivated: boolean;
  timeline: IncidentDecision[];
  revoked: string[];
  withdrawn: string[];
  reverified: boolean;
  /** Redacted description safe for a public advisory. */
  publicDescription: string;
}

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

/** Public communication redaction: secrets, paths, names (shared) + emails. */
export function redactPublicDescription(text: string, sensitiveNames: readonly string[]): string {
  return redactCrashText(text, sensitiveNames).replace(EMAIL_RE, "[REDACTED_EMAIL]");
}

export async function runIncidentDrill(
  input: IncidentDrillInput,
  options: IncidentDrillOptions,
): Promise<IncidentDrillResult> {
  const now = options.now ?? (() => new Date().toISOString());
  const timeline: IncidentDecision[] = [];
  const record = (step: string, actor: string, detail: string) => {
    timeline.push({ at: now(), step, actor, detail });
  };

  record("intake", "private-channel", "report received via private channel (SECURITY.md); details kept private");
  record("triage", options.owner, `risk class: ${input.riskClass}`);

  const decisionActor = options.ownerAvailable ? options.owner : options.deputy;
  const deputyActivated = !options.ownerAvailable;
  if (deputyActivated) {
    record("deputy-activated", options.deputy, "owner unavailable; deputy takes over per on-call policy");
  }
  record("decision", decisionActor, "containment approved: revoke affected credentials and withdraw affected versions");

  const revoked: string[] = [];
  for (const secretId of input.affectedSecretIds) {
    const result = await options.revoker.revoke(secretId, "compromise", decisionActor);
    if (result.ok) revoked.push(secretId);
    record("containment", decisionActor, `revoke ${secretId}: ${result.ok ? "ok" : "failed"}`);
  }

  const withdrawn = [...input.withdrawVersions];
  for (const version of withdrawn) {
    record("withdrawal", decisionActor, `withdraw version ${version}`);
  }

  const publicDescription = redactPublicDescription(input.leakDescription, options.sensitiveNames ?? []);
  record("communication", decisionActor, "public advisory drafted with redacted description (no user data)");

  const reverified = input.affectedSecretIds.every((id) => options.revoker.isRevoked(id));
  record("re-verification", decisionActor, `all affected credentials revoked: ${reverified}`);

  return {
    riskClass: input.riskClass,
    containedBy: decisionActor,
    deputyActivated,
    timeline,
    revoked,
    withdrawn,
    reverified,
    publicDescription,
  };
}

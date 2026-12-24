// Contribution rights — SE03 (M5-03).
// Distinguishes AGPL-only contributions from contributions carrying a separate
// permission for alternative licensing. A contribution without verified rights
// and a recorded separate permission is never eligible for an alternative
// offer. Identity and signature data stay private: the public consent matrix
// is built by selecting pseudonymous fields only.
// Legal texts (CLA/DCO choice) live in docs/legal/CLA-DRAFT.md and remain
// DRAFT pending maintainer/legal approval.

export type ContributionGrant = "agpl-only" | "separate-permission";

export type RightsVerification = "unverified" | "author-self" | "employer-authorized";

export interface ContributionRecord {
  /** Pull-request reference, e.g. "PR#123". */
  contributionId: string;
  /** Pseudonymous contributor reference used in public output. */
  contributorRef: string;
  grant: ContributionGrant;
  rightsVerification: RightsVerification;
  /** Reference to a privately held signed permission — never the document. */
  permissionRef?: string;
  /** PRIVATE: real identity. Never included in public output. */
  privateIdentity?: { name?: string; email?: string };
  /** PRIVATE: signature payload. Never included in public output. */
  signatureData?: string;
}

export interface ContributionClassification {
  contributionId: string;
  agplOnly: boolean;
  alternativeOfferEligible: boolean;
  reason: string;
}

/**
 * Classify a contribution. Alternative-offer eligibility requires ALL of:
 * a separate permission grant, verified rights (author-self or
 * employer-authorized) and a recorded permission reference.
 */
export function classifyContribution(record: ContributionRecord): ContributionClassification {
  const agplOnly = record.grant === "agpl-only";
  if (agplOnly) {
    return {
      contributionId: record.contributionId,
      agplOnly: true,
      alternativeOfferEligible: false,
      reason: "AGPL-only contribution: no separate licensing permission recorded",
    };
  }
  if (record.rightsVerification === "unverified") {
    return {
      contributionId: record.contributionId,
      agplOnly: false,
      alternativeOfferEligible: false,
      reason: "rights unverified: contribution excluded from alternative offer until verified",
    };
  }
  if (!record.permissionRef || record.permissionRef.trim().length === 0) {
    return {
      contributionId: record.contributionId,
      agplOnly: false,
      alternativeOfferEligible: false,
      reason: "separate permission claimed but no signed permission reference recorded",
    };
  }
  return {
    contributionId: record.contributionId,
    agplOnly: false,
    alternativeOfferEligible: true,
    reason: `separate permission ${record.permissionRef} with ${record.rightsVerification} rights`,
  };
}

/** Anonymized consent matrix row — the only fields ever published. */
export interface PublicConsentRow {
  contributionId: string;
  contributorRef: string;
  grant: ContributionGrant;
  rightsVerification: RightsVerification;
  alternativeOfferEligible: boolean;
}

/** Build the public matrix by selecting public fields; private data cannot leak. */
export function buildPublicConsentMatrix(records: ContributionRecord[]): PublicConsentRow[] {
  return records.map((record) => {
    const classification = classifyContribution(record);
    return {
      contributionId: record.contributionId,
      contributorRef: record.contributorRef,
      grant: record.grant,
      rightsVerification: record.rightsVerification,
      alternativeOfferEligible: classification.alternativeOfferEligible,
    };
  });
}

export interface ContributionRightsStore {
  /** Record a contribution. Private fields are kept, never published. */
  record(entry: ContributionRecord): { ok: true } | { ok: false; reason: string };
  classify(contributionId: string): ContributionClassification | null;
  /** Full records — private use only (maintainer/legal). */
  listPrivate(): ContributionRecord[];
  /** Anonymized matrix safe for a public PR. */
  publicMatrix(): PublicConsentRow[];
}

export function createContributionRightsStore(): ContributionRightsStore {
  const records = new Map<string, ContributionRecord>();
  return {
    record(entry) {
      if (!entry.contributionId || !entry.contributorRef) {
        return { ok: false, reason: "contributionId and contributorRef are required" };
      }
      if (records.has(entry.contributionId)) {
        return { ok: false, reason: `contribution ${entry.contributionId} already recorded` };
      }
      records.set(entry.contributionId, { ...entry });
      return { ok: true };
    },
    classify(contributionId) {
      const record = records.get(contributionId);
      return record ? classifyContribution(record) : null;
    },
    listPrivate() {
      return Array.from(records.values()).map((record) => ({ ...record }));
    },
    publicMatrix() {
      return buildPublicConsentMatrix(Array.from(records.values()));
    },
  };
}

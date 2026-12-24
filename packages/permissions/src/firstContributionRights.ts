// First contribution rights — GO10 (M5-05). How a first outside PR is classified today.
// The legal gate stays OPEN: see firstContribution.ts and docs/legal/CLA-DRAFT.md.
import { classifyContribution, type ContributionClassification } from "./contributions";
import { FIRST_CONTRIBUTION_LEGAL_GATE } from "./firstContribution";

export interface FirstContributionRights {
  classification: ContributionClassification;
  legalGate: typeof FIRST_CONTRIBUTION_LEGAL_GATE;
  note: string;
}

/**
 * How a first PR is treated today: AGPL-only on the contributor's own claim to the
 * rights (the PR template checkbox). No signature is collected, no separate permission
 * exists, so it never enters an alternative offer.
 */
export function firstContributionRights(pullRequest: string, contributorRef: string): FirstContributionRights {
  const classification = classifyContribution({
    contributionId: pullRequest,
    contributorRef,
    grant: "agpl-only",
    rightsVerification: "author-self",
  });
  return {
    classification,
    legalGate: FIRST_CONTRIBUTION_LEGAL_GATE,
    note: "Accepted only as AGPL-3.0-only. CLA or DCO adoption is a maintainer/legal decision that is still open.",
  };
}

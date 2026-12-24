// SE03 — contribution rights: acceptance (sample PRs distinguish AGPL-only
// from separate-permission contributions) and negative probe (no required
// rights → no alternative offer; signature data stays private).
import { describe, expect, it } from "vitest";
import {
  buildPublicConsentMatrix,
  classifyContribution,
  createContributionRightsStore,
  type ContributionRecord,
} from "./contributions";

const AGPL_PR: ContributionRecord = {
  contributionId: "PR#101",
  contributorRef: "contributor-a",
  grant: "agpl-only",
  rightsVerification: "author-self",
};

const DUAL_PR: ContributionRecord = {
  contributionId: "PR#102",
  contributorRef: "contributor-b",
  grant: "separate-permission",
  rightsVerification: "employer-authorized",
  permissionRef: "cla-2026-014",
  privateIdentity: { name: "Real Person Name", email: "real.person@example.com" },
  signatureData: "-----BEGIN SIGNATURE-----synthetic-test-signature-----END SIGNATURE-----",
};

describe("SE03 contribution classification", () => {
  it("Odbiór: sample PRs distinguish AGPL-only from separate-permission contributions", () => {
    const agpl = classifyContribution(AGPL_PR);
    expect(agpl.agplOnly).toBe(true);
    expect(agpl.alternativeOfferEligible).toBe(false);

    const dual = classifyContribution(DUAL_PR);
    expect(dual.agplOnly).toBe(false);
    expect(dual.alternativeOfferEligible).toBe(true);
    expect(dual.reason).toContain("cla-2026-014");
    expect(dual.reason).toContain("employer-authorized");
  });

  it("Próba negatywna: unverified rights exclude the contribution from the alternative offer", () => {
    const unverified = classifyContribution({
      ...DUAL_PR,
      contributionId: "PR#103",
      rightsVerification: "unverified",
    });
    expect(unverified.alternativeOfferEligible).toBe(false);
    expect(unverified.reason).toContain("unverified");
  });

  it("Próba negatywna: claimed separate permission without a signed reference is not eligible", () => {
    const noRef = classifyContribution({
      ...DUAL_PR,
      contributionId: "PR#104",
      permissionRef: undefined,
    });
    expect(noRef.alternativeOfferEligible).toBe(false);
    expect(noRef.reason).toContain("no signed permission reference");

    const emptyRef = classifyContribution({
      ...DUAL_PR,
      contributionId: "PR#105",
      permissionRef: "   ",
    });
    expect(emptyRef.alternativeOfferEligible).toBe(false);
  });

  it("Próba negatywna: AGPL-only contribution is never eligible even with verified rights", () => {
    const result = classifyContribution({
      ...AGPL_PR,
      rightsVerification: "employer-authorized",
      permissionRef: "cla-2026-999",
    });
    expect(result.agplOnly).toBe(true);
    expect(result.alternativeOfferEligible).toBe(false);
  });
});

describe("SE03 anonymized consent matrix", () => {
  it("Odbiór: public matrix carries grant class and eligibility per contribution", () => {
    const matrix = buildPublicConsentMatrix([AGPL_PR, DUAL_PR]);
    expect(matrix).toEqual([
      {
        contributionId: "PR#101",
        contributorRef: "contributor-a",
        grant: "agpl-only",
        rightsVerification: "author-self",
        alternativeOfferEligible: false,
      },
      {
        contributionId: "PR#102",
        contributorRef: "contributor-b",
        grant: "separate-permission",
        rightsVerification: "employer-authorized",
        alternativeOfferEligible: true,
      },
    ]);
  });

  it("Próba negatywna: identity and signature data never appear in public output", () => {
    const store = createContributionRightsStore();
    expect(store.record(AGPL_PR).ok).toBe(true);
    expect(store.record(DUAL_PR).ok).toBe(true);

    const publicJson = JSON.stringify(store.publicMatrix());
    expect(publicJson).not.toContain("Real Person Name");
    expect(publicJson).not.toContain("real.person@example.com");
    expect(publicJson).not.toContain("synthetic-test-signature");
    expect(publicJson).not.toContain("privateIdentity");
    expect(publicJson).not.toContain("signatureData");
    expect(publicJson).not.toContain("cla-2026-014");

    // Private data is retained for maintainer/legal use, not published.
    const privateList = store.listPrivate();
    const dual = privateList.find((record) => record.contributionId === "PR#102")!;
    expect(dual.privateIdentity?.email).toBe("real.person@example.com");
    expect(dual.signatureData).toContain("synthetic-test-signature");
  });

  it("store rejects duplicate contribution ids and missing references", () => {
    const store = createContributionRightsStore();
    expect(store.record(AGPL_PR).ok).toBe(true);
    const duplicate = store.record(AGPL_PR);
    expect(duplicate.ok).toBe(false);
    const missing = store.record({ ...AGPL_PR, contributionId: "" });
    expect(missing.ok).toBe(false);
    expect(store.classify("PR#999")).toBeNull();
    expect(store.classify("PR#101")?.agplOnly).toBe(true);
  });
});

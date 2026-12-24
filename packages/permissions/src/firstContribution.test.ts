import fs from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyContribution, createContributionRightsStore } from "./contributions";
import {
  FIRST_CONTRIBUTION_LEGAL_GATE,
  MAX_FILES_PER_FIRST_ISSUE,
  validateFirstIssues,
  type FirstIssueDocument,
} from "./firstContribution";
import { firstContributionRights } from "./firstContributionRights";

const REPO_ROOT = resolve(process.cwd(), "../..");
const exists = (path: string) => fs.existsSync(resolve(REPO_ROOT, path));
const doc = (): FirstIssueDocument => JSON.parse(fs.readFileSync(resolve(REPO_ROOT, "docs/contributing/good-first-issues.json"), "utf8"));

describe("GO10 good first issue drafts", () => {
  it("Acceptance: the committed set has three issues that pass every check against the real tree", () => {
    const d = doc();
    expect(d.issues).toHaveLength(3);
    expect(validateFirstIssues(d, exists)).toEqual({ ok: true, problems: [] });
  });

  it("Negative test: an issue that needs a paid key, is missing a test or touches legal files is rejected", () => {
    const base = doc();
    const mutate = (patch: (i: FirstIssueDocument["issues"][number]) => void) => {
      const copy = JSON.parse(JSON.stringify(base)) as FirstIssueDocument;
      patch(copy.issues[0]!);
      return validateFirstIssues(copy, exists).problems.join("\n");
    };
    expect(mutate((i) => { i.needsPaidKey = true; })).toContain("needsPaidKey must be false");
    expect(mutate((i) => { i.reproduction.command = "ANTHROPIC_API_KEY=x pnpm test"; })).toContain("must not mention keys");
    expect(mutate((i) => { i.requiredTest.file = ""; })).toContain("requiredTest needs file and command");
    expect(mutate((i) => { i.filesLikelyTouched = ["LICENSE"]; })).toContain("is a legal, release, CI or policy path");
    expect(mutate((i) => { i.filesLikelyTouched = ["docs/legal/CLA-DRAFT.md"]; })).toContain("not for a first issue");
    expect(mutate((i) => { i.filesLikelyTouched = ["a.ts", "b.ts", "c.ts", "d.ts"]; })).toContain(`more than ${MAX_FILES_PER_FIRST_ISSUE}`);
    expect(mutate((i) => { i.labels = ["bug"]; })).toContain('label "good first issue" missing');
    expect(mutate((i) => { i.rights = "ok"; })).toContain("rights note must state AGPL-3.0-only");
    expect(mutate((i) => { i.summary = "use sk-abcdefghijklmnopqrstuvwx"; })).toContain("credential");
    expect(mutate((i) => { i.reproduction.acceptanceTest = "docs/contributing/acceptance/missing.test.ts"; })).toContain("does not exist");
  });

  it("fewer than three issues, or an adopted legal gate, fail the set", () => {
    const d = doc();
    const two = { ...d, issues: d.issues.slice(0, 2) };
    expect(validateFirstIssues(two, exists).problems.join("\n")).toContain("need at least 3 issues");
    const adopted = { ...d, legalGate: "CLOSED" };
    expect(validateFirstIssues(adopted, exists).problems.join("\n")).toContain("legalGate must stay OPEN");
  });
});

describe("GO10 rights of a first contribution (SE03 draft, gate OPEN)", () => {
  it("is classified AGPL-only and never eligible for an alternative offer", () => {
    const rights = firstContributionRights("PR#7", "contributor-synthetic");
    expect(rights.legalGate).toBe("OPEN");
    expect(FIRST_CONTRIBUTION_LEGAL_GATE).toBe("OPEN");
    expect(rights.classification).toEqual(
      classifyContribution({ contributionId: "PR#7", contributorRef: "contributor-synthetic", grant: "agpl-only", rightsVerification: "author-self" }),
    );
    expect(rights.classification.agplOnly).toBe(true);
    expect(rights.classification.alternativeOfferEligible).toBe(false);
  });

  it("only a recorded separate permission with verified rights changes that, and the public matrix hides identity", () => {
    const store = createContributionRightsStore();
    store.record({ contributionId: "PR#7", contributorRef: "contributor-a", grant: "agpl-only", rightsVerification: "author-self", privateIdentity: { name: "Synthetic Person", email: "synthetic@example.invalid" } });
    store.record({ contributionId: "PR#8", contributorRef: "contributor-b", grant: "separate-permission", rightsVerification: "unverified" });
    expect(store.classify("PR#7")?.alternativeOfferEligible).toBe(false);
    expect(store.classify("PR#8")?.alternativeOfferEligible).toBe(false);
    expect(JSON.stringify(store.publicMatrix())).not.toMatch(/Synthetic Person|synthetic@example/);
  });
});

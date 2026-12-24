// SE02 — AGPL deployment sources: acceptance (offer links the deployed image to
// the exact public source with build scripts/instructions) and negative probe
// (rollback points the link at the previous artifact; missing files block
// publication).
import { describe, expect, it } from "vitest";
import {
  REQUIRED_SOURCE_FILES,
  createDeploymentHistory,
  createSourceOffer,
  evaluateSourcePublicationGate,
  sourceLinkMarkup,
} from "./sourceOffer";

const OFFER_A = createSourceOffer({
  deploymentId: "deploy-001",
  version: "0.1.0",
  imageDigest: "sha256:aaa111",
  sourceCommit: "65236f3a1b2c3d4e5f60718293a4b5c6d7e8f901",
  sourceBaseUrl: "https://github.com/layouthero/layouthero",
});

const OFFER_B = createSourceOffer({
  deploymentId: "deploy-002",
  version: "0.2.0",
  imageDigest: "sha256:bbb222",
  sourceCommit: "7ac24e5b2c3d4e5f60718293a4b5c6d7e8f90123",
  sourceBaseUrl: "https://github.com/layouthero/layouthero",
  localChangesPatchUrl: "https://github.com/layouthero/layouthero/releases/download/v0.2.0/local-changes.patch",
});

describe("SE02 source offer", () => {
  it("Acceptance: offer links image digest to exact source, build script and instructions, public-free", () => {
    expect(OFFER_A.sourceCommit).toBe("65236f3a1b2c3d4e5f60718293a4b5c6d7e8f901");
    expect(OFFER_A.sourceTreeUrl).toBe(
      "https://github.com/layouthero/layouthero/tree/65236f3a1b2c3d4e5f60718293a4b5c6d7e8f901",
    );
    expect(OFFER_A.sourceArchiveUrl).toBe(
      "https://github.com/layouthero/layouthero/archive/65236f3a1b2c3d4e5f60718293a4b5c6d7e8f901.tar.gz",
    );
    expect(OFFER_A.access).toBe("public-free");
    expect(OFFER_A.buildScriptPath).toBe("scripts/se02/source-build-drill.mjs");
    expect(OFFER_A.buildInstructionsPath).toBe("README.md#development");
    expect(OFFER_A.licensePath).toBe("LICENSE");
    // Anonymous download: no token/payment query parameters on the archive URL.
    expect(OFFER_A.sourceArchiveUrl).not.toContain("?");
    expect(OFFER_B.localChangesPatchUrl).toContain("local-changes.patch");
    expect(OFFER_A.localChangesPatchUrl).toBeNull();
  });

  it("Acceptance: visible link markup points at the deployed revision and names the license", () => {
    const markup = sourceLinkMarkup(OFFER_A);
    expect(markup).toContain("Source code of this version (AGPL-3.0-only)");
    expect(markup).toContain(`href="${OFFER_A.sourceTreeUrl}"`);
    expect(markup).toContain("AGPL-3.0-only");
    expect(markup).toContain("65236f3a1b2c");
  });

  it("Acceptance: publication gate opens when all required source files are present", () => {
    const present = new Set(REQUIRED_SOURCE_FILES);
    const gate = evaluateSourcePublicationGate(OFFER_A, present);
    expect(gate.gate).toBe("OPEN");
    expect(gate.missing).toEqual([]);
  });

  it("Negative test: missing source file blocks publication", () => {
    const present = new Set(REQUIRED_SOURCE_FILES.filter((file) => file !== "LICENSE"));
    const gate = evaluateSourcePublicationGate(OFFER_A, present);
    expect(gate.gate).toBe("BLOCKED");
    expect(gate.missing).toContain("LICENSE");

    const noInstructions = new Set(REQUIRED_SOURCE_FILES.filter((file) => file !== "README.md"));
    expect(evaluateSourcePublicationGate(OFFER_A, noInstructions).gate).toBe("BLOCKED");
  });

  it("Negative test: invalid commit SHA or missing digest blocks publication", () => {
    const present = new Set(REQUIRED_SOURCE_FILES);
    const badSha = evaluateSourcePublicationGate(
      { ...OFFER_A, sourceCommit: "not-a-sha" },
      present,
    );
    expect(badSha.gate).toBe("BLOCKED");
    expect(badSha.missing).toContain("exact sourceCommit SHA");
    const noDigest = evaluateSourcePublicationGate({ ...OFFER_A, imageDigest: "" }, present);
    expect(noDigest.gate).toBe("BLOCKED");
    expect(noDigest.missing).toContain("imageDigest");
  });

  it("Negative test: after rollback the link points to the previous artifact", () => {
    const history = createDeploymentHistory();
    history.deploy(OFFER_A);
    history.deploy(OFFER_B);
    expect(history.sourceLink()).toBe(OFFER_B.sourceTreeUrl);

    const rolledBack = history.rollback();
    expect(rolledBack?.deploymentId).toBe("deploy-001");
    expect(history.activeOffer()?.imageDigest).toBe("sha256:aaa111");
    expect(history.sourceLink()).toBe(OFFER_A.sourceTreeUrl);
    expect(history.sourceLink()).not.toBe(OFFER_B.sourceTreeUrl);

    // Rolling back past the first deployment does not invent an offer.
    expect(history.rollback()).toBeNull();
    expect(history.sourceLink()).toBe(OFFER_A.sourceTreeUrl);
  });

  it("empty history has no active offer or link", () => {
    const history = createDeploymentHistory();
    expect(history.activeOffer()).toBeNull();
    expect(history.sourceLink()).toBeNull();
    expect(history.rollback()).toBeNull();
    expect(history.deployments()).toEqual([]);
  });
});

describe("SE02 regression (was gfi-01): source offer accepts only a plain public https URL", () => {
  const input = { deploymentId: "d1", version: "0.0.0", imageDigest: "sha256:aa", sourceCommit: "a".repeat(40) };

  it("keeps the real repository URL working", () => {
    const offer = createSourceOffer({ ...input, sourceBaseUrl: "https://github.com/layouthero/layouthero/" });
    expect(offer.sourceArchiveUrl).toBe(`https://github.com/layouthero/layouthero/archive/${"a".repeat(40)}.tar.gz`);
    expect(evaluateSourcePublicationGate(offer, new Set(REQUIRED_SOURCE_FILES)).gate).toBe("OPEN");
  });

  it.each([
    "https://github.com/layouthero/layouthero?token=abc",
    "https://github.com/layouthero/layouthero#frag",
    "https://user:secret@github.com/layouthero/layouthero",
    "http://github.com/layouthero/layouthero",
    "javascript:alert(1)//",
    'https://x.invalid/"onmouseover="alert(1)',
    "not a url",
  ])("refuses %s", (sourceBaseUrl) => {
    expect(() => createSourceOffer({ ...input, sourceBaseUrl })).toThrow();
  });

  it("escapes the link markup attribute", () => {
    const offer = { ...createSourceOffer({ ...input, sourceBaseUrl: "https://github.com/layouthero/layouthero" }) };
    offer.sourceTreeUrl = 'https://x.invalid/"><script>';
    expect(sourceLinkMarkup(offer)).not.toContain('"><script>');
    expect(sourceLinkMarkup(offer)).toContain("&quot;&gt;&lt;script&gt;");
  });
});

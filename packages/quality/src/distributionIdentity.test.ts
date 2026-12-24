import { describe, expect, it } from "vitest";
import {
  OFFICIAL_DISTRIBUTION_PINS,
  classifyBuild,
  type BuildManifest,
} from "./distributionIdentity";

const official: BuildManifest = {
  name: OFFICIAL_DISTRIBUTION_PINS.officialName,
  signingKeyFingerprint: OFFICIAL_DISTRIBUTION_PINS.keyFingerprints[0],
  originDomain: OFFICIAL_DISTRIBUTION_PINS.originDomains[0],
};

describe("SE05 official build identity", () => {
  it("main path: pinned signature + pinned domain + official name → official", () => {
    const result = classifyBuild(official);
    expect(result.identity).toBe("official");
    expect(result.reasons).toEqual([]);
  });

  it("negative path: same name, other signing key → fork", () => {
    const result = classifyBuild({ ...official, signingKeyFingerprint: "FAKE-OTHER-KEY" });
    expect(result.identity).toBe("fork");
    expect(result.reasons).toContain("unknown-signing-key");
  });

  it("negative path: same name, other origin domain → fork", () => {
    const result = classifyBuild({ ...official, originDomain: "fork.layouthero.test" });
    expect(result.identity).toBe("fork");
    expect(result.reasons).toContain("unpinned-origin-domain");
  });

  it("negative path: different name with valid pins → fork", () => {
    const result = classifyBuild({ ...official, name: "LayoutHero Fork" });
    expect(result.identity).toBe("fork");
    expect(result.reasons).toContain("name-mismatch");
  });

  it("unknown build: missing key and domain is never official", () => {
    const result = classifyBuild({ name: OFFICIAL_DISTRIBUTION_PINS.officialName });
    expect(result.identity).toBe("fork");
    expect(result.reasons).toEqual(["unsigned", "missing-origin-domain"]);
  });

  it("unsigned build with pinned domain is never official", () => {
    const result = classifyBuild({ ...official, signingKeyFingerprint: "" });
    expect(result.identity).toBe("fork");
    expect(result.reasons).toEqual(["unsigned"]);
  });

  it("empty manifest is never official", () => {
    const result = classifyBuild({});
    expect(result.identity).toBe("fork");
    expect(result.identity).not.toBe("official");
  });

  it("malformed origin domain (URL/path/userinfo) is rejected", () => {
    for (const originDomain of [
      "https://official.layouthero.test",
      "official.layouthero.test/path",
      "user@official.layouthero.test",
      "official.layouthero.test:443",
    ]) {
      const result = classifyBuild({ ...official, originDomain });
      expect(result.identity).toBe("fork");
      expect(result.reasons).toContain("missing-origin-domain");
    }
  });
});

import { describe, it, expect } from "vitest";
import { resolveSourceOfferUrl } from "./sourceOfferBuild";

const SHA = "4609ee88e4c8d3a8a8a0f0b6a1c2d3e4f5a6b7c8";

describe("resolveSourceOfferUrl (SE02/D32)", () => {
  it("links the exact commit of a clean tree", () => {
    expect(resolveSourceOfferUrl({ configured: undefined, sha: SHA, dirty: false })).toBe(
      `https://github.com/layouthero/layouthero/tree/${SHA}`,
    );
  });
  it("an explicit https override wins over the commit", () => {
    expect(
      resolveSourceOfferUrl({ configured: "https://example.org/src/rev1", sha: SHA, dirty: false }),
    ).toBe("https://example.org/src/rev1");
  });
  it("rejects a non-https override instead of falling back to the commit", () => {
    expect(resolveSourceOfferUrl({ configured: "javascript:alert(1)", sha: SHA, dirty: false })).toBeUndefined();
  });
  it("sets nothing for a dirty tree, missing git or a malformed sha (runtime falls back to the repo)", () => {
    expect(resolveSourceOfferUrl({ configured: undefined, sha: SHA, dirty: true })).toBeUndefined();
    expect(resolveSourceOfferUrl({ configured: undefined, sha: undefined, dirty: false })).toBeUndefined();
    expect(resolveSourceOfferUrl({ configured: undefined, sha: "not-a-sha", dirty: false })).toBeUndefined();
  });
});

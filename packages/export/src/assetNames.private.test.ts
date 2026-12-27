import { describe, expect, it } from "vitest";
import type { Document } from "@layouthero/core";
import { assetRefsIn, assetsLeftOut } from "./index";

const layer = (id: string, asset: string, more = {}) => ({ id: { value: id }, asset_ref: asset, ...more });
const file = (nodes: unknown[], more = {}) => ({ manifest: { pages: [{ nodes }] }, tokens: [], components: [], ...more }) as unknown as Document;

describe("the images that belong to left-out layers only", () => {
  it("are those the whole file names and the exported document does not", () => {
    const whole = file([layer("a", "shared"), layer("b", "hidden"), layer("c", "shared")]);
    expect([...assetsLeftOut(whole, file([layer("a", "shared")]))]).toEqual(["hidden"]);
  });

  it("are found in fills, in changes of an instance and in a release that is not in use", () => {
    const whole = file([layer("a", "shared", { surface: { fills: [{ asset_ref: "fill" }] }, overrides: { "photo.asset_ref": "changed" } })], {
      library: { releases: [{ components: [{ nodes: [layer("x", "released")] }] }] },
    });
    expect([...assetRefsIn(whole)].sort()).toEqual(["changed", "fill", "released", "shared"]);
    expect([...assetsLeftOut(whole, file([layer("a", "shared")]))].sort()).toEqual(["changed", "fill", "released"]);
  });

  it("are none when nothing is private: the same document is exported", () => {
    const whole = file([layer("a", "shared")]);
    expect(assetsLeftOut(whole, whole).size).toBe(0);
  });
});

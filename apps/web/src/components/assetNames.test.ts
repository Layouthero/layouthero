import { expect, it } from "vitest";
import { assetNames } from "./assetNames.ts";

const use = (nodeName: string) => ({ nodeId: nodeName, nodeName, pageId: "p", container: "Home" });
const picture = (n: number) => `Picture ${n}`;

it("a picture has the name of the layer that shows it, each name once, and a number when nothing shows it", () => {
  const assets = ["a", "b", "c", "d", "e"].map((sha256) => ({ sha256 }));
  const usages = new Map([
    ["a", [use("Hero")]],
    ["b", [use("asset-0123abcd"), use("Hero")]],
    ["d", [use("asset-0123abcd")]],
    ["e", [use("Picture 1")]],
  ]);
  expect([...assetNames(assets, usages, picture)]).toEqual([
    ["a", "Hero"],
    ["b", "Hero (2)"],
    ["e", "Picture 1"],
    ["c", "Picture 2"],
    ["d", "Picture 3"],
  ]);
});

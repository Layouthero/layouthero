import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/v41-structure/structure.json";
import { brokenLinks, linksTo, parseDocumentJson } from "./index";

function loaded() {
  const raw = JSON.parse(JSON.stringify(cases)) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
  raw.manifest.pages[0]!.nodes.find((node) => node.id === "heading")!.link = { to: "page:gone" };
  const text = raw.manifest.pages[0]!.nodes.find((node) => node.id === "quote")!;
  text.text = { characters: "Words", font_id: "inter-regular-4.0", font_size: 14, runs: [{ start: 0, end: 5, link: "node:gone-too" }] };
  raw.manifest.pages[0]!.nodes.find((node) => node.id === "sign-up")!.link = { to: "node:heading" };
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

describe("links that point nowhere", () => {
  it("lists the broken ones with what is missing", () => {
    expect(brokenLinks(loaded())).toEqual([
      { node_id: "heading", target: "page:gone", missing: "page" },
      { node_id: "quote", start: 0, end: 5, target: "node:gone-too", missing: "layer" },
    ]);
  });

  it("lists the links that point at given pages and layers", () => {
    expect(linksTo(loaded(), ["heading"])).toEqual([{ node_id: "sign-up", target: "node:heading" }]);
    expect(linksTo(loaded(), ["gone"])).toEqual([{ node_id: "heading", target: "page:gone" }]);
  });
});

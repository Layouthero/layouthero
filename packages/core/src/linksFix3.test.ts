import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/v41-structure/structure.json";
import { DocumentStore, parseDocumentJson, withoutSiteLinks, type Document, type Node } from "./index";

function loaded(): Document {
  const raw = JSON.parse(JSON.stringify(cases)) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
  const nodes = raw.manifest.pages[0]!.nodes;
  nodes.find((node) => node.id === "heading")!.text = {
    characters: "Read the docs", font_id: "inter-regular-4.0", font_size: 16,
    runs: [
      { start: 0, end: 4, link: "page:page-1", font_weight: 700, color: { r: 1, g: 2, b: 3, a: 255 } },
      { start: 4, end: 8, link: "node:menu", font_weight: 700, color: { r: 1, g: 2, b: 3, a: 255 } },
      { start: 8, end: 12, link: "node:menu" },
    ],
  };
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

describe("withoutSiteLinks", () => {
  it("takes only link and link_new_tab, keeps the style, drops empty runs and joins equal neighbours", () => {
    const document = loaded();
    const node = document.manifest.pages[0]!.nodes.find((item) => item.id.value === "heading")!;
    const removed = withoutSiteLinks(node, (target) => !target.startsWith("page:") && !target.startsWith("node:"));
    expect(removed).toBe(3);
    expect(node.text?.runs).toEqual([{ start: 0, end: 8, font_weight: 700, color: { r: 1, g: 2, b: 3, a: 255 } }]);
  });

  it("keeps an address link and its new tab", () => {
    const node = { text: { runs: [{ start: 0, end: 2, link: "https://example.com", link_new_tab: true as const }] } } as Node;
    expect(withoutSiteLinks(node, () => false)).toBe(0);
    expect(node.text?.runs).toEqual([{ start: 0, end: 2, link: "https://example.com", link_new_tab: true }]);
  });

  it("publishing keeps the run style of a component layer", () => {
    const document = loaded();
    document.components[0]!.nodes[0]!.text = {
      characters: "Card title", font_id: "inter-regular-4.0", font_size: 16,
      runs: [{ start: 0, end: 4, link: "page:page-1", font_weight: 700 }],
    } as Node["text"];
    const store = new DocumentStore({ document });
    const result = store.applyBatch(
      { expected_revision: store.current.manifest.revision, operations: [{ kind: "PublishLibraryRelease", version: "1.0.0" }] },
      { id: "me", kind: "owner", scopes: ["write"] },
    );
    expect(result.ok).toBe(true);
    expect(store.current.library!.releases[0]!.components[0]!.nodes[0]!.text?.runs).toEqual([
      { start: 0, end: 4, font_weight: 700 },
    ]);
  });
});

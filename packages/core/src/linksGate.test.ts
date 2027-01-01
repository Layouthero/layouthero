import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/page-structure-cases.json";
import { computeRequiredFeatures } from "./migrations";
import { parseDocumentJson, toJson } from "./index";

const doc = (node: Record<string, unknown>) => ({
  manifest: { format_version: 1, document_id: "d1", project_id: "p1", title: "t", revision: 1, pages: [{ id: "page-1", name: "Page 1", nodes: [node], ordered_root_ids: ["n1"] }] },
  components: [],
  tokens: [],
});

const layer = (extra: Record<string, unknown>) => ({
  id: "n1", kind: "frame", name: "n", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: "none", size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [100, 100], paint: "none", asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  ...extra,
});

describe("the links.site.1 gate", () => {
  it("names the feature for a layer link", () => {
    expect(computeRequiredFeatures(doc(layer({ link: { to: "https://example.com" } })))).toContain("links.site.1");
  });

  it("names the feature for a run new tab and for a page run link, not for an address run link", () => {
    const text = (runs: unknown[]) => layer({ kind: "text", text: { characters: "abc", font_id: "inter-regular-4.0", font_size: 16, runs } });
    expect(computeRequiredFeatures(doc(text([{ start: 0, end: 1, link: "https://example.com", link_new_tab: true }])))).toContain("links.site.1");
    expect(computeRequiredFeatures(doc(text([{ start: 0, end: 1, link: "page:page-1" }])))).toContain("links.site.1");
    expect(computeRequiredFeatures(doc(text([{ start: 0, end: 1, link: "https://example.com" }])))).not.toContain("links.site.1");
  });

  it("writes a layer link through toJson and keeps it", () => {
    const raw = JSON.parse(JSON.stringify(cases.document)) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
    raw.manifest.pages[0]!.nodes[0]!.link = { to: "page:page-1" };
    const parsed = parseDocumentJson(JSON.stringify(raw));
    expect(parsed.ok, parsed.ok ? "" : parsed.error.message).toBe(true);
    if (parsed.ok) expect(toJson(parsed.value)).toContain('"link":{"to":"page:page-1"}');
  });
});

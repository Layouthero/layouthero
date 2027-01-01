import { describe, expect, it } from "vitest";
import { computeRequiredFeatures } from "./migrations";
import { nodeUsesSiteLink } from "./links";

const doc = (overrides: Record<string, unknown>) => ({
  manifest: {
    format_version: 1, document_id: "d1", project_id: "p1", title: "t", revision: 1,
    pages: [{
      id: "page-1", name: "Page 1",
      nodes: [{
        id: "n1", kind: "frame", name: "n", parent_id: null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: "none", size_mode: ["fixed", "fixed"],
        min: [0, 0], max: [100, 100], paint: "none", asset_ref: null, component_ref: null,
        overrides, semantic_role: null,
      }],
      ordered_root_ids: ["n1"],
    }],
  },
  components: [], tokens: [],
});

describe("an override that takes a link away", () => {
  it("requires the gate by the key, not by a value", () => {
    expect(nodeUsesSiteLink({ overrides: { "child.link": null } })).toBe(true);
    expect(nodeUsesSiteLink({ overrides: { link: null } })).toBe(true);
    expect(nodeUsesSiteLink({ overrides: { paint: null } })).toBe(false);
    expect(computeRequiredFeatures(doc({ "child.link": null }))).toContain("links.site.1");
    expect(computeRequiredFeatures(doc({ paint: null }))).not.toContain("links.site.1");
  });
});

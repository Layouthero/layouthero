import { describe, expect, it } from "vitest";
import { auditDocument } from "./rules";
import { parseId, type Document } from "@layouthero/core";

function doc(web: unknown, nodes: unknown[] = []): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "Home", nodes: nodes as never[], ordered_root_ids: [], ...(web ? { web } : {}) }],
    },
    tokens: [], components: [],
  };
}

const frame = { id: parseId("hero"), kind: "frame", name: "hero", parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null };

const privateFrame = { ...frame, semantic_role: "private" };
const insideFrame = { ...frame, id: parseId("inside"), parent_id: parseId("hero") };

describe("the site.search design check", () => {
  it("finds a social picture whose frame is private or inside a private frame, and a frame of a component as missing", () => {
    const privateIssues = auditDocument(doc({ image: { node_id: parseId("hero") } }, [privateFrame])).issues.filter((issue) => issue.ruleId === "SITE_SEARCH_IMAGE_PRIVATE");
    expect(privateIssues).toHaveLength(1);
    expect(privateIssues[0]!.message).toBe("The social picture of page Home is a private layer, so the website has none.");
    expect(auditDocument(doc({ image: { node_id: parseId("inside") } }, [privateFrame, insideFrame])).issues.filter((issue) => issue.ruleId === "SITE_SEARCH_IMAGE_PRIVATE")).toHaveLength(1);
    expect(auditDocument(doc({ image: { node_id: parseId("comp-frame") } }, [frame])).issues.filter((issue) => issue.ruleId === "SITE_SEARCH_IMAGE_MISSING")).toHaveLength(1);
  });

  it("finds a social picture whose frame is gone, and stays quiet when it is there", () => {
    expect(auditDocument(doc({ image: { node_id: parseId("hero") } })).issues.filter((issue) => issue.ruleId === "SITE_SEARCH_IMAGE_MISSING")).toHaveLength(1);
    expect(auditDocument(doc({ image: { node_id: parseId("hero") } }, [frame])).issues.filter((issue) => issue.ruleId === "SITE_SEARCH_IMAGE_MISSING")).toHaveLength(0);
    expect(auditDocument(doc({ image: { asset_ref: "aa" } })).issues.filter((issue) => issue.ruleId === "SITE_SEARCH_IMAGE_MISSING")).toHaveLength(0);
  });
});

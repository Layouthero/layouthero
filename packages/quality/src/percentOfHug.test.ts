// A percent of a side that hugs is a layout finding of the project check (release 0.5.1).
import { describe, expect, it } from "vitest";
import { analyzeNodeLayoutDiagnostics, parseId, type Document, type Node } from "@layouthero/core";
import { checkLayoutOverflow, makeEvidence } from "./index";

const row = { kind: "row", gap: 0, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } } as const;
const node = (id: string, extra: Partial<Node>): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const inside = (parent: string) => ({ parent_id: parseId(parent) });

function doc(nodes: Node[]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", ordered_root_ids: [parseId("frame")], nodes }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const found = (document: Document) => checkLayoutOverflow(document, makeEvidence({ revision: 1, document }))
  .filter((issue) => issue.ruleId === "PERCENT_OF_HUG").map((issue) => [issue.nodeId?.value, issue.severity]);

describe("project check: percent of a side that hugs", () => {
  it("lists a percent of a hugging parent", () => {
    const document = doc([
      node("frame", { layout: row, size_mode: ["fixed", "hug"], children: [parseId("a")] }),
      node("a", { ...inside("frame"), size_rel: { height: { of: "parent", percent: 25 } } }),
    ]);
    expect(found(document)).toEqual([["a", "warning"]]);
    expect(analyzeNodeLayoutDiagnostics(document, "pg", "a").map((entry) => entry.message)).toEqual([
      "The parent takes its height from its content, so 25% of it has no size. Its last size, 40 px, is used. Give the parent a Fixed or Fill height, or give this layer a size in px.",
    ]);
  });

  it("lists a percent of a hugging side inside a component once, without naming a private layer", () => {
    const document = doc([
      node("instance", { kind: "instance", component_ref: parseId("comp"), geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 } }),
    ]);
    document.components = [{
      id: parseId("comp"), name: "Card", root_node_id: parseId("root"),
      nodes: [
        node("root", { layout: row, size_mode: ["hug", "fixed"], children: [parseId("secret-a"), parseId("secret-b")] }),
        node("secret-a", { ...inside("root"), size_rel: { width: { of: "parent", percent: 50 } } }),
        node("secret-b", { ...inside("root"), size_rel: { width: { of: "parent", percent: 25 } } }),
      ],
      overrides_whitelist: [],
    } as never];
    const issues = checkLayoutOverflow(document, makeEvidence({ revision: 1, document })).filter((issue) => issue.ruleId === "PERCENT_OF_HUG");
    expect(issues).toHaveLength(1);
    expect(issues[0]!.nodeId).toBeUndefined();
    expect(issues[0]!.message).toMatch(/^Component "Card" \(layers: 2\): The parent takes its width/);
    expect(issues[0]!.message).not.toContain("secret");
  });

  it("lists a percent of a hugging main frame, also under a box with a size and without a layout", () => {
    const document = doc([
      node("frame", { layout: row, size_mode: ["hug", "fixed"], children: [parseId("box")] }),
      node("box", { ...inside("frame"), children: [parseId("a")] }),
      node("a", { ...inside("box"), size_rel: { width: { of: "main_frame", percent: 10 } } as never }),
    ]);
    expect(found(document)).toEqual([["a", "warning"]]);
    expect(analyzeNodeLayoutDiagnostics(document, "pg", "a")[0]!.message).toMatch(/^The main frame takes its width from its content/);
  });
});

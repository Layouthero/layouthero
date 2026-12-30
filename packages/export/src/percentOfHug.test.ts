// A percent of a side that hugs its content has no size; the export says so (release 0.5.1).
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const row = { kind: "row", gap: 0, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } } as const;
const node = (id: string, extra: Partial<Node>): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

function doc(parentModes: Node["size_mode"], child: Partial<Node>): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", ordered_root_ids: [parseId("frame")], nodes: [
        node("frame", { layout: row, size_mode: parentModes, children: [parseId("a")] }),
        node("a", { parent_id: parseId("frame"), ...child }),
      ] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const half = { width: { of: "parent", percent: 50 } } as const;
const exporters = {
  html: (document: Document) => exportHtml(document, { format: "html" }),
  react: (document: Document) => exportReact(document, { format: "react" }),
  tailwind: (document: Document) => exportTailwind(document),
};
const said = (document: Document, format: keyof typeof exporters = "html") =>
  exporters[format](document).diagnostics.filter((entry) => entry.ruleId === "PERCENT_OF_HUG");

describe("a percent of a side that hugs", () => {
  it.each(["html", "react", "tailwind"] as const)("is said in the %s export, with the size that is used", (format) => {
    const found = said(doc(["hug", "fixed"], { size_rel: half }), format);
    expect(found.map((entry) => [entry.severity, entry.nodeId?.value])).toEqual([["warning", "a"]]);
    expect(found[0]!.message).toBe("The parent takes its width from its content, so 50% of it has no size. Its last size, 120 px, is used. Give the parent a Fixed or Fill width, or give this layer a size in px.");
  });

  it("names the Fill or Hug setting when the layer has no size of its own", () => {
    expect(said(doc(["hug", "fixed"], { size_rel: half, size_mode: ["fill", "fixed"] }))[0]!.message)
      .toBe("The parent takes its width from its content, so 50% of it has no size. The layer's Fill or Hug setting is used instead. Give the parent a Fixed or Fill width, or give this layer a size in px.");
  });

  it("is silent for a parent with a size, and for a pinned layer", () => {
    expect(said(doc(["fixed", "fixed"], { size_rel: half }))).toEqual([]);
    expect(said(doc(["hug", "fixed"], { size_rel: half, placement: { x: { kind: "start", offset: 0 }, y: { kind: "start", offset: 0 } } as never }))).toEqual([]);
  });
});

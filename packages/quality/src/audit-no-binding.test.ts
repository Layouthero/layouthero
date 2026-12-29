// A border (stroke) has no variable that reaches it, so a color that stands only there is not a finding:
// the audit must not ask for what cannot be done. `designValues` still lists the place with its reason.
import { describe, expect, it } from "vitest";
import { parseDocumentJson, type Document, type Node } from "@layouthero/core";
import { RED, apply, layer } from "../../core/src/colorChange.fixture";
import { auditDocument, designValues } from "./index";

const solid = (color: typeof RED) => ({ kind: "solid" as const, ...color });

function empty(): Document {
  const parsed = parseDocumentJson(JSON.stringify({
    manifest: {
      format_version: 1, document_id: "doc", project_id: "project", title: "Borders", revision: 1,
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null,
      pages: [{ id: "page-1", name: "Main", nodes: [], ordered_root_ids: [] }],
    },
    tokens: [],
    components: [],
  }));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

const create = (node: Node) => ({ kind: "CreateNode" as const, page_id: { value: "page-1" }, node });
const token = () => ({
  kind: "CreateToken" as const,
  token: { id: { value: "t-brand" }, name: "Brand", kind: { kind: "color" as const }, value: RED, alias: null },
});
const stroke = () => ({ id: "k1", visible: true, thickness: 2, align: "center" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: RED });

const bordered = () => apply(empty(), token(), create(layer("bordered", { surface: { strokes: [stroke()] } } as never)));
const unlinked = (document: Document) => auditDocument(document).issues.filter((issue) => issue.ruleId === "VALUE_NOT_LINKED");

describe("VALUE_NOT_LINKED and places no variable reaches", () => {
  it("gives no finding for a color that stands only on a border", () => {
    expect(unlinked(bordered())).toEqual([]);
    // The window's data keeps the place, with its reason.
    expect(designValues(bordered()).values).toEqual([
      expect.objectContaining({ key: "color:#c81e28", places: [expect.objectContaining({ property: "stroke", left: "no_binding" })] }),
    ]);
  });

  it("counts only the places a variable can reach when the same color also fills a layer", () => {
    const document = apply(bordered(), create(layer("filled", { paint: solid(RED) })));
    const found = unlinked(document);
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain("in 1 place");
    expect(found[0]!.design!.places).toEqual([expect.objectContaining({ nodeName: "filled", property: "fill" })]);
    expect(found[0]!.nodeIds!.map((id) => id.value)).toEqual(["filled"]);
  });

  it("still counts a place left for a reason a person can change", () => {
    const document = apply(empty(), token(), create(layer("held", { paint: solid(RED), locked: true })));
    const found = unlinked(document);
    expect(found).toHaveLength(1);
    expect(found[0]!.design!.places[0]!.left).toBe("locked");
  });
});

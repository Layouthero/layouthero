// The mark that accepts a VALUE_NOT_LINKED finding is stored per (rule, node_id); two values whose first layer
// is the same layer must not replace each other's mark, and a key too long for the operation leaves no mark.
import { describe, expect, it } from "vitest";
import { parseDocumentJson, parseId, type Document, type Node } from "@layouthero/core";
import { RED, apply, layer } from "../../core/src/colorChange.fixture";
import { auditDocument } from "./index";

const id = parseId;
const solid = (color: typeof RED) => ({ kind: "solid" as const, ...color });

function empty(): Document {
  const parsed = parseDocumentJson(JSON.stringify({
    manifest: {
      format_version: 1, document_id: "doc", project_id: "project", title: "Reviews", revision: 1,
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null,
      pages: [{ id: "page-1", name: "Main", nodes: [], ordered_root_ids: [] }],
    },
    tokens: [],
    components: [],
  }));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

const create = (node: Node) => ({ kind: "CreateNode" as const, page_id: id("page-1"), node });
const token = (name: string, kind: "color" | "spacing" | "typography", value: unknown) => ({
  kind: "CreateToken" as const,
  token: { id: id(name), name, kind: { kind }, value, alias: null },
});
const finding = (document: Document, key: string) => {
  const found = auditDocument(document).issues.find((issue) => issue.ruleId === "VALUE_NOT_LINKED" && issue.design?.key === key);
  if (!found) throw new Error(`no finding for ${key}`);
  return found;
};
const mark = (document: Document, issue: ReturnType<typeof finding>) => {
  if (!issue.design?.review) throw new Error(`no review fields for ${issue.design?.key}`);
  return apply(document, { kind: "SetQualityReview", ...issue.design.review, actor: "local-owner", at: "2026-12-26T00:00:00Z" });
};

function dual(): Document {
  // One first layer with both a hand-written fill and a hand-written gap.
  return apply(
    empty(),
    token("t-brand", "color", RED),
    token("t-space", "spacing", 16),
    create(layer("dual", {
      kind: "frame",
      paint: solid(RED),
      layout: {
        kind: "row",
        gap: 16,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        align: "start",
      },
    })),
    create(layer("other", { paint: solid(RED) })),
  );
}

describe("accepting VALUE_NOT_LINKED findings", () => {
  it("accepts two values on the same first layer, and clears only the one named", () => {
    const document = dual();
    const red = finding(document, "color:#c81e28");
    const gap = finding(document, "spacing:16");
    expect(red.design!.review!.node_id.value).toBe("dual");
    expect(gap.design!.review!.node_id.value).toBe("dual");
    const both = mark(mark(document, red), gap);
    expect(finding(both, "color:#c81e28").design!.accepted).toBe(true);
    expect(finding(both, "spacing:16").design!.accepted).toBe(true);
    const cleared = apply(both, {
      kind: "ClearQualityReview",
      rule: red.design!.review!.rule,
      node_id: red.design!.review!.node_id,
    });
    expect(finding(cleared, "color:#c81e28").design!.accepted).toBe(false);
    expect(finding(cleared, "spacing:16").design!.accepted).toBe(true);
  });

  it("leaves the mark out when the key makes the rule longer than the operation takes", () => {
    const longFont = "f".repeat(600);
    const document = apply(
      empty(),
      token("t-body", "typography", { font_family: "Inter", font_size: 16, line_height: 24, font_weight: 400 }),
      create(layer("long", {
        kind: "text",
        paint: solid(RED),
        text: { characters: "Words", font_size: 16, font_id: longFont } as never,
      })),
    );
    const found = finding(document, `text:${longFont}/16/auto/0`);
    expect(found.design!.accepted).toBe(false);
    expect(found.design!.review).toBeUndefined();
  });

  it("stays accepted when the layer, the page and the variable are renamed, and stops when a place is added", () => {
    const document = dual();
    const red = finding(document, "color:#c81e28");
    const marked = mark(document, red);
    const renamed = apply(
      marked,
      { kind: "UpdateNode", id: id("dual"), patch: { name: "renamed-dual" } },
      { kind: "RenamePage", id: id("page-1"), name: "Renamed" },
      { kind: "UpdateToken", id: id("t-brand"), patch: { name: "Renamed brand" } },
    );
    expect(finding(renamed, "color:#c81e28").design!.accepted).toBe(true);
    const added = apply(renamed, create(layer("extra", { paint: solid(RED) })));
    expect(finding(added, "color:#c81e28").design!.accepted).toBe(false);
  });
});

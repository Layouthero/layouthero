// V5-F05: the audit reads the sizes and visibility that are seen, which a variable may give.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node, type Token } from "@layouthero/core";
import { auditDocument, auditDocumentScoped } from "./rules";

const button = (id: string, width: number, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width, height: 48, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: "button", ...extra,
});
const tokens: Token[] = [
  { id: parseId("narrow"), name: "narrow", kind: { kind: "number" }, value: 10, alias: null },
  { id: parseId("off"), name: "off", kind: { kind: "boolean" }, value: false, alias: null },
];
const nodes = [
  button("shrunk", 100, { token_bindings: { width: parseId("narrow") } }),
  button("hidden", 10, { token_bindings: { visible: parseId("off") } }),
];
const document: Document = {
  manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.map(({ id }) => id) }], active_branch: null, revision: 1 },
  tokens, components: [],
};

describe("the audit of layers that take values from variables", () => {
  it.each([["all of it", auditDocument], ["a part", auditDocumentScoped]])("checks what is seen, for %s", (_, audit) => {
    const report = audit(document);
    expect(report.issues.filter((issue) => issue.ruleId === "TARGET_TOO_SMALL").map((issue) => issue.nodeId?.value)).toEqual(["shrunk"]);
  });
});

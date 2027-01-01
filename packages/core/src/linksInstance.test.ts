import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/page-structure-cases.json";
import { applyPropertyToNode, buildDetachedSubtree, parsePropertyPath, validateOverrideEntry } from "./components";
import type { Component, Node } from "./index";
import { parseDocumentJson, type Document } from "./index";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function componentOf(doc: Document): Component {
  return doc.components[0]!;
}

describe("an instance override of a link", () => {
  it("parses <layer>.link and validates the value", () => {
    const parsed = parseDocumentJson(JSON.stringify(cases.document));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const component = componentOf(parsed.value);
    component.overrides_whitelist.push("tpl.link");
    expect(parsePropertyPath(component, "tpl.link")).toEqual({ ok: true, targetNodeId: { value: "tpl" }, propName: "link" });
    expect(validateOverrideEntry(component, "tpl.link", { to: "https://example.com" }, parsed.value.tokens).ok).toBe(true);
    expect(validateOverrideEntry(component, "tpl.link", { to: "javascript:alert(1)" }, parsed.value.tokens).ok).toBe(false);
    expect(validateOverrideEntry(component, "tpl.link", null, parsed.value.tokens).ok).toBe(true);
  });

  it("applies and removes a link on the resolved layer", () => {
    const parsed = parseDocumentJson(JSON.stringify(cases.document));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const node = clone(parsed.value.components[0]!.nodes[0]!) as Node;
    expect(applyPropertyToNode(node, "link", { to: "page:page-1" }).ok).toBe(true);
    expect(node.link).toEqual({ to: "page:page-1" });
    expect(applyPropertyToNode(node, "link", null).ok).toBe(true);
    expect(node.link).toBeUndefined();
  });

  it("writes the instance link into the layer when detached", () => {
    const raw = clone(cases.document) as unknown as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
    raw.manifest.pages[0]!.nodes.find((node) => node.id === "one")!.link = { to: "https://example.com" };
    const parsed = parseDocumentJson(JSON.stringify(raw));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const doc = parsed.value;
    const instance = doc.manifest.pages[0]!.nodes.find((node) => node.id.value === "one")!;
    const plan = buildDetachedSubtree(doc, instance, new Set());
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(plan.root.link).toEqual({ to: "https://example.com" });
  });
});

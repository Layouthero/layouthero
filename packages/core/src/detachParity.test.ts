// V5-F05: a detached instance is as large as it was seen, in both cores; `detach_parity.rs` reads this file too.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { boundNode, DocumentStore, parseDocumentJson, parseId, resolveInstance, resolveNodeCorners, resolveNodePaint, resolveNodeTypography, styledNode, toJson, type Document, type Node } from "./index";

const file = JSON.parse(readFileSync(new URL("./__fixtures__/detach-parity.json", import.meta.url), "utf8")) as {
  document: unknown;
  expected: Record<string, { width: number; height: number; bindings: Record<string, string> }>;
  placed: { document: unknown; expected: Record<string, unknown> };
  looks: { document: unknown; expected: Record<string, Record<string, unknown>> };
};

describe("detaching an instance whose component takes its size from variables", () => {
  it.each(Object.entries(file.expected))("keeps the size of the instance '%s'", (id, expected) => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DetachInstance", instance_id: parseId(id) }] });
    expect(made.ok ? "" : made.error.message).toBe("");
    const document = store.getDocument();
    const node = document.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
    const seen = boundNode(document, node, "light").geometry;
    const bindings = Object.fromEntries(Object.entries(node.token_bindings ?? {}).flatMap(([key, value]) => (value ? [[key, value.value]] : [])));
    expect({ width: seen.width, height: seen.height, bindings }).toEqual(expected);
  });
});

describe("detaching an instance that stands somewhere of its own", () => {
  it.each(Object.entries(file.placed.expected))("keeps the pins, the cells and the values per width of '%s'", (id, expected) => {
    const parsed = parseDocumentJson(JSON.stringify(file.placed.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DetachInstance", instance_id: parseId(id) }] });
    expect(made.ok ? "" : made.error.message).toBe("");
    const nodes = JSON.parse(toJson(store.getDocument())).manifest.pages[0].nodes as Array<Record<string, unknown>>;
    const { kind, placement, grid_span, grid_cell, width_overrides } = nodes.find((node) => node.id === id)!;
    expect(kind).toBe("frame");
    expect(JSON.parse(JSON.stringify({ placement, grid_span, grid_cell, width_overrides }))).toEqual(expected);
  });
});

describe("detaching an instance with a look of its own", () => {
  /** What a person sees of a layer: its color, its corners and the size of its text. */
  const seen = (document: Document, node: Node) => ({
    paint: resolveNodePaint(document, styledNode(document, node), "light"),
    corners: resolveNodeCorners(document, styledNode(document, node), "light") ?? styledNode(document, node).surface?.corners ?? null,
    font_size: node.text ? (resolveNodeTypography(document, node, "light")?.font_size ?? node.text.font_size) : null,
  });
  it.each(Object.entries(file.looks.expected))("draws every layer of '%s' as before", (id, expected) => {
    const parsed = parseDocumentJson(JSON.stringify(file.looks.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const instance = parsed.value.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;
    const before = resolveInstance(parsed.value, instance).resolved_nodes;
    expect(Object.fromEntries(before.map(({ template_node_id, node }) => [template_node_id.value, seen(parsed.value, node)])), "the instance").toEqual(expected);
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DetachInstance", instance_id: parseId(id) }] });
    expect(made.ok ? "" : made.error.message).toBe("");
    const document = store.getDocument();
    const nodes = document.manifest.pages[0]!.nodes;
    const after = Object.keys(expected).map((template) => [template, seen(document, nodes.find((node) => node.id.value === (template.endsWith("-root") ? id : `${id}__detached__${template}`))!)]);
    expect(Object.fromEntries(after), "the detached layers").toEqual(expected);
  });
});

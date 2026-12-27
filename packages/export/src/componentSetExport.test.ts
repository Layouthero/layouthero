// V5-F10 (0.3.4): every export draws the variant an instance points at. No export changes for sets.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, PINNED_FONT_ID, createOwnerActor, parseId, type Component, type Document, type Node, type Operation } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const node = (id: string, parent: string | null, children: string[], more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null, children: children.map((child) => parseId(child)),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...more,
});
const words = (id: string, parent: string, characters: string, name: string) =>
  node(id, parent, [], { kind: "text", name, text: { characters, font_size: 14, font_id: PINNED_FONT_ID } });

/** Two variants with layers of their own: the second has a hint the first does not have. */
const variant = (id: string, color: number, hint: boolean): Component => ({
  id: parseId(id), name: id, root_node_id: parseId(`${id}-root`),
  nodes: [
    node(`${id}-root`, null, hint ? [`${id}-label`, `${id}-hint`] : [`${id}-label`], { paint: { kind: "solid", r: color, g: 0, b: 0, a: 255 } }),
    words(`${id}-label`, `${id}-root`, `Label of ${id}`, "Label"),
    ...(hint ? [words(`${id}-hint`, `${id}-root`, `Hint of ${id}`, "Hint")] : []),
  ],
  overrides_whitelist: [`${id}-label.text.characters`, ...(hint ? [`${id}-hint.text.characters`] : [])],
});

function setUp(): DocumentStore {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
    },
    tokens: [], components: [variant("plain", 10, false), variant("full", 200, true)],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner") });
  apply(store,
    { kind: "CreateComponentSet", set: { id: parseId("s"), name: "Button", axes: [{ name: "Kind", values: ["Plain", "Full"] }], members: [{ component_id: parseId("plain"), values: ["Plain"] }, { component_id: parseId("full"), values: ["Full"] }] } },
    { kind: "CreateInstance", id: parseId("one"), component_id: parseId("full"), page_id: parseId("pg") },
    { kind: "SetOverride", instance_id: parseId("one"), key: "full-label.text.characters", value: "Buy now" },
    { kind: "SetOverride", instance_id: parseId("one"), key: "full-hint.text.characters", value: "Free delivery" },
  );
  return store;
}
function apply(store: DocumentStore, ...operations: Operation[]): void {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}

const EXPORTS = { html: exportHtml, react: exportReact, tailwind: exportTailwind } as const;
const read = (name: keyof typeof EXPORTS, document: Document) => {
  const result = EXPORTS[name](document, { format: name === "tailwind" ? "html" : name });
  return { text: result.files.map((file) => file.content).join("\n"), diagnostics: result.diagnostics };
};

describe.each(Object.keys(EXPORTS) as Array<keyof typeof EXPORTS>)("%s export of an instance of a set", (name) => {
  it("draws the variant it points at, and says nothing of values kept for another", () => {
    const store = setUp();
    const full = read(name, store.getDocument() as Document);
    for (const shown of ["Buy now", "Free delivery"]) expect(full.text).toContain(shown);

    apply(store, { kind: "SetInstanceVariant", instance_id: parseId("one"), variant: { Kind: "Plain" } });
    const plain = read(name, store.getDocument() as Document);
    expect(plain.text).toContain("Buy now");
    expect(plain.text).not.toContain("Free delivery");
    expect(plain.text).not.toContain("Hint of");
    expect(plain.diagnostics.filter((item) => item.ruleId.startsWith("INSTANCE"))).toEqual([]);
  });
});

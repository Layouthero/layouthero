import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, type Component, type Document, type Node } from "@layouthero/core";
import { makeNode, textCard } from "./dsUi.fixture.tsx";
import { createSeveralComponentsCommand, creatableSelection } from "./createSeveralComponents.ts";

const rect = (id: string, name: string, parent: string | null = null): Node => makeNode(id, "rect", parent, { name });
const inst = (id: string): Node => makeNode(id, "instance", null, { component_ref: parseId("badge"), paint: { kind: "none" } });

function docWith(nodes: Node[], components: Document["components"] = []): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "Main", nodes, ordered_root_ids: nodes.filter((n) => n.parent_id === null).map((n) => n.id) }],
      active_branch: null, revision: 1, artwork_theme: "light",
    },
    tokens: [], components,
  };
}

describe("create several components", () => {
  it("makes one component per drawn layer, named after it, in one batch", () => {
    const document = docWith([rect("a", "Card"), rect("b", "Card"), inst("c")], [textCard("badge", "Badge", "New")]);
    const built = createSeveralComponentsCommand({ document, pageId: "page-1", nodeIds: ["a", "b", "c"], group: "Forms" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.skipped).toEqual([{ id: "c", reason: "instance" }]);
    expect(built.batch.operations).toHaveLength(2);
    const names = built.batch.operations.map((op) => (op as { component: { name: string; group?: string } }).component);
    expect(names.map((c) => c.name)).toEqual(["Card", "Card 2"]);
    expect(names.every((c) => c.group === "Forms")).toBe(true);
    const store = new DocumentStore({ document });
    expect(store.applyBatch(built.batch).ok).toBe(true);
    expect(store.getDocument().components).toHaveLength(3);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().components).toHaveLength(1);
  });

  it("leaves a layer inside another chosen one out", () => {
    const document = docWith([rect("a", "Outer"), rect("child", "Inner", "a")]);
    const built = createSeveralComponentsCommand({ document, pageId: "page-1", nodeIds: ["a", "child"] });
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.skipped).toEqual([{ id: "child", reason: "inside" }]);
      expect(built.batch.operations).toHaveLength(1);
    }
  });

  it("leaves a child out when it is listed before its parent", () => {
    const document = docWith([rect("a", "Outer"), rect("child", "Inner", "a")]);
    const built = createSeveralComponentsCommand({ document, pageId: "page-1", nodeIds: ["child", "a"] });
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.skipped).toEqual([{ id: "child", reason: "inside" }]);
      expect(built.batch.operations).toHaveLength(1);
    }
  });

  it("numbers a name an existing component already uses", () => {
    const document = docWith([rect("a", "Badge")], [textCard("badge", "Badge", "New")]);
    const built = createSeveralComponentsCommand({ document, pageId: "page-1", nodeIds: ["a"] });
    expect(built.ok).toBe(true);
    if (built.ok) expect((built.batch.operations[0] as { component: { name: string } }).component.name).toBe("Badge 2");
  });

  it("counts only layers that are neither instances nor the source of a component", () => {
    const sourceComp: Component = {
      id: parseId("badge"), name: "Badge", root_node_id: parseId("tpl-badge-src"),
      nodes: [makeNode("tpl-badge-src", "frame", null)], overrides_whitelist: [],
    };
    const document = docWith([rect("a", "Plain"), inst("c"), rect("src", "Badge source")], [sourceComp]);
    expect(creatableSelection(document, "page-1", ["a", "c", "src"])).toEqual(["a"]);
  });

  it("refuses more than 100 layers at once", () => {
    const document = docWith(Array.from({ length: 101 }, (_, i) => rect(`n${i}`, `Layer ${i}`)));
    expect(createSeveralComponentsCommand({ document, pageId: "page-1", nodeIds: document.manifest.pages[0]!.nodes.map((n) => n.id.value) }).ok).toBe(false);
  });
});

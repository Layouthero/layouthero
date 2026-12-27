import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { makeNode, textCard } from "./dsUi.fixture.tsx";
import { selectAllInstances } from "./selectAllInstances.ts";

const inst = (id: string, comp: string, extra: Partial<Node> = {}): Node => {
  const node = makeNode(id, "instance", null, { component_ref: parseId(comp), paint: { kind: "none" }, locked: extra.locked ?? false });
  if (extra.visible !== undefined) node.visible = extra.visible;
  return node;
};

function docWith(pages: Array<{ id: string; nodes: Node[] }>, components: Document["components"] = [textCard("badge", "Badge", "New")]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
      pages: pages.map((page) => ({ id: parseId(page.id), name: page.id, nodes: page.nodes, ordered_root_ids: page.nodes.filter((n) => n.parent_id === null).map((n) => n.id) })),
      active_branch: null, revision: 1, artwork_theme: "light",
    },
    tokens: [], components,
  };
}

describe("select all instances", () => {
  it("selects the selectable instances of the current page only", () => {
    const document = docWith([
      { id: "p1", nodes: [inst("a", "badge"), inst("b", "badge", { visible: false }), inst("c", "badge", { locked: true }), inst("d", "other")] },
      { id: "p2", nodes: [inst("e", "badge")] },
    ]);
    const result = selectAllInstances(document, "badge", "p1");
    expect(result.here).toEqual(["a"]);
    expect(result.blocked).toBe(2);
    expect(result.other).toEqual([{ pageId: "p2", pageName: "p2", ids: ["e"] }]);
    expect(result.inside).toBe(0);
  });

  it("does not select an instance under a locked or hidden parent", () => {
    const parent = makeNode("parent", "frame", null, { locked: true, children: [parseId("a")] });
    const child = makeNode("a", "instance", "parent", { component_ref: parseId("badge"), paint: { kind: "none" } });
    const document = docWith([{ id: "p1", nodes: [parent, child] }]);
    expect(selectAllInstances(document, "badge", "p1").here).toEqual([]);
    expect(selectAllInstances(document, "badge", "p1").blocked).toBe(1);
  });

  it("counts instances inside other components instead of selecting them", () => {
    const host = { ...textCard("host", "Host", "H"), nodes: [...textCard("host", "Host", "H").nodes, inst("nested", "badge")] };
    const document = docWith([{ id: "p1", nodes: [inst("a", "badge")] }], [textCard("badge", "Badge", "New"), host]);
    const result = selectAllInstances(document, "badge", "p1");
    expect(result.here).toEqual(["a"]);
    expect(result.inside).toBe(1);
  });

  it("leaves other pages out of the list when they hold only blocked instances", () => {
    const document = docWith([
      { id: "p1", nodes: [inst("a", "badge")] },
      { id: "p2", nodes: [inst("e", "badge", { visible: false })] },
    ]);
    expect(selectAllInstances(document, "badge", "p1").other).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { parseId, type Component, type Document, type Node } from "./index";
import { pushImpact, type ImpactTarget } from "./pushImpact";

function node(id: string, kind: Node["kind"], parent: string | null, children: string[] = [], rest: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map((child) => parseId(child)),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, ...rest,
  };
}

const use = (id: string, component: string, overrides: Record<string, unknown> = {}, parent: string | null = null) =>
  node(id, "instance", parent, [], { component_ref: parseId(component), overrides });

function component(id: string, nodes: Node[]): Component {
  return { id: parseId(id), name: id, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [] };
}

function document(components: Component[], page: Node[]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "Impact", created_at: "0", updated_at: "0",
      active_branch: null, revision: 1, pages: [{ id: parseId("page"), name: "Page", ordered_root_ids: page.map((item) => item.id), nodes: page }],
    },
    tokens: [],
    components,
  };
}

const target = (componentId: string, key: string): ImpactTarget => ({ componentId, ownKeys: [key], differs: true });

describe("pushImpact", () => {
  it("ends on components that stand inside each other", () => {
    const doc = document(
      [
        component("a", [node("a-root", "frame", null, ["a-b"]), use("a-b", "b", {}, "a-root")]),
        component("b", [node("b-root", "frame", null, ["b-a"]), use("b-a", "a", {}, "b-root")]),
      ],
      [use("one", "a"), use("two", "b"), use("pusher", "a")],
    );
    expect(pushImpact(doc, [target("a", "paint")], parseId("pusher"), [])).toEqual({ changes: 2, keepsOwn: 0 });
  });

  it("counts 2 000 instances and 20 values below 50 ms", () => {
    const layers = Array.from({ length: 20 }, (_, index) => `box-${index}`);
    const card = component("card", [
      node("card-root", "frame", null, [...layers, "card-chip"]),
      ...layers.map((id) => node(id, "rect", "card-root")),
      use("card-chip", "chip", {}, "card-root"),
    ]);
    const chip = component("chip", [node("chip-root", "frame", null)]);
    // Every instance holds a value of its own, so no result can be used twice.
    const page = Array.from({ length: 2000 }, (_, index) => use(`use-${index}`, "card", { [`box-${index % 20}.paint`]: { kind: "none" }, "card-chip/paint": { kind: "none" } }));
    const doc = document([card, chip], page);
    const targets = [...layers.map((id) => target("card", `${id}.paint`)), target("chip", "paint")];
    const times = Array.from({ length: 5 }, () => {
      const start = performance.now();
      const result = pushImpact(doc, targets, parseId("use-0"), []);
      const time = performance.now() - start;
      expect(result).toEqual({ changes: 1999, keepsOwn: 3998 });
      return time;
    }).sort((left, right) => left - right);
    console.log(`push count, 2000 instances and 21 values: median ${times[2]!.toFixed(1)} ms`);
    expect(times[2]).toBeLessThan(50);
  });
});

// A detached instance keeps its masks and boolean shapes: they name layers, and the detached layers have new ids.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, defaultOverrideKeys, parseId, type Node, type Operation } from "./index";

function node(id: string, kind: Node["kind"], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}

const inside = (parent: string) => ({ parent_id: parseId(parent) });
/** A card with a layer under a mask and a boolean shape of two layers. */
const card: Node[] = [
  node("card", "frame", { children: [parseId("tint"), parseId("shade"), parseId("shape")] }),
  node("tint", "rect", { ...inside("card"), surface: { mask: { kind: "alpha", mask_id: "shade" } } }),
  node("shade", "rect", inside("card")),
  node("shape", "group", { ...inside("card"), children: [parseId("one"), parseId("two")], surface: { boolean: { op: "union", argument_ids: ["one", "two"] } } }),
  node("one", "rect", inside("shape")),
  node("two", "ellipse", inside("shape")),
];

function placed(): DocumentStore {
  const store = new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
        created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
        pages: [{ id: parseId("p"), name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    },
  });
  apply(
    store,
    { kind: "CreateComponent", component: { id: parseId("c"), name: "Card", root_node_id: parseId("card"), nodes: card, overrides_whitelist: defaultOverrideKeys(card, "card") } },
    { kind: "CreateInstance", id: parseId("placed"), component_id: parseId("c"), page_id: parseId("p") },
  );
  return store;
}

function apply(store: DocumentStore, ...operations: Operation[]): void {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}

describe("detaching an instance", () => {
  it.each<[string, Operation]>([
    ["by itself", { kind: "DetachInstance", instance_id: parseId("placed") }],
    ["with the removal of its component", { kind: "DeleteComponent", id: parseId("c"), detach_instances: true }],
  ])("%s points its masks and boolean shapes at the detached layers", (_, operation) => {
    const store = placed();
    apply(store, operation);
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    const surfaceOf = (id: string) => nodes.find((n) => n.id.value === `placed__detached__${id}`)!.surface!;
    expect(surfaceOf("tint").mask).toEqual({ kind: "alpha", mask_id: "placed__detached__shade" });
    expect(surfaceOf("shape").boolean).toEqual({ op: "union", argument_ids: ["placed__detached__one", "placed__detached__two"] });
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual(["placed"]);
  });
});

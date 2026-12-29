// FollowingStore: a refused follow never loses the person's own edit.
import { describe, expect, it } from "vitest";
import { createFollowingStore, defaultPermissionPolicy, parseId, type Document, type Node } from "./index";

const node = (id: string, kind: Node["kind"], parent: string | null, children: string[] = [], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map((c) => parseId(c)),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: { kind: "solid", r: 20, g: 40, b: 200, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});

function makeDocument(): Document {
  const rootId = "tpl-card-root";
  const layerIds = ["tpl-card-l0"];
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{
        id: parseId("page"), name: "Page",
        ordered_root_ids: [parseId(`src-${rootId}`)],
        nodes: [
          node(`src-${rootId}`, "frame", null, layerIds.map((id) => `src-${id}`), { name: rootId }),
          ...layerIds.map((id) => node(`src-${id}`, "rect", `src-${rootId}`, [], { name: id })),
        ],
      }],
    },
    tokens: [],
    components: [{
      id: parseId("card"), name: "card", root_node_id: parseId(rootId),
      nodes: [node(rootId, "frame", null, layerIds), ...layerIds.map((id) => node(id, "rect", rootId))],
      overrides_whitelist: [],
    }],
  };
}

describe("FollowingStore", () => {
  it("follows in the same edit", () => {
    const store = createFollowingStore({ document: makeDocument() });
    const result = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "UpdateNode", id: parseId("src-tpl-card-l0"), patch: { geometry: { x: 12, y: 0, width: 40, height: 40, rotation: 0 } } }],
    });
    expect(result.ok).toBe(true);
    expect(store.getDocument().components[0]!.nodes.find((n) => n.id.value === "tpl-card-l0")?.geometry.x).toBe(12);
  });

  it("answers a repeated edit with its first result, and refuses another edit under the same key", () => {
    const store = createFollowingStore({ document: makeDocument() });
    const move = (x: number) => ({
      expected_revision: 1,
      idempotency_key: "move",
      operations: [{ kind: "UpdateNode" as const, id: parseId("src-tpl-card-l0"), patch: { geometry: { x, y: 0, width: 40, height: 40, rotation: 0 } } }],
    });
    const first = store.applyBatch(move(12));
    expect(first).toMatchObject({ ok: true, value: { revision: 2 } });
    expect(store.applyBatch(move(12))).toEqual(first);
    expect(store.getRevision()).toBe(2);
    expect(store.applyBatch(move(13))).toMatchObject({ ok: false, error: { code: "IDEMPOTENCY_MISMATCH" } });
  });

  it("lands the edit without the follow when the followed batch is refused", () => {
    const store = createFollowingStore({
      document: makeDocument(),
      permissionHook: (request) =>
        request.operations.some((op) => op.kind === "UpdateComponent")
          ? { ok: false, reason: "updates are refused here" }
          : defaultPermissionPolicy(request),
    });
    const result = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "UpdateNode", id: parseId("src-tpl-card-l0"), patch: { geometry: { x: 12, y: 0, width: 40, height: 40, rotation: 0 } } }],
    });
    expect(result.ok).toBe(true);
    // The person's edit landed; the component waits.
    const after = store.getDocument();
    expect(after.manifest.pages[0]!.nodes.find((n) => n.id.value === "src-tpl-card-l0")?.geometry.x).toBe(12);
    expect(after.components[0]!.nodes.find((n) => n.id.value === "tpl-card-l0")?.geometry.x).toBe(0);
  });
});

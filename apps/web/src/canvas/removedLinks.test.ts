import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type PrototypeLink } from "@layouthero/core";
import { linksRemovedBy } from "./removedLinks.ts";

function node(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? idValue,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [100, 100],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    text: overrides.text ?? null,
  };
}

function link(idValue: string, source: string, target: string): PrototypeLink {
  return { id: parseId(idValue), source_node_id: parseId(source), trigger: "click", target_frame_id: parseId(target) };
}

function doc(nodes: Node[], links: PrototypeLink[]): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Test",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "Page", nodes, ordered_root_ids: nodes.filter((n) => !n.parent_id).map((n) => n.id), prototype: { links } }],
      active_branch: null,
      revision: 3,
    },
    tokens: [],
    components: [],
  } as Document;
}

const frame = node("frame", { kind: "frame", children: [parseId("inner")] });
const inner = node("inner", { parent_id: parseId("frame") });
const other = node("other");
const target = node("target", { kind: "frame" });
const target2 = node("target2", { kind: "frame" });

describe("linksRemovedBy", () => {
  const removed = (d: Document, ids: string[], handled: string[] = []) => linksRemovedBy(d, "p1", ids, new Set(handled));

  it("counts the links into the deleted layers and names the first layer that stays", () => {
    const d = doc([other, target, target2], [link("l1", "other", "target2"), link("l2", "other", "target"), link("l3", "other", "target")]);
    expect(removed(d, ["target", "target2"])).toEqual({ count: 3, firstSourceId: "other" });
  });

  it("counts links into children of a deleted frame", () => {
    const d = doc([other, frame, inner], [link("l1", "other", "inner"), link("l2", "other", "frame")]);
    expect(removed(d, ["frame"])).toEqual({ count: 2, firstSourceId: "other" });
  });

  it("counts the links that start at a deleted layer, with no layer left to show", () => {
    const d = doc([other, target], [link("l1", "target", "other"), link("l2", "target", "target")]);
    expect(removed(d, ["target"])).toEqual({ count: 2, firstSourceId: null });
  });

  it("counts a link that changes a deleted instance", () => {
    const d = doc([other, target], [{ ...link("l1", "other", "other"), variant_change: { instance_node_id: parseId("target"), values: {} } }]);
    expect(removed(d, ["target"])).toEqual({ count: 1, firstSourceId: "other" });
  });

  it("does not count a link that the same step removes or moves by itself", () => {
    const d = doc([other, target], [link("l1", "other", "target"), link("l2", "other", "target")]);
    expect(removed(d, ["target"], ["l1"])).toEqual({ count: 1, firstSourceId: "other" });
    expect(removed(d, ["target"], ["l1", "l2"])).toBeNull();
  });

  it("returns null when no link is affected", () => {
    const d = doc([other, target], [link("l1", "other", "target")]);
    expect(removed(d, ["nope"])).toBeNull();
    expect(removed(d, [])).toBeNull();
  });
});

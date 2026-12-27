// 0.3.6 (C029): who detaches, and how many instances stop following, before anything changes.
import { describe, expect, it } from "vitest";
import { parseDocumentJson, parseId, type Document } from "@layouthero/core";
import { countDetachInstances, detachTargets, hasNestedInstance, detachBatch } from "./detachMenu.tsx";

type Wire = Record<string, unknown>;

const layer = (
  id: string,
  kind: string,
  [x, y, width, height]: [number, number, number, number],
  extra: Wire = {},
): Wire => ({
  id,
  kind,
  name: id,
  parent_id: null,
  children: [],
  visible: true,
  locked: false,
  geometry: { x, y, width, height, rotation: 0 },
  layout: "none",
  size_mode: ["fixed", "fixed"],
  min: [0, 0],
  max: [10000, 10000],
  paint: "none",
  asset_ref: null,
  component_ref: null,
  overrides: {},
  semantic_role: null,
  ...extra,
});

/**
 * chip (root + dot); card (root, chip instance, box); wide (root only);
 * outer (root, card instance, box) with a swap property for the card;
 * boxed (root, head, slot host with a chip example inside).
 * Page: plain card, shell outer, swapped outer (card swapped to wide), holder boxed
 * with slot content (an instance and a frame holding an instance), empty boxed, locked card.
 */
function rawDocument(): Wire {
  const chip = { id: "chip", name: "Chip", root_node_id: "chip-root", overrides_whitelist: [], nodes: [
    { ...layer("chip-root", "frame", [0, 0, 60, 20]), children: ["chip-dot"] },
    { ...layer("chip-dot", "rect", [0, 0, 8, 8]), parent_id: "chip-root" },
  ] };
  const card = { id: "card", name: "Card", root_node_id: "card-root", overrides_whitelist: [], nodes: [
    { ...layer("card-root", "frame", [0, 0, 200, 100]), children: ["card-chip", "card-box"] },
    { ...layer("card-chip", "instance", [0, 0, 60, 20]), parent_id: "card-root", component_ref: "chip" },
    { ...layer("card-box", "rect", [0, 0, 40, 40]), parent_id: "card-root" },
  ] };
  const wide = { id: "wide", name: "Wide", root_node_id: "wide-root", overrides_whitelist: [], nodes: [layer("wide-root", "frame", [0, 0, 320, 140])] };
  const outer = { id: "outer", name: "Outer", root_node_id: "outer-root", overrides_whitelist: [], properties: [{ id: "swapCard", name: "Swap card", type: "instance", targets: ["outer-card.component"], default: "card" }], nodes: [
    { ...layer("outer-root", "frame", [0, 0, 200, 100]), children: ["outer-card", "outer-box"] },
    { ...layer("outer-card", "instance", [0, 0, 200, 100]), parent_id: "outer-root", component_ref: "card" },
    { ...layer("outer-box", "rect", [0, 0, 40, 40]), parent_id: "outer-root" },
  ] };
  const boxed = { id: "boxed", name: "Boxed", root_node_id: "boxed-root", overrides_whitelist: [], slots: [{ id: "content", name: "Content", node_id: "boxed-host", allowed_kinds: ["rect", "instance", "frame"] }], nodes: [
    { ...layer("boxed-root", "frame", [0, 0, 200, 100]), children: ["boxed-head", "boxed-host"] },
    { ...layer("boxed-head", "rect", [0, 0, 40, 40]), parent_id: "boxed-root" },
    { ...layer("boxed-host", "frame", [0, 0, 100, 50]), parent_id: "boxed-root", children: ["boxed-example"] },
    { ...layer("boxed-example", "instance", [0, 0, 60, 20]), parent_id: "boxed-host", component_ref: "chip" },
  ] };
  const pageNodes = [
    layer("plain", "instance", [0, 0, 200, 100], { component_ref: "card" }),
    layer("shell", "instance", [300, 0, 200, 100], { component_ref: "outer" }),
    layer("swapped", "instance", [0, 200, 200, 100], { component_ref: "outer", overrides: { swapCard: "wide" } }),
    { ...layer("holder", "instance", [300, 200, 200, 100]), component_ref: "boxed", children: ["fill-chip", "fill-frame"] },
    layer("fill-chip", "instance", [0, 0, 60, 20], { parent_id: "holder", slot: "content", component_ref: "chip" }),
    { ...layer("fill-frame", "frame", [0, 0, 80, 40]), parent_id: "holder", slot: "content", children: ["fill-inner"] },
    layer("fill-inner", "instance", [0, 0, 60, 20], { parent_id: "fill-frame", component_ref: "chip" }),
    layer("empty", "instance", [0, 400, 200, 100], { component_ref: "boxed" }),
    layer("locked", "instance", [300, 400, 200, 100], { component_ref: "card", locked: true }),
  ];
  return {
    manifest: {
      format_version: 1, document_id: "doc", project_id: "project", title: "Detach",
      created_at: "0", updated_at: "0", revision: 1, active_branch: null,
      pages: [{ id: "page", name: "Page", ordered_root_ids: pageNodes.filter((node) => !node.parent_id).map((node) => node.id), nodes: pageNodes }],
    },
    tokens: [],
    components: [chip, card, wide, outer, boxed],
  };
}

function start(): Document {
  const parsed = parseDocumentJson(JSON.stringify(rawDocument()));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

const ids = (nodes: ReturnType<typeof detachTargets>) => nodes.map((node) => node.id.value);

describe("detachTargets", () => {
  it("keeps the selected instances in order, and drops a frame", () => {
    expect(ids(detachTargets(start(), "page", ["plain", "fill-frame", "shell"]))).toEqual(["plain", "shell"]);
  });

  it("counts an instance inside another selected one once", () => {
    expect(ids(detachTargets(start(), "page", ["holder", "fill-chip", "fill-inner"]))).toEqual(["holder"]);
    expect(ids(detachTargets(start(), "page", ["fill-chip", "holder"]))).toEqual(["holder"]);
  });

  it("keeps a locked instance as a target", () => {
    expect(ids(detachTargets(start(), "page", ["locked"]))).toEqual(["locked"]);
  });
});

describe("countDetachInstances", () => {
  it("counts one plain instance as one", () => {
    expect(countDetachInstances(start(), "page", ["plain"], false)).toBe(1);
  });

  it("counts a nested instance three deep", () => {
    expect(countDetachInstances(start(), "page", ["shell"], false)).toBe(1);
    expect(countDetachInstances(start(), "page", ["shell"], true)).toBe(3);
  });

  it("counts a swapped nested instance as drawn", () => {
    // The nested layer is a wide root now, with nothing inside it: itself, plus the shell.
    expect(countDetachInstances(start(), "page", ["swapped"], true)).toBe(2);
  });

  it("counts slot content, and not the hidden example of a filled slot", () => {
    expect(countDetachInstances(start(), "page", ["holder"], true)).toBe(3);
    expect(countDetachInstances(start(), "page", ["empty"], true)).toBe(2);
  });

  it("counts several selected instances together", () => {
    expect(countDetachInstances(start(), "page", ["plain", "shell"], false)).toBe(2);
    expect(countDetachInstances(start(), "page", ["plain", "shell"], true)).toBe(5);
  });

  it("counts an instance inside a selected one once", () => {
    expect(countDetachInstances(start(), "page", ["holder", "fill-chip"], true)).toBe(3);
  });
});

describe("hasNestedInstance", () => {
  it("is true when the component holds an instance at any depth", () => {
    expect(hasNestedInstance(start(), "page", ["shell"])).toBe(true);
    expect(hasNestedInstance(start(), "page", ["plain"])).toBe(true);
    expect(hasNestedInstance(start(), "page", ["swapped"])).toBe(true);
  });

  it("is true for slot content, and for the example of an empty slot", () => {
    expect(hasNestedInstance(start(), "page", ["holder"])).toBe(true);
    expect(hasNestedInstance(start(), "page", ["empty"])).toBe(true);
  });
});

describe("detachBatch", () => {
  it("makes one plain operation per target", () => {
    const batch = detachBatch(start(), "page", ["plain", "shell"], false);
    expect(batch.operations).toEqual([
      { kind: "DetachInstance", instance_id: { value: "plain" } },
      { kind: "DetachInstance", instance_id: { value: "shell" } },
    ]);
  });

  it("marks deep detaches, and drops a nested selected instance", () => {
    const batch = detachBatch(start(), "page", ["holder", "fill-chip"], true);
    expect(batch.operations).toEqual([{ kind: "DetachInstance", instance_id: { value: "holder" }, deep: true }]);
  });

  it("is empty when nothing selected is an instance", () => {
    expect(detachBatch(start(), "page", ["fill-frame"], false).operations).toEqual([]);
  });
});

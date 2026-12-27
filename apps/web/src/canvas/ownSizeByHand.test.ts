// 0.3.6 (C020): a size typed or dragged by hand becomes the instance's own (`own_size`), at the places
// where `withHandDetach` already runs.
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { withHandDetach } from "./handDetach.ts";
import { withOwnSize } from "./ownSizeByHand.ts";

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

/** A card (200x100) with a chip instance inside, a wide (320x140) and a tall (120x300), and page instances. */
function rawDocument(): Wire {
  const chip = { id: "chip", name: "Chip", root_node_id: "chip-root", overrides_whitelist: [], nodes: [layer("chip-root", "frame", [0, 0, 60, 20])] };
  const card = {
    id: "card",
    name: "Card",
    root_node_id: "card-root",
    overrides_whitelist: [],
    nodes: [
      { ...layer("card-root", "frame", [0, 0, 200, 100]), children: ["card-chip", "card-box"] },
      { ...layer("card-chip", "instance", [0, 0, 60, 20]), parent_id: "card-root", component_ref: "chip" },
      { ...layer("card-box", "rect", [0, 0, 40, 40]), parent_id: "card-root" },
    ],
  };
  const wide = { id: "wide", name: "Wide", root_node_id: "wide-root", overrides_whitelist: [], nodes: [layer("wide-root", "frame", [0, 0, 320, 140])] };
  const tall = { id: "tall", name: "Tall", root_node_id: "tall-root", overrides_whitelist: [], nodes: [layer("tall-root", "frame", [0, 0, 120, 300])] };
  const pageNodes = [
    layer("plain", "instance", [0, 0, 200, 100], { component_ref: "card" }),
    layer("second", "instance", [300, 0, 200, 100], { component_ref: "card" }),
    layer("own", "instance", [0, 200, 250, 100], { component_ref: "card", own_size: [true, false] }),
    layer("bound", "instance", [300, 200, 150, 100], { component_ref: "card", token_bindings: { width: "card-wide" } }),
    layer("box", "frame", [0, 400, 100, 100]),
  ];
  return {
    manifest: {
      format_version: 1,
      document_id: "doc",
      project_id: "project",
      title: "Own size",
      created_at: "0",
      updated_at: "0",
      revision: 1,
      active_branch: null,
      pages: [{ id: "page", name: "Page", ordered_root_ids: pageNodes.map((node) => node.id), nodes: pageNodes }],
    },
    tokens: [{ id: "card-wide", name: "card.wide", kind: "number", value: 200, alias: null }],
    components: [chip, card, wide, tall],
    component_sets: [{ id: "cards", name: "Cards", axes: [{ name: "shape", values: ["card", "wide"] }], members: [{ component_id: "card", values: ["card"] }, { component_id: "wide", values: ["wide"] }] }],
  };
}

function start(): DocumentStore {
  const parsed = parseDocumentJson(JSON.stringify(rawDocument()));
  if (!parsed.ok) throw parsed.error;
  return new DocumentStore({ document: parsed.value });
}

const nodeOf = (document: Document, id: string): Node => {
  for (const page of document.manifest.pages) {
    const found = page.nodes.find((node) => node.id.value === id);
    if (found) return found;
  }
  for (const component of document.components) {
    const found = component.nodes.find((node) => node.id.value === id);
    if (found) return found;
  }
  throw new Error(`no layer ${id}`);
};

const patch = (id: string, fields: Record<string, unknown>): Operation => ({ kind: "UpdateNode", id: parseId(id), patch: fields } as Operation);
const geometry = (width: number, height: number, extra: Partial<{ x: number; y: number; rotation: number }> = {}) => ({
  x: extra.x ?? 0,
  y: extra.y ?? 0,
  width,
  height,
  rotation: extra.rotation ?? 0,
});

const ownOf = (batch: ReturnType<typeof withOwnSize>, index = 0) => {
  const operation = batch.operations[index]!;
  if (operation.kind !== "UpdateNode") throw new Error(`expected UpdateNode, got ${operation.kind}`);
  return operation.patch.own_size;
};

const apply = (store: DocumentStore, operations: Operation[]) => {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  expect(result.ok ? "" : result.error.message).toBe("");
};

describe("withOwnSize", () => {
  it("makes a typed width the instance's own", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("plain", { geometry: geometry(260, 100) })] };
    const made = withOwnSize(document, batch);
    expect(ownOf(made)).toEqual([true, false]);
  });

  it("makes a typed height the instance's own only", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("plain", { geometry: geometry(200, 140) })] };
    expect(ownOf(withOwnSize(document, batch))).toEqual([false, true]);
  });

  it("makes both sides own when both are typed", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("plain", { geometry: geometry(260, 140) })] };
    expect(ownOf(withOwnSize(document, batch))).toEqual([true, true]);
  });

  it("makes both sides own when a corner is dragged", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("plain", { geometry: geometry(260, 130, { x: 12, y: 8 }) })] };
    expect(ownOf(withOwnSize(document, batch))).toEqual([true, true]);
  });

  it("adds nothing for a move only", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("plain", { geometry: geometry(200, 100, { x: 40, y: 30 }) })] };
    expect(withOwnSize(document, batch)).toBe(batch);
  });

  it("adds nothing for a turned instance that is moved", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("plain", { geometry: geometry(200, 100, { x: 40, rotation: 15 }) })] };
    expect(withOwnSize(document, batch)).toBe(batch);
  });

  it("leaves fill to the place, not to the instance", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("plain", { size_mode: ["fill", "fixed"] })] };
    expect(withOwnSize(document, batch)).toBe(batch);
  });

  it("makes the side own when fixed becomes hug", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("plain", { size_mode: ["hug", "fixed"] })] };
    expect(ownOf(withOwnSize(document, batch))).toEqual([true, false]);
  });

  it("detaches a bound width variable as today and makes the side own", () => {
    const store = start();
    const document = store.getDocument();
    const hand = withHandDetach(document, {
      expected_revision: store.getRevision(),
      operations: [patch("bound", { geometry: geometry(260, 100, { x: 300, y: 200 }) })],
    });
    const made = withOwnSize(document, hand.batch);
    const detach = made.operations.find((operation) => operation.kind === "BindToken");
    expect(detach).toMatchObject({ kind: "BindToken", property: "width", token_id: null });
    expect(ownOf(made, made.operations.length - 1)).toEqual([true, false]);
    apply(store, made.operations);
    expect(nodeOf(store.getDocument(), "bound").geometry.width).toBe(260);
    expect(nodeOf(store.getDocument(), "bound").token_bindings?.width).toBeUndefined();
    expect(nodeOf(store.getDocument(), "bound").own_size).toEqual([true, false]);
  });

  it("makes the size own for several instances in one batch", () => {
    const document = start().getDocument();
    const batch = {
      expected_revision: 1,
      operations: [patch("plain", { geometry: geometry(260, 100) }), patch("second", { geometry: geometry(200, 130, { x: 300 }) })],
    };
    const made = withOwnSize(document, batch);
    expect(ownOf(made, 0)).toEqual([true, false]);
    expect(ownOf(made, 1)).toEqual([false, true]);
  });

  it("makes the size own for a nested instance in a component's source", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("card-chip", { geometry: geometry(80, 20) })] };
    expect(ownOf(withOwnSize(document, batch))).toEqual([true, false]);
  });

  it("adds nothing for a plain frame", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("box", { geometry: geometry(260, 130) })] };
    expect(withOwnSize(document, batch)).toBe(batch);
  });

  it("leaves a patch that already says own_size as it is", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("plain", { geometry: geometry(260, 100), own_size: [false, true] })] };
    expect(withOwnSize(document, batch)).toBe(batch);
  });

  it("lets the second of two operations on one instance see what the first left", () => {
    const document = start().getDocument();
    const batch = {
      expected_revision: 1,
      operations: [patch("plain", { geometry: geometry(260, 100) }), patch("plain", { geometry: geometry(260, 140) })],
    };
    const made = withOwnSize(document, batch);
    expect(ownOf(made, 0)).toEqual([true, false]);
    expect(ownOf(made, 1)).toEqual([true, true]);
  });

  it("keeps a side that is already own", () => {
    const document = start().getDocument();
    const batch = { expected_revision: 1, operations: [patch("own", { geometry: geometry(250, 140, { x: 0, y: 200 }) })] };
    expect(ownOf(withOwnSize(document, batch))).toEqual([true, true]);
  });
});

describe("withOwnSize through the store", () => {
  it("keeps the typed width when the component grows, and follows the new height", () => {
    const store = start();
    const document = store.getDocument();
    const typed = withOwnSize(document, withHandDetach(document, {
      expected_revision: store.getRevision(),
      operations: [patch("plain", { geometry: geometry(260, 100) })],
    }).batch);
    apply(store, typed.operations);
    expect(nodeOf(store.getDocument(), "plain")).toMatchObject({ geometry: { width: 260 }, own_size: [true, false] });

    const card = store.getDocument().components.find((component) => component.id.value === "card")!;
    const grown = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateComponent", id: card.id, patch: { nodes: card.nodes.map((node) => (node.id.value === "card-root" ? { ...node, geometry: { ...node.geometry, width: 320, height: 140 } } : node)) } }],
    });
    expect(grown.ok ? "" : grown.error.message).toBe("");
    expect(nodeOf(store.getDocument(), "plain").geometry).toMatchObject({ width: 260, height: 140 });
  });

  it("keeps the typed width on a swap and on a variant change", () => {
    const store = start();
    const document = store.getDocument();
    const typed = withOwnSize(document, withHandDetach(document, {
      expected_revision: store.getRevision(),
      operations: [patch("plain", { geometry: geometry(260, 100) })],
    }).batch);
    apply(store, typed.operations);

    const swapped = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "SetInstanceVariant", instance_id: parseId("plain"), variant: { shape: "wide" } }],
    });
    expect(swapped.ok ? "" : swapped.error.message).toBe("");
    expect(nodeOf(store.getDocument(), "plain")).toMatchObject({ component_ref: { value: "wide" }, geometry: { width: 260, height: 140 }, own_size: [true, false] });

    const again = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "SwapInstance", instance_id: parseId("plain"), target_component_id: parseId("tall"), confirm: true }],
    });
    expect(again.ok ? "" : again.error.message).toBe("");
    expect(nodeOf(store.getDocument(), "plain")).toMatchObject({ component_ref: { value: "tall" }, geometry: { width: 260, height: 140 }, own_size: [true, false] });
  });
});

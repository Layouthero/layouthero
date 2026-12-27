// 0.3.5: the private rule and slots. Exports leave private and confidential layers out, and
// what a slot says about them goes with the layer.
import { describe, expect, it } from "vitest";
import {
  parseDocumentJson, parseId, toJson, withoutPrivateLayers,
  type Component, type Document, type Node,
} from "./index";

const ID = parseId;
const PRIVATE: Partial<Node> = { semantic_role: "private" };
const layer = (id: string, parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: ID(id), kind: "frame", name: id, parent_id: parent ? ID(parent) : null, children: [],
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1e5, 1e5],
  paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

/** A public component used as slot content. */
const dot: Component = {
  id: ID("dot"), name: "dot", root_node_id: ID("dot-root"), overrides_whitelist: [],
  nodes: [layer("dot-root", null)],
};
/** A component whose root is private: an instance of it draws nothing public. */
const secretComp: Component = {
  id: ID("secret-comp"), name: "secret-comp", root_node_id: ID("secret-root"), overrides_whitelist: [],
  nodes: [layer("secret-root", null, PRIVATE)],
};

interface SlotSpec {
  name: string;
  node_id: string;
  allowed_kinds: Node["kind"][];
  id?: string;
  description?: string;
  preferred?: string[];
  allowed_components?: string[];
  frame?: Partial<Node>;
}

function card(slots: SlotSpec[]): Component {
  const frames: Node[] = [];
  for (const slot of slots) {
    frames.push(layer(slot.node_id, "card-root", { kind: "frame", ...(slot.frame ?? {}) }));
  }
  return {
    id: ID("card"), name: "card", root_node_id: ID("card-root"), overrides_whitelist: [],
    nodes: [layer("card-root", null, { children: frames.map((frame) => frame.id) }), ...frames],
    slots: slots.map(({ node_id, frame: _frame, ...rest }) => ({
      ...rest, node_id: ID(node_id),
      ...(rest.allowed_components ? { allowed_components: rest.allowed_components.map(ID) } : {}),
      ...(rest.preferred ? { preferred: rest.preferred.map(ID) } : {}),
    })) as Component["slots"],
  };
}

function file(components: Component[], pageNodes: Node[]): Document {
  return {
    manifest: {
      format_version: 1, document_id: ID("doc"), project_id: ID("project"), title: "Slots",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: ID("page"), name: "Page", nodes: pageNodes, ordered_root_ids: pageNodes.filter((node) => node.parent_id === null).map((node) => node.id) }],
      active_branch: null, revision: 0,
    },
    tokens: [], components,
  } as unknown as Document;
}

const use = (document: Document): Node => document.manifest.pages[0]!.nodes.find((node) => node.id.value === "use")!;
const valid = (document: Document) => {
  const read = parseDocumentJson(toJson(document));
  expect(read.ok ? null : read.error).toBeNull();
};

const twoSlots = (): SlotSpec[] => [
  { name: "Actions", node_id: "host-actions", id: "actions", allowed_kinds: ["frame", "text", "instance"], preferred: ["dot"], allowed_components: ["dot"] },
  { name: "Header", node_id: "host-header", id: "header", allowed_kinds: ["frame", "text"] },
];

describe("withoutPrivateLayers: slots", () => {
  it("leaves out a private layer in a slot, keeping the others in their order and slot", () => {
    const document = file([card(twoSlots()), dot], [
      layer("use", null, {
        kind: "instance", component_ref: ID("card"),
        children: [ID("keep1"), ID("secret"), ID("keep2")],
      }),
      layer("keep1", "use", { slot: "actions" }),
      layer("secret", "use", { slot: "actions", ...PRIVATE }),
      layer("keep2", "use", { slot: "header" }),
    ]);
    valid(document);
    const result = withoutPrivateLayers(document);
    expect(use(result.document).children.map((child) => child.value)).toEqual(["keep1", "keep2"]);
    const byId = new Map(result.document.manifest.pages[0]!.nodes.map((node) => [node.id.value, node]));
    expect(byId.get("keep1")!.slot).toBe("actions");
    expect(byId.get("keep2")!.slot).toBe("header");
    expect(result.document.components.find((item) => item.id.value === "card")!.slots!.map((slot) => slot.id)).toEqual(["actions", "header"]);
    valid(result.document);
  });

  it("takes a private slot frame and its content, and keeps the content of the other slot", () => {
    const document = file(
      [card([
        { name: "Actions", node_id: "host-actions", id: "actions", allowed_kinds: ["frame", "text"], frame: PRIVATE },
        { name: "Header", node_id: "host-header", id: "header", allowed_kinds: ["frame", "text"] },
      ]), dot],
      [
        layer("use", null, { kind: "instance", component_ref: ID("card"), children: [ID("in-actions"), ID("in-header")] }),
        layer("in-actions", "use", { slot: "actions" }),
        layer("in-header", "use", { slot: "header" }),
      ],
    );
    valid(document);
    const result = withoutPrivateLayers(document);
    expect(result.document.components.find((item) => item.id.value === "card")!.slots!.map((slot) => slot.id)).toEqual(["header"]);
    expect(use(result.document).children.map((child) => child.value)).toEqual(["in-header"]);
    expect(result.document.manifest.pages[0]!.nodes.map((node) => node.id.value)).not.toContain("in-actions");
    valid(result.document);
  });

  it("takes a slot whose frame lies in a private layer, with its content, and keeps the rest", () => {
    const component = card([
      { name: "Actions", node_id: "host-actions", id: "actions", allowed_kinds: ["frame", "text"] },
      { name: "Header", node_id: "host-header", id: "header", allowed_kinds: ["frame", "text"] },
    ]);
    // The Actions frame stands inside a private wrapper in the component.
    component.nodes = [
      layer("card-root", null, { children: [ID("vault"), ID("host-header")] }),
      layer("vault", "card-root", { ...PRIVATE, children: [ID("host-actions")] }),
      layer("host-actions", "vault", { kind: "frame" }),
      layer("host-header", "card-root", { kind: "frame" }),
    ];
    const document = file([component, dot], [
      layer("use", null, { kind: "instance", component_ref: ID("card"), children: [ID("in-actions"), ID("in-header")] }),
      layer("in-actions", "use", { slot: "actions" }),
      layer("in-header", "use", { slot: "header" }),
    ]);
    valid(document);
    const result = withoutPrivateLayers(document);
    expect(result.document.components.find((item) => item.id.value === "card")!.slots!.map((slot) => slot.id)).toEqual(["header"]);
    expect(use(result.document).children.map((child) => child.value)).toEqual(["in-header"]);
    valid(result.document);
  });

  it("drops a private component from allowed_components and preferred, and empties the list with its kind", () => {
    const document = file(
      [card([
        { name: "Actions", node_id: "host-actions", id: "actions", allowed_kinds: ["frame", "instance"], allowed_components: ["dot", "secret-comp"], preferred: ["secret-comp", "dot"] },
        { name: "Only secret", node_id: "host-header", id: "header", allowed_kinds: ["frame", "instance"], allowed_components: ["secret-comp"], preferred: ["secret-comp"] },
      ]), dot, secretComp],
      [layer("use", null, { kind: "instance", component_ref: ID("card") })],
    );
    valid(document);
    const result = withoutPrivateLayers(document);
    const slots = result.document.components.find((item) => item.id.value === "card")!.slots!;
    expect(slots[0]!.allowed_components!.map((id) => id.value)).toEqual(["dot"]);
    expect(slots[0]!.preferred!.map((id) => id.value)).toEqual(["dot"]);
    expect(slots[1]!.allowed_components).toEqual([]);
    expect(slots[1]!.allowed_kinds).toEqual(["frame"]);
    expect(slots[1]!.preferred).toBeUndefined();
    valid(result.document);
  });

  it("says a dropped slot's name and description nowhere", () => {
    const document = file(
      [card([
        { name: "SECRET Actions", node_id: "host-actions", id: "actions", description: "SECRET description", allowed_kinds: ["frame"], frame: PRIVATE },
        { name: "Header", node_id: "host-header", id: "header", allowed_kinds: ["frame"] },
      ]), dot],
      [layer("use", null, { kind: "instance", component_ref: ID("card") })],
    );
    valid(document);
    const written = toJson(withoutPrivateLayers(document).document);
    expect(written).not.toContain("SECRET");
    valid(withoutPrivateLayers(document).document);
  });

  it("keeps an old slot without an id working: private content out, the rest in", () => {
    const document = file(
      [card([{ name: "Content", node_id: "host", allowed_kinds: ["frame"] }]), dot],
      [
        layer("use", null, { kind: "instance", component_ref: ID("card"), children: [ID("keep"), ID("secret")] }),
        layer("keep", "use"),
        layer("secret", "use", PRIVATE),
      ],
    );
    valid(document);
    const result = withoutPrivateLayers(document);
    expect(use(result.document).children.map((child) => child.value)).toEqual(["keep"]);
    expect(result.document.components.find((item) => item.id.value === "card")!.slots).toEqual([
      { name: "Content", node_id: ID("host"), allowed_kinds: ["frame"] },
    ]);
    valid(result.document);
  });

  it("returns the same document when nothing is private", () => {
    const document = file([card(twoSlots()), dot], [
      layer("use", null, { kind: "instance", component_ref: ID("card"), children: [ID("keep1")] }),
      layer("keep1", "use", { slot: "actions" }),
    ]);
    valid(document);
    expect(withoutPrivateLayers(document).document).toBe(document);
  });
});

// The rule the assistant used before it moved here (`privateLayerIds`) and the rule shared with MCP agree.
import { describe, expect, it } from "vitest";
import { parseId, withheldLayerIds, type Document, type Node } from "./index";

interface Spec {
  id: string;
  parent?: string;
  visible?: boolean;
  role?: string;
}

const layer = ({ id, parent, visible = true, role }: Spec): Node =>
  ({ id: parseId(id), parent_id: parent ? parseId(parent) : null, visible, semantic_role: role ?? null, overrides: {} }) as unknown as Node;

const doc = (page: Spec[], component: Spec[] = []): Document =>
  ({
    manifest: { pages: [{ nodes: page.map(layer) }] },
    components: [{ nodes: component.map(layer) }],
  }) as unknown as Document;

/** `privateLayerIds` of the assistant as released, kept here word for word as the reference. */
function assistantRule(document: Document): string[] {
  const nodes = new Map<string, Node>();
  for (const page of document.manifest.pages) for (const node of page.nodes) nodes.set(node.id.value, node);
  for (const component of document.components) for (const node of component.nodes) nodes.set(node.id.value, node);
  const hidden = new Map<string, boolean>();
  const isHidden = (node: Node, seen: Set<string>): boolean => {
    const id = node.id.value;
    const known = hidden.get(id);
    if (known !== undefined) return known;
    const parent = node.parent_id ? nodes.get(node.parent_id.value) : undefined;
    const result =
      !node.visible ||
      node.semantic_role === "private" ||
      node.semantic_role === "confidential" ||
      (parent !== undefined && !seen.has(id) && isHidden(parent, seen.add(id)));
    hidden.set(id, result);
    return result;
  };
  return [...nodes.values()].filter((node) => isHidden(node, new Set())).map((node) => node.id.value);
}

const fixture = doc(
  [
    // A child listed before its parents, so the walk up the tree is used.
    { id: "deep", parent: "in-hidden" },
    { id: "public" },
    { id: "public-child", parent: "public" },
    { id: "hidden", parent: "public", visible: false },
    { id: "in-hidden", parent: "hidden" },
    { id: "private", role: "private" },
    { id: "in-private", parent: "private" },
    { id: "private-in-hidden", parent: "hidden", role: "private" },
    { id: "confidential", role: "confidential" },
    { id: "other-role", role: "button" },
    { id: "loop-a", parent: "loop-b" },
    { id: "loop-b", parent: "loop-a" },
  ],
  [
    { id: "part" },
    { id: "part-hidden", parent: "part", visible: false },
    { id: "part-private", parent: "part", role: "private" },
  ]
);

describe("withheldLayerIds", () => {
  it("withholds for the assistant exactly what it withheld before", () => {
    expect(withheldLayerIds(fixture)).toEqual(assistantRule(fixture));
    expect(withheldLayerIds(fixture).sort()).toEqual(
      ["confidential", "deep", "hidden", "in-hidden", "in-private", "part-hidden", "part-private", "private", "private-in-hidden"]
    );
  });

  it("can let hidden layers through, never private or confidential ones", () => {
    expect(withheldLayerIds(fixture, { includeHidden: true }).sort()).toEqual(
      ["confidential", "in-private", "part-private", "private", "private-in-hidden"]
    );
  });
});

describe("a layer is hidden when a person does not see it", () => {
  const full = (id: string, over: Partial<Node> = {}): Node => ({
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [100, 100], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  });
  const child = (id: string, parent: string, over: Partial<Node> = {}): Node => full(id, { kind: "rect", parent_id: parseId(parent), ...over });
  const by = (token: string) => ({ token_bindings: { visible: parseId(token) } });
  const variable = (id: string, value: boolean, dark?: boolean) =>
    ({ id: parseId(id), name: id, kind: { kind: "boolean" }, value, alias: null, ...(dark === undefined ? {} : { modes: { dark } }) });

  const made = (theme: "light" | "dark", page: Node[], components: unknown[] = []): Document =>
    ({
      manifest: { artwork_theme: theme, pages: [{ nodes: page }] },
      tokens: [variable("off", false), variable("on", true), variable("light-only", true, false), variable("dark-only", false, true)],
      components,
    }) as unknown as Document;
  const withheld = (document: Document, options = {}) => withheldLayerIds(document, options).sort();

  const page = [
    full("switched-off", { children: [parseId("inside")], ...by("off") }),
    child("inside", "switched-off"),
    full("switched-on", { visible: false, children: [parseId("shown")], ...by("on") }),
    child("shown", "switched-on"),
    full("in-light", by("light-only")),
    full("in-dark", by("dark-only")),
    full("by-alias", by("alias")),
  ];

  it("an on/off variable decides, over what the layer stores, both ways", () => {
    const document = made("light", page);
    (document.tokens as unknown[]).push({ ...variable("alias", true), alias: parseId("off") });
    expect(withheld(document)).toEqual(["by-alias", "in-dark", "inside", "switched-off"]);
    // The person's flag for hidden layers opens these as it opens any hidden one.
    expect(withheld(document, { includeHidden: true })).toEqual([]);
  });

  it("in the theme the project is shown in", () => {
    expect(withheld(made("dark", page.filter((node) => node.id.value !== "by-alias")))).toEqual(["in-light", "inside", "switched-off"]);
  });

  it("inside a component, and on an instance that a variable or its component's root hides", () => {
    const component = (id: string, root: Node, ...layers: Node[]) =>
      ({ id: parseId(id), name: id, root_node_id: root.id, nodes: [{ ...root, children: layers.map((layer) => layer.id) }, ...layers], overrides_whitelist: [] });
    const instance = (id: string, of: string, over: Partial<Node> = {}) => full(id, { kind: "instance", component_ref: parseId(of), ...over });
    const document = made(
      "light",
      [instance("plain", "card"), instance("own-off", "card", by("off")), instance("of-hidden", "ghost")],
      [component("card", full("card-root"), child("part", "card-root", by("off")), child("kept", "card-root")), component("ghost", full("ghost-root", by("off")), child("ghost-part", "ghost-root"))],
    );
    expect(withheld(document)).toEqual(["ghost-part", "ghost-root", "of-hidden", "own-off", "part"]);
  });

  it("on an instance that chooses another variable for whether its component's root shows", () => {
    const root = full("sign-root", by("on"));
    const document = made(
      "light",
      [
        full("lit", { kind: "instance", component_ref: parseId("sign") }),
        full("unlit", { kind: "instance", component_ref: parseId("sign"), overrides: { "token_bindings.visible": { token_id: "off" } } }),
      ],
      [{ id: parseId("sign"), name: "sign", root_node_id: root.id, nodes: [root], overrides_whitelist: ["token_bindings.visible"] }],
    );
    expect(withheld(document)).toEqual(["unlit"]);
  });
});

describe("an instance of a component whose root is private or confidential", () => {
  // The instance has no role of its own: the root was marked after it was placed, or the role was taken off.
  const layerOf = (id: string, over: Partial<Node> = {}): Node => ({
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [100, 100], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  });
  const instance = (id: string, component: string, over: Partial<Node> = {}): Node =>
    layerOf(id, { kind: "instance", component_ref: parseId(component), ...over });
  const component = (id: string, root: Node, ...rest: Node[]) => ({ id: parseId(id), name: id, root_node_id: root.id, nodes: [root, ...rest], overrides_whitelist: [] });
  const made = (page: Node[], components: unknown[], library?: unknown): Document =>
    ({ manifest: { pages: [{ nodes: page }] }, tokens: [], components, ...(library ? { library } : {}) }) as unknown as Document;
  const secret = component("secret", layerOf("secret-root", { semantic_role: "private" }));
  const open = component("open", layerOf("open-root"), layerOf("open-part", { parent_id: parseId("open-root"), semantic_role: "private" }));

  it.each(["private", "confidential"])("is withheld with what is placed in it: %s", (role) => {
    const document = made(
      [instance("use", "card"), layerOf("placed", { parent_id: parseId("use") }), instance("plain", "open")],
      [component("card", layerOf("card-root", { semantic_role: role })), open],
    );
    for (const includeHidden of [false, true]) {
      expect(withheldLayerIds(document, { includeHidden }).sort()).toEqual(["card-root", "open-part", "placed", "use"]);
    }
  });

  it("is withheld when its root is itself an instance of such a component", () => {
    const outer = component("outer", instance("outer-root", "secret"));
    const holder = component("holder", layerOf("holder-root"), instance("nested", "secret", { parent_id: parseId("holder-root") }));
    const document = made([instance("use", "outer"), instance("beside", "holder")], [secret, outer, holder]);
    expect(withheldLayerIds(document).sort()).toEqual(["nested", "outer-root", "secret-root", "use"]);
  });

  it("is withheld when the pinned release it shows has a private root", () => {
    const live = component("secret", layerOf("secret-root"));
    const document = made([instance("use", "secret")], [live], { pin: "1.0.0", releases: [{ version: "1.0.0", components: [secret] }] });
    expect(withheldLayerIds(document)).toContain("use");
  });
});
